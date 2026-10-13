# Audit round 2: contracts and deploy tooling findings

- **Scope:** `git diff origin/codex/argus-portal9-integration...origin/portal9/vesting-vault -- contracts-portal9/src contracts-portal9/script tools`
  (base `0105ca95`, head **`59143672`**, PR #151, the top of the stack #146–#151). This covers Delta D1, Tooling D1, the lane
  removal, the vesting vault V0–V6 and the regeneration window. It also covers the whole-system properties listed in the
  brief, the deploy tooling as an attack surface, the regression of the change log's Fixed items, and test quality.
- **Round-2 checklist found in the repo:** `docs/portal9/SESSION_LOG.md` entry (ad), "For audit round 2". It names the two
  receipt-gate fixes in `script/Portal9DeployBase.sol` (`e53a1f68` the receipt decode = RG-1, `906d0f8b` the bounded
  re-read = RG-2) and notes that the gate's `vm.eth_getLogs` reads are single reads. Both are covered below ("RG-1 / RG-2").
- **Method:**
  - I formed my own view from spec v2.30 (§5 steps 3/6/7/12, §6.13 R-VV-1…13, §15) and the code first. Only then did I
    read `SESSION_LOG.md`, `AUDIT_CHANGELOG.md`, `RECONCILE_1008.md`, `V5.md` and `DECISIONS_REGISTER.md`.
  - Read-only subagents did parallel reading of the tooling, the eventscan, the mutants and the regression map. I checked
    every finding they raised against the code myself before recording it, and dropped or downgraded those I could not
    confirm.
  - Every forge command ran in this window, one at a time.
- **Line numbers** are at `59143672`.

## Summary

| ID | Severity | Title | Location (at 59143672) | Fix class | Proven | Disposition (M's triage 2026-10-13; session (ag)) |
|---|---|---|---|---|---|---|
| R2-T-1 | **Medium** | Any third party can make the go-live event scan fail (`--stage configured` and `final`) by locking 1 wei of any token in the permissionless vault, so "no unpause" | `tools/portal9-eventscan/eventscan.py:95`, `:673-690` | TOOLING | yes | Fixed `d1722963` |
| R2-T-2 | **Medium** | Any holder of 1 raw unit of the EURC canary token can make `CanaryPortal9Status` (runbook 12.6 / 12.10) revert forever by locking it for the Safe | `contracts-portal9/script/CanaryPortal9.s.sol:98-118` (`:112`), used at `:758` | SCRIPT | yes | Fixed `3bd6362a` |
| R2-T-3 | Low | Stage B wires `Portal.wire` slot 7 (`vestingVault`) and the one-shot setters from a predicted file that nothing re-derives; the config binding of the vault slot that existed before V5 was removed | `script/Portal9DeployBase.sol:1311-1319`, `script/DeployPortal9Portal.s.sol:27-32,62-71`, `tools/portal9-broadcast:155-162` | SCRIPT + TOOLING | no (sequence given) | Fixed `45b8eae6` |
| R2-T-4 | Low | `rpc.is_loopback` treats any host that starts with `127.` as local, so a DNS name such as `127.evil.example` passes the I9a official-endpoint allowlist | `tools/deploy-config/rpc.py:49-51,54-58` | TOOLING | yes | Fixed `15297222` |
| R2-T-5 | Low | The keyed `ARC_RPC_URL` is printed in full when any forge step of `portal9-deploy` fails | `tools/portal9-deploy:404,415-417` | TOOLING | yes (code) | Fixed `45b8eae6` |
| R2-T-6 | Low | The DEPLOY-15 approval is an unauthenticated hash file next to the config; `tools/portal9-broadcast` and `docs/portal9/deploy/` are outside `AUDITED_PATHS` | `tools/portal9-deploy:239-241`, `tools/portal9-broadcast:73-82`, `script/Portal9DeployBase.sol:378-387` | TOOLING | no (design) | Fixed `45b8eae6` (the broadcaster audit-bound); Accepted (M, 2026-10-13) (the approval stays procedural, decision 1) |
| R2-T-7 | Low | `verify_batch` does not bind a call's target or value; `verify` reports PASSED without the on-chain check; the hidden `--multisend` override is unpinned | `tools/deploy-config/verify_batch.py:216-234,336-340,355` | TOOLING | no (design) | Fixed `15297222` |
| R2-T-8 | Low | A config with `_standIns` skips DEPLOY-15 in forge on the strength of the RPC's own `web3_clientVersion` (`anvil/…`) | `script/Portal9DeployBase.sol:343-351,379` | SCRIPT | no | Fixed `45b8eae6` |
| R2-T-9 | Low | The eventscan accepts an empty or truncated `eth_getLogs` answer from a rotated or lagging endpoint, and never checks the canary lock's `firstUnlock` | `tools/portal9-eventscan/scan.py:142-151,184-199`; `eventscan.py:694-705` | TOOLING + TEST | no | Fixed `d1722963` |
| R2-C-1 | Low | `releaseMany` is all-or-nothing: a stranger plants a lock naming a victim with a token that reverts on transfer out, and `releaseMany(locksOf(victim))` reverts | `src/ArgusV6VestingVault.sol:143-147` | DOC (or REDEPLOY) | yes | Accepted (M, 2026-10-13) (decision 3, in the contract; spec R-VV-6 note) |
| R2-C-2 | Low | The I-16 bond-read reserve (187,000) is measured only for a single-hop Universal Router swap; a multi-hop route's tail after the hook can exceed it | `src/ArgusV6TaxHook.sol:96-103,420-424` | TEST / DOC | no | **Fixed-pending-verify** (M, 2026-10-13, option A: `BOND_READ_RESERVE` 204,000, `b41aa913`; two-hop regressions `7aad7604`; 3+ hops accepted, spec §15; DR-C-94). Was: STOPPED (two-hop worst 169,752; 187,000 covered it by 10.2%) |
| R2-C-3 | Low | Test gaps: `Released.releasedTotal` is never asserted after a partial release; the vault invariant suite runs only plain tokens | `test/vault/*` | TEST | n/a | Fixed `1b8ae73f` |
| R2-C-4 | Info | Locks naming a launch's creator can be forged by anyone (`depositor` is the only distinguishing field); the per-beneficiary index can be spammed | `src/ArgusV6VestingVault.sol:96-133` | DOC | n/a | Accepted (M, 2026-10-13) (Info) |
| R2-C-5 | Info | `correctDexFactoryKind`'s premise ("a wrong kind makes every `markPool` through it revert") holds only for factories that implement one lookup shape | `src/interfaces/IArgusV6LineControl.sol:69-73`, `src/ArgusV6Token.sol:284-293` | DOC | n/a | Accepted (M, 2026-10-13) (Info; the NatSpec is `src/`, unchanged) |
| R2-T-10 | Info | Tooling notes: `safe_creation` treats a missing receipt `transactionHash` / tx `chainId` as OK; the RPC cache in `$TMPDIR` is trusted on read; preflight contacts a refused `--rpc-url-2`; no head-timestamp staleness check; the rehearsal and production broadcast records share a path; no codehash pin on the CREATE2 factory; stale runbook text (J-R2-SC, `_requirePredictedMatches`); eventscan README counts | see the finding | TOOLING / DOC | n/a | Fixed `d1722963` (the scan's non-list answer) and the records commit (the stale docs); Accepted (M, 2026-10-13) (the other notes) |

**Counts:** Critical 0, High 0, Medium 2 (both proven), Low 10, Info 3.

No finding in `src/` is Medium or above. Every Medium is a deploy-day liveness issue, not a loss of funds.

---

## Findings

### R2-T-1 (Medium, proven): anyone can fail the go-live event scan

**Description.**
- The vesting vault is permissionless by design (R-VV-2, decision 4): anyone can `lock` any ERC-20 from the moment stage A
  deploys it.
- The eventscan classes every `ArgusV6VestingVault.Locked` as `DEVLOCK` (`eventscan.py:95`). At `--stage configured` it
  reports any lock as `EXTRA` (`:673-678`). At `--stage final` it reports any lock that is not the EURC canary's as
  `EXTRA` (`:681-686`), plus any second lock of the canary token (`:689-690`).
- Runbook §6 step 12.11.2 requires both scans (two RPCs) to print `CLEAN`, and "a failing checker or a scan difference
  means **no unpause**".
- So one `vault.lock(junkToken, 1, anyone, 7 days, 0, 1)` costs the attacker one transaction and a token they deploy
  themselves. It sits permanently inside the scanned range (`--from-block` = the deploy), so every later scan of the
  range fails the same way.
- This is new with V5. Every other permissionless event is classed `ACTIVITY`, and every other `REGISTRY` / `ADMIN` event
  is Safe-only. The behaviour is tested as intended (`test_another_lock_before_the_final_unpause_is_extra`), but the
  test assumes only the Safe's own path can produce a lock.

**Impact.**
- The production unpause gate can be blocked indefinitely, at near-zero cost, by anyone.
- Recovering needs a tooling change on deploy day, then a re-review.
- No funds are at risk: launches stay paused.

**Proof.** `$SCRATCHPAD/r2_eventscan_grief.py` drives the repo's own fixtures (`tools/portal9-eventscan/tests/test_eventscan.py`):

```python
import sys, unittest
sys.path.insert(0, "/Users/slabz/argus/p9-vesting/tools/portal9-eventscan/tests")
import test_eventscan as T

STRANGER, JUNK = T.a("ba"), T.a("cc")  # any wallet; a token it deployed itself

class R2(unittest.TestCase):
    def test_stranger_lock_fails_final_and_configured(self):
        junk = (650, "VestingVault", "Locked", {"id": 2, "token": JUNK, "beneficiary": STRANGER,
                                                "depositor": STRANGER, "amount": 1, "firstUnlock": 10**9,
                                                "interval": 0, "count": 1})
        for stage, base in (("final", T.all_events()), ("configured", T.all_events("configured"))):
            code, rep, lines, _ = T.run(events=base + [junk], stage=stage)
            print(stage, "exit", code, T.kinds(rep), rep["differences"][0]["note"], "|", lines[-1])
            self.assertEqual(code, 1)
            self.assertEqual(T.kinds(rep), [("EXTRA", "devLocks")])
```

```
test_stranger_lock_fails_final_and_configured ... ok
Ran 1 test in 0.181s
OK
final exit 1 [('EXTRA', 'devLocks')] a lock other than the EURC canary's dev lock before the final unpause | Portal9 eventscan FAILED: 1 difference(s)
configured exit 1 [('EXTRA', 'devLocks')] --stage configured expects no lock in the vesting vault yet | Portal9 eventscan FAILED: 1 difference(s)
```

The on-chain half (a stranger's lock of a self-deployed token is accepted) is shown by `R2VaultGrief` under R2-C-1
(the attacker's `lock` of `PoisonToken`).

**Recommendation.**
- Compare only locks that can concern the line: depositor = the Portal, or token = a Portal 9 launch token.
- Count every other `Locked` as `ACTIVITY`, and print it for a human to look at.
- Keep the "exactly one canary lock with depositor = the Portal" rule. Ignore third-party locks of the canary token whose
  depositor is not the Portal (see R2-T-2).
- Add a test with a stranger's lock.

### R2-T-2 (Medium, proven): anyone can make `CanaryPortal9Status` revert

**Description.**
- `_devLockOf` (`CanaryPortal9.s.sol:98-118`) walks `locksOf(Safe)` and counts every lock whose token is the EURC canary
  token, whoever deposited it. It then `require(n == 1, …)` (`:112`).
- `CanaryPortal9Status` calls it for the EURC canary (`:758`). The runbook needs that script at 12.6 (convergence, the
  `PORTAL9_CANARY_TOKEN` lines the dry-runs read) and again at 12.10.
- Trading is public once the canary launches; only `launch` is paused. So anyone can buy 1 raw unit of the canary token
  and `lock(canaryToken, 1, Safe, 7 days, 0, 1)`.
- From then on `n == 2` forever: locks are never deleted, and released ones stay listed. Every run of the status script
  reverts.

**Impact.**
- The canary procedure stalls between 12.6 and 12.11 until `script/` changes. Per DR-D-01 / runbook, a `script/` change
  needs a re-audit.
- The cost to the attacker is cents.
- No funds are at risk.

**Proof.** Scratch test `test/zz-audit-r2/R2CanaryStatusGrief.t.sol` (deleted before commit). It calls the real `_devLockOf`
through a harness:

```solidity
contract CanaryHarness is Portal9Canary {
    function devLockOf(Portal9Line memory l, address b, address t) external view returns (uint256 id) {
        (id,) = _devLockOf(l, b, t);
    }
}

contract R2CanaryStatusGrief is Test {
    address constant SAFE = address(0x5AFE);
    address constant PORTAL = address(0x9047A1);
    address constant STRANGER = address(0xBAD);

    function test_R2_strangerLockMakesCanaryStatusRevert() public {
        vm.warp(1_000_000);
        ArgusV6VestingVault vault = new ArgusV6VestingVault(SAFE);
        MockERC20D canary = new MockERC20D("EURC canary", "CAN", 18); // stands in for the EURC canary launch token
        canary.mint(PORTAL, 1e24);
        canary.mint(STRANGER, 7); // 7 raw units, bought from the public pool
        vm.startPrank(PORTAL);   // the canary's dev lock as the Portal makes it
        canary.approve(address(vault), 5e23);
        vault.lock(address(canary), 5e23, SAFE, 1 days, 1 days, 7);
        vm.stopPrank();
        CanaryHarness h = new CanaryHarness();
        Portal9Line memory l;
        l.vestingVault = address(vault);
        console2.log("before: dev lock id", h.devLockOf(l, SAFE, address(canary)));
        vm.startPrank(STRANGER); // 1 raw unit of the canary token, for the Safe
        canary.approve(address(vault), 1);
        vault.lock(address(canary), 1, SAFE, 7 days, 0, 1);
        vm.stopPrank();
        vm.expectRevert(bytes("Portal9 canary: the vault does not hold exactly one dev lock of the dev-lock canary for the Safe"));
        h.devLockOf(l, SAFE, address(canary));
    }
}
```

```
$ forge test --match-path test/zz-audit-r2/R2CanaryStatusGrief.t.sol -vv
Compiling 1 files with Solc 0.8.26
Ran 1 test for test/zz-audit-r2/R2CanaryStatusGrief.t.sol:R2CanaryStatusGrief
[PASS] test_R2_strangerLockMakesCanaryStatusRevert() (gas: 2479513)
Logs:
  before: dev lock id 1
Suite result: ok. 1 passed; 0 failed; 0 skipped
(max RSS 2.51 GB)
```

**Recommendation.**
- Select the canary's lock by depositor and schedule, not by count: depositor = the Portal (it is not in `Lock`, so
  identify it from the launch transaction's `Locked`, or match `lockedAt` = the launch block's timestamp together with
  `firstUnlock`, `interval`, `count` and amount = floor(out × 5,000 / 10,000)).
- Ignore other locks of the token for the Safe, but print them.

### R2-T-3 (Low, unproven): stage B trusts the predicted file for the vault slot

**Description.**
- Stage B (`DeployPortal9Portal.run`, `:62-71`) reads the whole line from the predicted file (`_loadLine`, `:27-32`).
  `_requirePredictedMatches` (`Portal9DeployBase.sol:1311-1319`) checks only chainId, deployer, Safe and the absence of
  `.lockVault`.
- Stage B re-predicts only the Portal, and it does so from the file's own `lineControl`, `quoteRegistry`, `feeRouter` and
  `launchMath`. `_requireLineDeployed` checks code length only.
- `tools/portal9-broadcast` (`:155-162`) does not call `require_predictions_current()` for `stage-b` or the canary steps.
  `cmd_bundle` does call it (`tools/portal9-deploy:553`).
- Before V5, `_requirePredictedMatches` required `.lockVault == c.lockVault` (base `Portal9DeployBase.sol:897`), so slot
  7 was bound to the approved config. V5 removed that line and replaced it with nothing pre-wire.
- On chain, `wire` checks slot 7 for non-zero and distinct only (E14).

**Sequence.**
1. After stage A, edit `docs/portal9/deploy/portal9-predicted-addresses.json` (not in `AUDITED_PATHS`) so that
   `.line.VestingVault` names any contract with code, e.g. an `ArgusV6VestingVault(attacker)`.
2. Run `tools/portal9-broadcast stage-b`. Every check passes.
3. `Portal.wire` binds slot 7 to it irreversibly, and every dev lock (`devLock → vault.lock`) deposits there.

`CheckPortal9._checkVault` (DEPLOY-16) catches it afterwards, at the first `check` after stage B and before any canary, so
no funds move if the runbook is followed. But the line's one-shot setters are spent, and the line must be redeployed
under new salts.

**Why Low and unproven.** It needs write access to the operator's checkout, and the post-hoc checker catches it before
any launch. I did not run the fork deploy needed to show it end to end.

**Doc claim not borne out.** `docs/portal9/deploy/DEPLOY_RUNBOOK.md:277-279` says "Stage A and stage B each refuse if the
file disagrees with their own prediction (`_requirePredictedMatches`)". Stage B does not re-predict the line.

**Recommendation.**
- Call `require_predictions_current()` in `portal9-broadcast` for `stage-b` and every canary step.
- Before the stage-B broadcast, a plain-build check: the vault's codehash = `ArgusV6VestingVault(safe)`,
  `sweeper() == safe`, and `.line.VestingVault == _lineSpec(c)`.

### R2-T-4 (Low, proven): the official-endpoint allowlist accepts `127.*` DNS names

`rpc.is_loopback` (`rpc.py:49-51`, new in Tooling D1 I9a) is a string-prefix test:

```python
def is_loopback(url):
    h = host_of(url)
    return h == "localhost" or h == "::1" or h.startswith("127.")
```

`endpoint_allowed` admits any loopback (`:54-58`). Output with `ARC_RPC_URL` unset:

```
http://127.evil.example/k allowed= True
https://127.0.0.1.nip.io/ allowed= True
https://evil.example allowed= False
```

- Such a host passes `require_allowed` (verify_batch, every `Rpc(...)`), `preflight.live_problems` and
  `portal9-deploy require_arc_rpc` (and so `portal9-broadcast`).
- The resolved server then supplies every "on-chain" fact: Safe owners and threshold, the creation receipt, the fork
  state. On a broadcast it also receives the signed transactions.
- `preflight.is_local_host` (`:345-362`) already parses the host as an IP address, the round-2 N6 fix for exactly this
  pattern. `rpc.py` re-introduces the prefix match.
- Impact: the operator has to be induced to use such a URL. The allowlist exists to refuse exactly that mistake.

**Recommendation.**
- Use `preflight.is_local_host`'s IP parsing in `rpc.is_loopback`.
- Refuse loopback in every production path.

### R2-T-5 (Low): the keyed RPC URL leaks on a failed forge step

`tools/portal9-deploy:404` appends `--rpc-url <url>` to the forge command, and `:417` prints it on failure:

```python
sys.exit(f"portal9-deploy: `{' '.join(cmd)}` failed (exit {p.returncode})")
```

- Any failing `check`, `bundle --rpc-url` or checker mismatch prints the full `ARC_RPC_URL`, paid key included, to
  stderr. From there it reaches terminals, session logs and CI.
- `:416` also echoes 4,000 characters of forge output, which can repeat the URL.
- Everywhere else the tooling redacts (`redact`, `host_of`).
- Pre-existing (not in this diff), but inside the tooling attack surface.

**Recommendation.** Redact the URL in the message (`pd.redact`), and redact it out of the captured output.

### R2-T-6 (Low, design): DEPLOY-15 is a hash beside the config, and the broadcaster is not audit-bound

- `portal9-broadcast:73-82` and `Portal9DeployBase.sol:378-387` compare `sha256(config)` with
  `portal9-deploy-config.approval.json`. That file sits beside the config, and its `approvedBy` is free, unsigned text.
- `AUDITED_PATHS` (`tools/portal9-deploy:239-241`) covers neither `docs/portal9/deploy/` nor `tools/portal9-broadcast`.
- So an edit to the checkout that changes both files passes every gate. The binding proves "config = approval file", not
  "config = what M approved".

**Recommendation.**
- Add `tools/portal9-broadcast` to `AUDITED_PATHS`.
- Record the approved hash out of band (as the anchor sheet is) or sign it, and have the operator type or paste it at
  broadcast.

### R2-T-7 (Low, design): `verify_batch` proves less than a signer may assume

- `check_batch` (`verify_batch.py:216-234`) refuses only calls to the Safe itself.
- Decoding is against a global selector index, so `transfer` / `approve` of any token to any address passes, and so does
  any `ArgusV6*` selector to any `to`.
- A call's `value` is unconstrained.
- `verify` prints "PASSED" without `--rpc-url` (`:336-340`), so the owners / threshold / nonce check is optional, despite
  runbook §3.1 step 4.
- The hidden `--multisend` (`:355`) overrides the DELEGATECALL target, with no pin to the canonical `0x9641d764…` and no
  code-hash read.
- The anchor flow (DEPLOY-1..4) is correct for what it states: same file, same hash. But a swapped bundle that reaches
  `anchors` gets a valid anchor.

**Recommendation.**
- Refuse any `to` outside the predicted, config and basket set (or regenerate the bundle and compare bytes).
- Refuse a non-zero `value`.
- Make `--rpc-url` mandatory for `verify`.
- Pin `--multisend` to the canonical address.

### R2-T-8 (Low): `_standIns` plus an RPC that says "anvil" skips DEPLOY-15

- `_requireProductionRun` (`Portal9DeployBase.sol:343-351`) lets a `_standIns` config through when `web3_clientVersion`
  starts with `anvil/`. That answer comes from the RPC.
- `_requireApprovedConfig` then returns early for `_standIns` (`:379`).
- So a hand-typed `forge script --broadcast` against a proxy that answers `anvil/…` but relays to Arc broadcasts an
  unapproved config. `_requireArcPins` still forces Arc's addresses and chain 5042.
- `portal9-broadcast:100-101` refuses `_standIns` configs, so only the forbidden hand-typed path is exposed.
  `TOOLING_D1.md`'s "hand-typed runs still refuse an unapproved config" holds except in this case.

**Recommendation.** Require a `_standIns` config to carry a chainId other than 5042, or a loopback marker that forge can
verify, e.g. `block.coinbase` / a known anvil account balance.

### R2-T-9 (Low): eventscan gaps against a lagging endpoint, and the canary schedule

- **Head read once.** The head is read once (`eventscan.py:739-741`), and a 5xx rotates to the next endpoint
  (`scan.py:150-151`). Nothing checks that endpoint's own head against `--to-block`, so an empty answer for blocks past
  a lagging node's head is accepted (`scan.py:184-199`).
- **Truncation.** A capped HTTP-200 list is likewise not detected; only error messages trigger a split (`:142-143`).
- **Mitigation.** The runbook's two-RPC double run mitigates both.
- **Canary `firstUnlock`.** The canary lock comparison checks beneficiary, depositor, interval, count and amount
  (`eventscan.py:694-705`) but not `firstUnlock`, although `canary_dev_lock()` reads `firstUnlockAfter`.
- **Untested fields.** No test changes the depositor, the interval or the opening-buy recipient on its own.

**Recommendation.**
- Check `eth_blockNumber ≥ to_block` on every endpoint before using it.
- Compare `firstUnlock - <launch block timestamp>` with `firstUnlockAfter`.
- Add the single-field tests.

### R2-C-1 (Low, proven): `releaseMany` is all-or-nothing against planted locks

**Description.**
- R-VV-6 says unknown, empty and already-paid ids are skipped. A lock whose token reverts on transfer out is not
  skipped: one such lock reverts the whole batch.
- Anyone can create a lock naming any beneficiary with any token (R-VV-2), and it is listed in `locksOf(beneficiary)`
  forever.
- So a site or keeper "release all" built as `releaseMany(locksOf(b))` can be bricked for that beneficiary by a stranger.
- `release(id)` per id still works. No locked wei is at risk.

**Proof.** Scratch test `test/zz-audit-r2/R2VaultGrief.t.sol` (deleted before commit):

```solidity
contract PoisonToken is MockERC20D {
    address public vault; bool public armed;
    constructor() MockERC20D("Poison", "PSN", 18) {}
    function arm(address v) external { vault = v; armed = true; }
    function _update(address from, address to, uint256 value) internal override {
        if (armed && from == vault) revert("poison");
        super._update(from, to, value);
    }
}
// setUp: vault = new ArgusV6VestingVault(SAFE); VICTIM holds 1e24 TKN; ATTACKER holds 1 PSN; both approve the vault.
function test_R2_plantedLockBricksReleaseManyOverLocksOf() public {
    vm.prank(VICTIM);
    vault.lock(address(token), 1e24, VICTIM, 7 days, 0, 1);
    vm.prank(ATTACKER);
    vault.lock(address(poison), 1, VICTIM, 7 days, 0, 1); // beneficiary = the victim
    poison.arm(address(vault));
    vm.warp(block.timestamp + 7 days);
    (uint256[] memory ids,, uint256 total) = vault.locksOf(VICTIM, 0, 100);
    console2.log("locksOf(victim).total", total);
    vm.expectRevert(bytes("poison"));
    vault.releaseMany(ids);
    uint256 got = vault.release(ids[0]);
    console2.log("release(id 1) alone paid", got);
    assertEq(token.balanceOf(VICTIM), 1e24);
}
```

```
$ forge test --match-path test/zz-audit-r2/R2VaultGrief.t.sol -vv
[PASS] test_R2_plantedLockBricksReleaseManyOverLocksOf() (gas: 373930)
Logs:
  locksOf(victim).total 2
  release(id 1) alone paid 1000000000000000000000000
Suite result: ok. 1 passed; 0 failed; 0 skipped   (max RSS 2.59 GB)
```

**Recommendation.**
- **No redeploy needed.**
  - Document in R-VV-6 that `releaseMany` reverts if any listed lock's token reverts.
  - Have the site and keeper build batches only from locks they recognise (depositor = the Portal from the `Locked`
    event, or the user's own tokens), and fall back to `release(id)`.
- **If a redeploy happens anyway:** a per-id `try this.releaseOne(id)` is possible, but it costs bytes and complexity.
  The DOC fix suffices.

### R2-C-2 (Low, unproven): the I-16 reserve covers single-hop routes only

**Description.**
- `_sharedBondPrice` gives the registry `min(gasleft() − 187,000, 600,000)` (`ArgusV6TaxHook.sol:420-424`).
- The 187,000 reserve is the measured worst tail of a `V4_SWAP` `SWAP_EXACT_IN_SINGLE` through the Universal Router
  (`BondLatchGasSweep._urSwap`), +20%.
- A multi-hop route has a longer tail after the hook returns: v4 `SWAP_EXACT_IN` with a second hop, a UR command after
  `V4_SWAP`, or an aggregator.
- If the registry uses its whole stipend (the worst case I-16 is written for), the swap runs out of gas where the
  same swap with the read skipped would succeed. So I-16 ("no oracle failure … can revert a swap") holds only for
  routes whose tail is ≤ 187,000.
- Eth_estimateGas stays monotone (more gas lets the read finish), so this matters only when the read costs more at
  execution than at estimate.

**Why unproven.** It needs a fork run of a multi-hop route; I did not run one.

**Recommendation.**
- Narrow I-16's wording to single-hop routes, or measure a two-hop route in `BondLatchGasSweep`.
- Tell the site that its multi-hop routes need the 787,000 headroom plus the extra hops.

**Disposition (M, 2026-10-13, option A).** The reserve is 204,000 (`b41aa913`); a two-hop sweep is the regression test
(`test/fullline/fork/BondReadMultiHop.t.sol`, `7aad7604`); I-16 is narrowed to single-hop and two-hop routes, three or more
hops accepted (spec §15). The site's headroom becomes 804,000 (600,000 + 204,000). Fixed-pending-verify.

### R2-C-3 (Low): test-quality gaps on security-relevant vault properties

- `Released.releasedTotal` (`ArgusV6VestingVault.sol:170`) is asserted only by one `expectEmit` on a single full release,
  where `amt == releasedTotal`. A wrong cumulative value would pass every test, and indexers (eventscan, site) read it.
- `ArgusV6VestingVaultInvariant.t.sol` fuzzes V-1…V-4 with two plain `MockERC20D` tokens only. The fee-on-transfer,
  sender-tax and reentrant classes are covered by unit tests, not as invariants.
- No test has the balance below `lockedTotal` for `sweepable`'s zero branch (`:253`).
- `exclusionStatus`'s `w > 1` and reverting-token branches are untested. It is advisory, so Info.
- `test_reentrantToken_lockInsideLockIsRefused` passes the guard check, but the nested call's `msg.sender` is the token,
  so it would also fail on allowance without the guard. The double-credit scenario itself is never shown.

**Recommendation.**
- Assert `releasedTotal` across partial releases.
- Add one adversarial-token handler to the invariant suite.
- Write a reentrancy test where the token re-enters with its own approval, so the guard alone stops a double credit.

### R2-C-4 (Info): locks naming a creator are forgeable; the index is spammable

- Anyone can lock any amount of a launch token for its creator with any schedule.
- `Locked.depositor` is the only field that tells the Portal's dev lock apart, and `depositor` is not stored in `Lock`.
- `locksOf` pagination keeps spam harmless on chain (R-VV-9).
- The site and keeper must key the "dev lock" badge on the launch transaction's `Locked` with depositor = the Portal
  (as the spec says, E13), never on `locksOf(creator)`.

**Recommendation.** No code change; state it in the site / keeper requirements.

### R2-C-5 (Info): `correctDexFactoryKind`'s premise

- `IArgusV6LineControl.sol:69-73` says a factory listed with the wrong kind "makes every `markPool` through it revert …
  so it can never have been used".
- That holds for factories that implement a single lookup shape (`ArgusV6Token.sol:284-293`). A factory that also
  answers another shape's selector, e.g. `getPair` and `getPool`, could have marked pools under the wrong kind.
- The Safe can already add any factory, so this grants no new power.

**Recommendation.** Weaken the NatSpec to "for a factory that implements only its own lookup shape".

### R2-T-10 (Info): tooling notes

- **`safe_creation.py:163`:** a receipt without `transactionHash` compares the tx hash with itself.
- **`safe_creation.py:165`:** a missing `chainId` skips the chain check. Only an RPC that omits fields can exploit either.
- **RPC cache (`rpc.py:74`):** it defaults to a predictable `$TMPDIR` / `/tmp` path, and entries are trusted on read.
  `safe_creation.live_code_hash` reads code through the cache despite "never from the cache"; nulls are cached too.
- **`preflight.live_problems` (`:399-400`):** it calls `client_version` on a `--rpc-url-2` it has just refused, contrary
  to "refused before any request".
- **Staleness:** no tool compares the head block's timestamp with the clock, so a lagging RPC makes an old
  `measuredAtBlock` look fresh.
- **Shared broadcast record:** the rehearsal and production broadcasts both write `broadcast/*/5042/run-latest.json`
  (chain 5042), which `portal_first_block` reads as the default `--from-block`.
- **CREATE2 factory:** `_hasCode(c.create2Deployer)` has no codehash pin. This is harmless by CREATE2 semantics.
- **Stale docs:**
  - `DEPLOY_RUNBOOK.md:19-24,168` still say "J-R2-SC: forge never verifies `safeCreationTx`", but I6 made every
    `_requireReady` verify it.
  - The eventscan README says 33 tests (45 exist), and its topic0 cross-check note predates V5.
- **eventscan exit code:** an RPC answering a null / non-list `result` raises an uncaught `TypeError`, which exits 1
  ("differences") instead of 2 ("bad input / RPC").

---

## RG-1 / RG-2 (the round-2 checklist): still fail closed

**RG-1 `_receiptHead` (`Portal9DeployBase.sol:561-593`).**
- It requires an ABI-tuple answer, skips at most two leading words that look like in-tuple offsets (the EIP-4844 keys),
  and bounds-checks every read.
- Any wrong pick of `bh` / `bn` produces `eth_getLogs(bn, bn)` filtered by `transactionHash`, plus a per-log
  `blockHash == bh` check (`:442`, `:464`). So a mis-decode yields no matching factory log and the gate refuses.
- A receipt for another transaction in the same block yields the right block, and logs are still filtered by the
  configured tx hash.
- `status` is not read, but a reverted creation has no logs.

**RG-2 bounded re-read (`:539-553`).**
- The loop ends on the first receipt or after 5 reads, then `_receiptHead` `require`s a receipt. Exhaustion reverts and
  never passes.
- A JSON-RPC error makes the cheatcode staticcall fail; `_rpcView` turns that into `""`, which is a refusal.

**What the gate cannot do.** An RPC that lies *consistently* (receipt, logs, code hashes, storage) passes it. This is
inherent to a fork-based gate: the Solidity side checks only `block.chainid`, and the official-endpoint allowlist lives in
Python (weakened by R2-T-4).

**Single reads.** The `vm.eth_getLogs` reads are single reads: a 429 reverts loudly and never passes.

## Whole-system properties checked (no finding beyond the above)

- **Funds flow with a dev lock (§5 step 12).**
  - The output comes to the Portal (excluded, reserved).
  - `minTokensOut` and the bond check run on the full output.
  - `devLock` runs by DELEGATECALL, so `msg.sender` at the vault is the Portal. It approves exactly `locked`, the vault
    pulls exactly that (plain ERC-20, measured delta = `locked`), and `out − locked` goes to the recipient. The Portal
    ends with balance 0 and allowance 0 (`test/p1d/ArgusV6Portal.t.sol:1352-1353`).
  - Portal → vault is excluded-to-excluded (no `eligibleSupply` move). Portal → recipient is an inflow (IA-F2), exactly
    as PoolManager → recipient was before.
  - `devLock` is in `p`, so it is signed through `launchDigest`; a relayer cannot change it.
- **LaunchMath under DELEGATECALL.**
  - `checkWiring`, `validatePayout` and `emitLaunched` take only calldata and arguments and touch no storage. The
    reserved check reads back the Portal's own `isReserved` by STATICCALL: a view with no guard, the same state as the
    internal call before.
  - `emitLaunched` logs with the Portal's address.
  - `devLock` and `emitLaunched` are non-view library functions, so solc's call guard refuses a direct CALL.
  - `checkWiring` / `validatePayout` are views and harmless if called directly.
  - Error selectors are identical.
- **The vault.**
  - No admin, proxy or `delegatecall`.
  - The sweeper (immutable Safe) is bounded by `lockedTotal`, re-checked after the transfer.
  - Measured-delta credit; CEI plus `nonReentrant` on all four writers.
  - O(1) vesting with an exact last-tranche remainder; amount ≥ count; `uint128` bound; `checkSchedule` refuses before
    forming `end`.
  - Isolation per token: a lying token can corrupt only its own `lockedTotal`.
  - Negative rebasing, sender-tax and blocklisting tokens are outside the guarantee as documented (DR-C-75).
  - A positive rebase accrues to the sweeper, as documented ("surplus").
- **Vault in the token.**
  - Excluded at step 6, bound as `vault` at step 7, reserved by `isReserved`.
  - The Portal's storage slot 7 = `_w.vestingVault`: `_w` is the first state variable, and ReentrancyGuardTransient uses
    no slot.
- **TakeoverDesk I11.** Only IDENTITY launches can be reassigned (`_identityWrite`), and every reassign / migrate calls
  `cancelAll`. So nothing turns a WALLET / SPLIT launch into IDENTITY after an application, and `approve` needs no
  second check, as claimed.
- **Lane removal.**
  - The executor's BUY group draws only BURN and swaps straight to dEaD.
  - `_addLiquidity` now counts the whole token balance as LIQUIDITY's (per token; no lock share left to protect).
  - The escrow's receipts drop `drawn[LOCK]`.
  - `Lane` index 4 no longer decodes.
  - `_auth` dropping the vault clause leaves the Portal record, hook, escrow and locker checks.
- **LineControl.**
  - It starts paused (I9).
  - `correctDexFactoryKind` is Safe-only and once per factory (R2-C-5 is NatSpec only).
- **QuoteRegistry.** The floor is 150,000 (I5).
- **C9.**
  - The v4 protocol fee is taken inside the pool. On a buy it comes on top of the tax; on a sell it shrinks the tax
    base. It does not break the hook's accounting (the hook books what it takes).
  - Disclosed and monitored (DR-OPS-36).
  - The (ad) history scan found no Portal 8/9 pool in 24,730,314 → 25,673,989.
- **Upgrade / admin surface.** No proxy, initializer or `selfdestruct` anywhere in the diff. The only new privileged
  function is `correctDexFactoryKind` (Safe).
- **Front-running.**
  - Launch addresses are CREATE2 (front-running the deploy yields identical code).
  - A pre-launch `lock` of the predicted token address reverts: no code, so `balanceOf` decoding fails.
  - The dev lock is atomic with the opening buy.
- **Rehearsal reaching production.**
  - `REHEARSAL_RPC` must match `^http://127\.0\.0\.1:[0-9]+/?$` and the node must report `anvil/` and chain 5042;
    signing is `--unlocked`.
  - `portal9-broadcast` refuses `_standIns` configs; preflight refuses them offline; forge requires the anvil client
    (R2-T-8 is the residue).
  - No `REHEARSAL_*` variable is read in Solidity.
  - `CANARY_*` overrides refuse on the production path (DEPLOY-12).

## Accepted, rechecked

One line each. These are not re-raised: I found no new evidence, except where noted. Each register entry was reread
against the code at `59143672`.

- **DR-C-61 (non-payee creator of record):** unchanged; no registry code in the diff.
- **DR-C-63 / I7 (bond-latch lag, no `confirmBond`):** holds. The read needs ≳525k gas (`ArgusV6TaxHook.sol:96,103`).
  R2-C-2 is a separate point, about the tail rather than the latch.
- **DR-C-66 / DR-C-75 (fixed beneficiary; stranded locks):** holds (`ArgusV6VestingVault.sol:103,151-170`).
- **DR-C-78 (anyone may release, at a time the beneficiary did not choose):** holds (`:137,:143`). R2-C-1 adds the
  batch-poisoning angle.
- **DR-C-80 (a malformed schedule reverts the launch late):** holds (`Portal.sol:374-380`, vault `:196-209`). Gas only.
- **DR-C-34 ("nothing runs after the opening swap"):** stale wording. `devLock` now runs after the swap, but only moves
  tokens from the excluded Portal, so the risk is unchanged.
- **DR-C-35 / DR-C-36 (vault bug unfixable; lock leg unaudited):** superseded as noted. The citation
  `LaneExecutor.sol:210` points at removed code.
- **DR-C-38 (a 10% holder stalls a takeover):** holds. Identity launches are now excluded (I11).
- **DR-C-2/3/5/6/7/8/11/12/13/16/20/25/29/33/40/44/51/52:** the risks hold. Several cite moved lines or stale numbers:
  - DR-C-3: LineControl `:15`, `:27`, `:59`; Portal `:270`.
  - DR-C-7: Portal `:358`.
  - DR-C-11: QuoteRegistry `:283`.
  - DR-C-16: `MAX_SNIPE` is at `:87`.
  - DR-C-44: the "margin 1,809" is now 2,766.
  - DR-C-51: `:279`.
  - DR-C-52: not re-measured after V0 / V2's +30,256 gas.
- **DR-D-01 (the tool-first rule is procedural only):** holds. R2-T-6 adds that `tools/portal9-broadcast` itself is
  outside `AUDITED_PATHS`.
- **DR-D-02 (forge never verified `safeCreationTx`):** superseded, correctly; I6 verifies it (`Portal9DeployBase.sol:260`).
  The runbook text is stale (R2-T-10).
- **DR-D-03 (the canary trusts the predicted line):** holds. Its wording ("`_requirePredictedMatches` checks the lock
  vault") is stale, and R2-T-3 is its stage-B / vault-slot extension.
- **DR-D-05 (measured values pinned nowhere):** partly stale. DEPLOY-17 now pins the TWAP minimum and the gas-cap floor
  (`:728-733`, `:780`).
- **DR-D-06 / DR-D-07 / DR-D-08 / DR-D-10 / DR-D-11 / DR-D-20:** hold as recorded (DR-D-06 and DR-D-20 are superseded
  correctly).
- **DR-D-23 (keeper flows not demonstrated):** the risk holds. Its text "uses a mock lock vault" is stale, and the
  rehearsal now runs the keeper's own driver ((ae)).
- **DR-D-31 (the `.anvil` predicted file still names `lockVault`):** stale. That file has 0 `lockVault` keys since
  `91e262cc`.
- **DR-OPS-36 / C9 (v4 protocol fee):** holds. Disclose and monitor; no Portal 8/9 pool was found in the scanned range.

## Regression check

**Result: no regression. 0 broken.** One item is moot (IA3-008: the lock lane's `_lock` was removed in `077f682`;
`test_LaneRemoval_noFunctionRoutesQuoteIntoALock` is present).

Every change-log item marked Fixed or Fixed-pending-verify whose fix lives in a file this diff touches was rechecked at
`59143672`, and is still fixed. The regression test the map names is present for each, except where noted.

**Portal / moved into LaunchMath (still fixed):**
- IA1-003 (`Portal:585`).
- I8a, moved to `LaunchMath:341` (`checkWiring`).
- I8b (`Portal:526`).
- ESCROW-04 (`LM:359`).
- PORTAL-01 (`:500`), PORTAL-03 (`:491`), PORTAL-04 (`LM:307`), PORTAL-06 (moved: `LM:448-453`), PORTAL-08, PORTAL-09,
  PORTAL-10, PORTAL-11.
- GOV-01, GOV-09.
- CREATOR-03 / CREATOR-08 (moved: `LM:281-297`).
- VV-0, VV-2, LR-1.

**Other `src` (still fixed):**
- IA1-001 (`TaxHook:261-266`, `LaneExecutor:344-353`).
- IA3-002, EXEC-01/02/03/05, ESCROW-01.
- IA2-005 (NatSpec), IA2-007 / CREATOR-07, CREATOR-02.
- I5 (`QuoteRegistry:40`), I14 / C10 (`TaxHook:103` = 187,000; 204,000 at `TaxHook:105` since R2-C-2, `b41aa913`).
- I8d, I9, I11, CREATOR-06 / 09.
- VV-1.

**`script/` (still fixed):**
- IA3-005 (15 Safe checks), IA-R3d check 12 / PH-6, V-A-02, IA-F3-Q1, IA3-006, IA2-002 (checker side).
- PH-3, PH-7 / J-R1, J-R1-M1 / M2, J-R2-M, J-R2V-M / I-R2-M1.
- I5 / DEPLOY-17, PRICE-1, I2, I9, I9b, I9c, I6.
- **RG-1, RG-2 (see above).** RG-2 has no named test; its evidence is the record's repeated green runs.
- DEPLOY-5..8 (their add-on check still Open, as recorded), DEPLOY-10/11/12/15, VV-5.

**`tools/` (still fixed):**
- PH-1 / PH-2 / N1 / V-A-07 (the git hardening), PH-4, PH-5, PH-6 / PH-7, PH-L8 / L11 / L13, I-R1-M1 / M2.
- I9a (but see R2-T-4: its loopback test is weaker than preflight's).
- DEPLOY-1..4 (11 tests), DEPLOY-9 (no keyed URL committed or scanned; R2-T-5 is a stderr leak, a different path).
- DEPLOY-10..15 (tool side), B1008-1 / CR / 6 / 10 / 11, VV-5 / LR-1 tooling.

**Pending-verify items with a new caveat from this round:**
- **DEPLOY-16 / VV-5.** Correct as built, but it runs only after `Portal.wire`. Nothing pins slot 7 before the
  irreversible wire (R2-T-3; the base bound it via the config's `lockVault`).
- **The slot-7 layout assumption** (`CheckPortal9.s.sol:161` credits `ToolingD1GateFork`). It is in fact tested by the
  Python `test_I9c_portal_storage_layout` (`tools/deploy-config/test_portal9_deploy.py:142`), which skips when `out/`
  has no build.

**Doc claims not borne out (DOC, no code impact):**
- `V5.md:308` names `test_PH6_buyback_wallet_or_lock_vault_as_the_safe_is_refused` as kept; it is now
  `test_PH6_buyback_wallet_as_the_safe_is_refused` (`test_preflight.py:323`).
- `V5.md:63-64,314-315` and DR-D-31 say the `.anvil` predicted file still names `lockVault`; it has none.
- `DEPLOY_RUNBOOK.md:277-279`: stage B "refuses if the file disagrees with its own prediction" (R2-T-3).
- `TOOLING_D1.md:14`: the I2 checker line is now `:334`.
- Test counts in `TOOLING_D1.md:20,86` and `V5.md:258,266,272`: `test_I6_*` is 4, `ToolingD1GateFork` is 13,
  `test_arc_constants` is 31.
- Change-log VV-4 says `devlock.json` has 17 mutants; the file has 16 (session (ad) ran 16 / 16).
- The change log calls V-A-02 and the nonce check "check 14 / 15"; the code calls them `ok[13]` / `ok[14]`.
- `tools/portal9-rehearsal:8` names `MockVestingVault` as the removed stand-in; the removed one was `MockLockVault`.
- DR-C-18 still says `wire` cross-checks `laneExecutor.lockVault()`.
- Older line anchors (I8a, I8b, I5, I14) have moved, as listed above; each is correct at its own commit.

## What I did not cover, and why

- **Fork and heavy suites.** I ran no fork suite and neither heavy file (`ArgusV6DeployScripts.t.sol`,
  `IA3DeployChecks.t.sol`); no proof needed them. The suites' pass counts are taken from session log (ad)/(af), not
  re-run.
- **R2-C-2 and R2-T-3.** No fork measurement of a multi-hop tail, and no end-to-end stage-B tamper run. Both are reported
  unproven.
- **Mutation.** I did not re-run any mutation list; (af) ran executor and deploygates in full. I read the vault and
  devlock lists for gaps (R2-C-3).
- **Live chain.** No live-chain read: no RPC was used, no anvil was started, and nothing was broadcast. The C9 unscanned
  ranges are as recorded in the spec.
- **Out-of-scope code.** The keeper and site code (other windows), Portal 8 contracts, and `lib/` dependencies (v4-core,
  v4-periphery, OpenZeppelin, permit2) are taken as pinned.
- **Python test suites.** I ran only the eventscan fixtures (my proof) and `tools/deploy-config` (221 tests, OK, run by a
  reader agent). I did not re-run `check-reqs`, replay or the py-mutants.

## Disposition (session (ag), 2026-10-13)

M's triage of this file (2026-10-13, final) was carried out on `portal9/vesting-vault` (session log (ag)), with no
change to `src/` (every `src/` artifact byte-identical to `59143672`'s, (ag)). Per finding: the Disposition column
above; the tests in `AUDIT_TEST_INDEX.md` §19; the change log rows R2-T-1…R2-T-10, R2-C-1…R2-C-5; the register
DR-C-91…DR-C-94 and DR-D-32…DR-D-37.

- **Fixed (13):** R2-T-1…R2-T-9, R2-C-3, and the fixable part of R2-T-10 (the scan's exit code for a non-list answer, and
  every stale statement in "Doc claims not borne out" and R2-T-10's list: V5.md, TOOLING_D1.md, the runbook (J-R2-SC,
  §4's stage-B claim), the change log (VV-4's 16 mutants; "check 14 / 15" = `ok[13]` / `ok[14]`), the register
  (DR-C-18, DR-C-34, DR-C-35's citation, DR-D-03, DR-D-05, DR-D-23, DR-D-31), `tools/portal9-rehearsal`'s header
  (`MockLockVault`), the eventscan README's counts and topic0 note). Line anchors that moved are left as they are (each
  is correct at its own commit, as this file says). Each new guard has a mutant, killed alone (session log (ag) Part 4).
- **Accepted (M, 2026-10-13):** R2-C-1 (decision 3), R2-C-4, R2-C-5, R2-T-6's approval (decision 1, procedural), and
  R2-T-10's other notes (DR-D-37).
- **Stopped (1): R2-C-2.** Measured as asked, like the C10 layout sweep, on the pinned fork: two-hop Universal Router
  routes through the Portal 9 pool and Arc's USDC/EURC v4 pool, both token orderings, gas limits 450k–1.2M. Worst tail
  **169,752** (the Portal 9 pool first: a sell token → EURC → USDC, token = currency1, at 450k; 169,423 as currency0);
  the Portal 9 pool last (a buy USDC → EURC → token): worst 146,644. 187,000 covers 169,752 by 10.2%, below the 20% rule
  (it needs ≥ 203,703, i.e. 204,000 rounded up to 1,000). That is a `src/` change (a redeploy): not built; the
  measurement is kept as `R2-C-2_multihop_tail_measurement.patch` beside this file, for M's decision (DR-C-94).
  **Disposition (M, 2026-10-13, final: option A; session (ah)):** `BOND_READ_RESERVE` 187,000 → **204,000**
  (`b41aa913`). I-16's guarantee covers single-hop and two-hop Universal Router routes through a Portal 9 pool (the pool
  first or last, both token orderings); three or more hops are an accepted limit (spec §15; a three-hop route measured
  223,732, a revert of that swap with no loss of funds). The patch is now the committed `BondReadMultiHop` (`7aad7604`):
  at 204,000 the worst two-hop tail is 169,752, margin 20.17%, the margin read from the contract; mutants BR1 (187,000)
  and BR2 (203,000) are each killed alone. **Fixed-pending-verify.**
- **The rehearsal (session (ag) Part 5)** re-proved the deploy end to end with every changed gate, including this
  file's two attacks (a stranger's 1-wei lock of an unrelated token, a stranger's lock of 1 raw unit of the EURC canary
  token for the Safe) planted after the canary launched: see the session log and runbook §9.

