# Round 8: keeper fixes (T4 to T8)

Branch `fix/r8-keeper` from `arc-chain` `e4a57239`, 2026-11-06. Scope: the Global Keeper (`keeper/`). Commits prefixed
`Keeper round 8`. Nothing outside `keeper/` changed except this file. `contracts-portal9/src/`, the add-on contracts,
`tools/` and the rest of `docs/portal9/` are untouched. No transaction, no RPC, no keeper started. The owner was asleep, so
each judgement call is written down here with its reason.

| Commit | Item |
|---|---|
| `b9e7e193` | T4: C.4 leaves Portal 9's alerts out; rollback with `send` on |
| `2f08a612` | T5: a Portal 8 plan error is a stall |
| `a40aa205` | T6: the poke's reference is a median of recent blocks |
| `82d9e2b8` | T7: the holder rescan on a live chain; the crank runs it |
| `73aecea8` | T4 follow-up: the rescan alerts that T7 adds to the crank stay out of C.4 too |
| `234dd891` | T8: all six smaller items (the docs part is in the next commit) |
| `bbe51828` | `keeper/HANDOFF.md`: the round 8 record, the alert rows, the three startup refusals |

Line numbers are at `bbe51828`.

## T4. Cutover acceptance and rollback with Portal 9 live

**C.4 is checked in code** (`acceptance`, `keeper/src/core/cutover/store.ts`). The fix is in both the code and the runbook.

- `PORTAL9_ALERTS` and `isPortal9Alert` (`store.ts:103`). They match:
  - `p9:*`, which covers every add-on key (`p9:addon-*`)
  - `p9-*` (`p9-reorg-loop:*`, `p9-receipt:*`)
  - `c9:*`
  - the P9 planner's simulation alert `reverted:<token>:<group>`
  - `silent-noop:p9-fallback:*`
  - the sender's `reverted:` and `silent-noop:` for the `p9` and `addon` modules
  - `holders:<x>:p9[:...]`. The crank raises these since T7 (`73aecea8`).
  - `holder-p9-gate-off`
- `alerts-quiet` leaves those keys out of `alerts` and lists them under `detail.portal9` (`store.ts:165-166`), so they are not dropped silently.
- Still judged:
  - `v4-protocol-fee*`, because it also watches Portal 8 pools
  - `rpc:*`
  - every sender, lane and wallet alert, because the lanes are shared
  - all P6/P7/P8 alerts
- C.2, C.3 and C.5 still read the whole journal, P9 rows included. That is unchanged.
- `/healthz` (`healthy`) does not read alerts, so it needed no change.
- **Rollback step 1** in `keeper/docs/CUTOVER_RUNBOOK.md` §D (`:357`) is now:
  - set `modules.p6p7: false` and `modules.p8: false`, and **leave `"send": true`**
  - why not `send: false`: it stops the Portal 9 cranks, the Portal 9 dividend pushes and the add-on's feed
  - an explicit `false` also cancels that module's pending nonce (R2-K-5)
  - `modules.p8: false` also stops the holder's Portal 8 pushes, so the old keeper's dividend schedule has to restart too
- **Rollback step 2** needed a code change as well. With P9 still sending on the same wallets, `inflight` may never reach 0.
  - New: `cutover-compare.ts inflight --modules p6p7,p8` (`scripts/cutover-compare.ts:239`, `store.ts:68`, `IN_FLIGHT_MODULES_SQL`). It refuses an unknown module name.
- **Rollback step 3** with Portal 9 live:
  - keep `KEEPER_SEND=1`, the keystores and `send: true`
  - set `p6p7.yaml` and `p8.yaml` to `mode: MONITOR`, `send: false`
  - keep `p8.yaml`'s `params.portal` and `params.fromBlock`, because the C9 watch needs them
- Also updated:
  - §B step 4, "at any sign of trouble"
  - §C: a new "C.4 and Portal 9" paragraph (`:335`) and the C.4 row
  - §E: P9 acceptance and P9 rollback, which names `modules.addon`
  - HANDOFF step 5's "Stop all signing now" row, which now says it also stops Portal 9 and the feed
- **Tests** (`keeper/test/cutover.test.ts`, the two `round 8 T4` tests):
  - C.4 passes with only Portal 9 keys firing, and lists all of them under `portal9`.
  - Each still-judged key fails C.4 on its own: P6/P7, P8, `v4-protocol-fee`, `rpc:`, `stuck:`, `wallet-low:`, `module-gated:`, and `holders:*:p8`.
  - `inflight --modules p6p7,p8` exits 0 with P9 and add-on rows pending, exits 2 with a P8 row, and refuses an unknown module.
  - The runbook text asserts the new step 1 and step 2.

