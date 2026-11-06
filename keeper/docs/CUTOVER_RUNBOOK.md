# Cutover runbook: Potato's Railway keeper (Portals 6/7/8) → the Global Keeper

Written 2026-10-07, branch `codex/argus-gk5-handoff-fixes`. **M's direction: once it is proven to work as intended,
run only the Global Keeper (GK).** This runbook is the proof and the switch: a shadow phase (§A), the cutover
sequence (§B), an acceptance window with measurable criteria (§C), a rollback (§D), and Portal 9 (§E).

The HANDOFF checklist (`keeper/HANDOFF.md`, steps 0–6) gets the GK running at `KEEPER_SEND=0`. This runbook starts
there. Inputs Potato supplies are in HANDOFF §D (rows **C1–C3**): the old keeper's wallet addresses, its Railway
service name, and the shadow-period length.

**Names.** *Old keeper*: the keeper Potato runs on Railway today for Portals 6, 7 and 8. Its code is not in this
repository's keeper and was not read here; whether it is `contracts-ark/tools/keeper/` is unverified. The comparison
below does not depend on that: it reads the old keeper's transactions from the chain. *GK*: this keeper.

**Command.** Both checks are one read-only script, `node /app/scripts/cutover-compare.ts` (in the image; `--help`
for every flag and exit code). It opens no key, signs nothing, sends nothing, opens the store read-only and sends
the RPC pool's read methods only. Run it in the GK service shell, where `KEEPER_DB_PATH` and `KEEPER_RPC_URLS` are
set (as in HANDOFF step 5; unverified on Railway). Exit codes: **0** pass, **1** usage or runtime error, **2**
differences or a failed criterion, **3** incomplete: the output is not evidence yet. A third mode, `inflight`, lists
what the GK still has in flight (rollback, §D).

## 0. Before the shadow phase

1. **HANDOFF steps 0–4 done**, the GK running at `KEEPER_SEND=0` with `p6p7.yaml` `mode: MONITOR`, `send: false`,
   no keystore variables, the external monitor (step 4) live (**required before `KEEPER_SEND=1`: AF-238, M 2026-10-26,
   run B14; the api watchdog of run B13 cannot page when the whole service, its host or the webhook channel is down**).
   P9 `OFF` (§E).
2. **This build deployed.** It adds migration 020: `target_history` (what the GK planned) and `crank_uptime` (when
   its crank was running), both described in §A.3. The shadow record starts when 020 is applied: any part of a
   window before that, or while the crank was not running, reports `uncovered` and the run exits 3.
3. **The P6/P7 registry is complete.** `/status` → `portals[]` for both P6/P7 portals
   (`0xa5628a11c412596e1f63b75a2c0284f843c549d6`, `0xb021be536808f551b31789422fd28a6c9c6e97da`):
   `registrySeen == registryExpected`, `censusAt` set (the first full census finished), `tailAt` under 5 min old,
   and no `registry-gap:*` or `census-stale:*` alert. This is H18 (the full P7 census on QuickNode). Until it holds,
   the shadow command exits 3: a launch the GK has not discovered cannot be told apart from another product line.
4. **The wallets are disjoint.** The GK's wallets are fresh keys created on Potato's side (H2); no old-keeper key is
   ever put in `KEEPER_KEYSTORES` (H9). Check it with the old keeper's addresses (public, so a variable is fine):
   ```sh
   OLD=0xOLD1,0xOLD2 node -e 'const o=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const old=new Set(process.env.OLD.toLowerCase().split(","));const both=o.wallets.filter(w=>old.has(w.address.toLowerCase()));console.log(both.length?"SHARED: "+both.map(w=>w.address).join(","):"disjoint");process.exitCode=both.length?1:0' /state/config/operations.json
   ```
   Expect `disjoint`. `SHARED` is a stop: replace that GK key (H2). Why it matters is in §B. During the shadow
   `wallets[]` may still be empty (the HANDOFF template has `[]`), and then this passes trivially. **Run it again at
   §B step 3**, after the GK's keystores and `wallets[]` are in place.
