# Round 9 F7: a Portal 8 buy that fails only on its size is a plan error

Branch `fix/r9-keeper-f7` from `arc-chain` `903aa7d9` (the `$AUDIT` tag candidate), 2026-11-08. The finding is F7 of
`docs/portal9/audit/round9/RETEST.md` (on `retest/round9` `fa781e8f`, section 3 F7, and section 5 "T5 on real Portal 8
state", mode d). Scope: `keeper/` and this file. Nothing under `AUDITED_PATHS` changed (`tools/portal9-deploy`,
`tools/portal9-broadcast`, `tools/deploy-config`, `tools/portal9-eventscan`), nor any contract or other `tools/` path, so
the tag does not move. No transaction, no RPC, no keeper started: unit tests only.

**The gate this protects** is the keeper cutover's "may the old keeper be stopped": `docs/portal9/deploy/DEPLOY_RUNBOOK.md`
§10 items 1 to 3 (failover on, then `cutover-compare.ts preflight`; "anything else ... is a wait, never a stop of the old
keeper") and `keeper/docs/CUTOVER_RUNBOOK.md` §B step 0 ("Do not start step 1 before exit 0. If it does not get there, fix
the reason it names, or abandon the cutover"). Not the tag, not deploy day.

## 1. The case

The P8 planner tries each due buy lane (`buyAndBurn`, `buyAndAdd`, `buyAndLock`, largest budget first) at its full budget
and halves the size on a sizing revert (`PriceMovedTooFar`, `FillBelowReference`), at most 13 sizes and never under the
quote's floor. At `903aa7d9` (`keeper/src/modules/p8/runtime.ts:200-219`), when every size reverted that way the loop ended
with no action and nothing in `plan.errors`. Round 8's T5 makes a plan error a `plan-error` stall, and the cutover preflight
reads only that, so such a tick counted the launch as planned.

T5's fork run (mode d, RETEST section 3 F7): the three Portal 8 executors' code replaced by code that always reverts
`PriceMovedTooFar(0,0)` (`0x3992b8cb`). On launch `0xf32e5af59485aec214e85f787339021d65e19e61`, `buyAndBurn` 20.898538 and
`buyAndAdd` 39.743184 ARGUS were due; each of its two planning ticks simulated `buyAndAdd` at 9 sizes (39.74 down to 0.155)
and `buyAndBurn` at 8 (20.90 down to 0.163), all reverting, and stopped at the 0.1 ARGUS floor: 34 reverts, `plan.errors`
empty, no stall, no buy row in `tx_journal`, no alert. The preflight printed `oldKeeperStoppable: true`, `reasons: []`,
`p8.stall` null, and exited 0.

## 2. The change

All in `keeper/src/modules/p8/runtime.ts` (line numbers on this branch):

- `:20` `SIZING` is a Map from selector to error name; `SIZING.has` is unchanged, `SIZING.get` names the error.
- `:202-203` per lane: `stopped` (the halving ended on a pending target or on a non-sizing error, which is already in
  `errors`), `last` (the last size tried), `sizes` (how many were tried) and `names` (the sizing errors seen).
- `:207`, `:221` set `stopped` at those two breaks; `:224-226` record the name, the size and the count before halving.
- `:232-234` when the lane ends with no chosen action, not stopped, after at least one size: push
  `{ target: p8:<token>:<kind>, error: "SizingExhausted: <kind> on <token> reverted <names> at every size from <budget> down to <last> (<n> sizes, floor <floor>)" }`.
  `<names>` is each sizing error seen, in order, joined by " or ". For T5's `buyAndAdd` (39.743184 ARGUS, floor 0.1)
  the message is about 200 characters (9 sizes, down to 0.1552468125), under the record's 300-character cut
  (`operations.ts:141`).

This is RETEST's proposed shape ("keep the last sizing revert; when the loop ends without `chosen` and without the
`pending(action)` break, push one entry to `errors` for that target"), with two choices made here: the entry names the
error (`PriceMovedTooFar`, `FillBelowReference`) and the first and last size, not the revert's raw data (its arguments,
e.g. `(0,0)`, are not decoded); and a lane that ended on a non-sizing error after sizing reverts gets no second entry,
since that error is already pushed (`:220`). It flows through round 8's T5 path unchanged; no new stall kind.

The lane fall-through is unchanged: the next lane is still tried and may act, so a plan can now hold a later lane's action
beside an earlier lane's SizingExhausted. Within a lane, every path that chooses an action (at full size, or at a smaller
size and its "safer" half) runs the same simulations and gives the same action as before, and the pending and non-sizing
breaks give the same errors; the push is reached only when that lane chose nothing on its own sizing reverts. The
simulations and RPC calls are the same in every case. `crank.ts`, `operations.ts` and `cutover-compare.ts` are untouched
(three tests pin `crank.ts:311-312`).

## 3. Behaviour at cutover