## T5. Portal 8 "stoppable" ignored `plan.errors`

- `p8SendStall(actions, results, threw, planErrors = 0)` returns the new stall `plan-error` when the plan recorded any error. These are the lines in `keeper/src/modules/p8/operations.ts`:
  - `:59`: the new `P8Stall` member
  - `:63`: the text
  - `:78`: the new check
- Precedence is `underfunded`, then `plan-error`, then the existing rules.
- **Decision:** an error beside a send that did go out is a stall too. That duty is due and the new keeper is not doing it, and the finding says to treat non-empty `plan.errors` as a stall.
- The crank passes `plan.errors.length` (`keeper/src/processes/crank.ts:311`) and keeps the first five errors on the record as `planErrors`. The preflight's reason names the first one.
- **Tests:**
  - `keeper/test/audit-round8.test.ts`, "round 8 T5":
    - every due duty failing gives no actions, no results, and a stall
    - the preflight is not stoppable, and its reason names the error
    - nothing counts as planned
    - the same ticks with clean plans pass, as a control
  - Two existing source-pin tests (`audit-final-b16.test.ts`, `audit-final-b4.test.ts`) changed one regex each, for the new call shape.
- **Open:** running the Portal 8 cutover tests on real Portal 8 state before the cutover. That needs chain access, which this run did not have.

## T6. Sample-time pushes owned the recorded price

- **Keeper-side only. The recorder's interface is unchanged.** `pokeChecked(asset, tickReadOffChain, maxDevTicks)` already compares the live tick against what the keeper passes in.
- What changed:
  - The keeper now passes the **median of the pool's tick over the last `refBlocks` blocks**, head included, instead of the head's tick (`AddonDuty.reference`, `keeper/src/modules/p9/addon.ts:291`).
  - While the head's tick is more than `maxDevTicks` from that median, the poke is **deferred** (`:356`): nothing is signed, it retries next tick, it counts toward `p9:addon-poke-skip-run`, and `lastRefusal` reads "deferred: ...".
  - A push that lands after the read is refused by the contract at inclusion with `TickMoved`, because the contract checks live against the median.
- The bound:
  - With 9 blocks, a push has to be held for 5 of them, about 2.5 s on Arc and open to arbitrage throughout, before it moves the reference.
  - A one-block push before the public sample time is never written.
- Ticks of past blocks are cached; the head is not, since it is the one block a reorg can still replace.
- **Config:** `p9.yaml` `params.addon.refBlocks`, default **9**, odd, 1 to 63 (`addon.ts:90`, validation `:142`). `1` is the old behaviour.
  - Also updated: `config/modules/p9.yaml.example`, `deploy/EXAMPLES.md`, and the example test.
- **Tests** (`keeper/test/audit-round8.test.ts`, three "round 8 T6" tests):
  - parsing and the median
  - a renewed head push:
    - is deferred with a named detail and reads the right nine blocks
    - releases the lane and retries next tick
    - after three ticks, uses the cache and raises the skip-run alert
    - pokes the median once the push stops
  - noise within the bound is sent at the median, not at the head
  - a push held 4 of 9 blocks is deferred; held 5 of 9, it moves the median (the bound is documented)
  - `refBlocks: 1` is the old behaviour
  - B18's fixtures gained `refBlocks`.
- **Open** (also in HANDOFF "Round 8 fixes"):
  - A trend faster than about 4 to 5 ticks a block stays deferred until it eases.
  - A pusher who moves the head every block can keep a feed deferred until `Stale`. That fails closed and pages.
  - The 9 / 20 pairing was not measured against B18's swap data.
  - The reference reads state at head minus 8.
  - `rehearse-p9.ts --addon` was not re-run on a fork.

## T7. The holder rescan never recovered a lost holder on a live chain

- Each launch's walk is now bounded by the cursor seen when it began: `bound`, kept in `holders:rescan:<module>` (`keeper/src/modules/holders/rescan.ts:46`, `:53`).
  - A record from an older build without a bound ends at the cursor of its next tick.
  - A cursor that went back lowers the bound.
  - Blocks past the bound were read by the regular scan after the walk began. The next round covers them.
