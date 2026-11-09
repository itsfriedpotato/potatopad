# Round 9 F7: a Portal 8 buy that fails only on its size is a plan error

Branch `fix/r9-keeper-f7` from `arc-chain` `903aa7d9` (the `$AUDIT` tag candidate), 2026-11-08. The finding is F7 of
`docs/portal9/audit/round9/RETEST.md` (on `retest/round9` `923d9239`, section 3, and section 5 "T5 on real Portal 8 state",
mode d). Scope: `keeper/` and this file. Nothing under `AUDITED_PATHS` changed (`tools/portal9-deploy`,
`tools/portal9-broadcast`, `tools/deploy-config`, `tools/portal9-eventscan`), nor any contract or other `tools/` path, so
the tag does not move. No transaction, no RPC, no keeper started: unit tests only.

## 1. The case

The P8 planner tries each due buy lane (`buyAndBurn`, `buyAndAdd`, `buyAndLock`, largest budget first) at its full budget
and halves the size on a sizing revert (`PriceMovedTooFar`, `FillBelowReference`), at most 13 sizes and never under the
quote's floor. At `903aa7d9` (`keeper/src/modules/p8/runtime.ts:200-219`), when every size reverted that way the loop ended
with no action and nothing in `plan.errors`. Round 8's T5 makes a plan error a `plan-error` stall, and the cutover preflight
reads only that, so such a tick counted the launch as planned. T5's fork run (mode d: the three executors reverting
`PriceMovedTooFar` on every call) gave 34 reverts, 0 plan errors and `cutover-compare.ts preflight` exit 0, "stoppable",
with 39.74 and 20.90 ARGUS of buys still due.

## 2. The change

All in `keeper/src/modules/p8/runtime.ts` (line numbers on this branch):

- `:20` `SIZING` is a Map from selector to error name; `SIZING.has` is unchanged, `SIZING.get` names the error.
- `:202-203` per lane: `stopped` (the halving ended on a pending target or on a non-sizing error, which is already in
  `errors`), `last` (the last size tried), `sizes` (how many were tried) and `names` (the sizing errors seen).
- `:207`, `:221` set `stopped` at those two breaks; `:224-226` record the name, the size and the count before halving.
- `:232-234` when the lane ends with no chosen action, not stopped, after at least one size: push
  `{ target: p8:<token>:<kind>, error: "SizingExhausted: <kind> on <token> reverted <names> at every size from <budget> down to <last> (<n> sizes, floor <floor>)" }`.
  `<names>` is each sizing error seen, in order, joined by " or ". For T5's `buyAndAdd` (39.74 ARGUS, floor 0.1) the
  message is about 200 characters (9 sizes, down to 0.155234375), under the record's 300-character cut
  (`operations.ts:141`). T5's 34 reverts fit this count: 9 sizes for 39.74 and 8 for 20.90 make 17 a
  plan, on two ticks of that launch.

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
Mode d now ends at exit 2, not 0.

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
not check whether a real launch is in that state, and this fix ran no RPC. Before the cutover, either check the live set
(the new keeper's `p8:cutover-pass` record names it on the tick that plans that launch; a `p8:stagnant` alert on a buy
budget is a lead), or decide in advance what the runbook does then (for example raise that quote's floor, or stop the old
keeper knowingly with the launch named). A floor change is not free: the floors are in `p8LiveGate`'s fingerprint
(`operations.ts:11-21`), so editing `p8.yaml` closes the P8 gate until the keeper restarts with it, and the pass starts
again from nothing (`p8.test.ts` "live failover gate revokes queued policy after disable, decision or floor change").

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

`keeper/test/audit-round9-f7.test.ts` (new), on the P8 runtime with a stub RPC (floor 1 raw):

| Test | What it pins |
|---|---|
| `round 9 F7 (T5 mode d): the three executors revert PriceMovedTooFar at every size ...` | Mode d in a unit: the claim planned, each lane tried at 11, 5, 2, 1 (the fall-through), three SizingExhausted errors with exact text; the crank's tick body (`crank.ts:297-313`) records a `plan-error` stall; `cutover-compare.ts preflight` (its `main`, in process) on that file store exits **2** naming `SizingExhausted`. Control: the same tick without the errors (the keeper before the fix) exits **0** |
| `round 9 F7: the 13-size cap ends the halving above the floor ...` | A budget of 2^20: 13 sizes, the last 256, still SizingExhausted with that size; mixed sizing errors are both named |
| `round 9 F7: a sizing revert at full size that passes below it is no plan error ...` | Existing behaviour: 11 reverts, 5 passes, the safer half 2 passes and is planned; passing at 5 only, the safer half's revert keeps 5; no error either way, and the next lane is not tried |
| `round 9 F7: a pending target ends the halving with no plan error ...` | Pending before the plan (no simulation of that lane) and pending after one sizing revert (the halving stops there): no error for that lane |
| `round 9 F7: a sizing revert then another fault is one plan error ...` | Sizing then a plain fault: exactly one error, the fault; the next lane passes and acts. The largest lane exhausted beside a passing lane: the buy is planned, the exhausted lane named, and `p8SendStall` says `plan-error` |

**Mutation check** (Node 24.11.0, WSL; each mutant applied to `runtime.ts`, the new file run, the file restored and
compared byte for byte):

| Mutant | Result |
|---|---|
| M1: the push removed (`if (false)`, the keeper before the fix) | 4 of 5 fail (mode d, step cap, pending, fault); the passing-size test passes, as it must |
| M2: the `!stopped` guard dropped | 2 of 5 fail (pending after a sizing revert, sizing then a fault) |
| M3: `last` recorded after the halving (off by one) | 2 of 5 fail (mode d, step cap) |

After restoring: 5 of 5 pass.

## 7. Suite

Node 24.11.0 and npm 11.6.1 in WSL Ubuntu (the version `keeper.yml` and both keeper Dockerfiles pin), on a copy of this
tree: `npm ci --ignore-scripts` (RETEST's recipe), `npm run typecheck` (tsc; `node --test` does not typecheck), `npm test`,
`npm run test:a6`.

| Step | Result | Time |
|---|---|---|
| `npm ci --ignore-scripts` | clean, 0 vulnerabilities | |
| `npm run typecheck` | exit 0 | |
| `npm test` (Foundry 1.7.1 `anvil`, `cast` on PATH) | **907: 905 pass, 0 fail, 2 skip**; at `903aa7d9` 902: 900 pass, 2 skip. The 5 more are this file's; the 2 skips are RETEST's (root reads everything; the external ledger snapshot is absent) | 85 s |
| `npm run test:a6` | **1 / 1** (10,000 sends) | 504 s |

A first `npm test` run without Foundry on PATH failed 39 and cancelled 13, every one a test that spawns `anvil` or
`cast` (ENOENT); with it on PATH, none fail.

## 8. Not done

- No fork run: mode d on the fork is reproduced as a unit test only.
- `keeper/HANDOFF.md` and `keeper/docs/CUTOVER_RUNBOOK.md` are not edited; the preflight's reason carries the new error's
  name and sizes.
- O4 (the preflight names a plan error only when it is the latest record) is unchanged.