5. **Team answers that change what the GK must take over** (HANDOFF §2):
   - **H12, Portal 8.** The GK runs P8 as `MONITOR` today and plans no P8 sends at `KEEPER_SEND=0`, so the shadow
     can only **list** the old keeper's P8 duties (`notCompared`), not compare them. Stopping the old keeper stops
     P8 work unless both GK paths are configured at cutover:
     - **crank duties** (`claimTreasury`, `buyAndBurn`, `buyAndAdd`, `buyAndLock`): `p8.yaml` `mode: CRANK`,
       `send: true`, `params.failover.enabled: true`, a non-empty `params.failover.teamDecision` and
       `params.failover.floors` (`src/modules/p8/config.ts`), and `send.json` `modules.p8: true`. The gate is
       `p8LiveGate` in `src/modules/p8/operations.ts`.
     - **dividend claims** (`claimDividendsFor`): the crank never sends these (it plans P8 with scope `crank`,
       `src/processes/crank.ts`). They come from the **holder process** (`src/processes/holder.ts`), which needs
       `operations.json` `holderFile` with a P8 entry, holder-role wallets in `wallets[]`, `KEEPER_HOLDER_KEYSTORES`
       and `KEEPER_HOLDER_PASSWORD_FILE` (HANDOFF 1.3, 1.4), and `send.json` `modules.holders: true` as well as
       `modules.p8: true`. The holder gate also requires `p8LiveGate` (`src/processes/holder.ts`), so dividend
       claims need **the whole crank-duty configuration above as well** (`mode: CRANK`, `send: true`, failover
       enabled with a team decision and floors) and `KEEPER_SEND=1`. Dividends cannot be taken over on their own.

     Both are the team's decision (H12), and it has to be made before §B step 1, or P8 needs another keeper. The
     shadow's `notCompared[]` shows which of these kinds the old keeper actually sends.

     **Decided (AF-25, the dev team's decision CONFIRMED by M, 2026-10-16): the GK's Portal 8 failover crank is on
     at cutover.** Configure the crank duties above (record `params.failover.teamDecision` as e.g. `"AF-25: P8
     failover on at cutover (M, 2026-10-16)"`), and the old keeper is stopped only after
     `cutover-compare.ts preflight` says `oldKeeperStoppable: true` (§B step 0). Reason: stopping the old keeper with
     the failover off leaves Portal 8 launches uncranked with no alert (RV1 §4, I10 cutover). Dividend claims follow
     the holder path above if the team also moves them; the preflight covers the crank duties.
     **Run B13 (2026-10-26), Portal 8 dividend pushes stay with the old keeper after the crank cutover** (M's
     decision, following Andrew's O1): stopping the old keeper's cranks (§B step 1) is the AF-25 cutover above and is
     unaffected; its **dividend pushes keep running** (a separate schedule on its side, or its service kept for them
     alone, C2) until the GK's holder path can find every Portal 8 holder and is proved. Run B13 item 3 gives the
     holder process a batched, bounded census (`P8Reader.censusHolders`: 100 tokens per `eth_getLogs`, windows of the
     widest span the endpoints take, 8 windows a tick; `/status` `p8Holders`); before it, one launch's one page a
     tick could not converge at Portal 8's launch rate. **Run B14 item 2 (2026-10-26): the census runs in census
     mode, `holderFile` `p8: "census"`** (the holder census runs and `/status` `p8Holders` reports it with
     `mode: "census"`; no Portal 8 dividend push is ever planned or sent, whatever `send.json` says), so it runs and is
     proved on this host while the Portal 9 holder pushes are on (`modules.holders: true`), which `p8: true` with
     `modules.holders: false` could not. **Proof before switching `holderFile` to `p8: true`** (census and pushes,
     gated by `send.json` `holders` and `p8` and the P8 live gate): (1) `p8Holders.behind` is 0 and `caughtUp` equals
     `launches` for a full day while launches keep being found (`estimatedTicksLeft` 0, no `reset` in that day);
     (2) a 24 h window of the old keeper's `claimDividendsFor` recipients (its sends over that window,
     `cutover-compare.ts shadow`) is within the GK's `holders` rows for those tokens (every recipient the old keeper
     paid is a holder the GK knows); ~~(3) one P8 pass of the holder planner at `modules.holders: false` planned
     pushes (the plans are logged, nothing sent)~~ (3) run B14: census mode plans nothing, so the planner's first
     proof is its first pushes: switch to `p8: true` at a quiet hour, watch `/status` `sends[]` and the
     `silent-noop:p8:*`, `reverted:p8:*`, `module-gated:*` and `p8:*` alerts for the first rotation, then stop the old
     keeper's `claimDividendsFor` schedule (C2); a short overlap costs paid no-ops (criterion C.2 counts them), the
     gap the other way leaves pending dividends claimable later, not lost. ~~Until then run with no P8 entry in
     `holderFile`, or `p8: true` with `modules.holders: false` (the census runs, nothing pushes).~~ Until then run
     with `p8: "census"` (or no P8 entry); `p8: true` with `modules.holders: false` still only runs the census, but
     on this host `modules.holders` is true for Portal 9. Stopping the old keeper's dividend pushes before that proof
     leaves Portal 8 holders unpaid.
     **Run B16 (2026-10-30, Andrew round 7):** proof (1) is judged on cursor lag: `caughtUp` counts the launches whose
     holder cursor is within `p8Holders.lagBlocks` of the head (one round of the census over every group, at least
     120 blocks); before run B16 it counted only cursors exactly at the head, which above 800 launches never held for
     all of them at once, so proof (1) could not pass (`atHead` keeps the old count, for information). Holder push
     mode (`p8: true`) plans at the holder's own head, within `P8_REGISTRY_HEAD_LAG_BLOCKS` (120) of the crank's
     registry cursor either side; before run B16 it required the two to be equal and threw on every tick.
     **Run B16b (2026-10-30):** `lagBlocks` follows the holder tick: it is counted in the blocks one tick spans
     (`p8Holders.blocksPerTick`: ⌈`holders.json` `intervalMs` / 500 ms⌉, Arc's block time, or the head's advance
     measured since the previous tick when that is more), at least 60 ticks of them and at least 120 blocks. At
     `intervalMs` 1000 it is run B16's value (120 up to about 24,000 launches); at 10000 it is ten times that. Before
     run B16b it assumed two blocks a tick whatever `intervalMs` said, so a slow tick (2,000 launches at 60 s: cursors
     up to 240 blocks behind) could never pass proof (1); now a slower tick widens the tolerance instead.

     **Who pushes Portal 8 dividends, phase by phase (run B16).** One wallet set pushes them at any time, except the
     short overlap at the switch:

     | Phase | Portal 8 cranks (`claimTreasury`, `buy*`) | Portal 8 dividend pushes (`claimDividendsFor`) |
     |---|---|---|
     | §A shadow (GK at `KEEPER_SEND=0`) | old keeper | old keeper |
     | §B step 0 (GK's P8 failover crank live, preflight) | old keeper and the GK's crank wallets | old keeper |
     | §B step 1 (`STOP`) until the census is proved (`holderFile` `p8: "census"`) | GK crank wallets | **old keeper** (its dividend schedule only, C2) |
     | Proof (1) by cursor lag for a full day and proof (2) passed, then `holderFile` `p8: true` | GK crank wallets | GK holder wallets from their first clean rotation (proof (3)); the old keeper's dividend schedule is stopped right after, a short overlap |
     | After | GK crank wallets | GK holder wallets |

     The old keeper keeps pushing until the new census is caught up by cursor lag and the new holder push has run
     cleanly; nothing in the GK stops it, and the GK never pushes Portal 8 dividends before `p8: true`.
   - **H11, Portal 7 conversion.** The GK's P6/P7 duties are `collect()` on the locker, `distribute()` and
     `claim(creator)` on the splitter. If the old keeper converts through another call (for example a keeper
     forwarder), those transactions show as `unclassified` in the shadow, and taking them over is a code change.

## A. Shadow phase: GK at `KEEPER_SEND=0` beside the old keeper

Nothing needs coordinating: at `KEEPER_SEND=0` with no keystores the GK has no lanes and signs nothing (HANDOFF 1.4,
3.5). The old keeper keeps running unchanged.

### A.1 Length: ~~open item C3 (Potato with M): 24 h or 72 h~~ C3 ruled: 72 h as three 24 h windows (M, 2026-10-07; recorded run B13, 2026-10-26)

- **A 24 h window contains one full P6/P7 census.** The full pass runs at most once every 24 h
  (`src/modules/p6p7/runtime.ts`, `scan(full)`; `CENSUS_MS` 86,400,000 in `discover.ts`); the tail pass runs every
  90 s. A window shorter than 24 h can miss the one pass that reaches every launch.
- **It covers each hour of the day once**, so the busy and quiet periods of trading, and so of fee accrual and
  old-keeper activity, are both in it.
- **Shadowing costs time only**: no gas, no risk. Running it longer delays cutover and changes nothing else.
- **It can be re-run later.** `target_history` keeps closed rows for `KEEPER_RETENTION_DAYS` (default 14), so a
  window can be compared again with other flags.

~~**Open item C3 (Potato with M); neither figure is chosen here.** The reasons for **24 h** are above. HANDOFF H10 asks
for a **72 h** SEND=0 run "with persistent restarts": the restarts are the part a 24 h run does not test. If 72 h
stands, run the comparison over each of the three 24 h days; all three must pass, and at least one GK restart (a
redeploy) falls inside them. The period chosen goes in HANDOFF §D row C3.~~
**Ruled by M on 2026-10-07 (recorded here run B13, 2026-10-26): 72 h, run as three 24 h comparison windows (§A.2,
one `cutover-compare.ts shadow` per day), all three passing, with at least one GK restart (a redeploy) inside
them; a restart outside the windows does not count.** Source: contracts `docs/portal9/DECISIONS_REGISTER.md`
DR-OPS-20 item 1 and DR-OPS-21. The reasons for 24 h above are why each window is a day; H10's restarts are why there
are three. HANDOFF §D row C3 says the same.

### A.2 What the shadow must show, and where to read it

Start the window only when §0 item 3 holds. At its end, in the GK service shell:

```sh
node /app/scripts/cutover-compare.ts shadow --wallets 0xOLD1,0xOLD2 \
  --from 2026-10-08T12:00:00Z --to 2026-10-09T12:00:00Z > /state/shadow-day1.json; echo "exit $?"
```

(`--from-block N --to-block M` also works. `--skew-sec` is the tolerance between block time and the GK's clock,
default 120.) Copy each report off the volume. The last passing one is the gas baseline for §C.

| Must show | Pass when | Where |
|---|---|---|
| **It discovers every launch the old keeper serves** | `summary.unclassified` = 0, with no entry whose `why` is "…on an address that is not a launch in the Global Keeper's registry", and `registry[]` seen = expected | report `unclassified[]`, `registry[]`; `/status` `portals[].registrySeen`, `registryExpected`; no `registry-gap:*` |
| **It plans the same duties** | `summary.missed` = 0 and `summary.withheld` = 0. Every P6/P7 duty the old keeper proved on chain (`matched`) had a GK target open at that moment that its price gate was not holding back (`withheld`: `price-unavailable` or `pool-price-drawdown` at that moment) | report `summary.matched`, `missed[]` (each with `hash`, `kind`, `token`, `reason`), `withheld[]` (with `gate`) |
| **Extra planned work is explained** | each `extra[]` entry with `max_value_usd` ≥ $1 (`summary.extraOverUsd1`) is explained. Smaller extras are expected, because the GK's floor is $0.01 (`src/core/planner/index.ts` `floorUsd`) and the old keeper has its own thresholds | report `extra[]`, sorted by value, `open: true` if still waiting at the window's end |
| **Nothing outside P6/P7/P8 is lost** | every `unclassified[]` entry has an owner after cutover (another keeper, or a code change). Stopping the old keeper stops that work too | report `unclassified[]` (`to`, `selector`, `why`) |
| **P8 is accounted for** | `notCompared[]` lists the P8 duties the GK must take over (§0 item 5) | report `notCompared[]` |
| **No unexpected alerts** | over the window, nothing but the expected set below fired | `/status` `alerts`, `alertsFiring`; Telegram |
| **The GK ran throughout** | exit is not 3. The crank's running intervals (`crank_uptime`: running heartbeats every 30 s from one pid; the last one counts 30 s, ±10 s for clocks) cover the window apart from short gaps. Any gap is listed in `crankGaps` (a restart makes one, and `crankIntervals` counts the intervals, which is the evidence for H10's restarts). A gap over 10 min, or any old-keeper P6/P7 duty inside a gap (`uncovered`, never `matched`), makes the run incomplete | report `crankGaps[]`, `crankIntervals`, `uncovered[]`, `incomplete[]` |

