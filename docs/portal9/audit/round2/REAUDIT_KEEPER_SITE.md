# Re-audit of audit round 2's fixes: keeper (PR #152) and site spec (PR #153)

- **Date:** 2026-10-13. **Branch:** `portal9/reaudit-keeper-site`, cut from `portal9/keeper-followup` @ `86d03f21`.
- **Scope, keeper:** every changed line of `git diff 519db93e..86d03f21 -- keeper` (the R2-K fixes and the re-vendoring
  at `e8faa2af`) and the code paths those lines touch.
- **Scope, site:** `origin/portal9/site-spec` @ `6382deda` (`SITE_SPEC_FOR_POTATO.md`, Appendices A and B,
  `recompute-selectors.mjs`), checked against the contracts at `e8faa2af` (read through git refs only) and PR #144
  (`origin/codex/argus-portal9-site` @ `b3fdee41`).
- **Method:** I formed my view from the code first and read the HANDOFF, FOLLOWUP and session log afterwards. Proofs are
  scratch tests (deleted before this commit) or exact file:line references. Nothing was forged and no anvil was started
  by hand; the only chain access was read-only `eth_call` on Arc's official RPC (`rpc.mainnet.arc.io`). No keys were
  used.
- **Baseline (start):** `npm run typecheck` clean; `npm test` **644 tests / 643 pass / 0 fail / 1 skipped** (the
  external real-snapshot test), 83.7 s. `pgrep -x anvil`: none afterwards.

## Summary

