# Portal 9 round 8: deploy tooling fixes (branch `fix/r8-tools`)

Base `arc-chain` `e4a57239`. Scope: `tools/deploy-config/`, `tools/portal9-deploy`, `tools/portal9-broadcast`,
`tools/portal9-eventscan/`, `tools/mutate/py-mutants/`, `docs/portal9/deploy/DEPLOY_RUNBOOK.md` and the deploy-scripts
report's §5.3. Not touched: `contracts-portal9/src` (frozen), `contracts-portal9/script`, `contracts-portal9-addon/`,
`keeper/`, `docs/portal9/site/`, `P9_AUDIT_FINAL_CHANGES.md`. No broadcast, no transaction, no RPC URL on a command
line, no forge build. Written 2026-11-06 while the owner was away; every judgement call is recorded under its item.

## Read this first: `$AUDIT` and the re-test round

`$AUDIT` is `cd2da081a2493f3f76e290d8a9a8801221f89572` (tag `portal9-audit-2026-11-03`; owner, 2026-11-05). At that
commit the tools accept the checkout. **Every code commit below changes a path in `AUDITED_PATHS`** (`tools/portal9-deploy`,
`tools/portal9-broadcast`, `tools/deploy-config`, `tools/portal9-eventscan`), so a checkout of this branch differs from
`$AUDIT` and `tools/portal9-deploy` / `portal9-broadcast` refuse it with the production config, by design (PH-2). This
branch needs the next review round and a new tag, which then becomes `$AUDIT`, before any mainnet use. The audited paths
this branch changes:

| Audited path | Files |
|---|---|
| `tools/deploy-config` | `acceptance.py` (new), `addon_batch.py`, `arc_constants.py`, `measure.py`, `preflight.py`, `price_pools.py`, `rehearsal_addon.py`, `rpc.py`, `safe_creation.py`, `verify_batch.py`, the tests (`test_acceptance.py` new, `test_addon_batch.py`, `test_addon_deploy.py`, `test_addon_routes.py`, `test_arc_constants.py`, `test_measure.py`, `test_portal9_deploy.py`, `test_preflight.py`, `test_remeasure.py`, `test_rpc.py`, `test_runbook.py`, `test_safe_creation.py`) |
| `tools/portal9-deploy` | `post_unpause_pin_problems`, `check_addon_routes`, `check --addon-config` |
| `tools/portal9-broadcast` | `require_after_12_13` |
| `tools/portal9-eventscan` | `eventscan.py`, `tests/test_addon_scan.py` |

Paths outside AUDITED_PATHS changed: `tools/mutate/py-mutants/` (8 new lists, 3 mutants re-pointed), the runbook, the
deploy-scripts report, this file, `docs/portal9/SESSION_LOG.md`.

## Items

### T1. `$AUDIT` (done; docs only)