(`targets-stale:<portal>` used to fire for the P8 portal all the time, because the P8 snapshot reported its
non-existent target queue as unknown. Fixed on this branch, `src/modules/p8/operations.ts`, so it is now unexpected
for every portal.)

**Expected alerts at `KEEPER_SEND=0`:** `send-idle` (warn: targets exist and nothing is sent, by design here; it
must resolve after cutover), `oldest-target` (informational event), and during warm-up only `registry-gap:*` and
`census-stale:*`. **Anything else is unexpected and fails the shadow until it is explained.** That includes
`backlog:*`, `single-launch:*`, `old-target:*` (work the old keeper leaves over $100 for over 1 h),
`heartbeat:*`, `keeper-unhealthy`, `observations-stale`, `tail-stale:*`, `targets-stale:*`, `registry-quarantine:*`,
`rpc:*`, `alert-undeliverable:*` and `gas-price-skew:*`. Also expected at this stage, and to be checked rather than
treated as failures: `wallet-low:*`, if GK wallets are already listed in `wallets[]` but not yet funded; and the P8
monitor conditions `p8:threshold:*`, `p8:stagnant:*` and `p8:read:*` (`MONITOR` reports them; while the old keeper
cranks P8 they describe its work, and a persistent one is a question for it).

**Reading the rest of the report.** `noop[]` and `reverted[]` are the old keeper's own wasted sends
(informational, and a fair comparison for §C). `oldKeeperGas` is its gas per duty by kind (bundles split evenly).
A no-op does not count as serving a GK target, so a target for work that no longer exists stays in `extra[]`.
`wallets[]` gives each old wallet's nonce at the window's edges and the number of transactions found. These must
agree, or the run is incomplete. `uncovered[]` lists duties from before the GK's history began or from a crank gap (`crankGaps[]`).