The SizingExhausted entry goes where every plan error goes: `plan.errors`, then `p8SendStall(..., plan.errors.length)`
(`operations.ts:78`), which returns `plan-error` even when another action of the tick went out (the error check comes before
the `submitted` check: that duty is due and the new keeper is not doing it). `recordP8Pass` then breaks the live window
(every `planned_at` cleared, `liveSince` reset) and keeps the first five errors on the record. The preflight is not
stoppable (exit 2); when the latest record is that tick, its reason names it:
`... (the last tick could not send: a due duty of the planned launch failed simulation or its read (plan errors); first: p8:<token>:buyAndBurn: SizingExhausted: buyAndBurn on <token> reverted PriceMovedTooFar at every size from ...)`.
Mode d now ends at exit 2, not 0, which under DEPLOY_RUNBOOK §10 item 2 and CUTOVER_RUNBOOK §B step 0 is a wait: fix the
named reason or abandon the cutover.

O4 still applies: the preflight names a plan error only when the latest record is the stall. With 11,978 launches planned
one a second, a later clean tick leaves only "not a full pass yet: N of M planned", and `windowBrokenBy` holds only the
latest tick's reason. That fails closed; finding the cause means reading the `p8:cutover-pass` record (or running the
preflight) on a tick that planned that launch. Not changed here.

## 4. Behaviour in live operation (not only at cutover)

What a Portal 8 plan error does, read from the code at `903aa7d9`, and so what the new one does:

- **No send is held back.** The crank submits `plan.actions` before it computes the stall (`crank.ts:302-308`), so the
  claim and any lane that passed still go out. The rotation moves to the next launch on the next tick (`p8Index++`). Other
  launches and other lanes are not blocked.
- **No backoff, no retry change.** The launch is planned again at its next turn in the rotation, re-simulating up to 13
  sizes per lane, as before the fix (the cost is unchanged; the fix adds no RPC).
- **No alert of its own.** P8 raises nothing on a plan error and logs nothing for it; it is on the `p8:cutover-pass`
  record (`planErrors`, `stall`, `windowBrokenBy`). A budget that stays unspent is still seen by the P8 monitor, as before
  the fix: `p8:stagnant:<token>:<field>` when it has not decreased for 24 h, `p8:threshold:<token>:<field>` above the
  quote's threshold (`runtime.ts:132-136`).
- **The pass window breaks**, which matters only to the preflight and to `p8:launch-unplanned:*`: a broken window resolves
  every such alert, and the alert needs a window that held for a whole pass window (`p8PassWindowMs`, about 10 h at 11,978
  launches) to fire. One launch that stays sizing-exhausted breaks the window once a rotation (about 3.3 h), so that alert
  can never fire for any launch while the state lasts. This is the same as any persistent T5 plan error (O4), now reachable
  by a sizing-only failure too. Before the fix such a launch counted as planned, and only the monitor's alerts above showed
  it.
- **The holder service is untouched.** `holders/p8.ts:63` plans with scope `holders`, which skips the lane loop
  (`runtime.ts:195`), so the new error never appears there.

**A decision for the team, not built around.** If a real Portal 8 launch has a buy budget at or over its quote's floor and
its pool cannot take even a floor-sized buy (`PriceMovedTooFar` at the floor), or its price sits past the reference for
hours (`FillBelowReference`), the preflight will now never say stoppable, and nothing in the keeper escapes it. RETEST did
not check whether a real launch is in that state, and this fix ran no RPC. The runbooks' answer to a named reason is a wait
(DEPLOY_RUNBOOK §10 item 2, "never a stop of the old keeper"; CUTOVER_RUNBOOK §B step 0, "fix the reason it names, or
abandon the cutover"). Fixing a sizing reason means the market taking a size again (a reference that catches up, liquidity
added) or a different floor for that quote, and a floor change is not free: the floors are in `p8LiveGate`'s fingerprint
(`operations.ts:11-21`), so editing `p8.yaml` closes the P8 gate until the keeper restarts with it, and the pass starts
again from nothing (`p8.test.ts` "live failover gate revokes queued policy after disable, decision or floor change").
Stopping the old keeper with the launch named would be a decision against §10 as written. Before the cutover it is worth
checking the live set: the new keeper's `p8:cutover-pass` record names such a launch on the tick that plans it, and a
`p8:stagnant` alert on a buy budget is a lead.

## 5. The same pattern elsewhere in `keeper/src`

The P8 buy lanes are the only halving of a send's size in the keeper. The other retry-or-skip loops, none the same gap:

- `src/core/rpc/pool.ts:821-831`: the `getLogs` window halves on a size-suspect refusal, but only while wider than one
  block; at one block the error is thrown (`:831`), never swallowed.
- `src/modules/p9/planner.ts:157-209` (`cranks`): no client-side sizing; the executor sizes itself. A simulated skip with a
  contract reason is rescheduled (`:192-195`, `reschedule` `:211-226`: DUST, RATE, ROOM, BUCKET); a revert with no reason
  backs off and raises `reverted:<token>:<group>` from the second failure (`:198-205`). A buy budget that stays high raises
  `p9:buy-backlog:<token>` (`src/modules/p9/monitor.ts:655`). Portal 9 has no old keeper and no stoppable verdict.