- Runbook §1 row 16: the external-audit gate struck; today's value `cd2da081a2493f3f76e290d8a9a8801221f89572`,
  `export AUDIT=$(git rev-parse portal9-audit-2026-11-03^{})`, AF-48 closed, the re-test rule stated. The old
  `8cabeeb5…` value struck, not deleted (the runbook's convention).
- Runbook §6.8: "after the external auditor's view" reads "after the next review round" (the model table, AF-350);
  §6.8 A's AF-48 note; §6.4's "before the external audit".
- `PORTAL9_DEPLOY_SCRIPTS_REPORT.md` §5.3 step 1: the same value and ruling; the 10-21 "subject to the external audit"
  struck.
- **No tool hardcodes `8cabeeb5`** (grep of `tools/`: none). `require_audit_binding` reads `$AUDIT` from the
  environment only. Commit `b6b6ec03`.
- Left: `POTATO_HANDOFF.md` row 5 still says "WAITING: the external audit". Not edited (another agent's docs worktree is
  live); one line for whoever owns it.

### T2. v1.4.1 only (done)

- `safe_creation.py:291-316`: `DEPLOY_SAFE_VERSION`, `V141_MULTISEND_CALL_ONLY`, `version_problem`,
  `safe_version_of_factory`. `verify_config` (`:353`) refuses a creation through the v1.5.0 factory before any code
  read, and again after `verify()` on the decoded version. `verify()` and `--samples` still decode v1.5.0 (the IA-F3b
  measurement and `test_cleanSafeToL2Setup_v150` rely on it).
- `preflight.py:497-514`: a v1.5.0 proxy code hash is refused up front (nothing else of the Safe is read), and
  `VERSION()` 1.5.0 gets the reason. Both messages name `0x9641d764fc13c8B624c04430C7356C1C7C8102e2` and bundle 1.
- Runbook §1 row 1: v1.4.1 only, with the reason. Commit `e345cb76`.
- **Left open:** the forge gate (`contracts-portal9/script`, `_requireSafe` / `_verifySafeCreation`) still admits
  1.5.0. Not edited: out of scope and no build here. The Python refusals come first (preflight, `safe-creation`),
  so the deploy stops before forge, but the forge gate should match in the next round.

### T9. Never on deploy day (done)

- New `tools/deploy-config/acceptance.py`: the 12.13 sign-off record `portal9-acceptance-12.13<variant>.json` beside the
  canary manifest. `record --by NAME --evidence TEXT --rpc-url arc` reads the chain first and refuses unless `nonce() >=
  priceVenue.nonceAfter`, launches are unpaused and `QuoteRegistry.priceVenues(0x7F83235643181E440433400a027618Cd50879751)`
  is `(true, AERO_LITE_TWAP)`; it writes the chain id, Safe, the manifest's sha256, the live nonce and block, the venue,
  the name and the date. `check` re-reads both. The factory comes from `arc_constants.post_deploy_venues()`, never the
  manifest.
- The gates: `addon_batch.after_12_11b_problem` (`addon_batch.py:507`; every add-on batch at `verify_batch anchors` and
  `verify`, through `check_addon_gates`) and `portal9-broadcast require_after_12_13` (`portal9-broadcast:219`, called
  in `addon_main` before the simulation, `:250`).
- Andrew's case (a Safe Reject at nonce 14 in place of 12.11b: nonce 15, launches unpaused, nothing approved) is refused
  by both: `test_acceptance.R8T9.test_R8_T9_andrews_case_a_rejection_at_12_11b`, `R8T9AddonDeploy`.
- `rehearsal_addon.py` writes and checks the record first (through the real tool), so the add-on rehearsal keeps
  working. Runbook §6.2 (the record, its commands) and §6.8 (the rule). Commits `13860a79`, `caec3f0b`.
- **Design decision:** the record is an operator's written statement bound to this deploy, not a cryptographic
  signature: what it prevents is a skipped, copied or premature 12.13, which is the finding. A signed record would need
  a key ceremony nobody was available to decide.

### T10. The economic pin (done)

- `arc_constants.py:331-408`: `economic_pin_findings` / `economic_pin_problems`. Every quote's `minCrankRaw` and each
  price pool's `twapWindow` and `minLiquidity` (matched to the committed pool by venue, factory, pool, poolId) must be
  within `remeasure.BANDS` of the committed config's (2x, 2x, 4x, AF-91's bands); a pool the committed config lacks has
  its window banded against the quote's committed primary; `isUsd`, `flags`, `admitAtDeploy` exact.
- Called beside the identity pin in `verify_batch.config_identity`, `price_pools.check` and `addon_batch` main.
  `remeasure.py` is unchanged (its approve / `--accept` path is how the committed config itself moves).
- **Design decision:** a temp config is a re-measured copy (runbook 6.5 re-measures every quote), so an exact pin would
  break 6.4 and 6.5; the bands are the ones M already approved for re-measures. A change M accepts outside its band is
  named, path by path, in the temp config's `_acceptOutOfBand`; every tool prints a WARNING for each, and a path in band
  is refused (the list names exactly the decisions). The config's sha256 is in each batch and anchor row, so every
  signer sees the same list.
- Andrew's example (`minCrankRaw` x 1,000 and a 1,000,000 s window) is refused by `config_identity`:
  `test_arc_constants.R8T10EconomicPin` (6 tests). Runbook §6.5 step 2. Commit `76c96ea8`.
- **Left open:** a new pool's `minLiquidity` has no committed value to band (another pool's liquidity is another scale);
  it stays "> 0" plus DR-C-110's measured rules.

### T11. The add-on scan and verify (done)

- Scan (`eventscan.py:336-370`, `:553-578`, `:818-833`): `addon_plan` records each asset's planned price and expiry, or
  `clearPrice`; the state keeps each asset's last `PriceSet` (price, expiry) or `PriceCleared`; a different price,
  expiry or clearing is `CHANGED`, a planned price never set `MISSING`. Commit `b7229b3f`.
- Verify (`verify_batch.py:1187-1235`): `check_addon_gates` now recomputes the add-on's predicted file
  (`addon_predicted_problems`: each salt, init code hash and CREATE2 address from the build) instead of comparing its
  sha256 only, and requires the manifest's `chainId` and `safe` to be the config's. `anchors` and `verify` refuse a
  manifest of another chain or Safe for any batch; each anchor row records `canaryManifestSha256` (`:1285`) and `verify`
  refuses a different manifest (`:1365`).