### A.3 How the comparison works (and its limits)

- **Old keeper side: by nonce.** `eth_getTransactionCount(wallet, block)` at both edges of the window gives the
  exact number of transactions each wallet sent in it. Each nonce is located by a galloping search over blocks and
  read from the block, then its receipt. So reverted sends, no-op sends and calls the script does not recognise are
  all listed, and a nonce no block carries makes the run incomplete (exit 3) rather than short. **This needs
  historical state** (`eth_getTransactionCount` and `eth_getBlockByNumber` at past blocks). QuickNode's archive
  depth is unmeasured (HANDOFF step 2 `caps.historyDepth` is about `eth_getLogs`, not state).
- **Duties.** Direct calls and Multicall3-style aggregates (`aggregate`, `tryAggregate`, `blockAndAggregate`,
  `tryBlockAndAggregate`, `aggregate3`, `aggregate3Value`) are split into P6/P7 `collect`/`distribute`/
  `claim(creator)` (matched to launches by locker and splitter address) and P8 escrow and buy calls. A duty
  **proved work** if its receipt carries the event the GK itself would require (`FeesCollected` with a non-zero
  amount, `Distributed`, `Claimed` to the creator: the same rule as `src/modules/p6p7/actions.ts`).
- **GK side: `target_history`.** At `KEEPER_SEND=0` a target row lives only while its work is outstanding: once
  the old keeper serves it, the GK's next read finds nothing and deletes the row. Migration 020 adds triggers that
  keep one history row per target (opened, last read, max value, closed). They add no planner, sender, journal or
  lease code. A duty is **matched** if the GK had that `(kind, token)` target open at the block's time ± skew.
- **GK side: `crank_uptime`.** A trigger on the crank's 30-s heartbeat (phase `running` only, not `boot`) keeps
  its running intervals; a gap over 120 s or a new pid (a restart) starts a new one. During downtime the GK's targets stay open but nothing
  reads or sends, so a duty there must not count as `matched`: it is `uncovered`, and the run exits 3.
- **The price gate.** At SEND=0 the P6/P7 runner still runs the price gate before it hands a distribute to the
  (refusing) sender. Migration 020 records the gate's current refusal per target (`gate_error`, `gate_at`), and a
  duty on a target the gate was holding back at that moment is `withheld`, a difference. Only the latest gate state
  per target is kept, so a gate period that ended before a later one is not seen.
- **What the shadow cannot test.** At SEND=0 nothing reaches the sender: simulation, gas limits, balance floors and
  receipt proof are first exercised by the real sends of §B step 4, and judged by criteria C.2 and C.3.
- **Quarantined launches** (H22a). A quarantined launch keeps its queued targets, but the GK never sends for it. An
  old-keeper duty on a launch that was quarantined at that moment (`registry_quarantine` `quarantined_at`, until
  `cleared_at`) is therefore always `missed` with reason `quarantined`, even though a target is open.