- **The crank runs the Portal 9 rescan when it owns Portal 9 dividends**, meaning no `holderFile` or `p9: false`:
  - new loop `p9-holder-rescan`, 1 s (`keeper/src/core/supervisor/crank.ts:58`, `keeper/src/processes/crank.ts:336`)
  - windows of `max(1000, logsRangeMax)` blocks; 1000 is the crank's own holder-scan chunk
- Shared helpers, used by both processes: `holderRescanAlerted` and `p9RescanTargets` (`rescan.ts:82`).
- The holder process is unchanged in behaviour.
- **Tests** (`keeper/test/audit-round8.test.ts`, three "round 8 T7" tests):
  - three launches with the cursor advancing 400 blocks a tick, faster than the 300-block windows:
    - the third launch's lost holder is restored and alerted
    - the first walk ends at its starting cursor
    - a round completes
    - it fails against the old rule, checked by reverting the bound
  - the old-record and cursor-back cases
  - the crank's and holder's wiring, and the target builder
- The B16 rescan test still passes unchanged.
- **Open:** the crank now makes one `eth_getLogs` a second for as long as it runs.

## T8. Smaller items

### Unmarkable pool

- **Resolution.** `p9:unmarkable-pool` now resolves:
  - in `P9Planner.dividends`, for every holder of the page that is excluded (marked by anyone) or under the floor (`keeper/src/modules/p9/planner.ts:237`)
  - in the holder service's P9 loop, on the same two branches (`keeper/src/modules/holders/runtime.ts:156`, `:172`)
- **The `factory()` false positive.** A holder that answers `factory()` is unmarkable only when `token0()`, `token1()`, `coins(0)` or `coins(1)` names the launch token (`#pairOf`, `planner.ts:300`, called at `:291`).
  - A smart wallet that answers `factory()` is paid.
- **Decision:** a pool of another shape that holds the token is paid, as before AF-334. LineControl's venue list is the real defence. A v4 pool's tokens sit in the PoolManager, which answers none of these.
- The B16 rig's unlisted pool now answers `token0()`.

### AR-5 inside `WrappedError`

- `unwrapRevert` (`keeper/src/modules/p9/abi.ts:48`) unwraps `WrappedError(address,bytes4,bytes,bytes)` (`0x90bfb865`), up to 4 levels.
- `ar5Revert` decodes the innermost revert (`keeper/src/modules/p9/ar5.ts:51`).
- `revertText` (`keeper/src/modules/p9/simulation.ts:159`):
  - keeps the inner revert as `inner`, placed before `data`
  - when the 512-character limit is hit it shortens `data`, not the JSON, so the result is still parseable. Before, a long `WrappedError` gave cut, unparseable JSON.

### `refreshBondPrice`

- **Reading of the finding:**
  - `module.plan` already simulates a refresh that the duty plans.
  - But the duty is off by M's ruling (AF-03), so nothing ever simulated the bond read, and `p9:bond-refresh-failed` could not fire.
- **Fix:** `probeBondRefresh` (`planner.ts:370`), run by the monitor for each launch quote (`keeper/src/modules/p9/monitor-runner.ts:66`), with the duty on or off. It:
  - runs only for non-USD quotes with at least one unbonded launch (a bonded launch is read once)
  - runs at most every 100 blocks (`BOND_PROBE_BLOCKS`)
  - simulates `refreshBondPrice(quote)` read-only and never sends
  - feeds the result to `noteBondRefresh`, which now has a new `source: monitor`
- `bondRefreshAction` (`planner.ts:348`) is shared with the duty. The duty's behaviour is unchanged.

### Revoked quote

- The admitted-quote loop now resolves the revoked quote's route alerts when it finds the quote revoked (`settleQuoteRoute`, `monitor-runner.ts:96`, `:116`). That covers `p9:quote-unpriced` and the other route families, plus their `condition:` timers.
- The match is exact on `<family>:<quote>` and `<family>:<quote>:...`.
- **Covered:** the cited loop, for quotes with no launch.
- **Not covered:** a revoked quote that still has launches is checked through the launch loop as before, where its alerts still mean something.

### `skip-run`

A second way for a run to end, besides a proved send:

- **P9:** `settleSkipRuns` (`keeper/src/modules/p9/module.ts:312`, called in the crank at `crank.ts:430`) clears a run after a completed plan of its launch when all of these hold:
  - the target was not planned, refused or held
  - nothing is in flight for it
  - for a crank, its group is due. A group held by its own schedule after a skip keeps its run.