- Runbook §6.8, the commands that could not run as written: `verify_batch.py anchors` and `verify`, and the event scan,
  with a temp config C found no canary manifest (only a config named `portal9-deploy-config<variant>.json` has one
  beside it), so every add-on batch was refused and the scan stopped: they now pass `--canary-manifest
  docs/portal9/deploy/portal9-canary-manifest.json`. Six `addon_batch.py bundle` lines lacked the required `--out`
  (and `add-feed`, `set-band`, `set-price` the `--rpc-url` they read the chain with); §F's `price_pools.py bundle` lacked
  `--out`. New `test_runbook.R8T11AddonCommandsRun` parses every §6.8 command with its tool's own argument parser and
  checks the rules a parser cannot see; it fails on the pre-round-8 runbook. Commit `a1f9517b`.
- **Judgement:** "the canary manifest's hash" is read as binding the manifest file into the anchor sheet, as the config's
  sha256 is (A21 T2); the 12.13 record (T9) binds it too.

### T12. Smaller (all four done)

- (a) `rpc.py:214`: `is_official` compares the parsed host (never a loopback URL). A keyed `ARC_RPC_URL` on
  `rpc.mainnet.arc.io`, which `endpoint_allowed` admits, now gets the official host's limits; before, only the exact URL
  did. `test_rpc.R8T12OfficialByHost`. Commit `fdb13c0f`.
- (b) `portal9-deploy:1261-1289`: `post_unpause_pin_problems` holds 12.11a's factory and kind (`CL_TICKSPACING`) and
  12.11b's factory, venue kind, key and approval to `arc_constants.post_deploy_venues()` before any hash.
  `test_portal9_deploy.R2SafeTxHash.test_R8_T12_the_factory_is_pinned_not_the_manifests`. Commit `56eadab1`.
- (c) `measure.py:648-689`, `:437`, `:964`: rule (c) now seeds each position the window touches with its liquidity read
  at the history's start (v3 / Slipstream `positions(bytes32)`; v4 the PoolManager slot `pools[id].positions[key]`), never
  below what its burns show. A position rebalanced in part read 0.4 where it held 0.8 of the pool; it now reads 0.8.
  One read per touched key (cached at a fixed block); a pool that does not answer falls back to the window's seeding,
  and `seededFrom` says which. Untouched positions stay unattributed. `test_measure.R8T12RebalancedPosition` (4).
  Commit `e04dc02b`. **Judgement:** "a rebalanced position" is read as a position live at the start and moved in part;
  owner-level aggregation was not done (every NPM-held position shares one owner, so it would fail nearly every pool).
- (d) `addon_batch.py:597-660` `chain_routes_problems` / `live_route_problems`, `portal9-deploy:1383-1405`
  `check_addon_routes`: `check --after addon` now requires `--addon-config C` and, after the forge checks, compares every
  route of C onto the add-on with the chain (admitted; pricePools count, kind, the recorder or feed, the add-on reader,
  window, floor, band) and `route_chain_problems` (feed and band; Safe price set and unexpired). Done Python-side so
  `contracts-portal9/script` is untouched. Runbook §6.8. `test_acceptance.R8T12AddonRoutes`. Commit `214792de`.

### T3 (runbook part, added by the lead). Pool marking and pushed dividends (done; docs)

Runbook §6 (12.11a, about line 782): the keeper marks a pool without `params.dexFactories` once its pending reaches the
floor (it simulates `markPool` before paying a holder with code; checked in `keeper/src/modules/p9/planner.ts:235`,
`:256-271` at this base); the `p9.yaml` list only adds earlier marking. A v2 pair's pushed dividends are taken by anyone
with `skim`, not lost; a v3 or CL pool strands them. The old text struck, not deleted.

### T17. The deploy key signs the add-on deploy (done; docs)