- **Not covered:** P8 (MONITOR at SEND=0, above) and P9 (§E). Right after a GK restart, a target that accrued
  during the downtime opens only at the next read, and can show as `missed` if the old keeper served it first:
  check each missed entry against the logs. The GK stamps a target with the time it stored the read, not the read
  block's time. A slow pass (the daily full census, with its price reads) can stamp it more than the 120-s skew
  late, which also shows as `missed`. Re-run with a larger `--skew-sec` to tell these cases apart.

## B. Cutover sequence

Order: **switch the GK's Portal 8 failover crank on and prove it live (step 0), stop the old keeper, confirm it has
nothing in flight, then switch the rest of the GK's sending on.** Prepare the GK's sending configuration (HANDOFF
step 3.5) before step 0, so that the time with no keeper is short. P6/P7 work waits between steps 1 and 3;
criterion C.1 measures how fast the GK drains it. Portal 8 never waits: the GK cranks it from step 0.

**Why the wallets must be separate, and why the old keeper must be fully stopped anyway.** The GK's wallets are
fresh (H2, checked in §0 item 4). If a key were shared, the old keeper's next transaction would consume a nonce the
GK's journal never signed. The GK would then halt that lane with a critical `second-sender:<chain>:<wallet>` and
`/healthz` would show `lane-halted:<wallet>` (`src/core/sender/index.ts`; recovery: HANDOFF step 5, "Second sender",
after stopping the other signer). Separate keys remove that failure, but not the overlap in work: two keepers
running at once crank the same launches. One of each pair is then a no-op that costs gas, and criterion C.2 counts
those no-ops against the GK. Hence: stop the old keeper completely, including any scheduled (cron) runs and any
transaction it already broadcast.

0. **Portal 8 failover on, then the preflight (AF-25).** Deploy the GK with the sending variables of step 3
   (`KEEPER_KEYSTORES`, `KEEPER_PASSWORD_FILE`, `KEEPER_MAX_GAS`, `KEEPER_MAX_GAS_PRICE_WEI`, `KEEPER_RPC_SEND_URLS`,
   funded wallets, `KEEPER_SEND=1`) and the P8 crank duties of §0 item 5 (`p8.yaml` `mode: CRANK`, `send: true`,
   failover enabled with `teamDecision` and `floors`), with `send.json` `"send": true`, `"p8": true` and every other
   module still `false` (P6/P7 stays the old keeper's until step 3). For this window both keepers crank Portal 8 with
   separate keys; some P8 sends are no-ops (C.2 counts them). Then, in the GK shell, repeat until it exits 0:
   ```sh
   node /app/scripts/cutover-compare.ts preflight
   ```
   It prints `oldKeeperStoppable: true` only once the crank's P8 job has planned every known Portal 8 launch once in a
   row with the P8 gate open (a full pass; one launch per pass, so about the launch count × the P8 pass interval),
   its record is under 120 s old, and no `module-gated` alert is firing for a P8 nonce. Since run B4 (`6ef4bfaf`)
   also: a live tick that cannot send resets the row (no idle crank lane, or a P8 send refused as underfunded; run
   B16: or every send of the planned launch refused or dropped, which before counted the launch as planned), the
   last launch was planned (`lastPlannedAt`) no more than 120 s ago, and no `wallet-low:*`, `wallet-underfunded:*` or
   `module-gated:*` alert is firing for a crank wallet (`crankWalletAlerts`). Since run B5 (`89b85e20`), a tick with
   no idle lane keeps the row (adds nothing, leaves `lastPlannedAt`) when every crank lane is busy settling this
   keeper's own P8 send. Otherwise exit 2 and the `reasons` (gate closed and why, `n of N` launches and the stall
   that reset them, stale record, stale plan, a gated P8 nonce, a crank wallet that cannot send). **Do not start
   step 1 before exit 0.** If it does not get there, fix the reason it names, or abandon the cutover (`"p8": false`, the old
   keeper keeps running). Since run B13 the verdict is set-based (every launch the registry knows now must have been
   planned in the current live window; `missing` names the rest; a restart inside the window keeps the set, a launch
   found after the verdict makes it false again until planned; `p8:launch-unplanned:<token>` after a whole pass
   window). **The old keeper's Portal 8 dividend pushes are not part of this cutover** (§0 item 5, run B13): stop its
   cranks at step 1, keep its dividend pushes until the GK's holder census is proved.
1. **Stop the old keeper** (service name: HANDOFF §D row C2). On Railway, remove its active deployment or scale it
   to zero, **and** remove or disable any cron schedule on that service. Railway setting names are unverified
   here, so check in the dashboard that no deployment or scheduled run is left. Note the UTC time `STOP`.
   **Run B13 (2026-10-26): except its Portal 8 dividend pushes** (§0 item 5): what stops here is its cranking
   (Portals 6/7/8 cranks, treasury and creator claims); its `claimDividendsFor` schedule for Portal 8 keeps running
   (a scheduled run or a service kept for that alone, named in C2) until the GK's holder census is proved. The GK
   never pushes Portal 8 dividends while `holderFile` has no P8 entry, has `p8: "census"` (run B14: the census only,
   whatever `send.json` says) or `modules.holders` is false, so the two do not overlap in work (criterion C.2 is
   unaffected).