| ID | Severity | Title | Location | Fix class | Proven | Disposition |
|---|---|---|---|---|---|---|
| RA-K-1 | **Medium** | R2-K-5: a pending row whose gate is closed by anything other than an explicit `false` in send.json (key removed, non-boolean value, P8 mode or failover change, holder policy, hub top-ups off) waits forever. It wedges the whole lane for every module, and no alert names it | `keeper/src/core/sender/index.ts:811-818`; `keeper/src/core/supervisor/send-control.ts:20`, `:39` | KEEPER, DOC | yes (test) | **Fixed** (M, 2026-10-13, ruling 2): cancel still only on the explicit `false`; every nonce waiting behind a gate closed otherwise raises `module-gated:<chain>:<wallet>:<nonce>` (warn on the first tick, critical after the lane's stale window; names chain, wallet, nonce, module and the reason; resolved with the nonce); a decided cancel follows `cancelGate` only; HANDOFF lists the changes that leave a lane waiting. `9b63da7a`; `test/reaudit-ra-k.test.ts` (this proof, inverted) |
| RA-K-2 | Low | With the P9 module OFF, the C9 watch (Portal 8 pools included) is off, and the only signal is a warn log line. No alert fires | `keeper/src/processes/crank.ts:90-91`; `keeper/src/modules/p9/c9.ts:34-37` | KEEPER | yes (file:line) | **Fixed** (M, ruling 3): critical condition `c9:not-watching` with the P9 module OFF, on `/status` `c9.alert` too. `0aa8924c`; `test/c9-protocol-fee.test.ts` "RA-K-2 …" |
| RA-K-3 | Low | R2-K-1: kept updates on pools the keeper does not know (any Arc v4 pool) are never pruned, and every pass reads them all | `keeper/src/modules/p9/monitor.ts:472`, `:485`, `:492`, `:223` | KEEPER | yes (file:line) | **Fixed** (M, ruling 3): pruned by age (1,209,600 blocks, once the P8 census is complete) and a hard cap (10,000, newest kept); counts on `/status` `c9.unknownPoolUpdatesPruned`. `0aa8924c`; "RA-K-3 …" (2 tests) |
| RA-K-4 | Low | R2-K-7: the head refresh is unthrottled (one extra `eth_blockNumber` per qualifying error, on rate-limit answers too). A load-balanced endpoint whose head comes from a fresher backend turns a lagging backend's "header not found" into a deterministic revert | `keeper/src/core/rpc/pool.ts:393-399`, `:422` | KEEPER | no | **Fixed** (M, ruling 3): never on `-32005`; single-flight per endpoint; at most one read per second per endpoint. LB case not reproduced (unchanged). `4d9bb5af`; `test/keep-34.test.ts` "RA-K-4 …" (2 tests) |
| RA-K-5 | Info | R2-K-3: a `p8.yaml` whose params parse but are wrong (wrong portal, late `fromBlock`) degrades D-1's Portal 8 coverage. It is reported only as warns (`p8:registry-gap` after 5 min, `c9:p8-census-incomplete` after 1 h), never as the critical `c9:p8-unwatched` | `keeper/src/modules/p9/monitor.ts:527`; `keeper/src/modules/p8/runtime.ts:40-52` | KEEPER, DOC | yes (file:line) | **Fixed** (M, ruling 3): `c9:p8-unwatched` (critical) when the portal has no code or the census scanned to the head and found no launch. `0aa8924c`; "RA-K-5 …" (2 tests) |
| RA-S-1 | Low | X17's fix names only the page. The PR #144 companion indexer that feeds the panel keeps Portal logs only, so the `Locked.amount` the fix needs is never read | `[SITE] ark-web/lib/portal9LaunchCompanions.ts:93-94`, `:9-12`; spec §7 X17 | SPEC | yes (file:line) | **Fixed** (M, 2026-10-13, ruling 4): X17's Where adds `portal9LaunchCompanions.ts:9-12`, `:93-94`; its Fix says the companion must take the vault's `Locked` log (address = vault, topic0 = `Locked`, topic2 = token, `depositor` = Portal) from the launch receipt. Site spec `d5ea6a6d` §7 X17, §6.1 |
| RA-S-2 | Low | §4's D-1 publication gate is "that keeper build is the one running". The claim also needs the P9 module ON and a usable `p8.yaml` (RA-K-2, RA-K-5), so the gate should be the keeper's `/status` `c9` state | spec §4 "What the last sentence rests on" (lines 616-629) | SPEC | yes (file:line) | **Fixed** (M, ruling 4): D-1's last sentence is published only while `/status` `c9` shows `watching: true`, a Portal 8 source and `p8.census.complete: true`, re-checked on each keeper P9 / P8 config change (keeper `0aa8924c` makes the off states critical). `d5ea6a6d` §4, §6.1 |
| RA-S-3 | Info | Appendix A's `NothingToRelease` message ("Nothing is unlocked yet") is false for a fully released lock, or when a third party released first | `APPENDIX_A_ERRORS.md` A.2, `NothingToRelease` row | SPEC | yes (file:line) | **Fixed** (M, ruling 4): `NothingToRelease` branches on `getLock` (fully released; already released, next unlock; nothing yet; unknown id). `d5ea6a6d` Appendix A.2, §6.1 |
| RA-S-4 | Info | §5 says the script made 54 checks of 52 values; the script itself reports `checked: 55` | spec §5 "How the selectors were computed"; `recompute-selectors.mjs` output | DOC | yes (run) | **Fixed** (M, ruling 4): 54 distinct values, 55 checks; script re-run against `portal9/keeper-followup` `13e75aa9`: 55 checked, 0 wrong, 0 missing. `d5ea6a6d` §5 |
| RA-S-5 | Info | "A swap sent with less than about 542,500 gas skips the bond read" holds for a single hop. With the Portal 9 pool last in a two-hop route, the transaction-level threshold is higher by the first hop's gas. The headroom rule already covers this; the sentence does not say so | spec §1.7 bullet 5 (line 258) | SPEC | no (reading) | **Fixed** (M, ruling 4): "(single hop; the route rule's headroom covers the two-hop case)" in §1.7 and §0. With DR-C-95 (option D) stated wherever the spec talks about the Zap, routes or gas: every Zap sell ≥ 2,300,000 gas, UR routes ≤ 2 hops. `d5ea6a6d` §0, §1.7, §5, §6.1, O3, §6.4, X8, Appendix B |

**Counts:** Critical 0, High 0, **Medium 1**, Low 5 (one unproven), Info 4.

## Part 1: the keeper

### RA-K-1 (Medium): a gate closed by anything but an explicit `false` strands the nonce and wedges the lane, silently