Runbook §1 row 5 and §6.8 A: 4 transactions, 3,674,598 gas in the rehearsal, signed limits 5,386,248; keep the deploy
key funded after deploy day. Commit `b6b6ec03`. **(2026-11-08: the re-test round 9 rehearsal at `675734cb`, after round 8
moved the add-on, measured 4 transactions, 3,914,857 gas, signed limits 5,733,068; the runbook's two lines are updated
on `fix/r8-leftovers` (`FIXES_LEFTOVERS.md`). Row 5's "about 6M gas in USDC" top-up still covers the limits.)**

### T18 (tools part). The RPC URL on anvil's command line (done)

`test_remeasure.py:499-590`: anvil reads no fork URL from the environment (1.5.1 here, 1.7.1 per keeper run B4), so the
AF-110 fork test now runs a JSON-RPC relay on 127.0.0.1 in a thread of its own process; anvil forks the relay and the relay
forwards to `ARC_RPC_URL`; the thread stops in tearDown. `R8T18Relay` tests the relay offline. The fork test itself still
needs `ARC_RPC_URL` and anvil and was skipped here. Commit `85175575`.

### C3. A wrong Safe price, by procedure (done, with tooling)

- `addon_batch.py:88-95`, `:458-490`: two two-call ops, re-derived in full and verified like the others:
  `correct-price` = `feed.setPrice(asset, corrected, expiry, override)` then `QuoteRegistry.refreshBondPrice(asset)`;
  `stop-price` = `QuoteRegistry.setPricePools(asset, the live spec)` then `feed.clearPrice(asset)`, where the spec is read
  on chain and must equal C's (it is not a route change). Both refuse a route not on the Safe feed and need
  `--rpc-url`. `verify` simulates each call from the Safe when the batch is the next transaction.
- Runbook §6.8 H: the `clearPrice`-alone row struck; new H.1 with the reason (after `clearPrice` the stored bond price
  serves the latch for 119 blocks and the level for 1,199, and the Safe cannot purge it) and both commands.
- **Why tooling and not text only:** a runbook step no tool can build would be one more "cannot run as written".
  `test_acceptance.R8C3CompositeOps` covers the refusals; the calldata needs the forge builds' ABIs (not run here).
  Commit `0980d323`.

## Mutants

Eight new lists, `tools/mutate/py-mutants/deploytools-r8-*.json`, 22 mutants over T2, T9, T10, T11, T12 a-d and C3, each
against its own suite. 20 KILLED by `pymutate.py --only R8-…` here; R8-6 (its list runs `test_addon_deploy.py`, whose
baseline fails on this box for the unrelated git test below) and R8-50 (`test_portal9_deploy.py` times out at 300 s
here) were applied by hand and are killed by `SimulateFirst` and `R2SafeTxHash`. D3-8, D3-73 and D3-77 re-pointed past
this round's edits (not run: their lists need the builds). `pymutate.py --check`: 30 lists, 505 mutants, all valid.
Commit `1c1dc192`.

## Tests

Runner: the Makefile's (`python -m unittest discover -s <dir> -p 'test_*.py'`, from `contracts-portal9/`; there is no
pytest here). Windows 11, Python 3.14.3, `PYTHONUTF8=1`. **No forge build exists in this worktree** (building the line is
out of bounds), so every test class marked "needs the forge builds" skipped; those include the add-on suites I edited
for T9 / T11 (`test_addon_batch.EndToEnd`, `Gates`, `test_addon_routes.Verify`), which are unrun here.

| Directory | Run | Result |
|---|---|---|
| `tools/deploy-config` | 601 (569 at the base, +32 new) | errors 5, skipped 135. All 5 are baseline failures of this box (below); no new failure |
| `tools/portal9-eventscan/tests` | 82 (+1) | OK |
| `tools/p4b-crank-replay` | 6 | OK |
| `tools/check-reqs-tests` | 18 | OK |
| `tools/mutate` | 14 | errors 1 (`test_D2`, baseline) |
| `tools/audit-log/check.py --strict` | 906 rows | 0 misses |
| `pymutate.py --check` | 30 lists, 505 mutants | all valid |

The 5 deploy-config errors: `test_addon_deploy` `test_a_change_to_the_addon_breaks_the_binding` (a git object Windows
will not delete), `test_portal9_broadcast` `test_DEPLOY15_approved_config_hash`, `R2_T_5`, `RA_T_10` (`/bin/sh`), and
`test_verify_batch` `T2ConfigPinned` (no forge build). With `PYTHONUTF8=1` the baseline's three cp1252 errors in
`test_arc_constants` do not occur.

Baseline at `e4a57239` (same box, before any change): deploy-config 569 run, failures 1, errors 8, skipped 135;
eventscan 81 OK; p4b-crank-replay 6 OK; check-reqs-tests 18 OK; mutate 14, errors 1. The failures and errors are this
box, not the code: `/bin/sh` absent (`test_portal9_broadcast` R2-T-5, RA-T-10), a cp1252 decode (`test_arc_constants`
three), a git object Windows will not delete and CRLF (`test_addon_deploy` `test_a_change_to_the_addon_breaks_the_binding`),
no forge build (`test_verify_batch` `T2ConfigPinned`), `test_mutate` D2. Not run: anything needing anvil or the builds.