- `src/modules/p9/addon.ts:382`, `:408`: a deferred or refused poke counts toward `p9:addon-poke-skip-run:<asset>`
  (`recordSkipRun`, `src/core/sender/index.ts:150-161`, alerts at the run threshold).
- `src/modules/p6p7`, `src/modules/v3`, `src/modules/legacy`, `src/modules/holders`: no size retry loop.

## 6. Tests

In `keeper/test/audit-round8.test.ts`, beside "round 8 T5" (section "round 9 F7"), on the P8 runtime with a stub RPC
whose executor simulations answer per kind and size. The first two use T5's figures (18 decimals, floor 0.1 ARGUS):

| Test | What it pins |
|---|---|
| `round 9 F7: every buyAndBurn size reverting PriceMovedTooFar (0x3992b8cb) is one plan.errors entry naming p8:<token>:buyAndBurn, a plan-error stall, and a preflight that is not stoppable and names it` | The revert's selector is `0x3992b8cb`; `buyAndBurn` 20.898538 ARGUS tried at 8 sizes, down to 0.163269828125; exactly one entry, target `p8:<token>:buyAndBurn`, exact text; the claim still planned; the crank's tick body (`crank.ts:297-313`) gives `p8SendStall` `plan-error`; `cutover-compare.ts preflight` (its `main`, in process) on that file store exits **2**, `oldKeeperStoppable` false, the reason naming the entry. Control, the keeper before the fix (the same tick without the entry): exit **0**, `oldKeeperStoppable` true, `reasons` [], the fork's output |
| `round 9 F7: T5 mode d's launch (buyAndAdd 39.743184, buyAndBurn 20.898538 ARGUS, every executor reverting) ...` | 9 and 8 sizes (17 reverts a tick, the fork's 34 over two ticks), the larger lane first, one entry per lane, each under 300 characters |
| `round 9 F7: the 13-size cap ends the halving above the floor ...` | A budget of 2^20 at floor 1: 13 sizes, the last 256, still an entry naming that size; mixed sizing errors are both named |
| `round 9 F7 control: a sizing revert at the full amount that passes at half plans with no plan error ...` | Passing at half only: the half is planned (the existing "safer" probe tries the quarter, which reverts, and keeps the half). Passing at half and below: the probe's quarter passes and is planned, as before the fix. No entry either way; the next lane is not tried |
| `round 9 F7 control: a pending action still breaks the halving with no plan error ...` | Pending before the plan (that lane is not simulated) and pending after one sizing revert (the halving stops there): no entry for that lane |
| `round 9 F7: a sizing revert then another fault is one plan error, the fault ...` | Sizing then a plain fault: exactly one error, the fault, and the next lane acts. The largest lane exhausted beside a lane that passes: the buy is planned, the exhausted lane named, `p8SendStall` `plan-error` |

**Mutation check** (Node 24.11.0, WSL; each mutant applied to `runtime.ts`, `audit-round8.test.ts` run, the file
restored and compared byte for byte):

| Mutant | Result |
|---|---|
| M1: the push removed (`if (false)`, the keeper before the fix) | 5 of the 6 F7 tests fail, the first case included; the half-size control passes, as it must |
| M2: the `!stopped` guard dropped | 2 fail (pending after a sizing revert; sizing then a fault) |
| M3: `last` recorded after the halving (off by one) | 3 fail (the first case, mode d's launch, the step cap) |

Round 8's 16 tests in the file pass under every mutant. After restoring: 22 of 22.

## 7. Suite

Node 24.11.0 and npm 11.6.1 in WSL Ubuntu (the version `keeper.yml` and both keeper Dockerfiles pin), on a copy of this
tree: `npm ci --ignore-scripts` (RETEST's recipe), `npm run typecheck` (tsc; `node --test` does not typecheck), `npm test`,
`npm run test:a6`.

| Step | Result | Time |
|---|---|---|
| `npm ci --ignore-scripts` | clean, 0 vulnerabilities | |
| `npm run typecheck` | exit 0 | |
| `npm test` (Foundry 1.7.1 `anvil`, `cast` on PATH) | **908: 906 pass, 0 fail, 2 skip**; at `903aa7d9` 902: 900 pass, 2 skip. The 6 more are round 9 F7's; the 2 skips are RETEST's (root reads everything; the external real snapshot is absent) | 86 s |
| `npm run test:a6` | **1 / 1** (10,000 sends) | 486 s |

On this commit's tree. An earlier run of this branch (the tests then in their own file, 907: 905 pass, 2 skip; a6 1 / 1)
first ran `npm test` without Foundry on PATH: 39 failed and 13 were cancelled, every one a test that spawns `anvil` or
`cast` (ENOENT); with it on PATH, none fail.

## 8. Not done

- No fork run: mode d is reproduced as unit tests with the fork's figures and revert only.
- `keeper/HANDOFF.md` and `keeper/docs/CUTOVER_RUNBOOK.md` are not edited; the preflight's reason carries the new error's
  name and sizes.
- O4 (the preflight names a plan error only when it is the latest record) is unchanged.