- **Add-on:** a feed sampled inside its spacing, by anyone, ends its run (`addon.ts:342`).
- `clearSkipRun` is in `keeper/src/core/sender/index.ts:145`.
- **Not changed:** holder-module skip runs.

### The three startup refusals

- They are now in the keeper's own docs: `keeper/HANDOFF.md` "Round 8 fixes" (`:1544`), plus the optional-env row. The code:
  - `KEEPER_RPC_DEADLINE_MS` must be at least `KEEPER_RPC_TIMEOUT_MS`: `src/core/config/index.ts:431`
  - with keystores, `KEEPER_LEASE_TTL_MS` must be at least 2 × the deadline: `:484-485`
  - keystores need `KEEPER_RPC_SEND_URLS`: `:482`. Each send URL must also be in `KEEPER_RPC_URLS`: `:446`.
- **For the docs owner:** 03 §4.2 lives in `docs/portal9/`, which is outside this scope, so it was not edited here. It should name the same three refusals.

### T8 tests

All in `keeper/test/audit-round8.test.ts`, "round 8 T8":

- **Unmarkable pool:**
  - a pair and a Curve pool of the token are alerted
  - a pair of other tokens and a `factory()`-only smart wallet are paid
  - the alert resolves on exclusion and on dropping under the floor
  - the holder runtime's two sites are pinned by source
- **WrappedError:**
  - one wrap, two nested wraps, and a long `details` that forces the cut all decode as AR-5, and the JSON stays valid
  - a wrapped non-blocklist revert is not AR-5
  - `noteAr5` holds the target and alerts
- **Bond probe:**
  - fails, then is skipped inside the cadence, then proves and resolves
  - simulated only, never sent
  - USD quotes skipped; a bonded launch read once
  - the runner's wiring is pinned
- **Revoked quote:** exact resolution; another quote's alerts and the same quote's non-route alerts stand.
- **Skip runs:**
  - P9 cases: gone, held by schedule, refused, another launch, in flight
  - the crank's wiring is pinned
  - the add-on case
- **Docs:** the refusals are in HANDOFF and in the code.

## Checks

The keeper uses npm (`package-lock.json`). Dependencies were installed with `npm ci --ignore-scripts`, and node_modules is a real directory in the worktree. Node 24.14.0 is the only version on this machine; the image runs 24.21.

- `npm run typecheck` (`tsc -p tsconfig.json`): clean.
- `node --test --test-reporter=spec --test-skip-pattern="bootstrap: the service stays up with nothing running" "test/**/*.test.ts"` at `bbe51828` (the npm test command, minus one bootstrap test that hangs on Windows; see below): **898 tests, 871 pass, 26 fail, 1 skipped**.
- The same command at `e4a57239`, in a separate worktree, as the baseline: **880 tests, 853 pass, 26 fail, 1 skipped**.
- **The 26 failing test names are identical at both commits** (compared by name). The 18 extra tests at HEAD are the new ones: 2 in `test/cutover.test.ts` and 16 in `test/audit-round8.test.ts`, and they all pass. An earlier full `npm test` run mid-work, with that test unblocked by hand, gave 890 / 862 / 27 / 1; the extra failure was that bootstrap test.

Every failing test also fails at the baseline. The failures come from this Windows machine, not from the round 8 changes. Examples:

- Node 24.14's SQLite ExperimentalWarning lands in children's stderr, which `handoff-check` and the signer tests compare exactly.
- Symlinks and `chmod`.
- POSIX signals for the bootstrap, api and backup children.
- The Dockerfile image checks.

One test file (`handoff-fixes.test.ts`, the bootstrap SIGTERM test) left its child running after `child.kill("SIGTERM")` timed out on Windows. In the first run I stopped that child (my own run's) so the suite could finish. In the final runs that one test was skipped by name, because the tool refused a second process stop; two orphaned harness children from the stopped runs may still be on this machine (`%TEMP%\gk-handoff-fix-*\harness.mjs`, bootstrap mode, which never signs).

## Not done here

- **T5:** the Portal 8 cutover tests on real Portal 8 state. This needs the chain.
- **T6:** a fork re-run of `rehearse-p9.ts --addon` with `refBlocks`; and measuring `refBlocks` / `maxDevTicks` against real swap data.
- **T8:** the 03 §4.2 text in `docs/portal9/`, for its owner.
- **Re-test round:** the review asks for one before mainnet use of any code change from this page (T1). That applies to all of this.