**Description.** R2-K-5 made `switchedOff(module) === true` the only path to a KEEP-75 cancel
(`sender/index.ts:811-818`). `SendControl.switchedOff` is true only when the module's value in send.json is literally
`false` (`send-control.ts:39`). `SendControl.allowed`, which the gate uses, closes on anything that is not literally
`true` (`send-control.ts:20`). The two disagree on every case in between:
- the module's key is removed from `modules` (`allowed` false, `switchedOff` false);
- a non-boolean value, e.g. `"false"` (the whole file is then invalid, so `allowed` is false, `switchedOff` false);
- a derived gate closes: P8 `mode` CRANK → MONITOR or failover off (`p8LiveGate`, `crank.ts:114`), `maySend` false (the
  module's yaml `mode`/`send`), hub top-ups disabled (`crank.ts:114`), holder `policy.p9` false (`holder.ts:49`).

In each case `#resolveNonce` returns before any rebroadcast or cancel, on every tick. If the node has dropped the raw,
nothing ever fills the nonce. `submit` refuses all new work on that wallet with `busy` ("the lane has an unresolved
nonce"), so P6/P7, P9, P8 and ops on that lane all stop. `module-switch-unread` fires only for an unreadable file
(`null`); `stuck:*` is raised only inside `#replace`, which is never reached. No alert names the nonce or the cause.
The only signal is the generic `send-idle` warn after 15 min, and only while some portal has targets. The design
choice R2-K-5 recorded ("waits as before KEEP-75") brings back the wedge KEEP-75 was built to remove, and the
HANDOFF alert catalogue does not mention it. The same early return also blocks a quarantine/supersede cancel row
(`newest.kind === "cancel"`) whose module gate is closed for a derived reason: such a cancel is no longer rebroadcast
or bumped.

**Impact.** One routine config edit (deleting a module line, switching P8 to MONITOR during a P8 incident) can stop
every duty on a shared crank lane until someone notices. Nothing pages. No funds move.

**Proof** (scratch test `keeper/test/zz-reaudit-k5.test.ts`, deleted):

```ts
test('RA-K-1: p9 key REMOVED from send.json (gate closed, not an explicit false): the dropped p9 tx is never re-sent or cancelled; the lane is wedged; no alert names it', async () => {
    const chain = new SimChain(), ep = new SimEndpoint('https://p9.sim', chain), clock = new FakeClock();
    const rig = await Rig.open({ chainId: SIM_CHAIN_ID, transport: simNet(ep), urls: [{ url: ep.url, canSend: true }], now: clock.now, sleep: clock.sleep });
    const dir = mkdtempSync(join(tmpdir(), 'ra-k1-')), file = join(dir, 'send.json');
    try {
        writeFileSync(file, JSON.stringify({ send: true, modules: { p9: true, ops: true } }));
        const control = new SendControl(file);
        // the crank's gate shape, with SendControl's module rule (raw.modules[module] !== true closes it)
        const gate = (m: string) => { try { const r = JSON.parse(readFileSync(file, 'utf8')); return r.modules[m] === true; } catch { return false; } };
        const lane = await rig.lane(0, { options: { dropMs: 1, maxRebroadcasts: 0 }, semanticVerifiers: { p9: { ...p9Verifier, async preflight() {} }, ops: nativeTopupVerifier },
            gate, cancelGate: () => true, switchedOff: (m: string) => control.switchedOff(m) });
        const sent = await lane.submit(p9Action('crankBuy', A, [T], 'buy', { token: T }));
        if (sent.status !== 'submitted') throw Error('submit');
        chain.mempool.clear(); // the node dropped it
        writeFileSync(file, JSON.stringify({ send: true, modules: { ops: true } })); // operator removes the p9 line
        console.log('switchedOff(p9) =', control.switchedOff('p9'), ' gate(p9) =', gate('p9'));
        const topup = await lane.submit(nativeTopup(('0x' + '55'.repeat(20)) as Address, 1n));
        console.log('ops topup submit:', JSON.stringify(topup));
        for (let i = 0; i < 200; i++) { clock.advance(60_000); await lane.tick(); chain.mine(); }
        const rows = rig.journal.byAction(sent.actionId);
        console.log('p9 rows after 200 min:', rows.map(r => `${r.kind}:${r.state}:b${r.broadcasts}`));
        console.log('chain nonce of lane wallet:', chain.nonceOf(lane.wallet), 'pending ops rows:', rig.journal.all().filter(r => r.module === 'ops').map(r => r.state));
        evaluateAlerts(rig.store, { info() {}, warn() {}, error() {}, debug() {} } as any, status(rig.store), clock.now());
        const alerts = rig.store.db.all<{ key: string; state: string }>("SELECT key,state FROM alerts");
        console.log('alerts:', JSON.stringify(alerts));
        assert.equal(rows.length, 1); assert.equal(rows[0]!.state, 'pending');
        assert.equal(chain.nonceOf(lane.wallet), 0, 'nothing ever lands: the ops top-up waits behind the stranded nonce');
        assert.ok(!alerts.some(a => /module-switch|module-off|stuck/.test(a.key)), 'no alert names the stranded nonce');
    } finally { rig.close(); rmSync(dir, { recursive: true, force: true }); }
});
```

Output (`node --test test/zz-reaudit-k5.test.ts`, Node 24):

```
switchedOff(p9) = false  gate(p9) = false
ops topup submit: {"status":"refused","reason":"busy","detail":"the lane has an unresolved nonce"}
p9 rows after 200 min: [ 'crankBuy:pending:b1' ]
chain nonce of lane wallet: 0 pending ops rows: []
alerts: [... only heartbeat:keeper-crank, heartbeat:keeper-api, observations-stale (the bare rig has no processes) ...]
✔ RA-K-1: p9 key REMOVED from send.json ... (98.6ms)
ℹ tests 1  ℹ pass 1  ℹ fail 0
```

**Recommendation.** Keep R2-K-5's rule (never cancel on anything but an explicit OFF), and stop the silence. When the
gate is closed and `off !== true`, raise a per-nonce alert (e.g. `module-gated:<chain>:<wallet>:<nonce>`, warn, then
critical after N × `dropMs`) naming the module, the gate's reason and the remedy: set `modules.<m>: false` to cancel,
or restore the gate. Optionally let `switchedOff` treat a **cleanly read** file whose `modules` lacks the key as an
explicit OFF, but only if M rules that. Let a cancel row (`newest.kind === "cancel"`) bypass the module gate through
`cancelGate`, as `#sendGate` already does at broadcast time. Add the alert and the wedge to the HANDOFF catalogue and
the runbook (P8 MONITOR switch, hub top-ups off).

### RA-K-2 (Low): the C9 watch is off with the P9 module OFF, with no alert

`crank.ts:90-91`: `p8Watch` is built only when `monitors` exists, and `stateC9Watch(store, log, false, …)` then logs
`c9-watch` at **warn** (`c9.ts:34-37`) and writes `/status` `c9.watching: false`. `c9:p8-unwatched` and every other C9
alert are raised only inside the P9 monitor (`monitor.ts` `c9Coverage`), which does not run. Before Portal 9 runs, or
after a P9 rollback by `p9.yaml` `mode: OFF` (rather than send.json), no Portal 8 pool is watched, and nothing pages.
The HANDOFF says so ("with the P9 module OFF nothing is watched"), but no alert enforces it. **Recommendation:** raise
a condition alert (`c9:not-watching`, critical while D-1 is published) from `stateC9Watch` when `p9Monitored` is false,
or run the protocol-fee scan outside the P9 monitor.

### RA-K-3 (Low): kept unknown-pool updates are never pruned

R2-K-1 keeps every `ProtocolFeeUpdated` on any PoolManager pool the keeper does not know (`monitor.ts:472`); that is
every non-Argus v4 pool on Arc (221,828 pools per the keeper's 2026-10-12 read). A row is deleted only when its pool
becomes known (`:492`) or by a reorg rollback (`:223`). Every pass loads and orders all of them (`:485`). One
controller sweep over Arc's pools adds that many rows for good, and every later pass pays for them. Today it is 22
updates in about three weeks, so the impact is small. **Recommendation:** keep only updates whose pool id could still
become an Argus pool, for example by dropping rows older than the census/discovery horizon or by capping the group,
and count the dropped rows on `/status`.

### RA-K-4 (Low, unproven): the R2-K-7 head refresh: cost and load balancers

`pool.ts:422` issues one `eth_blockNumber` (with the call's own timeout) for every data-less error on a pinned call
above the recorded head. That includes `-32005` rate-limit answers, so a rate-limited endpoint gets more requests. The
refresh is not shared across concurrent calls. It is bounded (at most one extra request per attempt), not unbounded.
Separately, behind a load balancer the refreshed head can come from a fresher backend than the one that answered
"header not found". The error is then classed `revert` (deterministic). That decides the call only when every
endpoint in the round answers deterministically, so with one healthy endpoint nothing changes. The same thing already
happened before R2-K-7 whenever the recorded head was current. A false revert reaches `#stillApplies` / `#replace` as
"work no longer applies" and turns a re-sent inclusion into a cancel. **Recommendation:** skip the refresh for
`-32005`; single-flight it per endpoint (reuse a head read in the last ~1 s).

### RA-K-5 (Info): wrong-but-parsing `p8.yaml` params only warn

`p8Config` checks only types and shapes. A wrong `portal` makes discovery throw ("P8 portal has no code") or count
nothing, and a late `fromBlock` leaves `seen < launchCount` (`p8/runtime.ts:40-52`). Either way the result is
`p8:registry-gap` (warn, 5 min) and `c9:p8-census-incomplete` (warn, 1 h, `monitor.ts:527`). The critical
`c9:p8-unwatched` covers only "no source". Since D-1's sentence rests on this census, consider making an incomplete
census critical after its delay while D-1 is published.

### Other checks (no finding)

- **R2-K-4.** One cancel per nonce: `cancel = (switchedOff && newest.kind !== "cancel") || mustCancel` (`:826`). Once
  newest is the cancel, it follows the normal path: wait while visible and fairly priced, bump only when outpriced or
  stale. Staleness runs from the first cancel at the nonce. Every bump goes through `#replace`, which stops at the
  ceiling (`stuck`) and at `maxReplacements`, so the ceiling cannot be passed. Once stale, a cancel is bumped every
  `dropMs` up to the ceiling, the same rule as any work row. I found no path where a cancel that must bump never bumps,
  apart from the gate early return in RA-K-1.
- **R2-K-5, flapping read.** `null` returns before any send, so a flapping read can only delay, never cancel. A cancel
  already broadcast stays in the mempool, and the next clean read resumes. The alert resolves on any clean read.
- **R2-K-6.** A new episode pages: a resolved condition re-raised clears `sent_at` (`alerts/index.ts` `raiseAlert`).
  A missing or malformed `lastUsedAt` pages hourly (fail-loud). Clock skew between processes matters only when it
  exceeds an hour. Recovery: the crank's alert job and the holder's P9 loop both call `settleSimulateFallbackIfServed`;
  every endpoint's `caps.simulate` is probed in every process, so each process judges support from its own pool.
- **R2-K-1, slot0.** Read-only on Arc mainnet: the pool ids of PositionManager tokens 1, 42881, 85761 and 128641 were
  derived from `poolKeys`, and `extsload(keccak256(abi.encode(poolId, 6)))` was decoded with the keeper's
  `slot0Slot` / `protocolFeeOfSlot0`. On all four, `lpFee` (bits 208-231) equals the pool key's fee (3000, 0, 10000,
  10000), the tick (bits 160-183) matches `log1.0001(price)` from `sqrtPriceX96` (-198021/-198021, 123799/123800,
  405400/405400, 405399/405399), and the top 8 bits are 0. Mapping slot 6 and the 160/24/24/24 layout are therefore
  right; `protocolFee` sits between two fields shown correct. All four fees are 0, so a non-zero value was not
  observed. The v4-core submodule (`59d3ecf5`) has no checkout I may read here (the only one is in `~/argus/p9-vesting`,
  which this window must not touch), so the source was not read. Reorgs: kept rows of an orphaned range are dropped
  and rescanned, and slot0 reads are state. Correct.
- **R2-K-3, read-only watcher.** The only object built is `new P8Runtime(store, rpc, params, log)` (`crank.ts:89`), and
  its only use is `p8Watch.discover(head)` (`crank.ts:248`). The lanes' `gate` and `semanticVerifiers` use the running
  `p8` (undefined in this setup), so a p8 row is never allowed and no P8 verifier is installed. `recordSnapshot` uses
  `p8`, not the watcher. `discover` reads code, logs and `launches`/`launchCount`, and writes `p8_launches`,
  `p8:registry` and `p8:registry-gap`. Nothing that plans or signs reads those (the other reader of `p8_launches` is
  the read-only cutover report). It cannot plan, sign or send.
- **R2-K-13 / R2-K-14.** `tmpDir` removes only directories it made with `mkdtempSync` under `os.tmpdir()`, and
  `anvilHome` likewise. Neither touches `~/.foundry`. After my full run: no `keeper-anvil-home-*` and no `gk2-*` left
  in `$TMPDIR`, and `~/.foundry/anvil/tmp` was empty. One residual: if the test process exits while one of its anvils is
  still alive, the exit hook deletes that anvil's HOME under it. Harmless, since the suite kills its anvils.
- **ABIs at `e8faa2af`.** `contracts-portal9/src` differs from `96fb5094` only in `ArgusV6TaxHook.sol` (the `internal`
  constant `BOND_READ_RESERVE` 187,000 → 204,000 and its NatSpec), so no selector, event or decode can change. All 12
  `SOURCES.json` entries: every pinned first-party source sha256 equals `git show e8faa2af:contracts-portal9/<src>`, and
  every vendored artifact's sha256 matches (0 mismatches). The keeper carries no reserve, headroom or threshold literal
  (grep). Its hand-written v4 ABI items (`extsload(bytes32[])`, `ProtocolFeeUpdated(bytes32 indexed,uint24)`,
  `ProtocolFeeControllerUpdated(address indexed)`) match v4-core's interface as used on Arc (the extsload reads above
  work).

## Part 2: the site spec

### RA-S-1 (Low): X17's fix needs the companion indexer, which the spec does not name

PR #144's "Launch transactions" panel gets `companion.record.opening` from `lib/portal9LaunchCompanions.ts`. That
runner decodes only `PORTAL_LAUNCH_EVENTS` (`:9-12`) and, when reading the receipt, skips every log whose address is not
the Portal (`:93-94`). The vault's `Locked` is never seen, so the X17 fix ("locked in the vault: `Locked.amount` (lock
#id)", "received liquid: `tokensOut − Locked.amount`") has no data to show if the porter changes only
`page.tsx:269-271`. **Recommendation:** add `[SITE] ark-web/lib/portal9LaunchCompanions.ts:9-12`, `:93-94` to X17's
"Where" column. The companion must also take, from the same receipt, the log with address = the vault, topic0 =
`Locked`, `topic2` = the token and `depositor` = the Portal (§2.2 steps 1-5).

### RA-S-2 (Low): the D-1 publication gate should be the keeper's observed state, not its build

§4 (lines 616-629) correctly lists what the keeper does and says "it watches only while the keeper runs with the P9
module on". The gate it then sets is only "once that keeper build is the one running". The claim holds only with the
P9 module ON and a `p8.yaml` whose params are present and correct. With the P9 module OFF nothing alerts (RA-K-2), and
wrong params only warn (RA-K-5). **Recommendation:** gate on `/status` `c9`: `watching: true`, `p8.source` ≠ `none`,
`p8.census.complete: true`, and `feeRead.pending: 0`. Re-check it whenever the keeper's P9 or P8 config changes.

### RA-S-3 (Info): `NothingToRelease` message

Appendix A.2 drafts "Nothing is unlocked yet on this lock. Next unlock: {next}." `release` reverts `NothingToRelease`
whenever `vested − released == 0` (`e8faa2af:…/ArgusV6VestingVault.sol:137-140`, `:155-156`). That includes a fully
released lock and a tranche someone else released a moment earlier (release is permissionless, §2.3). In both cases
the message is false. **Recommendation:** branch on `getLock`: fully released, or "already released, nothing more
until {next}".

### RA-S-4 (Info): check count

§5 says "52 distinct values … 54 checks". Running the shipped script (`ARGUS_REPO=. KEEPER_REF=86d03f21
VIEM=keeper/node_modules/viem/_esm/index.js node recompute-selectors.mjs`) prints `{"checked":55,"wrong":0,
"missing":[],"vaultErrorsInVendoredAbi":17,"pins":{"functions":386,"events":100,"other":0}}`. All values match. Only the
stated count is off.

### RA-S-5 (Info, unproven): the ~542,500 sentence and two-hop routes

§1.7 bullet 5 states the threshold as "a swap sent with less than about 542,500 gas". DR-C-94 measured it for the
swap itself. On a two-hop route with the Portal 9 pool last, the first hop spends gas before the hook, so the
transaction gas limit has to be higher. The site's rule (estimate × 1.2 + 804,000) covers this because the estimate
includes the first hop. **Recommendation:** add "(single hop; the route rule's headroom covers the two-hop case)".

### Other checks (no finding)

- **Still vesting / available to release** against `ArgusV6VestingVault` at `e8faa2af`: `_vested` (`:219-227`),
  `releasable = vested − released` (`:236-240`), `lockedTotal` += received on lock and −= amt on release (`:84`,
  `:129`, `:163-164`), `release` reverting `NothingToRelease` and paying the beneficiary (`:137-140`, `:166`).
  "Still vesting = `amount − vestedAt(id, now)`", "available = `releasable(id)`" and "never `amount − released`" are
  right, and so are the "next unlock" and tranche formulas. `src/` at `dfbe2b19` and at `59143672` differs from
  `e8faa2af` only in the TaxHook, so every `src/` and `59143672:` vault/Portal citation holds at `e8faa2af` (spot-read:
  vault `:84`, `:111`, `:129`, `:137-147`, `:164`, `:196-210`, `:236-240`; interface `:13-15`, `:53-72` (15 errors;
  vendored ABI 17); Portal `:373`, `:376-380`, `:499-506`, `:600`; LaunchMath `:94`, `:181-195`, `:463-469`; Types
  `:95`; `IArgusV6Portal.sol:112-115`).
- **Identifying the dev lock.** `Locked` is `(uint256 indexed id, address indexed token, address indexed beneficiary,
  address depositor, …)`, so topic2 = token. `depositor` = `msg.sender` of `lock` (`:132`). The Portal calls `lock`
  only from `ArgusV6LaunchMath.devLock` during its own launch (`Portal.sol:504`). A third party can lock token X for
  anyone, but its `depositor` is itself, never the Portal. A contract that submits the launch and locks X in the same
  transaction is filtered out by `depositor`. The rule needs the address of the vault and of the Portal from the
  manifest, which §5 requires. Nothing a third party controls makes a lock pass. The decision-3 rules (lock-by-lock
  `release(id)`, no `releaseMany`, third-party locks labelled and excluded from every dev-lock figure) match the vault:
  `releaseMany` does not skip a reverting token (`:143-147`), and `release(id)` isolates it.
- **X16 / X17 locations.** `[SITE] ark-web/lib/portal9TradeCopy.ts:11-12` is the always-shown "No base or pool fee"
  line. `page.tsx:269-271` shows recipient, quote in and `tokensOut`. Both fixes are right (X17 is incomplete: RA-S-1).
  X8 (`portal9Trade.ts:389-393`, 660,000), the headroom rule (`:395-398`) and the StateView reads (`v4.ts:52`,
  `portal9Trade.ts:135`, `:362`) are as cited.
- **804,000 / ~542,500 / two hops.** `e8faa2af` `ArgusV6TaxHook.sol:96` `BOND_READ_GAS = 600_000`, `:105`
  `BOND_READ_RESERVE = 204_000` (`dfbe2b19` `:101` 186,000; `59143672` `:103` 187,000). 600,000 + 204,000 = 804,000.
  204,000 / 169,752 = 1.2018 (≥ 20%). 223,732 − 204,000 = 19,732. The register at `e8faa2af` carries DR-C-94's
  "~542,500 buy and sell". The threshold itself was not re-measured (no forge in this window).
- **D-1 monitoring claim against the keeper at `86d03f21`.** It holds as written, subject to RA-S-2. C9 code is
  unchanged since the `fd0ed239` the spec cites. P8 pool ids come from `hook.poolId()`, cross-checked against the key
  (`p8/reader.ts:65-67`), so `knownPools` holds real ids.
- **Selectors.** The script was run (55 checks, 0 wrong). Every 4-byte value in the three spec files appears in its
  output, except `0xda817e19` (the historical wrong value, kept as history) and `0xbeab4017` (the short form of the
  `Launched` topic, checked in full).

## Round-2 fixes verified

| Finding | Verdict | Why |
|---|---|---|
| R2-K-1 | **closed** | Kept updates are announced on discovery; slot0 is read on discovery; the layout was checked on chain. Residual: RA-K-3 (growth) |
| R2-K-2 | **closed** | `ProtocolFeeControllerUpdated` is on the same stream (topic OR-list); critical event |
| R2-K-3 | **closed, with gaps** | C9 runs before the population check; the read-only watcher cannot send. Residual: RA-K-2 (P9 OFF: no alert), RA-K-5 (wrong params: warn only) |
| R2-K-4 | **closed** | One cancel per nonce; normal schedule; ceiling enforced in `#replace` |
| R2-K-5 | **not closed** | A failed read no longer cancels (fixed), but a gate closed without an explicit `false` now strands the lane silently (RA-K-1) |
| R2-K-6 | **closed** | First use pages (sent_at cleared on a new episode); hourly while used; settled from the crank's alert job and the holder |
| R2-K-7 | **closed** | Fresh head before "behind". Residual: RA-K-4 (cost; LB case, unproven) |
| R2-K-8 | **closed** | HANDOFF row B describes the vendored ABIs at `e8faa2af` |
| R2-K-9 | **closed** (not re-mutated) | The property tests exist and pass; I did not repeat the mutation check |
| R2-K-10, -11, -12 | **accepted** (M) | Not re-examined |
| R2-K-13 | **closed** | Only its own `mkdtemp` directories, removed at exit; none left after my run |
| R2-K-14 | **closed** | Private HOME per anvil, removed on exit; `~/.foundry` untouched |
| R2-S-1 | **closed** | Still vesting = `amount − vestedAt(now)`; releasable apart; `lockedTotal` never "locked"; matches the vault |
| R2-S-2 | **closed** | `0x6500431a` recomputed; script 55 / 0 wrong (count: RA-S-4) |
| R2-S-3 | **closed** | X16 at `portal9TradeCopy.ts:11-12` with a fix deferring to D-1 |
| R2-S-4 | **not fully closed** | X17's location and fix are right but miss the companion indexer (RA-S-1) |
| R2-S-5 | **closed, with a gap** | §4 states what the claim rests on; the publication gate should be `/status` `c9` (RA-S-2) |
| R2-S-6 | **closed** | No `PoolManager.getSlot0`; StateView or `extsload` slot 6 bits 184..207 (checked on chain) |
| R2-S-7 | **closed** | `checkSchedule` takes no amount (`:196-210`); `lock` checks the measured `received ≥ count` (`:111`) |
| R2-S-8 | **closed** | 15 declared (`:53-72`), 17 in the vendored ABI; `0x5274afe7` present |
| R2-S-9 | **closed** | `0xada931b5` recomputed by the script |
| R2-S-10 | **closed** | §4 facts dated, D-1 quoted verbatim (not re-diffed against `DISCLOSURES.md`, see below) |
| R2-S-11 | **closed** | Spot-checked: `:1292`, config `:808-827` cited at `59143672`; G5 recorded |
| R2-S-12 | **closed** | X1, X5, X7 citations present |
| R2-S-13 | **closed** | "An unlock is not a payment" next to Next unlock |

## What I did not cover, and why

- **v4-core source.** The `lib/v4-core` submodule (`59d3ecf5`) is checked out only in `~/argus/p9-vesting`, which this
  window must not touch, and its objects are not in this repository's store. Slot 6 and the bit layout were therefore
  verified on chain (above), not in source. No non-zero protocol fee was observed on chain.
- **Latch threshold ~542,500 and the two-hop margin.** These need forge. I checked the arithmetic and the register
  only.
- **R2-K-9 mutation checks.** Not repeated; the tests were read and run.
- **D-1 text vs `DISCLOSURES.md`.** Not re-diffed byte by byte at `e8faa2af`; R2-S-10 says it was.
- **Appendix B beyond B.1-B.2, and §3.2-§3.7.** Not re-read line by line; no round-2 fix touches them except B.1's
  selector (checked).
- **Soak harness (`soak/lib/chain.ts`).** Read, not run.
- **A load-balanced endpoint's behaviour (RA-K-4).** Not reproduced; reported as unproven.