## Left open, for the next round

1. The forge Safe gate still admits v1.5.0 (T2, above). **(2026-11-08: done on `fix/r8-leftovers`, `FIXES_LEFTOVERS.md`.)**
2. `POTATO_HANDOFF.md` row 5 still waits for an external audit (T1). **(2026-11-08: done on `fix/r8-leftovers`,
   `FIXES_LEFTOVERS.md`.)**
3. The build-dependent suites (the add-on's `EndToEnd`, `Gates`, `Verify`; `test_price_pools`; `test_verify_batch`) must
   run on a box with both builds: their manifests and stub nodes were updated for T9 / T11 without being run.
4. **The sibling add-on branch (C1, C2, C4) moves the add-on's addresses.** No tool here hardcodes add-on bytecode or
   addresses: they come from `docs/portal9/addon/addon-predicted-addresses<.anvil>.json` and the build. What will need
   matching when it lands: the committed `.anvil` predicted file (regenerate), `addon_batch.ADDON_SIGS` (if `addFeed`,
   `setNamedHook` or `setFeedParams` change signature), `addon_batch.FEED_FIELDS` (the `feed(address)` layout, if a gap
   end or a baseline is stored there), the event scan's `ADDON_CLASSES` (a new event is refused until classified),
   and `addon_batch.feed_param_problems` if `minSamples` 15 becomes a floor (`DEFAULT_MIN_SAMPLES` is 10 today).
5. A new price pool's `minLiquidity` is not banded (T10).

## Post-merge: the add-on's C2, and C3's ops run with both builds (branch `fix/r8-addon-tools`, from `e4f17cd4`)

Done by the add-on agent after the merge, with the add-on build and the line's `src` build both present.

- **The 50% pre-check reads `baselineOf`, not `priceOf`** (`addon_batch.py` `feed_baseline`, set-price in
  `expected_call`). The round 8 feed keeps the last price set through `clearPrice`. So a `correct-price` after a
  `stop-price` (or a `clear-price`) is limited against the stopped price, where `priceOf` read 0 and the tool used to
  call it a first price, which the feed now refuses (`ChangeTooLarge`). A feed that does not answer `baselineOf` is
  refused, never read as "no baseline".
- **One unflagged change per block** is modelled twice. `one_change_per_block_problem`: a baseline set in the head block
  refuses an unflagged, different price (a simulation there refuses; rebuild a block later). `batch_price_problem`, in
  `expected_calls` for every op: a batch holds at most one unflagged `setPrice` per asset, because a Safe transaction
  runs in one block. The same price (a new expiry only) and the flag pass, as in the contract.
- **Tests** (`test_addon_batch.py`): `EndToEnd.test_every_op_builds_anchors_and_verifies` now includes `stop-price` and
  `correct-price` (each on an M1 route live on the fake chain; both build, anchor, verify and simulate). New in `Price`:
  the baseline kept through a stop; one change per block; a batch's one unflagged change per asset; a feed without
  `baselineOf`. Mutation check: with the pre-check reading `priceOf` again, three of the four new tests fail. The fakes
  in `test_addon_batch.py` and `test_addon_routes.py` answer `baselineOf` and the head's number.
- **Runs, both builds present:** `test_addon*.py` 111 run, 110 passed, 1 error (`test_addon_deploy`
  `test_a_change_to_the_addon_breaks_the_binding`: Windows will not delete a read-only git object; the box issue above);
  `test_verify_batch.py` 34 passed; `test_acceptance.py` 12 passed. This closes item 3's add-on suites above.
- **Runbook §6.8 H:** one sentence added to "To correct the price" (the baseline kept through a stop, one change per
  block).
- Item 4 above: the predicted file, `ADDON_SIGS`, `FEED_FIELDS` and `ADDON_CLASSES` were matched on `fix/r8-addon`
  (no signature or layout changed; two events classified). `DEFAULT_MIN_SAMPLES` is now 15 (C1; its test and README too).
- **The C4 refusals first:** `named-hook` refuses a swap callback (BEFORE_SWAP or AFTER_SWAP, `HookGatesSwaps`) and, read
  on chain (so `--rpc-url` is now needed to name a hook), an address without code (`HookHasNoCode`), and notes that the
  pin is a code hash, not a proxy's logic; `add-feed` refuses a named hook on a dynamic-fee key (`NamedHookDynamicFee`).
  The tests' plain hook is now `0x...2800` (no swap callback); the real `0x20c0` hook is the refused one.