2. **Confirm no in-flight transactions from its wallets.** **Run B16 (2026-10-30): whether the old keeper's
   cranks and its Portal 8 dividend pushes share a wallet is not known here** (its code and wallets are not in this
   repo; C1 and C2 are Potato's). Its dividend pushes keep running after `STOP` (step 1), so a wallet that sends
   both keeps moving its nonce: for such a wallet "the nonce did not move" proves nothing and is not the test. The
   proof is **no crank transaction since `STOP`**: `cutover-compare.ts shadow` (below) prints `stopProof[]` per
   wallet, `crankSends` (every transaction that is not purely Portal 8 `claimDividendsFor`: cranks, treasury and
   creator claims, anything unclassified, reverted ones included), `p8DividendSends`, `sharesCrankAndDividends`
   (the wallet sent both in the window) and `stopped` (`crankSends` is 0). Run the shadow once over the 24 h
   before `STOP` first: a wallet with `sharesCrankAndDividends: true` there shares; tell M and use the shadow
   proof below for it, not the nonce checks. A wallet that sends cranks only uses the nonce checks as before.
   On Potato's machine, for each old wallet that does **not** push dividends, on two independent endpoints:
   ```sh
   cast nonce 0xOLD1 --block latest  --rpc-url "$URL"
   cast nonce 0xOLD1 --block pending --rpc-url "$URL"
   ```
   `latest` must equal `pending` on both endpoints (nothing waiting in a mempool). Repeat after 2 minutes: the
   numbers must not move (nothing is still running). An endpoint that does not serve `pending` (H14, unmeasured) proves
   nothing about the mempool: wait 10 minutes after `STOP` and use the repeat check. Then, in the GK shell:
   ```sh
   node /app/scripts/cutover-compare.ts shadow --wallets 0xOLD1,0xOLD2 --from "$STOP" --to "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
   ```
   ~~Every `wallets[].startNonce` must equal its `endNonce` (no transaction since `STOP`).~~ **Run B16:** every
   `stopProof[].stopped` must be `true` (`crankSends` 0: no crank transaction since `STOP`); `p8DividendSends` may
   be above 0 (the old keeper's dividend schedule, kept until the switch above). For a wallet that pushes no
   dividends this is the old rule (`startNonce` = `endNonce`).
3. **Switch the GK's sending on** exactly as HANDOFF step 3.5: **the external dead-man monitor (HANDOFF step 4, H23)
   live and paging on a channel separate from the keeper's bot (AF-238, M 2026-10-26; run B14: required before
   `KEEPER_SEND=1`; nothing in the keeper checks it)**, keystore variables (`KEEPER_KEYSTORES`,
   `KEEPER_PASSWORD_FILE`, `KEEPER_MAX_GAS`, `KEEPER_MAX_GAS_PRICE_WEI`, `KEEPER_RPC_SEND_URLS`), funded wallets,
   `p6p7.yaml` `mode: CRANK` and `send: true`, `send.json` `"send": true` and `"p6p7": true` (P8 is already on since
   step 0; leave it), `KEEPER_SEND=1`, redeploy. If hub top-ups are used, also `operations.json` `hubTopups.enabled: true` and
   `send.json` `modules.ops: true`. Repeat the §0 item 4 disjointness check now, with `wallets[]` filled in.
   Note the UTC time `ON` once the first `/status` shows the lanes (the start of §C).
4. **First sends.** Within minutes: `/status` `sends[]` gains rows, `lastSuccessfulSendAt` is set,
   `successRate10m` ≥ 0.5, `/healthz` 200. At any sign of trouble, step 1 of §D (`modules.p6p7` and `modules.p8`
   `false`, `send` left `true`; round 8 T4) is immediate.

## C. Acceptance window (24–72 h after `ON`)

Run at 24 h, and daily if the window is extended:

```sh
node /app/scripts/cutover-compare.ts acceptance --since "$ON" --baseline /state/shadow-final.json; echo "exit $?"
```

Store only, no RPC. Each criterion prints `pass` `true`/`false`/`null` (null = not evaluable) with its detail.
**Accept after 24 h if every criterion passes; otherwise fix, and the 24 h restart from the fix (at most 72 h in
total before deciding on rollback).** P8 sends, when enabled, are counted in the duplicate, no-op, lane, alert and
gas criteria. The backlog criterion covers P6/P7 targets only; for P8 read the `p8:*` alerts.

| Criterion | Threshold | Command field | `/status` / `/healthz` | Alerts |
|---|---|---|---|---|
| **C.1 Backlog drained** | no P6/P7 target ≥ $1 older than 1 h; none of the backlog alerts firing | `backlog-drained` (`staleOverUsd1For1h`, `examples`, `queuedTargets`, `queuedUsd`) | `portals[].targets`, `collectable`, `unallocatedQuote`, `unallocatedToken`, `creatorCredit`, `largeLaunches` = `[]`, `oldestLargeTargetAt` = `null` | `backlog:<portal>`, `single-launch:<portal>:<token>`, `old-target:<portal>` |
| **C.2 0 duplicate or no-op sends** | 0 included sends that proved nothing or only part (`no-proof`, `partial`); 0 duplicates: a later separate send request (fee-bump replacements share one and never count) carrying a target of an earlier included send, either sent while the earlier one was still unsettled, or, for P6/P7, after the earlier one proved that target. P8, P9, holder and top-up targets keep one id for every repeat, so a repeat after settlement is normal | `no-duplicate-or-noop-sends` (`noop[]`, `duplicates[]`; `reverted[]` shown too, each one to be investigated) | `sends[]` (`attempts` vs `proved` per wallet), `successRate10m` | `silent-noop:<module>:<kind>`, `reverted:<module>:<kind>` (events: resolved on delivery, so read them from the command, not `/status`) |
| **C.3 No wedged lane** | no halted lane; no send pending over 10 min; none of the sender alerts firing | `no-wedged-lane` (`halted`, `pendingOver10min`, `firing`); `inFlight[]` (any age) | `/healthz` `unhealthy` has no `lane-halted:<wallet>` | `second-sender:*`, `lease-lost:*`, `nonce-gap:*`, `unsettled:*`, `stuck:*` |
| **C.4 Alerts quiet** | `/healthz` healthy; no alert first raised in the window or still firing, except `oldest-target`, `legacy:balance:*`, `v3:balance:*` (and the engine's internal `condition:*` delay timers, which are not alerts), **and Portal 9's own alerts** (round 8 T4, below). `send-idle` from the shadow must have resolved | `alerts-quiet` (`healthy`, `unhealthy`, `alerts`; Portal 9's under `portal9`, not judged) | `/healthz` 200; `alerts`, `alertsFiring` | all of HANDOFF §6 |
| **C.5 Gas per action within range** | for each kind the old keeper also sent, the GK's median gas per duty ≤ 1.5 × the old keeper's median from the final shadow (`oldKeeperGas`, built from its sends where every duty proved work). Kinds it never sent (hub top-ups, holder claims, P9) are listed under `notCompared`, not judged. 1.5× allows the cold/warm storage mix, which moved means by +22–51 % in the soak (`AUDIT_STEP2_2026-10-06.md` §9) | `gas-per-duty-in-range` (`gas`, `checks[]` with `ratio`) | `dailyBurnUsd`; `wallets[].balanceUsd` | `wallet-low:*`, `hub-low:*`, `gas-price-skew:*` |

**C.4 and Portal 9 (round 8 T4).** The window judges the move of Portals 6, 7 and 8 off the old keeper. Portal 9 has
no old keeper (§E), and some of its alerts stand by design from deploy day (`p9:twap-guard-missing:XAUM`,
`p9:cto-inactive`), so with Portal 9 live C.4 could never pass. The command leaves out of C.4, and lists under
`alerts-quiet` `portal9`, every key matching `p9:*` (the add-on's `p9:addon-*` included), `p9-*` (`p9-reorg-loop:*`,
`p9-receipt:*`), `c9:*`, the P9 planner's `reverted:<token>:<group>`, `silent-noop:p9-fallback:*`, and the sender's
`reverted:p9:*`, `silent-noop:p9:*`, `reverted:addon:*`, `silent-noop:addon:*`, the Portal 9 holder rescan's
`holders:rescan-added:p9:*` and `holders:rescan-error:p9`, and `holder-p9-gate-off` (`PORTAL9_ALERTS`,
`src/core/cutover/store.ts`). Read that list with the Portal 9 checks of §E. Still judged: `v4-protocol-fee*` (it
watches Portal 8 pools too), `rpc:*`, every sender, lane and wallet alert (the lanes are shared), and everything of
P6/P7/P8. C.2 to C.5 still read the whole journal, P9 included.

`gas-per-duty-in-range` is `null` (exit 3) without `--baseline`, when no kind is in both, or while some included
sends from the last 24 h have no recorded gas cost yet. The crank records each one within about a minute
(`gas-cost:<hash>`), so re-run. It never costs a send older than 24 h (`src/core/gasmgr/burn.ts`), so such a send is
listed under `neverCosted` and does not hold the criterion back.

**After acceptance:** the old keeper stays stopped. Retire it: remove the service, and drain or keep its wallets'
remaining balance (Potato's call). **Never reuse an old-keeper key in the GK** (H9). Rollback (§D) stays possible
until the old service is removed.

## D. Rollback

1. **Stop the GK's Portal 6/7 and Portal 8 sends now:** in `/state/config/send.json` set `modules.p6p7: false` and
   `modules.p8: false`, and **leave `"send": true`** and every other switch as it is. It is read on every signature,
   so it takes effect with no restart (HANDOFF step 5). Lanes keep watching what they already sent; an explicit
   `false` also cancels that module's pending nonce (R2-K-5, `module-off-cancel:*`). `modules.p8: false` also stops
   the holder process's Portal 8 dividend pushes, if `holderFile` had reached `p8: true` (the holder gate needs `p8`),
   so the old keeper's dividend schedule must be back on too (step 4).
   **Round 8 T4: not `"send": false`.** `send` is the switch of every module (`send-control.ts`), so `false` also
   stops the Portal 9 cranks, the holder lane's Portal 9 dividend pushes and the add-on's feeding duty, which no other
   keeper runs (§E); a recorder left unfed goes `Stale` after `maxAge` and every M3 quote stops pricing. Use
   `"send": false` only before Portal 9 is deployed (it is then the same thing), or as the emergency stop of
   everything, with Portal 9 down on purpose (HANDOFF step 5).
2. **Make sure nothing of the GK's Portal 6/7 or 8 work is pending.** In the GK shell, until it exits 0
   (`"inFlight": []`; exit 2 while any P6/P7 or P8 row is pending or included but not yet settled):
   ```sh
   node /app/scripts/cutover-compare.ts inflight --modules p6p7,p8; echo "exit $?"
   ```
   Without `--modules` it lists every module's rows, and with Portal 9 live it may never reach 0 (P9 and the add-on
   keep sending on the same lanes).
   Then, for each GK wallet on two endpoints, `cast nonce 0xGK --block latest` = `--block pending`. A GK send
   still pending cannot collide with the old keeper's nonces (separate wallets). It can only make one duplicate crank
   when the old keeper restarts, so waiting is about gas, not safety. The `cast nonce` check reads the whole wallet,
   so with Portal 9 live a P9 send can make the two differ for a moment: repeat it, and trust `inflight --modules`.
   If a send stays pending (underpriced; a cancelled module's row follows the rebroadcast rules within the fee
   ceiling), it is a `stuck:*` / `unsettled:*` case: HANDOFF step 5.
3. **Return the GK's Portal 6/7/8 side to shadow mode.** *Before Portal 9 is deployed:* `KEEPER_SEND=0`, unset the
   keystore and signer variables (HANDOFF 1.4), and redeploy. *With Portal 9 live (round 8 T4):* keep `KEEPER_SEND=1`,
   the keystores and `send: true` (Portal 9 and the add-on need them); set `p6p7.yaml` `mode: MONITOR`, `send: false`,
   `p8.yaml` `mode: MONITOR`, `send: false` (keep its `params.portal` and `params.fromBlock`: the C9 watch needs
   them, R2-K-3), and redeploy; `holderFile` may stay as it is (with `modules.p8` false no Portal 8 dividend push
   goes out); `modules.p6p7` and `modules.p8` stay `false`. Either way it keeps planning P6/P7, recording `target_history` and alerting, so the next
   attempt can start from a fresh shadow. To stop it entirely instead, use bootstrap mode (`KEEPER_BOOTSTRAP=1`,
   HANDOFF step 0), which with Portal 9 live stops Portal 9 too.
4. **Restart the old keeper** (re-enable its deployment and its cron schedule). Check that its wallets send again
   (`cast nonce` rising, or a shadow run over the last hour).

**What carries across:** nothing is shared, so nothing has to be handed back. The two keepers share no store, no
keys and no lease, and talk to each other only through the chain. The old keeper resumes from its own state as it
left it, whatever that is (its code is not in this repository, so this is unverified). It finds outstanding work by
reading the chain, as it always has. The GK keeps its own store: journal, nonce floors, targets, `target_history`,
alerts. On its next `KEEPER_SEND=1` it resumes from that journal on the same fresh keys. Its leases lapse by
themselves (60 s) and matter only to the GK.

## E. Portal 9

- **Before Portal 9 is deployed, only P6/P7/P8 matter.** `p9.yaml` stays absent or `mode: OFF`. The shadow and
  acceptance above cover P6/P7, plus P8 as in §0 item 5, and nothing in them waits for P9.
- **After Portal 9 is deployed, the GK is its only keeper.** There is no old keeper to shadow and nothing to cut
  over from. The old keeper must not be given P9 (that would bring back the two-keeper overlap of §B on P9's
  duties). Enabling it is HANDOFF P9-H1: `p9.yaml` (`params.portal`, `executor`, `router`, `creatorRegistry`,
  `desk`, `lineControl`, `quoteRegistry`, `deploymentBlock`, `floorRaw`), `operations.json` `p9MonitorFile`, then
  `mode: CRANK`, `send: true` and `send.json` `modules.p9: true`. The deploy config's `keeper` address (H8) is a GK
  wallet, and no GK wallet may be any launch's creator or payee (`p9:r-cr-7:<token>`). `eth_simulateV1` should be
  served (HANDOFF step 2); without it P9 runs only in the degraded mode on the `eth_call` fallback, with the critical
  `rpc:simulate-fallback` alert (DR-K-13; `rpc:simulate-unsupported` no longer exists).
- **P9 acceptance** uses the same command: criteria C.2, C.3 and C.5 read the whole journal, P9 included. C.1 is
  P6/P7 only, and since round 8 T4 C.4 leaves Portal 9's alerts out (they are listed under `alerts-quiet`
  `portal9`). For P9 read `/status` (the P9 entry in `portals[]`), that `portal9` list and the P9 alerts:
  `p9:plan-error:*`, `p9:refusing:*`, `p9:buy-backlog:*`, `p9:keeper-tx-stale`, `p9:keeper-pass-stale`,
  `p9-reorg-loop:*`. Some stand by design (`p9:twap-guard-missing:<quote>` from deploy day, `p9:cto-inactive`).
- **P9 rollback** is `send.json` `modules.p9: false`. P9 duties then wait, because there is no other keeper. P9 is
  never shadowed against anything. The add-on's feeding duty has its own switch, `modules.addon` (`modules.p9` does
  not stop it); the §D rollback of Portals 6/7/8 touches neither.

## F. What is and is not verified

- **Verified offline** (Node 24.21.0): `test/cutover.test.ts`, run on a synthetic chain fixture
  (`test/fixtures/cutover-shadow.json`) that covers every category, plus a real `RpcPool` over a fake transport
  (only read methods reach the wire) and the store left unchanged. The comparison logic was mutation-checked.
- **Not verified:** anything on Railway; the old keeper's real wallets, code and call shapes (anything outside the
  decoded set shows as `unclassified`); QuickNode serving historical state; the length of a real shadow run.
