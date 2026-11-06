# Audit round 2: keeper (PR #152) and site spec (PR #153)

Date 2026-10-13. Auditor: audit round 2 (Claude). Read-only on code; this file is the only change.

| Ref | Commit |
|---|---|
| Keeper, `origin/portal9/keeper-followup` (PR #152) | `b99a2b04` (base `origin/portal9/keeper-day1` `b0e5c962`) |
| Site spec, `origin/portal9/site-spec` (PR #153) | `ab08ddde` |
| Contracts truth, `origin/portal9/vesting-vault` | `59143672` (`contracts-portal9/` identical to `96fb5094`, where the keeper's ABIs were vendored) |
| PR #144, `origin/codex/argus-portal9-site` | `b3fdee41` |

Method: the PRD v2.30 and the code were read first; HANDOFF, the follow-up record and the site session log after.
Medium-and-above findings carry a run test or exact file:line evidence. Parallel reading was delegated to two
read-only subagents (ABI-vs-source comparison; site spec vs contracts / PR #144); every Medium item below was re-checked
by hand. No forge, no broadcast, no keys. One `npm test` run (it starts loopback anvil through its own fixture, see
R2-K-14); scratch tests ran on the in-process `SimChain` and were deleted.

## Summary

| ID | Severity | Title | Location | Fix class | Proven | Disposition |
|---|---|---|---|---|---|---|
| R2-K-1 | Medium | C9 drops a `ProtocolFeeUpdated` on a pool recorded after the scan, for good | `keeper/src/modules/p9/monitor.ts:425-431` | KEEPER, TEST | yes (test) | **Fixed** `fd0ed239`: kept unknown-pool updates announced on discovery; slot0 fee read at discovery (test: the proof inverted) |
| R2-K-2 | Medium | No alert on `ProtocolFeeControllerUpdated`, which D-1 requires; the record says "not asked" | `monitor.ts:44`, `:424`; `DISCLOSURES.md:36-37` | KEEPER, DOC | yes (file:line) | **Fixed** `fd0ed239`: critical `v4-protocol-fee-controller`; FOLLOWUP corrected |
| R2-K-3 | Medium | With P8 OFF, or before the first P9 launch, no Portal 8 pool is watched, silently | `monitor.ts:59`; `crank.ts:80`; `monitor-runner.ts:22` | KEEPER, DOC | yes (test + file:line) | **Fixed** `fd0ed239`: C9 before the population check; read-only P8 discovery when P8 is OFF; `c9-watch` / `/status c9`; `c9:p8-unwatched` |
| R2-K-4 | Low | KEEP-75 re-replaces a switched-off module's cancel every `dropMs` (3 needless bumps) | `keeper/src/core/sender/index.ts:806`, `:832-837` | KEEPER, TEST | yes (test) | **Fixed** `32030582`: one cancel per nonce, normal schedule, ceiling honoured (test: the proof inverted) |
| R2-K-5 | Low | KEEP-75 cancels on any `false` gate, incl. `p8LiveGate`'s config-read failure | `keeper/src/modules/p8/operations.ts:11-17`; `sender/index.ts:802` | KEEPER | no (reading) | **Fixed** `32030582`: cancel only on send.json's own `false`; failed read alerts, row left alone |
| R2-K-6 | Low | DR-K-13 "alert at every use" is a store refresh, not a page; holder-only never settles | `simulation.ts:28-32`; `crank.ts:261`; HANDOFF | DOC, KEEPER | yes (file:line) | **Fixed** `32030582` (M, decision 2): page at first use, hourly while used; recovery in every setup |
| R2-K-7 | Low | KEEP-34 `behind` uses a per-endpoint head that can be stale; a real revert can end as `AllEndpointsFailed` | `keeper/src/core/rpc/pool.ts:388`, `:413-416` | KEEPER, TEST | no | **Fixed** `32030582`: fresh head read before `behind` (test) |
| R2-K-8 | Low | HANDOFF row B still describes the deleted `abi-delta.ts` as current | `keeper/HANDOFF.md` follow-up table | DOC | yes | **Fixed** (HANDOFF row B; this commit) |
| R2-K-9 | Low | Tests that would not catch a broken C9 / KEEP-75 / DR-K-13 property | `test/c9-protocol-fee.test.ts`, `test/p9-sender.test.ts`, `test/fallback-dr-k-13.test.ts` | TEST | yes | **Fixed** `fd0ed239`, `32030582`: property tests, mutation-checked |
| R2-K-10 | Info | Rehearsal guard is loopback-anvil only; its raws are valid chain-5042 transactions | `keeper/scripts/rehearse-p9.ts:24-62` | DOC | yes | **Accepted** (M, 2026-10-13); HANDOFF note |
| R2-K-11 | Info | Secrets: nothing logs, persists or sends a key or keyed URL | `scripts/p8-protocol-fees.ts:44-50` | — | yes | **Accepted** (M, 2026-10-13) |
| R2-K-12 | Info | KEEP-35 residual: simulation runs up to 1 s ahead on Arc | `keeper/src/core/rpc/simulate.ts:22` | DOC | yes | **Accepted** (M, 2026-10-13); HANDOFF line |
| R2-K-13 | Info | Suite leaves `gk2-*` dirs in `$TMPDIR` (cause: `Rig.close()` never removes them) | `keeper/test/fakes/rig.ts:32`, `:74`, `:126-137` | TEST | yes | **Fixed** `32030582`: dirs removed at exit; 9,031 stale `gk2-*` removed |
| R2-K-14 | Info | The test suite itself spawns loopback anvil | `keeper/test/fakes/anvil.ts:52-55` | DOC | yes | **Fixed** `32030582`: private anvil HOME; `~/.foundry/anvil/tmp` 40 → 40 around a full run |
| R2-S-1 | Medium | Badge "still locked = `amount − released`" counts vested, releasable tokens as locked | spec `:324`, `:336-337` | SPEC | yes (file:line) | **Fixed** (site `420759d7`): "still vesting" = `amount − vestedAt(now)` is the only locked figure; `releasable` shown apart as "available to release now"; `lockedTotal` never "locked" (spec §1.3, §2.2) |
| R2-S-2 | Medium | Wrong selector for `IdentityLaunchNotTakeoverEligible(address)`: `0xda817e19` → `0x6500431a` | `APPENDIX_A_ERRORS.md:62` | SPEC | yes (hash) | **Fixed** (site `420759d7`): `0x6500431a`; all 52 values recomputed with viem from the vendored ABIs (2 wrong, 1 missing, fixed); method and "PINS.json pins no errors" in spec §5 |
| R2-S-3 | Medium | §7 misses PR #144's always-shown "No base or pool fee" copy, false with D-1 | `[SITE] ark-web/lib/portal9TradeCopy.ts:11-12` | SPEC | yes (file:line) | **Fixed** (site `420759d7`): §7 X16 with the fix |
| R2-S-4 | Medium | §7 misses PR #144's token page showing the full opening-buy output as the recipient's | `[SITE] ark-web/app/portal9/token/[address]/page.tsx:268-271` | SPEC | yes (file:line) | **Fixed** (site `420759d7`): §7 X17 with the fix |
| R2-S-5 | Medium | D-1 promises "Argus monitors … Portal 9 and Portal 8 pools"; the keeper does not fully (R2-K-1..3) | spec §4 quote; keeper | KEEPER, SPEC | yes (tests) | **Fixed**: keeper `fd0ed239` (R2-K-1..3); spec §4 states what the claim rests on and gates D-1 on that keeper build (site `420759d7`) |
| R2-S-6 | Low | §4/§5 tell the site to call `PoolManager.getSlot0`, which does not exist (StateView / extsload) | spec `:582`, `:622` | SPEC | yes | **Fixed** (site `420759d7`): `StateView.getSlot0` or `extsload`; no `PoolManager.getSlot0` (§4, §5) |
| R2-S-7 | Low | `checkSchedule` said to apply "exactly the limits below", which include amount ≥ count | spec `:129`, `:158` | SPEC | yes | **Fixed** (site `420759d7`): `checkSchedule` takes no amount; `lock` checks the measured amount (§1.3) |
| R2-S-8 | Low | Vault errors miscounted (14 vs 15/17); `SafeERC20FailedOperation(address)` `0x5274afe7` missing | spec `:220`; Appendix A.2 | SPEC | yes | **Fixed** (site `420759d7`): 15 declared / 17 in the ABI; `SafeERC20FailedOperation` `0x5274afe7` added (§1.5, A.2) |
| R2-S-9 | Low | Appendix B.1's "plain tuple selector" `0xd757df6e` is the old struct's; now `0xada931b5` | `APPENDIX_B_PR144_LOGIC.md:14` | SPEC | yes (hash) | **Fixed** (site `420759d7`): `0xada931b5` for the current struct (B.1) |
| R2-S-10 | Low | §4's facts are stale (C9 history scan of 2026-10-12); the D-1 quote itself is still verbatim | spec `:538-539` | SPEC | yes | **Fixed** (site `420759d7`): §4 facts and §3.2 caveat as of 2026-10-12 session (ad) and the P8 read; D-1 quote re-checked verbatim |
| R2-S-11 | Info | Statements overtaken by later commits (anvil predicted file, G5 text, line cites) | spec `:8-9`, `:194-195`, `:596-598`, `:681` | SPEC | yes | **Fixed** (site `420759d7`): `.anvil` file regenerated, G5 recorded (O1 closed), `:1292`, config `:808-827` |
| R2-S-12 | Info | §7 citations incomplete (X1, X5 effect, `DexFactoryKindCorrected`) | spec §7 | SPEC | yes | **Fixed** (site `420759d7`): X1, X5, X7 citations and X5's effect |
| R2-S-13 | Info | "Next unlock" copy does not say a vested tranche stays in the vault until someone calls `release` | spec §2.2 | SPEC | no (wording) | **Fixed** (site `420759d7`): "an unlock is not a payment" next to Next unlock (§2.2) |

**Counts:** Critical 0, High 0, Medium 8 (keeper 3, site 5), Low 11 (keeper 6, site 5), Info 8 (keeper 5, site 3).

**Disposition** (added 2026-10-13 by the fix window, per M's triage of 2026-10-13; this file's findings text is
unchanged). Keeper detail: `keeper/docs/FOLLOWUP_2026-10-12.md` "Audit round 2 fixes"; site spec: PR #153
(`portal9/site-spec` `420759d7`), its §6.3 maps each finding to where it landed. The "Stale in the site spec" list
below (§5 items 1–7 and the "elsewhere" lines) is fixed in the same site commit (spec §5, §4, §3.2, header, §6.2, §8,
Appendix B.1). The contracts audit's R2-C-1 / R2-C-4 (M, decision 3) are in the site spec too (§2.2, §2.3).

## Part 1: the keeper (PR #152)

Scope read: every line of `git diff origin/portal9/keeper-day1...origin/portal9/keeper-followup -- keeper` (58 files),
and the paths it touches end to end: `Lane#resolveNonce` / `#replace` / `#broadcast` / `#sendGate`, the gates in
`processes/crank.ts` and `processes/holder.ts`, `p8LiveGate`, `RpcPool#withFailover` / `findFirst` / `#fromRpcError`,
`P9Simulator` and `createP9Verifier`, `P9Monitor.scan` / `recover` / `protocolFees` and the runner, `GasPlanner.assertExecutable`, the P6/P7
bundler, `scripts/rehearse-p9.ts`, `scripts/p8-protocol-fees.ts`, `scripts/vendor-p9.ts`. The vendored ABIs were
compared with the Solidity at 59143672 (below, "ABI check").

Baseline at `b99a2b04` (Node 24.21, `PATH=/opt/homebrew/opt/node@24/bin:$PATH`): typecheck clean;
`npm test` **625 tests, 624 pass, 0 fail, 1 skip** (82.7 s), as stated.

### R2-K-1 (Medium): C9 drops a `ProtocolFeeUpdated` on any pool the keeper has not recorded yet, for good

**Location.** `keeper/src/modules/p9/monitor.ts:425-431` (`knownPools(this.store)` evaluated inside `consume`, unknown
ids dropped), `:163` (cursor committed regardless), `keeper/src/processes/crank.ts:238` (the pass runs at
`rpc.blockNumber()`, independent of P9 / P8 discovery).

**Description.** The stream decides "is this a Portal 9 / Portal 8 pool?" at scan time, from what the stores hold at that
moment, and then advances its cursor past the range. A fee update on a pool whose launch is recorded later (P9
discovery behind the monitor's head, a launch whose discovery is failing or retried, P8 discovery still walking its
1,000-block pages) is filtered out and never revisited. When the launch is recorded, nothing reads the pool's current
`protocolFee` either, so the fee is never announced.

**Impact.** The C9 control ("an alert on every `ProtocolFeeUpdated` … whose id is a Portal 9 or a Portal 8 pool",
DISCLOSURES D-1 line 36-37) can miss exactly the case it exists for: a controller setting a fee on a fresh Argus pool.
No funds move through the keeper, but a disclosed risk goes unmonitored with no alert.

**Proof** (scratch test, run, then deleted; `test/zz-audit-r2-c9.test.ts`, the fixture of `test/c9-protocol-fee.test.ts`
lines 1-57 verbatim plus):

```ts
const NEW_POOL = id(0x55);
test('R2: a ProtocolFeeUpdated on a pool recorded AFTER the monitor scanned its block is never alerted', async () => {
    const f = fixture([feeLog(NEW_POOL, 1000 | (1000 << 12), 15n, 0)]);
    assert.equal(await f.monitor.protocolFees(20n, 5000), true);
    assert.equal(alert(f.store, NEW_POOL), undefined, 'not known yet at scan time');
    // discovery catches up: the launch of NEW_POOL (created at block 14) is recorded now
    const ps = new P9Store(f.store);
    f.store.tx(db => ps.insertLaunch(db, a(30), 1, { ...launch, token: a(50), poolId: NEW_POOL }, 14n));
    assert.equal(knownPools(f.store).has(NEW_POOL), true);
    for (let i = 0; i < 3; i++) await f.monitor.protocolFees(30n, 6000 + i);
    console.log('alert for NEW_POOL after discovery caught up:', alert(f.store, NEW_POOL) ?? 'none');
    assert.equal(alert(f.store, NEW_POOL), undefined, 'the 0.1%/0.1% fee on a known pool is never announced');
    f.store.close();
});
```

```
alert for NEW_POOL after discovery caught up: none
✔ R2: a ProtocolFeeUpdated on a pool recorded AFTER the monitor scanned its block is never alerted (8.540708ms)
```

**Recommendation (KEEPER + TEST).** Keep every `ProtocolFeeUpdated` id the stream sees (or rescan from the pool's
launch block when a pool first becomes known), and on first sight of any newly known pool read its slot0 `protocolFee`
(`extsload`, as `scripts/p8-protocol-fees.ts` does) and alert if non-zero. Add the test above as a regression.

### R2-K-2 (Medium): the keeper does not alert on `ProtocolFeeControllerUpdated`, which D-1 requires; the follow-up record says it was "not asked"

**Location.** Requirement: `docs/portal9/DISCLOSURES.md:36-37` at `origin/portal9/vesting-vault` 59143672 ("An alert on
every `ProtocolFeeUpdated(…)` … whose `id` is a Portal 9 or a Portal 8 pool, **and on `ProtocolFeeControllerUpdated`**.
Built in the keeper window"), present since `7a047eeb` (`git show 7a047eeb:docs/portal9/DISCLOSURES.md` line 37).
Code: `keeper/src/modules/p9/monitor.ts:44` and `:424` (topic filter is `ProtocolFeeUpdated` only). Claim:
`keeper/docs/FOLLOWUP_2026-10-12.md:188-189` ("`ProtocolFeeControllerUpdated` is not alerted (not asked …)").

**Impact.** A controller change (the actor that can set fees on every pool) passes silently. The record misstates the
requirement, so the gap reads as a scope choice instead of a miss.

**Proof.** The file:line evidence above; `grep -rn ControllerUpdated keeper/src` is empty.

**Recommendation (KEEPER + DOC).** Add `ProtocolFeeControllerUpdated(address indexed protocolFeeController)` to the same
stream (any emission is critical), and correct the record.

### R2-K-3 (Medium): with Portal 8 OFF (or before the first Portal 9 launch) no Portal 8 pool is watched at all, silently

**Location.** `keeper/src/modules/p9/monitor.ts:59` (P8 pools come only from `p8_launches`), `keeper/src/processes/crank.ts:80`
(the P8 runtime, the only writer of `p8_launches`, exists only when `modules.p8.mode !== "OFF"`),
`keeper/src/modules/p9/monitor-runner.ts:22` (the pass throws before the C9 step while there is no P9 launch).

**Description.** "Argus monitors Arc for protocol-fee changes on Portal 9 and Portal 8 pools" (D-1, the user-facing text)
holds only while the crank's config runs the P8 module and has finished its census. A deployment that turns P8 off
(e.g. after cutover) and starts from a fresh store has an empty `p8_launches`; nothing alerts that the P8 half of C9 is
empty. Before the first P9 launch the whole C9 step does not run (a `p9:monitor-error:*` warn is raised for the pass,
not a C9-specific signal); the cursor does not move, so P9-era events are delayed, not lost. The stream also starts at
the P9 `deploymentBlock` (`monitor.ts:436`), so P8 updates between block 24,430,314 and the P9 deployment are only
covered by the one-off snapshot of 2026-10-12.

**Proof.** Scratch test (same file as R2-K-1):

```ts
test('R2: before the first Portal 9 launch the pass throws, so no Portal 8 pool is watched', async () => {
    const f = fixture([]);
    f.store.db.run('DELETE FROM p9_launches');
    let ran = 0;
    f.monitor.protocolFees = async () => { ran++; return true; };
    await assert.rejects(new P9MonitorRunner(f.monitor).pass(20n, 5000), /empty P9 population/);
    console.log('protocolFees ran', ran, 'times with a P8 pool known:', knownPools(f.store).get(P8_POOL));
    assert.equal(ran, 0);
});
```

```
protocolFees ran 0 times with a P8 pool known: { portal: 'p8', token: '0x0000000000000000000000000000000000000028' }
✔ R2: before the first Portal 9 launch the pass throws, so no Portal 8 pool is watched (10.531333ms)
```

The P8-OFF case is proven by file:line (no other writer of `p8_launches`: `grep -rn "INSERT INTO p8_launches" keeper/src`
→ `src/modules/p8/store.ts:52` only).

**Recommendation (KEEPER + DOC).** Run the C9 step before the empty-population check; source P8 pool ids independently
of the P8 module (the PositionManager derivation in `scripts/p8-protocol-fees.ts`, or a committed P8 pool list), and
raise a critical alert when the P8 pool set is empty or its census incomplete. Document the dependency in HANDOFF.

### R2-K-4 (Low): KEEP-75 re-replaces a switched-off module's cancel every `dropMs`, even while it sits in the mempool fairly priced

**Location.** `keeper/src/core/sender/index.ts:802-806` (`cancel = switchedOff || …`), `:832-837` (a cancel is always
replaced after `dropMs`), `:954`.

**Description.** For an ordinary cancel row `#mustCancel` is false, so it takes the visible / fairly-priced / wait path.
For a switched-off module `switchedOff` forces `cancel = true` for the cancel row too, so each `dropMs` signs a new
cancel at +15% until `maxReplacements` (3), then `stuck`. The nonce is never double-spent and the lane is not wedged;
the cost is three needless fee bumps per switched-off nonce (and three `same-nonce replacement` warns).

**Proof** (scratch `test/zz-audit-r2-k75.test.ts`, run, then deleted):

```ts
test('R2: a switched-off module\'s cancel, visible and fairly priced, is re-replaced with a fee bump every dropMs', async () => {
    const { rig, chain, clock } = await sim();
    try {
        let p9On = true;
        const lane = await rig.lane(0, { options: { dropMs: 1000, maxRebroadcasts: 3 }, semanticVerifiers: { p9: { ...p9Verifier, async preflight() {} } },
            gate: (m: string) => m !== 'p9' || p9On, cancelGate: () => true });
        const sent = await lane.submit(p9Action('crankBuy', A, [T], 'buy', { token: T }));
        if (sent.status !== 'submitted') throw Error('submit');
        p9On = false; // operator switches P9 off; the crank tx is still in the mempool (visible, fairly priced)
        for (let i = 0; i < 8; i++) { clock.advance(1100); await lane.tick(); }
        const rows = rig.journal.byAction(sent.actionId);
        console.log('rows at the nonce:', rows.map(r => `${r.kind}@${r.gas_price}`).join(' -> '));
        console.log('mempool size', chain.mempool.size);
        assert.ok(rows.filter(r => r.kind === 'cancel').length > 1, 'more than one cancel signed for one nonce while nothing was mined');
    } finally { rig.close(); }
});
```

```
rows at the nonce: crankBuy@27500000000 -> cancel@31625000001 -> cancel@36368750002 -> cancel@41824062503
mempool size 1
✔ R2: a switched-off module's cancel, visible and fairly priced, is re-replaced with a fee bump every dropMs (45.587583ms)
```

**Recommendation (KEEPER + TEST).** `let cancel = (switchedOff && newest.kind !== "cancel") || this.#mustCancel(newest)`;
an existing cancel then follows the normal rebroadcast rules.

### R2-K-5 (Low): KEEP-75 turns any `false` from the module gate into an irreversible cancel, including P8's config-read failure

**Location.** `keeper/src/modules/p8/operations.ts:11-17` (`p8LiveGate`: any exception in `loadConfig`, or a params
fingerprint differing from the pinned one, returns `false`), used by `keeper/src/processes/crank.ts:108` and
`keeper/src/processes/holder.ts:48`; `keeper/src/core/sender/index.ts:802`.

**Description.** Before KEEP-75 a `false` gate made the row wait. Now it cancels the pending P8 transaction after
`dropMs` (and writes off unsent work). `p8LiveGate` re-reads the config file on every call and returns `false` on any
error: an operator mid-edit of the config, or a P8 params change made on disk before restart, now cancels pending P8
work. The alert says "switched off in send.json", which is not what happened. Similarly `holderGate('holders')`
depends on `control.allowed('p6p7')` (`modules/holders/control.ts:3`): turning P6/P7 off cancels pending holder pushes.

**Impact.** Wasted gas and dropped (re-planned) work; misleading operator text. Proven by reading; not run.

**Recommendation (KEEPER).** Cancel only on an explicit send.json module switch (`control.allowed(module) === false`), not
on derived gates; let a config-read failure wait, as before.

### R2-K-6 (Low): DR-K-13 "an alert at every fallback use" is a store refresh, not a page; the docs overstate it

**Location.** `keeper/src/modules/p9/simulation.ts:28-32` (`markSimulateFallback` → `raiseAlert` on a firing condition),
`keeper/src/core/alerts/engine.ts:107-112` (`due`); `keeper/HANDOFF.md` row 6 and the `rpc:simulate-fallback` row
("Raised at the moment of each fallback use"); `keeper/docs/FOLLOWUP_2026-10-12.md` Part D.

**Description.** The first use of an episode is delivered at once (critical). Later uses only update the firing row;
delivery is 15 min, then hourly. That meets "critical, hourly repeat, recovery notice", but not a literal "alert at
every use". The fallback cannot run silently: without a sink `P9Simulator` refuses it (`simulation.ts:78`), and both
production constructors (`runtime.ts:81-84`, `:97`) pass the sink. Recovery is announced only by the crank
(`crank.ts:261`): a holder-only P9 deployment (crank P9 OFF, holder `policy.p9` on) never settles the alert.

**Recommendation (DOC; KEEPER for the holder-only case).** State the delivery cadence exactly; settle from any process
that probes `eth_simulateV1`.

### R2-K-7 (Low, unproven): KEEP-34's "behind" test uses a per-endpoint head that only that endpoint's `eth_blockNumber` or a probe refreshes

**Location.** `keeper/src/core/rpc/pool.ts:388` (`behind = pinned > ep.head`), `:413-416` (head updated only on that
endpoint's own `eth_blockNumber`), `:570-590` (`#withFailover`: a deterministic answer plus any transient one starts another
round; after 4 rounds `AllEndpointsFailed`).

**Description.** With two endpoints, a genuine data-less revert at a pinned block can be answered as "revert" by one
endpoint and as `behind` by another whose recorded head is stale (not truly lagging). The call then retries for
~3.5 s and ends as `AllEndpointsFailed` instead of a deterministic revert: an outage instead of "work no longer
applies", which in `#replace` means the KEEP-32 rebroadcast of the same raw instead of a cancel, and a failure counted
against a healthy endpoint. Reverts with data (custom errors) are unaffected. Not demonstrated with a test.

**Recommendation (KEEPER + TEST).** Before classifying `behind`, refresh that endpoint's head (one `eth_blockNumber`)
or treat one endpoint's deterministic revert at a block it has as conclusive.

### R2-K-8 (Low): the HANDOFF still describes retired hand-written ABI deltas as current

**Location.** `keeper/HANDOFF.md` follow-up table row B ("Contract surface at `dfbe2b19` as hand-written ABI deltas
(`src/modules/p9/abi-delta.ts`) over the untouched vendored JSON") and the post-regeneration steps 3-4 (edit
`abi-delta.ts`, pin count 464); `abi-delta.ts` was deleted in `0af3de4f` and the pins are 486. The same section's
"DONE" paragraph contradicts row B.

**Recommendation (DOC).** Rewrite row B to "vendored at 96fb5094 (59143672 has the same `contracts-portal9/`)".

### R2-K-9 (Low): tests that would not catch a broken C9 or KEEP-75 property

- `test/c9-protocol-fee.test.ts` seeds every pool before the scan; nothing tests a pool recorded after its fee event
  (R2-K-1), the empty-P9 pass (R2-K-3) or `ProtocolFeeControllerUpdated` (R2-K-2).
- `test/p9-sender.test.ts` "KEEP-75" clears the mempool and checks only that one cancel is signed; nothing bounds the
  number of cancels (R2-K-4) or checks that a derived gate (P8 live gate) does not cancel (R2-K-5).
- `test/fallback-dr-k-13.test.ts` calls `due()` directly; no test drives `deliverAlerts` over two hours to show the
  hourly page.

**Recommendation (TEST).** Add the two scratch tests above (inverted to assert the fix) and the missing cases.

### R2-K-10 (Info): the rehearsal guard is loopback-and-anvil only; its signatures are valid Arc-mainnet transactions

`scripts/rehearse-p9.ts:24-31` accepts only `http://127.0.0.1:<port>`; `guard()` (`:47-53`) requires
`web3_clientVersion` starting `anvil/` and chain `0x13b2`, re-checked before every signature and every
`eth_sendRawTransaction` (`:58-62`, `:80`); only listed read methods pass; `fetchTransport` uses `redirect: "error"`
(`src/core/rpc/transport.ts:29`). It cannot reach anything but a loopback anvil short of a local proxy that lies about
`web3_clientVersion`. Note: it signs with anvil's public account 0 under chain id 5042 (Arc mainnet's), so the raws in a
rehearsal database are replayable on Arc if that public address ever holds gas there. Keep rehearsal databases out of
shared places, or use a non-5042 fork chain id.

### R2-K-11 (Info): secrets

No new code logs, persists or sends a key or a keyed URL. `scripts/p8-protocol-fees.ts:44-50` accepts only the two
official hosts with no credentials, path or query and prints hosts only; `alertText` (`src/core/alerts/index.ts:55-60`)
withholds HTTP bodies; RPC errors carry `ep.label`, not the URL; the rehearsal key is anvil's public key.

### R2-K-12 (Info): KEEP-35 still runs the simulation up to 1 s ahead on Arc

`core/rpc/simulate.ts:22` sets `time = parent + 1`. Arc produces about two blocks a second, so the next real block
often has the parent's timestamp; geth requires strictly increasing simulated timestamps, so +1 s is the minimum the
method allows. Residual: time-based logic (bucket refill, vesting) can prove 1 s early and skip on chain. Accepted
residual; worth one line in HANDOFF.

### R2-K-13 (Info): the suite leaves `gk2-*` directories in `$TMPDIR` on every run

Cause: `test/fakes/rig.ts:74` creates `join(tmpDir(), "keeper.sqlite")` (`tmpDir` = `mkdtempSync(join(tmpdir(),
"gk2-"))`, `:32`) and `Rig.close()` (`:126-137`) closes the store but never removes the directory; `signer`, `journal`,
`log`, `lease` and `property` tests do the same with their own prefixes. After this audit's runs `$TMPDIR` held 8,695
`gk2-*` entries. Not fixed (as instructed).

### R2-K-14 (Info): the suite starts anvil

`test/fakes/anvil.ts:52-55` spawns `anvil` on a loopback port (e.g. `test/p9-sender.test.ts` "Anvil native topup").
The brief asked for one suite run and also "never anvil"; the one requested run did start local anvil instances
through the fixture. No other anvil was run; the scratch tests used the in-process `SimChain`.

### ABI check (no finding)

- `git diff 96fb5094 59143672 -- contracts-portal9` is empty (96fb5094 is an ancestor of 59143672; only docs differ).
- `abi/p9/SOURCES.json`: all 12 ABI sha256 match the files; every first-party source hash matches the blob at
  59143672. `PINS.json`: 486 pins, each selector/topic recomputed and equal; no extra pins.
- 766 ABI items (functions, events, errors) compared with the Solidity at 59143672: name, input types and order,
  indexed flags. No mismatch (OpenZeppelin errors, v4 types and locally declared helper interfaces explained every
  parser flag).
- Every call, decode and event the keeper makes (read, planner, receipts, events, monitor, status) maps to an existing
  function / event with the right argument order and output layout, enums included. 210 unique error selectors, no
  collision, so `revertName` is unambiguous.
- No live code references the removed lock lane. Residues: comments (`read.ts:95-96`, `status.ts:17`), the startup
  cleanup of `lock-*` alerts (intended), a harmless `lock: '0'` in a test fixture (`test/h22c-p9-quarantine.test.ts:331`),
  historical reports (`docs/GK-12_REPORT.md`, `docs/GK-14_REPORT.md`, `docs/audit-step2/round1/c-crank.md:341`).
  Portal 8's own lock executor code is live and correct.
- `scripts/vendor-p9.ts` hardening (Info): non-`src/` compiler inputs (OpenZeppelin, v4-core) are not hash-checked;
  errors are not pinned in `PINS.json`; output path depends on the working directory.

## Part 2: the site spec (PR #153)

Read: `docs/portal9/site/SITE_SPEC_FOR_POTATO.md` (748 lines), `APPENDIX_A_ERRORS.md`, `APPENDIX_B_PR144_LOGIC.md`,
`SESSION_LOG_SITE.md` at `ab08ddde`. "spec `:n`" below means `SITE_SPEC_FOR_POTATO.md` line n; `[SITE]` paths are at
`origin/codex/argus-portal9-site` `b3fdee41`; contract paths are `contracts-portal9/` at 59143672.

### R2-S-1 (Medium): the badge counts vested, releasable tokens as "still locked"

**Spec.** `:324` "**Amount** | `amount` (locked at launch) and still locked = `amount − released`"; the OPEN item
`:336-337` proposes `lockedTotal(token)` for "X% of supply locked".

**Truth.** `releasable = vested(now) − released` (`src/ArgusV6VestingVault.sol:236-240`) and `release` is callable by
anyone at any time (`:137-140`). `amount − released` therefore includes tokens that have vested and can be paid to the
beneficiary in the next block. `lockedTotal` is the same sum, Σ(amount − released) (`:84`, `:129`, `:164`).

**Impact.** After the first tranche, the badge shows tokens the dev can take liquid at once as "Dev supply locked":
the "locked" figure and its "% of supply" overstate what is actually locked. This is exactly the kind of statement a
holder relies on.

**Recommendation (SPEC).** Three figures: locked at launch (`amount`); still vesting (`amount − vestedAt(id, now)`);
vested, not yet released (`releasable(id)`). Use "still vesting" for "locked" and any "% locked". If `lockedTotal` is
ever shown, label it "held by the vault (vested or not)".

### R2-S-2 (Medium): Appendix A.3 gives the wrong selector for `IdentityLaunchNotTakeoverEligible`

`APPENDIX_A_ERRORS.md:62`: "`IdentityLaunchNotTakeoverEligible(address token)` | `0xda817e19`". The declaration is
`error IdentityLaunchNotTakeoverEligible(address token);` (`src/interfaces/IArgusV6TakeoverDesk.sol:115`; vendored
`keeper/abi/p9/ArgusV6TakeoverDesk.json` has the `(address)` form). Recomputed with viem `toFunctionSelector`:

```
IdentityLaunchNotTakeoverEligible(address) 0x6500431a
IdentityLaunchNotTakeoverEligible()        0xda817e19
```

`0xda817e19` is the no-argument form. A decoder pinned to the spec's value never names this error. Fix (SPEC):
`0x6500431a`; and pin error selectors from the vendored ABI, not by hand (the keeper's `PINS.json` pins only
functions and events).

### R2-S-3 (Medium): §7 misses PR #144's always-shown claim "No base or pool fee"

`[SITE] ark-web/lib/portal9TradeCopy.ts:11-12`:

```ts
  {id: "tax", section: "§2 G1", when: "always",
    text: "A trader pays exactly the configured tax, 1–10% per leg, in the quote asset, plus only the documented 3-second anti-snipe surcharge. No base or pool fee."},
```

With the v4 protocol fee switched on (D-1), a trader on a Portal 9 pool may pay up to 0.1% per direction more, taken
in the launch token on a sell. X9 (spec §7) covers only the gated `protocolFee` line (`:31-32`), not this one, which is
always shown. A port that fixes X9 and keeps this line contradicts D-1 on the same panel. Related (Argus's own fees,
lower risk): `ark-web/integrations/defillama/portal9Fees.ts:14`, `…/dimension-adapters/fees/arguspad/index.ts:649`.
Fix (SPEC): add as X16; the line must defer to D-1 ("plus, if set, Uniswap's protocol fee, not Argus's").

### R2-S-4 (Medium): §7 misses PR #144 showing the full opening-buy output as the recipient's

`[SITE] ark-web/app/portal9/token/[address]/page.tsx:269-271` shows "Opening buy recipient" and "Opening tokens out"
= `OpeningBuy.tokensOut`. With a dev lock, `tokensOut` is the full output and the locked part went to the vault
(`src/interfaces/IArgusV6Portal.sol:112-115`; `src/ArgusV6Portal.sol:504-506`). The spec states the rule (§1.2,
`:97-98`: liquid = `tokensOut − Locked.amount`) but does not list this location, so the port can carry over a page that
presents locked tokens as received by the recipient. Fix (SPEC): add as X17.

### R2-S-5 (Medium): the D-1 text promises monitoring the keeper does not fully deliver

The final, verbatim D-1 text the site must show (spec §4) ends: "Argus monitors Arc for protocol-fee changes on Portal 9
and Portal 8 pools." As built at `b99a2b04`: updates on pools recorded after the event are lost (R2-K-1, test),
`ProtocolFeeControllerUpdated` is not alerted though D-1's own monitoring line requires it (R2-K-2), and no Portal 8 pool
is watched with P8 OFF or before the first P9 launch (R2-K-3, test). Fix: KEEPER (R2-K-1..3) before the site publishes
D-1; SPEC: note in §4 that the claim rests on those.

### R2-S-6 (Low): `PoolManager.getSlot0` does not exist

Spec `:582` ("read the pool's current fee with `PoolManager.getSlot0(poolId)`") and `:622` (§5 ABI table). `getSlot0`
is v4-core `StateLibrary` over `extsload`; the cited fork test uses it through `using StateLibrary for IPoolManager`
(`test/p1d/fork/ArgusV6P1dFork.t.sol:12`, `:95`, `:714`). A call to the PoolManager reverts. PR #144 reads it correctly
from the periphery `StateView` (`[SITE] ark-web/lib/portal9Trade.ts:135`, `:362`). Fix (SPEC): `StateView.getSlot0`, or
`PoolManager.extsload(slot0)` with protocolFee = bits 184..207 (as `keeper/scripts/p8-protocol-fees.ts`).

### R2-S-7 (Low): `checkSchedule` does not check the amount

Spec `:129`: "`checkSchedule` … It applies exactly the limits below"; the table (`:158`) includes "amount ≥ count".
`checkSchedule(uint256,uint256,uint256)` (`src/ArgusV6VestingVault.sol:196-210`) has no amount; `lock` checks the
**measured** `received ≥ count` after the pull (`:111`). A passing preview does not mean `lock` succeeds (fee-on-transfer
tokens). §2.1 item 4 separately asks for the `locked ≥ count` pre-check; say so at `:129`.

### R2-S-8 (Low): vault errors miscounted; `SafeERC20FailedOperation` missing

Spec `:220` "the vault (14 errors)": the interface declares 15 (`src/interfaces/IArgusV6VestingVault.sol:53-72`), the
vendored ABI has 17 (plus `ReentrancyGuardReentrantCall()`, `SafeERC20FailedOperation(address)`). Appendix A.2 lists 16;
missing `SafeERC20FailedOperation(address)` = `0x5274afe7`, raised by `lock` / `release` / `sweep` through SafeERC20
(`src/ArgusV6VestingVault.sol:107`, `:166`, `:187`) for a token that returns false: reachable from §2.4 "lock tokens for
any token".

### R2-S-9 (Low): Appendix B.1's tuple selector is the old struct's

`APPENDIX_B_PR144_LOGIC.md:14`: "the plain tuple selector `0xd757df6e` reverts on the library". Recomputed:
`launchDigest(<LaunchParams>,address,address,uint256,uint256)` = `0xd757df6e` with the old `uint16[5]`, no-devLock
struct, `0xada931b5` with the current one (the same tuple gives `launch` = `0x5c093a86`, matching §1.4). The library
selector `0xcd922998` is unchanged.

### R2-S-10 (Low): §4's facts are stale; the quote is not

The 11 quoted lines of D-1 (spec §4) are byte-identical to `docs/portal9/DISCLOSURES.md` D-1 at 59143672 (`diff`
empty; the text is unchanged since `7a047eeb`; the 2026-10-12 update, `96fb5094`, touched the facts table only). Stale:
spec `:538-539` ("The rest of the range was not verified … Which pools were affected, Portal 8's included, is not
established"). D-1's table now records 24,730,314 → 25,673,989 verified, 3 more events (22 in all), none on a Portal 9
or Portal 8 pool; only the first 19 events' pools are unidentified; the keeper's 2026-10-12 read found all 6,227 Portal 8
pools at fee 0. The §3.2 "index-RPC caveat" (`:452-453`) is dated the same way. (Side note, not the spec's: D-1
`DISCLOSURES.md:38` "the range 24,730,314 → head is unverified" contradicts its own row at line 30.)

### R2-S-11 (Info): statements overtaken by later commits

- `:194-195`, `:596-598`, `:739-742`: the committed `portal9-predicted-addresses.anvil.json` "still names `lockVault`
  and has no `VestingVault`". At 59143672 it names `VestingVault` (lines 19, 40) and no `lockVault` (regenerated,
  `91e262cc`). The production manifest still does not exist.
- `:8-9` and O1 (`:681`): "The G5 ruling text is not in the repo": it is, PRD v2.30 lines 745 and 833 (`7a047eeb`).
- `:194` `script/Portal9DeployBase.sol:1247` is `:1292` at 59143672; `deploy.order` is at config lines 808-827, not 805-827.

### R2-S-12 (Info): §7 is right but incomplete

X1–X15 were each re-read at `b3fdee41`: all real and correctly described. Incomplete: X1's "Lock" labels also at
`Portal9LaunchForm.tsx:301`, `:452`, message at `portal9Draft.ts:90`; X5 understates the effect: `portal9LaneBudgets.ts:14-16`
reads lanes 0-4 in one `Promise.all`, so `laneBudget(4)` reverting fails the whole lane panel (hidden by `allSettled`,
`page.tsx:55`, `:67`), not just the Lock row; `DexFactoryKindCorrected` is absent from #144's catalogue
(`portal9EventCatalog.ts:66-72`) and appears only in §1.8 / §3.5. New contradictions: R2-S-3, R2-S-4.

### R2-S-13 (Info, unproven wording): release is not automatic, and the badge should say so

The spec never presents a release as automatic, and §2.3 says anyone may release. But §2.2's "Next unlock" gives only a
date; a holder may read it as "these tokens become liquid then". A vested tranche stays in the vault until someone calls
`release`, and then it can go out at once (R2-S-1). One line next to "Next unlock" covers it.

### Checked and correct (site spec)

The beneficiary is never presented as changeable, a dev lock is never a burn (§2.2 "Never call it a burn"), release is
never automatic. Every vault selector and topic0 (§1.3), the `launch` / `launchWithPermit` / `previewTerms` selectors and
the full `LaunchParams` tuple (§1.4), `Launched` / `OpeningBuy` topics, `Lock` struct order and types, `Locked` indexed
fields (topic2 = token), `DevLock` at field 15, validation (`ArgusV6Portal.sol:374-380`) and execution (`:499-506`),
`LaunchMath.devLock` (floor, exact approval, Portal as depositor), R-VV-4 vesting math and the next-unlock formula,
`release` / `releaseMany`, the vault salt, PoolManager address, the vault in the exclusion set and `isReserved`,
error selectors in A.1 / A.2 (except R2-S-2), gas figure 13,277,446.

**E8 limits** (`src/ArgusV6VestingVault.sol:59-68`, `checkSchedule` `:196-210`), all stated exactly by the spec
(inclusive bounds, seconds, fields): count 1–260 (`:197`); count 1 ⇒ interval 0, count ≥ 2 ⇒ interval 1–365 days
(`:198-203`); first tranche ≥ 1 day (`:204`) and ≤ 1,825 days (`:206`); last tranche 7–1,825 days (`:207-209`);
amount ≥ count only in `lock` (`:111`, see R2-S-7). Note for the form: with `count = 1` the 7-day `MIN_END` dominates,
so a type (a) lock is 7–1,825 days (the spec says so, §2.1).

**Bond numbers**: `BOND_READ_GAS = 600_000` (`ArgusV6TaxHook.sol:96`), `BOND_READ_RESERVE = 204_000` (`e8faa2af:…:105`, internal,
used at `:424-426`); headroom 804,000 = 600,000 + 204,000. The "~542,500" latch threshold matches DR-C-94; it is a
measurement, not derivable from code (not re-verified). *History: at audit time (`3339d39f`, C10 / DR-C-90) the reserve
was 187,000 (`:103`), the headroom 787,000 and the threshold ~525,000; R2-C-2 (M, 2026-10-13, `b41aa913`) superseded them.*

**PR #144 X1–X15**: all real (above).

## Stale in the site spec

§5 was written before the vendored ABIs:

1. `:589-590` "**None is generated here.** Every ABI and address comes from the regeneration window": the window ran.
   12 ABIs are vendored at 96fb5094 in `keeper/abi/p9/` with `PINS.json` (486 function / event pins) and `SOURCES.json`
   (source keccaks); the local `.anvil` predicted addresses are regenerated (59143672). Only production addresses remain.
2. `:597-598` "Every address in the committed `…predicted-addresses.anvil.json` is stale. It still names `lockVault`":
   no longer names `lockVault`; has `VestingVault` (R2-S-11). Same at `:194-195` (§1.3) and `:739-742` (§8).
3. `:617`, `:619`, `:621` "(regenerate)", "regenerate all": done for the 12 vendored contracts. Not vendored, still to
   come from the contracts build: `ArgusV6LaunchMath` (for `launchDigest` and `DevLockTransferFailed` `0x5f0c9684`),
   `ArgusV6Zap`, `ArgusV6Basket`, `ArgusV6BasketFactory`, the factories and the readers.
4. `:620` "`ArgusV6LaneExecutor` | the index | `bucketState` 4-tuple": the vendored outputs are **unnamed**
   (`(uint32,uint32,uint32,uint64)`); names come from source. `laneBudget` is on the Escrow ABI, not the executor's.
5. `:622` "Uniswap v4 `PoolManager` | `getSlot0`": wrong contract (R2-S-6): `StateView.getSlot0`.
6. `:624` "Pin them … the pins in §1.4 and §1.3": all §1.3 / §1.4 values match `PINS.json`, but `PINS.json` has no
   errors, so Appendix A's selectors are pinned nowhere (and A.3 is wrong, R2-S-2).
7. `:613-614` the Portal ABI does not carry `DevLockTransferFailed` or any vault error: the launch decoder must merge the
   vault ABI and LaunchMath's error (from source, not vendored).

Elsewhere: `:538-539` and `:452-453` (C9 facts, R2-S-10); `:8-9`, `:681` (G5 text); `:220` (14 errors); `:194` and
config line citations (R2-S-11); Appendix B.1 `:14` (`0xd757df6e`, R2-S-9).

## What I did not cover, and why

- **Live chain state.** No RPC was used: whether Arc's executor `poolManager()` equals `0x8366…0951` (the keeper's
  "Portal 8 shares it" assumption), and the current protocol fees, were not re-read (read-only window; no keys needed,
  but not in scope).
- **R2-K-5 and R2-K-7** are reasoned from code, not run.
- **The soak** (`soak/`) changes were read for the lane removal only; the soak was not run (it needs anvil).
- **P8 / P6-P7 modules** outside the diff were read only where the diff calls into them (`p8LiveGate`, `holderGate`,
  the P6/P7 bundler).
- **The "~542,500" latch figure** (DR-C-94; ~525,000 under DR-C-90 at audit time) is a measurement; not reproducible without forge.
- **PR #144 beyond §7 and the fee / opening-buy paths**: Appendix B's B.2–B.5 logic was spot-checked, not audited line by line.
- **`SESSION_LOG_SITE.md`** was read for claims only; nothing in it contradicted the code beyond what is listed.
