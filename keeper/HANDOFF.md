# Global Keeper: hand-off blanks

Everything Potato fills in at hand-off. Started in GK-2 (2026-10-05); **every later GK run appends to it**,
and nothing is removed until it is filled, with who filled it and when.

Format: one row per blank. *Source* is the run that created it. *Blocks* is what cannot happen until it is filled.

## Day-one D1 (2026-10-09)

Portal 9 day-one readiness (owner ruling 2026-10-08 "K1: fix all" + the 10-07 day-one keeper list). The keeper
cutover is DECOUPLED from the Portal 9 launch: at launch the Global Keeper runs **Portal 9 only**; the old
keepers keep Portals 6–8 and the treasury split. One commit per item, prefixed `Keeper D1:`. Each item below
names its config switch and default; items with no switch are always on.

| # | Change | Config switch | Default |
|---|--------|---------------|---------|
| 1 | `QuoteRegistry.refreshBondPrice(quote)` insurance duty for a non-USD quote whose launch is unbonded and near its bond level. | p9 module YAML `params.bondRefresh.enabled` (and `params.bondRefresh.cadenceBlocks`, 1–119) | **OFF** (absent or `enabled: false`); `cadenceBlocks` 100 when enabled. Turning it on is config only. **Off at deploy by M's ruling (AF-03, D-1, 2026-10-16).** Basket quotes are proved per constituent since AF-20. |
| 2 | A crank that fails simulation twice in a row alerts (`reverted:<token>:<group>`, token/group/revert data) and backs off instead of silently dropping. | none (always on) | n/a — backoff = `rateBlocks`. |
| 3 | ~~Every `LockDeferred`, and any `lockPending > 0`, alerts (`lock-deferred:<token>`, `lock-pending:<token>`).~~ **RETIRED 2026-10-12 (Keeper follow-up Part A):** the LOCK lane is gone from Portal 9 (LANE_REMOVAL.md); there is no `lockPending`, `LockDeferred` or `retryLock`. A `lock-*` alert left firing by an older build is resolved at startup. | — | — |
| 4 | Dividend pushes follow the holder **policy** (`holderFile` → `policy.p9`), not the mere presence of a `holderFile`. | holder policy `p9` (existing) | crank pushes P9 dividends unless the holder service owns them (`p9: true`). |
| 5 | `wallet-low` fires below the cost of one send at the gas ceiling (`maxGas × maxGasPriceWei`, in native wei), not a fixed $5. | none (always on) | n/a — threshold tracks the ceiling; no alert when not sending. |
| 6 | `eth_simulateV1` unsupported → fall back to `eth_call` (spec §8.4) with a CRITICAL `rpc:simulate-fallback`; other simulateV1 errors raise `rpc:simulate-error` instead of per-launch warns. **Tightened 2026-10-12 (follow-up Part D, DR-K-13); delivery per M 2026-10-13 (decision 2, R2-K-6):** each use refreshes the alert before the call; paged at the first use, then hourly while uses continue; the return is announced from any process setup. | none (automatic fallback) | fallback engages only when no endpoint serves `eth_simulateV1`. |
| 7 | Silent stops made loud: bootstrap `SEND=0` alerts to Telegram at startup and each check; a misconfigured webhook raises `alert-channel-down` (critical, on /healthz) instead of crashing a monitor-only crank. | none (always on) | n/a — alerts go to the configured Telegram/Discord webhook. |
| 8 | Gas price above the ceiling alerts after a bounded time (`gas-over-ceiling`), sampled every observe pass — not only via the 15-min send-idle. | none (always on) | `GAS_OVER_CEILING_MS` = 5 min sustained. |
| 9 | RPC failover without the per-minute re-probe storm: a fully-measured endpoint that only lacks a method is re-probed at most every 10 min, not every 60 s. | none (always on) | `REPROBE_UNSUPPORTED_MS` = 10 min. |
| 10 | Railway: honor `RAILWAY_DEPLOYMENT_DRAINING_SECONDS` for the SIGTERM→SIGKILL grace so a clean shutdown releases leases; `RAILWAY_DOCKERFILE_PATH` documented. | env `RAILWAY_DEPLOYMENT_DRAINING_SECONDS` (service variable) | **30** seconds (child grace = that less a 5 s margin). |
| 11 | Probe `eth_createAccessList` at startup and degrade to a padded `eth_estimateGas` if unserved (`rpc:access-list-degraded`); scrub RPC URLs/tokens from all logs and alerts; alert on an unreadable/invalid config file (`config-invalid:<label>`). | none (automatic) | RPC URLs + token segments registered as scrub secrets; `config-invalid` wired for `p9MonitorFile`. |
| 12 | KEEP-5/32/34/35/36/75 — only if `PORTAL9_AUDIT_FINDINGS.md` is in the worktree root. | — | **DONE 2026-10-12 (Keeper follow-up Part E)**: the file was found in `~/Downloads` (read only, not copied); all six fixed with tests. |

New config keys introduced by D1: **`params.bondRefresh`** (p9 module YAML; `{ enabled: bool = false, cadenceBlocks?: 1–119 = 100 }`) and the **`RAILWAY_DEPLOYMENT_DRAINING_SECONDS`** service variable (default 30). No new `KEEPER_*` environment keys. No existing default behaviour changed except where an item required it (wallet-low threshold, the simulateV1 fallback replacing the old `rpc:simulate-unsupported` halt).

## Keeper follow-up (2026-10-12)

On top of PR #145 (`b0e5c96`), branch `portal9/keeper-followup`, commits prefixed `Keeper follow-up:`; not pushed.
Contracts read at `dfbe2b19` (portal9/vesting-vault: lane removal + the vesting vault, spec v2.30). Full record, every
file and every KEEP item: [`docs/FOLLOWUP_2026-10-12.md`](docs/FOLLOWUP_2026-10-12.md).

| Part | What changed | Config / defaults |
|---|---|---|
| A | **LOCK lane removed** (LANE_REMOVAL.md §6): BUY budget = `laneBudget(BURN)`; `bucketState` 4-tuple; lane 4 never read; `retryLock`, `lockPending`, `LockDeferred` and the `lock-pending:*` / `lock-deferred:*` alerts gone (D1 item 3 retired; a leftover `lock-*` alert is resolved at startup); status lanes are creator, burn, dividends, liquidity, treasury; soak mocks follow. `rehearse-p9.ts` refuses a pre-V5 `lockVault`; the vault is `line.VestingVault`. | none |
| B | **Contract surface: vendored at `45f3f996`** (run B7, 2026-10-19: contracts `portal9/audit-final-1`, run A5c build; `Launched` topic0 **`0x9ad211c1…210c73`** with the trailing unindexed `launcher`, 20 data words (was `0xbeab4017…dc24a4c`, 19); `BundleCrossedTheBond` gone, `ContractLauncherWithoutWallet` new; see "Run B7"). Before that **vendored at `e8faa2af`** (`abi/p9/`, 12 ABIs, `PINS.json` 486 pins; re-vendored 2026-10-13 from `96fb5094` for R2-C-2's reserve 204,000: every ABI and `PINS.json` byte-identical, `SOURCES.json` only the commit and the TaxHook source hash). Until 2026-10-13 it was hand-written deltas over the older vendored JSON; `abi-delta.ts` was deleted in `0af3de4f` (R2-K-8). It covers: Portal `launch` 0x5c093a86 / `launchWithPermit` 0x4ec8cc7f (`DevLock` in `LaunchParams`), `Launched`/`previewTerms` with `uint16[4]`, `wire`/`Wired` (`vestingVault`), `BadDevLock`, `DevLockWithoutBuy`, `DuplicateWiredAddress`; Escrow `alloc`/`bind`/`Bound`; LaneExecutor; LineControl kind correction; TakeoverDesk `IdentityLaunchNotTakeoverEligible`; new **VestingVault** ABI (`Locked`, `Released`, `SurplusSwept`, errors, views). Simulation revert text now names the custom error. **No vault release job** (design §F.3: later, opt-in). | none |
| C | **C9 monitoring:** critical `v4-protocol-fee:<poolId>` on any `ProtocolFeeUpdated` for a Portal 9 or Portal 8 pool the keeper knows (monitor stream on the PoolManager, reorg-checked). **Audit round 2 (2026-10-13):** an update on a pool not known yet is kept and announced once the pool is recorded, and every newly known pool's current fee is read from slot0 (`extsload`) and alerted if non-zero (R2-K-1); critical `v4-protocol-fee-controller` on `ProtocolFeeControllerUpdated` (R2-K-2); the step runs before any Portal 9 launch exists and Portal 8 pools are discovered read-only when the P8 module is OFF (from `p8.yaml` params), the watched sets and counts are logged at startup (`c9-watch`) and shown on `/status` (`c9`), a missing Portal 8 source is the critical `c9:p8-unwatched` (R2-K-3). Read-only report `scripts/p8-protocol-fees.ts`; 2026-10-12: **6,227 Portal 8 pools, all protocol fee 0** (`docs/p8-protocol-fee-2026-10-12.json`). | none |
| D | **§8.4 / DR-K-13:** the `eth_call` fallback only as an alerted degraded mode: every use by any process refreshes the critical `rpc:simulate-fallback` before the call (no alert sink = no fallback). **Delivery (M, 2026-10-13, decision 2; R2-K-6):** paged at the first use, then hourly while uses continue (no page while nothing uses it); resolved only when served and unused for 5 min, by the crank's alert job in every setup (holder-only P9 included) and by the holder; return announced (`rpc:simulate-restored`). | none |
| E | **KEEP-5, 32, 34, 35, 36, 75 fixed** (`PORTAL9_AUDIT_FINDINGS.md`): aggregate3 inner failures refused at the final gas; a bump whose re-check cannot run rebroadcasts the same raw with `stuck`; a lagging endpoint's data-less -32000 fails over; one `eth_simulateV1` request shape with an explicit timestamp; `findFirst` and multicall honour the RPC deadline; a switched-off module's pending row is cancelled (`module-off-cancel:*`) instead of wedging the lane. **Audit round 2:** one cancel per nonce, which then follows the normal rebroadcast rules within the fee ceiling (R2-K-4); only send.json's own `false` for the module cancels, a closed derived gate or an unreadable send.json leaves the row alone (`module-switch-unread:*`) (R2-K-5); KEEP-34's "behind" rests on a fresh head (R2-K-7). | new Lane deps `cancelGate`, `switchedOff` (wired in crank and holder; no config) |

New alert keys: `v4-protocol-fee:<poolId>` (critical, event), `p9:monitor-error:v4-protocol-fee` (warn),
`rpc:simulate-restored` (info, event), `module-off-cancel:<chain>:<wallet>:<nonce>` (warn, event); audit round 2:
`v4-protocol-fee-controller` (critical, event), `c9:p8-unwatched` (critical), `c9:p8-census-incomplete` (warn, after
1 h), `module-switch-unread:<chain>:<wallet>` (warn); retired: `lock-pending:*`, `lock-deferred:*`. No new config keys
or environment variables; `/status` gains `c9`.

### Audit round 2 fixes (2026-10-13)

Findings: `docs/portal9/audit/round2/KEEPER_SITE_FINDINGS.md` (its Disposition column); record:
[`docs/FOLLOWUP_2026-10-12.md`](docs/FOLLOWUP_2026-10-12.md) "Audit round 2 fixes". Operator-facing changes:

- **Portal 8 in the C9 watch needs `p8.yaml` with `params.portal` and `params.fromBlock`, in any mode.** With
  `mode: OFF` the crank runs read-only Portal 8 discovery (no escrow reads, plans or sends) only to know the pools;
  without those params the critical `c9:p8-unwatched` fires and the startup line `c9-watch` is an error line. The first
  read-only census reads every Portal 8 launch once (the same reads as the P8 module's discovery).
- C9 runs inside the P9 monitor: with the P9 module OFF nothing is watched, and the startup line and `/status` `c9`
  say so (`watching: false`). Re-audit RA-K-2: this is now also the critical alert `c9:not-watching`.
- Newly known pools are fee-read 1,000 per monitor pass (`extsload(bytes32[])`, 100 slots per call); `/status`
  `c9.feeRead.pending` shows how many are left.
- KEEP-35 residual (R2-K-12, accepted): P9 simulations run with the block time = parent + 1 s, the minimum geth
  accepts; Arc's ~0.5 s blocks mean time-based logic (bucket refill, vesting) can prove up to 1 s early and skip on chain.
- The rehearsal (R2-K-10, accepted) signs with anvil's public account 0 under chain id 5042: keep rehearsal databases
  private (their raws are valid Arc transactions should that address ever hold gas there).
- The test suite starts its own loopback anvils (R2-K-14), each with a private temporary HOME removed on exit, and
  removes its temp directories at exit (R2-K-13).

### Re-audit fixes (2026-10-13)

Findings: `docs/portal9/audit/round2/REAUDIT_KEEPER_SITE.md` (its Disposition column); M's rulings of 2026-10-13
(final); record: [`docs/FOLLOWUP_2026-10-12.md`](docs/FOLLOWUP_2026-10-12.md) "Re-audit fixes". Operator-facing changes:

- **A pending nonce whose module gate is closed is never silent (RA-K-1).** Only `"<module>": false` in `send.json`
  cancels a module's pending nonce (R2-K-5, kept). Every other way of closing the gate leaves the nonce **waiting**, and
  while it waits the lane (a wallet's whole queue, shared by every module it serves) takes no new work. Each such nonce
  now raises `module-gated:<chain>:<wallet>:<nonce>`: warn on the first tick it waits, **critical** once it has waited
  the lane's stale window (2 min at the defaults), naming the module and the reason; it resolves when the nonce
  resolves. A cancel the lane has already decided on (a quarantined, superseded or switched-off nonce) is never held
  by the module gate: it needs only the global switch.

  | Change | The nonce | What the operator sees |
  |---|---|---|
  | `"<m>": false` in `modules` | cancelled (one cancel, KEEP-75) | `module-off-cancel:…` (warn, event) |
  | the `<m>` key **removed** from `modules` | waits | `module-gated:…`, reason "send.json modules has no <m> key" |
  | a non-boolean value (`"false"`), an unknown module or an extra top-level key | waits (the whole file is invalid, so **every** module's gate is closed) | `module-gated:…` for each waiting nonce, reason "send.json is invalid: …" or "… only the keys send and modules" |
  | `send.json` missing, partial or unparsable | waits (never cancelled on a failed read) | `module-switch-unread:…` (warn) and `module-gated:…`, reason "send.json cannot be read or parsed" |
  | `"send": false`, or `KEEPER_SEND=0` | waits; a decided cancel waits too (nothing signs) | `module-gated:…`, reason "send.json send is not true" / "KEEPER_SEND is off" |
  | `p9.yaml` / `p6p7.yaml` / `p8.yaml` `mode` not `CRANK`, or `send: false` | waits | `module-gated:…`, reason "the <m> module's config does not allow sending …" |
  | P8: `mode` CRANK → MONITOR, failover not allowed, or `p8.yaml` params changed since start | waits | `module-gated:…`, reason "the P8 live gate is closed …" |
  | hub: `operations.json` `hubTopups.enabled` not true | the hub's pending top-up waits | `module-gated:…`, reason "hub top-ups are disabled …" |
  | holder lane: `holders` or the row's source module closed, or the holder policy no longer owns P9 / P8 | waits | `module-gated:…`, reason names which |

  What to do: undo the change the reason names, and the same transaction is re-sent; or, to drop the work, set
  `"<m>": false` in `send.json` (for a removed key: add it back as `false`) and the nonce is filled with one cancel.
- **The C9 watch off is critical (RA-K-2).** With the P9 module OFF nothing is watched; that is now the critical
  condition `c9:not-watching` (the startup line `c9-watch` is an error line, `/status` `c9.watching: false` with
  `c9.alert`), resolved by a start with the P9 module on.
- **Wrong Portal 8 params are critical (RA-K-5).** `c9:p8-unwatched` also fires when `p8.yaml` params parse but
  `params.portal` has no code, or when the census has scanned to the head and found no launch (a wrong portal, a
  `fromBlock` past every launch). A census still under way stays the warn `c9:p8-census-incomplete`.
- **Kept updates on unknown pools are pruned (RA-K-3).** Older than 1,209,600 blocks (~7 days) behind the scanned head
  once the Portal 8 census is complete, and never more than the newest 10,000; `/status` `c9.updatesOnUnknownPools`
  (kept) and `c9.unknownPoolUpdatesPruned` (`age`, `cap`, the limits). A pool that becomes known later still has its
  current fee read from slot0.
- **The head refresh is throttled (RA-K-4).** Before a pinned call's data-less error is called "behind", an endpoint's
  head is re-read at most once per second per endpoint (concurrent calls share one read) and never on a `-32005`
  rate-limit answer.

New alert keys: `module-gated:<chain>:<wallet>:<nonce>` (warn, then critical), `c9:not-watching` (critical); more
causes for `c9:p8-unwatched`. New Lane dep `gateReason` (wired in crank and holder). No new config keys or environment
variables. `/status` `c9` gains `alert` (P9 OFF) and `unknownPoolUpdatesPruned`.

### The post-regeneration step (a short final step, after the contracts' regeneration window)

**DONE 2026-10-13** at VCOMMIT `96fb5094332cd765c99181beb6fe8e4e8c6467db` (`0af3de4f`: 12 vendored ABIs, 486 pins, `abi-delta.ts` deleted; the one delta difference, `bucketState`'s output names, ruled cosmetic: the vendored ABI wins). Then `994ddf95`: the rehearsal driver takes its launch count from the deploy config (nine canary launches as then configured: seven quotes at deploy plus two baskets; M, 2026-10-25, run B12: six quotes at deploy plus two baskets, eight, nine once the Safe admits WETH; the driver follows the config), and the keeper rehearsal fixture was regenerated with it on `portal9/vesting-vault` (`37d41ef4`; 9 / 9 cranked with that population, every duty proved). Record: [`docs/FOLLOWUP_2026-10-12.md`](docs/FOLLOWUP_2026-10-12.md) "Post-regeneration window". The steps as they were specified (**historical, all done**: `abi-delta.ts` no longer exists and the pin count is 486, not 464; R2-K-8):

It regenerates, from the regenerated `contracts-portal9/out` (the frozen build, 0.8.26,
via-IR, 200 runs) at the regeneration commit:

1. `keeper/scripts/vendor-p9.ts`: change the hard-coded source commit `3dab81ac` to the regeneration commit, and add
   `VestingVault` to its `names` list. Run `node scripts/vendor-p9.ts <contracts repo> <contracts-portal9/out>`.
2. That rewrites `keeper/abi/p9/ArgusV6{Portal,LaneExecutor,Escrow,Token,FeeRouter,TakeoverDesk,TaxHook,QuoteRegistry,
   CreatorRegistry,IdentityClaims,LineControl}.json`, adds `keeper/abi/p9/ArgusV6VestingVault.json`, and rewrites
   `keeper/abi/p9/PINS.json` (function/event selectors) and `keeper/abi/p9/SOURCES.json` (commit, sha256 per file,
   compiler, first-party source hashes). `FACTORY_SOURCES.json` is not affected.
3. Then in the keeper: move `VestingVault` from `NEW_CONTRACTS` to `VENDORED` in `src/modules/p9/abi.ts`, and empty
   `DELTAS` / `NEW_CONTRACTS` in `src/modules/p9/abi-delta.ts` (or delete the file). **Every delta must already be in
   the regenerated JSON**: a difference means the hand-written delta was wrong; stop and compare.
4. Tests: `test/p9.test.ts` (the commit pin `3dab81ac…`, the pin count 464, and `VENDORED`); `test/lane-removal.test.ts`
   and `test/vault-delta.test.ts` keep their selector pins (Launched 0xbeab4017…, since run B7 0x9ad211c1… (AF-121), Bound 0x4e3e21a3…, previewTerms
   0x78a639da, bind 0x81fdf1fe, launch 0x5c093a86, launchWithPermit 0x4ec8cc7f) and lose their "vendored vs keeper"
   assertions. `node soak/lib/fidelity.ts` must stay clean (the soak mocks already have the new shapes).
5. Full suite and typecheck.

## P9 audit final: keeper rows (2026-10-16)

Source of truth: `docs/portal9/audit/P9_AUDIT_FINAL_CHANGES.md` on `portal9/audit-final-changes` (scope final, M,
2026-10-16), §4.3 and AF-34. Branch `portal9/audit-final-1-keeper` from `portal9/keeper-followup` `f2c99fbc`; commits
prefixed `Keeper audit-final:`, not pushed. Bond refresh stays **OFF** (AF-03, D-1: M, 2026-10-16): no default changed;
AF-20 fixes the basket proof so the switch works for baskets when it is turned on.

| Row | Commit | Change |
|---|---|---|
| AF-20 | `2ea22531` | A basket's `refreshBondPrice` is proved by one `BondPriceUpdated` per distinct non-USD constituent (the registry emits none naming the basket); the planner reads `basketParts` and names them in the proof; a partial refresh (stopped at a failing constituent) stays `no-proof`. A basket of USD constituents only gets no refresh. Token quotes unchanged. |
| AF-21 | `782943d5` | On the `eth_call` fallback (degraded mode), a receipt with a skip reason (`CrankSkipped`: BUCKET, ROOM, any reason) counts as a no-op for the per-(token, kind) backoff and its `silent-noop:p9-fallback:*` alert (payload `skipReason`), so a skipped crank is no longer re-sent and paid for every pass. |
| AF-22 | `b24c0ac5` | Holder policy `p9: true` with `send.json` `modules.p9: true` and `modules.holders` not `true` is refused: the crank and the holder process refuse to start (before any RPC call) with the critical `holder-p9-gate-off` (the crank delivers it first); on a reload (send.json is read on every signature) the p9 gate closes with the AF-22 reason and the alert fires each alert pass until fixed. The all-false SEND=0 file stays valid. |
| AF-23 | `998c1b39` | `wallet-underfunded:<address>` (warn, a condition on wallet-low's schedule) while a wallet holds at least one send but under its floor + one send (every send refused, wallet-low quiet). The snapshot carries each wallet's effective floor (`floorWei`). |
| AF-24 | `441e3814` | Every crank mode refuses to start without a valid webhook (G-8 widened from SEND=1). `scripts/handoff-check.ts` fails, naming each one, unless disclosure D-1's five operating conditions hold (below). The CI `image` job's synthetic host config follows. |
| AF-25 | `34f0fa6a` | Decision below. The crank's P8 job records each tick (`keeper_runtime` `p8:cutover-pass`); `cutover-compare.ts preflight` prints `oldKeeperStoppable` and exits 0 only after a full live pass; runbook §B step 0. |
| AF-26 | `fccbb177` | `keeper.env.example`, `probe.ts`, `finality-probe.ts`: official Arc endpoints only (spec v2.30 §0.21 item 2c: `rpc.mainnet.arc.io`, `rpc.drpc.mainnet.arc.io`; the paid node from env); URLs from `KEEPER_RPC_URLS` only (a URL on argv is refused), never printed (index and `https://host/…`, output scrubbed). `probe.ts` has no built-in list. |
| AF-27 | (this record) | Decision below: one launch per pass accepted for day 1 as a builder default, with its bound. No code change. |
| AF-28 | — | Hosted CI is blocked (billing, §1.6), so the CI `test` job's steps ran locally (macOS, Node 24.21.0, `npm ci`, anvil from Foundry) at `920b0329`: typecheck clean; `npm test` 673 tests, **672 pass, 0 fail, 1 skipped** (the real-snapshot import: snapshot outside the repo), 84 s (baseline at `f2c99fbc`: 655, 654 pass, 0 fail, 1 skipped); `npm run test:a6` 1/1 (256 s); `GK_CRASH_KILLS=100` SIGKILL store test 1/1. The `image` job was not run (Docker); its new fixture was checked against `handoff-check` locally. The hosted run waits on M's runner decision (AF-46). |
| AF-29 | `e83704c1` | `p9:twap-deviation:<quote>`: the registry TWAP (`priceUsd`) against the spot on a second venue; warning above `twapGuard.band.warnBps`, critical above `twapGuard.band.criticalBps`. The band has no default and is required once a venue is watched (refused at startup, `config-invalid:p9MonitorFile`). `p9:twap-guard-missing:<quote>` (warn) for a single-source quote with no venue. |
| AF-34 (b), (d) | `8cf5f409` | A claim to a recipient no earlier claim paid is a warning (`freshRecipient`); 3 or more identities claiming to fresh recipients within one hour of block time is critical (`burst` in the payload). Every claim alert goes through the webhook (crank delivery, every severity; AF-24 makes the webhook mandatory). |

**New config keys.**
- **`twapGuard`** in the P9 monitor file (`p9MonitorFile`, AF-29): `{ band: { warnBps, criticalBps }, venues: { "<quote>": { kind: "v3", pool } | { kind: "v4", manager, key: { currency0, currency1, fee, tickSpacing, hooks } } } }`. `band` is required with no default as soon as `venues` names a quote; 0 < `warnBps` ≤ `criticalBps` ≤ 10,000 basis points of the spot. **Set the band from the deploy measurements**; example with placeholders only in `config/keeper.env.example`. *Note (run B10, 2026-10-21): since run B8 item 7 (`75e2ac48`) the copyable example is `deploy/p9-monitor.json.example` (`deploy/EXAMPLES.md`).*
- No new environment variables. `send.json`, `operations.json` and the module YAML keys are unchanged; what changed is
  which combinations start: a crank needs `webhookFile` in every mode (AF-24), and holder policy `p9: true` needs
  `send.json` `holders: true` whenever `p9` is true (AF-22).

**New alert keys.** `holder-p9-gate-off` (critical), `wallet-underfunded:<address>` (warn), `p9:twap-deviation:<quote>`
(warn, then critical), `p9:twap-guard-missing:<quote>` (warn). Changed: `p9:identity:*` is warn for a fresh recipient
(was info) and critical in a burst; `silent-noop:p9-fallback:*` also for skipped cranks (payload `skipReason`).
New durable record: `keeper_runtime` `p8:cutover-pass`. New CLI mode: `cutover-compare.ts preflight`.

**Disclosure D-1's five operating conditions (AF-24).** D-1's last sentence ("Argus monitors Arc for protocol-fee
changes on Portal 9 and Portal 8 pools") holds only when all five hold; `handoff-check` fails, naming each missing one:

| # | Condition | Why D-1 needs it |
|---|---|---|
| 1 | `webhook`: a valid alert webhook (`operations.json` `webhookFile`) | the alerts are the monitoring; every crank mode now refuses to start without one |
| 2 | `p9-module-on`: `p9.yaml` `mode: MONITOR` or `CRANK` | the C9 protocol-fee watch runs inside the P9 monitor (RA-K-2: `c9:not-watching`) |
| 3 | `p9-deployment`: `p9.yaml` params bind the Portal 9 deployment (portal, the line addresses, `deploymentBlock`, `floorRaw`), checked with the crank's own validator and the `operations.json` wallets | Portal 9 pools are known only from the deployment |
| 4 | `p9-monitor`: `p9MonitorFile` set and a valid monitor policy | the monitor C9 runs in is built from it |
| 5 | `p8-source`: `p8.yaml` (any mode, `OFF` included) with `params.portal` and `params.fromBlock` | Portal 8 pools are discovered for the watch (R2-K-3: `c9:p8-unwatched`) |

Consequence for the hand-off: `handoff-check` can pass only once Portal 9 is deployed and configured (P9-H1), because
conditions 2–4 need its addresses. Step 3.1 is updated accordingly; until then the check fails on those conditions by
design. These five are derived from the code: `R2 J5`'s own list is not in this repo. **Superseded by AF-24b (run B2,
below):** step 3 uses `--pre-deploy`, and the full check is step 3.6.

**Decisions (each CONFIRMED by M, 2026-10-16, with the dev team's reason).**

- **AF-25, K2: the Portal 8 failover crank is on at cutover.** Reason: stopping the old keeper with the failover off
  leaves Portal 8 launches uncranked with no alert (RV1 §4, I10 cutover). How: `p8.yaml` `mode: CRANK`, `send: true`,
  `params.failover.enabled: true` with a non-empty `teamDecision` (e.g. `"AF-25: P8 failover on at cutover (M,
  2026-10-16)"`) and `floors`, `send.json` `p8: true`, `KEEPER_SEND=1`, from runbook §B step 0, beside the old keeper
  (P6/P7 stays off until step 3). **Preflight:** `node /app/scripts/cutover-compare.ts preflight` says
  `oldKeeperStoppable: true` (exit 0) only when the crank's P8 record is under 120 s old, the P8 send gate (p8LiveGate
  and `send.json` `p8`) has been open with the registry complete while every known Portal 8 launch was planned once in
  a row (a full pass: one launch is planned per 1 s P8 tick), and no `module-gated` alert is firing for a P8 nonce.
  Cost: during step 0 both keepers crank Portal 8 with separate keys, so some P8 sends are no-ops (C.2 counts them).
- **AF-27, K3: one launch per pass, accepted for day 1 (builder default).** Reason: it is a throughput limit, not a
  correctness one, and changing it is a keeper change late in the cycle. **The bound.** The P9 job plans one launch
  per pass; the loop waits 1 s after each pass (`runCrank` `p9` interval 1,000 ms); every 4th planning pass is a
  round-robin pass that advances one launch (C-2), the others take the oldest dirty mark. So every launch, active or
  not, is planned within **4·N planning passes**, and the worst-case catch-up is
  **B(N) = 4 · N · (1 s + t_pass)**, where t_pass is one planning pass's own duration. Passes skipped because every
  crank lane is busy (O-6) do not count: nothing could be sent in them. Measured t_pass (soak step 1, before batching,
  `soak/REPORT_2026-10-06.md` M2): median 1.03 s at 0 ms RPC latency, 9.32 s at 150 ms (5 launches). Day 1 has eight
  canary launches (M, 2026-10-25: six quotes at deploy plus two baskets; N = 8, 32 planning passes): **B(8) ≈ 65 s** at
  1.03 s, **≈ 330 s** at 9.32 s; once the Safe admits WETH, N = 9 (36 passes): ≈ 73 s and ≈ 372 s (the conservative
  figure: Multicall3 batching, O-4, cut serial round trips from about 55 to 5–8, so live passes should be faster; not
  re-measured). Only the planning is serial: each plan sends one action per idle lane (C-4). **Revisit** when B(N)
  passes the bucket window, 1,200 blocks ≈ 610 s at 0.508 s a block (DR-D-06): beyond it a launch's crank allowance
  refills fully between visits and is under-used. That is N ≈ 75 concurrent launches at t_pass 1.03 s, N ≈ 14 at
  9.32 s; read the live t_pass from the `p9-plan` log line spacing after deploy. Record as a new DR-K entry (register:
  not this branch).
- **AF-29: the band is set from the deploy measurements.** Reason: PRICE-1 removed the on-chain cross-check, and this
  catches a manipulated TWAP before more launches price from it; the pauser can then `pause()` new launches. The band
  has no code default because only the deploy-day spread between each quote's TWAP and its second venue can size it;
  a default would either page on normal spread or hide a real deviation. Decided with it: both levels in one key
  (`band.warnBps`, `band.criticalBps`), the venue's other side must be a registry USD quote, and an unguarded
  single-source quote raises `p9:twap-guard-missing` (warn) rather than passing silently.
- **AF-34 (d): "several in one hour" is 3 or more distinct identities** claiming to fresh recipients within 3,600 s of
  block time (`IDENTITY_BURST_IDENTITIES`, `IDENTITY_BURST_WINDOW_S`). Reason: an identity drain looks exactly like a
  burst of first claims to fresh recipients (RV1 D3); one fresh claim is a normal first claim (warning), two can be
  coincidence, three from three identities within the hour is the drain pattern. Block time, not the keeper's clock,
  so a history backfill is judged as it happened. "Fresh" means no claim the keeper has recorded paid that recipient.
  (b): the claim alert's path is the keeper's webhook, which AF-24 makes mandatory.

## Run B2 (2026-10-17)

Keeper follow-up to run B on `portal9/audit-final-1-keeper`, from `47031d72`, under M's rulings of 2026-10-17 (AF-26b,
AF-24b, the session-log conflict). Commits prefixed `Keeper audit-final:`, not pushed. Same rules as run B: keeper only,
official Arc endpoints only, bond refresh stays **OFF** (no default changed), no addresses invented (the tests use
synthetic ones and `paid-node.example.com`).

| Item | Commit | Change |
|---|---|---|
| AF-26b (b) | `f989f13d` | Official-host allowlist at startup, the deploy tooling's AF-13 rule: every `KEEPER_RPC_URLS` host must be `rpc.mainnet.arc.io`, `rpc.drpc.mainnet.arc.io`, a host in the new `operations.json` key `rpc.paidNodeHosts`, or a loopback IP literal (a local anvil; never `localhost`, R2-T-4). The crank (alert delivered through the webhook, as AF-22), the holder and the ledger refuse before any RPC request with the critical `config-invalid:rpcHosts` (payload names `endpoint[i]` and the host, never the URL or key); `handoff-check` refuses the same. CI `image` job and three test fixtures move to `rpc.mainnet.arc.io`. |
| AF-26b (a) | `b11d498b` | `gk4-prices.ts`, `gk4-fork.ts`, `census.ts`: no built-in endpoint (they defaulted to thirdweb via `PRICE_RPC` / `FORK_RPC` / `CENSUS_RPC`); endpoints from `KEEPER_RPC_URLS` only, on the same allowlist (`rpc.paidNodeHosts` read from `KEEPER_OPERATIONS_FILE` when set), a URL anywhere on argv refused (`scripts/rpc-env.ts`). Output and evidence name an endpoint as `endpoint[i] <host>` and are scrubbed; `census` records `endpoints` where it recorded `url`. |
| AF-24b | `c7d2804e` | `handoff-check.ts --pre-deploy`: every other check as before, but of D-1's five conditions only `webhook` and `p8-source`; the other three are listed as "deferred until deploy" (in the JSON line's `d1`, and in a failure's message). The full mode is unchanged. Step 0.4 and step 3.1/3.2 use `--pre-deploy`; new step 3.6 runs the full mode after Portal 9 deploys. |
| Session log | `56a72145` | `git rm docs/portal9/SESSION_LOG.md` (created by run B, `47031d72`; it did not exist on this branch). Run A2 copies run B's entry from this branch's history into the integration log; this section is run B2's log. The root `SESSION_LOG.md` is untouched. |

**New config key.** `operations.json` `rpc.paidNodeHosts` (AF-26b (b)): a list of host names, host only (no scheme,
port, path, key or IP literal). **Default: absent, the same as `[]`**, like the deploy config's `rpc.paidNodeHosts`.
`{"rpc":{"paidNodeHosts":[]}}` is the explicit empty form; `rpc` takes no other field. **Deploy input:** Railway's
`KEEPER_RPC_URLS` has QuickNode first, so the QuickNode host goes into `rpc.paidNodeHosts` before the next start, or
the keeper refuses to start. No new environment variable. New alert key: `config-invalid:rpcHosts` (critical).

**`--pre-deploy` defers** (AF-24b): `p9-module-on`, `p9-deployment`, `p9-monitor`. It checks `webhook` and `p8-source`.
`p9-module-on` is deferred too, although it reads only `p9.yaml`'s mode: the P9 module cannot run before P9-H1's
params exist (step 1 keeps it absent or `OFF`), and `p9-monitor` is validated against that module.

**`gk4-fork.ts` and anvil (run B4, AF-86).** anvil gets exactly one `--fork-url`: the first bare official Arc endpoint
in `KEEPER_RPC_URLS`; the script refuses when there is none. No paid or keyed URL is on any argv (the exception run B2
recorded here is withdrawn).

**Tests (local; hosted CI still blocked, AF-28).** At `56a72145`, macOS, Node 24.21.0
(`/opt/homebrew/opt/node@24`; the shell's default `node` is 26.10.0, outside `engines`, and gave the same counts),
anvil 1.7.1: typecheck clean; `npm test` **681 tests, 680 pass, 0 fail, 1 skipped** (the real-snapshot import, as
before), 84 s (run B: 673, 672 pass); `npm run test:a6` 1/1 (233 s); `GK_CRASH_KILLS=100` SIGKILL store test 1/1 (16 s). New
tests: `test/audit-final-b2.test.ts` (7) and one in `test/handoff-check.test.ts`.

**Found, not fixed (for M).**
1. Step 3.6 (the full check after deploy) refuses `KEEPER_SEND=1` and any `send.json` switch that is true, as the full
   mode always has. By the time Portal 9 deploys, the keeper may already send (P6/P7 after the SEND=0 run (72 h as three 24 h windows, C3 ruled; run B13); P8 failover
   on at cutover, AF-25), so the full check cannot run against the live service's config as it stands. It needs a
   ruling: a sending-host variant of the full mode, or the check run against a SEND=0 copy of the config.
2. Since AF-26 (run B), `probe.ts` and `finality-probe.ts` show each official endpoint as `[redacted]`: an official URL
   has no path, so its `safeUrl` form is the whole URL that `registerUrlSecrets` registered, and `scrub()` removes it.
   Checked locally. The keeper's own log lines that use `safeUrl` for official endpoints are redacted the same way.
3. The AF-26b allowlist is not applied in `probe.ts`, `finality-probe.ts` or `cutover-compare.ts shadow`; they read
   `KEEPER_RPC_URLS` (so on Railway the same list the keeper checks), but accept any host when run elsewhere.
4. Historical evidence still names thirdweb as its source: `test/fixtures/census-2026-10-06.json.gz` (`url`) and
   `docs/GK-4_PRICE_EVIDENCE.json`. Left as recorded.
5. The CI `image` job runs only the full mode (its fixture has all five conditions); `--pre-deploy` is covered by the
   unit and command-line tests, not inside the image.
6. `--pre-deploy` does not look at the deferred conditions at all, even when `p9.yaml` is already on.

## Run B3 (2026-10-17)

Keeper follow-up to run B2 on `portal9/audit-final-1-keeper`, from `552fc3ef`, under the dev team's rulings of
2026-10-17 (M informed) on run B2's findings (AF-24c, AF-26c). Commits prefixed `Keeper audit-final:`, not pushed. Same
rules as runs B and B2: keeper only, official Arc endpoints only, bond refresh stays **OFF** (no default changed), no
addresses invented (synthetic ones and `paid-node.example.com` in tests). The thirdweb-sourced evidence
(`test/fixtures/census-2026-10-06.json.gz`, `docs/GK-4_PRICE_EVIDENCE.json`) is left as recorded.

| Item | Commit | Change |
|---|---|---|
| AF-24c | `738fc15a` | `handoff-check.ts --post-deploy`: every check of the full mode, all five D-1 conditions included, without the refusals that require sending to be off (`KEEPER_SEND=1`, a module's `send: true`, a `send.json` switch that is true); `send.json` must still be well formed (booleans, known modules). Its line has `send` as set, `"mode":"post-deploy"` and every `d1` condition `"ok"`. `--pre-deploy` now exits 1 with `OperatorConfigError: --pre-deploy refused: p9.yaml mode is MONITOR, …; run handoff-check --post-deploy (AF-24c)` (or `CRANK`). Step 3.6 uses `--post-deploy`; steps 3.1, 3.2 and the two alert-catalogue rows that said a sending config cannot be pre-checked follow. The full mode is unchanged. |
| AF-26c (a), (b) | `e5955943` | (a) `probe.ts`, `finality-probe.ts` and `cutover-compare.ts shadow` take `KEEPER_RPC_URLS` through `scripts/rpc-env.ts` `allowedRpcUrls` (shared with B2's evidence scripts): every host official, in `rpc.paidNodeHosts` (from `KEEPER_OPERATIONS_FILE` when set) or a loopback IP literal, refused before any request; `--first` does not skip the endpoints it leaves out. `shadow` now also registers its URLs as secrets (it did not before). (b) `registerUrlSecrets` skips a **bare official endpoint** (https, `rpc.mainnet.arc.io` or `rpc.drpc.mainnet.arc.io`, no port, user, path, query or fragment; `isBareOfficialRpcUrl`), so it prints as `https://rpc.mainnet.arc.io` in the probes and in the keeper's own logs (pool labels, `rpc probe` lines, `/status`) instead of `[redacted]`. Every other URL is registered as before: a paid-node URL and any URL with a path or key stay scrubbed. |
| AF-26c (c) | `12da2158` | CI `image` job: the fixture gains `modules-pre-deploy/` (`p6p7.yaml`, `p8.yaml`, no `p9.yaml`); `--pre-deploy` against it must print the pre-deploy line, and against the fixture itself (`p9.yaml` `MONITOR`) must be refused with the AF-24c message. |

**No new config keys or environment variables.** New CLI mode: `handoff-check.ts --post-deploy`. Changed:
`--pre-deploy` refuses with the P9 module on; the usage line is `usage: node scripts/handoff-check.ts [--pre-deploy |
--post-deploy]`.

**Tests (local; hosted CI still blocked, AF-28).** At `12da2158`, macOS, Node 24.21.0 (`/opt/homebrew/opt/node@24`),
anvil 1.7.1: typecheck clean; `npm test` **689 tests, 688 pass, 0 fail, 1 skipped** (the real-snapshot import, as
before), 84 s (run B2: 681, 680 pass); `npm run test:a6` 1/1 (230 s); `GK_CRASH_KILLS=100` SIGKILL store test 1/1
(18 s). New tests: two in `test/handoff-check.test.ts` (AF-24c) and `test/audit-final-b3.test.ts` (6, AF-26c). The
`image` job was not run (no Docker here): the "Write a synthetic SEND=0 host config" and "Run the offline
handoff-check" steps were extracted from `keeper.yml` and replayed with `node` in place of `docker run` (the `/config`
paths mapped to the fixture directory); all four assertions held, including the two new ones.

**Found, not fixed (for M).**
1. Between step 3.5 (sending on) and Portal 9's deploy no mode of `handoff-check` accepts the live config: the full mode
   and `--pre-deploy` refuse sending, and `--post-deploy` needs all five D-1 conditions, three of which need Portal 9.
2. A sending service always starts the holder (`src/processes/service.ts:57`), which refuses `KEEPER_SEND=1` without
   `KEEPER_HOLDER_KEYSTORES` (`src/core/supervisor/environment.ts:38`); so `--post-deploy` refuses a sending host
   without holder keystores and their password file. Step 3.5's list of what sending needs does not name them.
   (Corrected in run B8 item 1: the service starts the holder only when `holderFile` is set, and `handoff-check` now
   matches it.)
3. Paid-node hosts: a paid URL with a path (QuickNode's form) still prints as `https://<host>/…` (host visible, key
   scrubbed), as before, and B2's `endpointLabel` prints `endpoint[i] <host>`. A paid URL with no path stays
   `[redacted]` whole. If the ruling's "paid-node hosts stay scrubbed" means the host name itself, that is not done.
4. `cutover-compare.ts` writes its report and its failure message without `scrub()` (its logger scrubs; the probes
   scrub their output). `RpcPool` errors do not echo URLs, so no leak is known.
5. `allowedRpcUrls` (and B2's `scriptRpcUrls`) print the operations-file error as is: a missing
   `KEEPER_OPERATIONS_FILE` prints `ENOENT: … open '<path>'` (checked locally). Not a secret, but unlike
   `handoff-check` it names the path.
6. Alert catalogue "Restore" step (5) runs `handoff-check.ts` in the full mode, which fails on the three P9
   conditions before Portal 9 deploys (since AF-24). `README.md` (line 8) still names the full mode for the
   pre-start check; since AF-24b that is `--pre-deploy`. §C's table (2026-10-06h) records the full mode's old output
   as it was.

## Run B4 (2026-10-17)

Keeper follow-up to run B3 on `portal9/audit-final-1-keeper`, from `6941a652`: fixes from the independent review of
that head (AF-86), each item citing its original AF row. Commits prefixed `Keeper audit-final:`, not pushed. Same rules
as runs B to B3: keeper only, official Arc endpoints only, no RPC URL or key printed or on any command line, bond
refresh stays **OFF** (no default changed), no addresses invented (synthetic ones, the `PORTALS` constant and
`paid-node.example.com` in tests). The root `SESSION_LOG.md` is untouched and `docs/portal9/SESSION_LOG.md` not recreated.

| Item | Row | Commit | Change |
|---|---|---|---|
| 1 (blocker) | AF-26b | `fc2cdce7` | `gk4-fork.ts` gives anvil exactly one `--fork-url`: `forkUrls.filter(isBareOfficialRpcUrl)[0]`; it refuses (`refused (AF-86): KEEPER_RPC_URLS has no bare official Arc endpoint …`, exit 1) when there is none. `test/fakes/anvil.ts` `Anvil.start` handles the child's `'error'`, so a failed spawn ends in `anvil did not start` instead of Node printing the error's `spawnargs` (the fork URL). The run B2 argv exception is withdrawn (above). |
| 2 | AF-25 | `6ef4bfaf` | `recordP8Pass` resets the streak on a live tick that cannot send (`stall`: `no-idle-lane`, or `underfunded` when a P8 send is refused as underfunded), records `lastPlannedAt` and the `operations.json` crank wallets. `p8CutoverReadiness` also requires `now − lastPlannedAt ≤ P8_PASS_STALE_MS` (120 s) and refuses `oldKeeperStoppable` while `wallet-low:*`, `wallet-underfunded:*` or `module-gated:*` fires for a crank wallet (new report field `crankWalletAlerts`). |
| 3 | AF-34 (d) | `849dc8d1` | The burst window looks both ways: a fresh claim at block time ts takes the fresh evidence in [ts − 3600, ts + 3600] and slides a 3,600 s window over it (`identityBurst`); a window containing ts with 3+ distinct identities is a burst. The claim's alert is critical with the burst payload (`firstTs`, `alert`), and one critical `p9:identity-burst:<firstTs>` event is raised, deduplicated per burst (overlapping claims reuse the key). |
| 4 | AF-22 | `d668ed73` | Dev team ruling, 2026-10-17. On a reload the conflict no longer closes the crank's P9 gate (`SendControl.closedReason('p9')`): P9 keeps cranking, the dividend pushes stay stopped (the crank yields them, the holder lane is off) and the critical `holder-p9-gate-off` is raised on every alert pass. The startup refusal stays. |
| 5 | AF-24 | `9829cc02` | `holder.ts` and `ledger.ts` refuse to start without a valid webhook, before any RPC request, with the crank's message (`every keeper mode requires an alert channel (AF-24)`); the ledger also without `KEEPER_OPERATIONS_FILE`. |
| 6 | AF-29 | `a9fcb887` | The crank builds its webhook first, before the P9 monitor parse, and one catch delivers the stored alerts before rethrowing any startup refusal, so a band refusal's `config-invalid:p9MonitorFile` goes out. The per-site deliveries (RPC host allowlist, AF-22) fold into it. |
| 7 | AF-26b | `9478f80c` | `verify-census.ts`: `scriptRpcUrls(...)[0]` (the allowlist; no URL on argv); `VERIFY_RPC` is refused as retired; the report records `endpoint: endpointLabel(url, 0)` in place of `url`; everything printed or written is scrubbed. `gk4-parity.ts` reads `report.endpoint`, falling back to the recorded `url`. |
| 8 | AF-26c | `7dac1f21` | `rpc-env.ts` `allowedRpcUrls` requires `https:`; `http:` only to a loopback IP literal (index and host named, never the URL). |
| 9 | AF-28 | `12b094e4` | The two children whose stderr is asserted exactly (`handoff-check.test.ts` `--pre-deploy` refusal, `handoff-fixes.test.ts` `--help`) are spawned with `NODE_NO_WARNINGS=1` (Node 24.11's SQLite ExperimentalWarning). |
| 10 | AF-20 | `d4d42133` | A basket with only USD constituents schedules its next bond check (`scheduleBondRefresh`, one cadence on) before returning `[]`. |
| 11 | AF-24c | `fbb58631` | Run B3's queue: #1 `--pre-deploy` skips the sending-off refusals as `--post-deploy` does (its line carries `send` as set; `send.json` must still be well formed) and still refuses once `p9.yaml` is `MONITOR` or `CRANK`, so the live config between step 3.5 and Portal 9's deploy has a check; #2 step 3.5's list names `KEEPER_HOLDER_KEYSTORES` and `KEEPER_HOLDER_PASSWORD_FILE`; #6 the alert catalogue's F-5 Restore step (5) and `README.md` line 8 use `--pre-deploy` before Portal 9 deploys and `--post-deploy` after. The full mode is unchanged. |
| — | — | (this record) | This section, the withdrawn exception, the `holder-p9-gate-off` and new `p9:identity-burst` catalogue rows. |

**No new config keys or environment variables.** Retired: `VERIFY_RPC` (refused). New alert key:
`p9:identity-burst:<firstTs>` (critical, event). Changed: `holder-p9-gate-off` on a reload (P9 keeps cranking);
`cutover-compare.ts preflight` reports `crankWalletAlerts`, and the `p8:cutover-pass` record carries `lastPlannedAt`,
`stall` and `crankWallets` (a record written before this run lacks them, so the preflight says no launch has been
planned yet until the crank writes a new one). `handoff-check.ts --pre-deploy` accepts a sending host.

**Tests (local; hosted CI still blocked, AF-28).** At `fbb58631`, macOS, Node 24.21.0 (`/opt/homebrew/opt/node@24`),
anvil 1.7.1: typecheck clean; `npm test` **701 tests, 700 pass, 0 fail, 1 skipped** (the real-snapshot import, as
before), 87 s (run B3: 689, 688 pass); `npm run test:a6` 1/1 (278 s); `GK_CRASH_KILLS=100` SIGKILL store test 1/1 (18 s).
New tests: `test/audit-final-b4.test.ts` (9), two in `test/p9-monitor.test.ts` (the straddling burst: C at t=200 by
the head scan first, then A at t=0 and B at t=100 by the history scan; `identityBurst` and `burstAlert`), one in
`test/handoff-check.test.ts` (item 11 #1); the AF-25, AF-22 and bond-refresh tests follow the changed behaviour.
Item 9 is not checked on Node 24.11 itself (not installed here; 24.21 prints no SQLite warning either way).

**Found, not fixed (for M).**
1. Item 2's no-idle-lane reset: with one crank wallet, the lane is busy from a send until it settles, so every P8 tick
   in that time resets the streak; a full pass then needs N ticks in a row with an idle lane. On a busy single-lane
   host the preflight may rarely say stoppable. More crank wallets, or a quiet period, gets it there.
2. `deploy/compose.yaml` `keeper-ledger` mounts only `operations.json` and `ledger.json`: since item 5 the ledger reads
   `webhookFile`, so under compose it crash-loops unless the webhook file is mounted too. Railway (one container,
   `/state`) is not affected. The path is not known here, so the mount was not added.
3. A rollback marks the orphaned claims' alerts (`orphanedAt`) but not `p9:identity-burst:*`; it is an event (resolved
   at delivery), but its payload can still name orphaned claims.
4. `docs/POTATO_HOST_HANDOFF_DRAFT.md` line 22 (README's "current first-host checklist", 2026-10-06) still runs the
   full mode.
5. `verify-census.ts` scrubs what it prints and writes, but an uncaught error (a fetch failure, a JSON-RPC error body
   thrown as its message) is printed by Node unscrubbed. No URL is in them as far as known.
6. `docs/census-independent-2026-10-06.json` and its gzip fixture still record `url` (the official drpc host): left as
   recorded. The P9 audit final AF-22 row and AF-25 decision text describe the behaviour before this run; this section
   supersedes them.
7. A failed anvil spawn emits no `exit`, so its per-instance HOME is removed only by the process-exit hook.

## Run B5 (2026-10-17)

Keeper follow-up to run B4 on `portal9/audit-final-1-keeper` (draft PR), from `594e6212`: the last fixes (AF-86), mostly
run B4's "found, not fixed" list. Commits prefixed `Keeper audit-final:`, not pushed. Same rules as runs B to B4: keeper
only, official Arc endpoints only, no RPC URL or key printed or on any command line, bond refresh stays **OFF**, no
addresses invented (synthetic ones in tests). The root `SESSION_LOG.md` is untouched and `docs/portal9/SESSION_LOG.md`
not recreated.

| Item | Row | Commit | Change |
|---|---|---|---|
| 1 | AF-24 (B4 #2) | `0ea6b955` | `deploy/compose.yaml` `keeper-ledger` mounts `/etc/argus-keeper/secrets/webhook.json` read-only at `/secrets/webhook.json`, the crank's path (the crank and holder see the whole `/secrets`). Only that file: the ledger still sees no keystore password. `deploy/operations.json.example` now names `"webhookFile": "/secrets/webhook.json"` (it named none, so a crank from the example refused to start). Compose's layout is `/config` + `/secrets`; `/state/secrets/webhook.json` is Railway's (one container). Checked: `operations.json` and webhook for crank, holder and ledger; keystores, password files and `send.json` for crank and holder; `operations.json` and the API token for the api. No compose test existed: a new static one, plus `docker compose --profile holders --profile ledger config` (exit 0; `env_file` pointed at an empty scratch file, as `/etc/argus-keeper/keeper.env` does not exist here). |
| 2 | AF-24c (B4 #4) | `c9ebd4fa` | `docs/POTATO_HOST_HANDOFF_DRAFT.md` step 3: `handoff-check.ts --pre-deploy` before Portal 9 deploys, `--post-deploy` after. Its closing note: only the full mode refuses a sending host. |
| 3 | AF-25 (B4 #1) | `89b85e20` | `p8LanesSettling`: a P8 tick with no idle lane is progress, not a stall, when every crank lane is busy settling this keeper's own P8 send (not halted, still eligible, every pending journal row a P8 non-cancel send, no `module-gated` alert for the wallet). Such a tick keeps the streak, adds nothing and leaves `lastPlannedAt`. Still a stall: gated, cancel or non-P8 work, a halted or ineligible (underfunded, deferred) lane, an underfunded refusal. |
| 4 | AF-34 (d) (B4 #3) | `48ca3524` | The identity rollback recomputes each `p9:identity-burst:*` alert whose `claims` include an orphaned claim. If the surviving claims are still a burst (`identityBurst`), they become its `claims` and `identities`. If not, the alert is resolved and marked `orphanedAt`. Either way the orphaned claims move to `orphanedClaims`. |
| 5 | AF-26b (B4 #5) | `e7d1eb9c` | `verify-census.ts`: everything after the imports runs in one `try`; any error prints `scrub(message)` only (no stack, no cause) and exits 1. |
| 6 | R2-K-14 (B4 #7) | `65c0dfa2` | `anvilHome()` returns `release()`; `test/fakes/anvil.ts` calls it on a spawn `'error'` (which may never emit `exit`), so the HOME goes at once, not at process exit. |
| — | — | (this record) | This section; the `p9:identity-burst` catalogue row names the rollback. |
| — | AF-25 (B5 found #4) | (follow-up) | `docs/CUTOVER_RUNBOOK.md` step 0's preflight paragraph names the current rules: the stall reset, 120 s `lastPlannedAt`, crank wallet alerts (`6ef4bfaf`) and the settling exception (`89b85e20`). |

**No new config keys, environment variables or alert keys.** Changed: `operations.json.example` gains `webhookFile`;
compose's ledger gains one read-only mount; the `p8:cutover-pass` record's `stall` stays `null` on a settling tick;
a `p9:identity-burst` payload may carry `orphanedClaims` (and `orphanedAt` when resolved by a rollback).

**Tests (local; hosted CI still blocked, AF-28).** At `65c0dfa2`, macOS, Node 24.21.0 (`/opt/homebrew/opt/node@24`),
anvil 1.7.1: typecheck clean; `npm test` **707 tests, 706 pass, 0 fail, 1 skipped** (the real-snapshot import, as
before), 87 s (run B4: 701, 700 pass); `npm run test:a6` 1/1 (250 s); `GK_CRASH_KILLS=100` SIGKILL store test 1/1 (17 s). New tests: `test/audit-final-b5.test.ts` (5: compose
mounts, the single-lane pass reaching stoppable, the crank's wiring, verify-census's scrubbed error, the anvil HOME on
a failed spawn) and one in `test/p9-monitor.test.ts` (a reorg orphaning one, then two, of a four-claim burst). The B4
crank-source assertion follows item 3. Item 6's test was also run without the fix: it fails (`no HOME left registered`).

**Found, not fixed (for M).**
1. Item 4 recomputes the burst alert only. A surviving claim's own `p9:identity:*` alert keeps its `burst` payload
   (`claims`, `identities`), which can still list orphaned claims. A recomputed burst keeps its key `firstTs`, even when
   its earliest surviving claim is later.
2. The identity rollback resolves the claims' own alerts without setting `resolved_at` (as before this run; the burst
   alert now sets it).
3. Item 3: a settling tick does not move `lastPlannedAt`. If a P8 send stays pending longer than 120 s (rebroadcasts),
   the preflight says "no P8 transaction can go out", which overstates it. It still blocks, rightly.
4. `docs/CUTOVER_RUNBOOK.md` step 0's preflight paragraph lists the reasons from before run B4. It does not name the
   stall reset, the 120 s plan freshness, crank wallet alerts or this run's settling rule.
5. Compose: `keeper-crank` and `keeper-holder` mount all of `/etc/argus-keeper` at `/config`, so the secrets are also
   readable under `/config/secrets` (same containers, read-only). `docs/RAILWAY.md` line 26 names only the `holders`
   profile, not `ledger`.
6. The B4 list's #6 (the recorded `url` in `docs/census-independent-2026-10-06.json` and its fixture) stands.

*Note (run B10, 2026-10-21): item 1's "the crank and holder see the whole `/secrets`" and #5 describe compose before
run B8 item 5 (`6d85b79d`): the crank and holder now get the webhook file and their own `secrets/crank` or
`secrets/holder` only, and a tmpfs hides `/config/secrets` (`docs/GK-5_OPERATIONS.md`). #5's `docs/RAILWAY.md`
profile sentence was fixed in run B8 item 5 and its systemd sentence in run B9 item 3. Do not copy this layout.*

## Run B6 (2026-10-19)

Keeper fixes from Andrew's heavy pass round 3 ("R3") on `portal9/audit-final-1-keeper` (draft PR), from `c10cc6c6`;
M confirmed on 2026-10-19: take every R3 recommendation. Commits prefixed `Keeper audit-final:`, each citing its AF row
and R3; not pushed. Same rules as runs B to B5: keeper only, official Arc endpoints only, no RPC URL or key printed or on
any command line, bond refresh stays **OFF**, no addresses invented (synthetic ones and `paid-node.example.com` in
tests), Node 24. The root `SESSION_LOG.md` is untouched and `docs/portal9/SESSION_LOG.md` not recreated. The contract
ABIs are **not** re-vendored here (run A5 changes the contracts in parallel; run B7 syncs them).

| Row | Commit | Change |
|---|---|---|
| AF-113 (R3 High) | `9179ac26` | `deploy/Dockerfile` and `deploy/Dockerfile.railway` copy `scripts/rpc-env.ts`, which `probe.ts`, `finality-probe.ts` and `cutover-compare.ts` import (AF-26c): without it all three failed at import in the image, so the K2 cutover preflight could not run on Railway and the CI `image` job's `--help` loop failed. Every shipped script's import closure was checked: only `src/`, `node:` built-ins and the runtime dependencies (`viem`, `yaml`). New image test: `deploy/image-check.mts` runs inside a built image (imports every `scripts/` file, starts every operator command with `--help`); `deploy/image-test.sh` builds both Dockerfiles and runs it in each, or checks given image tags. The CI `image` job also builds `deploy/Dockerfile` and runs the test against both images (in place of the hardcoded loop). `npm test` checks the COPY lists' import closure and replays the check without Docker on a tree staged from each Dockerfile. |
| AF-114 | `4ba6bf3a`, `96527d89` | `rpc.drpc.mainnet.arc.io` is retired (M, 2026-10-16). `OFFICIAL_ARC_RPC_HOSTS` and `p8-protocol-fees.ts` `OFFICIAL_RPCS` are `rpc.mainnet.arc.io` only, so the keeper (`config-invalid:rpcHosts`), `handoff-check` and every script on `rpc-env.ts` refuse the drpc host, and it is registered as a secret like any other URL. **The allowlist is `rpc.mainnet.arc.io`, `rpc.paidNodeHosts` and loopback IP literals.** `keeper.env.example` (`KEEPER_RPC_URLS=https://rpc.mainnet.arc.io`), the help of `probe`, `finality-probe` and `cutover-compare`, `rpc-env.ts`, `gk4-fork.ts`, `docs/GK-5_OPERATIONS.md` and steps 0 and 3.1 above follow. Measurement evidence and the run records above are left as recorded. |
| AF-115 | `7bf1c8cb` | (a) The webhook host is pinned: exactly `api.telegram.org` (Telegram) or `discord.com` (Discord), default port, plus a loopback IP literal for tests (`WEBHOOK_HOSTS`); a look-alike (`discord.com.evil.example`) is refused at startup and by `handoff-check`, naming the rule, never the URL. (b) `deliverAlerts` keeps the distinct alerts refused since the last delivery (`alerts:delivery` `refusedKeys`), across passes: two with no delivery between them set `failingSince` (G-7), so a dead channel whose alerts arrive one at a time turns `/healthz` unhealthy; one poison message alone still does not. (c) R-SND-5: the value is normalised (trailing `# comment`, surrounding quotes, `0X`) before the 32-byte hex check; names also match `PRIVATE-KEY`, `PRIVKEY`, `SIGNER_KEY`, `DEPLOYER_PK`, `RECOVERY_PHRASE`. (d) The crank's module checks are `src/processes/crank-modules.ts` `checkCrankModules`, run by the crank and by `handoff-check` (every mode): `v3.yaml` in MONITOR without a ledger policy, or `p6p7.yaml` with params, fails the check as it fails the crank. (e) `registerUrlSecrets` registers each query value (`?apikey=K` registers K) and each path segment decoded and encoded; the webhook registers the Telegram bot token on its own; the crank catches a config refusal at start and prints only `keeper-crank refused to start: <scrubbed message>` (no stack); `KEEPER_RPC_CAPS` problems name the entry index and a host-shaped key only (a pasted URL was echoed lower-cased, past the scrub); `deliverAlerts` and `notifyDirect` scrub the body (round-2 L-3). |
| AF-116 | `c9b7fd7f` | (a) `endpointIdentity` (scheme and host in lower case, no default port, unreserved `%`-escapes decoded, no trailing slash): an endpoint with the identity of an earlier one is **refused** as that endpoint spelled another way (as an exact duplicate always was), so one node cannot count twice for the two-endpoint settle rule or the gas price cross-check; `KEEPER_RPC_SEND_URLS` matches its read URL by identity. (b) `KEEPER_RPC_CAPS` is parsed whole or refused: one `=`, each cap exactly `name:n` (known name, whole number ≥ 1), a cap once per host, a host once. (c) `Store.open` refuses a gap in `schema_migrations` (versions must be 1..n; the count check let 1, 2, 4 skip 3); `readMigrations` refuses a `.sql` file off the numbering rule (`0021.sql`, `21.sql`, `021.SQL`). (d) `recordNoopBackoff` keeps the later `next_block` (an older no-op receipt cannot shorten a hold); `operations.json` refuses the zero address as a wallet; `KEEPER_KEYSTORES` entries are compared by resolved path (realpath) and by the address their JSON states (not decrypted). |
| — | (this record) | This section. |

**No new config keys or environment variables.** Changed: the official host list is `rpc.mainnet.arc.io` only
(**deploy input:** if Railway's `KEEPER_RPC_URLS` lists `https://rpc.drpc.mainnet.arc.io`, remove it before the next
start, or the keeper refuses to start; not checked from here); the webhook host is pinned; `KEEPER_RPC_CAPS`, `KEEPER_RPC_URLS` (same node twice),
`KEEPER_KEYSTORES` (same file or address twice), a zero-address wallet and an off-rule migration file are refused where
they were accepted. The `alerts:delivery` runtime record gains `refusedKeys`. New files: `deploy/image-check.mts`,
`deploy/image-test.sh`, `src/processes/crank-modules.ts`. No new alert keys.

**Tests (local; hosted CI still blocked, AF-28).** At `c9b7fd7f`, macOS, Node 24.21.0 (`/opt/homebrew/opt/node@24`),
anvil 1.7.1: typecheck clean; `npm test` **728 tests, 727 pass, 0 fail, 1 skipped** (the real-snapshot import, as
before), 88 s (run B5: 707, 706 pass); `npm run test:a6` 1/1 (282 s); `GK_CRASH_KILLS=100` SIGKILL store test 1/1
(16 s); `docker compose --profile holders --profile ledger config` exit 0 (`env_file` pointed at an empty scratch file,
as in run B5). New tests: `test/audit-final-b6.test.ts` (21). Older tests that used drpc as a second official endpoint
use a loopback literal or the pinned paid node. **The image test was not run in Docker:** Docker Desktop was started
but its daemon never answered on this Mac (runs B to B5 recorded the same), so neither image was built here. The same
check ran in `npm test` on trees staged from each Dockerfile (passes; fails, naming the three commands, without
`rpc-env.ts`). Run `keeper/deploy/image-test.sh` where Docker works, or let the CI `image` job run it.

**Found, not fixed (for M).**
1. `src/core/supervisor/environment.ts` keeps crank and holder keystore paths apart with `path.resolve`, not
   `realpath`, so a symlink passes it. Not exploitable as a second lane: the wallet roles in `operations.json` bind
   one address to one role and both processes refuse a keystore whose address has another role.
2. Same class as AF-116 (d)'s first item: a skip-reason receipt (`module.ts` `receipt` → `planner.reschedule` →
   `P9Store.schedule`) overwrites `p9_groups.next_block`; one from an older block (ROOM: `block + 1`) can shorten a
   newer `EXECUTED` hold. Only the no-op backoff was in scope.
3. Alert payloads are stored as raised (`raiseAlert`); only the log line and, since AF-115 (e), the webhook body are
   scrubbed. `/status` lists alert keys only, so nothing is served, but the store file on the volume can hold a URL an
   alert payload quoted.
4. AF-116 (a) refuses a second spelling rather than dropping it silently, as exact duplicates always were: a
   `KEEPER_RPC_URLS` that lists one node twice now stops the start (`config-invalid` path), it does not run on one.
5. The keystore address comparison uses the `address` field of the keystore JSON; a keystore without one is compared
   by path only until the crank or holder opens it (both refuse a second lane on one address then).
6. A webhook on a loopback IP literal passes validation on any host, as the tests need; in production it fails every
   delivery, which G-7 reports after `DELIVERY_FAILING_MS`.

## Run B7 (2026-10-19)

The keeper synced to the final Portal 9 contract build (P9 audit final changes, phase 2), on
`portal9/audit-final-1-keeper`, from `765185f3`. Commits prefixed `Keeper audit-final (run B7)`, one per item; not
pushed. Same rules as runs B to B6: keeper only, no RPC or network call, no RPC URL on any command line, bond refresh
stays **OFF**, synthetic addresses only, Node 24 (24.21.0). The root `SESSION_LOG.md` is untouched.

**Contracts vendored:** `~/argus/p9-af-contracts`, `portal9/audit-final-1` at
**`45f3f996070da561dccc3e6bba324cb7a66d2c42`**, its finished build `contracts-portal9/out` (run A5c, Foundry 1.7.1;
not rebuilt here). Read first: the deploy-scripts report §12, spec v2.32 §0.24 and R-POR-9, `P9_AUDIT_FINAL_CHANGES.md`
§4.10 (AF-100 to AF-122). Every first-party compiler input matched its keccak256 (no stale artifact). Re-run under
Node 24 after the commits: byte-identical.

**PINS diff** (`PINS.json`, functions and events; still 486 pins). Changed: none (a changed signature is a remove plus
an add). Removed: `ArgusV6Portal` `Launched(address,address,address,bytes32,address,address,address,uint256,uint8,
bytes32,bytes32,uint16,uint16,uint16[4],uint16,int24,int24,uint256,uint256)` `0xbeab4017…dc24a4c`. Added:
`ArgusV6Portal` `Launched(…,uint256,uint256,address)` **`0x9ad211c1348d630e40d203775284d9a4f7fb8a8fd5afc7395c3525bbcd210c73`**
(AF-121). Outside `PINS.json` (errors and names): `BundleCrossedTheBond()` removed (AF-100);
`ContractLauncherWithoutWallet()` added (AF-101); `hookInitCodeHash`, `predictEscrow`, `predictToken` name their first
argument `launcher` (was `creator`; AF-120; same selectors). Only `ArgusV6Portal.json` changed; the other eleven ABIs
are byte-identical (the TakeoverDesk's AF-102 is behaviour only). `SOURCES.json`: the commit and the moved source
hashes.

| Item | Commit | Change |
|---|---|---|
| 1 | `d0c40dff` | `scripts/vendor-p9.ts` takes the source commit as a **required third argument** (no default; `rev-parse --verify <rev>^{commit}`); the hard-coded `e8faa2af` is gone. `abi/p9/*.json`, `PINS.json`, `SOURCES.json` regenerated; the commit and topic0 pins in `p9.test.ts` / `lane-removal.test.ts`. (Alone, this commit fails the old 19-word launch vector in `p9.test.ts` by design: the strict decoder refuses it; 2a replaces it.) |
| 2a (AF-121) | `3575536b` | `P9Reader.decodeLaunch` returns `LaunchedArgs` (creator and launcher side by side), strict 20-word decode, refuses the old shape and a zero launcher. Tests: the literal vector is 20 words (creator from topic 2, launcher from the last word, the first 19 at their old offsets) in `p9.test.ts`; topic0 in `lane-removal.test.ts`; a full round-trip in `vault-delta.test.ts`. `soak/contracts/SoakMocks.sol`: `Launched` and its emit carry `launcher` (msg.sender); `soak/artifacts/SoakMocks.json` rebuilt with `node soak/build-mocks.ts` (`--check` passes, fidelity clean); soak `LaunchInfo` records `creator` and `launcher`. Row B above: vendored at `45f3f996`. |
| 2b (J11, AF-101, AF-120) | `3676926f` | `scripts/rehearse-p9.ts` `checkLaunchedBy`: every canary's `Launched.launcher` must be the Safe (one log per token); `creatorOfRecord == Safe` alone proved nothing about who launched. The report records `launcher` beside `creator`. Comments at the two creator-of-record reads. The uses are listed below. |
| 2c (J10, AF-100) | `8a17c08e` | No error map, alert or test named `BundleCrossedTheBond` (revert names come from the ABIs, which lost it in item 1). No keeper check reads the bond from the tick: the bond-refresh duty asks the hook's `bonded()`. New test: a launch-block buy past the bond with `bonded()` false is still unbonded (refreshed within the band); `bonded()` true (the next block's first public swap) stops it. |
| 2d (AF-101) | `3e802f65` | `ContractLauncherWithoutWallet()` decodes from the vendored Portal ABI; `revertName` and the `reverted:<token>:<group>` payload say `ContractLauncherWithoutWallet()`. Test in `vault-delta.test.ts` (and `BundleCrossedTheBond()` decodes from no line ABI). |
| 2e (AF-102) | `12285ce3` | The keeper never modelled a refund: it expires lapsed PENDING applications and plans `withdrawRouterFees` whenever the live `routerFeesOwed` is non-zero, proved by `RouterFeesWithdrawn` with no expected amount, so a rejection's fee just makes the crank's amount larger. Nothing expected the fee back on REJECTED. New `test/audit-final-b7.test.ts`. Soak mock fix: `SoakDesk.expire` set status 3 (REJECTED in `IArgusV6TakeoverDesk.Status`); now 4 (EXPIRED); artifact rebuilt. |
| 2f | — | Nothing else: the PINS diff is `Launched` only, and the keeper calls none of the renamed prediction views. |
| 3 #2 (B6 #2) | `891f3809` | **Migration 021**: `p9_groups.hold_block`, the block a crank group's hold was decided at (nullable). `P9Store.schedule` takes it (every caller passes its planning or receipt block); `P9Module.receipt` ignores a crank receipt, skipped or EXECUTED, whose block is below the stored hold's block (no reschedule, no state read). Same block or newer applies; a pre-021 hold (NULL) is not compared. Test in `audit-final-b7.test.ts`; the migration-count pins move 20 → 21. |
| 3 #3 (B6 #3) | `ffbfa863` | `raiseAlert` stores `alertPayloadJson(payload)`: the logger's rules (new export `redactFields`: `Secret` values, secret-named fields, every registered secret value: RPC URLs, their query values and path segments, the webhook token) plus every URL reduced to scheme and host (`safeUrl`), registered or not. The log line is the stored payload; the identity-burst recompute writes through it too. Test: a payload with a registered RPC URL and its key, an unregistered URL, `privateKey` / `apiKey` / `authorization` / `Secret` fields and a bot token is stored and logged redacted. |
| — | (this record) | This section. |

**Creator vs launcher, every P9 use.** *Launcher* (the address key, who launched): `P9Reader.decodeLaunch`'s
`launcher`; `rehearse-p9.ts` `checkLaunchedBy` and the report's `launcher`; soak `LaunchInfo.launcher` and the mock's
`Launched`. The keeper predicts no address and derives no salt (it never calls `predictToken` / `predictEscrow` /
`predictLocker` / `hookInitCodeHash`), so nothing else keys on the launcher. *Creator of record* (ownership, payouts,
the CreatorRegistry): `P9Planner.assertWallets` (R-CR-7: `creatorOfRecord` and `payeesOf`); `P9Planner.creators`
(`claimCreatorLeg` per payee); `events.ts` `CreatorClaimed` proof (`byCreatorOfRecord` must be false); `receipts.ts`
`claimCreator*` overload checks; `status.ts` `creatorAccrued` / `creatorDrawn`; `monitor.ts` CTO snapshot
(`creatorOfRecord`, `payeesOf`, `identityKeyOf`, `lastActive`) and `payeesOf` for the activity read; `follower.ts`
(CreatorRegistry events); `isolation.ts` and the R-CR-7 notes; `rehearse-p9.ts` `creatorOfRecord == Safe`; the
decoded `creator`. (The `creator` columns of `launches` / cutover / P8 are Portal 6/7/8, not P9.)

**No new config keys or environment variables.** New: migration `021.sql` (applied on the next start of any
process that opens the store), `test/audit-final-b7.test.ts`, the exports `LaunchedArgs`, `checkLaunchedBy`,
`P9Store.holdBlock`, `alertPayloadJson`, `redactFields`. No new alert keys. `scripts/vendor-p9.ts` now needs the
commit argument.

**Checks (local; hosted CI still blocked, AF-28).** At `ffbfa863`, macOS, Node 24.21.0
(`/opt/homebrew/opt/node@24`): `npm run typecheck` clean; `npm test` **736 tests, 735 pass, 0 fail, 1 skipped** (the
real-snapshot import, as before), 88 s (run B6: 728, 727 pass, 1 skipped); `npm run test:a6` 1/1 (241 s);
`handoff-check` on the CI `image` job's synthetic fixture, run without Docker (paths outside `/config`, the RPC URL in
a script's environment, never on a command line): full mode SEND=0 exit 0 with the expected line, SEND=1 refused,
`--pre-deploy` exit 0 (the three P9 conditions deferred), `--post-deploy` exit 0 (all five `ok`);
`node soak/build-mocks.ts --check` matches; `soak/lib/fidelity.ts` no mismatches. **`deploy/image-test.sh`: not run:
no Docker** (the daemon is not running on this Mac).

**Found, not fixed (for M).**
1. The P9 registry (`p9_launches`) is filled from the Portal's `launches(token)` record, which carries neither the
   creator nor the launcher, so no keeper store records either for a P9 launch; "launcher next to creator" is in the
   decoded event, the soak's `LaunchInfo` and the rehearsal report. Storing both would need a `Launched` log scan in
   discovery (and reorg handling for it).
2. `rehearse-p9.ts` now requires a `Launched` log per launch with the new topic0, so it fails against the committed
   `.anvil` rehearsal set, which predates the run A5 / A5b / A5c builds (deploy-scripts report §10, §12); the next
   full rehearsal (run A6) regenerates it.
3. The bond-refresh duty skips an unbonded launch whose reference tick is past the bond by more than
   `BOND_NEAR_TICKS` (its band is symmetric). Unchanged by J10, but J10 makes that state reachable in the launch block
   itself; the latch then prices on the stored bond price. The duty stays OFF.
4. 3 #2 also ignores an older **EXECUTED** receipt (not only a skipped one): it is older evidence than a hold decided
   from fresher views. A same-block receipt still applies.
5. 3 #3 reduces URLs in alert payloads only. Log lines keep the logger's rules (registered values, names, `Secret`),
   so an unregistered URL with a key in its path can still reach a log line. Alert rows stored before `ffbfa863` are
   not rewritten.
6. This Mac's default `node` is 26.10.0, outside `engines` (`>=24.11.0 <25`); every recorded figure above is from Node
   24.21.0.

## Run B8 (2026-10-21)

The keeper's last fixes before the Potato hand-off, on `portal9/audit-final-1-keeper`, from `e84f5648`. Commits
prefixed `Keeper audit-final (run B8)`, one per item; not pushed. Same rules as runs B to B7: keeper only, no RPC or
network call, no URL on any command line, bond refresh stays **OFF**, synthetic addresses only, Node 24 (24.21.0). The
root `SESSION_LOG.md` is untouched. Historical evidence files that record old URLs are left as they are.

| Item | Commit | Change |
|---|---|---|
| 1 | `cccbc33e` | `handoff-check` builds and checks the holder environment only when `operations.json` sets `holderFile`, as `src/processes/service.ts` starts the holder only then. A sending host with no `holderFile` and no holder keystores passes (it printed a bare `handoff check failed: Error`). With a `holderFile`, the holder's refusals are now `HolderEnvironmentError` (`src/core/supervisor/environment.ts`, fixed text, no path), shown by `handoff-check` as `OperatorConfigError: holderFile is set, so the service starts the holder, which refuses: HolderEnvironmentError: Sending holder service requires KEEPER_HOLDER_KEYSTORES`. Step 3.5's list, step 6 and B3's finding 2 corrected. Tests in `test/handoff-check.test.ts`. |
| 2 | `317b6a6c` | `cutover-compare.ts` writes its report and its failure message through `scrub()` (new exported `main`) (B3 #4). `allowedRpcUrls` names an unreadable operations file by its error code (`KEEPER_OPERATIONS_FILE cannot be read (ENOENT)`), never its path; a JSON error by name only (B3 #5). |
| 3 (AF-129) | `ba59bd2c` | The logger reduces every URL in a log line (message and every field, any depth) by `safeUrl`, registered or not, after its three existing rules: `withoutUrls`, moved from `core/alerts` to `core/log`, so log lines and stored alert payloads follow one rule. A `file:` URL (a stack frame's module path: no host, no key) is kept, in both. **No migration for alert rows stored before `ffbfa863`:** they exist only in test and rehearsal stores, never in production, because this keeper has not been deployed. |
| 4 | `12205d9a` | Crank and holder keystore paths are compared by realpath (a path that does not exist yet keeps its resolved form), so a symlink to the crank's file, or a symlinked directory above it, is refused (B6 #1). B6 #5 left as is: **Foundry 1.7.1's `cast wallet new` writes `crypto`, `id` and `version`, no `address`** (checked in this run with a throwaway key in a scratch directory, deleted), as `src/core/signer/keystore.ts` already recorded on 2026-10-05; refusing a keystore without an address would refuse every key Potato creates. Such keystores are compared by path (now realpath) and, once opened, by the derived address. Tests for both. |
| 5 (B5 #1, #2) | `a2f0b1c4` | The identity rollback also recomputes a surviving claim's own `p9:identity:*` alert's `burst` (claims, identities, `orphanedClaims`; `burst.orphanedAt` when the survivors are no longer a burst; the claim's alert itself stays). A burst that still holds takes its earliest surviving claim's time as payload `firstTs`; the key, the alert's identity, keeps the first one. Orphaned claims' alerts are resolved with `resolved_at` set. |
| 5 (B5 #3) | `bde516c2` | The crank records `settling: true` on a P8 tick that planned nothing because every crank lane was settling our own P8 send. The cutover preflight still blocks when the last plan is over 120 s old, but then says the lane is still settling its P8 send, not "no P8 transaction can go out". `lastPlannedAt` keeps its meaning. |
| 5 (B5 #5) | `6d85b79d` | Compose: `keeper-crank` and `keeper-holder` get the webhook file and their own `secrets/crank` or `secrets/holder` only; an empty tmpfs hides `/config/secrets`. Neither sees the API token or the other role's keystores. Layout in `docs/GK-5_OPERATIONS.md`; `docs/RAILWAY.md` names both profiles (`holders`, `ledger`). |
| 6 | `e7b92200` | `POTATO_HOST_HANDOFF_DRAFT.md`: `finality-probe.ts /state/finality-quicknode.json --first`. `CUTOVER_RUNBOOK.md`: without `eth_simulateV1`, the degraded fallback with `rpc:simulate-fallback`. 1.4's raw-key list matches `src/core/signer/env.ts` `RAW_KEY_NAME` (PRIVKEY, SIGNER_KEY, DEPLOYER_PK, RECOVERY_PHRASE, the hyphenated forms, the value normalisation). P9-H5 closed (vendored by run B7 at `45f3f996`; the deploy uses that build or re-vendors at `$AUDIT`); §0's count: 8 DONE, 24 POTATO INPUT. `keeper.env.example`: 125 gwei. The shadow length is open item C3 in step 5, row C3 and runbook §A.1, with 72 h and 24 h and their reasons. |
| 7 | `75e2ac48` | Examples with placeholder addresses and no secrets: `config/modules/p8.yaml.example`, `p9.yaml.example` (bondRefresh off), `deploy/p9-monitor.json.example` (twapGuard band shown), `webhook-telegram.json.example`, `webhook-discord.json.example`, `holders.json.example`, `ledger.json.example`, and `deploy/EXAMPLES.md` (where each goes, what to replace; the monitor's band, thresholds, tiers and venues are deploy-day measurements). `send.json.example` lists `p8` and `holders`; `operations.json.example` has `rpc.paidNodeHosts`. `test/examples.test.ts` loads every example through the real validators and runs `handoff-check` (full and `--post-deploy`) on a host built from them. |
| 8 | `33054a3e` | `.github/workflows/keeper.yml` also runs on pull requests into `portal9/**`, as `portal9.yml` does. YAML parsed locally only. |
| — | (this record) | This section. |

**No new config keys or environment variables.** New: `HolderEnvironmentError`, `withoutUrls` (moved), the
`P8PassRecord.settling` field, `cutover-compare.ts` `main`, `test/audit-final-b8.test.ts`, `test/examples.test.ts`, the
example files and `deploy/EXAMPLES.md`. No new alert keys, no migration. Compose's secrets layout changed (item 5).

**Checks (local; hosted CI still blocked, AF-28).** macOS, Node 24.21.0 (`/opt/homebrew/opt/node@24`): `npm run
typecheck` clean; `npm test` **745 tests, 744 pass, 0 fail, 1 skipped** (the real-snapshot import, as before), 88 s
(run B7: 736, 735 pass, 1 skipped); `npm run test:a6` 1/1; `handoff-check` on the CI `image` job's synthetic fixture,
run without Docker (paths outside `/config`, the RPC URL in the script's environment): full mode SEND=0 exit 0 with the
expected line, SEND=1 refused; `--pre-deploy` exit 0 with the expected line (the three P9 conditions deferred), and
refused against `p9.yaml` MONITOR naming `--post-deploy`; `--post-deploy` exit 0 (all five `ok`), SEND=0 and SEND=1
with no `holderFile` and no holder keystores (item 1). **`deploy/image-test.sh`: not run: no Docker** (the daemon is
not running on this Mac), so item 5's compose change is checked by the compose test only.

**Found, not fixed (for M).**
1. `handoff-check`'s other refusals that are plain `Error`s (`first host run must use KEEPER_SEND=0`, `API token file is
   too short`, `invalid send control file`, …) still print as `handoff check failed: Error`. The CI job relies on the
   SEND=1 refusal naming no cause; their messages name no path either and could become `OperatorConfigError`.
2. Item 5 (B5 #5) is not run under Docker: the tmpfs over `/config/secrets` inside a read-only bind mount, and the
   `docker compose config` render, are unverified here. Existing compose hosts must move their keystores into
   `secrets/crank/` and `secrets/holder/` and update `keeper.env`'s paths.
3. Item 3 keeps `file:` URLs, in logs and now in stored alert payloads too (run B7 reduced them there).
4. B5 #1: a per-claim alert raised as critical because of a burst stays critical after its burst is gone (only its
   payload changes); the burst alert's key keeps its first `firstTs`.
5. Item 7: `holders.json.example`'s start blocks are `0` (placeholders: each must cover its portal's tracker history),
   and `--post-deploy` needs at least one keeper wallet, so the example's empty `wallets[]` passes the full mode and
   `--pre-deploy` only.
6. `docs/RAILWAY.md`'s systemd sentence names `argus-keeper@holder` but not `argus-keeper@ledger`.
7. The K-1 audit text (§0) still quotes "the example's 200 gwei": a record of the finding, left as written.

*Note (run B10, 2026-10-21): #1 was fixed by run B9 item 1 (every refusal is named) and #6 by run B9 item 3.*

## Run B9 (2026-10-21)

The keeper's three remaining fixable items before the Potato hand-off, on `portal9/audit-final-1-keeper`, from
`09850bac`. Commits prefixed `Keeper audit-final (run B9)`, one per item; not pushed. Same rules as run B8: keeper only,
no RPC or network call, no URL on any command line (the fixture's RPC URL is set inside a script's environment), Node 24
(24.21.0). The root `SESSION_LOG.md` is untouched.

| Item | Commit | Change |
|---|---|---|
| 1 (AF-160, B8 #1) | `1943a957` | Every plain `Error` `handoff-check` could surface is a named `OperatorConfigError` subclass (`scripts/handoff-check.ts`), so the command line prints `handoff check failed: <Name>: <reason>; inspect host config locally`. Each reason names the setting to fix, never a path, URL or secret; the old text stays as its prefix. `statSync`/`readFileSync` errors (they named the path) become `HostFileError` by setting and code; `operations.json`'s validator errors `OperationsFileError`; `send.json` and the ledger policy's JSON errors are named by setting; `loadConfig`'s `ConfigError` (printed by name only) becomes `KeeperConfigError` with its problems, URLs as `<url>` and paths as `<path>`. A malformed `send.json` (unknown switch, non-boolean) is now `SendControlFileError`, apart from a switch left on (`SendNotOffError`). CI job `image` expects the SEND=1 run's `SendNotOffError: first host run must use KEEPER_SEND=0: KEEPER_SEND is 1` line, not any failure line (this also settles L-c8: the refusal is the sending-off gate, not `loadConfig`). Step 3's failure text updated. |
| 2 (AF-162, B8 #4) | `125b7153` | Identity rollback (`src/modules/p9/monitor.ts`): a surviving claim alert whose recorded burst named an orphaned claim has its burst recomputed from the fresh claims that still stand around it, as at raise time (its recorded burst can predate claims the backfill added), and its **severity** with it: `critical` while in a burst, else its own (`warn`/`info`, `claimSeverity`, the raise rule). A burst alert that still holds is **re-keyed** to `p9:identity-burst:<earliest surviving claim's time>` (payload `firstTs` too) and the claims' `burst.alert` follow; one that no longer holds resolves (as before). |
| 3 (AF-164, B8 #6) | `aa623940` | `docs/RAILWAY.md`: systemd starts `argus-keeper@holder` (`holderFile`) and `argus-keeper@ledger` (`ledgerFile`); the opening paragraph names the ledger child `service.ts` starts with `ledgerFile`; the isolation paragraph names the ledger's environment (no signer configuration, `KEEPER_SEND=0`) and the `keeper-ledger` heartbeat in health. The compose sentence already named both profiles. |
| — | (this record) | This section. |

**Named refusals (item 1), old text → new.** Every line is `handoff check failed: <Name>: <reason>; inspect host config locally`.

| Name | Before (printed as `Error`, reason hidden) | Now |
|---|---|---|
| `UsageError` | `OperatorConfigError: usage: …` | `usage: node scripts/handoff-check.ts [--pre-deploy \| --post-deploy]` |
| `WrongChainError` | `handoff requires Arc chain 5042` | `handoff requires Arc chain 5042: KEEPER_CHAIN_ID is N, set KEEPER_CHAIN_ID=5042` |
| `SendNotOffError` | `first host run must use KEEPER_SEND=0` | `first host run must use KEEPER_SEND=0: KEEPER_SEND is 1 (a host that already sends is checked with --pre-deploy or --post-deploy)` |
| `SendNotOffError` | `<m> must have send: false for the first host run` | `<m> must have send: false for the first host run: <m>.yaml has send: true (…)` |
| `SendNotOffError` | `all send control switches must be false` | `all send control switches must be false for the first host run: true in send.json: send, modules.p6p7 (…)` |
| `MissingSettingError` | `KEEPER_OPERATIONS_FILE is required` | `KEEPER_OPERATIONS_FILE is required: set it to the path of operations.json` |
| `MissingSettingError` | `sendControlFile is required for host handoff` | `sendControlFile is required for host handoff: operations.json has none` |
| `MissingSettingError` | `Portal 9 requires p9MonitorFile` | `Portal 9 requires p9MonitorFile: p9.yaml mode is MONITOR and operations.json has no p9MonitorFile` |
| `HostFileError` | `ENOENT: no such file or directory, stat '<path>'` / `<label> is not a regular file` | `<setting> names a file that cannot be read (ENOENT)` / `<setting> is not a regular file`; `<setting>` is `KEEPER_OPERATIONS_FILE`, `operations.json apiTokenFile`, `… sendControlFile`, `… webhookFile`, `… holderFile`, `… ledgerFile`, `… p9MonitorFile`, `KEEPER_PASSWORD_FILE`, `KEEPER_HOLDER_PASSWORD_FILE`, `KEEPER_KEYSTORES[i]`, `KEEPER_HOLDER_KEYSTORES[i]`; a module directory or file the loader cannot read: `KEEPER_MODULES_DIR or a module file in it cannot be read (CODE)` |
| `OperationsFileError` | `SyntaxError` / `operations config must be object`, `unknown operations field`, `invalid gas wallet…`, … | `KEEPER_OPERATIONS_FILE is not valid JSON` / `operations.json: <the validator's fixed text>` |
| `ApiTokenTooShortError` | `API token file is too short` | `API token file is too short: operations.json apiTokenFile holds fewer than 24 bytes, and the API requires a token of at least 24 characters` |
| `SendControlFileError` | `SyntaxError` / `invalid send control file` / (full mode) `all send control switches must be false` for a malformed file | `operations.json sendControlFile is not valid JSON` / `invalid send control file: it must be an object with only "send" and "modules"` / `invalid send control file: every switch must be true or false, and modules may name only p6p7, p8, p9, ops, holders` |
| `LedgerPolicyError` | `SyntaxError` / `invalid ledger policy` | `operations.json ledgerFile is not valid JSON` / `operations.json ledgerFile: invalid ledger policy` |
| `KeeperConfigError` | `ConfigError` (name only) | `invalid config (N): <problem>; …`, URLs as `<url>`, paths as `<path>`, registered secrets scrubbed |

Unchanged, already printed with their reason: `OperatorConfigError` for the webhook validator (H-1), the RPC host
allowlist (AF-26b), the crank's module checks (AF-115 (d)), the D-1 conditions (AF-24), `--pre-deploy` with P9 on
(AF-24c) and the holder's refusals (run B8 item 1).

**No new config keys, environment variables, alert keys or migrations.** New: the ten refusal classes and `safeProblem`
(`scripts/handoff-check.ts`), `claimSeverity` (`src/modules/p9/monitor.ts`), `test/audit-final-b9.test.ts`. Changed:
CI job `image`'s SEND=1 expectation; a burst alert's key can now change on rollback.

**Checks (local; hosted CI still blocked, AF-28).** macOS, Node 24.21.0 (`/opt/homebrew/opt/node@24`): `npm run
typecheck` clean; `npm test` **749 tests, 748 pass, 0 fail, 1 skipped** (the real-snapshot import, as before), 89 s
(run B8: 745, 744 pass, 1 skipped; +2 in `test/handoff-check.test.ts`, +1 in `test/p9-monitor.test.ts`, +1 in
`test/audit-final-b9.test.ts`); `npm run test:a6` 1/1; `handoff-check` on the CI `image` job's synthetic fixture, run
without Docker (paths outside `/config`, the RPC URL in the script's environment): full mode SEND=0 exit 0 with the
expected line, SEND=1 refused with `SendNotOffError: first host run must use KEEPER_SEND=0: KEEPER_SEND is 1 (…)`;
`--pre-deploy` exit 0 with the expected line, and refused against `p9.yaml` MONITOR naming `--post-deploy`;
`--post-deploy` exit 0 at SEND=0 and SEND=1 (all five `ok`). On the same fixture: a short token
`ApiTokenTooShortError`, a true switch `SendNotOffError`, a broken `send.json` `SendControlFileError`, a bad argument
`UsageError`. **`deploy/image-test.sh`: not run: no Docker** (the daemon is not running on this Mac).

**Found, not fixed (for M).**
1. Historical evidence still shows the old bare line: §C's `handoff-check` row (`With KEEPER_SEND=1: handoff check
   failed: Error`) and `docs/HANDOFF_COMMANDS_2026-10-06h.md`. Records of what ran then; left as written.
2. Item 2: a burst whose new key is already held by another alert row keeps its old key (payload `firstTs` updated).
   A claim alert lowered from `critical` is not re-announced (the webhook re-sends on escalation only); the lower
   severity shows in the row and `/status`.
3. Item 1: `KeeperConfigError` prints a YAML parse error's first line as the loader records it (the `yaml` library's
   first line names the position, not content); the refusals that were already `OperatorConfigError` keep that
   generic name.
4. Run B8's #2 (compose tmpfs under Docker), #3 (`file:` URLs kept), #5 (example start blocks, empty `wallets[]`) and
   #7 (K-1 quote) stand as recorded.

## Run B10 (2026-10-21)

The last stale lines in the keeper docs before the Potato hand-off, on `portal9/audit-final-1-keeper`, from
`379218e2`. Commits prefixed `Keeper audit-final (run B10)`, one per item; not pushed. **Docs only:** nothing under
`src/`, `scripts/`, `test/`, `deploy/*.example`, `config/*.example`, the Dockerfiles or the workflows changed. No RPC or
network call. The root `SESSION_LOG.md` is untouched. Historical run records are left as written, with a dated note
where they contradict runs B8 or B9.

| Item | Commit | Change |
|---|---|---|
| 1 | `71cc399e` | 1.6: workflow `keeper` runs on every PR into `arc-chain` **or a `portal9/**` branch** (run B8 item 8, `33054a3e`). §4 (2026-10-06) gets a dated note; `docs/POTATO_HOST_HANDOFF_DRAFT.md`'s evidence paragraph says the same. |
| 2 | `a6242c2b` | 1.3's `send.json` lists all five module keys (`p6p7`, `p8`, `p9`, `ops`, `holders`), as `deploy/send.json.example` and `deploy/EXAMPLES.md`: a missing key keeps that module closed. No other full `send.json` shape is quoted in this file, `docs/CUTOVER_RUNBOOK.md`, `docs/RAILWAY.md` or `docs/POTATO_HOST_HANDOFF_DRAFT.md` (the runbook names single switches only). |
| 3 | `dc3698bb` | `deploy/EXAMPLES.md` row for `config/keeper.env.example`: on Railway it maps to the service variables (1.4; Compose `/etc/argus-keeper/keeper.env`), validated by `loadConfig` in `test/config.test.ts`; replace the paths (Railway: 1.4's values) and `KEEPER_RPC_URLS`; 1.4 also needs `KEEPER_OPERATIONS_FILE` and `PORT`, which the file does not set. |
| 4 | `a4da1b71` | `docs/RAILWAY.md`: "sending mode requires explicit holder paths" only with `holderFile` set (run B8 item 1). Dated notes on records that contradict B8/B9: the 2026-10-16 `twapGuard` key (the example is now `deploy/p9-monitor.json.example`), run B5 item 1 and found #5 (compose secrets before B8 item 5), run B8 found #1 and #6 (fixed by B9), §0's K-1 "200 gwei" (125 gwei since B8), §C's SEND=1 line and `docs/HANDOFF_COMMANDS_2026-10-06h.md` (now `SendNotOffError`, B9 item 1). |
| — | (this record) | This section. |

**No new config keys, environment variables, alert keys or migrations; no code change.**

**Checks (local; hosted CI still blocked, AF-28).** macOS, Node 24.21.0 (`/opt/homebrew/opt/node@24`): `npm run
typecheck` clean; `npm test` **749 tests, 748 pass, 0 fail, 1 skipped** (the real-snapshot import), 88 s, as run B9
(`test/examples.test.ts` checks `deploy/EXAMPLES.md` names every shipped `deploy/` and `config/modules/` example);
`git diff 379218e2 HEAD --stat` lists `.md` files only.

**Found, not fixed (for M).**
1. The task named "HANDOFF step 1.2" for the variables; the variables are 1.4 (1.2 is the volume). The new row
   points at 1.4.
2. `config/keeper.env.example` uses Compose/systemd paths (`/etc/argus-keeper/…`, `/var/lib/argus-keeper/…`,
   `/run/secrets/…`) and sets neither `KEEPER_OPERATIONS_FILE` nor `PORT`; it is not a Railway copy. Out of scope for a
   docs-only run (`config/*.example`); the row says what to change.
3. `docs/POTATO_HOST_HANDOFF_DRAFT.md` step 3 says only that a failure "prints no secret values"; it does not name
   the refusal format of run B9 (not a contradiction, left).

## Run B11 (2026-10-25)

The keeper's price-route monitoring gaps found by contracts run A11, on `portal9/audit-final-1-keeper`, from
`0220297c`. Commits prefixed `Keeper audit-final (run B11)`, one per item; not pushed. Keeper only; no RPC or network
call (fakes and fixtures in every test); no URL on any command line (the fixture's RPC URL is set inside a script's
environment); Node 24 (24.21.0). The root `SESSION_LOG.md` is untouched. **M's rulings (2026-10-25):** WETH is not
admitted at deploy (the Safe admits it later); EURC gets a second TWAP route pool (Uniswap v3 fee 500); adding a price
pool always stays a Safe decision: the keeper alerts and never sends anything for it.

| Item | Commit | Change |
|---|---|---|
| 1 (A11 (a)) | `3eb75d53` | `p9:price-liquidity-warn:<quote>:<pool>` (warn): active while a route pool's measured liquidity is under `warnRatio` × its `minLiquidity`; beside the floor alert (both hold below the floor). `warnRatio` from the monitor file, default 1.5, refused unless above 1 (and at most 100), by `createP9MonitorRuntime` and by the monitor constructor. |
| 2 (A11 (b), (c), (e)) | `c06397f7` | Candidates on every configured venue, with no registered pool of the same kind: for a quote, every configured factory's QUOTE/USD pool at every configured tier, for every USD quote the registry admitted (the new cursored `quotes` stream of `QuoteAdmitted` logs from `deploymentBlock`, reorg-checked like every monitor stream), whatever venue the registered pools are on; each candidate bound to the reader of its venue kind (`priceVenues` → `priceReader` → the monitor file's `readers`; a missing or wrong-mode binding is a configuration error, never a skip) and verified against its factory as before. `priceFactories` gains `{ "kind": "v4", "manager" }`: the PoolManager's hookless pools are read from its `Initialize` logs into the `v4-pools:<manager>` stream (one-time backfill of at most 8 chunks of 1,000 blocks per pass, then only new blocks; a hooked pool is never recorded; a candidate's pool id is recomputed from its key). The scans go through the pool's `eth_getLogs` windowing, so `KEEPER_RPC_CAPS` holds. New `src/modules/p9/monitor-route.ts`. |
| 3 (A11 (d)) | `9aeb6415` | Pools compared in dollars: a v3/CL pool by its TVL (both balances in USD), a v4 pool by its in-range notional (the dollars its in-range liquidity releases over a ±2 % move, 198 ticks each way), both at the route's primary price (the registry TWAP, or the primary pool's spot when the registry cannot price). `p9:deeper-pool:<quote>:<pool>` keeps its key and holds for a candidate better in dollars than the weakest registered pool. New `p9:route-thin:<quote>` (warn): fewer than 3 route pools and a candidate over `routeThinUsd` (default 30000) in price agreement with the primary within the quote's `maxDeviationBps` over the route's TWAP window (band 0: the `twapGuard` band's `warnBps`, else 100 bps). |
| 4 (A11 (f)) | `b004d36e` | Every admitted non-USD token quote's route is checked, launched or not (a revoked quote is left alone; no router read for an unlaunched quote), at most every `routeCheckBlocks` blocks (default 600, about 5 min at Arc's 0.5 s blocks), keyed on the quote's last `prices:<quote>` block, so a failed check is retried next pass; a launched quote's TWAP guard still runs every pass. An empty population is still not a completed pass (its routes are checked first). |
| 5 | `030c283f` | `deploy/p9-monitor.json.example`: the production `priceFactories` (below), the v4 reader placeholder bound to the manager, the three new keys at their defaults; `deploy/EXAMPLES.md` says which values are production and which stay deploy-day measurements; §6's Portal 9 alert table (below); `test/examples.test.ts` still loads every example through the real validators and checks the production venues. |
| 6, 7, 8 | (this record) | Tests (in the items' commits), checks and the report-only list below. |

**New config keys (monitor file, `p9MonitorFile`; all optional with defaults).**

| Key | Default | Rule | Meaning |
|---|---|---|---|
| `warnRatio` | 1.5 | a number above 1, at most 100 | `p9:price-liquidity-warn` under `warnRatio` × `minLiquidity` |
| `routeThinUsd` | 30000 | a whole number of dollars, at least 1 | the dollar bar a candidate passes for `p9:route-thin` |
| `routeCheckBlocks` | 600 | a whole number of blocks, 1 to 1,000,000 | a quote's route check runs at most every this many blocks |
| `priceFactories[]` entry `{ "kind": "v4", "manager" }` | — | names its manager only (no `factory`, no `tiers`); an address once across all entries | the Uniswap v4 PoolManager whose hookless QUOTE/USD pools are candidates; its reader must be bound `{ "mode": "v4", "manager" }` in `readers` |

The production `priceFactories` (in the example): `[{"factory":"0xf0db7b58379503491d857dB50AC9ece64c653918","kind":"v3","tiers":[100,500,3000,10000]},
{"factory":"0xb89Df768aF2CFE637ceB352c587Fe8edAf491d03","kind":"cl","tiers":[1,10,50,100,200,2000]},
{"kind":"v4","manager":"0x8366a39CC670B4001A1121B8F6A443A643e40951"}]`. No new environment variable, no migration (the new
streams use `p9_monitor_cursors`, `p9_monitor_checkpoints` and `p9_monitor_evidence` groups `quotes` and `v4-pools`).

**Alerts (§6 Portal 9 table).** New: `p9:price-liquidity-warn:<quote>:<pool>` (warn), `p9:route-thin:<quote>` (warn),
`p9:monitor-error:quotes` and `p9:monitor-error:v4-pools:<manager>` (warn, the two new streams). Changed:
`p9:deeper-pool:<quote>:<pool>` (same key; dollars, not raw liquidity; any approved venue, v4 included);
`p9:price-liquidity:<quote>:<pool>` (unchanged logic; its row now says what the floor means). Each asks the operator to
open the Portal 9 runbook's "add or replace a price pool" procedure (being added by contracts run A12): the Safe decides,
the keeper never sends. The alert payloads carry the candidate (`kind`, `venue`, `reader`, `tier`, the pool or pool id,
`usd`, `priceUsd`, `deviationBps`, `priceSource`) so the Safe can register it without a second look-up.

**Checks (local; hosted CI still blocked, AF-28).** macOS, Node 24.21.0 (`/opt/homebrew/opt/node@24`): `npm run
typecheck` clean; `npm test` **760 tests, 759 pass, 0 fail, 1 skipped** (the real-snapshot import, as before), 88.5 s
(run B10: 749, 748 pass, 1 skipped; +11 in `test/audit-final-b11.test.ts`; `test/p9-monitor.test.ts` keeps its count,
four of its price tests rewritten for the candidate shape); `npm run test:a6` 1/1; `handoff-check` on the CI `image`
job's synthetic fixture, run without Docker (paths in a scratch directory, the RPC URL in the script's environment):
full mode SEND=0 exit 0 with the expected line, SEND=1 refused with `SendNotOffError`; `--pre-deploy` exit 0 with the
expected line against `modules-pre-deploy`, and refused against `p9.yaml` MONITOR naming `--post-deploy`;
`--post-deploy` exit 0 at SEND=0 and SEND=1 (all five `ok`), also with the B11 keys and a v4 venue in the fixture's
monitor file; `warnRatio: 1` is refused by name (`p9-monitor: warnRatio must be a number above 1`).

**Item 8 (report only, not changed): keeper lines that assume nine canaries, seven quotes at deploy, or WETH at deploy.**
- `scripts/rehearse-p9.ts:101-102`: comment "since Tooling D1 I2: seven quotes and two baskets, nine launches" (the count itself comes from the deploy config).
- `test/rehearse-p9.test.ts:15` (the GK15 banner: "seven admitted quotes plus two baskets = nine canary launches"), `:17-19` (the comment and `QUOTES` list name WETH among the seven admitted at deploy), `:26` (test name "seven-quote / nine-launch"), `:58-59` ("the current, nine"; `expectedLaunches` 9 for the full config).
- `HANDOFF.md:119` ("nine canary launches", "9 / 9 cranked"), `:205-206` ("Day 1 has nine canary launches (N = 9, 36 planning passes)").
- `docs/FOLLOWUP_2026-10-12.md:163` ("the nine-launch driver"), `:171` ("nine canary launches", "today 7 + 2 = 9").
- `docs/GK-15_DRIVER.md:5` (five admitted quotes including WETH), `:24` ("seven canary launches").
- `docs/POTATO_HOST_HANDOFF_DRAFT.md:41` ("proved seven canaries").
- Not P9 deploy assumptions, listed for completeness: `test/p6p7.test.ts:50` ("all seven quotes" is the Portal 6/7 metadata table), `scripts/census.ts:61` and `src/modules/p6p7/buckets.ts:15` (WETH in the Portal 6/7 valuation tables).

**Found, not fixed (for M).**
1. `p9:price-liquidity` (the floor) stays `warn`, as before; below it the registry refuses to price, so every launch on
   the quote stops pricing: arguably `critical`. Not changed (not asked); the new warning is `warn` as specified.
2. The v4 "in-range notional" is defined here as the ±2 % depth (`V4_DEPTH_TICKS` 198) with the in-range liquidity
   assumed to span that range: a narrower position is overstated, never understated. TVL (v3/CL) and depth (v4) are
   different measures by construction, as the task specified.
3. Price agreement uses the quote's `maxDeviationBps`; a single-source quote's band is 0 (PRICE-1), so the
   `twapGuard` band's `warnBps` is used when configured, else `ROUTE_AGREEMENT_FLOOR_BPS` (100). Without that fallback
   EURC's fee-500 pool could never qualify.
4. The `v4-pools` stream records every hookless pool the manager initialized since `deploymentBlock` (any pair), so a
   quote admitted later (WETH) finds pools initialized before its admission; the table is bounded by the chain, not by
   config (no prune). A pool initialized before `deploymentBlock` is not seen.
5. A candidate's venue must be approved in the registry (`priceVenues`), as before: an unapproved venue's pools are
   invisible (approving one is itself a Safe decision). The USD set is the registry's `isUsd` quotes: a v4 pool against
   the native currency (address 0) is not a candidate.
6. A v3/CL candidate whose oracle cannot observe the route's window (a fresh pool) is priced at spot and says so
   (`priceSource: "spot"`); a current-price (v4-only) route prices every candidate at spot.
7. An unlaunched quote's TWAP guard runs with its route check (at most every `routeCheckBlocks`), not every pass;
   a launched quote's runs every pass, as before.
8. `docs/GK-14_REPORT.md:29` describes the pre-B11 `priceFactories` shape (a historical report; left). §6's header still
   says "63 key patterns" (a 2026-10-06h count; left).

## Run B12 (2026-10-25)

Four follow-ups from keeper run B11 and contracts run A12, on `portal9/audit-final-1-keeper` from `382950ed`, before
the next hand-off tag. Commits prefixed `Keeper audit-final (run B12)`, one per item; not pushed. Keeper only; no RPC or
network call (fakes and fixtures in every test); no URL on any command line (the handoff-check fixture's RPC URL is set
inside its script's environment); Node 24 (24.21.0). The root `SESSION_LOG.md` is untouched; the contracts worktree
(`~/argus/p9-af-contracts`, `portal9/audit-final-1` at `6660bfaf`, run A12) was read with `git -C` only and is untouched. **M's rulings (2026-10-25), for context:** six quotes at deploy (WETH is not admitted; the Safe admits it
later); eight canaries (USDC, EURC, cirBTC, XAUM, ARGUS, GBPA, bUSDC-EURC, bUSDC-ARGUS); EURC on two TWAP pools.

| Item | Commit | Change |
|---|---|---|
| 1 (B11 found #4) | `be0953e0` | **v4 pools that predate Portal 9.** Each v4 `priceFactories` entry takes `v4FromBlock` (a decimal block string, like `deploymentBlock`); default **1,948,056**, the PoolManager's first block on Arc (`V4_POOL_MANAGER_FIRST_BLOCK`; source below). The `v4-pools:<manager>` stream starts there, not at `deploymentBlock` (`scan` takes a per-stream origin; the `quotes` stream keeps `deploymentBlock`: the registry did not exist before it). The one-time backfill stays bounded: at most `SCAN_CHUNKS_PER_PASS` (8) chunks per pass; a chunk is the monitor's 1,000 blocks unless the RPC pool's effective `eth_getLogs` range allows more (`v4BackfillSpan`: the measured cap, lowered by `KEEPER_RPC_CAPS` `logs:<n>` and by a learned refusal, read through the new `RpcPool.logsRangeMax` / `ReadRpc.logsRange`; at most 10,000, the scan ceiling), so the budget is 8,000 blocks per pass by default and rises only when the caps allow (80,000 at a 10,000-block range), always 8 requests per pass when a chunk fits the range; a chunk the range does not fit is windowed by the pool as before. The cursor is committed per chunk (`p9_monitor_cursors`, as before), so a restart resumes where the last pass stopped. `keeper_runtime` `p9:v4-pools:<manager>` and `/status` `v4Pools[]` show the backfill (below). A v4 stream with no canonical checkpoint left rescans from its own origin and the `p9-reorg:monitor:v4-pools:<manager>` alert's `rescanFrom` is that block, not "deployment floor". `deploy/p9-monitor.json.example` carries `"v4FromBlock": "1948056"` (a production value, `deploy/EXAMPLES.md`); `test/examples.test.ts` pins it. |
| 2 (B11 found #1) | `0ec0f851` | **The floor alert's severity.** `p9:price-liquidity:<quote>:<pool>` keeps its key and is **critical** when no other route pool of the quote is above its own floor (the registry then refuses to price the quote and every launch on it stops pricing), **warn** while another route pool still prices the quote; it escalates and de-escalates as the other pools move (payload: `measured`, `minimum`, `routePools`, `otherPoolsAboveFloor`, `note`). `p9:price-liquidity-warn` stays warn. §6 row updated. |
| 3 (B11 item 8) | `f4f57519` | **Six quotes and eight canaries.** `scripts/rehearse-p9.ts:101-102` comment (the count is the binding's `quotes.length + baskets.length`, never a constant); `test/rehearse-p9.test.ts`: the fixture is six admitted quotes plus two baskets with WETH present but `admitAtDeploy: false` (eight; the driver's refusal names 8), a seven-quote binding (WETH admitted later) still gives nine, the pre-I2 shape seven, a third basket nine; `HANDOFF.md:119` (the 2026-10-13 nine, annotated) and `:205-206` (B(8) ≈ 65 s / ≈ 330 s; N = 9 once WETH is admitted); §6's header recount (83 key patterns in 73 rows, a row's comma-separated keys counted apart; 63 was the 2026-10-06h count); `docs/GK-14_REPORT.md:29` (the v4 entry, `v4FromBlock`, the B11 keys). Dated notes, no rewrite: `docs/FOLLOWUP_2026-10-12.md` (a note under the "Post-regeneration window" heading and in the `994ddf95` row), `docs/GK-15_DRIVER.md` (population paragraph, step 2), `docs/POTATO_HOST_HANDOFF_DRAFT.md` ("proved seven canaries"). |
| 4 (A12 found) | `dc11cd59` | **The rehearsal driver reads the canary manifest.** `scripts/rehearse-p9.ts` takes the launches to expect from `portal9-canary-manifest<variant>.json` when one exists (`canaryManifestPath`: an optional eighth CLI argument, else `PORTAL9_CANARY_MANIFEST`, which `tools/portal9-rehearsal` exports, else the sibling of `portal9-predicted-addresses<variant>.json`, the `.anvil` one in a rehearsal; a named manifest that is missing refuses, a missing sibling means none) and from the config's admitted quotes and baskets only when there is none (`configPopulation`). `manifestPopulation` matches the writer's format exactly (fields and refusals below): a skipped or dropped canary is not expected or waited for; on chain the launched tokens must be exactly the manifest's and a basket launch's quote the manifest's. The report records `expectedLaunchesFrom`, `canaryManifest`, `canaries`, `skippedCanaries`, `droppedCanaries`. A12's `.anvil` manifest is copied as `test/fixtures/portal9-canary-manifest.anvil.json`. `docs/GK-15_DRIVER.md` dated notes (entry point, population). |
| 5 | (this record) | Checks below. |

**New config key (monitor file, `p9MonitorFile`).**

| Key | Default | Rule | Meaning |
|---|---|---|---|
| `priceFactories[]` v4 entry `v4FromBlock` | `"1948056"` | a decimal block number string; only on a `{ "kind": "v4" }` entry (refused by name elsewhere) | where the manager's `v4-pools` stream starts: the one-time backfill of its hookless pools begins here |

**The `v4FromBlock` source (checked against the repo).** 1,948,056 is the PoolManager `0x8366…0951`'s deployment block on
Arc in every contracts-ark source that names it: `src/ArgusV4Portal.sol:224` ("PoolManager deployment block 1,948,056"),
`AUDIT_V4_DEPLOY_SCRIPT.md:129,138` (born block 1,948,056 at 2026-05-27T00:02:19Z, CREATE2 through the deterministic
deployer, verified by `eth_getCode` empty at 1,000,000 and 24,009 bytes at 1,948,056; the PositionManager at 1,948,068
and StateView at 1,948,075), `V4_LAUNCH_TOKEN_REPORT.md:288,741` ("bisected, confirming the Portal's own figure exactly"),
`V4_PORTAL_REPORT.md:84` (found by binary search on `eth_getCode`), `tools/audit-v4-token/census-6909.mjs:13` and
`tools/remediate-v4-token/census-6909-independent.mjs:32` (`FROM = 1_948_056`), `ARGUS_V4_LAUNCH_TOKEN_VERIFICATION.md:587-594`.
No source disagrees. No pool can be initialized before the manager exists, so no earlier block needs reading. Not
re-verified against the chain in this run (no RPC call).

**The backfill: passes and `/status`.** Passes = ⌈(head − 1,948,056 + 1) / (chunk span × 8)⌉, the head being the one at the
first pass. At the default budget (1,000-block chunks, 8,000 blocks per pass): the head on 2026-10-25 is **about 27.8 M**
(estimated, no RPC call: from the two dated blocks in contracts-ark, 1,948,056 at 2026-05-27T00:02Z and 12,936,873 at
2026-07-30T05:29Z, 1.98 blocks/s), so **about 3,230 passes**; the supervisor runs the monitor pass every 30 s
(`src/core/supervisor/crank.ts` `p9-monitor`), so **about 27 h** of wall clock plus pass time, 8 `eth_getLogs` requests per
pass (plus two header reads per chunk). When the pool's range allows 10,000-block chunks (nothing in `KEEPER_RPC_CAPS`
below it, the probe ladder measured 10,000): about 324 passes, about 2.7 h; at 5,000: about 647 passes, 5.4 h. A chain
with 50,000 blocks from the origin takes 7 passes at the default (`test/audit-final-b12.test.ts` walks them). While it
runs, `/status` `v4Pools` has one entry per manager: `{ manager, fromBlock: "1948056", cursor, head, remainingBlocks,
caughtUp: false, chunkSpan, chunksPerPass: 8, chunksRead, passesLeft, pools, at }`; `caughtUp: true`, `remainingBlocks: "0"`
and `passesLeft: 0` once done, then `chunksRead` is the new blocks' chunks (0 or 1 a pass). Until then the route checks see
only the pools recorded so far: a `p9:deeper-pool` or `p9:route-thin` for a pool initialized late in the range appears
when the backfill reaches it (the route alerts do not say the backfill is incomplete; `/status` does). A failed chunk
raises `p9:monitor-error:v4-pools:<manager>` (warn) and is retried next pass; the cursor never moves past a failed chunk.

**The canary manifest (item 4): the fields used.** Written by `tools/portal9-deploy bundle --rpc-url arc --safe-nonce N`
at deploy step 12.2 (contracts `6660bfaf`: `canary_manifest`, `nonce_plan`, `drop_canary`, `load_manifest`; the forge
script's `PORTAL9_CANARY_SET` gives each row's `name`, `quote`, `token` = `Portal.predictToken(Safe, salt, …)`). Read:
`canaries[]` rows (`name`, `kind` `quote` | `basket`, `quote`, `token`, `file`, `safeTxNonce`, `nonceAfter`), `skipped[]`
(`name`, `quote`, `reason`), `dropped[]` (a canary row plus `reason`, `droppedSafeTxNonce`), `safeNonceAtBuild`, `fund` /
`claims` / `unpause` (`safeTxNonce`, `nonceAfter`), `counts` when present (`canaries`, `quotes`, `baskets`, `skipped`,
`dropped`, `admittedQuotesInConfig`), and `chainId` / `safe` when a writer adds them (A12's writes neither: found #7). Not
read: `_comment`, `generatedBy`, `builtAtBlock`, `steps`, `_names`, the bundle files. Refused (`canary manifest refused:
…`): a missing key of `load_manifest`'s seven; a name listed twice; a canary or skipped quote whose `quote` is not this
config's address for that name; a name that is neither a quote admitted at deploy nor a basket symbol of this config; a
`kind` that disagrees; a `file` other than `portal9-safe-bundle-canary-<name><variant>.json`; Safe tx nonces not consecutive
from `safeNonceAtBuild` through the fund, the claims and the unpause; a token twice or not an address; `counts` disagreeing
with the lists, or `admittedQuotesInConfig` differing from this config's admitted count; a quote or basket admitted here
that the manifest neither built, skipped nor dropped (a stale manifest); `chainId` ≠ 5042 or `safe` ≠ the bindings' Safe
when present. On chain: a launched token not in the manifest, or a manifest token not launched (another chain, Safe or
Portal: `predictToken` names this Portal and Safe), or a basket launch whose quote is not the manifest's. With A12's `.anvil`
manifest (8 canaries, 0 skipped) against its config the driver expects 8; a manifest skipping one quote 7 (the refusal
names the manifest's canaries, the skipped one not waited for); a seven-quote binding with no manifest 9; `tools/
portal9-rehearsal` `step_crank` needs no change (its exported `PORTAL9_CANARY_MANIFEST`, and the sibling rule, find the
`.anvil` manifest).

**Alerts (§6 Portal 9 table).** Changed: `p9:price-liquidity:<quote>:<pool>` is critical / warn as above (the same key
escalates). No new key.

**Checks (item 5; local; hosted CI still blocked, AF-28).** macOS, Node 24.21.0 (`/opt/homebrew/opt/node@24`), at
`dc11cd59`: `npm run typecheck` clean; `npm test` **776 tests, 775 pass, 0 fail, 1 skipped** (the real-snapshot import, as
before), 89.3 s (run B11: 760, 759 pass, 1 skipped; +10 in `test/audit-final-b12.test.ts`: 8 for item 1, 2 for item 2; +6
in `test/rehearse-p9.test.ts` for item 4; one B11 assertion updated for item 2: a single-pool route below its floor is now
critical); `npm run test:a6` 1/1 (240 s); `handoff-check` on the CI `image` job's synthetic fixture (`keeper.yml`), run
without Docker (paths in a scratch directory, the RPC URL in the script's environment): full mode SEND=0 exit 0 with the
expected line, SEND=1 refused with `SendNotOffError` by the sending-off gate; `--pre-deploy` exit 0 with the expected `d1`
line against `modules-pre-deploy`, and refused against `p9.yaml` MONITOR naming `--post-deploy`; `--post-deploy` exit 0 at
SEND=0 and SEND=1 (all five `ok`), also with the B11 keys, a v4 venue bound to its reader and `"v4FromBlock": "1948056"` in
the fixture's monitor file; `v4FromBlock` on a v3 entry refused by name (`p9-monitor: only a v4 price venue names
v4FromBlock`).

**Found, not fixed (for M).**
1. The pass count above rests on an estimated head (no RPC call in this run); the keeper reports the real figure in
   `/status` `v4Pools[].passesLeft` from its first pass.
2. During the backfill the route alerts for a quote are computed from the v4 pools recorded so far and do not say so;
   `/status` `v4Pools[].caughtUp` does. A deeper pool initialized in 2026 is found within the backfill's hours.
3. The chunk span follows the pool's range at the start of each pass; a range learned lower mid-pass (a refusal) is
   windowed by the pool for the rest of that pass and lowers the span next pass. Requests stay within the cap either way.
4. Other streams' reorg alerts still say `rescanFrom: "deployment floor"` when no checkpoint is canonical (unchanged;
   only the v4 stream names its own origin, because only it has one).
5. `test/p6p7.test.ts:50` "all seven quotes" is the Portal 6/7 metadata table (as B11 said); `scripts/census.ts:61` and
   `src/modules/p6p7/buckets.ts:15` keep WETH in the Portal 6/7 valuation tables. Not P9 deploy assumptions; left.
6. `docs/GK-15_DRIVER.md:5` keeps its "andUSDC" typo (a historical doc; the dated note was added beside it, as asked).
7. The canary manifest carries no `chainId` and no `safe` (A12's `canary_manifest`), so the brief's "refuse a manifest
   whose chain or Safe differs" is met indirectly: the driver checks both fields when present and otherwise ties the
   manifest to the deployment by its quote addresses (the config's) and its tokens (the launches found on chain). For
   contracts run A13: write `chainId` and `safe` into the manifest; the driver already checks them.
8. For contracts run A13 (report only): `DEPLOY_RUNBOOK.md` §6.3 ("Before 12.7, tell the keeper's operator … until the
   keeper reads the manifest too", lines 705-708) and 12.7's row ("which equals N unless a quote was skipped or dropped")
   describe the driver before this item; the keeper's driver now reads the manifest.

## Run B13 (2026-10-26)

The keeper findings from Andrew's round-6 test pass (2026-10-24 to 26, keeper at `e84f5648`, 32 commits behind this
head) and the keeper docs a hand-off review found stale, on `portal9/audit-final-1-keeper` from `14a9c77d`. Commits
prefixed `Keeper audit-final (run B13)`, one per item; not pushed. Keeper only; no RPC or network call (fakes and
fixtures in every test); no URL on any command line (the handoff-check fixture's RPC URL is set inside its script's
environment); Node 24 (24.21.0). The root `SESSION_LOG.md` is untouched; the contracts worktree (`~/argus/p9-af-contracts`,
`portal9/audit-final-1` at `cc6a2b41`, run A14) was read with `git -C` only and is untouched. **Every item below was still
present at this head** (none of the 32 commits since `e84f5648`, runs B8 to B12, touched them), except where a row says
otherwise. **M's decision (2026-10-26, following Andrew's O1), for context:** Portal 8 dividend pushes stay with the old
keeper after the crank cutover until the holder path's Portal 8 census exists and is proved (item 3, item 11).

| Item | Commit | Change |
|---|---|---|
| 1 (P8 preflight, set-based) | `7b032c76` | **Still present** (`p8CutoverReadiness` passed on `streak >= launches`). Now `p8_pass_launches` (migration 022) keeps, per launch the crank's P8 job has seen, `first_seen_at` and `planned_at` (the last plan with the gate open inside the current live window); the window breaks and every `planned_at` is cleared on a closed gate, a stall (no idle lane, underfunded), a module-gated P8 nonce (the tick reads the alerts) or a record older than 120 s (a restart that left a gap); a restart inside the window keeps the rows, so it can neither shorten the pass nor inflate it. `oldKeeperStoppable` only when every launch the registry knows now (`p8_launches` ∪ the rows) has `planned_at`; `missing` names the rest; `streak` is the set's size, `launches` the known count. The crank's tick carries `known` (every token) and the planned token (`recordP8Pass(store, { live, known, planned: token \| false, … })`). Tests: a restart mid-pass (30 s later keeps A and B, C still missing; a gap past 120 s empties it), a stall, a closed gate, a module-gated nonce, every launch covered, and the count-based case that passed wrongly (A planned three times with three known) refused. |
| 2 (reopen on a new launch) | `a3e0325d` | **Still present.** A launch found after "stoppable" is missing until planned (the set comparison; tested: `P8Store.save` of a fourth launch turns the verdict false at once, "3 of 4"). `p8:launch-unplanned:<token>` (warn) when a found launch stays unplanned for a whole pass window (`p8PassWindowMs(launches)` = max(10 min, 3 × launches × 1 s)) since it was found or since the window began, while the P8 crank is live; resolved when planned, or when the window breaks (nothing can be planned until it reopens). §6 row. |
| 3 (P8 holder discovery) | `e1001068` | **Still present**, and worse than 68 days: see "Portal 8 holder discovery" below. `P8Reader.censusHolders`: every launch each holder tick, grouped by holder cursor, up to 100 tokens per `eth_getLogs` over windows of the widest span the endpoints take (`max(holders.json scanSpan, RpcPool.logsRangeMax())`, at most 10,000), at most 8 windows a tick (`P8_HOLDER_PAGES_PER_TICK`), each window's end header pinned before and after the read, every log from a token of the chunk and inside the window, per-token cursors (`p8_cursors` `holders:<token>`) and `holders` rows committed in one transaction; a head that regressed reads nothing; a cursor whose pinned header is no longer canonical is reset to `fromBlock` (`reset`) and rescanned; the furthest-behind group first. The holder's `holder-p8` loop runs it before the rotation's dividend plan and records `holders:p8` → `/status` `p8Holders` (`head`, `span`, `requests`, `pages`, `launches`, `caughtUp`, `behind`, `minCursor`, `behindBlocks`, `reset`, `estimatedTicksLeft`, `intervalMs`, `at`). `followHolders` (the old walk) stays for its tests. Tests: 250 launches, head 25,000, 10,000-block windows: 8 requests the first tick (two groups at the head, the third one window short), 1 the second (all at the head), 3 a tick at the head, a regressed head reads nothing, a reorganised pin resets every cursor and rescans from `fromBlock`, a pin that changes under the read commits nothing, the bounds refused, `/status`. |
| 4 (KEEPER_MAX_GAS) | `2bb8ee10` | **Still present** (any positive whole number was accepted). `ARC_MAX_TX_GAS` = 16,777,216 (`src/core/gas/cap.ts`): `loadConfig` refuses `KEEPER_MAX_GAS` above it by name (`KEEPER_MAX_GAS must be at most 16777216 (Arc's per-transaction gas cap), got N`), so `handoff-check` does in every mode (`KeeperConfigError`, tested); the `GasPlanner` and the `P9Simulator` refuse a ceiling above it; every other limit checked: per-send gas is estimate × margin never above the ceiling (`gasFor`), a P9 send's floor is the ceiling (`minGas`, refused above), hub top-ups plan through the same planner (21,000 × margin), the processes' default simulator gas (no sender config), the rehearsal lane and `gk4-fork.ts` use the cap. The Multicall3 read batches (`MULTICALL_READ_GAS`, 30,000,000) are eth_calls, never signed, and keep their gas (the item's first commit lowered it; `ff7df22b` restored it: the recorded Arc census of 2026-10-06 replays those reads at 30,000,000 in `test/p6p7.test.ts`, and Arc served them). `keeper.env.example` says so. |
| 5 (AR-5) | `ea1caab6` | **Still present** (a blocklisted payout was "simulation did not prove completion", re-simulated every pass, a crank "SIM-FAIL" streak with `reverted:<token>:<group>`). AR-5 per the spec (PRD v2.31 §15, risk register; v2.20 R14 Q1: a blocklisted escrow's cranks revert inside `drawBudget`; v2.21 R18 Q2: Arc's WETH checks the USDC blocklist) and the contracts (`ArgusV6Escrow.sol` `drawBudget` → `_pay` → `safeTransfer`: SafeERC20 bubbles the token's revert raw, so the Portal 9 call reverts with Circle's `Error("Blacklistable: account is blacklisted")`). `src/modules/p9/ar5.ts`: `ar5Revert` decodes the `Error(string)` data (or matches the message on the `eth_call` fallback); `ar5Parties` names the leg and the addresses the payment moves between (burn / liquidity: escrow → executor; dividend: escrow → holder; creator: escrow → payee; treasury: escrow → router; router legs); the planner reads the quote's `isBlacklisted` for both (`blocklisted`; null when the quote has no such read); `p9:ar-5:<target>` (warn) with `token`, `leg`, `from`, `to`, `blocklisted`, `revert`, `retryBlock`; the target is held unsimulated for `AR5_HOLD_BLOCKS` (7,200, about an hour): a crank group in `p9_groups` (`AR-5: blocklisted (…)`, the SIM-FAIL streak cleared, no `reverted:` alert), a plan target in `keeper_runtime` (`plan()` returns it in `held`, not `refused`, so no `p9:refusing` backoff), a holder dividend job deferred an hour; nothing is sent; resolves when a later simulation proves. §6 row. Fixture: the real wrapped shape through `P9Simulator` (`calls[0].error` code 3, message, `0x08c379a0…` data). |
| 6 (a refused duplicate crank) | `c485638b` | **Still present** (the new container's crank wrote its boot heartbeat over the live one and a `crank:starts` entry, then crashed on `LeaseHeld` until the old leases were released: `heartbeat:keeper-crank:never-reached-run-loop` critical at once, `crank-restarting` after three starts, `keeper-unhealthy`). `awaitLeasesFree` (`src/core/sender/duplicate.ts`): a sending crank (or holder) whose wallets another live process leases waits, before it writes any heartbeat, start or progress marker, polling every second until the leases are free (`WalletLease.heldByOther`: acquire's own rule, so an attested-dead generation or a lapsed heartbeat does not hold it); a SIGTERM while waiting ends the wait and the process exits without a heartbeat. A wait past two lease TTLs is alerted once as `crank-duplicate` / `holder-duplicate` (warn, re-sent on the usual backoff while it holds, resolved when free). The live crank's health stays its own (tested: its heartbeat, starts and `/healthz` untouched). A real second sender stays the lane's on-chain verdict (`second-sender:<chain>:<wallet>`, unchanged; `test/audit/a-sender.test.ts` A-3 "a real second sender …" and `test/journal.test.ts` "a halt survives a restart"). §6 row. |
| 7 (health endpoints' cost) | `d526075f` | **Still present** (`status()` grouped the whole journal per wallet, read `max(updated_at) WHERE verdict='proved'` without an index, and `/healthz` ran all of it). `health()` serves `/healthz` from heartbeats and `keeper_runtime` keys only; `status()` reads the 10-minute window through one partial index per state (`tx_journal_included_at`, and 023's `tx_journal_dropped_at`, `tx_journal_replaced_at`; the item's first commit added a plain `(state, updated_at)` index, which the planner then took for the per-pass in-flight and receipt queries, walking every included row: `test/audit/f-storage.test.ts` F-2 caught it in the full run and `ff7df22b` replaced it; migration 023 was rewritten before any store applied it), the last proved send from a one-column partial index named in the query (`INDEXED BY`, the planner otherwise walked every included row), per-wallet `sends` from `tx_journal_wallet_stats` (counters kept by triggers on insert, verdict/wallet change and delete, seeded from the journal; migration 023), the v4 streams by key range instead of `LIKE` (`keeper_runtime` holds a row per P9 receipt). Outputs identical (tested against the old queries on a 30,000-row synthetic journal, after inclusions, demotions, retention's deletes and a wallet change); a store without 023 (the cutover commands' read-only view of an old store) keeps the old reads. The test asserts every plan (`STATUS_SQL`): no `SCAN tx_journal`, no `SCAN keeper_runtime`, and that `health()` issues no query on the journal or the alerts. |
| 8 (holder lease on redeploy) | `84a1ce3c` | **Still present** (the signal handler only aborted the loops; a loop stuck in a failing RPC call (deadline 30 s) held the lease past the drain window, the SIGKILL left it for the TTL, about a minute). The crank and the holder release their leases in the signal handler itself (`onShutdownSignals(() => { abort(); releaseAll(); })`, the lanes defined before it); `Lane.close()` marks the lane closed: every later submit is refused (`lease-lost`, "the lane is closed"), `tick` does nothing, renewal is off and no `lease-lost` alert is raised for its own release; a submit already past the signature finds the lease gone as any lost lease. Tested with the simulated chain's reads failing (a loop inside its failing call when the signal comes: the lease row is gone at once, the next lane takes it, no alert). |
| 9 (a front-run crank skip) | `c127fc88` | **Still present** (every included crank the executor skipped raised `silent-noop:p9:crankBuy`, an event, per occurrence). The lane's `#included`: an unproved target the verifier explains as `skipped` with a reason (a P9 `CrankSkipped`) is not a silent no-op; the planner already retries it at the next eligible block (`module.receipt` → `reschedule`: DUST and ROOM at block + 1, RATE at `last + rateBlocks`, the first block the executor accepts, BUCKET at the computed wait); the lane counts the run per target (`keeper_runtime` `skip-run:<module>:<target>`) and raises `skip-run:<module>:<target>` (warn, a condition) at `p9.yaml` `params.crankSkipRunAlert` (default 5, a whole number from 2 to 1000, refused outside; `LaneOptions.skipRunAlert`, the same range), cleared with the alert by a proved send. Tests: one skip (nothing), a run of three at threshold 3 (one alert, the same condition on the fourth), a proved crank clears, the next skip starts at one; the config's default, range and refusals; the crank passes it to its lanes. §6 rows, `p9.yaml.example`, `EXAMPLES.md`. |
| 10 (a wedged crank) | `f0d7416e` | **Still present** (only the crank's alerts job delivered). The crank's alerts job stamps `alerts:evaluated-at` each pass and delivers only under the delivery claim `alerts:deliverer` (90 s). The api process runs `alert-watchdog` every 30 s (`src/core/alerts/watchdog.ts`): once the marker is older than 120 s (the crank dead, crash-looping, or alive but frozen: its loops hung, its heartbeat timer still beating) it evaluates the heartbeat, progress and unhealthy conditions from the store (no RPC, no keys) and delivers what is due through the operations file's webhook, then releases the claim; a recovered crank takes the claim and delivers at once; a row is marked sent inside the one pass that sent it, so nothing goes twice (tested: a frozen crank's `observations-stale`, then a dead crank's `heartbeat:keeper-crank` critical, delivered by the api; the crank's next pass delivers nothing again; the claim refused while held and taken after its TTL). Without a valid webhook the watchdog is off (logged). HANDOFF step 4 (H23) keeps the external monitor for what the watchdog cannot cover (the whole service down, the channel failing, no webhook); its text is unchanged, a dated note above it. |
| 11 (stale docs) | `eff39bfd` | (a) C3 ruled (M, 2026-10-07: 72 h as three 24 h comparison windows with at least one keeper restart inside them; contracts `DECISIONS_REGISTER.md` DR-OPS-20 item 1, DR-OPS-21): HANDOFF step 5, step 6, the P9 audit-final row (`:263`) and §D row C3, and the runbook §A.1, old text struck through, new text dated run B13. (b) Portal 8 dividend pushes stay with the old keeper after the crank cutover (M, following Andrew's O1): HANDOFF §D H12, the runbook §0 item 5 (with the proof needed before `holderFile` `p8: true` with `modules.holders: true`: `p8Holders.behind` 0 and `caughtUp` = `launches` for a full day with launches still being found, a 24 h window of the old keeper's `claimDividendsFor` recipients within the keeper's `holders` rows, one holder planner pass at `modules.holders: false`), §B step 0 and step 1 (what stops is its cranking; its P8 dividend schedule keeps running, named in C2). (c) No other keeper doc claims the hand-over (`docs/*.md`, HANDOFF, README, EXAMPLES grepped); the contracts register's DR-OPS-20 item 2 ("crank and holder paths before the old keeper stops") predates M's decision: found #12. |
| 4, 7 (corrections) | `ff7df22b` | The two corrections above, found by the full `npm test` at `eff39bfd` (795 of 798 passing, the recorded-census replay and F-2 failing); the record's checks are at this commit. |
| 12 | (this record) | Checks below. |

**New config key.** `p9.yaml` `params.crankSkipRunAlert` (default 5; a whole number from 2 to 1000, refused outside by `createP9Runtime`): the run of consecutive on-chain skips of one crank target before `skip-run:p9:<target>`. `KEEPER_MAX_GAS` gains its bound (at most 16,777,216, refused above by name). No other key; migrations 022 (`p8_pass_launches`) and 023 (`tx_journal_wallet_stats` and its triggers, `tx_journal_state_updated`, `tx_journal_proved_updated`).

**Alerts (§6).** New: `p8:launch-unplanned:<token>` (warn), `p9:ar-5:<target>` (warn), `crank-duplicate` and `holder-duplicate` (warn), `skip-run:<module>:<target>` (warn). Changed: `silent-noop:<module>:<kind>` is not raised for an explained skip (counted in `skip-run` instead); `heartbeat:<process>` and `keeper-unhealthy` are also delivered by the api process's watchdog when the crank's alert pass is stale. The §6 header recount: 77 rows, 88 key patterns (a row per backticked key line; the `heartbeat` row's four process names not counted; B12: 73 rows, 83).

**Runtime and status surface.** `keeper_runtime`: `alerts:evaluated-at`, `alerts:deliverer`, `crank:waiting-for-leases` / `holder:waiting-for-leases`, `holders:p8`, `skip-run:<module>:<target>`, `p9:ar5-hold:<target>`. `/status`: `p8Holders`; `cutover-compare.ts preflight`: `missing` (the launches not yet planned in the live window). `/healthz` body unchanged.

**Portal 8 holder discovery (item 3): the duration, before and after.** Before: the holder's `holder-p8` loop took ONE launch per tick (`holders.json` `intervalMs`, 1,000 ms in the example) and read ONE page of `scanSpan` blocks (1,000 in the example) of that token's `Transfer` logs from `p8.yaml` `fromBlock`, pinning every block with a log by a header read; so the backfill needed N × ⌈Δ/span⌉ ticks (N launches, Δ = head − `fromBlock`), plus 1 `eth_getLogs` + 2 header reads + one header per log block per page. Portal 8 had **6,227 launches on 2026-10-12** (`docs/p8-protocol-fee-2026-10-12.json`; 2,558 on 2026-10-06, `GK-10_REPORT.md`: about 600 new launches a day), so about 14,000 by this run. Andrew's 68 days (5.9 M ticks) fits N between 6,227 and 14,000 with Δ between 940,000 and 420,000 blocks (2 to 5 days of Arc blocks at 1.98 blocks/s), i.e. a `fromBlock` a few days behind his head. The bound, though, is that it never converged: Arc adds about 171,000 blocks a day, so each launch needs 171 new pages a day and N launches 171 × N pages a day (1.06 M at N = 6,227) against 86,400 ticks a day: the walk fell behind about 12× faster than it scanned, and faster as N grew. (`p8.yaml`'s real `fromBlock` is Potato's input, H12: Portal 8's deployment block is not in this repo.) After: requests = ⌈N/100⌉ × ⌈Δ/span⌉ `eth_getLogs` (plus two header reads per window, cached per block within a tick) at 8 a tick: with N = 14,000 (140 groups) and the measured 10,000-block range (QuickNode, the probe ladder; `KEEPER_RPC_CAPS` `logs:<n>` lowers it), Δ = 1,000,000 blocks is 14,000 requests, about **30 min**; Δ = 5,000,000 about **2.4 h**; Δ = 25,000,000 (a `fromBlock` as old as the chain's v4 PoolManager) about **12 h**, at 1 s ticks; at a 1,000-block range ten times that. Then, at the head, 140 requests every 18 ticks keep every launch within about 36 blocks of the head, and a launch found later is scanned first (the furthest-behind group). What bounds it: the endpoint's address cap (100 measured; the pool splits a chunk above it, so a 32-cap endpoint triples the requests and a 10-cap one multiplies them by ten), its `eth_getLogs` range cap, the 8-window budget, the tick interval, N (growing about 600 a day), Δ, and the provider's rate limit (a 100-address, 10,000-block `eth_getLogs` is a heavy call: the holder's RPC budget should be sized for about 8 of them a second during the backfill). The keeper reports the real figures from its first tick (`/status` `p8Holders.estimatedTicksLeft`, `behindBlocks`, `requests`). Why this design and not a seeded snapshot: a snapshot would need an on-chain check the Portal 8 token does not offer (no holder count; a former holder with `pendingOf` above the floor is still owed, so a supply-sum check cannot prove completeness), and the old keeper's recipient list is only evidence for the launches it visited; the batched census reads the same source as before (every `Transfer`), only ⌈N/100⌉ × ⌈Δ/span⌉ times instead of N × ⌈Δ/span⌉, and its membership is over-approximating (every address a `Transfer` named; `pendingOf` decides the push), so a log from a block later reorganised costs nothing and a reset rescan only adds. **Dividend pushes stay with the old keeper until the proof in the runbook §0 item 5 (item 11b).**

**Checks (item 12; local; hosted CI still blocked, AF-28).** macOS, Node 24.21.0 (`/opt/homebrew/opt/node@24`), at
`ff7df22b`: `npm run typecheck` clean; `npm test` **798 tests, 797 pass, 0 fail, 1 skipped** (the real-snapshot import, as
before), 90.4 s (run B12: 776, 775 pass, 1 skipped; +22 in `test/audit-final-b13.test.ts`: items 1 and 2 five, item 4
two, item 5 three, item 6 two, item 7 two, item 8 two, item 9 two, item 10 two, item 3 two; one assertion in
`test/handoff-check.test.ts` added for item 4; the migration-count assertions of five older tests moved to 23; the AF-25
P8 pass tests in `test/audit-final.test.ts`, `-b4`, `-b5`, `-b8` rewritten to the set-based tick shape, with the one
count-based assertion ("2 of 3" for the same launch twice) now "1 of 3"); `npm run test:a6` 1/1 (236 s); `handoff-check`
on the CI `image` job's synthetic fixture (`keeper.yml`), run without Docker (paths in a scratch directory, the RPC URL
in the script's environment): full mode SEND=0 exit 0 with the expected line, SEND=1 refused with `SendNotOffError` by
the sending-off gate; `--pre-deploy` exit 0 with the expected `d1` line against `modules-pre-deploy`, and refused
against `p9.yaml` MONITOR naming `--post-deploy`; `--post-deploy` exit 0 at SEND=0 and SEND=1 (all five `ok`), with the
B11 keys, a v4 venue bound to its reader and `v4FromBlock` in the fixture's monitor file; and, new, a sending config
with `KEEPER_MAX_GAS=16777217` refused by name (`KeeperConfigError: … KEEPER_MAX_GAS must be at most 16777216 (Arc's
per-transaction gas cap), got 16777217`) and accepted at 16777216. **Docker: not available on this machine** (the client
is 29.5.2, the daemon is not running: `docker info` cannot connect to its socket), so the image was not built and the
image job's handoff-check did not run inside it; AF-130's compose-secrets part stays open (found #11). Before the
corrections (`eff39bfd`) the full run was 798 / 795 / 2 failing: the recorded-census replay (the read gas) and F-2 (the
index), both fixed in `ff7df22b`; every per-item suite had passed at its commit.

**Found, not fixed (for M).**
1. Item 3, the pushes themselves: the holder's P8 dividend rotation is unchanged (one launch per tick, 100 holders per visit, 25 pushes): at N = 14,000 a launch is visited every 3.9 h and a launch with H holders needs ⌈H/100⌉ visits for one sweep of its `pendingOf` reads (a 2,000-holder launch: 3.2 days). Proposed: batch the `pendingOf` reads across launches per tick (Multicall3, as the census batches logs) before the holder path takes the pushes over.
2. Item 3: the `holders` table keeps every address a Portal 8 `Transfer` ever named (no prune; `pendingOf` decides the push): bounded by the chain's history, not by config.
3. Item 3: the census pins each window's end header (before and after), not every block with a log as the old walk did; on Arc (one-block finality, `confirmDepth` 1) that is the same guarantee, and a reorg at a pinned block resets every cursor pinned there and rescans from `fromBlock` (hours), by design.
4. Item 2: `p8:launch-unplanned` fires whenever the P8 crank is live (runbook §B step 0 on), not only after the old keeper is stopped: the keeper has no record of that moment (C2 is Potato's), so before step 1 the alert is informational (the preflight already refuses).
5. Item 6: a third starter that takes a lease between the pre-check and `lane.open` (the same millisecond) still gets `LeaseHeld` and crash-loops as before; a redeploy has two containers, not three.
6. Item 7: a store that predates migration 023 (only the cutover commands' read-only view of an old store, and test fixtures) keeps the scanning reads; a keeper store is always migrated at open.
7. Item 10: the api watchdog needs the operations file's webhook; H23 (HANDOFF §D) stays POTATO INPUT. Whether to make the external monitor mandatory before `KEEPER_SEND=1` is M's call: the watchdog covers a wedged or dead crank, not a dead service or a dead channel.
8. Item 4: `ARC_MAX_TX_GAS` is enforced whatever `KEEPER_CHAIN_ID` (the keeper is Arc-only; `handoff-check` requires 5042); tests that planned with 30,000,000 moved to the cap.
9. Item 9: `skip-run` counts any module whose verifier reports `skipped` details (only P9's does); for RATE the retry is `last + rateBlocks`, the first block the executor accepts, not literally block + 1.
10. Item 11: the runbook's §B step 1 keeps "remove or disable any cron schedule" with the dated exception beside it; C2 (Potato) must name the old keeper's Portal 8 dividend schedule apart from its cranks.
11. Item 12: the Docker daemon is not running on this machine (`docker info`: cannot connect to the socket; the client is 29.5.2), so the image was not built and the image job's handoff-check did not run inside it: AF-130's compose-secrets part stays open. The three modes ran without Docker as B12 did.
12. For contracts run A15 (report only): `DECISIONS_REGISTER.md` DR-OPS-20 item 2 ("Portal 8 must be enabled in the GK's crank and holder paths before the old keeper stops: a hard step") and the Top-10 row 9 predate M's 2026-10-26 decision that the dividend pushes stay with the old keeper until the holder census is proved; the keeper docs now say so.
13. The migration-count assertions in `test/store.test.ts`, `test/cutover.test.ts`, `test/audit-final-b6.test.ts`, `test/audit/step3a.test.ts` and `test/handoff-fixes.test.ts` moved from 21 to 23 (in the item 1, 7 and 9 commits).

## Run B14 (2026-10-26)

Three items on `portal9/audit-final-1-keeper` from `bbade053` (run B13's record): the TWAP guard picks its own
second venue for every quote that needs one (M's ruling, 2026-10-26: every quote, admitted at deploy or later, gets
the same monitoring and protection with no per-token setup), a census-only mode for the Portal 8 holder path, and
AF-238 (M's decision, 2026-10-26: the external dead-man monitor is mandatory before `KEEPER_SEND=1`). Commits prefixed
`Keeper audit-final (run B14)`, one per item; not pushed. Keeper only; no RPC or network call (fakes and fixtures in
every test); no URL on any command line (the handoff-check fixture's RPC URL is set inside its script's environment);
no run against mainnet; Node 24 (24.21.0). The root `SESSION_LOG.md` is untouched; the contracts worktree
(`~/argus/p9-af-contracts`, `portal9/audit-final-1` at `ba11555e`, run A15) was read with `git -C` only and is
untouched. **Background (contracts AF-204, docs/portal9/deploy/portal9-v4-pools.json at that head):** the one-pool
quotes at deploy are XAUM, ARGUS and GBPA, and WETH once the Safe admits it (contracts runbook §6.4); no qualifying
second TWAP pool exists in the committed files for XAUM, GBPA or WETH, and the other candidates are hookless v4
QUOTE/USDC pools with no measured depth (XAUM 16, GBPA 3, WETH 20, ARGUS 132). AF-204's own text swaps GBPA's and
WETH's route pools; the config is right (GBPA Aero `0x5e93…02AE`, WETH Aero `0x6F30…96FC`): report only, nothing here
depends on it.

| Item | Commit | Change |
|---|---|---|
| 1 (the guard picks its own venue) | `f880b531` | **Design.** At each route check (`prices()`, every `routeCheckBlocks`, 600 blocks ≈ 5 min, and the first check of a quote the `quotes` stream admits later), the verified candidates the route monitor already finds and scores (runs B11 and B12: every configured venue and tier, the hookless v4 pools of the backfill, each approved in the registry's `priceVenues`, bound to a reader, verified against its factory or its recomputed v4 pool id, valued in dollars at the route's primary price; never a route pool of the quote) go through `chooseGuardVenue` (`src/modules/p9/monitor-twap-guard.ts`, pure): **eligible** at least `twapGuard.autoMinUsd` dollars (new key, default 30,000 as `routeThinUsd`, a whole number of dollars from 1 to 10¹², refused outside by name); **choosable** eligible and in price agreement with the route's primary within the guard band's `warnBps` (the 100 bps floor `ROUTE_AGREEMENT_FLOOR_BPS` with no band; a candidate already disagreeing is never chosen: it would page at once); **order** by class, then the deepest: a v3/CL pool whose oracle served the route's window, then a v3/CL pool priced at spot (no usable oracle yet), then a hookless v4 pool. **Refinement, and why:** M's rule "prefer v3/CL with a usable oracle over v4 pools of the same depth" is applied as a class order rather than a tie-break, because a v4 pool's dollars are its in-range notional over ±2 % (AF-193: it can overstate a narrow position) and are not comparable with a v3/CL pool's TVL, so a v4 pool is chosen only when no v3/CL pool qualifies ("may still be chosen when it is the only one above the bar"), and the choice is flagged `v4Only` everywhere it is shown. **Hysteresis:** the current choice is kept while it stays eligible (agreement is a condition for choosing, not for keeping: a venue that starts disagreeing is exactly what the guard alerts on), and replaced only when it stops qualifying, when a choosable candidate of a better class exists, or when one of the same class is at least `GUARD_SWITCH_FACTOR` (2) times as deep. A manual `twapGuard.venues` entry still wins (the quote makes no automatic choice; an existing one is dropped and announced `pinned`). A route of two or more pools needs no guard (the registry cross-checks them): the choice is dropped, at once in the guard pass when the route grew between route checks; one pool again restores it at the next route check. A revoked quote is left alone (the runner skips it, as before). The choice is persisted per quote (`p9_monitor_state` `twap-auto:<quote>`: the choice, the latest decision's reason, the block, candidates seen and eligible), so a restart guards from the store before any route check; `twapGuard()` resolves the venue (pin, else the automatic choice), reads it exactly as a pin (`spotUsd`: a v3/CL pool's `slot0`, a v4 pool's `extsload`, the other side checked as a registry USD quote; the v4 key is rebuilt from the candidate's `tickSpacing`, now carried on v4 candidates, and checked against the pool id) and compares as before. **`p9:twap-guard-missing:<quote>`** keeps holding on a one-pool quote with neither, now with the `reason` in the payload: `no candidate above $30000 (N candidates seen)`, `no candidate above $30000 that agrees with the route's primary within B bps (K above the bar, closest D bps off)`, `the v4 backfill is not caught up (manager …, at block … of …): the hookless v4 pools are only partly known yet; …` (named, never read as "none"), `no route check of this quote yet`, or **`no band`**. **The band:** AF-29's `twapGuard.band` stays a deploy-day measurement with no default. Decided: with auto selection and no band the choice is still made (against the 100 bps floor) and shown in `/status`, the guard reports missing with reason "no band" and compares nothing, the crank starts (a monitor-only keeper before the measurements must run), and `handoff-check --post-deploy` refuses by name, `TwapGuardBandError`, when the P9 module is on and `p9MonitorFile` sets no band (the post-deploy gate is where the measurement exists; the full and `--pre-deploy` modes do not refuse: the band cannot exist before the deploy, and the full mode is the CI image job's exact-match fixture). Why refuse rather than warn: the band is the one input the guard needs on deploy day and step 6 is the gate before launches; a warning on a JSON line nobody diffs would not hold. `parseTwapGuard` always returns (an absent key is the defaults; a band with no pin is kept; a pin without a band is still refused, AF-29). **Surface:** `/status` `twapGuard[]` (`keeper_runtime` `p9:twap-guard:<quote>`, by key range as `v4Pools`): `routePools`, `maxDeviationBps`, `needsGuard`, `source` (`manual`, `auto`, null), `venue`, `choice` (pool or pool id, dollars, `measure`, `why`, `chosenAt`, `chosenBlock`, `v4Only`), `autoReason`, `autoCheckedBlock`, `band`, `missing` (the reason while the missing alert holds), the last `deviationBps`, `twapUsd`, `spotUsd`. One event alert `p9:twap-guard-venue:<quote>` (warn) per change: `chosen`, `switched`, `dropped`, `pinned`, with `from`, `to`, `why`, `v4Only`. `p9:twap-deviation` carries `source` and, for an automatic venue, `chosen`. `deploy/p9-monitor.json.example` pins nothing (`venues: {}`, `autoMinUsd: 30000`, the band kept). **Tests** (`test/audit-final-b14.test.ts`, fixtures only): the config key; the rule (eligibility, agreement, the class order, v4-only, kept for a slightly deeper pool, a switch at 2×, a switch when the current one drains, a drop, a disagreeing current choice kept, a better class over v4, the venue builder); the three deploy-time one-pool quotes each choosing (the v3 pool over a far deeper v4 pool, a spot-priced CL pool over a deeper disagreeing one), the guard comparing against the choice (warn, critical, resolved), one event each, `/status`; WETH admitted later through the runner (`QuoteAdmitted` at block 150, chosen at its first due route check, nothing configured); missing with each reason and the backfill; hysteresis end to end with the four events; a pin (and a pin added over an automatic choice); two pools and back; a v4-only choice read through the PoolManager and replaced when a v3 pool qualifies; restart persistence; no band; the handoff-check refusal (and the full mode accepting); the example. |
| 2 (census-only Portal 8 holders) | `affed6f8` | **Design.** `holderFile` `p8` takes a third value, `"census"` (one key, three exclusive states: absent or `false` off, `"census"` census only, `true` census and pushes exactly as today; any other value, `"push"`, `"Census"`, `"true"`, `1`, refused by name: `invalid holder p8 flag: holderFile p8 must be true, false or "census"`). Why a value of the same key and not a separate key: the three states exclude one another, and one key cannot be set to a contradictory pair (`p8: false` with a census switch on would need a precedence rule). `HolderPolicy` gains `p8Push` (true only for `true`); `p8` stays "the Portal 8 runtime is on" (the census runs). In census mode the holder's `holder-p8` loop runs the batched census of every launch each tick exactly as run B13 and records `holders:p8` → `/status` `p8Holders`, now with `mode` (`census` or `push`), and never plans or submits a Portal 8 dividend push, whatever `send.json`'s `holders` and `p8` say (`holderModuleGate`: `p8` opens only with `policy.p8Push`, both switches true and the P8 live gate; the `module-gated` reason for a P8 nonce names census mode). The tick body moved from the process to `src/modules/holders/p8.ts` (`holderP8Tick`) so it is tested with fakes; the process's loop is one call. Startup: the census needs `p8.yaml` with `params.portal` and `params.fromBlock` (mode `OFF` is enough, as the crank's C9 read-only watcher discovers the launches); the pushes need the module enabled, as before. `handoff-check` now validates `holderFile` through `holderPolicy` in every mode (`HolderPolicyError`; a parse error is named without quoting the file). `deploy/holders.json.example` is census mode; `EXAMPLES.md`; the runbook §0 item 5 (the proof now runs in census mode on the Portal 9 host, which `p8: true` with `modules.holders: false` could not; its third part, one planner pass at `modules.holders: false`, is struck: census mode plans nothing, so the planner's first proof is its first pushes after the switch to `true`, with the old keeper's dividend schedule stopped right after) and §B step 1; HANDOFF §D H12. **Tests:** the policy's values and refusals (and the shipped example); the gate with `holders`, `p8` and `p9` all true in census mode (p8 closed, p9 and holders open; the reason) and in push mode; the tick with fakes: census mode runs the census (the widest span, the 8-window budget), records `mode: census`, plans nothing and moves no rotation over three ticks; push mode plans one launch in rotation and submits, the closed gate, the rotation, the underfunded deferral, no launch; the process's shape; handoff-check accepting census and `true`, refusing `"push"`, a non-JSON file and a policy with no module, by name and without a path. The B13 tick-shape test follows the move; the handoff-check fixtures write a valid holder file (they wrote `{}`, which the check did not read before). |
| 3 (AF-238) | `11475196` | Docs: HANDOFF step 3.5's list of what must hold before sending gains a last bullet (the monitor live and paging, required, not checked by the code; the intro's "each is checked by the code" struck through), step 4 (a dated note above the text; "Only the crank delivers alerts" struck through; B13's "the text below is unchanged" struck), step 6 (the reminder line, the band refusal), §D row H23 and both §1 H23 rows; `docs/CUTOVER_RUNBOOK.md` §0 item 1 and §B step 3; `docs/POTATO_HOST_HANDOFF_DRAFT.md` "Before any live sending" (a first bullet). `handoff-check`: one reminder line on stderr after the full and `--post-deploy` success line (`H23_REMINDER`: "reminder (AF-238; not checked here): the external dead-man monitor (HANDOFF step 4, H23) polling /healthz and paging on a channel separate from the keeper's bot is required before KEEPER_SEND=1; handoff-check cannot see it"), never with `--pre-deploy` (the step is not due before the deploy) and never on a refusal; stdout is unchanged (the CI image job compares it exactly), `--help` says so. It is a reminder, not a verdict: an offline check cannot see a monitor outside the host. Tested (the three modes' stdout and stderr, a refusal, the docs). |
| 4 | (this record) | Checks below. |

**New config keys.** `p9MonitorFile` `twapGuard.autoMinUsd` (default 30000; a whole number of dollars from 1 to
1,000,000,000,000, refused outside by name); `twapGuard.band` is now optional without a pin (required with one, as
before); `twapGuard.venues` is a manual pin that wins. `holderFile` `p8: "census"` (beside `true` and `false`). No
migration; no new environment variable.

**Alerts (§6).** New: `p9:twap-guard-venue:<quote>` (warn, event). Changed: `p9:twap-guard-missing:<quote>` holds
only with the `reason` in its payload (the guard chooses its own venue); `p9:twap-deviation:<quote>` carries `source`
and `chosen`. The §6 header recount: 78 rows, 89 key patterns (B13: 77, 88). New `module-gated` reason text for a P8
nonce in census mode.

**Runtime and status surface.** `keeper_runtime`: `p9:twap-guard:<quote>` → `/status` `twapGuard[]`; `holders:p8`
gains `mode` → `/status` `p8Holders.mode`. `p9_monitor_state`: `twap-auto:<quote>`. `handoff-check`: the refusals
`TwapGuardBandError` (`--post-deploy`) and `HolderPolicyError` (every mode); the stderr reminder line (full and
`--post-deploy`). `/healthz` body unchanged.

**What the auto guard needs to be told on deploy day.** Only `twapGuard.band` (`warnBps`, `criticalBps`, from the
deploy measurements, AF-29): with it set in `p9MonitorFile`, every one-pool quote (XAUM, ARGUS, GBPA; WETH once
admitted) gets its venue at its first route check, with nothing per quote. Everything else is already in the file
from run B11 (`priceFactories`: Arc's v3 and Aerodrome CL factories with their tiers, the v4 PoolManager with
`v4FromBlock`; `readers` bound to the registry's reader kinds) and in the registry (`priceVenues`, `priceReader`).
`autoMinUsd` keeps its default unless the Safe decides otherwise. On Arc today the choice for XAUM, GBPA and WETH will
be among the hookless v4 QUOTE/USDC pools (contracts AF-204 found no qualifying v3/CL pool for them; their v4 depths
are unmeasured), so expect either a `v4Only` choice or `p9:twap-guard-missing` with "no candidate above $30000" until
the backfill (run B12) has caught up and a pool proves deep enough; ARGUS has 132 hookless v4 pools to pick from. The
reasons and the choices are in `/status` `twapGuard[]` from the first route check after the deploy.

**Checks (item 4; local; hosted CI still blocked, AF-28).** macOS, Node 24.21.0 (`/opt/homebrew/opt/node@24`), at
`11475196`: `npm run typecheck` clean; `npm test` **816 tests, 815 pass, 0 fail, 1 skipped** (the
real-snapshot import, as before), 92.6 s (run B13: 798, 797 pass, 1 skipped; +18 in
`test/audit-final-b14.test.ts`: item 1 twelve, item 2 five, item 3 one); `npm run test:a6` 1/1 (259 s);
`handoff-check` on the CI `image` job's synthetic fixture (`keeper.yml`), run without Docker (paths in a scratch
directory, the RPC URL in the script's environment): full mode SEND=0 exit 0 with the expected line (and the new
reminder line on stderr), SEND=1 refused with `SendNotOffError` by the sending-off gate; `--pre-deploy` exit 0 with the
expected `d1` line against `modules-pre-deploy` (no reminder), and refused against `p9.yaml` MONITOR naming
`--post-deploy`; `--post-deploy` against the fixture as it is (no `twapGuard.band`) **refused by name,
`TwapGuardBandError`** (new), then exit 0 at SEND=0 and SEND=1 (all five `ok`, the reminder on stderr) with the band,
the B11 keys, a v4 venue bound to its reader, `v4FromBlock` and `autoMinUsd` in the fixture's monitor file, and with a
`holderFile` in census mode; a `holderFile` with `p8: "push"` and one that is not JSON each refused by name,
`HolderPolicyError` (new). The CI fixture itself (`keeper.yml`) is unchanged: it never runs `--post-deploy`, and its
full-mode exact-match line is unchanged (the reminder is on stderr). **Docker: not available on this machine** (the
client is 29.5.2, the daemon is not running: `docker info` cannot connect to its socket), so the image was not built
and the image job's handoff-check did not run inside it; AF-130's compose-secrets part stays open.

**Found, not fixed (for M).**
1. Item 1: a candidate hovering at the bar (`autoMinUsd`) can be chosen and dropped at successive route checks (one `p9:twap-guard-venue` event and one `p9:twap-guard-missing` toggle per change, at most every `routeCheckBlocks`): eligibility is the stated bar with no margin, by design (the guard venue always holds at least the bar). If it flaps on Arc, lower `autoMinUsd` below the pool's typical depth, or pin the venue.
2. Item 1: the automatic choice is made from candidates on the registry's approved venues only (`priceVenues`), so a pool the Safe has not approved as a venue kind is never chosen even when deep; and a quote is "one-pool" by `pricePools.length === 1` whatever its `maxDeviationBps` (AF-29 also required band 0; a one-pool route with a non-zero band has no cross-check either, so it is now guarded too).
3. Item 1: with no band the choice uses the 100 bps agreement floor; once the band is set a choice made at 100 bps may be re-evaluated at `warnBps` only when the hysteresis allows (kept while eligible); a choice that then disagrees pages as `p9:twap-deviation`, which is the intended outcome.
4. Item 1: the choice is dropped when the route grows to two pools, but a pin (`twapGuard.venues`) is compared whatever the route, as today.
5. Item 1: `handoff-check --post-deploy` refuses on a missing band whenever the P9 module is on; it cannot know whether any one-pool quote exists (offline): at deploy three do, so the refusal is right; a future registry with no one-pool quote would still need the band in the file (a band with nothing to guard is inert).
6. Item 2: census mode needs `p8.yaml` present (`params.portal`, `params.fromBlock`); on a host whose `p8.yaml` is `OFF` the crank's C9 read-only watcher fills the P8 launch store the census reads, so the holder's census depends on the crank running beside it (as the pushes always did).
7. Item 2: the runbook's proof (3) is now the first pushes themselves after the switch to `p8: true` (census mode plans nothing by M's rule); a dry plan in census mode would have been a "planned" push.
8. Item 3: `handoff-check`'s reminder is text on stderr; the CI image job and the examples test compare stdout only, so nothing enforces that an operator read it. AF-238 is Potato's to prove (H23 stays POTATO INPUT).
9. Item 3: B13's found #7 is answered by AF-238; its row stays as the historical record.
10. For contracts run A16 (report only): the keeper's guard reads any approved v3/CL pool's `slot0` and any hookless v4 pool's storage directly (as the pin did); it does not use the registry's readers for the comparison, so a reader-kind change in the registry does not change what the guard compares.

## Run B15 (2026-10-27)

Three items on `portal9/audit-final-1-keeper` from `1a29cae1` (run B14's record): the keeper items contracts run A18
handed over (contracts AF-290) after Aero's full launch on Arc: Aero's new CL factory in the monitor (item 1), a drained
primary pool (item 2, AF-253), the guard after A18 (item 3, AF-264, AF-273). Commits prefixed `Keeper audit-final (run
B15)`, one per item; not pushed. Keeper only; no RPC or network call (fakes and fixtures in every test); no URL on any
command line (the handoff-check fixture's RPC URL is set inside its script's environment); no run against mainnet;
Node 24 (24.21.0). The root `SESSION_LOG.md` is untouched; the contracts worktree (`~/argus/p9-af-contracts`,
`portal9/audit-final-1` at `11030c23`, tag `portal9-audit-2026-10-28`, run A18) was read with `git -C` only and is
untouched. **Background (contracts runs A16b, A17, A18; P9_AUDIT_FINAL_CHANGES §4.20, §4.21; runbook §6.4, §6.5, §6.7):**
Aero launched fully on Arc on 2026-10-21 with a new CL factory, `0x7F83235643181E440433400a027618Cd50879751`
(Slipstream v1.1.0; tick spacings 1, 10, 50, 100, 150, 200, 250; its pool, library and factory code byte-identical to
Aero's published source, AF-261), and liquidity is leaving the Aero Lite factory `0xb89D…1d03` for it. It is **not** a
price venue at deploy: after the deploy the Safe approves it (`setPriceVenue(0x7F83…, AERO_LITE_TWAP, true)`, §6.7,
with the existing Aero Lite reader) and then moves routes onto its pools one step at a time (§6.5). At deploy: five
quotes (USDC, EURC, cirBTC, XAUM, ARGUS); EURC, XAUM and ARGUS price from one pool each (band 0); cirBTC from two; WETH
and GBPA are admitted later (§6.4). The registry's `_refreshBond` reads `pricePools[0]` only
(`ArgusV6QuoteRegistry.sol:498-511`), so a drained primary fails the bond refresh and every basket bond using the quote
(`:476-490`) even while `priceUsd` still prices from the other pool.

| Item | Commit | Change |
|---|---|---|
| 1 (0x7F83 in the monitor) | `340877e1` | **Config.** `0x7F83…9751` is a second `cl` `priceFactories` entry at its seven spacings, in `deploy/p9-monitor.json.example` and `EXAMPLES.md` as a production value. **No new reader binding, confirmed:** `readers` is keyed by the reader the registry binds to a venue *kind* (`priceVenues(venue)` → kind → `priceReader(kind)`), and the new factory's kind is `AERO_LITE_TWAP`, whose reader is the Aero Lite reader the existing `{ "mode": "v3" }` entry already binds; the parser refuses only one address twice (`duplicate price factory`), never two entries of one kind (tested, and through `handoff-check`: a file naming `0x7F83` twice is refused, `p9-monitor: duplicate price factory`). The entry goes in before the §6.7 batch executes. **Not a candidate until approved, confirmed (B11's rule):** `StandardLiquidityMonitor` keeps a pool as a route, guard or deeper-pool candidate only when its venue is approved in `priceVenues`; tested with the real adapter, the new factory probed at its seven spacings and its pools absent from `alternatives`, `p9:deeper-pool`, `p9:route-thin` and the guard's choice. **Design, the new signal:** `StandardLiquidityMonitor.routeCandidates` returns the approved candidates (what `alternatives` returns, unchanged) and, beside them, the pools on configured venues the registry has not approved, verified and valued exactly as a candidate (`factory()` and `getPool` confirm it, TVL at the route's primary, priced over the route's window where the pool observes) but with no reader (`reader: null`: the registry binds none to an unapproved venue). `prices()` raises **`p9:deeper-pool-unapproved:<quote>:<pool>`** (warn) for such a pool holding more dollars than the route's weakest pool, naming the venue (`venue`, `kind`, `tier`, `usd`, `registeredUsd`, `approved: false`), so M sees when §6.7 is worth doing. It is a condition of the route check: when the venue is approved it leaves the check's keys and resolves, and `p9:deeper-pool` and the guard take the pool over. An unapproved pool that fails verification is skipped and named in `prices:<quote>` (`unapprovedSkipped`: pool, venue, error), never a failed route check (informational only); an approved one still fails the check, as before. Why a separate key rather than `p9:deeper-pool` with a flag: the action differs (a venue approval, §6.7, not a route change, §6.5) and a pool on an unapproved venue cannot be registered (`setPricePools` reverts `VenueNotApproved`). **No restart on approval:** `priceVenues` is read at every route check (the venue cache lives for one call), so the next route check after the batch executes makes the pools candidates; tested (approval, then a de-approval taking them out again). |
| 2 (AF-253) | `f0145e80` | **Design.** `p9:price-liquidity:<quote>:<pool>` is **critical whenever the pool is the route's primary** (`pricePools[0]`) and under its floor, even while another pool still prices the quote, because the bond refresh then fails; the payload says why: `primary: true`, `bondRefresh` (`BOND_PRIMARY_REASON`: `_refreshBond` reads `pricePools[0]` only, `refreshBondPrice` returns `(0,false)`, the shared bond price ages, the hook's bond check cannot refresh or latch, every basket bond using the quote fails with it) and `baskets` (the admitted baskets, from the `quotes` stream, whose composition includes the quote: `basketParts` read only when the primary is drained; `null` with `basketsUnknown` when it cannot be read, the alert raised regardless). A non-primary pool keeps run B12's rule (critical only when no route pool is above its floor; `primary: false`). A one-pool quote's pool is its primary: critical as today. **The bond refresh, no longer silent.** Where the keeper refreshes a bond (the `refreshBondPrice` duty, `params.bondRefresh`; the keeper reads no bond anywhere else: it never calls `bondPriceUsd`, and the hook's `refreshBond` is not planned, both tested by source), a refresh that does not prove (no `BondPriceUpdated`) raises **`p9:bond-refresh-failed:<quote>`** (critical): in its simulation (`source: simulation`; until now only the plan's refusal "simulation did not prove completion", at most a generic `p9:refusing:<token>` once the launch's plan had been refused five passes in a row) and in its included receipt (`source: receipt`). Payload: `quote`, `token`, `block`, `primaryPool` (a token quote, read from `pricePools`) or `constituents` (a basket, from the action's proof), `reason`, `severityReason`. **Severity critical, and why:** the duty plans a refresh only for an unbonded launch within the hook's `BOND_NEAR_TICKS` of its bond, and the hook's own bond check (`_bondCheck` → `_sharedBondPrice` → `bondPriceUsd` → `_refreshBond`) reads the same primary-pool price: while it fails that launch can neither refresh its bond level nor latch its bond ("a failed read keeps the level, skips the latch"), and a basket stops at its first failing constituent. A simulation that threw (an RPC failure, not an answer) leaves the alert as it is; the next proved refresh (simulation or receipt) resolves it. `P9Planner.noteBondRefresh`, wired in `P9Module.plan` (after the verdicts) and `receipt`. B12's warn test now drains the route's second pool (p2 is the primary); the rule it tests is unchanged. |
| 3 (AF-264, AF-273) | `04996e39` | **(a) The hysteresis, and the rule.** A candidate is **chosen** only at or above `twapGuard.autoMinUsd`; the current choice is **kept** while it holds at least `GUARD_KEEP_NUM/GUARD_KEEP_DEN` = **3/4 of the bar** (`guardKeepUsd`: $22,500 at the default $30,000). A chosen pool is dropped only after losing a quarter of the bar and, once dropped, chosen again only back at the bar: the two crossings are 25 % of the bar apart, so ARGUS's v4 pool (about $35,500, A18) moving anywhere above $22,500 never changes the choice, and one swinging across the bar is chosen once. A same-class switch still needs 2× (`GUARD_SWITCH_FACTOR`), a better class still replaces a kept choice, agreement is still a condition for choosing, not for keeping (B14). The kept reason says when the choice is under the bar ("under the $30000 bar but above the keep floor $22500 (3/4 of the bar: no flapping at the bar)"). Why a band and not a dwell (N route checks below the bar): a band needs no extra state and also covers a slow drift; why 3/4: the default bar's floor ($22,500) is well under ARGUS's measured $35,501 and still three quarters of what M set as "deep enough". Not configurable (it follows `autoMinUsd`). **(b) Re-evaluation after an approval:** the guard chooses from each route check's candidates (B14), and item 1 makes an approved venue's pools candidates at the next route check, so a `0x7F83` pool can become XAUM's or any quote's guard with no config change: tested through the real adapter in item 1 (XAUM: `p9:twap-guard-missing` "no candidate above $30000 (1 candidate seen)" before, its `0x7F83` pool chosen after, `chosen` event, missing resolved, the guard compares against it), and here with A18's shapes (EURC's v4-only choice switched to its CL pool, "a better class qualified"). **(c)** below. |
| 4 | (this record) | Checks below. |

**The guard's choices, before and after the venue approval** (A18's offline figures, AF-264, from A16b's measurements at
28,070,266 under the committed routes, checked here on fixtures shaped like them, `test/audit-final-b15.test.ts`; the
`0x7F83` pools' dollars from A16b, AF-256; nothing measured in this run):

| Quote | Deploy (no `0x7F83`) | After §6.7 (`0x7F83` approved), routes unchanged | After §6.5's route changes |
|---|---|---|---|
| EURC (one pool, v3) | v4 `0xeb0f…d1ae` ($213,364 in-range notional, 1 bp), **`v4Only`** (its Aero Lite pool $29,330 is under the bar) | **CL `0x6f57…3742` ($426k)**: `switched`, "a better class qualified" (a v3/CL pool with a usable oracle; cardinality 900: if its oracle cannot serve the route's window it is priced at spot, class 1, and still beats v4) | step 1 makes EURC `[v3, 0x6f57…]`, two pools: the guard drops EURC (`dropped`, no guard needed) |
| ARGUS (one pool, v3) | v4 `0xebde…1455` ($35,501, 33 bps), **`v4Only`**, near the bar: kept down to $22,500 (item 3(a)) | unchanged: no ARGUS pool on `0x7F83` (A16b) | unchanged |
| XAUM (one pool, v3) | **none**: `p9:twap-guard-missing:XAUM` "no candidate above $30000" (nothing above $195) | unchanged: no XAUM pool on `0x7F83` (A16b); one appearing above the bar would be chosen at the next route check | unchanged |
| cirBTC (two pools) | no guard (the registry cross-checks its two pools) | no guard; `0x86a6…03c7` ($481k) is a `p9:deeper-pool` / `p9:route-thin` candidate | step 2 replaces its Aero Lite second pool with `0x86a6…`: still two pools, no guard |
| WETH (not admitted) | not route-checked | not route-checked; its `0xad5e…eace` ($471k) is not a candidate of anything until WETH is admitted | step 3 admits WETH on `0xad5e…` **alone**: that pool is its route pool and never its own guard; the guard chooses among the rest (its Aero Lite pool `0x6F30…96FC` at 0.61× its floor, 20 hookless v4 pools of unmeasured depth): a `v4Only` choice or `p9:twap-guard-missing` until one proves deep enough |
| GBPA (not admitted) | not route-checked | as WETH; `0xF343…9708` ($161k) | step 4 (only once it passes A18's rules) admits GBPA on `0xF343…` alone: as WETH (its Aero Lite pool about $17, 3 v4 pools unmeasured): most likely `p9:twap-guard-missing` |

**(c) Would any `0x7F83` pool replace a v4-only choice?** Only EURC's: `0x6f57…3742` replaces `0xeb0f…d1ae` at the
first route check after §6.7 (a TWAP-capable CL pool is a better class than any v4 pool, B14's class order; agreement
with EURC's primary within the band is assumed: A16b's records give its dollars, not its price against the v3 pool),
until §6.5 step 1 makes EURC a two-pool quote. ARGUS keeps its v4-only choice (no `0x7F83` pool); XAUM stays unguarded.
cirBTC needs none. WETH and GBPA take their `0x7F83` pools as route pools, so those can never guard them.
**Expected at deploy, not a fault:** from the first route check, `p9:deeper-pool-unapproved:EURC:0x6f57…3742` ($426k
against EURC's v3 route pool, about $97k) and, if it holds more than cirBTC's Aero Lite second pool (A16b gives that pool's floor ratio, 1.055×,
not its dollars), `p9:deeper-pool-unapproved:cirBTC:0x86a6…03c7` ($481k), until §6.7.

**New config keys.** None. A new production value: the second `cl` `priceFactories` entry
(`{"factory": "0x7F83235643181E440433400a027618Cd50879751", "kind": "cl", "tiers": [1, 10, 50, 100, 150, 200, 250]}`)
in `p9MonitorFile`, with no reader added. New constants: `GUARD_KEEP_NUM`/`GUARD_KEEP_DEN` (3/4, not configurable). No
migration; no new environment variable.

**Alerts (§6).** New: `p9:deeper-pool-unapproved:<quote>:<pool>` (warn), `p9:bond-refresh-failed:<quote>`
(**critical**). Changed: `p9:price-liquidity:<quote>:<pool>` is critical for a drained primary even while another pool
prices (payload `primary`, `bondRefresh`, `baskets`); `p9:twap-guard-missing` / `p9:twap-guard-venue` follow the keep
floor (the choice is dropped under 3/4 of the bar, not under the bar). The §6 header recount: 80 rows, 91 key patterns
(B14: 78, 89).

**Runtime and status surface.** `p9_monitor_state` `prices:<quote>` gains `unapproved` (the unapproved venues' pools as
the candidates are described, `reader: null`) and `unapprovedSkipped`. `/status`, `/healthz` and `keeper_runtime`
unchanged (`twapGuard[]` shows a kept in-band choice with its reason). No `handoff-check` change.

**What M needs on §6.7's day.** Nothing in the keeper: the monitor-file entry is already in (put it in the production
`p9MonitorFile` before the deploy, from the example); after the batch executes the next route check of each quote
(within `routeCheckBlocks`, about 5 min) makes the pools candidates, resolves `p9:deeper-pool-unapproved`, and EURC's
guard announces `switched` (`p9:twap-guard-venue:EURC`).

**Checks (item 4; local; hosted CI still blocked, AF-28).** macOS, Node 24.21.0 (`/opt/homebrew/opt/node@24`), at
`04996e39`: `npm run typecheck` clean; `npm test` **824 tests, 823 pass, 0 fail, 1 skipped** (the real-snapshot import,
as before), 91.3 s (run B14: 816, 815 pass, 0 fail, 1 skipped; +8 in `test/audit-final-b15.test.ts`: item 1 three,
item 2 three, item 3 two; B12's warn test and the examples test changed with their items); `npm run test:a6` 1/1 (268 s);
`handoff-check` on the CI `image` job's synthetic fixture (`keeper.yml`), run without Docker (paths in a scratch
directory, the RPC URL in the script's environment), its monitor file **with both `cl` entries (Aero Lite and
`0x7F83…9751`)**: full mode SEND=0 exit 0 with the expected line, an exact match (the H23 reminder on stderr), SEND=1
refused with `SendNotOffError` by the sending-off gate; `--pre-deploy` exit 0 with the expected `d1` line against
`modules-pre-deploy`, an exact match (no reminder), and refused against `p9.yaml` MONITOR naming `--post-deploy`;
`--post-deploy` without `twapGuard.band` refused by name, `TwapGuardBandError` (as B14), then with the band exit 0 at
SEND=0 and SEND=1 (all five `ok`, the reminder on stderr); a monitor file naming `0x7F83` twice refused (`p9-monitor:
duplicate price factory`). The CI fixture itself (`keeper.yml`) is unchanged. **Docker: not available on this machine**
(the client is 29.5.2, the daemon is not running: `docker info` cannot connect to its socket), so the image was not
built and the image job's handoff-check did not run inside it; AF-130's compose-secrets part stays open.

**Found, not fixed (for M).**
1. Item 1: the unapproved venue's pools are verified at every route check like the approved ones (per quote and USD quote, seven more `getPool` calls for `0x7F83` and about eight reads per pool found), at most every `routeCheckBlocks`; after §6.7 the cost is the same, as candidates.
2. Item 1: `p9.yaml` `dexFactories` (LineControl's factories, the `markPool` candidates of launch-token pools) is a separate list, unchanged here: whether `0x7F83` belongs there is LineControl's approval, a contracts/Safe question, not the price monitor's.
3. Item 1: contracts AF-295 (the event scan reads the post-deploy venue as drift) is on the contracts side; the keeper names the approval only through `p9:deeper-pool-unapproved` resolving and the guard's `switched` event, not as an alert of its own.
4. Item 2: with the bond-refresh duty off (its default at deploy, AF-03, D-1) `p9:bond-refresh-failed` never fires and `p9:price-liquidity` on the primary is the only signal, checked every `routeCheckBlocks` (about 5 min), not every pass.
5. Item 2: `p9:bond-refresh-failed:<quote>` is keyed per quote and resolved only by a later proved refresh; if the launch that failed moves out of `BOND_NEAR_TICKS` (or bonds) and no other launch of the quote is near its bond, no refresh is planned and the alert stays firing until one proves (the drained primary's own alert resolves with the route).
6. Item 2: the hook's bond check also fails through the same read without any keeper action; the keeper cannot see it (no event on a failed read), only the cause (the drained primary) and its own refresh.
7. Item 3: the keep floor is fixed at 3/4 of `autoMinUsd`; a kept in-band choice is under the bar, so `/status` can show `eligible: 0` beside a choice (its `why` says it is kept in the band).
8. Item 3: EURC's `0x6f57…` counts as "TWAP-capable" only if its oracle serves EURC's route window (cardinality 900, A16b); if not, it is chosen at spot (class 1), still over the v4 pool; and its agreement with EURC's primary is not in A16b's records (a disagreeing pool is not chosen, and EURC keeps its v4-only choice).
9. Item 3: after §6.4 WETH's and GBPA's only well-funded pools are their own route pools, so their guards fall to unmeasured v4 pools or stay missing (B14 found #2 for the one-pool quotes; nothing here changes that).

## Run B16 (2026-10-30)

Andrew's round-7 report (2026-10-28, keeper `ec677d77`), eight items on `portal9/audit-final-1-keeper` from `ec677d77`
(run B15's record). Commits prefixed `Keeper audit-final (run B16)`, one per item, each with a test that fails before
the fix; not pushed. Keeper only; no RPC or network call (fakes and fixtures in every test); no URL on any command
line; no run against mainnet; Node 24 (24.21.0). The root `SESSION_LOG.md` is untouched; `contracts-portal9/` and
`tools/` are untouched; the contracts worktree (`~/argus/p9-af-contracts`, `portal9/audit-final-1` at `3dbde45b`, run
A20) was read with `git -C` and `grep` only (the token factory's CREATE2 prediction, `markPool`, the deploy config's
`admitAtDeploy`). No tag moved or created.

| Item | Commit | Change |
|---|---|---|
| 1 (High: an empty v3 tier aborted the route check) | `0e052d9e` | `StandardLiquidityMonitor.routeCandidates`: an approved venue's pool that cannot be verified or valued (an empty Uniswap v3 pool on an unused fee tier answers `slot0` zero: `twapGuard: zero spot price`, `monitor-liquidity.ts:171-177` through `usdFromSqrtPrice`) is skipped and named (`failed`: pool, venue, kind, tier, error); `prices()` raises **`p9:route-candidate-skipped:<quote>:<pool>`** (warn, a condition of the route check: pool, venue, kind, fee tier, reason). The floor and primary alerts (`p9:price-liquidity`, `p9:price-liquidity-warn`) are committed in their own transaction **before** the primary price is read or the candidates are listed (`monitor.ts` early commit), so nothing later can suppress them; the full commit writes the rest and resolves keys that left. Test: an empty v3 tier next to a drained primary (one-pool XAUM, two-pool cirBTC): the critical fires, the empty pool is named with tier 3000 and its reason, the check completes and the key resolves once the pool is initialised; a later dollar read throwing still leaves the critical. Three older tests that expected an approved candidate's failure to reject the check now assert it is skipped and named. |
| 2 (Medium, AF-334: pools paid before marked) | `68b99660` | **(a)** `P9Planner.poolGate`: before `claimDividendsFor(holder)` on a holder with code (`eth_getCode` at the plan's block), an `eth_call` of `token.markPool(holder)` from the keeper wallet (`markPool` is permissionless: the token checks `factory()`, LineControl's `dexFactories`, the pair and the factory's lookup, `ArgusV6Token.sol:262-297`): a mark that would succeed is planned **instead of** the payment (one target with the factory scan's mark); a holder that reverts the mark but answers `factory()` with a non-zero address is **not paid** and raises **`p9:unmarkable-pool:<token>:<holder>`** (warn); a contract with no `factory()` (a wallet, a Safe) and an account are paid; an RPC failure (not an answer) throws, nobody is paid that pass. Used by the crank's dividend duty and by the holder process (when it observes a P9 job and again at the send's block). **(b)** `module.plan` lists the marks first (before cranks and dividends), every pass. **(c)** one cursor per `dexFactories` entry, never restarted per launch (below). **(d)** 10,000-block windows where the endpoints take them, Arc's official host's serial rules otherwise (below). |
| 3 (Medium: keeper-api could not deliver alerts) | `d4b19f7d` | `deploy/compose.yaml`: keeper-api mounts `/etc/argus-keeper/secrets/webhook.json` at `/secrets/webhook.json` read-only (the webhook file only, no keystore), so the run B13 alert watchdog (`src/processes/api.ts:28`) delivers a frozen or dead crank's alerts. Test: every process under `src/processes` that builds the webhook (api, crank, holder, ledger; found from the source) has a compose service that mounts it read-only at `operations.json.example`'s `webhookFile`. The systemd unit and the single-container Railway service needed no change. |
| 4 (Medium: an unpriceable quote was silent) | `63f886da` | **`p9:quote-unpriced:<quote>`** (critical) whenever `priceUsd` is not ok (or 0), whatever the cause (pools under their floors, or two TWAPs outside the band with every pool deep, which raised nothing before: the route check fell back to the primary's spot, `monitor.ts:831-832`); the spot is context only (`spotUsd`, or `spotError`); committed with the floor alerts, so a primary with no spot cannot hide it. Test: two TWAPs apart on a deep two-pool route (critical, no floor alert), resolved when priced, and an empty primary. |
| 5 (Medium: the Portal 8 cutover) | `0e7fb24d` | **(a)** `p8SendStall`: a P8 crank tick whose every send was refused or dropped (or whose submit threw) is the stall `refused`, not a planned launch (`crank.ts:286-297`), so the preflight cannot say stoppable after every send was refused. **(b)** census caught-up by cursor lag: `caughtUp` counts cursors within `lagBlocks` of the head (`p8HolderLagBlocks`: one round of the census over every group at about two blocks a tick, doubled, at least 120), `atHead` keeps the old count (`p8/reader.ts:204-246`); 900 launches now report caught up. **(c)** `P8Runtime.plan`: the registry cursor (the crank's discovery head) may be within `P8_REGISTRY_HEAD_LAG_BLOCKS` (120) of the planning block either side; completeness stays the `launchCount` at the planning block; holder push mode no longer throws on every tick (`holders/p8.ts:50, :58`). **(d)** `docs/CUTOVER_RUNBOOK.md`: who pushes Portal 8 dividends, phase by phase (below), proof (1) by cursor lag, the preflight's new stall, and step 2's stop proof (below). |
| 6 (Low: a truncated `eth_getLogs` lost holders) | `09105cac` | `holderRescanTick` (`src/modules/holders/rescan.ts`): one launch at a time, one window of its `Transfer` logs a tick (one address per request, the census's span), from its origin up to the regular scan's cursor, launch by launch, then over again; a holder the regular scan never recorded is inserted and raised, **`holders:rescan-added:<module>:<token>`** (warn); a failing window **`holders:rescan-error:<module>`** (warn). Run by the holder process after each P9 holder tick and each P8 census tick. |
| 7 (Low: AR-5) | `dbd58bd8` | `ar5Revert` matches Arc's native USDC's `Error("Blocked address")` (the data and the message alone), `ar5.ts:33-52`. |
| 8 (docs) | `6aca4be6` | `TwapGuardBandError` (and its doc comment, `EXAMPLES.md`): "(EURC, XAUM and ARGUS at deploy; WETH and GBPA once admitted)", as the deploy config (`portal9-deploy-config.json`: EURC, XAUM, ARGUS one pool each, `admitAtDeploy` true; WETH, GBPA false). |
| 9 | (this record) | Checks below. |

**Item 2(c): can a launch token's address be known before Portal 9's deployment block? Yes, so the one-time backfill
applies.** The token factory and the Portal are CREATE2-deployed at addresses the deploy tool predicts from the
published config (`DEPLOY_RUNBOOK.md` stage A: "17 CREATE2 deploys … each address asserted equal to its
prediction"), and a token lands at CREATE2(tokenFactory, `keccak256(abi.encode(portal, launcher, tokenSalt))`,
`keccak256(creationCode ++ abi.encode(name, symbol))`) (`ArgusV6TokenFactory.sol:8-12, 39-45`): a launcher knows its
token's address before it launches, and before the deploy. A Uniswap v3 or Aerodrome CL factory creates a pool for an
address with no code. So a pool of a launch token can predate the deployment block. **Design:** the forward cursor
(`p9_anchors` `factory:<factory>`) starts at max(the factory's creation block, `p9.yaml` `fromBlock`; the deployment
block); each factory created before the deployment gets ONE one-time backfill from its creation block up to the
deployment (`factory-backfill:<factory>`), read only after every forward cursor is at the head (no backfill window is
read while a forward one is behind), and never again. Every `PoolCreated` of the factory is recorded with both tokens
(migration 024, `p9_factory_pools`), so a launch found later already has its candidates (the rows naming it; 006's
rows of the old per-launch scan are read too). A reorganised forward anchor drops that factory's rows since its start
and rescans (`p9-reorg:factory:<factory>`; the backfill is below the deployment and kept). The scan runs in its own
crank loop (`p9-factories`, 1 s), so its spacing never holds up a plan; a failing factory backs off 1 s, doubling, at
most 600 s, and stays in `p9-factory-scan` while it waits. `p9.yaml` `dexFactories` `fromBlock` is each factory's
**creation** block (the example says so; the production values are still AF-335, Potato's).

**Item 2(d): ranges and the official host.** `factoryScanPacing`: whenever an endpoint is `rpc.mainnet.arc.io` (the
pool may fail over to it at any request), the serial rules: 2,000-block windows, one address per `eth_getLogs` (each
request names one factory, no token filter), at least 1 s between the scan's requests (headers and approval reads
included), the backoff above, 8 windows a tick. Otherwise the widest range the pool's endpoints take now
(`logsRangeMax`, `KEEPER_RPC_CAPS` holds), at most 10,000, no spacing. Progress in `keeper_runtime` `p9:factory-scan`
(`behind` per factory and phase).

**Item 2: time to a launch's first markPool candidate, before and after.** The report's own parameters were not
available here, so Andrew's two cases were re-run on a fixed synthetic model (`test/audit-final-b16.test.ts`
`timeToCandidate`; the "before" figures from the same harness run against `ec677d77`'s `factories.ts`): four
configured factories (the three deploy-time ones and `0x7F83`), each created 100,000 blocks (about 14 h) before the
deployment block, the launch's pool created 3,000 blocks after it, the head 5,000 after it, every request (an
`eth_getLogs`, a header, an approval read) one second apart (the official host's serial rule):

| Launches | Before (`ec677d77`): requests (`eth_getLogs`), ticks | ≈ time at 1 s/request | After: requests (`eth_getLogs`), ticks | time |
|---|---|---|---|---|
| 7 | 14,948 (5,824), 104 | about 4.2 h | 28 (8), 1 | 27 s |
| 200 | 415,616 (166,400), 104 | about 4.8 days | 28 (8), 1 | 27 s |

Before, each (factory, launch) pair scanned from the factory's creation block in 1,000-block chunks with two
`eth_getLogs` each (both token orderings), so a tick cost 2 × launches × factories requests and a launch found later
started over; the time grows with the launches and with the blocks since the factory's creation (on Arc's real
factories, created millions of blocks before the deployment, weeks). After, it depends on neither: a pool created
after the deployment is found within the forward windows of the first tick (with 10,000-block windows: one window per
factory, no spacing). The first mark then goes out at that launch's next plan (`module.plan` lists marks first). The
one-time backfill below the deployment costs about ⌈(deployment − creation) / 2,000⌉ windows of three requests per
factory on the official host (25,000,000 blocks: about 10.4 h per factory), a fifth of that at 10,000 blocks, and
starts only once the forward cursors are at the head.

**Item 5(d): who pushes Portal 8 dividends, and the stop proof.** The runbook's §0 item 5 now has a phase table: the
old keeper pushes them through the shadow, the preflight and from `STOP` (its dividend schedule only, C2) until the
GK's census is caught up **by cursor lag** for a full day and proof (2) has passed; then `holderFile` `p8: true`, the
GK's holder wallets from their first clean rotation (proof (3)), and the old keeper's dividend schedule stopped right
after (a short overlap). **Whether the old keeper's crank and dividend sends share a wallet cannot be checked here**
(its code and wallets are not in this repo; C1 and C2 are Potato's). Because its dividend pushes keep running after
`STOP`, a shared wallet's nonce keeps moving, so step 2's proof is now **"no crank transaction since `STOP`"**:
`cutover-compare.ts shadow` prints `stopProof[]` per wallet (`crankSends`: every transaction that is not purely
Portal 8 `claimDividendsFor`, unclassified and reverted ones included; `p8DividendSends`; `sharesCrankAndDividends`;
`stopped`), and every `stopped` must be true; the old "`startNonce` = `endNonce`" rule is struck through and kept for
a wallet that pushes no dividends; a shadow over the 24 h before `STOP` shows whether a wallet shares.

**New config keys.** None. `p9.yaml` `dexFactories` `fromBlock` now means the factory's creation block (the scan
starts its forward cursor at max(it, `deploymentBlock`) and reads below the deployment once). New constants:
`OFFICIAL_SCAN_PACING`, `FACTORY_SCAN_SPAN_MAX`, `FACTORY_SCAN_BACKOFF_MAX_MS`, `P8_HOLDER_LAG_MIN_BLOCKS`,
`P8_REGISTRY_HEAD_LAG_BLOCKS` (120). Migration 024 (`p9_factory_pools`). No new environment variable.

**Alerts (§6).** New: `p9:route-candidate-skipped:<quote>:<pool>` (warn), `p9:unmarkable-pool:<token>:<holder>`
(warn), `p9:quote-unpriced:<quote>` (**critical**), `holders:rescan-added:<module>:<token>` and
`holders:rescan-error:<module>` (warn). Changed: `p9-factory-scan` (per factory, paced, backoff), `p9:ar-5:<target>`
(also "Blocked address"), `p9-reorg:factory:<factory>` (the subject is the factory, no longer factory:token). The §6
header recount: 84 rows, 96 key patterns (B15: 80, 91).

**Runtime and status surface.** `keeper_runtime`: `p9:factory-scan`, `holders:rescan:p9`, `holders:rescan:p8`.
`p9_anchors`: `factory:<factory>`, `factory-backfill:<factory>` (the old `factory:<factory>:<token>` rows are no longer
read or written). `p9_monitor_state` `prices:<quote>` gains `failed`. `/status` `p8Holders` gains `lagBlocks` and
`atHead` (`caughtUp` and `behind` by lag). `cutover-compare.ts shadow` gains `stopProof[]`; the preflight's reasons
can name the stall `refused`. A new crank loop, `p9-factories`. `/healthz` body unchanged.

**Checks (item 9; local; hosted CI still blocked, AF-28).** macOS, Node 24.21.0 (`/opt/homebrew/opt/node@24`), at
`6aca4be6`: `npm run typecheck` clean; `npm test > /tmp/b16-test.log 2>&1` exit 0: **839 tests, 838 pass, 0 fail, 1
skipped** (the real-snapshot import, as before), 90.8 s (run B15: 824, 823 pass, 1 skipped; +15 in
`test/audit-final-b16.test.ts`: item 1 two, item 2 four, items 3, 4, 6, 7 and 8 one each, item 5 four). Every
item's new test fails against the source before its fix (items 2, 5 and 6 at the import of the new
module or export, the others on their assertions; items 1, 3, 4 and 7 were run so). Not re-run this time: `npm run test:a6` (the sender is unchanged),
`handoff-check` in its three modes on the CI fixture (only its unit tests, which pass), Docker (not checked).

**Found, not fixed (for M).**
1. **Fixed in run B16b (`115ffcf3`).** Item 1: `p9:route-candidate-skipped` is a standing warn for every empty fee tier on an approved venue (cirBTC's and XAUM's at deploy) for as long as the pool stays empty: the report asked for a warning; an "empty pool" exemption (or info severity for `slot0` zero) would quiet it. M's call.
2. Item 2(a): a contract holder that answers `factory()` but is not a pool (some smart wallets) is not paid and alerted (`p9:unmarkable-pool`): by the rule asked for; the alert names it.
3. Item 2(a): the gate costs one `eth_getCode` per payable holder per plan (and two `eth_call`s for a holder with code); a gate read that fails (an RPC failure) fails that launch's plan for the pass, as any planner read does.
4. Item 2(c): `p9_factory_pools` keeps every pool the configured factories ever create (all of Arc's Uniswap v3 and Aero CL pools), not only launch pools: bounded by the chain's history, not by config.
5. Item 2(d): the 1 s spacing is the factory scan's own; the keeper's other loops (planning, the monitor, the holder census) are not spaced by it on the official host (the pool's 429 handling applies to them, as before). The official rules apply whenever any endpoint is the official host, even beside a paid node (conservative).
6. Item 2: the 7- and 200-launch figures are this run's synthetic model (the report's parameters were not available here); Andrew's own figures may differ in Δ and factory count, not in the shape (before: ∝ launches × factories × blocks since creation; after: independent of launches).
7. **Fixed in run B16b (`719c11e2`).** Item 5(b): `lagBlocks` assumes about two Arc blocks a 1 s holder tick; a `holders.json` `intervalMs` far above 1 s makes a real round longer than the tolerance (not configurable).
8. Item 5(c): the tolerance applies to the crank's own P8 plans too (they plan at the registry cursor, 0 apart, so nothing changes for them).
9. Item 5(d): whether the old keeper's cranks and dividend pushes share a wallet stays unknown until Potato runs the pre-`STOP` shadow (C1, C2).
10. Item 6: a P8 rescan round over about 14,000 launches at 10,000-block windows and 1,000,000 blocks each takes about 1.4 M ticks (16 days at 1 s): a safety net, found within one round; the rescan's own `eth_getLogs` could be truncated too (the next round repeats it).
11. Item 7: the exact on-chain shape of Arc USDC's blocked-address revert was not measured (no RPC this run): matched by the text "Blocked address" in an `Error(string)` or the message; a custom error with its own selector would not match.
12. **Fixed in run B16b (`1386a3c4`).** Item 8: `scripts/rehearse-p9.ts:102` and `test/rehearse-p9.test.ts:18` still say six quotes are admitted at deploy, GBPA included; the deploy config has GBPA `admitAtDeploy` false. Outside item 8 (the rehearsal binding's counts); not changed.
13. Session log: run B2 (`56a72145`) removed `docs/portal9/SESSION_LOG.md` from this branch (the integration log is the contracts branch's, which run A copies keeper entries into) and runs B3 to B6 noted it "not recreated". This run's instructions asked for a "Run B16" entry there, so it is recreated in its own commit (the record commit's successor), easy to drop if the integration log should stay on the contracts branch only.

## Run B16b (2026-10-30)

Three of run B16's found-not-fixed items (#1, #7, #12), on `portal9/audit-final-1-keeper` from `39b37fe0`. Commits
prefixed `Keeper audit-final (run B16b)`, one per item, each with a test that fails before the fix; not pushed. Keeper
only; no RPC or network call (fakes and fixtures); no URL on any command line; Node 24 (24.21.0). The root
`SESSION_LOG.md` is untouched and `docs/portal9/SESSION_LOG.md` is not recreated (run B2 removed it; B16's recreation
was reverted in `39b37fe0`); `contracts-portal9/` and `tools/` are untouched; the contracts worktree (`3dbde45b`) was
read with `git -C` only. No tag moved or created.

| Item | Commit | Change |
|---|---|---|
| 1 (B16 #1: an empty fee tier was a standing warn) | `115ffcf3` | `StandardLiquidityMonitor.verify` (`monitor-liquidity.ts`) throws `EmptyPoolError` for an approved venue's pool that is uninitialised or empty: v3/CL `slot0` `sqrtPriceX96` zero, or in-range `liquidity()` zero while `observe` reverts (no TWAP history; an `observe` RPC failure never counts); v4 the Slot0 price zero, or in-range liquidity zero (a hookless v4 pool keeps no TWAP). `routeCandidates` lists it in `empty`, not `failed`. `P9Monitor.prices` logs it **once per pool at info level** (`p9: route candidate empty, skipped`: quote, pool, venue, kind, tier, reason; when it first appears in `prices:<quote>` `empty`), raises and keeps **no alert key**, and evaluates it as a normal candidate from the first route check that finds it non-empty. Any other failure (an RPC error, a revert, bad data) stays `p9:route-candidate-skipped` (warn). The floor/primary early commit and `p9:quote-unpriced` are unchanged. The monitor's logger was `nullLogger` in production: `createP9MonitorRuntime(module, input, log)` and the crank passes its logger. Tests: B16 item 1's (the critical fires next to the empty tier; that tier now raises no key, is recorded as empty, and is a candidate once initialised; B16's second item-1 test unchanged, passes) and `B16b item 1`. §6 row updated. |
| 2 (B16 #7: the census lag assumed a 1 s tick) | `719c11e2` | `p8HolderBlocksPerTick(intervalMs, blockMs = ARC_BLOCK_MS (500), measured?)` = ⌈`holders.json` `intervalMs` / block time⌉, or the head's advance measured since the previous holder tick (the `holders:p8` row, if within three intervals) when that is more. `p8HolderLagBlocks(…, blocksPerTick)` = max(120, 60 ticks, two rounds) in those blocks: at 1 s exactly B16's value, at 10 s ten times it; B16's 120-block floor kept. `holderP8Tick` derives it and passes it to `censusHolders`; `/status` `p8Holders` gains `blocksPerTick`. Test `B16b item 2`: 1 s = B16's formula, 10 s = ten times it (900, 14,000, 40,000 launches); the census driven through `holderP8Tick` at 900 launches is caught up at 1 s and 10 s, and 2,000 launches at 60 s (cursors up to 240 blocks behind) where B16's fixed 120 was not. `CUTOVER_RUNBOOK.md` §0 item 5 (proof (1)'s tolerance). The B13 and B14 tests that pin `censusHolders`' options now include `blocksPerTick`. |
| 3 (B16 #12: the rehearsal said six quotes) | `1386a3c4` | The deploy config is `docs/portal9/deploy/portal9-deploy-config.json` at contracts `3dbde45b` (the brief's `tools/deploy-config/portal9-deploy-config.json` does not exist at that commit): `quoteOrder` USDC, EURC, cirBTC, XAUM, WETH, ARGUS, GBPA; WETH and GBPA `admitAtDeploy` false (contracts run A17, M 2026-10-27): **five quotes at deploy plus two baskets, seven canaries**. `scripts/rehearse-p9.ts` already derives the names and count from the config; its comment (`:101-106`) now says five / seven (nine once both are admitted) and names the source. `test/rehearse-p9.test.ts`'s binding fixture mirrors the config, and its counts follow; A12's anvil manifest fixture keeps its own GBPA-admitted config (noted in the file). Test `B16b item 3`. |
| 4 | (this record) | Checks below. |

**Checks.** macOS, Node 24.21.0, at `1386a3c4`: `npm run typecheck` clean; `npm test > /tmp/b16b-test.log 2>&1` exit 0:
**842 tests, 841 pass, 0 fail, 1 skipped** (the real-snapshot import, as before), 93.2 s (run B16: 839 / 838 / 0 / 1;
+3: `B16b item 1` and `B16b item 2` in `test/audit-final-b16.test.ts`, `B16b item 3` in `test/rehearse-p9.test.ts`).
Each new test fails against the source before its fix: items 1 and 3 on their assertions, item 2 at the import of the
new export (`ARC_BLOCK_MS`); B16 item 1's updated test fails before as well. Not re-run: `npm run test:a6`,
`handoff-check` on the CI fixture, Docker.

**No new config keys, no migration, no new alert key.** New: `EmptyPoolError`, `EmptyCandidate`, `ARC_BLOCK_MS`,
`P8_HOLDER_LAG_MIN_TICKS`, `p8HolderBlocksPerTick`; `p9_monitor_state` `prices:<quote>` gains `empty`; `/status`
`p8Holders` gains `blocksPerTick`; the P9 monitor now logs through the crank's logger.

**Found, not fixed (for M).**
1. Item 1: an unapproved venue's empty pool still lands in `unapprovedSkipped` (no alert either way, as before); only the approved-venue case was asked for.
2. Item 1: "empty" for v3/CL with a non-zero price needs `observe` to revert; a pool with TWAP history whose in-range liquidity is now zero is a normal candidate (valued by its balances), as asked. The "once per pool" log is keyed on the route check's stored `empty` list (`p9_monitor_state`, so a restart does not repeat it); a pool that fills and empties again is logged again (by design).
3. Item 2: the floor now scales with the tick (60 ticks): at 1 s it is B16's 120, at the 60 s maximum 7,200 blocks (about an hour of Arc blocks). The brief said "keep B16's floor of 120 blocks"; it is kept as the absolute minimum, but a fixed 120 alone would leave 900 launches at 10 s at 120 (not proportionally larger), so the floor is expressed in ticks. M's call if a tighter tolerance at slow ticks is wanted.
4. Item 2: the measured advance comes from the previous holder tick's `holders:p8` row; one long tick (an RPC stall) widens that tick's tolerance only.
5. Item 3: `HANDOFF.md:206` (the GK-15 timing estimate, "six quotes at deploy plus two baskets; N = 8") and run B12's records still say six / eight; they are records of their dates and were not edited.

## Run B17 (2026-10-31)

Contracts run A21's finding **AF-369** (tag `portal9-audit-2026-10-30` = `8cabeeb5`, branch head `9a8bfc5e`), on
`portal9/audit-final-1-keeper` from `0f5ee432`. One fix commit with its tests, then this record; not pushed. The root
`SESSION_LOG.md` is untouched and `docs/portal9/SESSION_LOG.md` is not recreated; `~/argus/p9-af-contracts` was read
with `git -C` only (`tools/portal9-deploy` `canary_manifest`, `nonce_plan`, `post_unpause_steps`, `drop_canary`,
`rejection_batch`; the runbook's 12.3, 12.7, 12.11a/b, §6.3 and §9 (A21) at `9a8bfc5e`). No tag moved or created. No
mainnet broadcast. Node 24.21.0.

| Item | Commit | Change |
|---|---|---|
| AF-369 (a drop stopped 12.7): **fixed** | **`a4d79665`** | `scripts/rehearse-p9.ts` `manifestPopulation` (`:286-366`; the gap walk `:312-326`, the later steps `:327-345`): since A21 (T1) a dropped canary's Safe tx nonce is consumed by a Safe rejection (`rejections`) and no later nonce moves, so the canaries' nonces have a gap there. The plan check now walks the canaries' block from `safeNonceAtBuild` and accepts a nonce only as the next canary in the 12.3 order or as a rejection of a canary listed in `dropped`, at that row's `droppedSafeTxNonce`. **Refused, each with its own message:** any other gap ("cirBTC's Safe tx nonce 6 -> 7 breaks the plan from 3: nonce 5 is neither the next canary nor a dropped canary's rejection"); a rejection naming a canary that is not dropped, or at another nonce than its drop; two rejections for one canary; a rejection outside the canaries' block; a dropped canary without a rejection (the pre-A21 shifted drop, which would let the signed fund batch run again at the shifted claims nonce); a dropped canary still listed among the canaries (already refused, "listed twice"); a `claims.file` listed under `superseded`; `steps["12.7 keeper launches cranked"]` that is not the canaries' count. **fund, claims, unpause, `dexFactory` (12.11a) and `priceVenue` (12.11b) are read from the manifest**, each checked as one Safe transaction at the next nonce (nothing is derived from a canary count), and returned as `safeNonces` (the report's new `safeNoncePlan`). Expected launches are unchanged in shape: the manifest's `canaries` (dropped and skipped are never in it, B12), equal to `counts.canaries`. **Other readers:** `git grep` for the manifest's file name, `PORTAL9_CANARY_MANIFEST`, `safeNonceAtBuild`, `nonceAfter` and `droppedSafeTxNonce` finds only `rehearse-p9.ts` (and its tests and `docs/GK-15_DRIVER.md`, which states no nonce rule): nothing else to fix. |
| Record | (this record) | Below. |

**Tests** (`test/rehearse-p9.test.ts`; the B12 helper `manifest()` now writes the A21 shape: a dropped canary keeps its
place and nonce, a rejection there, the rebuilt claims file at the same nonce, `superseded`, `dexFactory` /
`priceVenue`): `B17 (AF-369): a drop at each of the seven canary positions: …`; `… a skip plus a drop: …` (also two
drops, the last canary among them); `… an unexplained gap, a pre-A21 shifted drop, and a dropped canary still expected
are refused`; `… a rejection without its dropped canary is refused`; `… A21's drop case, EURC dropped at nonce 4: the
rejection there, claims rebuilt at 11, unpause 12, 12.11a 13, 12.11b 14`; `… the driver reads A21's post-drop manifest
and expects its six (it no longer stops at "breaks the plan")` (anvil). Against `0f5ee432`'s source all six fail, the
A21 case with A21's own message ("cirBTC's Safe tx nonce 5 -> 6 breaks the plan from 3"), and so does the updated B12
"dropped canary likewise" test; all pass at `a4d79665`.

**Checks.** At `a4d79665`: `npm run typecheck` clean; `npm test > /tmp/b17-test.log 2>&1` exit 0: **848 tests, 847
pass, 0 fail, 1 skipped** (the real-snapshot import, as before), 91.0 s (B16b: 842 / 841 / 0 / 1; +6, the B17 tests).
Not re-run: `npm run test:a6`, `handoff-check`, Docker.

**A21's drop rehearsal re-run with this keeper (runbook §9 (A21) run 3).** A throwaway worktree
(`git -C ~/argus/p9-af-contracts worktree add --detach /tmp/p9-a21-tag portal9-audit-2026-10-30`, `8cabeeb5`; its five
submodules copied from the contracts worktree at the tag's recorded commits, no network clone); the keeper from
`git archive a4d79665` with `npm ci` in a scratch directory (`REHEARSAL_KEEPER_ROOT`, this repository not used); plain
anvil 1.7.1 forked at **23,926,200** from the official host (its URL from `rpc.py`'s `OFFICIAL_ENDPOINTS`, on anvil's
argv only, as in A17/A18/A21; `--accounts 0 --auto-impersonate --chain-id 5042 --retries 20 --fork-retry-backoff 2000
--compute-units-per-second 25 --hardfork prague`), port 8575; `REHEARSAL_DROP=EURC`, the USDC stand-in, no
`REHEARSAL_CRANK`. 18:10–18:44 UTC. The first two starts stopped at step `usdc` on the host's `-32603 internal error`
for one account read at the pin (intermittent: a direct `cast nonce` at the pin failed once, then answered); the
third ran without a stop. At convergence the chain was snapshotted (`evm_snapshot`, with the Safe-state file and the
manifest): **path B** ran A21's way (`REHEARSAL_CRANK=canary`, then 12.8) to measure the claims; then `evm_revert` and
**path A**, the keeper's driver at 12.7 and every step through `postcheck`. Nothing in the throwaway worktree was
committed; the evidence (keeper report, manifest, rejection record, rebuilt claims, both log sections) was copied out
and the worktree removed (`worktree remove` refuses a tree with submodules: `--force`).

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
| 12.11b `setPriceVenue(0x7F83…, AERO_LITE_TWAP, true)` (nonce 14) | 104,623; SafeTx hash `0x2c657100…3599` = the anchor sheet's; `verify` at the pin REFUSED on the venue's 0-byte code (expected, as A21) | 15 |
| post-unpause | `CheckPortal9` post-unpause **233 / 0**; scan `--stage final` 3 differences (pause, `dexFactories`, `priceVenues`, as A21); **`--stage post-unpause --after 12.11b` CLEAN** | 15 |

**Why the rebuilt claims cost 1,117,163 in A21's drop run and 741,957 in its normal run (and 643,696 here).** Not
the claims file, the tokens or the drop: path B and path A executed the same rebuilt batch at the same nonce on the
same chain state up to 12.7, and differ only in who cranked. `claimCreator()` → `_claimLeg` pays only what is owed,
and `_pay` (`ArgusV6Escrow.sol:556-571`) unlocks the v4 PoolManager to burn and take the escrow's ERC-6909 claim
whenever its ERC-20 balance is short. **Path B** (`CanaryPortal9Crank` only cranks: no `claimCreatorLeg`, no
`redeem`): all six `CreatorClaimed` events pay a non-zero leg (USDC 1,680,000; cirBTC 1,996; XAUM 405,620,561,404,326;
ARGUS 104,688,004,735,453,177,388; bUSDC-EURC 1,680,335,111,489,351,174; bUSDC-ARGUS 1,681,511,923,996,860,856 raw),
each escrow holds 1 wei of its quote, so each claim writes `legDrawn` / `creatorDrawn`, runs a PoolManager unlock with
an ERC-6909 burn (6) and a take (PoolManager → escrow), then the transfer to the Safe: 31 logs, 12 ERC-20 transfers,
≈186,000 gas an escrow. **Path A** (the keeper's `claimCreatorLeg` already paid the Safe and `redeem` moved the
claims to ERC-20 during 12.7): all six `CreatorClaimed` are **0**, no storage write, no unlock, no transfer: 13 logs,
≈107,000 an escrow (the registry's creator-of-record read and `markActive`, the event, the MultiSend). A21's normal run
was keeper-cranked like path A: 741,957 / 7 ≈ 106,000 an escrow, the same per-escrow cost, so **741,957 → 643,696 is
the one escrow fewer, and 643,696 → 1,117,163 is the escrow state the crank left** (≈79,000 an escrow for the unlock,
burn, take, transfers and the zero-to-non-zero writes). The Safe ends with the same USDC either way (1,169,428,610:
path B's claims raise it by 1,680,000, path A's keeper had already paid it). The claimed amounts and the token mix
matter only through whether anything is owed; any non-zero claim costs the unlock path.

**No new config keys, no migration, no new alert key.** New: `SafeNoncePlan`, `CanaryPopulation.safeNonces`, the
report's `safeNoncePlan`.

**Found, not fixed / disagreements.**
1. A manifest without `dexFactory` / `priceVenue` (written before A21: the A12 fixture) is still accepted, the two
   steps simply not checked; both must be present together. The tool's `load_manifest` requires them since A21; making
   the keeper require them would refuse the committed A12 fixture. M's call.
2. A pre-A21 drop (shifted nonces, no rejection) is now refused. That is deliberate (A21's T1: it would re-run the
   signed fund batch), but it means a manifest dropped with an older tool cannot be read by this keeper at all.
3. The keeper checks the rejection's place in the plan, not its file (the record's hash, its single CALL to the Safe):
   that is `verify_batch.py`'s, and the keeper never signs Safe transactions.
4. The runbook's §6.3 and 12.7 rows (`9a8bfc5e`) still say "after a drop, stop and tell M before 12.7 … until a keeper
   run accepts `rejections`, AF-369": a contracts-side edit for the next A run, naming `a4d79665`.
5. The brief's `read -rs ARC_RPC_URL` needs an interactive terminal; as in A13/A14 (and this machine's sessions), the
   official host was taken from `rpc.OFFICIAL_ENDPOINTS` into the environment and onto anvil's argv only. The direct
   probe of the host used `cast` with the URL in `ETH_RPC_URL` (8 requests, 1.5–5 s apart, block 23,926,200 reads);
   four earlier `urllib` requests were answered 403 by the host and not retried.
6. The path-B branch (snapshot, `CanaryPortal9Crank`, claims, revert) was added to measure the claims gas instead of
   inferring it; path A's chain is the reverted one, so path B's transactions are not in its history.

## Run B18 (2026-11-02)

The keeper's side of the v4 quote add-on (M's decision 2026-11-01; contracts runs D2, D2b, D3 at `da459cd1`, branch
`portal9/v4-quote-addon`, read with `git -C` and its build's `out/` read only), on `portal9/audit-final-1-keeper` from
`3a5500ec`. Commits prefixed `Keeper audit-final (run B18)`, one per item; not pushed. M3 (`V4_RECORDED_TWAP`): a recorder the
keeper feeds, read as a 600 s mean inside a Safe band. M1 (`SAFE_SET_PRICE`): a Safe-set price with an expiry; Portal 7/8
tokens are M1-only. Enabled only after deploy day (after 12.11b). The root `SESSION_LOG.md` is untouched and
`docs/portal9/SESSION_LOG.md` is not recreated; `contracts-portal9/` and `tools/` are untouched; no tag moved or created; no
mainnet broadcast. Node 24.21.0.

| Item | Commit | Change |
|---|---|---|
| 1 (feeding) | `e03e47f8`, follow-up `f65fabbc` | `src/modules/p9/addon.ts`: `AddonDuty` (`:219`), the crank's `p9-addon` loop (1 s; reads nothing while no feed is due, at most 15 s between reads). For each feed, once the head's timestamp reaches the last sample + the recorder's `minSpacing` (read every time, so a Safe `setFeedParams` needs no restart), the tick from the PoolManager's Slot0 at the latest block, then `pokeChecked(asset, tick, maxDevTicks)`. **Never earlier:** a later block's timestamp cannot be smaller, so the send stores. Its own send module `addon`; through the lane, journal, gates, failover and final-gas preflight (`createAddonVerifier`: a `Sampled` log of that asset from the recorder, at the signed gas). **Refused:** `recorder.isKeeper(addon.keeper)` false, read every pass; a closed gate. **A skip:** a refusal before signing (`TickMoved`, `PoolManagerUnlocked`, inside `minSpacing`, named in `lastRefusal`), or an included poke that stored nothing; it retries at the next tick and counts toward `p9:addon-poke-skip-run:<asset>`, not `reverted:` or `silent-noop:` (`recordSkipRun`, the lane's `skipRuns`). The keeper lane is kept from other work while a poke is due. `abi/addon/` vendored from `da459cd1` (`SOURCE.json`); `abi/p9` untouched. |
| 2 (alerts) | `518a0355`, follow-up `f65fabbc` | `src/modules/p9/monitor-addon.ts` `addonPass` (`:93`), one pass per monitor pass, sending or not, before the runner's population check. §6's rows below. `/status` `addon.feeds[]`, `addon.reads[]`. |
| 3 (route monitor) | `c5060bf5` | Reader modes; floors; the guard; below. |
| 4 (validation, examples) | `9253ef40` | `handoff-check` `checkAddon` (`scripts/handoff-check.ts:227`), `AddonConfigError`; the examples; below. |
| 5 (rehearsal) | `256d7883` | `scripts/rehearse-p9.ts --addon` (`runAddonRehearsal` `:625`, `addonBindings` `:580`); proved on a fork, below. `maxDevTicks` default 20, measured. |
| Record | (this record) | §6 rows and recount; `KEEPER_MAX_GAS` row; `config/keeper.env.example` note. |

**New config keys.**

| Where | Key | Default | Rule | Meaning |
|---|---|---|---|---|
| `send.json` | `modules.addon` | absent, so closed | boolean | the feeding duty's switch. Needs `send: true`, KEEPER_SEND=1 and `p9.yaml` CRANK with `send: true`; **`modules.p9` does not apply**, so feeding can run with the cranks off |
| `p9.yaml` `params.addon` | `recorder`, `keeper` | none (the block absent: off) | addresses; `keeper` one of `operations.json` wallets, not a holder or the hub (`handoff-check` refuses both); **a dedicated key is required in production** (role `addon`; `handoff-check` warns on a crank wallet) | the recorder; the one wallet that pokes. **The feeding duty runs on the paid node, not the official host** |
| | `feeds` | none | `all`, or a non-empty list of assets | **The recorder has no list:** `all` reads its `FeedAdded` logs (one address, at most 2,000 blocks a request, 8 windows a tick while behind, once a minute at the head with a 120-block overlap) |
| | `fromBlock` | none | decimal string; required with `all` | the recorder's deployment block |
| | `maxDevTicks` | **20** | 0 to 5,000 | below |
| | `pokeSkipRunAlert` | 10 | 2 to 1,000 | a refused poke retries a second later, so about ten seconds of a moving pool; `crankSkipRunAlert`'s 5 would fire on one busy few seconds |
| `p9MonitorFile` `readers` | `{ "mode": "recorded", "recorder" }`, `{ "mode": "safe", "feed" }` | | an address each; any other key refused | the add-on's two readers |
| `p9MonitorFile` `addon` | `enabled` | true when the block is present | boolean | `false`: validated and unused, and with no `params.addon` no add-on read is spent |
| | `m1Pools` | `{}` | asset → `{ "kind": "v4", "manager", "key" }`; hooks and a native counter allowed | the asset's own pool, for the divergence check |
| | `m1DivergenceWarnBps` | none | 1 to 10,000; required with any pool | M's band; no default, as AF-29. The example's 500 is a placeholder |

**`maxDevTicks` 20, and why.** Too low costs a retry; too high lets a sandwich around the keeper's transaction write a moved
tick. Measured, read-only: PoolManager `Swap` logs of seven real pools, blocks 27,955,031 to 28,385,030 (430,000 blocks, 60.7
hours; `ticks across 2 blocks`, the read-to-inclusion gap). **Only 60.7 hours of the planned week:** the official host's 429s
rose (88 of 498 requests at 1.05 s spacing), so I stopped rather than keep asking, and used what had been answered.

| Pool (D3's table) | Swaps | Moves over 20 ticks in 2 blocks | Over 50 | Share of pokes refused at 20 |
|---|---|---|---|---|
| EURC hookless | 590 | 0 | 0 | 0 |
| cirBTC hookless | 120 | 4 | 1 | about 0.002 % |
| WETH hookless | 187 | 5 | 1 | about 0.002 % |
| ARGUS hookless | 1,667 | 213 | 97 | about 0.1 % |
| ASTOCK hookless | 508 | 337 | 275 | about 0.16 % |
| Portal 8 hook, two pools (no Portal 9 pool exists to measure) | 633, 768 | 55, 581 | 37, 271 | about 0.03 %, 0.27 % |

Share = moves × 2 blocks / 430,000: a poke is refused only if a swap that large lands between its read and its inclusion. At
2,880 pokes a day the worst hookless pool refuses about 4.5 a day, and a refused poke retries a second later, so a run of ten
needs a pool moving past the bound every second for ten seconds. 50 refuses barely less (275 against 337 on the worst pool), so
it buys nothing. **The bound at 20:** about 0.2 %; one sandwiched sample moves a 600 s mean of 20 samples by at most about 0.01 %,
and sandwiching every sample moves it by at most 0.2 %, at a cost each time. Only the band bounds a compromised keeper, which
can pass any value (ADDON_CONTRACTS §3).

**Item 3: what applies to which kind, and why.**

| | M3 (recorded) | M1 (Safe price) |
|---|---|---|
| Floor alerts | Yes: **the lower of the window's harmonic mean and the latest sample**, because `read` refuses when either is under `minLiquidity` (the brief said the harmonic mean; a route floor above the feed's would otherwise miss a drained latest). A `consult` refusal's own figure (`WindowLiquidityBelowFloor`, `LiquidityBelowFloor`); with none (`Stale`, ...), the latest sample | No pool, so none: only expiry |
| Primary rule, `p9:quote-unpriced` | As any pool; the spot context is the live pool's, at 18 decimals on a native counter | Unpriced fires as before and the route check completes clean |
| `p9:deeper-pool`, `-unapproved`, `p9:route-thin` | **Apply.** The recorded pool's dollars are the live pool's in-range notional, the same measure as a v4 candidate. Its own pool is excluded by pool id. A second pool is a real option (the registry cross-checks) | **Do not apply.** A Safe price has no dollars to compare, and adding a pool is moving the quote to another model, the Safe's decision (ADDON_CONTRACTS §5). No candidate is read |
| TWAP guard | **Yes, when a second venue qualifies:** the mean against another market catches a held tick or a price steered inside the band. **With none, no `p9:twap-guard-missing`:** the Safe's band is on chain and a plain TWAP quote has nothing like it, and a launch's own hooked pool is often its only pool, so the warning would stand forever. `/status` `twapGuard[]` `bandBounded: true` says so. | **No second venue.** `p9:addon-m1-divergence` instead: the Safe's price against the asset's own v4 spot, the one market it can be wrong about. Warn only: a thin pool's spot is easily moved, and the Safe's price exists because that pool is not trusted to price |

A mixed route (an M1 pool beside a market pool) applies each column to its own pool. A route of the add-on's kinds whose reader
the file does not bind is a configuration error, as any kind; a host with neither `params.addon` nor a bound reader spends no read.

**Gas and cost: measured on a fork, plain anvil, block 28,876,000, the real WETH/USDC pool `0x0e37…` (`rehearse-p9 --addon`), gasUsed from receipts.**

| A poke | gasUsed | Signed gas limit (estimate × 1.2 margin) | ADDON_CONTRACTS §4 said |
|---|---|---|---|
| While the ring fills (2.1 hours at 30 s) | **95,446** (every one of the 55 reported) | 147,760 | about 92,600 |
| Ring wrapped | **mean 62,065**, min 60,925; one at 78,025 (the first overwrite) | about 95,979 | about 60,000 |

**`KEEPER_MAX_GAS`'s guidance covers it:** the run planned under 3,000,000, and a poke is signed at estimate × margin, never at
the ceiling (a P9 send is). At `KEEPER_MAX_GAS_PRICE_WEI` 125 gwei a poke's balance check is about 0.018 USDC.
**Cost at Arc's price,** read through the pacer at head 29,198,183: base fee 20 gwei, `eth_gasPrice` 20.00115 gwei; 2,880 pokes a day:

| | Gas a day | Cost a day, per asset |
|---|---|---|
| Ring wrapped | 178.7 M | **$3.58** |
| First day (256 filling, then wrapped) | 187.3 M | **$3.75** |

ADDON_CONTRACTS §3 estimated $3.7 and about $5.7 while filling (a rate that lasts 2.1 hours). **Not measured on Arc itself:** the
gas is plain anvil's (`--hardfork prague`) and the price Arc's. A poke that reverts after its simulation is paid (unmeasured; it
needs a swap past the bound inside one block).

**Item 5: the rehearsal.** `node scripts/rehearse-p9.ts --addon RPC ADDON_PREDICTED FEEDS DATABASE OUTPUT POKES [LINE_PREDICTED]`
(`FEEDS`: `all:<recorder's block>` or `asset,asset`. `runAddonRehearsal` also takes the path from `PORTAL9_ADDON_PREDICTED`;
the command line names it). The predicted file is held to the line's rules (the chain, the actors, every address
and runtime hash; with the line's file, the same Safe and Portal), and each contract's code on the fork must hash to its
prediction. **Proved:** plain anvil 1.7.1 through one `rpc_pacer.py` (ARC_RPC_URL in its environment only; anvil's argv loopback),
fork block 28,876,000; 498 host requests, smallest gap 1.05 s, `eth_getLogs` at most 2,000 blocks with one address; 88 answered
429, each waited out. The four contracts by their CREATE2 salts and constructor args from `addon-predicted-addresses.anvil.json`
through `0x4e59…`, **all four runtime hashes MATCH**; by impersonating the Safe: `setKeeper`, `addFeed(WETH, 30, 150, 10, floor)`
(D3's floor), `setBand` (D3's). Then the duty: three runs (30 pokes; about 200 in a run stopped by my own 5 s receipt wait, which had no report, so its gas is not in the table; 40), 273 samples on the feed in all, the ring wrapped:

| Check | Result |
|---|---|
| Every poke | `proved` in the journal, `Sampled` from the recorder |
| A tick straight after each poke | **sent nothing, 70 of 70** in the two reported runs |
| `feeds: all:<block>` | found WETH from the recorder's real `FeedAdded` log |
| A stale tick through the real lane | **refused before signing, no nonce spent;** named `TickMoved(-199106,-198086,20)` from the contract's real revert |
| `consult(WETH, 600)` | mean tick -199,106; harmonic and latest 1,062,904,047,299,574; the band; D3's figures |
| `reader.read` (a direct call: no registry on this fork) | **$2,256.15**, D3's price; with no poke past `maxAge`, the custom error `0x2147b2c0`, `Stale` |
| Past `maxAge` with no poke | `consult` refuses `Stale(153,150)`; **`p9:addon-feed-stale` critical on the real answers;** the next poke resolves it |

**What remains for A23 (not shown here).** The line is not deployed on this fork, so the registry never routes a price: `prices`,
`twapGuard`, `p9:addon-unreadable`, the band edge and M1's alerts ran on fakes, with `reader.read` and the error decoding shown
once by hand above. A23 should, after 12.11b, with `REHEARSAL_ADDON` routes in place, pass `LINE_PREDICTED`, run the P9 monitor
over the real routes (M3 and M1), and run a hooked pool. No swap ran during the fork, so a tick that moves between read and inclusion
(a paid revert) was forced only through the stale-tick case. One feed only, one lane. **It takes a while through the pacer:** a poke
on the fork waits on host reads, 429s included (about a minute a poke at worst here): `--addon` has 10-minute timeouts for that.

**Alerts (§6).** New: `p9:addon-feed-stale:<asset>`, `p9:addon-unreadable:<asset>:<reason>`, `p9:addon-band-edge:<asset>`,
`p9:addon-m1-expiring:<asset>`, `p9:addon-keeper-mismatch`, `p9:addon-poke-skip-run:<asset>`, as the brief; **two more:**
`p9:addon-m1-divergence:<asset>` (item 3) and `p9:addon-unknown-feed:<asset>` (a named asset with no feed would go unfed silently);
`p9:monitor-error:addon` (warn, the pass's RPC failure, by the runner's pattern, not a new row). Recount: 92 rows, 104 key patterns.
**No migration; no new environment variable** beside `PORTAL9_ADDON_PREDICTED` (the rehearsal's).

**Runtime and status surface.** `keeper_runtime`: `p9:addon:<asset>` (the duty), `p9:addon-read:<asset>` (the monitor),
`p9:addon-feeds` (`feeds: all`'s assets and cursor), `p9:addon-poke-skip-run:<asset>`. `p9_monitor_state`: `addon:keys`.
`/status` `addon`; `twapGuard[]` `bandBounded`. A new crank loop, `p9-addon`. `/healthz` unchanged. The journal gains module `addon`.

**Tests.** `test/audit-final-b18.test.ts` (item 1 eleven, item 2 six, item 3 eight, item 4 one, the review's one),
`test/rehearse-p9.test.ts` (item 5 two), `test/examples.test.ts` (the examples, the commented block through the real parser).
Against the source before each item: items 1 to 3 and 5 fail at the import of the new module or export, item 4 on its assertion
(checked for items 1 to 4 by archiving each commit with the final test file). `test/handoff-check.test.ts` and `test/audit-final-b15.test.ts`
each changed one line with item 1 and item 4: the switch list's text and the example's count of pool readers.

**Checks.** At `256d7883` plus this record: `npm run typecheck` clean; `npm test > /tmp/b18-test.log 2>&1` exit 0: **877 tests, 876 pass, 0 fail, 1 skipped** (the real-snapshot import, as before), 91.8 s (B17: 848 / 847 / 0 / 1; +29: 27 in `test/audit-final-b18.test.ts`, 2 in `test/rehearse-p9.test.ts`). `handoff-check` through `checkHandoff` in full and `--post-deploy` on an example-built
host (tests); not re-run: its command line on the CI fixture, `npm run test:a6` (the sender changed only in `#skipRun`'s key and threshold, covered by
`test/journal`, `test/audit-final-b13`), Docker.

**Found, not fixed / for M.**
1. **`p9:addon-feed-stale` is critical at `maxAge` on a feed no quote prices from** (the 7 days of history, §5), as the brief says. It pages for a gap that stops nothing, though DR-C-110 reads the gap later (`routed: false` in the payload). M's call whether that stays critical before a route exists.
2. **Two criticals for one cause on a Stale M3 quote:** `p9:addon-feed-stale` and `p9:addon-unreadable:<asset>:Stale`, plus `p9:quote-unpriced` when alone. As the brief. For M1 I folded `Expired` and `NoPrice` into `p9:addon-m1-expiring` (the brief's "cleared or expired" is that alert).
3. **Critical at `age >= maxAge`, a second before the contract refuses** (`age > maxAge`): "critical at maxAge" as written.
4. **`p9:addon-band-edge` sees only a routed feed:** an unrouted feed has no route to build a price with, and the Safe sets its first band from a measurement anyway.
5. **The brief's "all feeds the recorder lists" has no contract getter**: `all` reads `FeedAdded` logs from `fromBlock`. A removed feed is dropped at its `feed()` read. For the next contract run: an `assets()` view would remove this (not asked; the add-on is unaudited, so it is still cheap).
6. **A poke is sent from one wallet, one nonce at a time.** Round trips of 1 to 2 s against a 30 s slot give about 15 to 30 feeds on one key; more would need a list of keepers (the recorder allows it, this block names one). Not measured. If `addon.keeper` is a working crank wallet, its lane is held for a due poke, which delays cranks by about a second per poke; a dedicated wallet avoids that. M's call; both work.
7. **"Retry next block" is the next loop tick:** 1 s, about two Arc blocks.
8. **The official host's 1 s spacing is not enforced on this duty in production.** Like the keeper's other loops (B16 found #5), it relies on the pool's 429 handling, and only `factoryScanPacing` paces. With the official host as an endpoint, one feed costs a few reads every 15 s and a few a slot. The 429 rate above (18 % at 1.05 s) says a paid node should carry it.
9. **The first-sample gas is D2b's estimate + 3 %** (95,446 against about 92,600), the wrapped 62,065 against about 60,000. Not a discrepancy in the contract; the estimate was scaled from forge's call gas.
10. **`handoff-check` cannot see the Safe's `setKeeper`,** being offline: `p9:addon-keeper-mismatch` does, at the first pass. Likewise a keystore for `addon.keeper`: `keyOnThisHost` in the same alert.
11. **M1's `m1Pools` are per asset by hand:** the monitor cannot find a Portal 7/8 token's hooked pool by itself (the `v4-pools` stream records hookless pools only). An M1 asset with no entry has no divergence check, and `/status` shows `divergence: null`.
12. For the runbook's §6.8 (contracts): after `setKeeper`, `params.addon` and `modules.addon: true` go in before the `addFeed` batch, or the first sample ages; the duty polls, so no restart is needed for `addFeed` itself, but editing `p9.yaml` needs one.

**Follow-up (M's answers, 2026-11-02; commit `0d3bfc4a`).** Found items 1, 5 and 6 are decided. (1) `p9:addon-feed-stale` with no admitted quote on the feed (`routed` false) is a warning at both `maxAge / 2` and `maxAge`; with a route it stays warn, then critical at `maxAge`, and a stale feed goes critical at the first pass after a route appears. (5) No `assets()` view: `feeds: all` stays on the `FeedAdded` logs. (6) **`addon.keeper` must be a dedicated key in production, and the feeding duty runs on the paid node, not the official host.** Every valid keeper used to be a crank wallet, so `operations.json` gains the role `addon`: that lane sends only the pokes, takes no crank work and is topped up like a crank wallet. `handoff-check` (full, `--post-deploy`) warns on stderr, without refusing, when the keeper is a crank wallet. It refuses (`AddonConfigError`, every mode) a holder keeper, which can never feed because the crank opens no lane for it (M, follow-up 2, restoring B18's refusal), and a hub keeper; an `addon` keeper passes. The rehearsal now expects the warning past `maxAge` (no route on the fork), and that one-line assertion was **not re-run on the fork**; the table above is the original run. H2's key count now includes this wallet.

## Round 8 fixes (2026-11-06)

The keeper's items of the Portal 9 round 8 review (hand-off pack of 2026-11-04, `docs/portal9/audit/round8/`), on
`fix/r8-keeper` from `arc-chain` `e4a57239`. Commits prefixed `Keeper round 8`, one per item; the record of each item,
its tests and what is left open is `docs/portal9/audit/round8/FIXES_KEEPER.md`. `contracts-portal9/` and the add-on
contracts are untouched (T6 is keeper-side only); no transaction, no RPC.

| Item | Change |
|---|---|
| T4 | **Cutover with Portal 9 live.** Acceptance C.4 (`alerts-quiet`) leaves Portal 9's alerts out and lists them under `portal9` (`PORTAL9_ALERTS`, `src/core/cutover/store.ts`: `p9:*`, `p9-*`, `c9:*`, the P9 planner's `reverted:<token>:<group>`, `silent-noop:p9-fallback:*`, the sender's `reverted:`/`silent-noop:` of `p9` and `addon`, `holders:*:p9*`, `holder-p9-gate-off`). Rollback step 1 is now `modules.p6p7: false` and `modules.p8: false` **with `send` left `true`** (`send: false` also stops the Portal 9 cranks, the Portal 9 dividend pushes and the add-on's feed); step 2 is `cutover-compare.ts inflight --modules p6p7,p8`. `docs/CUTOVER_RUNBOOK.md` §B step 4, §C, §D, §E. |
| T5 | **A Portal 8 plan error is a stall.** `p8SendStall(..., planErrors)` returns `plan-error` when the plan recorded errors (a due duty whose simulation or read failed), and the crank passes `plan.errors.length` and keeps the first five on the record (`planErrors`); the preflight's reason names the first. Before, a tick whose every due duty failed simulation counted as "nothing to send", a planned launch. |
| T6 | **The add-on poke vouches for a median.** `params.addon.refBlocks` (new, default **9**, odd, 1 to 63): the reference is the median of the pool's tick over the last `refBlocks` blocks, head included (`AddonDuty.reference`); the poke passes it as `tickReadOffChain`, so the contract's own `maxDevTicks` check runs against it at inclusion; while the head's tick is more than `maxDevTicks` from it the poke is **deferred** (nothing signed, retried next tick, counted toward `p9:addon-poke-skip-run`, `lastRefusal` "deferred: ..."). `refBlocks: 1` is the old behaviour. No contract change. |
| T7 | **The holder rescan on a live chain.** Each launch's walk is bounded by the cursor seen when it began (`bound` in `holders:rescan:<module>`), not the live cursor, so it ends and moves on. The crank runs the Portal 9 rescan (loop `p9-holder-rescan`, 1 s, one `eth_getLogs` of one launch a tick, windows of `max(1000, logsRangeMax)` blocks) when it owns Portal 9 dividends (no `holderFile`, or `p9: false`); the holder process runs it when it owns them, as before. |
| T8 | (a) `p9:unmarkable-pool` resolves once the holder is excluded (marked by anyone) or its pending is under the floor, in the crank's planner and the holder service; and `factory()` alone no longer makes a pool: a holder is unmarkable only if `token0()`/`token1()` or `coins(0)`/`coins(1)` also names the launch token (a smart wallet that answers `factory()` is paid). (b) AR-5 sees Arc USDC's `Error("Blocked address")` inside v4's `WrappedError` (`0x90bfb865`, nested up to 4 levels); `revertText` keeps the inner revert as `inner` and stays valid JSON when it cuts long data. (c) The monitor simulates `refreshBondPrice(quote)` read-only for each non-USD launch quote with an unbonded launch, at most every 100 blocks, with the duty on or off: not proved raises `p9:bond-refresh-failed:<quote>` (`source: monitor`), proved resolves it. (d) A revoked admitted quote's route alerts (`p9:quote-unpriced` and the other route families, with their `condition:` timers) are resolved when the monitor finds it revoked. (e) A skip run also ends without a proved send: a P9 run when a completed plan of its launch no longer has the target (not planned, refused or held, nothing in flight, and for a crank its group due); an add-on run when the feed is sampled inside its spacing by anyone. (f) The three startup refusals below. |

**Startup refusals of the environment (round 8 T8; `loadConfig`, `src/core/config/index.ts`).** The keeper refuses to start,
naming the variable, when: `KEEPER_RPC_DEADLINE_MS` is not at least `KEEPER_RPC_TIMEOUT_MS` (`:431`; defaults 30,000 and
15,000); with keystores, `KEEPER_LEASE_TTL_MS` is not at least 2 × `KEEPER_RPC_DEADLINE_MS` (`:484-485`; default 60,000, so
raising the deadline above 30 s needs a longer lease); and `KEEPER_KEYSTORES` needs `KEEPER_RPC_SEND_URLS`: keystores with an
empty send list are refused, nothing could broadcast (`:482`). Each send URL must also be one of `KEEPER_RPC_URLS` (`:446`).

**New config keys.** `p9.yaml` `params.addon.refBlocks` (default 9; odd, 1 to 63). `cutover-compare.ts inflight --modules`
(a flag, not config). No new environment variable, no migration, no new alert key; new `keeper_runtime` keys `p9:bond-probe:<quote>`
and the field `bound` in `holders:rescan:<module>`; a new crank loop `p9-holder-rescan`; `/status` unchanged.

**Found, not fixed / for M.**
1. T6: a trend faster than about `maxDevTicks` / (`refBlocks` / 2) ticks a block (20 / 4.5, about 4 to 5 ticks a block) keeps
   the poke deferred until it eases, and a pusher who moves the head every block can keep a feed deferred until it goes `Stale`
   (that fails closed: the quote stops pricing; `p9:addon-poke-skip-run` and then `p9:addon-feed-stale` page). The pairing 9 / 20
   was not measured against B18's swap data. The reference reads pool state at the head minus 8 blocks (any node keeps that).
2. T7: the crank's rescan is one `eth_getLogs` a second for as long as it runs (it was the holder's on hosts where the holder owns
   Portal 9 dividends). On the paid node that is small; on the official host it competes with its 1 s spacing like the other loops.
3. T5: one launch whose due duty keeps failing simulation keeps the preflight from ever saying stoppable. That is the intent (the
   new keeper is not doing that duty); the round 8 run on real Portal 8 state before the cutover is still to do.
4. T8 (d) covers the admitted-quote loop (a quote with no launch). A revoked quote that still has launches is still checked through
   the launch loop, so its alerts keep their meaning there.
5. The two `handoff-check` tests that fail on Node 24.14 (SQLite's ExperimentalWarning in the child's stderr) fail the same at
   `e4a57239`; the image runs Node 24.21.

## Potato checklist (2026-10-06h)

> **Cutover from the old keeper: [`docs/CUTOVER_RUNBOOK.md`](docs/CUTOVER_RUNBOOK.md)** (2026-10-07). It starts
> where this checklist leaves the GK running at `KEEPER_SEND=0`: a shadow phase compared on chain with the old
> Railway keeper (Portals 6/7/8), the cutover sequence (stop the old keeper, confirm nothing in flight, then switch
> sending on), a 24–72 h acceptance window with measurable criteria, rollback, and Portal 9. Both checks are one
> read-only command, `node /app/scripts/cutover-compare.ts shadow|acceptance`. Its inputs are §D rows C1–C3.

Do these in order. Each step names the exact file, variable or command, and every command below exists on this branch
and was run offline here (outputs: §C). Railway itself was not exercised: **no Railway deployment has been made**, and
the image has never been built (the Mac's Docker engine answers HTTP 500; CI job `image` has never started, see 1.6).

**Decided 2026-10-06 (Potato, recorded by M):** the production RPC is **QuickNode (Enterprise plan)**, and the host is
**Railway with ample memory (24 GB)**. The QuickNode endpoint is still unmeasured: step 2 is the first measurement.

**Every operator script below answers `--help`** (usage, environment, examples, exit codes; exit 0, writes nothing),
added 2026-10-07: `node /app/scripts/<name>.ts --help`.

### 0. Volume bootstrap: get config, secrets and keystores onto `/state` before the first real start (2026-10-07)

A fresh volume is empty, and the normal start exits at once without `operations.json`, so the restart loop leaves no
shell. **Bootstrap mode** is the designed path (it replaces the unverified `sleep infinity` workaround of 2026-10-06h):

1. Create the service and volume as in step 1, and set **`KEEPER_BOOTSTRAP=1`** plus the step-1.4 variables you
   already know (`KEEPER_DB_PATH`, `KEEPER_CHAIN_ID`, `KEEPER_OPERATIONS_FILE`, `KEEPER_MODULES_DIR`, `PORT`,
   `KEEPER_RPC_URLS`, `KEEPER_SEND=0`; the keystore path variables too if the keystores are placed now). Deploy.
2. The service stays up **with nothing running**: no crank, API, holder or ledger child, no store opened, no RPC call,
   nothing signed, `KEEPER_SEND` forced to `0` (a `KEEPER_SEND=1` is ignored and says so). Every keeper process
   refuses to start while `KEEPER_BOOTSTRAP` is present (`loadConfig`), so nothing can sign in this mode even by
   accident. It logs one `keeper bootstrap mode` line with these steps, then `bootstrap: still missing` with a list of
   `{item, path, state, note}` (`state`: `unset`, `missing`, `unreadable`, `not-a-file`, `not-a-directory`,
   `invalid`), re-checked every 60 s and logged again only when something changes. The checks run **as UID 1000, after
   the drop**, so `unreadable` is exactly what the keeper would hit (this is the ownership check `handoff-check` cannot
   make). Keystores, password files and the API token are only `stat`ed and access-checked, **never opened or read**;
   the log carries paths and states only, never file content and never an RPC URL (only the endpoint count). The
   webhook file is validated as the crank would (H-1) and `operations.json`, `send.json` and the module directory are
   parsed.
3. Open a shell in the service (`railway ssh`, or the dashboard; not exercised here) and place the files of 1.3.
   **Pipe secrets in on stdin, never as variables or command arguments** (they would land in the environment or shell
   history). Paste-and-end-with-Ctrl-D, for example:
   ```sh
   mkdir -p /state/config/modules /state/secrets /state/keys
   cat > /state/secrets/keystore-password     # paste, Enter, Ctrl-D
   cat > /state/keys/crank01                  # paste the keystore JSON, Enter, Ctrl-D
   cat > /state/secrets/webhook.json          # {"kind":"telegram","url":"…/sendMessage","chatId":"-100…"}
   chown -R 1000:1000 /state/config /state/secrets /state/keys
   chmod 0400 /state/secrets/* /state/keys/*
   ```
   The keystore password and keystore JSON pass only through the SSH session and the file; none is a variable.
4. Watch the log until `bootstrap: every configured file is in place; run handoff-check, then delete KEEPER_BOOTSTRAP`.
   Then `node /app/scripts/handoff-check.ts --pre-deploy` in the same shell (it ignores `KEEPER_BOOTSTRAP`; step 3.2).
5. **Delete the `KEEPER_BOOTSTRAP` variable** and redeploy with `KEEPER_SEND=0` (step 3). Also **remove
   `KEEPER_KEYSTORES` and every signer variable** (1.4) if you set them for the bootstrap check: the SEND=0 run needs
   them unset, and with `KEEPER_KEYSTORES` set the crank requires the password file, both ceilings and
   `KEEPER_RPC_SEND_URLS`, or it restarts in a loop. Only an **absent** variable
   leaves bootstrap: `KEEPER_BOOTSTRAP=0`, `false` or empty all stay in it, so a half-edited variable can never start
   the keeper by accident.

Bootstrap is also the **maintenance mode**: set the variable again to stop everything while keeping a shell, e.g. for a
restore (step 5, backup and restore). Not exercised on Railway (no deployment exists); verified locally by
`test/handoff-fixes.test.ts` and, once CI runs, inside the image by the `image` job.

### 1. Railway service from `deploy/Dockerfile.railway`

**1.1 Service.** Root directory `/keeper`, config path `/keeper/railway.toml` (builder `DOCKERFILE`, `dockerfilePath =
"deploy/Dockerfile.railway"`, start command `node src/processes/service.ts`, restart policy `ALWAYS`). Exactly one
replica in one region, overlapping deployments off (Railway setting names in this section are from `docs/RAILWAY.md`
and Railway's documentation; none was exercised here). Do not set a platform health-check path: `/healthz` needs the bearer
token (step 4 covers liveness). One service runs crank + API (+ holder when `holderFile` is set, + ledger when
`ledgerFile` is set) as child processes; do not split them into separate Railway services (one SQLite store, R-SND-1).
Memory: the soak's keeper process group peaked at 379 MiB (`AUDIT_STEP2_2026-10-06.md` §9); 24 GB is ample, so host sizing is closed.

**1.2 Volume.** One persistent volume mounted at **`/state`**. The store is `/state/keeper.sqlite` (plus `-wal`, `-shm`);
`service.ts` refuses any other `KEEPER_DB_PATH`. The image starts as root, chowns only `/state` and those three files to
UID/GID 1000, then drops to 1000 before reading config. A fresh volume has nothing to back up; for a later upgrade with a
migration, back up first: `node /app/scripts/store-backup.ts` (F-5, step 5 "Backup and restore").

**1.3 Files.** The keeper reads every secret from a **file**, never from a variable or argv. The service has one volume,
so config and secrets go under `/state` (suggested layout below; any paths work if the variables point at them). Every
file must be readable by **UID 1000**: root-owned mode-0600 files fail. `chown -R 1000:1000 /state/config /state/secrets
/state/keys` and `chmod 0400` the secrets and keystores. On Railway the file mode is the expected protection: a read-only
secret mount (R-SEC-2) is not available on the one shared volume (unverified on Railway).

| File (suggested path) | Content | Read by |
|---|---|---|
| `/state/config/operations.json` | `{"apiTokenFile":"/state/secrets/api-token","port":8787,"wallets":[],"webhookFile":"/state/secrets/webhook.json","sendControlFile":"/state/config/send.json"}`. Optional fields: `p9MonitorFile` (required once `p9.yaml` is not `OFF`), `holderFile`, `ledgerFile`, `hubTopups` `{"enabled":bool,"reserveWei":"…"}`, `rpc` `{"paidNodeHosts":["<the paid node's host>"]}` (AF-26b: host only, no scheme, port, path or key; absent or `[]` means none, so only `rpc.mainnet.arc.io` may appear in `KEEPER_RPC_URLS`; AF-114 retired `rpc.drpc.mainnet.arc.io`). Unknown fields are refused. `wallets[]` entries are `{"address":"0x…","role":"crank"\|"holder"\|"hub","gasFloorWei":"…"}`; at most one hub. | `KEEPER_OPERATIONS_FILE` |
| `/state/config/send.json` | `{"send":false,"modules":{"p6p7":false,"p8":false,"p9":false,"ops":false,"holders":false}}`, as `deploy/send.json.example` (allowed module keys: `p6p7`, `p8`, `p9`, `ops`, `holders`; list all five: a missing key is not a switch-off, it keeps that module closed and is named in its `module-gated` reason). **Read on every signature**: setting `"send": false` stops all signing without a restart; malformed or missing also stops it. | `sendControlFile` |
| `/state/config/modules/<module>.yaml` | `mode: CRANK\|MONITOR\|OFF`, `send: true\|false`, `params: {…}`, modules `legacy`, `p6p7`, `p8`, `p9`, `v3`. First run: `p6p7.yaml` = `mode: MONITOR`, `send: false`, `params: {}` (p6p7 refuses any params); `p9` absent or `mode: OFF` until P9-H1. | `KEEPER_MODULES_DIR` |
| `/state/secrets/api-token` | ≥ 24 characters (the CI job uses 32 random bytes as hex) | `apiTokenFile` |
| `/state/secrets/webhook.json` | `{"kind":"telegram","url":"https://api.telegram.org/bot<BOT_TOKEN>/sendMessage","chatId":"<CHAT_ID>"}`. The keeper POSTs `{chat_id, text}` to `url` as given, so `url` is the full `sendMessage` URL. **Checked at startup and by `handoff-check` (H-1, fixed 2026-10-07):** `url` https with path `/bot<token>/sendMessage`, host exactly `api.telegram.org` (Discord: exactly `discord.com`), default port; a look-alike host is refused (AF-115, R3); `chatId` required, a non-zero integer (string or number; groups and channels are negative, e.g. `-1001234567890`) or `@channelname`; no other field. Discord: `{"kind":"discord","url":"https://discord.com/api/webhooks/<ID>/<TOKEN>"}`, no `chatId`. A refusal says which field and never prints the URL. Still send the 1.5 test message: validation proves the shape, not that the bot is in the chat. | `webhookFile` |
| `/state/secrets/keystore-password` | the crank keystores' password; one trailing newline is stripped | `KEEPER_PASSWORD_FILE` |
| `/state/keys/crank01` … | Foundry keystores, created on Potato's side (H2) | `KEEPER_KEYSTORES` |
| `/state/secrets/holder-keystore-password`, `/state/keys/holder01` … | holder lane keystores, disjoint paths and addresses | `KEEPER_HOLDER_PASSWORD_FILE`, `KEEPER_HOLDER_KEYSTORES` |

**How the files reach the volume: step 0 (bootstrap mode, 2026-10-07).** The 2026-10-06h `sleep infinity` workaround
is withdrawn: `railway.toml` keeps its start command, and no image or config edit is needed.

**1.4 Variables** (exact names; an unknown `KEEPER_*` variable, any variable whose whole value is 64 hex characters with or
without `0x` (`0X` too; after removing a trailing `# comment` and one pair of surrounding quotes, as an env file can leave
them), and any variable whose name contains, in any case, `private_key`, `privatekey` or `private-key`, `privkey`,
`signer_key`, `signerkey` or `signer-key` (not `signer_keystore`), `deployer_pk`, `deployerpk` or `deployer-pk`,
`recovery_phrase`, `recoveryphrase` or `recovery-phrase`, `mnemonic`, `seed_phrase`, `seedphrase` or `seed-phrase`, or
whose whole name is `ARK_KEEPER_KEY` or `FEE_DURABLE_KEY` (or their hyphenated forms; `src/core/signer/env.ts`
`RAW_KEY_NAME`) is a startup error of the crank (and holder, ledger) child; this applies to Railway-injected variables
too, and whether any of them is 64 hex was not checked. The service and API stay up, the crank child exits and is
restarted in a loop (`keeper child crank: closed (1); restarting` in the logs), `/healthz` turns 503 and the external
monitor pages; no keeper alert is sent, because only the crank delivers them):

| Variable | Value | When |
|---|---|---|
| `KEEPER_DB_PATH` | `/state/keeper.sqlite` (the image's default; any other value is refused) | always |
| `KEEPER_CHAIN_ID` | `5042` | always |
| `KEEPER_OPERATIONS_FILE` | `/state/config/operations.json` | always |
| `KEEPER_MODULES_DIR` | `/state/config/modules` | always |
| `PORT` | exactly the operations `port` (e.g. `8787`); a mismatch fails startup. Point Railway's public networking at this port (per `docs/RAILWAY.md`; unverified on Railway). | always |
| `KEEPER_RPC_URLS` | **QuickNode URL first**, then at least one independent endpoint, comma-separated, `https` only. Holds the QuickNode token in its path: keep it in a secret variable (Railway's sealed variables; unverified). Logs show `https://host/…` only. | always |
| `KEEPER_SEND` | `0` | `1` only at the end of step 3 |
| `KEEPER_BOOTSTRAP` | `1` while placing files (step 0); **delete it** to start the keeper. Present with any value, nothing runs. | step 0 and maintenance only |
| `KEEPER_RPC_SEND_URLS` | QuickNode plus one independent endpoint, each also in `KEEPER_RPC_URLS` (H5) | required with `KEEPER_KEYSTORES` |
| `KEEPER_KEYSTORES` | `/state/keys/crank01,…` (comma or newline separated). Each keystore must be listed in `wallets[]` as `crank` or `hub`. | for sending; leave unset for the SEND=0 run |
| `KEEPER_PASSWORD_FILE` | `/state/secrets/keystore-password` | with `KEEPER_KEYSTORES` |
| `KEEPER_MAX_GAS` | P9 sends are signed at exactly this gas (O-15, decided: §A). The example is `3000000`. Run B18: the add-on's `pokeChecked` is not: it is signed at estimate × margin, far below this (measured in "Run B18"), and only a poke above this would be refused. | with `KEEPER_KEYSTORES` |
| `KEEPER_MAX_GAS_PRICE_WEI` | 3–5× the measured market price (K-1): Arc measured 25 gwei, so `75000000000`–`125000000000`. The example uses 125 gwei (5×; it was 200 gwei, 8×, until run B8). | with `KEEPER_KEYSTORES` |
| `KEEPER_HOLDER_KEYSTORES`, `KEEPER_HOLDER_PASSWORD_FILE` | holder lane paths, disjoint from the crank's | when `holderFile` is set and sending |
| Optional, with defaults | `KEEPER_LOG_LEVEL` (`info`), `KEEPER_RPC_CAPS` (lower-only, `host=logs:N/batch:N/topics:N/addresses:N`), `KEEPER_RPC_TIMEOUT_MS` (15000), `KEEPER_RPC_DEADLINE_MS` (30000), `KEEPER_MULTICALL3` (canonical address; `off`), `KEEPER_RETENTION_DAYS` (14, min 7), `KEEPER_ARCHIVE_DIR` (unset); with keystores only: `KEEPER_GAS_MARGIN_PCT` (120), `KEEPER_GAS_PRICE_HEADROOM_PCT` (110), `KEEPER_GAS_FLOOR_WEI` (0), `KEEPER_TX_DROP_MS` (30000), `KEEPER_LEASE_TTL_MS` (60000, ≥ 2 × deadline; refused at startup otherwise, round 8), `KEEPER_CONFIRM_DEPTH` (1) | — |
| **Never set** | `KEEPER_LEASE_GENERATION`, `KEEPER_LEASE_DEAD_GENERATIONS` (the service wrapper sets them for its own children) | — |

The signer variables (`KEEPER_PASSWORD_FILE`, the two ceilings, margins, drop, lease TTL, floor, confirm depth) are
refused while `KEEPER_KEYSTORES` is unset, so leave them all unset for the SEND=0 run.

**1.5 Webhook test (Telegram).** The file's shape is now checked at startup (H-1), but only a real message proves the
bot can post to that chat. Run once in the service shell; it posts one test message using the file, so the bot
token never appears in a command line:

```sh
node -e 'const h=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));if(h.kind!=="telegram"||!h.chatId)throw Error("webhook file: kind telegram and chatId required");fetch(h.url,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({chat_id:h.chatId,text:"Argus keeper: webhook test"})}).then(r=>r.json()).then(j=>console.log(j.ok===true?"telegram ok":"telegram refused: "+j.description))' /state/secrets/webhook.json
```

Expect `telegram ok` and the message in the chat. Verified offline against a local fake Telegram (§C).

**1.6 Required checks.** `.github/workflows/keeper.yml` has two jobs, **`test`** and **`image`** (workflow `keeper`, every
PR into `arc-chain` or a `portal9/**` branch (the latter since run B8, `33054a3e`), no paths filter, so they are safe
to require). Make both required status checks on `arc-chain`
branch protection, and enable Railway's "wait for CI" option on the service if Potato deploys from GitHub (Railway
setting, unverified here). **Neither job has ever run:** on PR #142 head `c5adaba8` every check failed in 2–4 s with
"The job was not started because recent account payments have failed or your spending limit needs to be increased"
(read 2026-10-06 with `gh run view 37569509787 --repo iRedFox/ArgusPad`). The repository owner's GitHub billing has to
be fixed before any required check can pass.

### 2. QuickNode endpoint check (`scripts/probe.ts`, read-only)

In the service shell, where `KEEPER_RPC_URLS` already holds the QuickNode URL first (so `probes[0]` is QuickNode and
no token is typed):

```sh
node /app/scripts/probe.ts --blocks 100 > /state/probe-quicknode.json
```

From a checkout instead (Node 24, `cd keeper && npm ci`), set `KEEPER_RPC_URLS` the same way, not on the command line
(it would land in shell history).

It sends only read methods (the pool refuses anything else), runs the keeper's startup probe logic (with a 20 s timeout
and no `KEEPER_RPC_CAPS`, against the keeper's 15 s; a timeout on a size rung counts as "too big", so a slow endpoint
can measure a little larger here than in the keeper), then one
windowed `eth_getLogs` over native USDC `Transfer`. Endpoint names are printed as `https://host/…`, so the JSON can be
shared; the URL with its token is never printed. Since AF-26c (2026-10-17) a bare official endpoint is printed as
itself (`https://rpc.mainnet.arc.io`, not `[redacted]`), and `probe.ts`, `finality-probe.ts` and `cutover-compare.ts
shadow` refuse, before any request, a `KEEPER_RPC_URLS` host that is not official, in `rpc.paidNodeHosts` (read from
`KEEPER_OPERATIONS_FILE`, set on Railway) or a loopback IP literal. Exit 1 with `error.name: "AllEndpointsFailed"` and
`no endpoint is active on chain 5042` means the URL did not answer or is not Arc mainnet. Read `probes[0]`:

| Field | Good | What else means |
|---|---|---|
| `outcome`, `chainId` | `active`, `5042` | `disabled`: wrong chain (the keeper never uses it). `benched`: unreachable. |
| `caps.simulate` | `"supported"` | **`"unsupported"`**: the endpoint answered -32601; P9 cannot plan or send through it (below). `"unknown"` with `"simulate"` in `incomplete`: rate-limited during the probe, re-run it. `"unknown"` without it in `incomplete`: it answered with an error other than -32601. The keeper then treats it as serving the method, every P9 simulation fails per launch (`p9:plan-error:*`, refused sends); the top-level signal is the warn `rpc:simulate-error` (D1). Treat it as unsupported. |
| `caps.batchMax` | any | JSON-RPC batch size (ladder 50/10/3/1; 0 = none). **Measured and shown only: no keeper work is sent as a JSON-RPC batch** (per-pass reads are aggregated through Multicall3 `eth_call`); only the probe's own batch-size ladder sends batches. 0 costs nothing. |
| `caps.logsMaxRange` | ≥ 1,000 | Largest `eth_getLogs` block span (ladder 10,000…1). 0: this endpoint serves no `eth_getLogs`; if every endpoint is 0, discovery, census, follower and monitors stop. Smaller only means more calls (the window halves on any range error and is remembered). |
| `caps.logsMaxTopics`, `caps.logsMaxAddresses` | any ≥ 1 | Topic0 OR-list size (ladder 32/16/10/4/1) and address-list size (100/32/10/1). Oversized filters are split, so a small cap costs calls, not correctness. |
| `caps.historyDepth` | `"full"` | Blocks back `eth_getLogs` reaches. Historical scans (census, holder rebuilds from the deployment block) prefer the deepest endpoint. This is where H18 (full P7 census) is decided. An inconclusive deep probe also reports `"full"` but lists `historyDepth` in `incomplete`: then it is not evidence. |
| `caps.finalized` | `true` | Serves the `finalized` tag. Informational: the finalized pin is not built; M's ruling builds it only after this measurement. |
| `incomplete` | `[]` | Caps a transient error (429, timeout) left unmeasured. The running keeper re-probes them every minute; re-run the script to measure them now. |

**If `simulate` is not `"supported"`** the fix is one of:
1. **QuickNode:** enable `eth_simulateV1` for the Arc endpoint on the Enterprise plan (whether it is a plan feature or an
   add-on is QuickNode's to answer; not verified here), then re-run the probe. No keeper setting changes.
2. **A second endpoint for simulation:** append an endpoint that serves `eth_simulateV1` to **`KEEPER_RPC_URLS`**
   (last, so QuickNode stays preferred). There is **no per-method routing key**: the pool skips an endpoint that answered
   -32601 for a method and sends that method to one that serves it, at startup and on every call. It does not need to be
   in `KEEPER_RPC_SEND_URLS`. Its other caps can only be lowered (`KEEPER_RPC_CAPS=<host>=logs:N/…`), and it will also
   serve ordinary reads when it is the healthiest. Probe it the same way first; which public Arc endpoints serve the
   method was not measured here.

With neither, P9 runs in **degraded mode** on the `eth_call` fallback (D1 item 6; DR-K-13, M 2026-10-12: allowed ONLY
as a degraded mode with a critical alert, never normal operation): the critical `rpc:simulate-fallback` is raised at
the first fallback use, before the call, by whichever process uses it, and paged then; every later use refreshes it, and
it is paged again hourly while uses continue (M, 2026-10-13, decision 2), not while nothing uses it.
Sends are then gated on a non-reverting `eth_call`, not on proven logs. It resolves by itself once an endpoint serves
the method and no process has used the fallback for 5 min, and `rpc:simulate-restored` (info) announces the return.
(Before D1, P9 stopped here with `rpc:simulate-unsupported`; that alert no longer exists.)

Also run `node /app/scripts/finality-probe.ts /state/finality-quicknode.json --first` once (the first endpoint in
`KEEPER_RPC_URLS`; 12 rounds, 5 s apart; it prints `endpoint[0] https://host/… chain=0x13b2 safe-gaps=[…]
finalized-gaps=[…]`). **AF-26 (2026-10-16):** both probes read the endpoints from `KEEPER_RPC_URLS` only, refuse a
URL on the command line, and never print one: endpoints are named by index and `https://host/…`, and the line and
the JSON are scrubbed of every URL and its token-bearing parts (a path-less official URL therefore shows as the
redaction marker; its index identifies it). `probe.ts` has no built-in endpoint list any more: `KEEPER_RPC_URLS` is
required. Before AF-26 the finality line and JSON carried the full URL, token included.

### 3. First start: SEND=0, then handoff-check, then `/status` and `/healthz`, then SEND=1

1. Deploy with `KEEPER_SEND=0`, no keystore variables, `send.json` all `false`, `p6p7.yaml` `MONITOR`, p9 `OFF`.
   **Since AF-24 (2026-10-16):** the crank needs `webhookFile` in every mode, and `handoff-check` (2.) also requires
   disclosure D-1's five conditions (P9 audit final, above): the P9 module on (`MONITOR`) with its deployment params and
   `p9MonitorFile`, and `p8.yaml` with `params.portal` and `params.fromBlock`. Before Portal 9 is deployed conditions
   2–4 cannot hold, so **since AF-24b (2026-10-17) this step uses `--pre-deploy`**: it checks conditions 1 (`webhook`)
   and 5 (`p8-source`), which need no Portal 9 address, and names 2–4 as "deferred until deploy". The post-deploy
   check (`--post-deploy`, AF-24c) is step 6, once P9-H1 is filled. `p8.yaml` (`mode: OFF` is enough) with `params.portal` and `params.fromBlock` is
   therefore needed from the first start. Since AF-26b, every `KEEPER_RPC_URLS` host must be `rpc.mainnet.arc.io`
   or in `operations.json` `rpc.paidNodeHosts` (AF-114: `rpc.drpc.mainnet.arc.io` is retired and refused): **put the QuickNode host there** (host only),
   or the keeper refuses to start (`config-invalid:rpcHosts`).
2. In the service shell: `node /app/scripts/handoff-check.ts --pre-deploy` (the image's `WORKDIR` is `/app`; the
   commands in step 5 use the same absolute form). Offline: it reads config and checks files, makes no RPC call,
   opens no key, writes nothing. Success is one line:
   `{"chainId":5042,"endpoints":N,"modules":["p6p7"],"wallets":{"crank":0,"holder":0,"hub":0},"send":false,"mode":"pre-deploy","d1":{"webhook":"ok","p9-module-on":"deferred until deploy","p9-deployment":"deferred until deploy","p9-monitor":"deferred until deploy","p8-source":"ok"}}`.
   Failure prints `handoff check failed: <RefusalName>: <reason>; inspect host config locally` (exit 1). Since run B9
   every refusal is named and its reason names the setting to fix, never a path, URL or secret: `KeeperConfigError`
   (env and YAML problems, URLs and paths shown as `<url>` and `<path>`), `HostFileError` (a configured file missing,
   unreadable or not a regular file, by its setting and error code, e.g. `KEEPER_KEYSTORES[0] names a file that cannot
   be read (ENOENT)`), `OperationsFileError`, `SendControlFileError`, `LedgerPolicyError`, `ApiTokenTooShortError`,
   `MissingSettingError`, `SendNotOffError`, `WrongChainError`, `UsageError`, and `OperatorConfigError` for the webhook
   file (e.g. `webhook file: telegram requires chatId (…)`, H-1), the RPC host allowlist, the module checks and the
   D-1 conditions. It also runs from a bootstrap-mode shell (step 0).
   **It does not test what UID 1000 can read.** The image runs as root until `service.ts` drops to UID 1000, and a
   shell in the service is most likely root (unverified on Railway), so the check can pass on root-owned 0600 files
   that the service then cannot open (EACCES at startup). Check ownership too (Debian coreutils syntax; not run here):
   `stat -c '%u:%g %a %n' /state/config /state/config/modules /state/secrets /state/keys /state/config/* /state/config/modules/* /state/secrets/* /state/keys/* 2>&1`:
   every existing path `1000:1000` (directories too). A `cannot statx '/state/keys/*'` line is expected before keystores
   exist. Add any optional file (`p9MonitorFile`, `holderFile`, `ledgerFile`) kept outside these directories.
   **The full mode (no flag) refuses `KEEPER_SEND=1` and any switch that is true, by design**: it is the SEND=0 gate.
   **Since AF-86 (run B4) `--pre-deploy` does not**: like `--post-deploy` it skips only the refusals that require
   sending to be off (`send.json` must still be well formed), so it also checks the live config between step 3.5 and
   Portal 9's deploy; its line then has `"send":true`. **Since AF-24c (2026-10-17) `--pre-deploy` also refuses once `p9.yaml` is `MONITOR` or `CRANK`**
   (`OperatorConfigError: --pre-deploy refused: p9.yaml mode is MONITOR, …; run handoff-check --post-deploy (AF-24c)`):
   with the P9 module on, the deferred conditions must be checked, which is step 6.
3. Read the startup log: one `rpc probe` line per endpoint with the fields of step 2. **The probe results are in the log
   only; `/status` does not show them** (corrected 2026-10-06h, §B).
4. `/healthz` and `/status` with the bearer token. From outside, with the token in a local file:
   ```sh
   curl -sS -w '\nHTTP %{http_code}\n' -H "Authorization: Bearer $(cat ~/.argus-keeper-api-token)" https://<service domain>/healthz
   ```
   The image has no `curl`; inside the service (if the shell carries the service's variables, as assumed throughout;
   unverified on Railway; otherwise put the port number in place of `process.env.PORT`):
   ```sh
   node -e 'fetch("http://127.0.0.1:"+process.env.PORT+"/healthz",{headers:{authorization:"Bearer "+require("fs").readFileSync(process.argv[1],"utf8").trim()}}).then(async r=>console.log(r.status,await r.text()))' /state/secrets/api-token
   ```
   Without the token: `401
   {"error":"unauthorized"}`. `/healthz` is `200 {"healthy":true,"unhealthy":[],…}` or `503` with the reasons:
   `heartbeat:<process>[:never-reached-run-loop]`, `observations-stale`, `progress-stale:<marker>` (P9 discovery and
   planning, dispatch, last successful RPC; over 120 s), `crank-restarting:N-starts-in-5-min`, `lane-halted:<wallet>`,
   `alert-delivery-failing`. Right after a start it is 503 for a while (step 4).
   `/status` adds `portals[]` (`registrySeen` vs `registryExpected`, `censusAt`, `tailAt`, `targets`, backlog values),
   `wallets[]`, `sends`, `successRate10m`, `lastSuccessfulSendAt`, `alerts` (critical first) and `alertsFiring`.
5. **The SEND=0 run (H10)** with persistent restarts, ~~for the length open item C3 settles (Potato with M: 72 h, H10's
   figure, for the restarts a shorter run does not test; or 24 h, the runbook's §A.1, one full P6/P7 census and every
   hour of the day once),~~ **C3 ruled (M, 2026-10-07; recorded here run B13, 2026-10-26): 72 h, run as three 24 h
   comparison windows, all three passing, with at least one keeper restart (a redeploy) inside them** (contracts
   `DECISIONS_REGISTER.md` DR-OPS-20 item 1 and DR-OPS-21), compared with the existing swarm at the same blocks
   (the comparison is `cutover-compare.ts shadow`, `docs/CUTOVER_RUNBOOK.md` §A; switching on follows its §B). Then,
   for sending, every one of these must hold ~~(each is checked by the code; any one missing means nothing signs)~~
   (run B14, AF-238: each but the last is checked by the code, and any one of those missing means nothing signs; the
   last is Potato's to prove, the code cannot see it):
   - `KEEPER_SEND=1`;
   - `KEEPER_KEYSTORES`, `KEEPER_PASSWORD_FILE`, `KEEPER_MAX_GAS`, `KEEPER_MAX_GAS_PRICE_WEI` and a non-empty
     `KEEPER_RPC_SEND_URLS`;
   - every keystore address in `operations.json` `wallets[]`;
   - when `operations.json` sets `holderFile`, `KEEPER_HOLDER_KEYSTORES` and its password file
     `KEEPER_HOLDER_PASSWORD_FILE`: the service starts the holder only when `holderFile` is set
     (`src/processes/service.ts`), and the holder refuses `KEEPER_SEND=1` without its own keystores
     (`src/core/supervisor/environment.ts`, `HolderEnvironmentError`), so a sending start with a `holderFile` and
     without them fails. Without a `holderFile` no holder runs and neither variable is needed (run B8 item 1;
     `handoff-check` checks the holder the same way);
   - `webhookFile` set (a sending crank refuses to start without it, G-8; since AF-24 every crank does, and since
     AF-86 the holder and the ledger too);
   - `sendControlFile` set (refused without it);
   - the module's YAML is `mode: CRANK` with `send: true`;
   - `send.json` has `"send": true` and that module `true`;
   - **the external dead-man monitor of step 4 (H23) live and paging on a channel separate from the keeper's bot:
     REQUIRED before `KEEPER_SEND=1` (AF-238, M 2026-10-26; run B14).** The api process's alert watchdog (run B13)
     covers a wedged or dead crank only; nothing in the keeper can page when the whole service, its host or the
     webhook channel is down. Not checked by the code: `handoff-check` prints one reminder line on stderr after its
     full and `--post-deploy` success line, and verifies nothing about it.

   Before Portal 9 deploys, check the sending config with `node /app/scripts/handoff-check.ts --pre-deploy` (AF-86:
   it accepts a sending host; the full mode does not); after, with `--post-deploy` (6.).

   The first sends settle H13–H15 (access lists, the `pending` tag, type-0 transactions); H16 (the +15 % bump) is
   settled by the first fee-bump replacement, which only happens when a send does not settle within `KEEPER_TX_DROP_MS`. To stop
   sending at any time, set `"send": false` in `send.json`: it is read on every signature.
6. **After Portal 9 deploys (AF-24b, AF-24c: the post-deploy gate).** Fill P9-H1 (`p9.yaml` `mode: MONITOR`,
   `send: false`, its deployment params) and `operations.json` `p9MonitorFile`, then run
   `node /app/scripts/handoff-check.ts --post-deploy`. It runs every check of the full mode, all five of disclosure
   D-1's conditions included (AF-24), and skips only the refusals that require sending to be off (`KEEPER_SEND=1`, a
   module's `send: true`, a `send.json` switch that is true; `send.json` must still be well formed), because by then the
   keeper may already be sending (P6/P7 after the SEND=0 run (72 h as three 24 h windows, C3 ruled; run B13), the P8 failover on at cutover, AF-25). A sending host's
   files are checked as the service would start them: `KEEPER_KEYSTORES` and `KEEPER_PASSWORD_FILE`, and
   `KEEPER_HOLDER_KEYSTORES` with `KEEPER_HOLDER_PASSWORD_FILE` when `holderFile` is set (the service runs the holder
   only then; run B8 item 1); each is stat-ed, none is opened. Success is the step-2 line with `"send"` as `KEEPER_SEND` is set, `"mode":"post-deploy"`
   and every `d1` condition `"ok"`:
   `{"chainId":5042,"endpoints":N,"modules":[…,"p9"],"wallets":{…},"send":true,"mode":"post-deploy","d1":{"webhook":"ok","p9-module-on":"ok","p9-deployment":"ok","p9-monitor":"ok","p8-source":"ok"}}`.
   The full mode (no flag) is unchanged and still refuses a sending host. Since run B14 both the full and the
   `--post-deploy` success line are followed by one reminder line on stderr (AF-238: the external dead-man monitor of
   step 4 is required before `KEEPER_SEND=1`; the check cannot see it), and `--post-deploy` refuses
   (`TwapGuardBandError`) when `p9MonitorFile` sets no `twapGuard.band` (run B14 item 1).

### 4. External dead-man monitor (H23)

> **Run B13 item 10 (2026-10-26).** The api process now delivers the keeper's alerts in the crank's place: once the
> crank's alert pass marker (`alerts:evaluated-at`) is older than 120 s (the crank dead, crash-looping, or alive but
> frozen with its heartbeat timer still beating and its loops hung), the api's `alert-watchdog` loop (every 30 s)
> evaluates the heartbeat, progress and unhealthy conditions from the store and sends what is due through the same
> webhook, under a delivery claim (`alerts:deliverer`) the crank also takes, so nothing is sent twice and the crank
> delivers again the moment it recovers (`src/core/alerts/watchdog.ts`). A wedged crank therefore pages on Telegram
> within about 2.5 min (`heartbeat:keeper-crank` critical, or `keeper-unhealthy` after its 60 s). **This monitor still
> stands:** it is the only page when the whole service is down (the api too), when the Telegram channel itself fails
> (`alert-delivery-failing`), or when the operations file has no valid webhook (the watchdog is then off). ~~The text
> below is unchanged.~~

> **Run B14 item 3, AF-238 (M, 2026-10-26): this monitor is REQUIRED before `KEEPER_SEND=1`**, beside the api
> process's alert watchdog of run B13, because the watchdog cannot page when the whole service, its host or the
> webhook channel is down. It is Potato's to run and to prove (step 3.5's list names it); `handoff-check` cannot see
> it and only reminds of it (one line on stderr after the full and `--post-deploy` success line). `cutover-compare.ts
> shadow` does not check it either.

~~Only the crank delivers alerts, so a dead or crash-looping crank cannot report itself.~~ Since run B13 the api
process's watchdog delivers the keeper's alerts when the crank is wedged; the monitor outside Railway is still the only
page when the service itself is down, and is required before sending (AF-238). Run a monitor outside Railway that:
- polls `GET https://<service domain>/healthz` with `Authorization: Bearer <token>` every **≤ 30 s**;
- pages on a channel **separate from the keeper's Telegram bot**;
- treats non-200, a timeout and no answer alike.

**Allow for the restart window.** `/healthz` is 503 after every start until the new crank reaches its run loop (its
heartbeat says `boot` until then), and while observations or progress markers are older than 120 s (downtime ages them). If this
is the crank's 3rd start within 5 min, it stays 503 until the crank has run 2 min without restarting (`status.ts`:
`RESTART_LIMIT` 3, `RESTART_WINDOW_MS` 300 s, `STABLE_RUNNING_MS` 120 s). Measured on the soak: a whole-service `kill
-9` gave 6 `LeaseHeld` child exits while the 60 s leases lapsed, and `/healthz` was 200 again after **183.6 s** (`AUDIT_STEP2_2026-10-06.md` §8, step-3a soak). A deploy
with SIGTERM releases the leases and should be shorter (not measured). Suggested thresholds: notify after 2
consecutive failures (60 s), **page when failures persist 5 min**. A real crash loop stays red, so the page still
fires. `alert-delivery-failing` (the Telegram channel failing for 5 min) also turns `/healthz` red, so this monitor
is also what catches a broken alert channel.

### 5. Operator procedures

The `lane-resume.ts`, `registry-quarantine.ts` and `reorg-alert-clear.ts` commands are keyless, make no RPC call, and only file or read durable requests (or, for `reorg-alert-clear.ts`, resolve one alert with an audit line) in the store; `store-backup.ts` and `store-restore.ts` are keyless too. Each answers `--help`. Run them in
the service shell, where `KEEPER_DB_PATH` and `KEEPER_CHAIN_ID` are set if the shell carries the service's variables
(unverified on Railway; otherwise export them first). `cast` commands run on Potato's machine
(`cast` is not in the image). A refusal prints `<script> failed: <reason>` and exits 1.

| Situation (alert) | Procedure |
|---|---|
| **Second sender, lane halted** (`second-sender:<chain>:<wallet>`, critical; `/healthz` `lane-halted:<wallet>`) | (1) Stop everything else that signs with that key (the legacy keeper, H9). (2) Read the nonce on two endpoints: `cast nonce 0xWALLET --block latest --rpc-url "$URL"`. Both must agree on N. (3) `node /app/scripts/lane-resume.ts --wallet 0xWALLET --ack-nonce N --operator NAME --reason "…"`. (4) `node /app/scripts/lane-resume.ts --wallet 0xWALLET --status` until `applied` or `refused` (a refusal states what was observed; file a new request). Filing is refused if no second-sender alert is firing for that wallet. `--cancel ID --operator NAME` withdraws a pending request. The lane applies it only while the alert fires, it holds the lease, none of its own nonces is unresolved, live `latest` = N and (when the endpoint serves `pending`) nothing foreign is pending. |
| **Nonce gap, operator** (`nonce-gap:<chain>:<wallet>:<N>` with `action: "operator"`, critical) | The chain's nonce is N, the lane's next work waits above N, and nothing this journal signed sits at N. (1) Stop anything else signing with the key. (2) Confirm `latest` = N on two endpoints (`cast nonce …`). (3) `node /app/scripts/lane-resume.ts --wallet 0xWALLET --fill-gap N --operator NAME --reason "…"`. Filing is refused if no such alert is firing. The lane re-opens its own row at N if it has one, otherwise signs a 0-value self-send cancel at N, only while the alert fires, sending is on and live `latest` is still N. With `action: "re-opened"` nothing is needed: the lane re-sends its own transaction and the alert resolves when the nonce settles. |
| **Launch quarantined** (`registry-quarantine:p6p7:<token>` or `registry-quarantine:p9:<token>`, critical) | Only that launch stops; everything else runs and nothing is deleted. `node /app/scripts/registry-quarantine.ts [--module p9] --list` shows quarantines and pending clears; `--token 0x… --status` one launch. Once the launch is live at its index again: `node /app/scripts/registry-quarantine.ts [--module p9] --token 0x… --operator NAME --reason "…" [--index N]`. Bulk: several `--token` flags (all-or-nothing) or `--all [--portal 0x…]`, one verified request per launch. The next pass applies or refuses each. A launch the chain truly dropped stays quarantined. **P9 record changed in place** (same token, same index, new record, e.g. a new `positionId`): the plain request is refused at filing and prints both records and both hashes. Check them, then `node /app/scripts/registry-quarantine.ts --module p9 --token 0x… --operator NAME --reason "…" --ack-record-change` (one launch only; bound to the new record's hash, applied only if that exact record is still canonical at the index). A failed clear raises `registry-quarantine-clear:<module>` (warn) and never stops the module. |
| **Reorg loop** (`p9-reorg-loop:<kind>:<subject>`, critical) | Accepted by design (M, 2026-10-06h): the 4th P9 reorg recovery of one subject within an hour is refused before anything is deleted. For kind `discovery` the refusal stops the **whole P9 pass** (every launch; `/healthz` turns red with `progress-stale:p9:discovered-at`); for `holders` that launch is isolated in the crank (no plans or sends for it, `p9:plan-error` after 3 failures), and with `holderFile` set the holder lane also skips that launch's dividend claims; for `factory` and `monitor` only that scan. It resumes by itself when the anchor reads canonical again or when a recovery is admitted (the oldest of the last 3 leaves the 60 min window). Four real reorgs an hour on Arc is not expected; the usual cause is endpoints on different forks. Compare the endpoints at one height: `cast block N --field hash --rpc-url "$URL"` on each `KEEPER_RPC_URLS` endpoint (the hashes must match). For a divergent endpoint, remove it from `KEEPER_RPC_URLS`, from `KEEPER_RPC_SEND_URLS` and from any `KEEPER_RPC_CAPS` entry for its host (startup refuses a send URL or a caps host that is not in `KEEPER_RPC_URLS`, and keystores with an empty send list, so keep at least one send URL). A config error here makes the crank child restart in a loop (the service stays up; `/healthz` turns 503, the external monitor pages, no keeper alert is sent): `handoff-check.ts` refuses a sending config and cannot pre-check it, except `--post-deploy` once Portal 9 is deployed (AF-24c, step 3.6). Then redeploy. **The alert resolves by itself once its cause is gone (H-2, fixed 2026-10-07):** after the subject's next canonical scan, provided the guard would admit a recovery again (fewer than 3 in the last 60 min) and the alert was delivered or has been visible 15 min; so at most about an hour after the fix while the window drains (a recovery admitted in that time resolves it at once, as before). To end it sooner after review: `node /app/scripts/reorg-alert-clear.ts --list` (shows `recoveriesInWindow`, `refusing`, `admitsAgainAt`), then `node /app/scripts/reorg-alert-clear.ts --key p9-reorg-loop:<kind>:<subject> --operator NAME --reason "…"`. That resolves the one alert and appends an `operator_audit` line (time, operator, reason, the alert and guard state; `--audit` lists them; the table refuses updates and deletes). It never touches the guard: if the anchor is still off the canonical chain, the next pass refuses again and the alert re-fires at once. |
| **Lease lost** (`lease-lost:<chain>:<wallet>`, critical, lane halted) | Another process holds the wallet's lease (two senders on one key or store), or its row was removed. Find and stop the other process (an overlapping deployment, a second service on the volume, compose or systemd against the same store). Then restart the service. |
| **Unsettled inclusion** (`unsettled:<chain>:<wallet>:<nonce>`, critical after 10 min) | A second endpoint does not corroborate a receipt, so the work stays in flight. A read endpoint is not serving receipts: fix it, or remove it from `KEEPER_RPC_URLS`, from `KEEPER_RPC_SEND_URLS` and from any `KEEPER_RPC_CAPS` entry for its host (startup refuses a send URL or a caps host that is not in `KEEPER_RPC_URLS`, and keystores with an empty send list, so keep at least one send URL). A config error here makes the crank child restart in a loop (the service stays up; `/healthz` turns 503, the external monitor pages, no keeper alert is sent): `handoff-check.ts` refuses a sending config and cannot pre-check it, except `--post-deploy` once Portal 9 is deployed (AF-24c, step 3.6). |
| **Stop all signing now** | `"send": false` in `/state/config/send.json` (read on every signature; no restart). `KEEPER_SEND=0` also stops it, but needs a redeploy. **With Portal 9 live this stops Portal 9 and the add-on's feed too** (no other keeper runs them): to roll back the Portals 6/7/8 cutover, switch `modules.p6p7` and `modules.p8` off with `send` left on (runbook §D, round 8 T4). |
| **Backup** (F-5, 2026-10-07; before any upgrade that adds a migration, and on a schedule Potato chooses) | `node /app/scripts/store-backup.ts` while the service runs: one SQLite read transaction (`VACUUM INTO`), which never blocks the crank's writes. It refuses unless the volume has room for the copy plus 64 MiB headroom (a full `/state` would stop the crank's own writes), writes `/state/backups/keeper-<UTC stamp>.sqlite` (or `--out PATH`; an existing PATH is refused; a failed run leaves no partial file), checks it with a full `integrity_check` before it gets its final name, fsyncs it, mode 0600, and prints `{"path","bytes","sha256","integrity":"ok","migrations","at"}`. Never `cp` the live file: it misses the `-wal`. **A backup on `/state` does not survive losing the volume**: copy it off and compare the `sha256` (how to copy a file out of a Railway service is not verified here; one option is `railway ssh` with `base64 FILE` and decoding locally). The store holds no key material (keystores are separate files). Backups are never pruned automatically: delete old ones from `/state/backups` yourself. |
| **Restore** (F-5) | (1) Stop the keeper without losing the shell: set `KEEPER_BOOTSTRAP=1` and redeploy (step 0). (2) Wait 2 min: the restore refuses while any keeper heartbeat or wallet-lease renewal is under 120 s old. (3) `node /app/scripts/store-restore.ts --verify /state/backups/<file>` (read-only: `integrity` must be `ok`). (4) `node /app/scripts/store-restore.ts --from /state/backups/<file>`: it re-verifies the backup (full `integrity_check`; it must be a keeper store with this build's migrations, same SHA-256, and, with `KEEPER_CHAIN_ID` set, journal and leases on that chain only), moves `/state/keeper.sqlite` and its `-wal`/`-shm` aside to `keeper.sqlite.pre-restore-<stamp>[-wal\|-shm]` (never deleted), writes the backup in through SQLite (`VACUUM INTO`, so a backup that carries its own `-wal`, such as a moved-aside store of a killed keeper, is restored whole), as root with the old store's owner, fsyncs, and checks the result is the verified database (integrity, tables, migrations, chain ids); if the final rename fails, the old store is put back. If the current store is too damaged for the liveness check to read it, the restore refuses; in bootstrap mode add `--target-unreadable`, which skips that check. It only tests that `KEEPER_BOOTSTRAP` is in **the shell's** environment, not that the service is in bootstrap: a speed bump, not proof; confirm the service log shows `keeper bootstrap mode` first. (5) `node /app/scripts/handoff-check.ts --pre-deploy` before Portal 9 deploys, `--post-deploy` after (`p9.yaml` on: `--pre-deploy` refuses it and names `--post-deploy`; AF-86, run B4: the full mode fails on the three P9 conditions before deploy and refuses a sending config after). (6) Delete `KEEPER_BOOTSTRAP` and start with **`KEEPER_SEND=0` first** (the service re-chowns the store); check `/healthz` and `/status`. (7) Then sending as in step 3.5. **Expected after a restore:** any lane that sent after the backup was taken halts with `second-sender` (its nonces were consumed by transactions the restored journal never saw, `src/core/sender/index.ts:339`): the guard working. Follow "Second sender" above for each. Quarantines, clear requests and alerts are also as of the backup. |

### 6. Alert catalogue

Every key the code raises (`raiseAlert` and the condition helpers in `src/`; counted 2026-10-06h: 63 key patterns;
recounted 2026-10-25, run B12: 83 key patterns in 73 rows; run B13, 2026-10-26: 88 key patterns in 77 rows; run B14,
2026-10-26: 89 key patterns in 78 rows; run B15, 2026-10-27: 91 key patterns in 80 rows; run B16, 2026-10-30: 96 key
patterns in 84 rows; run B18, 2026-11-02: 104 key patterns in the 92 rows below, a row's comma-separated keys counted apart).
**Event** keys are sent once per occurrence and resolve on delivery. **Conditions** re-send at 15 min, 1 h, 4 h, then
daily while firing, and at once on re-fire or escalation. Delivery is critical first. `/status` lists firing alerts.

Process, health and alert channel:

| Key | Sev. | Meaning | Action |
|---|---|---|---|
| `heartbeat:<process>` (`keeper-crank`, `keeper-api`, `keeper-holder`, `keeper-ledger`) | critical | That child's heartbeat is over 120 s old, or it never left boot | Service logs for that child (config error, crash). |
| `keeper-unhealthy` | critical | `/healthz` unhealthy for 60 s while every process is alive; payload `reasons`. **Run B13 item 10:** this row and `heartbeat:<process>` are also delivered by the api process's watchdog when the crank's alert pass is stale (a wedged crank pages) | Act on the reasons (step 3.4 list). |
| `observations-stale` | warn | The crank's observation snapshot is over 120 s old | Crank logs; RPC reachability. |
| `alert-undeliverable:<key>` | critical, event | Telegram refused that message 5 times; it is parked | Check the bot and chat. The parked alert is in `/status`. |
| `crank-duplicate`, `holder-duplicate` | warn | Run B13 item 6: a second sending crank (or holder) has waited longer than two lease TTLs (2 min at the default) for wallet leases another live process of its kind holds: two services on one store. A redeploy overlap never reaches this: the new process waits, before it writes any heartbeat, start or progress marker, until the old one releases its leases (SIGTERM, or the TTL), so the live process's health stays its own and nothing pages. Payload: `waitingMs`, `wallets`, `holders` (owner, pid, host, heartbeat age). Resolves by itself once the leases are free (the waiting process then starts) | Stop the process that should not run (compose or systemd against the same store, a second service on the volume). The waiting one needs nothing. |

Sending:

| Key | Sev. | Meaning | Action |
|---|---|---|---|
| `second-sender:<chain>:<wallet>` | critical | A nonce was consumed by a transaction this keeper never signed; lane halted | Step 5, second sender. |
| `lease-lost:<chain>:<wallet>` | critical | Another process holds this wallet's lease; lane halted | Step 5, lease lost. |
| `lease-lapsed:<chain>:<wallet>` | warn, event | The lease lapsed with no other owner and was re-acquired (stall, sleep, clock step) | Check host load if it repeats. |
| `nonce-gap:<chain>:<wallet>:<N>` | critical | `action: re-opened` (self-healing) or `action: operator` | Step 5, nonce gap. |
| `unsettled:<chain>:<wallet>:<nonce>` | critical | An inclusion is not corroborated by a second endpoint after 10 min | Step 5. |
| `stuck:<chain>:<wallet>:<nonce>` | warn; critical when the nonce must be filled by a cancel | Replacement limit reached, a fee bump would exceed `KEEPER_MAX_GAS_PRICE_WEI`, or (KEEP-32) the bump's final-gas re-check could not run (RPC / `eth_simulateV1` outage): the same signed raw is rebroadcast meanwhile | If the market moved, raise the ceiling (within K-1's 3–5×); else wait. |
| `silent-noop:<module>:<kind>` | warn, event | Included and succeeded but the proving event is missing. **Run B13 item 9:** not raised when the verifier explains every unproved target as skipped on chain (a P9 `CrankSkipped` with a reason: another sender cranked first, or the state moved before inclusion); such a send is counted in `skip-run` below and the planner retries the target at its next eligible block | Inspect the hash; repeated means wasted gas. |
| `skip-run:<module>:<target>` | warn | Run B13 item 9: that target's included sends were skipped on chain this many times in a row (`run`, `threshold`, `lastHash`, `lastReason`): paid no-ops, usually another keeper cranking the same launch. The threshold is `p9.yaml` `params.crankSkipRunAlert` (default 5, a whole number from 2 to 1000; refused outside). A proved send of the target clears the run and resolves the alert | Check what else cranks the launch (the old keeper still running? runbook §B step 1); the keeper keeps retrying at the next eligible block. Round 8 T8: a P9 run also ends when a completed plan of the launch no longer has the target (not planned, refused or held; nothing in flight; a crank's group due). |
| `reverted:<module>:<kind>` | warn, event | Simulation passed, execution reverted | Inspect the hash. |
| `send-success` | warn | Under 50 % of sends proved in 10 min | Logs and recent alerts. |
| `send-idle` | warn | Targets exist and nothing proved for 15 min | Sending off, lanes halted, or funding. |
| `gas-price-skew:<chain>` | warn, event | `eth_gasPrice` over 3× the head base fee; the lower cross-checked price was used | Check the endpoints before trusting the price. |
| `wallet-low:<address>` | warn | Wallet under $5 | Fund it. Each P9 send needs `KEEPER_MAX_GAS` × price available (O-15). |
| `wallet-underfunded:<address>` | warn | AF-23: at least one send but under the wallet's floor + one send, so every send is refused (`neededWei` in the payload) | Fund it to `neededWei`. |
| `holder-p9-gate-off` | **critical** | AF-22: holder policy `p9: true` with `send.json` `p9: true` and `holders` not true: no P9 dividend push could go out. Refused at startup; on a reload (AF-86, run B4) P9 keeps cranking, the dividend pushes stay stopped and this fires on every alert pass | Set `modules.holders: true`, or `modules.p9: false`. |
| `hub-low:<address>` | critical | Hub under 2 days of burn | Fund the hub. |
| `journal-consumer-stale:<name>` | warn | A journal consumer has not moved for a whole retention window | Retention stops waiting for it; check that consumer. |
| `rpc:simulate-fallback` | critical; paged at the first use, then hourly while uses continue | **Degraded mode (DR-K-13, 2026-10-12; delivery M 2026-10-13, decision 2):** P9 is on the `eth_call` fallback (no endpoint served `eth_simulateV1`); sends are gated on a non-reverting `eth_call`, not on proven logs. Each fallback use, by any process (crank planning, a lane's final-gas preflight, the holder service), refreshes the alert before the call (`lastUsedAt`, count); the first use of an episode pages at once, then a page every hour in which it was used again. Replaces D1's halt (`rpc:simulate-unsupported`, gone). | Step 2, the simulate fix. It resolves itself once an endpoint serves `eth_simulateV1` and no process has used the fallback for 5 min (settled by the crank's alert job in every setup, holder-only P9 included, and by the holder). |
| `rpc:simulate-restored` | info, event | The way back: the fallback alert resolved (payload: `degradedSince`, `degradedMs`) | None. |
| `rpc:simulate-error` | warn | An endpoint answers `eth_simulateV1` with an error other than -32601 | Check that endpoint's `eth_simulateV1`. |
| `module-off-cancel:<chain>:<wallet>:<nonce>` | warn, event | KEEP-75: a module switched off in `send.json` (its own `false`, nothing else, R2-K-5) had pending work on this lane; it is not re-sent, the nonce is filled with ONE cancel (bumped only on the normal schedule, within the fee ceiling, R2-K-4) so the lane serves the other modules | None if the switch-off was intended (e.g. the Portal 9 rollback). |
| `module-switch-unread:<chain>:<wallet>` | warn | R2-K-5: a module's gate is closed but `send.json` could not be read (missing, partial, malformed): the pending transaction is left alone, never cancelled on a failed read | Fix `send.json`; it resolves on the next clean read. |
| `module-gated:<chain>:<wallet>:<nonce>` | warn on the first tick; **critical** once it has waited the lane's stale window (`dropMs` × (`maxRebroadcasts` + 2), 2 min at the defaults) | RA-K-1 (M, 2026-10-13): that nonce's work waits because its module's gate is closed for a reason other than `send.json`'s explicit `false` (only that cancels, R2-K-5). It is neither re-sent nor cancelled, and **the lane takes no new work for any module** until it resolves. Payload: chain, wallet, nonce, module, kind, hash, `reason` (why the gate is closed, e.g. "send.json modules has no p9 key", "the P8 live gate is closed …", "hub top-ups are disabled …"), `waitingMs`. Resolved when the nonce resolves | Re-open the gate (undo the change the `reason` names), or set `"<module>": false` in `send.json` to have the nonce cancelled. See "Re-audit fixes" (top) for which changes do this. |

Portal 6/7 (`<portal>` is the portal address):

| Key | Sev. | Meaning | Action |
|---|---|---|---|
| `registry-quarantine:p6p7:<token>` | critical | A reorg replaced, moved or removed that launch; it is quarantined | Step 5, quarantine. |
| `registry-quarantine-clear:p6p7` | warn | A pending clear could not be read; it stays pending | Usually transient; check RPC. |
| `registry-gap:p6p7` (census), `registry-gap:<portal>` (5 min) | warn | Fewer launches recorded than the registry count | Full census progress, H18; a quarantine also counts (logged L2). |
| `census-stale:<portal>` (30 min), `tail-stale:<portal>` (5 min) | warn | Full census or tail pass not completed | Logs; endpoint `historyDepth`/range. |
| `targets-stale:<portal>` | warn | Targets unknown for that portal | Logs. |
| `backlog:<portal>` | warn | Collectable + unallocated + creator credit over $2,000 for 1 h | Sending on? lanes funded? |
| `holder-reserve:<portal>` | warn | Holder reserve over $8,000 | Holder lane status. |
| `single-launch:<portal>:<token>` | warn | One launch over $2,000 waiting over 1 h | That launch's plans and refusals. |
| `old-target:<portal>` | warn | A large target older than 1 h | As above. |
| `oldest-target` | warn, event | Planner's oldest target, with its age and value | Informational. |

Portal 9:

| Key | Sev. | Meaning | Action |
|---|---|---|---|
| `registry-quarantine:p9:<token>` | critical | A reorg replaced, moved or removed that P9 launch; quarantined (old and new record hashes in the payload) | Step 5, quarantine (incl. `--ack-record-change`). |
| `registry-quarantine-clear:p9` | warn | A clear failed this pass; P9 continues | Check `--status`. |
| `p9:r-cr-7:<token>` | critical | A keeper wallet is that launch's creator or payee (R-CR-7); only that launch is blocked, re-checked with backoff | Clears itself once no keeper wallet is named. Never reuse a keeper address elsewhere. |
| `p9:plan-error:<token>` | warn | Planning that launch keeps failing; isolated with backoff | Payload `reason`; others keep running. |
| `p9:refusing:<token>` | warn | The lane keeps refusing that launch's plan | Payload `refused`. |
| `p9:bond-refresh-failed:<quote>` | **critical** | Run B15 item 2 (AF-253): the bond-refresh duty's `refreshBondPrice(quote)` did not prove (no `BondPriceUpdated`: the registry returned `(0,false)`), in its simulation (`source: simulation`; until B15 the refusal was dropped with the plan's refusals, with no alert) or in its included receipt (`source: receipt`). Payload: `quote`, `token`, `block`, `primaryPool` (a token quote) or `constituents` (a basket), `reason` (`_refreshBond` reads `pricePools[0]` only and that read failed), `severityReason`. **Critical because** the duty plans a refresh only for an unbonded launch within the hook's `BOND_NEAR_TICKS` of its bond, and the hook's own bond check reads the same shared price through the same primary-pool read: while it fails that launch cannot refresh its bond level or latch its bond (TaxHook `_bondCheck`), and for a basket the first failing constituent stops the basket bond. A simulation that threw (an RPC failure) leaves it as it is; the next proved refresh (simulation or receipt) resolves it. The keeper reads no bond anywhere else (it never calls `bondPriceUsd`; the hook's `refreshBond` is not planned); the duty is off by default (`params.bondRefresh`), and then `p9:price-liquidity` on the primary is the only signal | Check `p9:price-liquidity` on the quote's primary (critical when drained); re-order or replace the route (contracts runbook §6.5). The Safe decides; the keeper never sends for it. Round 8 T8: also `source: monitor`, the monitor's read-only simulation of the bond read for each non-USD launch quote with an unbonded launch, at most every 100 blocks, with the duty on or off. |
| `p9-reorg:<kind>:<subject>` | warn | One automatic reorg recovery (`discovery`, `holders`, `factory`, `monitor`) | None; resolves after the next good scan. |
| `p9-reorg-loop:<kind>:<subject>` | critical | 4th recovery within an hour refused; kind `discovery` stops P9 discovery, planning and sending for every launch (monitors and settlement of in-flight sends continue); the others stop that scan or launch. Resolves after the subject's next canonical scan once the guard admits again (H-2) | Step 5, reorg loop (`reorg-alert-clear.ts` after review). |
| `p9-receipt:<id>` | warn, event | A crank receipt could not be reconciled this pass (e.g. orphaned) | Retried per row; check if it persists. |
| `p9-factory-scan` | warn | A DEX factory scan failed. **Run B16 item 2(c)/(d):** the scan keeps one cursor per `p9.yaml` `dexFactories` entry (from max(its `fromBlock`, the deployment block), then a one-time backfill from `fromBlock` below the deployment), records every pool the factory creates, runs in its own crank loop (`p9-factories`), and on Arc's official host keeps the serial rules (2,000-block windows, one address, 1 s between requests); a failing factory backs off 1 s, doubling, at most 600 s, and stays in this alert while it waits. Progress in `keeper_runtime` `p9:factory-scan` (`behind` per factory and phase) | Logs; that factory only. |
| `p9:identity:<tx>:<logIndex>` | warn (info when small, unchanged and to a recipient already paid); **critical** in a burst (AF-34); event | An identity claim; `recipientChanged`, `large`, `freshRecipient` in the payload; `burst` when 3+ identities claimed to fresh recipients within an hour of block time | Review recipient changes; a burst is the identity-drain pattern (RV1 D3): check the signing services at once. |
| `p9:identity-burst:<firstTs>` | **critical**; event | AF-86 (run B4): one per burst, beside the claims' own alerts: 3+ identities claimed to fresh recipients within one hour of block time, the window looking both ways from each claim (a history backfill after downtime can record a claim after a later one). `firstTs` is the burst's first claim's block time; `claims`, `identities` in the payload. A claim joining the burst (overlapping claims) re-raises the same key with the claims merged. Run B5: a reorg that orphans some of its claims recomputes it from the survivors (`orphanedClaims`); no longer a burst, it is resolved and marked `orphanedAt` | As the burst on `p9:identity:*`: check the signing services at once. |
| `p9:twap-deviation:<quote>` | warn; **critical** above `band.criticalBps` | AF-29: the quote's registry TWAP differs from its second venue's spot by more than `twapGuard.band.warnBps` (payload: both prices, `deviationBps`, the venue, `source`: `manual` for a `twapGuard.venues` pin, `auto` for the guard's own choice (run B14) with `chosen`: its dollars, kind, `why`, `v4Only`) | A manipulated TWAP prices every launch on the quote: the pauser decides on `pause()`. |
| `p9:twap-guard-missing:<quote>` | warn | AF-29: a one-pool quote (no on-chain cross-check, PRICE-1) has no second venue to compare. **Run B14 item 1 (M, 2026-10-26):** the guard picks its own venue for every one-pool quote, admitted at deploy or later, from the route monitor's verified candidates (every configured venue and tier, the hookless v4 pools of the backfill, each approved in `priceVenues`, bound to a reader, verified against its factory, in dollars at the route's primary): at least `twapGuard.autoMinUsd` (default 30000), in agreement with the route's primary within the band's `warnBps` (100 bps with no band), v3/CL with a usable oracle before spot-priced v3/CL before v4, the deepest within the class; kept while eligible, replaced only by a better class or a pool at least twice as deep (**run B15 item 3(a):** chosen at `autoMinUsd`, kept down to 3/4 of it, $22,500 at the default, so a pool near the bar does not flap). So this alert now holds only with the `reason` in the payload: no candidate above the bar, none agreeing, the v4 backfill not caught up (named, never read as "none"), no route check yet, or `no band` (the choice is made and shown in `/status` `twapGuard[]`, nothing is compared until `twapGuard.band` is set: a deploy-day measurement, AF-29) | Read `reason`. No band: set `twapGuard.band` from the deploy measurements (`handoff-check --post-deploy` refuses without it, `TwapGuardBandError`). No qualifying pool: a real gap on Arc for that quote; the Safe can seed or deepen a QUOTE/USDC pool, or pin one by hand in `twapGuard.venues` (it wins). |
| `p9:twap-guard-venue:<quote>` | warn, event | Run B14 item 1: the guard's automatic second venue for the quote changed: `change` `chosen` (first choice), `switched` (a better class qualified, or a pool at least 2× as deep, or the current one stopped qualifying), `dropped` (nothing qualifies any more, or the route grew to two or more pools and needs no guard), `pinned` (a `twapGuard.venues` entry now covers it); payload `from`, `to` (kind, pool or pool id, dollars, measure), `why`, `v4Only` (a v4 pool was the only one above the bar: its in-range notional over ±2 % can overstate a narrow position, AF-193), `autoMinUsd`, `agreementBps`. The choice is persisted (`p9_monitor_state` `twap-auto:<quote>`) and shown per quote in `/status` `twapGuard[]` (venue, dollars, `why`, `chosenAt`) | Informational: check `/status` `twapGuard[]`; a `v4Only` choice is worth a Safe look at seeding a v3/CL pool for that quote; a `dropped` choice on a one-pool quote means `p9:twap-guard-missing` holds until a pool qualifies again. |
| `p9:identity-monitor-error` | critical | The identity monitor failed | Logs; RPC. |
| `p9:monitor-error:<target>` | warn | A per-launch monitor pass failed | Logs. |
| `p9:insolvent:<token>` | warn | Held below owed | Escalate to the team. |
| `p9:cto-inactive:<token>` | warn | No recent buy activity (3 days) | Informational. |
| `p9:buy-backlog:<token>` | warn | Buy budget (the burn lane; no lock lane since 2026-10-10) over the cap-equivalent threshold | Sending and funding. |
| `v4-protocol-fee:<poolId>` | **critical**, event | C9 (M, 2026-10-12): Arc's Uniswap v4 PoolManager emitted `ProtocolFeeUpdated` for a Portal 9 or Portal 8 pool the keeper knows (payload: portal, token, both directions in pips, 1,000 = 0.1%; an update back to 0 too) | M decides the disclosure. Check the pool with `node scripts/p8-protocol-fees.ts` (Portal 8) or the payload. |
| `p9:monitor-error:v4-protocol-fee` | warn | The protocol-fee scan failed this pass (e.g. `eth_getLogs` refused) | Check RPC; it retries next pass. |
| `v4-protocol-fee-controller` | **critical**, event | C9 / D-1 (R2-K-2): the PoolManager emitted `ProtocolFeeControllerUpdated`: the actor that can set protocol fees on every pool changed (payload: new controller, block, tx) | M decides; check the new controller. |
| `c9:not-watching` | **critical** | RA-K-2 (M, 2026-10-13): the keeper runs with the P9 module OFF, so the C9 watch (Portal 9 and Portal 8 pools, the controller) is off; also `/status` `c9.watching: false`, `c9.alert` | Run with `p9.yaml` `mode: MONITOR` or `CRANK` (D-1 is not true meanwhile); resolved at the next start with the P9 module on. |
| `c9:p8-unwatched` | **critical** | R2-K-3 / RA-K-5: the C9 watch has no Portal 8 source (no `p8.yaml`, or its params lack `portal` / `fromBlock`), or its params parse but are wrong: `params.portal` has no code, or the census scanned to the head and found no launch (wrong portal, `fromBlock` past every launch); `reason` says which, so D-1's "monitors Portal 8 pools" does not hold | Add `p8.yaml` with `params.portal` and `params.fromBlock` (`mode: OFF` is enough) and restart. |
| `c9:p8-census-incomplete` | warn (after 1 h) | R2-K-3: Portal 8 discovery has not completed its census (seen < `launchCount`) for an hour | Check RPC `eth_getLogs`; `/status` `c9.p8.census`. |
| `p9:bucket-empty:<token>:<group>` | warn (after 30 min) | A bucket level is empty while its pair is not | Informational. |
| `p9:router-threshold-missing:<asset>`, `p9:router-pending:<asset>:<leg>` | warn | Monitor policy lacks a threshold; router balance over it | Fix `p9MonitorFile`; router fee withdrawals. |
| `p9:price-liquidity:<quote>:<pool>` | critical / warn | A registered price pool's measured liquidity (harmonic TWAP liquidity over its window; current L for a v4 pool) is below its `minLiquidity`: the registry refuses to price from it. **Critical** (run B12 item 2, B11 found #1) when no other route pool of the quote is still above its own floor: the registry then refuses to price the quote and every launch on it stops pricing. **Warn** while another route pool still prices the quote (payload: `measured`, `minimum`, `routePools`, `otherPoolsAboveFloor`; the same key escalates and de-escalates as the other pools move). **Run B15 item 2 (AF-253):** the route's **primary** pool (`pricePools[0]`) under its floor is **critical even while another pool prices the quote**: the registry's `_refreshBond` reads the primary only, so `refreshBondPrice` and every bond read of the quote fail (the shared bond price ages, the hook's bond check cannot refresh or latch), and so does every basket bond using the quote; payload `primary` (true/false), `bondRefresh` (that reason), `baskets` (the admitted baskets whose composition includes the quote; `null` with `basketsUnknown` when the composition could not be read). A non-primary pool keeps the B12 rule | Open the Portal 9 runbook's "add or replace a price pool" procedure (contracts run A12), at once when critical. A drained primary: re-order or replace the route promptly (contracts runbook §6.5, the primary-pool rule), do not wait for the other pool. The Safe decides; the keeper never sends for it. |
| `p9:quote-unpriced:<quote>` | **critical** | Run B16 item 4 (Andrew round 7): the registry cannot price the quote (`priceUsd` answers `ok = false`): every launch on it stops pricing. Raised at each route check whatever the cause: every route pool under its floor (with `p9:price-liquidity` critical), or the route's TWAPs disagreeing beyond `maxDeviationBps` (no floor alert at all: before run B16 the route check fell back to the primary pool's spot and raised nothing). Payload: `ok`, `priceUsd`, `routePools`, `maxDeviationBps`, `otherPoolsAboveFloor`, `spotUsd` (the primary's spot, context only; `spotError` when even that fails). Committed with the floor alerts, before the candidates are listed. Resolves when the registry prices again | At once: read the route (`/status`, `prices:<quote>`); open the runbook's "add or replace a price pool" procedure (pools under the floor: deepen or replace; TWAPs apart: the route's pools disagree, re-order or replace). The Safe decides; the keeper never sends for it. Round 8 T8: resolved, with the quote's other route alerts, when the monitor finds an admitted quote with no launch revoked. |
| `p9:price-liquidity-warn:<quote>:<pool>` | warn | Run B11 item 1 (A11 (a)): the pool's measured liquidity is under `warnRatio` × its `minLiquidity` (monitor file, default 1.5): the route is draining toward the floor (payload: `measured`, `minimum`, `warnBelow`). Holds beside the floor alert below the floor | The same procedure, before the floor is reached. |
| `p9:deeper-pool:<quote>:<pool>` | warn | Run B11 item 3 (A11 (d); key unchanged): an unregistered QUOTE/USD pool on an approved venue (Uniswap v3 or Aerodrome CL at a configured tier, or a hookless Uniswap v4 pool) holds **more dollars** than the weakest registered route pool: TVL for v3/CL, in-range notional over ±2 % for v4, both at the route's primary price (payload: `usd`, `registeredUsd`, `kind`, `venue`, `reader`, `tier`, the pool or pool id). Raw liquidity is no longer compared across venues | The same procedure: the Safe weighs adding or replacing with the deeper pool. |
| `p9:deeper-pool-unapproved:<quote>:<pool>` | warn | Run B15 item 1 (contracts AF-255, AF-290): a QUOTE/USD pool on a venue configured in `priceFactories` but **not approved** in the registry's `priceVenues` (Aero's full-launch CL factory `0x7F83…9751` until the Safe's runbook §6.7 batch) holds more dollars than the weakest registered route pool; verified and valued exactly as a candidate (factory-confirmed, TVL at the route's primary, priced over the route's window) but with no reader (payload: `venue`, `kind`, `tier`, `usd`, `registeredUsd`, `approved: false`, `reader: null`, the pool). **Never** a route, guard or deeper-pool candidate while the venue is unapproved; the approval is read at every route check, so after §6.7 the pool is a candidate at the next route check (no restart) and this key resolves (`p9:deeper-pool` and the guard take over). An unapproved pool that fails verification is skipped and named in `prices:<quote>` (`unapprovedSkipped`), never a failed route check (since run B16 item 1 an approved one is skipped too, `p9:route-candidate-skipped`) | Informational: M sees when approving the venue (runbook §6.7) is worth doing. The Safe decides; the keeper never sends for it. |
| `p9:route-thin:<quote>` | warn | Run B11 item 3: the quote prices from fewer than 3 route pools and a candidate pool qualifies: at least `routeThinUsd` (monitor file, default 30000 dollars) of TVL (v3/CL) or in-range notional (v4), and its price (the TWAP over the route's window where the venue has one, else spot) agrees with the route's primary within the quote's `maxDeviationBps` (band 0: the `twapGuard` band's `warnBps`, else 100 bps). Payload: `routePools`, `candidates` (each as in `p9:deeper-pool`, with `priceUsd`, `deviationBps`, `priceSource`). Every admitted non-USD token quote is checked, launched or not, at most every `routeCheckBlocks` blocks (default 600) | The same procedure: the Safe adds the qualifying pool (M, 2026-10-25: EURC gets a second TWAP route pool, Uniswap v3 fee 500). Adding a price pool is always the Safe's decision: the keeper alerts and never sends. |
| `p9:route-candidate-skipped:<quote>:<pool>` | warn | Run B16 item 1 (Andrew round 7): a pool on an **approved** price venue that the route check could not verify or value was skipped (payload: `pool`, `venue`, `kind`, `tier` (the fee tier, or the tick spacing for CL), `reason`): an RPC error, a revert, or data that does not match the pool's factory or v4 key. Before run B16 one such pool aborted the whole route check, so no route alert fired, `p9:price-liquidity` critical included. Now it never aborts the check; the floor and primary alerts are committed before the candidates are listed. **Run B16b item 1: an uninitialised or empty pool is not this alert** (v3/CL: `slot0` `sqrtPriceX96` zero, or in-range `liquidity()` zero while `observe` reverts (no TWAP history); v4: the Slot0 word's price zero, or in-range liquidity zero (a hookless v4 pool keeps no TWAP)): it is logged once per pool at info level (`p9: route candidate empty, skipped`, with the quote, pool, venue, kind, tier and reason), listed in `p9_monitor_state` `prices:<quote>` `empty`, keeps no alert key, and is evaluated as a normal candidate from the first route check that finds it non-empty. So the empty fee tiers of cirBTC and XAUM at deploy raise nothing. A condition of the route check: resolves when the pool verifies or leaves the candidate set | Look at the reason: the pool is not compared with the route (no `p9:deeper-pool`, `p9:route-thin` or guard candidate) until it verifies. A transient RPC error clears at the next route check; a standing one (a mismatch, a revert) means the pool is not what the venue's factory or key says. |
| `p9:addon-feed-stale:<asset>` | warn; **critical** at `maxAge` when routed | Run B18 item 2 and follow-up: a feed of the v4 quote add-on (`p9.yaml` `addon.feeds`, or a live recorded route): the last sample is older than `maxAge / 2` (warn: slots missed), or at least `maxAge` (the next second's reads refuse `Stale`). At `maxAge`: critical when an admitted quote prices from the feed (the quote stops pricing); a warning when none does (`routed` false; the gap stops nothing but shows in its sample history), and critical at the first pass after a route appears. Payload `ageS`, `maxAge`, `lastSample`, `routed`. A condition of the monitor pass (30 s). Check the keeper's wallet, `send.json` `modules.addon`, `p9:addon-poke-skip-run`. |
| `p9:addon-unreadable:<asset>:<reason>` | **critical** | Run B18 item 2: the route's reader refuses (`reader.read`, built from the registry's route), the reason decoded from the add-on's ABIs: `Stale`, `TooFewSamples`, `ShortHistory`, `OutsideBand`, `BandNotSet`, `LiquidityBelowFloor`, `WindowLiquidityBelowFloor`, `LiquidityTooLow`, `WindowTooThin`, `BadWindow`, `NoPrice`, `PoolNotConfirmed`, `UnknownFeed`, or `Unknown` for data they do not explain. Payload `args`, `note` (what the reason means). One reason at a time: the key of a reason that ended resolves. An RPC failure is no refusal (`p9:monitor-error:addon`). `p9:quote-unpriced` fires as before when nothing else prices the quote; this says why. For an M1 route `Expired` and `NoPrice` are `p9:addon-m1-expiring`, not this. |
| `p9:addon-band-edge:<asset>` | warn | Run B18 item 2: the recorded price is within 20 % of the band's width of an edge, or past it (`OutsideBand` carries the price). The Safe resets the band (`setBand`). Only a routed feed has a price to compare. |
| `p9:addon-m1-expiring:<asset>` | warn; **critical** expired or cleared | Run B18 item 2: an M1 route's Safe price (`feed.priceOf`) expires within 24 h (warn); is past its expiry or cleared (critical: the reader refuses, the quote stops pricing). A price is valid through its expiry second. Payload `expiry`, `secondsLeft`, `cleared`. A stored bond price can outlive it by about 10 minutes (ADDON_CONTRACTS §2.3). |
| `p9:addon-m1-divergence:<asset>` | warn | Run B18 item 3: the Safe's price differs from the asset's own v4 pool's spot (monitor file `addon.m1Pools`; hooks and a native counter allowed) by more than `addon.m1DivergenceWarnBps` (M's band, no default). Context for the signers: a thin pool's spot is easily moved, and no reader sees it. Not compared while the price is expired or cleared; an unreadable spot is shown in `/status` `addon.reads[].divergence`, not alerted. |
| `p9:addon-keeper-mismatch` | **critical** | Run B18 items 1, 2: `addon.keeper` is not `recorder.isKeeper` (the Safe's `setKeeper`), or sending is on and no keystore here holds it (`keyOnThisHost` false). The duty sends nothing; every feed goes stale within `maxAge`. Raised whether or not sending is on. |
| `p9:addon-unknown-feed:<asset>` | warn | Run B18 item 2 (not in the brief's list; without it a named asset would go unfed silently): `addon.feeds` names the asset, or a live route uses it, and the recorder has no feed (`addFeed` has not run, or `removeFeed` did). Under `feeds: all` a removed feed is simply gone. |
| `p9:addon-poke-skip-run:<asset>` | warn | Run B18 item 1: `addon.pokeSkipRunAlert` (default 10) pokes of this feed in a row stored nothing: refused before signing by the final-gas simulation (no gas; `TickMoved`, `PoolManagerUnlocked`, inside `minSpacing`; `lastDetail` names it), or included with no sample (`false` from a lost race, or a revert after the simulation; a receipt has no revert data; `lastReason` 0 or 1). Each retries at the next tick. A stored sample ends the run and resolves it. Replaces `skip-run:` and `reverted:`/`silent-noop:` for module `addon`. Round 8: deferrals count too (the head's tick more than `maxDevTicks` from the `refBlocks` median, `lastDetail` "deferred: ..."); the run ends when the feed is sampled inside its spacing by anyone. |
| `p9:monitor-error:quotes`, `p9:monitor-error:v4-pools:<manager>` | warn | Run B11 item 2: the registry's `QuoteAdmitted` stream or a PoolManager's `Initialize` stream failed this pass (e.g. `eth_getLogs` refused); the admitted-quote set or the v4 candidate set is stale until it recovers | Check RPC; it retries next pass. |
| `p9:unmarkable-pool:<token>:<holder>` | warn | Run B16 item 2(a) (Andrew round 7, AF-334: anyone can push an unmarked pool's dividends into the pool, where a v3 or CL pool strands them): a P9 dividend holder with code whose `token.markPool(holder)` reverts in an `eth_call` but which answers `factory()` with a non-zero address: a DEX pool the token cannot mark (its factory not on LineControl `dexFactories`, or not confirmed by it). Its dividends are **not** pushed, by the crank or the holder process (payload `token`, `holder`, `factory`, `markRevert`, `block`). Before every dividend push to a holder with code the keeper runs the same check: a markable pool is marked instead (planned as `markPool`, never paid), a contract that does not answer `factory()` (a wallet, a Safe) is paid. Resolves when the holder is checked again and is no longer such a pool | Tell M: if the factory should be listed, that is a Safe decision (`LineControl.addDexFactory`); the keeper never sends for it. Round 8 T8: only when `token0()`/`token1()` or `coins(0)`/`coins(1)` also names the token (a smart wallet that answers `factory()` is paid); resolved once the holder is excluded (marked by anyone) or its pending is under the floor. |
| `p9:ar-5:<target>` | warn | Run B13 item 5: AR-5 (PRD §15: Circle may blocklist any address; a blocked recipient's own payout reverts, nobody else's does; a blocklisted escrow cannot pay any lane, so its cranks revert inside `drawBudget`). The target's simulation reverted with the USDC blocklist revert (`Error("Blacklistable: account is blacklisted")`, bubbled raw by SafeERC20 through the Portal 9 call; the message alone on the `eth_call` fallback; **run B16 item 7:** also Arc's native USDC's `Error("Blocked address")`). Payload: `token`, `leg` (`burn`, `liquidity`, `dividend`, `creator`, `treasury`, `router:<leg>`), `target`, `from` (the escrow or the router), `to` (the recipient when known), `blocklisted` (which of them the quote's `isBlacklisted` confirms; null when the quote has no such read), `revert`, `retryBlock`. Nothing is sent for it; the target is held unsimulated for `AR5_HOLD_BLOCKS` (7,200, about an hour) and then tried once more (the same condition re-raises), so a blocklisted address costs one simulation an hour, not one per pass; the crank group's hold is in `p9_groups` (`AR-5: blocklisted (…)`), a holder's dividend job is deferred an hour. Resolves when a later simulation of the target proves | Nothing the keeper can do: the quote issuer decides. Tell M; for a blocklisted escrow the launch's lanes are frozen (every other launch is unaffected). Round 8 T8: also inside v4's `WrappedError` (`0x90bfb865`): Arc USDC's `Error("Blocked address")` from a v4 settle. |
| `p9:keeper-tx-stale`, `p9:keeper-pass-stale` | warn | No keeper transaction / finished pass within the policy ages | Sending and crank health. |

Holders, Portal 8, legacy and v3:

| Key | Sev. | Meaning | Action |
|---|---|---|---|
| `holders:scan:<source>`, `holders:read:<source>` | warn, event | A holder source scan or read failed; others continue | Logs. |
| `holders:rescan-added:<module>:<token>`, `holders:rescan-error:<module>` | warn | Run B16 item 6 (Andrew round 7: a silently truncated `eth_getLogs` answer lost holders for good; his test made 0 dividend pushes): the holder process's slow per-launch rescan (`module` `p9` or `p8`; one window of one launch's `Transfer` logs a tick, one address per request, from the launch's origin up to the regular scan's cursor, launch by launch, then over again; progress in `keeper_runtime` `holders:rescan:<module>`) found holders the regular scan never recorded: they are inserted (membership only grows; `pendingOf` decides any push) and named (payload `holders` (up to 20), `count`, `fromBlock`, `toBlock`). `rescan-error`: a rescan window failed (retried next tick; resolves on the next good window) | Inserted already; repeated `rescan-added` alerts point at the endpoint truncating answers: check `KEEPER_RPC_CAPS` and the provider. `rescan-error`: check RPC. Round 8 T7: each walk ends at the cursor seen when it began; the crank runs the `p9` rescan when it owns Portal 9 dividends. |
| `holders:no-sources` | warn, event | The holder service has zero sources | Check `holderFile`. |
| `p8:registry-gap` | warn | Portal 8 registry incomplete for 5 min | Logs. |
| `p8:threshold-missing:<quote>`, `p8:threshold:<token>:<field>`, `p8:stagnant:<token>:<field>`, `p8:read:<token>` | warn | Portal 8 monitor conditions | H12 decides who acts. |
| `p8:launch-unplanned:<token>` | warn | Run B13 item 2: with the P8 failover crank live (AF-25: `p8.yaml` `CRANK`, `send: true`, failover on, `send.json` `p8: true`), a Portal 8 launch the registry found has not been planned for a whole pass window (`p8PassWindowMs`: three rotations of one launch per tick, at least 10 min) since it was found or since the window began. Payload: `token`, `firstSeenAt`, `windowSince`, `passWindowMs`, `launches`. Resolves when the launch is planned, or when the window breaks (a closed gate, a stall, a module-gated P8 nonce, a stale record: nothing can be planned until it reopens). The preflight (`cutover-compare.ts preflight`) names the same launch in `missing` and says not stoppable | After the old keeper is stopped nothing else cranks that launch: check the crank's P8 job (`/status`, lanes, `wallet-low:*`); before, the preflight already refuses. |
| `legacy:balance:<emitter>`, `v3:balance:<emitter>` | warn | Ledger balance observations (total holdings, not certified collectable fees) | Informational. |

### A. Decisions recorded 2026-10-06h (M)

1. **O-15 (decided): keep signing P9 sends at `KEEPER_MAX_GAS`.** Arc charges gas used, not the limit. The Portal 9
   site's Arc-fork e2e test showed the bond refresh needs headroom: the bare estimate × 1.2 did not trigger it;
   estimate × 1.2 + 660k did (measured: bare estimate 389,233 and × 1.2 = 467,079 gave 0 `BondLevelUpdated`; 1,127,079 gave
   1; `argus-portal9-site-e2e/SESSION_LOG.md:295`; PRD invariant I-16: an oracle read that runs out of gas only skips the
   latch check, silently). "Charged on gas used" is the standard EVM rule (the soak's legacy transactions were charged
   on gas used, `soak/REPORT_2026-10-06.md` §2.1); it was not separately measured on an Arc receipt. The cost is the balance requirement: each lane must hold
   `KEEPER_MAX_GAS` × the signed price per P9 send (3,000,000 × 27.5 gwei = 0.0825 USDC at the measured market; 0.375
   USDC at a 125 gwei ceiling), plus its floor. `KEEPER_MAX_GAS` must cover the largest P9 action including that
   headroom; P9-H4 measures it on the real deployment. Code: `src/core/sender/index.ts:350,355,959`.
2. **Accepted as-is:**
   - **The 300-item burst drains in 79.1 s.** The ≤ 60 s target was a stretch (step 1: 159 s).
   - **Steady RSS above 300 MiB in chaos runs** (322 and 342 MiB; 353 at 150 launches; peak 379). The production host
     has 24 GB.
   - **Disk growth past the retention window: target ≤ 1 MiB/day not met.** The overnight soak `overnight-3b` (10.25 h,
     `--retention-days 0.25`) measured **+3.48 MB/day** after the 6 h window (`soak/REPORT_2026-10-06.md:413`;
     `report.json` `resources.retention.diskBytesPerDayAfterWindow` = 3,477,743 bytes/day, slope over 1,497 samples),
     about 3.3 MiB/day and 1.2 GiB/year (`AUDIT_STEP2_2026-10-06.md` §9, row "Disk past the retention window"). M's
     ruling (2026-10-07): missed, accepted for the handoff. Tightening retention (soak report item 10: archive or prune
     old `included` journal rows) is Potato's call.
   - **Higher average gas per action at 50 launches** (+22–51 %): more first-time storage writes. **Per-call cost is
     unchanged:** every action kind's minimum over the 8 step-3b runs equals step 3a's within 12 gas (0.03 %)
     (`AUDIT_STEP2_2026-10-06.md` §9, row "Gas per action").
   - **The 4th P9 reorg recovery of one subject within an hour is refused with a critical `p9-reorg-loop:*`; for kind
     `discovery` this stops P9 discovery, planning and sending for every launch (monitors and settlement of in-flight sends continue).** By design (the reorg-loop guard, H22); the full chaos pass hit it with four
     injected reorgs in 3 min. The alert could outlive its cause (finding H-2, §B; fixed 2026-10-07).
3. **Facts from Potato (2026-10-06):** the production RPC is QuickNode (Enterprise plan); the host is Railway with ample
   memory (24 GB).

### B. Findings from writing this checklist (2026-10-06h; docs-only round, no code changed)

- **H-1 (Low, FIXED 2026-10-07, see below): a Telegram `webhookFile` without `chatId` passes every startup check and then delivers nothing,
  with `/healthz` staying green.** `webhook()` (`src/core/supervisor/config.ts`) validates `kind` and `url` only, and
  `deliverAlerts` throws `Telegram chat id required` before it records a channel failure
  (`src/core/alerts/engine.ts:92`), so G-7's `alert-delivery-failing` never trips and G-8's "a sending crank needs a
  webhook" is satisfied. Mitigation now: the 1.5 test command refuses such a file. Fix (code, later): validate
  `chatId` in `webhook()` at startup.
- **H-2 (Low, FIXED 2026-10-07, see below): a `p9-reorg-loop:*` alert can outlive its cause.** It is resolved only when a later recovery of
  the same subject is admitted (`src/modules/p9/reorg.ts:67`); `settleRetiredReorgAlerts` covers only de-configured
  factories. After the operator removes a divergent endpoint, the anchor can already be canonical, no recovery runs,
  and the critical alert keeps re-sending (15 min, 1 h, 4 h, daily) while P9 works. No operator command clears it.
  Fix (code, later): resolve it after the subject's next successful scan, as `settleReorgAlert` does for `p9-reorg:*`.
- **Doc correction: `/status` does not show the RPC probe results.** §0 item 6 and `config/keeper.env.example` said it
  did; only the `rpc probe` log lines carry them (`status()` has no RPC field; `pool.snapshot()` is read only by the
  `rpc:simulate-unsupported` alert). Both corrected. Showing them in `/status` would be a code change.
- **Doc correction: H23's restart window.** The 2-minute crash-loop rule applies only from the 3rd crank start within 5
  min; a single restart is red only until the run loop and first observations. Corrected in H23 and step 4.
- **No operator script has `--help`** (FIXED 2026-10-07: every script the checklist names answers it). `lane-resume.ts` and `registry-quarantine.ts` reject unknown options
  (`Unknown option '--help'`); their usage is in the file header and this checklist. Each was verified offline through
  its read-only mode instead (§C).
- **`finality-probe.ts` prints the full endpoint URL (with any token) on stdout and in its JSON.** Noted in step 2;
  keep both private. **Fixed 2026-10-16 (AF-26):** URLs from `KEEPER_RPC_URLS` only, never argv, never printed.

#### B.1 Hand-off fixes (2026-10-07, branch `codex/argus-gk5-handoff-fixes`)

No change to send, nonce, journal, lease or planner logic. One migration (`019.sql`, a new table only).

- **H-1 fixed.** `validateWebhook()` (`src/core/supervisor/config.ts`) checks every field delivery needs, at crank
  startup (`webhook()`, before any RPC call) and in `handoff-check.ts`: Telegram `url` https with path
  `/bot<token>/sendMessage`, `chatId` required (non-zero integer as string or number, or `@channelname`); Discord `url`
  https with path `/api/webhooks/<id>/<token>`, no `chatId`; unknown fields refused; credentials in the URL refused.
  The refusal is an `OperatorConfigError` whose message names the field and never the URL; a JSON syntax error in the
  file (whose message would quote the bot token) is replaced by `webhook file is not valid JSON`. Hosts are not
  pinned (a self-hosted Bot API server or proxy keeps working).
- **H-2 fixed.** "Gone" is defined from the guard: `settleReorgAlert` (called only after the subject's scan read its
  anchor as canonical and completed; a refused recovery throws before it) now also resolves `p9-reorg-loop:<id>` when
  `reorgRecoveryRefused` is false, i.e. fewer than 3 admitted recoveries remain in the 60-min window, with the same
  delivered-or-visible-15-min rule as `p9-reorg:*`. While the window is full the alert stays, so a flapping endpoint
  pair cannot resolve and re-announce it every pass; after the cause is gone it lives at most until the window drains
  (≤ 60 min). The guard's own state is never written. Operator command `scripts/reorg-alert-clear.ts` (`--list`,
  `--key … --operator … --reason …`, `--audit`) resolves one alert after review and appends an `operator_audit` row
  in the same transaction (`migrations/019.sql`; triggers refuse UPDATE and DELETE).
- **Volume bootstrap (new, step 0).** `KEEPER_BOOTSTRAP` present (any value) → `service.ts`, after the UID drop and
  before reading `operations.json`, forces `KEEPER_SEND=0`, spawns nothing, opens no store and logs what is missing
  (`src/core/supervisor/bootstrap.ts`); `loadConfig` refuses while the variable is present, so crank and holder cannot
  start in that mode. Replaces the `sleep infinity` workaround.
- **`--help`** on `handoff-check`, `probe`, `finality-probe`, `lane-resume`, `registry-quarantine`, and the new
  `reorg-alert-clear`, `store-backup`, `store-restore` (`scripts/help.ts`, checked before any other work).
- **F-5 fixed.** `scripts/store-backup.ts` (online, `VACUUM INTO`) and `scripts/store-restore.ts` (offline, step 5).
  `inspectStore` reports an `integrity_check` that itself fails with SQLITE_CORRUPT as a failed check (found by the
  damaged-backup test).
- **Dockerfiles** (`deploy/Dockerfile`, `deploy/Dockerfile.railway`) copy `help.ts` and the three new scripts; a test
  pins that every script they copy exists and that every `--help` script is copied. **CI** `image` job: `--help`
  inside the image, an online backup and `--verify` on the throwaway volume, and bootstrap mode staying up with no
  crank (all unexercised: CI has never run, §1.6).
- **Tests:** `test/handoff-fixes.test.ts` (19). Migration-count pins 18 → 19 in `store.test.ts` and
  `audit/step3a.test.ts`. Every new guard was mutation-checked: 24 mutations before review, 8 after round 1, 5 after round 2; all killed but
  one, the post-restore "result equals the verified backup" check, which the round-2 `VACUUM INTO` copy makes
  unreachable without fault injection (kept as defence in depth).
- **Not verified:** anything on Railway (`railway ssh`, the bootstrap on a real volume, copying a backup out).

**Adversarial review round 1** (fresh agent, read-only; 1 High, 3 Medium, 7 Low): all High and Medium fixed, six Lows fixed, one logged.
- **High, fixed:** the bootstrap report logged the *value* of every path variable, so a password pasted into
  `KEEPER_PASSWORD_FILE` or a key into `KEEPER_KEYSTORES` would land in the Railway logs (reproduced). Now only a value
  shaped like a plain absolute path (no 32-hex run) is logged or touched; anything else is `invalid` with the value
  withheld, and raw-key variables are reported by name only (`rawKeyProblems`).
- **Medium, fixed:** (M1) a failed `VACUUM INTO` left its full-size partial on `/state` (disk-full would then stop the
  crank): removed on any failure, per-process partial name, free-space precondition. (M2) restore accepted any intact
  SQLite file, e.g. an empty one: it must now be a keeper store (core tables, ≥ 1 migration) and match `KEEPER_CHAIN_ID`.
  (M3) a destroyed current store made restore impossible: explicit refusal, `--target-unreadable` in bootstrap mode only.
- **Low, fixed:** (L1) a same-second restore could overwrite the first restore's aside copy: refused. (L2)
  `inspectStore`/`--verify` and the liveness read open read-only. (L3) a root restore keeps the old store's owner.
  (L4) the clear command's wording: a live loop re-raises on the subject's next scan (holders: up to ~10 min away).
  (L5) Discord `/api/v10/webhooks/…` and a trailing slash or lower-case `sendmessage` on Telegram are accepted. (L6) CI:
  no `docker | grep -q` under `pipefail`; the bootstrap container is removed in the `always()` step.
- **Low, logged (L7):** `service.ts` checks `KEEPER_DB_PATH` and refuses a symlinked or non-file SQLite path before the
  bootstrap branch, so bootstrap cannot be used to repair those two states (fix them with a one-off shell or a fresh
  volume). Left as is: those checks protect the root-owned chown step that runs before the UID drop.

**Adversarial review round 2** (fresh agent, read-only; 0 High, 2 Medium, 5 Low): both Mediums fixed, four Lows fixed, one logged.
- **Medium, fixed:** (M-A) restore verified the backup through SQLite (main file plus its `-wal`) but byte-copied the
  main file only, and the after-check accepted an empty database: rolling back from a killed keeper's moved-aside
  store restored an empty store (reproduced). Now the copy is `VACUUM INTO` from the verified backup, and the result
  must match it (tables, migrations, chain ids). (M-B) `--target-unreadable` did not cover a store that opens but is
  corrupt (the liveness queries threw a bare SQLite error): every liveness read is now inside the refusal that names
  the flag, and the flag skips the whole check.
- **Low, fixed:** (L-1) `--target-unreadable` checks the shell, not the service: said so in `--help` and step 5.
  (L-2) a keystore path with a 40-hex address (`UTC--…--<address>`, `0x<address>`) was reported as a possible secret:
  allowed. (L-3) a failed final rename left no store (a later start creates an empty one): the old store is put back.
  (L-5) step 0.5 now says to remove the signer variables for the SEND=0 run; the §B.1 test count is corrected.
- **Low, logged (L-4):** the chain-id check passes when the backup's journal and leases are empty (nothing names a
  chain). Matches the documented wording; such a store holds no sending history to confuse.

#### B.2 Cutover runbook (2026-10-07, branch `codex/argus-gk5-handoff-fixes`)

M's direction: run only the Global Keeper once it is proven to work as intended. Procedure: `docs/CUTOVER_RUNBOOK.md`
(shadow at `KEEPER_SEND=0` beside the old Railway keeper, cutover, 24–72 h acceptance, rollback, Portal 9). Inputs:
§D rows C1–C3.

- **`scripts/cutover-compare.ts`** (`src/core/cutover/`), read-only (no key, no signing, store opened read-only, RPC
  read methods only):
  - `shadow` lists the old keeper's transactions in a window by nonce, so reverted and no-op sends are included and an
    inconsistent endpoint gives "incomplete", not a short list. It splits them into P6/P7 and P8 duties (direct
    calls or Multicall3-style aggregates) and compares the P6/P7 ones with what the GK planned. The categories are
    matched, missed, withheld, extra, unclassified, notCompared, noop, reverted and uncovered.
  - `acceptance` reports five criteria from the store: backlog, duplicate and no-op sends, wedged lanes, alerts, and
    gas per duty against the shadow's old-keeper baseline.
  - `inflight` is for the rollback.
  - Exit codes: 0, 1 error, 2 differences, 3 incomplete.
- **Migration 020** (new tables and triggers only; no planner, sender, journal or lease code changed):
  - `target_history`: one row per planner target with open, last read, max value, close, and the price gate's
    refusal. A SEND=0 target row vanishes once the old keeper serves it, so without this record "what did the GK
    plan" could not be answered later.
  - `crank_uptime`: the crank's running intervals, from its heartbeats.
  - Both are pruned with the journal retention window.
- **`src/modules/p8/operations.ts`**: the P8 snapshot no longer sets `targetsKnown: false`. P8 has no target queue,
  and that value fired a `targets-stale:<P8 portal>` warn on every alert pass (round 2, H1).
- **Tests:** `test/cutover.test.ts` (29), on fixture `test/fixtures/cutover-shadow.json` (generator
  `make-cutover-shadow.ts`) and a real `RpcPool` over a fake transport. Migration-count pins went from 19 to 20.
  Mutation check: 94 mutants, 91 killed. The 3 survivors are equivalent, each masked by an invariant or a prior guard.
- **Not verified:** Railway; the old keeper's real wallets, code and call shapes (anything outside the decoded set
  shows as `unclassified`); whether QuickNode serves historical state (`eth_getTransactionCount` at past blocks).

**Adversarial review round 1** (fresh agent, read-only): 0 High, 6 Medium, 4 Low, 1 informational. All Mediums
fixed, the Lows fixed (L8 in part).
- **M1:** a quarantined launch's open target gave a false match. Now judged at the send's time and reported
  missed.
- **M2:** crank downtime inside a window was not detected. Fixed by `crank_uptime`.
- **M3:** the duplicate rule failed legitimate repeats in the stable-id modules (P8, P9, holders, top-ups).
- **M4:** gas kinds missing from the baseline nulled the gas criterion.
- **M5:** the alert engine's `condition:*` timers counted as alerts.
- **M6:** the runbook omitted that P8 dividend claims come from the holder process.
- **Lows:** no-op sends biased the gas baseline; extras appeared at the window edges; the disjointness check could
  pass vacuously; the list of expected shadow alerts was incomplete.

**Adversarial review round 2** (fresh agent, read-only): 1 High, 2 Medium, 6 Low. High and Mediums fixed, five Lows
fixed, one logged.
- **H1:** `alerts-quiet` could never pass with P8 enabled (reproduced): the P8 snapshot fix above.
- **M2:** the duplicate query was quadratic (33 s at 4,000 rows). It is now one linear pass, 109 ms at 20,000 rows
  (pinned by a test). Rollback uses the new `inflight` mode.
- **M3:** a target the price gate was holding back counted as matched. It is now `withheld`, a difference. The
  runbook says the sending path is first exercised by the real sends.
- **Lows fixed:**
  - Crank uptime now splits on a new pid and gives the last beat a 30 s grace. Gaps are listed, and restarts are
    counted as the evidence for H10. A gap over 10 min, or any duty inside a gap, makes the run incomplete.
  - A no-op no longer serves a GK target.
  - The backlog and wedge criteria read alerts uncapped.
  - Sends older than 24 h that were never costed are listed under `neverCosted` instead of holding the gas
    criterion at null.
  - The runbook says the holder path also needs `p8LiveGate`.
- **Low logged (R2-L6):** `migrations/020.sql` changed between the checkpoint `a3905498` and the round-1 fix, so a
  store that ran the checkpoint would refuse to open. No persistent store did: the soak branch `codex/argus-gk5`
  stops at migration 018.

### C. Commands named in this checklist, verified offline (2026-10-06h, Node 24.21.0)

Run in a scratch directory against a scratch store and synthetic config (`$H`), with no Arc contact; the probes ran
against a local anvil started with `--chain-id 5042`. Full transcript: `docs/HANDOFF_COMMANDS_2026-10-06h.md`.

| Command | Offline mode used | Result |
|---|---|---|
| `node scripts/handoff-check.ts` | its normal mode (offline by design), SEND=0 config | `{"chainId":5042,"endpoints":2,"modules":["p6p7"],"wallets":{"crank":0,"holder":0,"hub":0},"send":false}`, exit 0. With `KEEPER_SEND=1`: `handoff check failed: Error; inspect host config locally`, exit 1. *Note (run B10, 2026-10-21): since run B9 item 1 that line is `handoff check failed: SendNotOffError: first host run must use KEEPER_SEND=0: KEEPER_SEND is 1 (…); inspect host config locally` (step 3.2).* |
| `node scripts/probe.ts --blocks N` | `KEEPER_RPC_URLS` = local anvil (chain 5042) | exit 0; `outcome active`, `chainId 5042`, caps `logsMaxRange 10000`, `logsMaxTopics 32`, `logsMaxAddresses 100`, `historyDepth "full"`, `batchMax 50`, `simulate "supported"`, `finalized true`, `incomplete []`. |
| same | anvil behind a proxy answering -32601 to `eth_simulateV1` | exit 0; `simulate "unsupported"`; snapshot `unsupported: ["eth_simulateV1"]`. |
| same | `KEEPER_RPC_URLS=http://127.0.0.1:9` (nothing listening) | exit 1; `AllEndpointsFailed: start: no endpoint is active on chain 5042`. |
| `node scripts/finality-probe.ts OUT URL` | local anvil, `SAMPLES=2 SPACING_MS=500` | exit 0; `http://127.0.0.1:… chain=0x13b2 safe-gaps=[32,32] finalized-gaps=[34,35]` (anvil's own tag lag). |
| `node scripts/lane-resume.ts --wallet 0x… --status` | scratch store | `[]`, exit 0. |
| `… --fill-gap 7 --operator … --reason …` | scratch store, no alert firing | `lane-resume failed: no nonce-gap alert is firing for this wallet at nonce 7; nothing to fill`, exit 1. |
| `… --cancel 1 --operator …` | scratch store | `lane-resume failed: no pending request 1 for this wallet`, exit 1. |
| `… --ack-nonce 7 --operator … --reason …` | scratch store, no alert firing | `lane-resume failed: no second-sender alert is firing for this wallet on this chain; nothing to resume`, exit 1. |
| `… --ack-nonce 7 --fill-gap 7 …` | scratch store | `lane-resume failed: give --ack-nonce (resume) or --fill-gap (nonce gap), not both`, exit 1. |
| `node scripts/registry-quarantine.ts --list`, `--module p9 --list` | scratch store | `{"quarantined":[],"pendingClears":[]}`, exit 0. |
| `… --module p9 --token 0x… --status` | scratch store | `{"quarantine":[],"requests":[]}`, exit 0. |
| `… --module p9 --token 0x… --operator … --reason …` | scratch store | `registry-quarantine failed: 0x…: this launch is not quarantined; nothing to clear`, exit 1. |
| `… --module p9 --all --operator … --reason …` | scratch store | `registry-quarantine failed: no quarantined p9 launch`, exit 1. |
| `/healthz`, `/status` (`curl` with bearer; `node -e fetch` in the image) | `src/processes/api.ts` alone on the scratch store | `/healthz` `503 {"healthy":false,"unhealthy":["heartbeat:keeper-crank","observations-stale"],…}`; `/status` 200; no token: `401 {"error":"unauthorized"}`. |
| Telegram test (1.5) | webhook file pointing at a local fake Telegram | `telegram ok`; a file without `chatId` throws `webhook file: kind telegram and chatId required`. |
| `cast wallet new`, `cast nonce`, `cast block` | `--help` (Foundry 1.7.1) | all exist (`cast nonce` takes `-B/--block`, `-r/--rpc-url`; `cast block` takes `-f/--field`, `-r/--rpc-url`). |
| Railway CLI (`railway ssh`), Railway dashboard settings | — | **not verified**: the Railway CLI is not installed here and no Railway deployment exists. |
| **Added 2026-10-07** (transcript: `docs/HANDOFF_COMMANDS_2026-10-07.md`) | | |
| `node scripts/handoff-check.ts` | webhook file without `chatId` | `handoff check failed: OperatorConfigError: webhook file: telegram requires chatId (…); inspect host config locally`, exit 1. With `chatId`: the JSON line, exit 0; also with `KEEPER_BOOTSTRAP=1` in the shell. |
| `node scripts/<each script>.ts --help` | all eight scripts | usage on stdout, exit 0, no file written (also pinned by `test/handoff-fixes.test.ts`). |
| `node scripts/reorg-alert-clear.ts --list`, `--key … --operator … --reason …`, `--audit` | scratch store, one synthetic firing loop alert | listed with guard state; a reason under 8 characters refused (exit 1); cleared with `auditId` 1; the audit line printed. |
| `node scripts/store-backup.ts --out …`; `store-restore.ts --verify …`, `--from …` | scratch store | backup `integrity: ok`, 19 migrations; verify `keeperStore: true`; `--target-unreadable` without `KEEPER_BOOTSTRAP` refused; restore moved the store and its `-wal`/`-shm` aside, exit 0. |
| Bootstrap mode | child-process harness of `runBootstrap` (`test/handoff-fixes.test.ts`) | stays up, reports missing items, flips to ready once files are placed, never prints key, password, bot-token or RPC-token sentinels, writes nothing, exits 0 on SIGTERM. **Not run inside the image or on Railway.** |
| **Added 2026-10-07 (cutover)** | | |
| `node scripts/cutover-compare.ts shadow --wallets … --from-block 1 --to-block 3` | scratch store, local anvil (chain 5042, empty blocks, nothing signed), the real `RpcPool` | exit 3 in 0.19 s: `registry is not complete` (correct for an empty store; the 2-s window's crank gap is only listed, since it is under 10 min with no duty in it); `wallets[].startNonce = endNonce = 0`; store SHA-256 unchanged. Every category and exit code on the fixture: `test/cutover.test.ts`. |
| `node scripts/cutover-compare.ts acceptance --since …`, `inflight`, `--help` | scratch store | acceptance exit 2 on an empty store (`alerts-quiet` false: no heartbeats); `inflight` exit 0 with `[]`; `--help` exit 0. A malformed `--wallets` is refused with exit 1. |

### D. Row resolution: every POTATO INPUT row to its exact config or env name

| Row | Exact name(s) | State 2026-10-06h |
|---|---|---|
| H1 | Railway service, one replica; volume at `/state`; `KEEPER_DB_PATH=/state/keeper.sqlite` | **Host chosen and sizing resolved (Railway, 24 GB).** Project and volume creation remain Potato's. |
| H2 | `KEEPER_KEYSTORES`, `KEEPER_HOLDER_KEYSTORES`; `operations.json` `wallets[]` (`address`, `role`, `gasFloorWei`; run B18: `addon.keeper` a dedicated key, role `addon`) | open (`cast wallet new <dir> <name>` per lane) |
| H3 | `KEEPER_PASSWORD_FILE`, `KEEPER_HOLDER_PASSWORD_FILE` | open |
| H4 | `KEEPER_RPC_URLS` (QuickNode first); optionally `KEEPER_RPC_CAPS` | **Provider chosen: QuickNode Enterprise.** Still needs Potato's probe run (step 2). |
| H5 | `KEEPER_RPC_SEND_URLS` | open |
| H6 | `KEEPER_MAX_GAS`, `KEEPER_MAX_GAS_PRICE_WEI` | open values; O-15 decided (sign P9 at `KEEPER_MAX_GAS`) |
| H7 | `operations.json` `webhookFile` → `{"kind":"telegram","url":…,"chatId":…}` | open |
| H8 | `portal9-deploy-config.json` `keeper` (contracts repo), from a `KEEPER_KEYSTORES` address | open (needs H2) |
| H9 | none (procedure): no legacy key in `KEEPER_KEYSTORES`; stop the legacy key, then start the lane | open (M) |
| H10 | `KEEPER_SEND=0` and `send.json` `"send": false` for 72 h | open |
| H11 | none: the p6p7 module takes no params (`src/processes/crank.ts:71-72` refuses any). A converter other than the implemented one is a code change. | open (team answer) |
| H12 | `KEEPER_MODULES_DIR/p8.yaml` (`mode`, `send`, `params.portal`, `params.fromBlock`, `params.thresholds`, `params.failover.{enabled,teamDecision,floors}`) and `send.json` `modules.p8`. **Needed even with `mode: OFF`** (2026-10-13, R2-K-3): `params.portal` and `params.fromBlock` let the C9 watch discover Portal 8 pools; without them `c9:p8-unwatched` (critical) | **Decided (AF-25, M 2026-10-16):** the GK's P8 failover crank is on at cutover, preflight first (runbook §B step 0). Values (floors, the old keeper's wallets) still Potato's. **Run B13 (2026-10-26), Portal 8 dividend pushes (`claimDividendsFor`): the old keeper keeps pushing them after the crank cutover** (M's decision, following Andrew's O1): the crank cutover (AF-25) is unaffected; the holder path takes them over only once its Portal 8 holder census (run B13 item 3, `/status` `p8Holders`) exists and is proved: `holderFile` `p8: true` with `send.json` `modules.holders: true` only after `p8Holders.behind` is 0 and `caughtUp` equals `launches` through a full day, and a 24 h window of the old keeper's `claimDividendsFor` recipients (its sends, `cutover-compare.ts shadow`) is within the keeper's `holders` rows for those tokens. ~~Until then `holderFile` may carry `p8: true` with `modules.holders: false` (the census runs, nothing pushes), or no P8 entry~~ **Run B14 item 2 (2026-10-26):** until then `holderFile` carries `p8: "census"` (the census runs and `/status` `p8Holders` reports it with `mode: "census"`; no Portal 8 dividend push is ever planned or sent, whatever `send.json` says, so the proof runs on a host whose Portal 9 holder pushes are on), or no P8 entry; `p8: true` keeps its meaning (census and pushes); the proof's third part is now the first pushes themselves (runbook §0 item 5) |
| H13 | none (measured): `eth_createAccessList` on the send/read endpoints; only the first send answers it (SEND=0 never calls it, nor does the probe) | open (measurement) |
| H14 | none (measured): the `pending` tag on the endpoints; only the first send answers it | open (measurement) |
| H15 | none (code): legacy type-0 transactions | open (measurement) |
| H16 | none (code constant `bumpPct` 115, `src/core/sender/index.ts:129`) | open (measurement) |
| H18 | none (measured): `historyDepth` and `logsMaxRange` in step 2; `/status` `portals[].registrySeen` vs `registryExpected` | open (measurement on QuickNode) |
| H20 | `KEEPER_RPC_CAPS=rpc.mainnet.arc.io=topics:N` only if the re-measure shows a cap below the probe's | open (measurement; that public endpoint only) |
| H23 | external: `GET /healthz` with the `apiTokenFile` bearer | open (step 4); **required before `KEEPER_SEND=1` (AF-238, M 2026-10-26; run B14)** |
| P9-H1 | `KEEPER_MODULES_DIR/p9.yaml` `params.{portal,executor,router,creatorRegistry,desk,lineControl,quoteRegistry,deploymentBlock,floorRaw}` (optional `creatorEpochPage`, `dexFactories[{address,kind,fromBlock}]`); `operations.json` `p9MonitorFile` | open |
| P9-H4 | `KEEPER_MAX_GAS` (must cover the measured worst P9 action plus bond-refresh headroom) | open (measurement) |
| P9-H5 | none: `abi/p9/` vendored by run B7 at contracts **`45f3f996`** (run A5c build). The deploy must use that commit's build; if it deploys a later commit (`$AUDIT`), re-vendor first: `node scripts/vendor-p9.ts <contracts repo> <its contracts-portal9/out> $AUDIT`, then `npm test` | **closed** (run B7; recorded run B8) |
| C1 | **The old keeper's wallet addresses** (every address its Railway service sends from, Portals 6/7/8): `cutover-compare.ts shadow --wallets 0x…,0x…`; also the §0 item 4 disjointness check in `docs/CUTOVER_RUNBOOK.md` | open (Potato; added 2026-10-07) |
| C2 | **The old keeper's Railway service name** (and any cron schedule on it): the service stopped in runbook §B step 1 and restarted in §D step 4 | open (Potato; added 2026-10-07) |
| C3 | ~~**The shadow-period length, open (Potato with M).** Two figures stand: **72 h** (H10: the SEND=0 run "with persistent restarts", because restarts are what a shorter run does not test) and **24 h** (runbook §A.1: one full P6/P7 census per 24 h, and every hour of the day once). If 72 h stands: three clean 24 h comparison windows with at least one GK restart. This file and the runbook defer to C3~~ **Ruled (M, 2026-10-07; recorded run B13, 2026-10-26): 72 h, run as three 24 h comparison windows (`cutover-compare.ts shadow`, runbook §A.2), all three passing, with at least one keeper restart (a redeploy) inside them.** Source: contracts `docs/portal9/DECISIONS_REGISTER.md` DR-OPS-20 item 1 and DR-OPS-21 (read with `git -C`, `cc6a2b41`). A restart outside the windows does not count (DR-OPS-21) | **ruled** (M, 2026-10-07; this file and the runbook §A.1 said "open" until run B13) |


## 0. Reconciliation against the code (2026-10-06, branch `codex/argus-gk5`)

Every numbered row below was re-checked against the code on this branch. Population: **27 rows** (H1–H22 and
P9-H1–P9-H5), counted from this file's tables. Each row gets exactly one class:

- **DONE**: implemented and tested here. File:line and the proving test are cited.
- **POTATO INPUT**: a real external blank (host, keys, RPC, Telegram, addresses, cutover, live runs, the team's
  answers). No code can fill it.
- **ENGINEERING GAP**: code still owed.

| Class | At session start | After this session | Rows now |
|---|---|---|---|
| DONE | 5 | 6 | H17, H19, H21, H22, P9-H2, P9-H3 |
| POTATO INPUT | 21 | 21 | H1–H16, H18, H20, P9-H1, P9-H4, P9-H5 |
| ENGINEERING GAP | 1 | 0 | none: H22(c), a replaced **P9** launch, closed 2026-10-06c under M's ruling (§6) |

2026-10-06e: H23 was added (POTATO INPUT, audit step 2). The population is now **28 rows**, of which 22 are POTATO INPUT. The table above is the 2026-10-06 count.

2026-10-06f: H24 was added (DONE, audit step 3a: the nonce-gap operator path). The population is now **29 rows**: 7 DONE, 22 POTATO INPUT, 0 ENGINEERING GAP.

2026-10-06g (audit step 3b): no rows added or reclassified; operator changes are in item 6 below.

2026-10-06h (hand-off pack): no rows added or reclassified (still 7 DONE, 22 POTATO INPUT, 0 ENGINEERING GAP). Two
POTATO INPUT rows are narrowed by decisions: **H4**, the provider is chosen (QuickNode Enterprise) and only Potato's probe
run remains; **H1**, the host is chosen and sizing is resolved (Railway, 24 GB), and only the project and volume remain.
Every POTATO INPUT row is mapped to its exact config or env name in the checklist's §D. O-15 is decided (checklist §A).

2026-10-07 (cutover runbook): rows **C1–C3** added, all POTATO INPUT (the old keeper's wallet addresses, its Railway
service name, the shadow-period length; checklist §D, `docs/CUTOVER_RUNBOOK.md`). The population is now **32 rows**:
7 DONE, 25 POTATO INPUT, 0 ENGINEERING GAP. H9 (cutover order) and H10 (the SEND=0 run) now have a procedure
(runbook §B and §A); both stay POTATO INPUT until run.

Run B8 (2026-10-21): **P9-H5** moves from POTATO INPUT to DONE (run B7 vendored `abi/p9/` at contracts `45f3f996`).
Of the 32 rows counted above: 8 DONE, 24 POTATO INPUT, 0 ENGINEERING GAP.

**M's rulings (2026-10-06, recorded 2026-10-06b):**
1. **H22a.** When a reorg replaces or removes a P6/P7 launch, the keeper does **not** delete that launch's state. It
   quarantines that one launch: no new targets and no sends for it. It raises a critical alert naming the launch, the
   index and both hashes, and keeps cranking every other launch. An operator clears the quarantine with a keyless CLI
   in the style of `scripts/lane-resume.ts`. Implemented as `scripts/registry-quarantine.ts` (§6, H22).
2. **H14.** The resume path keeps its best-effort behaviour when the endpoint does not serve the `pending` tag. The
   logged Low (a capability flag, and deferring on transient errors) is implemented **once H14 is measured on
   Potato's endpoint**, not before.
3. **Docker.** M restarted Docker Desktop for the 2026-10-06b run. The engine still answered HTTP 500 on `/version`
   in both contexts (13:44Z), so the image build and the in-container handoff-check remain unverified.
   2026-10-06c: still HTTP 500 at 15:03Z. The check moved to CI instead (ruling 5 below).

**M's rulings (2026-10-06c, recorded 2026-10-06c):**
1. **H22c.** H22a's quarantine extends to Portal 9. When the canonical chain replaces or removes a persisted P9
   launch, that one launch is quarantined: no discovery-driven work, targets, monitor-derived actions or sends for
   it, and nothing deleted. A critical alert names the portal, index, token and the old and new record hashes, and
   P9 discovery and every other P9 launch keep running. The same high-water rule applies: a read older than the
   recorded high-water never quarantines, revives or clears. The keyless clear covers P9 with the same
   durable-request pattern, applied only when the launch is live at its index again. Implemented (§6, H22).
2. **"Both hashes"** means the keccak-256 of the old and new launch records. Accepted as implemented.
3. **Finalized-block pin.** Built only after Potato's paid endpoint is measured; it stays a recommendation (§6, H22).
4. **Bulk clear.** `scripts/registry-quarantine.ts` takes `--all [--portal 0x…]` or several `--token` flags and files
   one durable request per launch, so the tail still verifies each one individually. It never makes a blanket state
   change. Implemented (§6, H22).
5. **Docker.** Because the Mac's engine answers HTTP 500, a CI job builds the Railway image and runs the offline
   handoff-check inside it (`.github/workflows/keeper.yml`, job `image`). It had not run on GitHub when written.

**M's rulings (2026-10-06d, recorded 2026-10-06d):**
1. **Q1, a P9 launch whose record changed under the same token at the same index.** It clears by token, but only
   with an explicit acknowledgment: `node scripts/registry-quarantine.ts --module p9 --token 0x… --operator NAME
   --reason "…" --ack-record-change`. Without the flag the request is refused at filing and the error prints both
   records and both hashes. The acknowledgment is bound to the keccak-256 of the new record the operator was shown
   (`registry_quarantine_clears.ack_record_hash`, `migrations/016.sql`). The crank applies it only if that exact record
   is still canonical and recorded at the index; otherwise it refuses with both records. The flag is refused for
   P6/P7, at any other index, for a launch whose record did not change in place, and in bulk (`--all` skips such a
   launch and reports both records; a `--token` list containing one is refused whole). An unacknowledged request
   that reaches the crank (one filed before 016, for example) is refused with both records. Tests:
   `test/h22c-p9-quarantine.test.ts` "Q1: …" (2), plus the migration count in `test/store.test.ts`. Verified live on
   anvil by the soak harness (`soak/`, scenario `reorg-registry-record-change-q1`).
2. **Q2, operator scripts in the image.** Approved as built on 2026-10-06c: both images ship `scripts/handoff-check.ts`,
   `lane-resume.ts`, `registry-quarantine.ts`, `probe.ts` and `finality-probe.ts`. The soak's Docker runtime runs
   them with `docker exec` (unrun here: the engine still answers HTTP 500).
3. **Soak harness (audit step 1).** `keeper/soak/` is test infrastructure only and is wired into no production
   config. Results: `soak/REPORT_2026-10-06.md`. It ran a 2 h soak with 1,964 sends, 0 duplicates and 0 lost, plus
   two chaos passes, on a local anvil with mocks; the Docker/Railway container was not run (engine HTTP 500).
   **Findings handed to step 2 (the adversarial audit), none fixed here:**
   - **H1:** an included transaction later orphaned wedges its lane: `#resolveNonce` has no `latest < nonce` branch,
     and the work it targeted is stranded.
   - **M1:** crash recovery is bounded by the 60 s lease TTL.
   - **M2:** throughput is one send per pass, with a pass of about 55 + N serial RPC round trips.
   - **M3:** a half-flaky preferred endpoint stalls sending.
   - **M4:** `assertWallets` makes O(N) calls per pass.
   - **L1–L5:** see the report.
4. **Adversarial audit (audit step 2, 2026-10-06e).** `AUDIT_STEP2_2026-10-06.md`. Eight round-1 auditors, then four
   round-2 challengers. Result: **5 High, 19 Medium, 51 Low, 1 hand-off (H23)**. There are 47 skipped repro tests
   under `test/audit/`, run with `AUDIT_RUN=1`. Nothing in `src/` changed. Step 3 fixes in the order of that file's §5.
   - **H1 on Arc:** a lagging or load-balanced backend cannot produce it (lag yields a stale count or a null receipt,
     never a non-canonical receipt). Only a divergent endpoint can, so it is rated M on Arc and H on a chain that
     reorgs. It is still first in the fix order, because the wedge is permanent and has no operator path.
   - **The Highs:**
     - **B-1:** a lapsed lease halts lanes until a restart. About 60 s of hanging RPC is enough; one call was measured at 63.5 s against a 60 s TTL.
     - **C-1:** one launch naming a keeper wallet as payee, which is permissionless, stops all P9 planning.
     - **C-2:** dirty-queue starvation.
     - **G-1:** event alerts re-sent every 15 min forever.
     - **G-4** (was soak L1): `/healthz` is 200 through a crank crash loop.
   - **K-1 (Low), for H6:** set `KEEPER_MAX_GAS_PRICE_WEI` to about 3–5× the measured market price. The example's 200 gwei
     is 8× the measured 25 gwei, and a single endpoint's `eth_gasPrice` can move the signed price anywhere up to the
     ceiling. *Note (run B10, 2026-10-21): the example is 125 gwei since run B8 item 6 (`e7b92200`); 1.4 has the range.*
5. **Audit step 3a (2026-10-06f): phases 1 and 2 of the step-2 fix plan.** Commits `93e7e8ad`, `6bb810b3`,
   `ae321c8a`, `e0a98a97`, plus `d7633171` (F-4: crank and api opening the store together no longer race to apply a
   new migration; the soak hit it on the upgrade to 017). All 5 Highs and every phase 1–2 Medium are fixed; 35 of the 47 step-2 repros are
   un-skipped and pass. The other 12 (A-3, C-4 ×2, D-1/2/3/4/6/7, F-1/2, K-1) are step 3b. Status per finding:
   `AUDIT_STEP2_2026-10-06.md` §8. **What changes for whoever runs it:**
   - **A webhook is required to send (G-8).** A crank with `KEEPER_SEND=1` refuses to start without `webhookFile` (H7).
   - **`/healthz` measures work (G-4, G-7).** It is 503, with an `unhealthy` list of reasons, when the crank never
     reached its run loop, is crash-looping (3 starts in 5 min and not yet up 2 min), a lane is halted, observations or
     a progress marker (P9 discovery and planning, dispatch, a successful RPC) are over 120 s old, or the alert channel
     has failed for 5 min. The external monitor (H23) can now rely on it.
   - **Alerts (G-1, G-2, G-6, G-9).** One-off events are sent once. Conditions re-send at 15 min, 1 h, 4 h, then daily,
     and at once on re-fire or escalation. Delivery is critical-first and honours 429 `retry_after`. A message the
     channel refuses 5 times is parked with a critical `alert-undeliverable:<key>`. New criticals: `lease-lost:*`,
     `nonce-gap:*`, `unsettled:*`, `p9:r-cr-7:<token>`, `heartbeat:*`, `hub-low:*`, `keeper-unhealthy`.
   - **New env: `KEEPER_CONFIRM_DEPTH`** (default 1, Arc finalises each block as it is served). An inclusion is
     provisional until it is that deep **and a second endpoint reports the same receipt**. A critical
     `unsettled:<chain>:<wallet>:<nonce>` after 10 min means a read endpoint is not serving receipts: fix or remove it.
     Raise the depth only on a chain that reorgs.
   - **`KEEPER_LEASE_GENERATION` / `KEEPER_LEASE_DEAD_GENERATIONS`** are set by the service wrapper for its own
     children (B-3: a crashed child's leases are taken at once by its restart). Never set them by hand: a value copied
     from a live child would let that process take a live lease.
   - **Nonce gaps (A-1/H1).** A gap the lane can prove (its own inclusion is gone on every endpoint) is re-opened by
     itself with a critical `nonce-gap` alert. A gap with nothing of ours to re-open needs H24.
   - **One launch can no longer stop P9 (C-1, C-2).** A launch whose plan fails (R-CR-7 included) is isolated with
     backoff and an alert, and recovers by itself on its next good plan.

6. **Audit step 3b (2026-10-06g): phases 3–5 of the step-2 fix plan.** Commits `891c534c` (RPC), `a153ee4d`
   (throughput), `62601a9f` (storage), `564c583a` (stale nonce reads, fees, RSS), `9d93d25d` (header cache), plus the
   review and soak fixes listed in `AUDIT_STEP2_2026-10-06.md` §9 (`a0eaf4c7`, `c40d77b2`, `60bc169a`). All 47 step-2 repros now run and pass (0 skipped). Measured
   results against the step-3 targets, and what is not met: §9 of the audit. **What changes for whoever runs it:**
   - **The paid RPC (Potato's, H4) needs no capability settings.** At startup each endpoint is probed for its
     `eth_getLogs` block range, topic0 and address list sizes, JSON-RPC batch size, `eth_simulateV1` support and the
     `finalized` tag; the `rpc probe` log line shows what was measured (corrected 2026-10-06h: `/status` does not). A cap the probe could not measure
     (a 429 burst) is re-probed every minute. A getLogs range or size error, or a timeout, halves the window and the
     working size is remembered; oversized topic or address lists are split. `KEEPER_RPC_CAPS` can only lower a
     measured cap (`host=logs:N/batch:N/topics:N/addresses:N`).
   - **`eth_simulateV1` is required for P9.** If no endpoint serves it, P9 stops planning and sending cleanly and a
     **critical `rpc:simulate-unsupported`** alert fires (not a generic warn); it resolves by itself within seconds of an
     endpoint serving it. Check the probe log on the paid endpoint before the first P9 send (H13).
   - **New env.** `KEEPER_RPC_DEADLINE_MS` (default 30000, at least `KEEPER_RPC_TIMEOUT_MS`): a hard cap on one call,
     failover included. Startup refuses `KEEPER_LEASE_TTL_MS` below twice it (B-L3). `KEEPER_MULTICALL3` (default the
     canonical address, deployed on Arc, measured 2026-10-06; `off` disables): per-pass reads are aggregated through it.
     `KEEPER_RETENTION_DAYS` (default 14, minimum 7): settled journal history older than this is pruned every 5 min;
     set `KEEPER_ARCHIVE_DIR` to keep a JSONL copy of every pruned row (that directory then grows instead of the DB).
   - **Migration 018** adds a change sequence and indexes to `tx_journal`; on first start it stamps every existing row
     once. Back up first (F-5's `VACUUM INTO`).
   - **Multi-lane dispatch (C-4).** One P9 action per idle crank lane per pass, so all lanes send. A submit that signed
     but could not broadcast (SEND switched off between the checks) now reports `journaled-unsent` (B-L4); the lane
     sends its same raw later or cancels it.
   - **Fees (K-1).** An `eth_gasPrice` more than 3× the head base fee is cross-checked against the other endpoints (the
     lowest is used) and raises a `gas-price-skew` warn. The H6 ceiling guidance (3–5× measured market) still stands.
     On anvil it fires constantly (its `eth_gasPrice` is ~30× its base fee); on Arc (measured 25 vs 20 gwei) it should
     not, so if it fires at the first host start, check the endpoints before trusting the price.
   - **Stale nonce reads (A-3).** A key with history the journal lacks (a reused key, behind a lagging load balancer)
     no longer halts its lane with a false second-sender alert; nonces consumed outside the journal still do.
   - **Memory.** Every keeper child runs with `--max-semi-space-size=2` (set by the service wrapper; compose and systemd
     pass it on the command line).
   - **The GK15 rehearsal driver (`scripts/rehearse-p9.ts`) works on a node that caps `eth_getLogs` at 1,000 blocks.**
     The contracts window's dry run failed with `AllEndpointsFailed: eth_getLogs: no endpoint can serve this call
     after 0 attempt(s)`: on the forked node, probe windows reaching pre-fork history timed out, the probe read the
     timeouts as "inconclusive" and left no usable range or history depth. Fixed in `891c534c` (a timeout on a size
     rung is "too big"; history depth decides preference, never servability); test `test/audit/step3b.test.ts`
     "the P9 rehearsal driver's pool against a node that caps eth_getLogs at 1,000 blocks" (timeout and refusal
     variants, real anvil). **How the contracts repo finds the driver:** `tools/portal9-rehearsal` `step_crank` runs
     `node "$REHEARSAL_KEEPER_ROOT/scripts/rehearse-p9.ts" …`, with `REHEARSAL_KEEPER_ROOT` defaulting to
     `"$ROOT/keeper"`. The contracts repos have no `keeper/` folder, so every recorded run (GK15 and the (f) dry run)
     pointed it at the stale `argus-gk` checkout (`codex/argus-gk15-driver`, `657b0ac1`), which does not have this fix.
     Point it at this worktree's keeper (Node 24, from the contracts repo root):

     ```sh
     export REHEARSAL_KEEPER_ROOT="$HOME/Desktop/Agent Mac/argus-portal9/keeper"
     ```

     i.e. `/Users/slabz/Desktop/Agent Mac/argus-portal9/keeper` (quoted: the path has a space; the tool quotes it). The
     commit the rehearsal runs is whatever that worktree has checked out (`codex/argus-gk5`); it is not pinned.

| Row | Class | Evidence or what is missing |
|---|---|---|
| H1–H7 | POTATO INPUT | Host + volume, fresh keys, password file, paid RPC, send endpoints, gas ceilings, Telegram/webhook. 2026-10-06h: H1 host chosen and sized (Railway, 24 GB); H4 provider chosen (QuickNode Enterprise), probe run pending. Exact names: checklist §D. |
| H8, H9 | POTATO INPUT | Keeper address for the deploy config (from H2); legacy-keeper cutover order (M). |
| H10 | POTATO INPUT | The 72 h SEND=0 run. Offline tests cannot stand in for it. |
| H11, H12 | POTATO INPUT | Team answers: live Portal 7 converter; who runs Portal 8. |
| H13–H16 | POTATO INPUT | Code exists. The blank is the measurement on the paid/send endpoints at the first host start (`scripts/probe.ts`; first SEND=0 logs; first live send for H15/H16). |
| H17 | DONE | `src/core/sender/resume.ts` (request), `scripts/lane-resume.ts` (operator CLI), `src/core/sender/index.ts:345,358` (lane applies it on tick), `migrations/012.sql`. Tests: `test/lane-resume.test.ts:27,78,108,130,155,179`. |
| H18 | POTATO INPUT | Full P7 census and pinned historical state on the paid endpoint. |
| H19 | DONE | `src/core/supervisor/crank.ts:31-32` (separate `tail` and `full` loops), `src/modules/p6p7/census.ts:15-16,30,58` (distinct locks). Tests: `test/operations.test.ts:127`, `test/p6p7.test.ts:178`. |
| H20 | POTATO INPUT | Re-measure the rpc.mainnet.arc.io topic cap. The probe returned HTTP 429. |
| H21 | DONE | `src/modules/p6p7/runtime.ts:60,145` use `createQuotePricer` (on-chain pools → DefiLlama → last good ≤ 24 h, R-PRC-1). `src/core/pricer/index.ts:42` serves last-good only from `pool`/`defillama` rows, never from imports or fixtures. Tests: `test/planner.test.ts:70,186`. |
| H22 | DONE | P9 discovery, holder scans and factory candidates closed 2026-10-06. Closed on 2026-10-06b: (a) P6/P7 quarantine, which is `src/core/registry/quarantine.ts`, `src/core/registry/index.ts:52,57,66`, `src/modules/p6p7/census.ts:99`, `src/core/planner/index.ts:56,86`, `src/modules/p6p7/runtime.ts:44,77`, `src/modules/holders/runtime.ts:63` and `migrations/013.sql`, tested in `test/h22a-quarantine.test.ts`; (b) P9 monitor cursor recovery, which is `src/modules/p9/monitor.ts:134,150` and `migrations/014.sql`, tested in `test/h22b-monitor.test.ts`; and the round-4 Lows, tested in `test/p9-factories.test.ts` "round-4 Low …". Closed on 2026-10-06c: (c) P9 quarantine, which is `src/modules/p9/quarantine.ts`, `src/modules/p9/module.ts` (`reanchor`, `applyQuarantineClears`, `plan`), `src/modules/p9/persistence.ts` (`launches`, `recordedCount`), `src/modules/p9/reconcile.ts`, `src/processes/crank.ts` (p9 step), `src/modules/holders/runtime.ts` (`assertP9`, dispatch) and `migrations/015.sql`, tested in `test/h22c-p9-quarantine.test.ts` and `test/holders.test.ts` "H22c …"; and the bulk clear, tested in `test/h22a-quarantine.test.ts` "bulk clear …" and `test/h22c-p9-quarantine.test.ts` "H22c bulk …". Details in §6. |
| P9-H1 | POTATO INPUT | Deployed Portal 9 addresses, deployment block, confirmation policy. |
| P9-H2 | DONE | `src/modules/p9/module.ts:30-46` pages `P9Reader` into `p9_launches` with an atomic cursor and anchor (`src/modules/p9/persistence.ts:44`). It is wired in `src/processes/crank.ts:166`. Tests: `test/p9-actions.test.ts:38,352`. |
| P9-H3 | DONE | A P9 action without the semantic verifier is refused before signing (`src/core/sender/index.ts:224-225`). A P9 action without final-gas preflight is refused (`:497`). P9 receipts go only through `verifyP9`/`proveAction`, never the topic-only `verifyReceipt` (`:566`). The production plugin is `createP9Verifier` (`src/modules/p9/simulation.ts:44`), installed at `src/processes/crank.ts:86`. Tests: `test/p9-sender.test.ts:16,43,97`, `test/p9-actions.test.ts:258`, `test/rehearse-p9.test.ts:52`. |
| P9-H4 | POTATO INPUT | Real-vault and deployed-contract gas (Redbullish vault, GK-15 against the real deployment). |
| P9-H5 | DONE (run B7) | Vendored at contracts `45f3f996` (run A5c build). The deploy must use that commit's build, or re-vendor at `$AUDIT` with `scripts/vendor-p9.ts` first. |
| H23 | POTATO INPUT | Added 2026-10-06e (audit step 2, G-3): an external liveness monitor. See §1. Its prerequisite G-4 was fixed in audit step 3a (2026-10-06f). **AF-238 (M, 2026-10-26; run B14): mandatory before `KEEPER_SEND=1`**, beside the api process's alert watchdog of run B13, which cannot page when the whole service, its host or the webhook channel is down. |
| H24 | DONE | Added 2026-10-06f (audit step 3a, A-1/H1): the nonce-gap operator path. `scripts/lane-resume.ts --fill-gap N`, `src/core/sender/resume.ts` (`kind` `fill-gap`, `migrations/017.sql`), `src/core/sender/index.ts` (`#checkGap`, `#operatorFillGap`). Tests: `test/audit/step3a.test.ts` "A-1 operator path …", `test/audit/a-sender.test.ts` "A-1 (H1) …". See §3. |

## 1. Infrastructure and secrets (Potato's side)

| # | Blank | Source | Blocks | Notes |
|---|---|---|---|---|
| H1 | **Railway project + a persistent volume** | M, GK-2 | GK-6 | **2026-10-06h: host chosen, sizing resolved** (Railway, ample memory, 24 GB; Potato). Still open: the project, the volume at `/state`, and how config files reach it (checklist 1.3). The volume holds `KEEPER_DB_PATH` (SQLite, WAL). The journal, the wallet leases and the nonce floor live in that file: **one store per host**. Two hosts must never share one key (R-SND-1); the lease cannot see across stores, so cross-host safety rests on disjoint `KEEPER_KEYSTORES` plus the on-chain second-sender halt. |
| H2 | **Fresh keys, created on Potato's side** | M, GK-2 | GK-6 | `cast wallet new <dir> <name>` per lane: 12 crank + 2 holder + 2 spare Portal 9 (R-SND-1 defaults) + 1 add-on keeper (role `addon`, a dedicated key; run B18). Mount read-only (R-SEC-2) where the host allows it (on Railway, owner-only file modes instead: checklist 1.3) and list the crank, spare and add-on keeper keystores in `KEEPER_KEYSTORES` (`wallets[]` role `crank`, `hub` or `addon`) and the holder keystores in `KEEPER_HOLDER_KEYSTORES` (role `holder`), with disjoint paths (corrected 2026-10-06h: a holder key in `KEEPER_KEYSTORES` makes the crank refuse to start). No key from this Mac or from the legacy keeper, and no raw key in any variable: the crank child refuses to start if one is present. |
| H3 | **Keystore password as a mounted secret file** | GK-2 | GK-6 | `KEEPER_PASSWORD_FILE`. One trailing newline is stripped. It is never read from a variable or argv. |
| H4 | **Paid RPC** | M, GK-2 | GK-6 | **2026-10-06h: provider chosen, QuickNode (Enterprise plan)** (Potato). Still open: Potato's probe run (checklist step 2), above all `simulate: supported`. Goes first in `KEEPER_RPC_URLS`. Measure it with `node scripts/probe.ts` before use: capabilities are measured, not configured. |
| H5 | **Which endpoints receive broadcasts** (`KEEPER_RPC_SEND_URLS`) | GK-2 | GK-6 | A broadcast goes to all of them in parallel (R-RPC-6). At least the paid endpoint and one independent public one. |
| H6 | **Gas ceilings** `KEEPER_MAX_GAS`, `KEEPER_MAX_GAS_PRICE_WEI` | GK-2 | GK-6 | **O-15 decided 2026-10-06h (M): P9 sends keep being signed at `KEEPER_MAX_GAS`** (checklist §A): size it for the largest P9 action plus bond-refresh headroom, and fund each lane for `KEEPER_MAX_GAS` × price per send. Required; there are no defaults. Measured on Arc: base fee pinned at 20 gwei, `eth_gasPrice` 25 gwei, cranks paid 20–48 gwei, and the PRD saw 117 gwei on 09-15. A price ceiling under the market means nothing sends, by design. |
| H7 | **Telegram bot token + chat id** | M, GK-2 | GK-5 alerts delivery | GK-2 records alerts in the store (`second-sender:*` critical, `silent-noop:*`, `reverted:*`, `stuck:*`); GK-5 delivers them. **Since audit step 3a (G-8) a crank with `KEEPER_SEND=1` refuses to start without `webhookFile`**, and a channel that refuses or fails every message for 5 min turns `/healthz` red (G-7). |
| H23 | **External liveness monitor (dead-man switch)** | audit step 2 (G-3), 2026-10-06e | GK-6 | `docs/RAILWAY.md` delegates liveness to "an authenticated external monitor", but none is named in `docs/POTATO_HOST_HANDOFF_DRAFT.md`. ~~A dead or crash-looping crank cannot alert, because only the crank delivers alerts.~~ Run B13 item 10: the api process's watchdog delivers when the crank is wedged; **AF-238 (M, 2026-10-26; run B14): this monitor is mandatory before `KEEPER_SEND=1`**, because no keeper process can page when the whole service, its host or the webhook channel is down. The monitor polls `/healthz` with the API bearer every 30 s or less and pages on a channel **separate from the keeper's own bot** when non-200 answers (or no answer) persist (checklist step 4: notify after 2, page after 5 min). Optionally the keeper also pushes a heartbeat to the monitor, sent only when healthy. **G-4 is fixed (audit step 3a, 2026-10-06f, `ae321c8a`):** `/healthz` answers 503 with an `unhealthy` list when the crank never reached its run loop, is crash-looping, has a halted lane, has stale observations or progress markers, or its alert channel has failed for 5 min. Measured on the soak: non-200 1.5 s after a crank crash loop began (`audit-b4-crank-crashloop-healthz`). After a start it is 503 until the new crank reaches its run loop and its observations and progress markers are fresh; from the crank's 3rd start within 5 min it stays 503 until the crank has run 2 min (the crash-loop rule; corrected 2026-10-06h, it does not apply to a single restart). Measured after a whole-service kill -9: 200 again after 183.6 s. The monitor's page threshold should allow for that (checklist step 4: page after 5 min). What remains is Potato's: the monitor itself and its channel. |

## 2. Contract and cutover decisions

| # | Blank | Source | Blocks | Notes |
|---|---|---|---|---|
| H8 | **The keeper address for the Portal 9 deploy config** | M, GK-2 | Portal 9 canary | `portal9-deploy-config.json` `keeper` field (P9-PRD:334). It comes from H2, so the keys must exist first. |
| H9 | **Cutover from the legacy keeper** | M, GK-2 | GK-6 live | The legacy keeper and the GK must never sign with one key. If they do, the GK halts the lane with `second-sender:*` (a nonce consumed by a transaction it never signed). Order: stop the legacy key → start the GK lane on a fresh key. **2026-10-07:** the full procedure (shadow comparison, stop, in-flight check, switch on, acceptance, rollback) is `docs/CUTOVER_RUNBOOK.md`. |
| H10 | **The 72 h live run (GK-6)** | M, GK-2 | GK exit | After 72 h with `KEEPER_SEND=0` (dry, plans logged). |
| H11 | **Which Portal 7 conversion call is live** | M, GK-2 | GK-4 p6p7 actions | |
| H12 | **Which code runs Portal 8** | M, GK-2 | GK-10 | Today the team's key cranks it (MONITOR). |

## 3. Measured-on-Arc items the sender depends on (GK-2)

Each was built and tested on anvil and the simulated chain. None was measured on an Arc endpoint, because GK-2 sends nothing to mainnet. The first `KEEPER_SEND=0` start on Potato's host answers all of them from the logs.

| # | Blank | What happens if it is wrong |
|---|---|---|
| H13 | `eth_createAccessList` served by the send/read endpoints (the simulated-gas source) | Every send is refused before signing (`rpc-unavailable` or a revert); fail closed. The fallback is a code change, not a config flag. |
| H14 | `eth_getTransactionCount(addr, "pending")` served | The mempool-conflict guard is skipped (best effort); nothing else changes. **M's ruling (2026-10-06):** the H17 resume path keeps this best-effort behaviour. The logged Low (a capability flag, and deferring on transient errors) waits until H14 is measured on Potato's endpoint. |
| H15 | Legacy (type 0) transactions, as `service/` sends them | Keep. Type 2 would refund the price headroom; it waits until it is measured on Arc. |
| H16 | Replacement bump accepted at +15% (`bumpPct`) | Arc's node may need more; a refused bump is recorded `dropped` and the original stays pending. |
| H24 | **Operator path for a nonce gap** (audit A-1/H1, **DONE 2026-10-06f**) | A critical `nonce-gap:<chain>:<wallet>:<N>` with `action: "operator"` means the chain's nonce for that wallet is N, the lane's next transaction waits above N, and nothing this journal signed sits at N (a re-orged transaction from outside the keeper, for example). Procedure: stop anything else that signs with the key; confirm on two endpoints that the wallet's `latest` nonce is N; then `node scripts/lane-resume.ts --wallet 0x… --fill-gap N --operator NAME --reason "…"` (`KEEPER_DB_PATH`, `KEEPER_CHAIN_ID`). No RPC call, no key. The owning lane applies it on its next tick only while that alert fires, the lane holds the lease and is not halted, sending is on for the waiting work, and the live `latest` is still N: it re-opens its own row at N if one exists, otherwise it signs a 0-value self-send cancel at N, so the queued work can mine. Otherwise it is refused with what was observed (`--status`). A gap the lane can prove by itself (its own inclusion gone on every endpoint for 30 s) needs no request: it is re-opened automatically and the alert says `action: "re-opened"`. |
| H17 | ~~Operator command to resume a halted lane~~ **DONE 2026-10-06** | `node scripts/lane-resume.ts --wallet 0x… --ack-nonce N --operator NAME --reason "…"` (with `KEEPER_DB_PATH`, `KEEPER_CHAIN_ID`) files a durable request. It makes no RPC call and opens no key. The owning crank/holder lane applies it on its next tick only if all of these hold: a second-sender alert is firing for that wallet; the lane holds the lease; none of its own nonces is unresolved; the live `latest` nonce equals N; and, **when the endpoint serves the `pending` tag (H14)**, no foreign transaction is still pending. If the `pending` read fails, that check is skipped and the request records `pending: null`, the same best effort as the send path. A transient failure is not distinguished from an unserved tag (logged Low: when H14 is measured, make it a capability flag and defer on transient errors). A request cancelled, or an alert resolved, while the lane reads nonces is not applied. Floor, alert and request change atomically; anything else is refused with what was observed (`--status`). `--cancel ID --operator NAME` withdraws a request whose lane is not running. **Operator procedure:** stop the other sender, read the chain nonce, then file. |

## 4. CI: `.github/workflows/keeper.yml` (added 2026-10-06; supersedes the proposal below)

M's later instruction (2026-10-06) added the workflow: pull requests into `arc-chain` with no paths filter (same
reasoning as `contracts-ark.yml`), Node 24.11.0 (the Docker pin), `npm ci`, typecheck, `npm test`, `npm run test:a6`,
anvil from foundry v1.7.1, actions pinned by commit SHA. On a runner `test/ledger.test.ts`'s real-snapshot test is
**skipped** (the snapshot lives outside the repository). It has not yet run on GitHub. A push needs a token with the
`workflow` scope. *Note (run B10, 2026-10-21): since run B8 (`33054a3e`, AF-152) the workflow also runs on pull
requests into `portal9/**` branches, as `portal9.yml` does (1.6).* The historical proposal follows.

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
| H18 | **POTATO INPUT.** Paid endpoint's pinned historical-state support and full P7 census capacity | Full-deployment GK-3 acceptance / GK-6 | Measured 179,063 P7 +323 P6 launches. Recorded full P6 and newest3,000 P7 at24,482,332; all5 bucket comparisons matched independent dRPC exactly. Older176,063 P7 launches were not read in this bounded verification. |
| H19 | **DONE (GK-5).** Tail and full census scheduled independently | — | `runCrank` runs separate `tail` (1 s loop, 90 s gate) and `full` (30 s loop, daily/head-gap gate) loops (`src/core/supervisor/crank.ts:31-32`); distinct locks in `census.ts`. Tests: `operations.test.ts` "long full census does not starve tail, sends, observations or heartbeat"; `p6p7.test.ts` "failed full census leaves a persisted reconciliation request, tail is independently callable". |
| H20 | **POTATO INPUT.** Re-measure rpc.mainnet.arc.io topic cap | RPC capability confirmation | Probe plus minimal1-block controls all returned HTTP429 (even1 topic). The historical-32012 message is still unverified; existing topic ladder already includes10. |
| H21 | **DONE (GK-4).** Live price source wiring | — | `P6P7Runtime` prices through `createQuotePricer`: verified on-chain v3/v4 pools, then DefiLlama `prices/current`, then last good ≤ 24 h (R-PRC-1). No historical constant reaches runtime. Last-good reads only `pool`/`defillama` rows, and the fixture prices live only in the labelled `scripts/gk4-parity.ts` evidence. Tests: `planner.test.ts` "pricing order … lastgood expiry and no hardcoded USD"; "real sevenquote source replay … no historical constants". |
| H22 | **DONE (2026-10-06c).** Automated canonical reorg recovery | Unattended reorg recovery | **Closed 2026-10-06 (P9 discovery, holders, factories).** Portal 9 discovery re-anchors automatically when every persisted launch is unchanged at the new head. A P9 holder scan whose anchor left the chain rescans from the deployment block with membership kept. A P9 factory scan drops that factory/token's derived candidates with its anchor and rebuilds from the configured `fromBlock`. Every recovery raises a `p9-reorg:<kind>:<subject>` warn alert and is counted per subject (`keeper_runtime` `p9:reorg:*`). The alert resolves after the subject's next successful scan, once that raise has been delivered (a delivery older than the latest raise does not count) or after 15 min with no webhook. The guard is a **rate limit, not a latch**. A 4th recovery within an hour refuses before deleting anything and raises a critical `p9-reorg-loop:*` alert; recovery is admitted again when the window allows it. **(a) Closed 2026-10-06b, P6/P7 quarantine (M's ruling).** When a canonical `getTokens` page puts a different token at a recorded index (`replaced`), shows a recorded token at a new index (`moved`), or `tokenCount` falls below recorded indices (`removed`, which also covers the P7 tail whose prefix cursor is 0), that launch is quarantined **in the same transaction as the page**. The rest of the page commits. Only a read at or above the portal's recorded high-water block (`cursors` `hw:<portal>`) may quarantine. An older read is not evidence: the daily full pass pinned before the tail, or a lagging endpoint. Such a read never quarantines and never pulls the cursor back, and a page that disagrees fails alone with `stale read`. A pending clear that cannot be read stays pending, raises `registry-quarantine-clear:p6p7`, and does not abort the tail. `Planner.reserve` re-checks the quarantine, and so does the holder lane right before submit. Nothing about the launch is deleted: its `launches` row, targets, observations, holder source and jobs, dirty marks and journal rows stay. Only the stale `registry_positions` row moves into `registry_quarantine` (`migrations/013.sql`). A quarantined launch gets no new or rewritten target (`Planner.enqueue`), no due row (`Planner.due`), no observation (`P6P7Runtime.accept`), no holder scan, plan or send (`HolderRuntime.activeSources`), and its dirty marks wait an hour per pass. It also drops out of `LaunchRegistry.list`, so the follower's watches and the registry-gap count exclude it. A critical `registry-quarantine:p6p7:<token>` alert names the portal, index, token, cause, replacing token and block. The "both hashes" are the keccak-256 of the old and new launch records (`oldRecordHash`, `newRecordHash`; `null` when removed). P6/P7 pins reads by block number and records no block hash per position, so a block-hash pair cannot be named. **Operator clear:** `node scripts/registry-quarantine.ts --token 0x… --operator NAME --reason "…" [--index N]` (`KEEPER_DB_PATH`; also `--list`, `--status` and `--cancel ID`). It is keyless, makes no RPC call, and files a durable request. The census's next tail pass applies it only if `getTokens(N,1)` at its block returns that token. N defaults to the quarantined index, or for a `moved` launch to its new index (`nowAt`, 2026-10-06c); pass `--index` otherwise. Otherwise the request is refused with what was observed (for example `{why: "launch is still not live at that index", observed: 0x…}`) and the quarantine stays. Applying restores the position, clears every active quarantine row for the token, resolves the alert and marks the request applied, in one transaction. A launch the chain truly dropped therefore stays quarantined, which is the ruling. Tests: `test/h22a-quarantine.test.ts` covers the quarantine, other launches cranking, the alert, restart persistence, the CLI including refusal while the condition holds, `--index`, and nothing deleted. **(b) Closed 2026-10-06b, P9 monitor cursors.** Derived state, counted first by reading `monitor.ts`: 3 stream kinds (`identity:head`, `identity:history`, `buys:<token>`) in 2 rollback groups, and **6 derived fields**. Four are written by the stream consumers: identity-claim alerts, `identity:<key>`, `identity:lastPoll`, and `p9_monitor_activity` buy/uncertain-buy rows. Two are derived from activity by `cto()`: the `cto:<token>` snapshot and the `p9:cto-inactive` condition. On a hash change `scan()` walks the stream's checkpoint ring (the newest 32 committed scan ends, `p9_monitor_checkpoints`) to the newest canonical checkpoint, or to the deployment floor if none is canonical. Then, in one transaction with `admitReorgRecovery` and a compare-and-swap on the cursor, it rewinds every stream of the group and rolls back the orphaned range, using new per-block evidence (`p9_monitor_evidence`, `migrations/014.sql`): orphaned claim alerts are resolved and marked `orphanedAt`; `identity:<key>` falls back to the newest surviving claim; `lastPoll` is rewound; the activity aggregate falls back to the newest surviving buy; the `cto:<token>` snapshot is dropped; and `cto-inactive` is recomputed by the next `cto()` from canonical activity. A claim now counts as seen by its evidence, not by its alert row, so a claim that is re-included is announced again. A refused (rate-limited) recovery skips the header walk, deletes nothing, and raises `p9-reorg-loop:monitor:<group>`. State written before migration 014 is seeded as evidence once (`seedLegacyEvidence`). Activity aggregates are seeded at block 0: their block is unknown, so they are kept as canonical. Claim alerts are seeded at their recorded block. `P9MonitorRunner.pass` skips `cto()` for a launch whose buys step failed or is not caught up, and `cto()` reports `cto-inactive` as unknown when recency comes only from incomplete buy history. So a refused or failed recovery cannot clear the condition from an orphaned buy. Tests: `test/h22b-monitor.test.ts` (an orphaned buy cannot refresh `lastActive`; a refused recovery deletes nothing; identity rollback and re-announce; settle; bounded ring). **Round-4 Lows, closed 2026-10-06b:** (1) a de-approved or unconfigured factory settles its `p9-reorg[-loop]:factory:*` alerts (`settleRetiredReorgAlerts`); (2) an approval-read RPC failure fails that factory only; (3) `alertText()` withholds any `HTTP nnn:` response excerpt, drops non-printable and markup characters, and caps at 240 characters, for the `p9-factory-scan` and P9 monitor and identity alerts; (4) the crank's step is now `scanP9Factories()`, tested for raise and resolve and for the de-approved `continue`. **Logged Lows from review round 1 (2026-10-06b):** (L2) `checkGap` and `portalSnapshot` count launch rows, not canonical positions. After a quarantine, `registry-gap:p6p7` can warn and `completeCoverage` can stay false until the operator clears it. (L3) A clear for an index more than 3,000 below `tokenCount` is outside the tail. If a stale replacing token is still recorded there, the request is refused, and the operator must re-file after a full census. (L4) `alertText` withholds only `HTTP nnn:` bodies. JSON-RPC error and revert text from a node is stripped and capped but not withheld. In a multi-failure `AggregateError`, the first withheld body also hides the failures listed after it. **Logged Lows from review round 2 (2026-10-06b):** (L-R2-1) the high-water is a block *number*, not a hash. A divergent fork's read at the same or a higher height is treated as authoritative and can quarantine. There is no rate limit on this path, unlike P9, and the remedy is the operator clear. (L-R2-2) A full identity rollback (no canonical checkpoint left) re-announces every historical claim when it rescans. That is correct but noisy. **Review round 3 (2026-10-06b): Lows only.** (R3-1) Round 2's stale-read guard also rejected an older page that *agreed* with a quarantined but still-live (`moved`) launch's recorded position, failing the full census transiently. Fixed after round 3 with a test; that one-condition change was not re-reviewed. (R3-2, logged) A page from an orphaned fork, read below the high-water, can still insert a never-seen token beyond the authoritative `tokenCount` and raise the cursor. For one tick that launch can get an observation or target, and then the next authoritative tail quarantines it as `removed` with a critical alert. It heals itself. A fix needs the count stored with the high-water. **(c) Closed 2026-10-06c, P9 quarantine (M's ruling).** `P9Module.reanchor` no longer throws for every P9 launch. When the discovery anchor leaves the chain it re-reads every recorded position at the new head. A position whose canonical record differs (`replaced`, or `moved` when that launch now sits at another read index) or lies at or beyond the canonical `launchCount` (`removed`) is quarantined **in the same transaction as the anchor move, under the same reorg rate limit** (`admitReorgRecovery`). Only a read at or above the recorded anchor block may do this. The position's `p9_launches` row moves verbatim into `p9_quarantine.record` (`migrations/015.sql`), the canonical launch is recorded at that index, and the cursor follows a shrunken `launchCount`. Nothing else is touched: holders, `p9_scans`, `p9_groups`, `p9_epoch_cursors`, monitor and lane runtime, and journal rows stay. A critical `registry-quarantine:p9:<token>` alert names the portal, index, token, cause, replacing token, block and block hash, plus `oldRecordHash` and `newRecordHash` (keccak-256 of the canonical record JSON; `null` when removed). `P9Store.launches()` excludes quarantined tokens, so a quarantined launch gets no plan (`P9Module.plan` also refuses it explicitly), no send, no monitor pass, no follower watch, no lane observation in reconciliation, and no new holder job. A holder job queued before the quarantine is re-checked right before submit. Its dirty marks are deferred an hour instead of being acked by another launch's plan. Registry completeness (crank, holder `assertP9`, reconciliation) counts **recorded positions** (`recordedCount`), so every other launch keeps running. A launch the chain moved stays recorded at its new index while quarantined, so the registry stays complete. Fee history in the ledger still resolves a removed launch's pool from its quarantined record. **Clear:** `node scripts/registry-quarantine.ts --module p9 --token 0x… --operator NAME --reason "…" [--index N]` files the same durable, keyless request (`registry_quarantine_clears`, module `p9`). The crank's P9 step applies it after discovery (`applyQuarantineClears`) only if all of these hold: the read block is at or above the anchor and the quarantine block; the anchor is still canonical; the index is below the live `launchCount` (otherwise refused) and already recorded (otherwise left pending); and the canonical record there equals the quarantined record and is the one recorded. Otherwise it is refused with what was observed. A read below the high-water leaves it pending. A failed clear raises `registry-quarantine-clear:p9` and never stops P9. **Bulk clear (M's ruling 4):** `--all [--portal 0x…]` or several `--token` flags, for either module, file one request per launch at that same default index. Each is verified and applied or refused individually by the next pass, and no quarantine row, position or alert is touched when filing. A `--token` list is all-or-nothing; `--all` skips launches that already have a pending request and reports them. Tests: `test/h22c-p9-quarantine.test.ts` covers replaced (other launches discovered, planned, monitored and reconciled; the alert and its hashes; nothing deleted), removed with restart persistence, a stale read that neither quarantines, revives nor clears, the clear refused and then applied, a swap with `--index`, and bulk; `test/h22a-quarantine.test.ts` "bulk clear …" covers P6/P7; `test/holders.test.ts` "H22c …" covers the dispatch re-check. **H22c review (2026-10-06c).** Round 1: 1 High, 4 Medium, 5 Low. Fixed with tests (each fails when its fix is removed): (High) an included crank whose launch was quarantined since made `reconcileP9Receipts` throw on every pass, which stopped P9 for every launch and every clear; it now resolves the recorded or quarantined record (`P9Store.record`). (Medium) P9 status counted only active launches, so a `moved` quarantine raised `registry-gap` and `targets-stale` and hid every other launch's escrow totals; it now counts recorded positions. (Medium) a fee-bumped replacement re-signed pending work for a launch quarantined after signing (P6/P7, holders and P9); the lane now fills that nonce with a cancel (`journalWorkQuarantined`, `src/core/sender/index.ts` `#replace`). One quarantined target cancels its whole bundle, and the healthy launches' work is planned again. (Medium) a reorg that removed every launch (`launchCount` 0) failed re-anchoring and quarantined nothing. (Low) a quarantined P9 holder job is deferred an hour before any simulation. (Low) a `moved` launch's clear, single or bulk, defaults to its new index. (Low) refusals say to file a new request. (Low) the CI SEND=1 check requires the check's own failure line. Round 2: 1 Medium and Lows. The Medium predates H22c but blocked it: a crank receipt orphaned by a reorg threw ahead of `discover()` on every pass. It is now alerted (`p9-receipt:<id>`, warn) and retried per row, and never stops discovery. Also fixed: a status in which every recorded launch is quarantined is not complete (no false zero), and an unreadable `proof` no longer throws out of the lane's replacement (an unreadable `targets` still does; L-c9). **Resolved by M's ruling Q1 (2026-10-06d), formerly open:** a reorg that keeps the same token at the same index but changes its record (for example `positionId`) quarantines it as `replaced` by itself. It now clears by token with `--ack-record-change`, bound to the new record's hash (§0). **Logged Lows (2026-10-06c):** (L-c1) P9 coverage reports complete while leaving quarantined launches' escrow balances out of `escrowRawByQuote`; the critical quarantine alert is the signal. (L-c2) A launch moved to an index beyond the recorded count is labelled `replaced`/`removed` with no `nowAt`, so its default clear index is the old one; `--index` (single clears only) is the remedy. (L-c3) No test covers the ledger's fee-history fallback to a quarantined record, or the P9 escrow branch of `journalWorkQuarantined`. (L-c4) The CI base image `node:24.11.0-bookworm-slim` is pinned by tag, not digest; actions are pinned by SHA. (L-c5) A quarantined launch's dirty marks wait an hour per pass, like H22a. Round 3: Lows only. Two were fixed with tests and then reviewed by a narrow round 4, which found Lows only: an unreadable journal row now counts as quarantined work, so the lane cancels instead of re-signing; and `followerLag` is `null`, not 0, when every launch is quarantined. A test now also covers the round-2 status fix. **Logged from round 3:** (L-c6) `included` is terminal in the journal, so a crank receipt re-mined at another block fails its row every pass. The `p9-receipt:<id>` warn stays firing and costs one receipt read per pass, until a later crank of the same launch and kind supersedes it. 100 such rows (`LIMIT 100`) would starve later rows; realistically about 0. (L-c7) The orphan-receipt test calls `discover()` directly. It proves that reconciliation no longer throws, not the crank's step ordering, and no test covers a later row processed after a failing row in the same pass. (L-c8) The CI SEND=1 refusal may come from `loadConfig` rather than the `cfg.send` gate; either way SEND=1 is refused. **Logged from round 4:** (L-c9) A row whose `targets` is unreadable is classed as quarantined work, so the lane signs a cancel and then throws at `journal.insert` (`JSON.parse(newest.targets)`). The cancel is never journalled, and that wallet's fee-bump tick throws on every pass. Before 2026-10-06c the same row threw at preflight, before any signature. Rows are keeper-written with `JSON.stringify` and there is no `json_valid` CHECK, so realistically about 0. The fix is to parse `targets` before signing. (L-c10) The catch in `journalWorkQuarantined` is broad and logs nothing, so the lane's "quarantined work replaced by a cancel" line can hide the real cause. **Finalized pin (recommendation only, not implemented).** Measured 2026-10-06 (`docs/ARC_FINALITY_2026-10-06.md`): 4 of the 5 public endpoints serve `safe` and `finalized`, and `finalized` tracks `latest` with gap 0 (±1 only when concurrent requests straddle a ~0.5 s block). Census and discovery could resolve `eth_getBlockByNumber("finalized")` once per pass and pin every read to that number, at no measurable latency cost. Recovery would then fire only when an endpoint serves a *finalized* height that another endpoint contradicts. That is an endpoint fault, so it should bench the endpoint (an `RpcPool` concern) rather than rewind state, which makes H22 recovery rarer still. Prerequisites: re-measure on the paid endpoint (H4), and keep the existing hash checks as defence in depth. M's ruling (2026-10-06c): build it only after Potato's paid endpoint is measured. |

## 7. GK-12 Portal 9 read-side inputs (2026-10-06)

| ID | Blank / integration work | Blocks |
|---|---|---|
| P9-H1 | **POTATO INPUT.** Deployed Portal/executor/router/registry/desk/line-control addresses, deployment block, chain identity and confirmation/reorg policy. Undefined Portal is explicitly `not-configured`; a configured address without code is an error. | Live discovery; never report synthetic vectors as live acceptance. |
| P9-H2 | **DONE (GK-13/GK-5).** `P9Module.discover` pages `P9Reader` into `p9_launches` with an atomic cursor and block anchor, called each pass by `src/processes/crank.ts`. Since 2026-10-06 it re-anchors automatically after a reorg that left the registry unchanged (H22). | — |
| P9-H3 | **DONE (GK-13).** Every `p9` action and receipt goes through the semantic verifier (`verifyP9` → `proveAction`). The lane refuses to sign P9 work without that verifier or without the final-gas `eth_simulateV1` preflight (`createP9Verifier`). A receipt included without the plugin stays `no-proof` after restart. Tests: `p9-sender.test.ts`, `p9-actions.test.ts` "production P9 verifier …", `rehearse-p9.test.ts`. | — |
| P9-H4 | **POTATO INPUT.** Measure each actual contract action and vault gas floor in GK-15 / real-vault R13. GK-12 sim gas vectors are integration checks, not deployment measurements. Keep one action per transaction. | Crank bundling and production gas sizing. |
| P9-H5 | **Closed (run B7, vendored at contracts `45f3f996`)**: the deploy must use that commit's build, or re-vendor at `$AUDIT` first. Re-vendor/check ABIs on every contract merge. `scripts/vendor-p9.ts` verifies every first-party compiler input against the pinned git commit, writes hashes plus selectors/topics. Review pin changes; tests do not establish that a newer contract deployment still matches the old pin. | Contract upgrade/release integration. |

Silent no-op policy: pre-read known-empty withdrawRouterFees / already-excluded markPool / optional bond refresh and skip dispatch. A missing event after dispatch is **no-proof**, even if an earlier pre-read was empty. A BasketUnwrapFailed receipt is **deferred**, not successful completion. Creator claims require both `selfActive` and `byCreatorOfRecord` false, and match token, leg, payee and caller; GK-13 enumerates each expected leg for multi-leg calls. Optional bond refresh remains off unless enabled by the operator's final policy. (2026-10-12, Keeper follow-up: `retryLock` and `LockDeferred` were removed with the LOCK lane.)

GK12-R1-01 correction: `sweepNativeDust` is silent when `balance % NATIVE_DUST_UNIT == 0`. Otherwise `NativeDustSwept` proves completed payment only with both `buybackPaid` and `teamPaid` true; either failure is deferred and must be re-read, including the one-leg-success case. Do not blindly replay amounts from the prior event.

## 8. GK-13 implementation handoff (2026-10-06)

See `docs/GK-13_REPORT.md` for the requirement map, exact runtime params and remaining acceptance. Migration004 is additive and already shared with parent; root migration005 must follow it, not replace it. GK13 uses separate P9 tables/string targets, not the shared planner targets IDs.

Production P9 lane plugin is `createP9Verifier(pool)` from `modules/p9/simulation.ts`, **not plain p9Verifier**. It requires `eth_simulateV1`, verifies completion at the exact signed gas ceiling, and refuses unavailable/partial/skipped/deferred simulation. Gas funding reserves configured maxGas plus value and balanceFloorWei. Missing plugin on restart never marks a P9 outcome proved.

`createP9Runtime` strictly binds deployment addresses/block/floors; disabled configuration must not be treated as an empty successful deployment. Persisted discovery/holder scans fail closed on canonical hash regression; operator reconciliation remains necessary. Former holders stay in membership. Source constants K10/window1200 are pinned to the contract revision, not presumed mutable parameters.

Native ops API: `nativeTopup(recipient,value)` and `nativeTopupVerifier` from `core/topup/index.ts`. The existing sender gate still controls all signing/broadcasting; root must additionally enable only its configured ops process. Positive value is refused outside the explicit native topup kind. Durable value survives replacements and resets to zero on cancel. A receipt transaction hash mismatch is a refusal.

Since done (2026-10-06 reconciliation): parent runtime wiring (`src/processes/crank.ts`), GK14 monitoring, independent reviews, and the push to PR #142. Still open: configured-factory deployment/schema verification, live/deployed GK15 and actual-vault acceptance. No live Portal9 instances measured by this slice. Optional bond refresh remains disabled.

O6 extension: `createP9Runtime` also returns `factories`. Optional `params.dexFactories` entries require address, explicit schema kind (`v2`, `v3`, `cl`, `algebra`), and decimal-string fromBlock. Run `factories.tick(confirmedBlock)` then pass `factories.candidates(launch.token)` into `module.plan`. Four upstream event ABI/topic hashes are pinned in `abi/p9/FACTORY_SOURCES.json`. No implicit factory enumeration/schema guessing; omitted configuration disables this watcher. Migration006 queues candidates atomically with scan checkpoints, and migration005 is copied byte-identical from parent. All four schemas have synthetic tests; no deployed-factory acceptance claim.

## 9. GK-4 planner/pricer integration (2026-10-06)

See `docs/GK-4_REPORT.md` and requirement map. GK-5 consumes Census.onStates, createQuotePricer, readLaunchPrice, enqueueState, dispatch, reconcileJournal. Ignore older full-pass states after newer tail observations; recover reservations only during single-owner startup. Prices are live factories with bounded fallback, never historical fixture constants. Full deployment179,386 versus recorded3,323 stays explicit. Same-pin independent target parity5/5; three ARGUS action forks proved. Native-USDC fork fidelity remains limited; direct claim read succeeds on actual RPC. Runtime integration is in `P6P7Runtime` (`src/modules/p6p7/runtime.ts`), driven by `src/processes/crank.ts`. No dependencies added. Sender gate edits now owned by parent; do not overwrite its module-aware guard changes.


### GK7 second-review recovery fixes

Recorded population remains 3,323 launches / 291 nonzero trackers at block 24482332; zero real holder-event or payable-holder observations. Synthetic holder tests now 19/19, TypeScript clean. A failed cursor validation, endpoint group, or individual source history/decoding transaction is recorded in `holders:scan.errors` and a per-source warning; unrelated groups and valid sources continue. Failed source cursors remain unchanged and `complete` stays false. Two-group endpoint failure plus same-page oldShare gap regressions prove isolation. Receipt reconciliation deletes only jobs observed strictly before the receipt block, retaining newer and equal-block observations for a fresh read; both cases have regressions.

Reorg recovery now automatically rebuilds each affected tracker in bounded pages. Canonical hash mismatch atomically retains the address candidate union while zeroing shares, resetting only the source cursor, and persisting `holders:rebuild:<source>` in keeper_runtime. Jobs and pending journal rows remain intact. Source planning/dispatch is withheld until canonical replay catches the requested head; each page retains oldShare continuity, end-hash validation and transactional cursor checks. Invalid configured history starts remain refused. Normal source failures do not prevent other sources from continuing. No live reorg or deployment acceptance is claimed.

Added synthetic tests: changed canonical history retains former holders plus newly discovered holders; restart preserves rebuild state; another tracker advances; pending jobs/receipts survive; payouts are withheld during rebuild; canonical catch-up alone clears marker; invalid replay start remains rebuilding. Holder tests 21/21 and TypeScript clean.
## GK11 checkpoint

Legacy/v3 monitor and raw ledger port: see docs/GK-11_REPORT.md and GK-11_SOURCES.json.13 new +2 import tests pass; TypeScript clean. Recorded47,411 rows/59v3 bindings/13topics, zero newly sampled live balance opportunities. Migration011 requires GK10 migration010(a276b527), copied locally byte-identical for testing but not in the GK11 commit. No shared sender/config/service edits.

Root integration API: LedgerRuntime(store,rpc,policy,logger).initialize(), then tick(chainHead); standalone process src/processes/ledger.ts POLICY.json. Policy output,confirmations,pageSpan,intervalMs,legacy,v3. No signer path, endpoints canSend:false. Root owns launcher/health/status wiring. Publication is argus-fee-ledger-raw-v3 (historical labelled aggregates + exact incremental raw assets), not old USD UI-compatible; missing pricing remains null. Old P8 per-event allocation is not exact to cumulative contract accounting and is not reproduced as fact.

GK11 R1 repair: both confirmed Medium canonical findings fixed. Post-baseline rollback atomically invalidates/requeues all dynamic bindings and aliases, preserving explicitly historical fixed V3 registry. Discovery pins block headers before/after root+alias reads. Per-stream durable coverage marker blocks publication (including force/recreated instances) after any failed canonical scan, including baseline-crossing reorg; canonical success clears it. Old published file is retained with its old timestamp, not freshly certified. Baseline-crossing history still needs explicit rebuild/import. Balance alerts explicitly describe total holdings, not certified collectable fees. Evidence: 16/16 ledger tests, zero skipped, TypeScript clean; three new synthetic regressions cover rebinding, publication refusal and discovery-pin mutation. Real provenance remains47,411 imported rows/59 fixedV3 bindings;0new live balance opportunities.
