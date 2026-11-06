# Re-audit of audit round 2's fixes: contracts and deploy tooling (reserve 204,000)

- **Scope:** every changed line of `git diff c8def38f..e8faa2af -- contracts-portal9/src contracts-portal9/script tools`.
  `c8def38f` is the round-2 findings commit. Since then: the round-2 fixes and session (ag), and the bond-read reserve
  187,000 → 204,000 in session (ah). The new and changed tests in `contracts-portal9/test`, `tools/**/test_*.py` and
  `tools/mutate` were checked against what their names and the change log claim.
- **Head:** `e8faa2af` (PR #151, `portal9/vesting-vault`). Line numbers are at `e8faa2af`.
- **Method:**
  - I formed my own view from the code and spec v2.30 (I-16, §15) first. Only then did I read the round-2 file's
    dispositions, the (ag) / (ah) commit records, the register's DR-C-94 and the rehearsal log.
  - Two read-only subagents did parallel reading: one of the tests and mutants, one mapping the hook's swap paths in
    `src/`. I checked everything they reported against the code myself before using it.
  - Every forge command ran in this window, one at a time, by `--match-path`, fork files with `--threads 1`.
  - Proofs were written as uncommitted scratch (`contracts-portal9/test/zz-reaudit/`, the scratchpad) and deleted
    before this commit.
  - Live reads were read-only against Arc's official public endpoints. No anvil was started, and nothing was signed or
    broadcast.

## Summary

| ID | Severity | Title | Location (at e8faa2af) | Fix class | Proven | Disposition (session (ai), 2026-10-13) |
|---|---|---|---|---|---|---|
| RA-C-1 | **Medium** | The line's own Zap `sell` puts the hook's bond read before a tail of 235k–248k gas. With the registry using its whole stipend (I-16's model), a Zap sell reverts at 650k–1M gas, where the same sell with a working registry completes | `src/ArgusV6TaxHook.sol:105` (`BOND_READ_RESERVE`), `:422`; `src/ArgusV6Zap.sol:140-170` | REDEPLOY (or DOC: narrow I-16) | yes | **Accepted (M, 2026-10-13, final: option D; DR-C-95)**: ruling 1 (option A) measured on every first-party path, the computed reserve 1,010,000 > the 350,000 stop, STOPPED (`RA-C-1_first_party_tail_measurement.md`; `8de7c67a`); then option D: 204,000 stays; UR one and two hops guaranteed; three or more hops and every Zap sell accepted limits (spec §15); the site sends every Zap call with ≥ 2,300,000 gas, UR routes ≤ 2 hops. Zap buys (198,995): covered without the 20% margin, a thin-margin case (M, 2026-10-14). No `src/` change |
| RA-T-1 | Low | R2-T-8 is not closed: a loopback proxy that answers `anvil/` and relays to Arc passes `_requireLocalRehearsal`, so a `_standIns` config still skips DEPLOY-15 on Arc. The NatSpec says the block-hash tie stops exactly this | `script/Portal9DeployBase.sol:363-406` (claim at `:369-372`) | SCRIPT | yes | **Accepted** (M ruling 2): the NatSpec, the refusal and the docs now say the tie proves the same chain only (DR-D-38; `618640bb`) |
| RA-T-2 | Low | R2-T-7 binds each call's target and value, not its arguments: a swapped bundle with `USDC.transfer(attacker, 1,000,000 USDC)` from the Safe gets an anchor and `verify` PASSED | `tools/deploy-config/verify_batch.py:232-288`, `:301-330` | TOOLING | yes | **Fixed-pending-verify**: every argument re-derived or inside its allowed set (DR-D-39; `618640bb`) |
| RA-T-3 | Low | R2-T-4's second recommendation ("refuse loopback in every production path") was not done: `verify_batch` and the eventscan still accept `http://127.0.0.1:*` with the production config | `tools/deploy-config/rpc.py:64-68`; `verify_batch.py:303`; `tools/portal9-eventscan/eventscan.py:755` | TOOLING | yes | **Fixed-pending-verify**: loopback only with `_standIns`, in every tool (DR-D-40; `618640bb`) |
| RA-T-4 | Low | The two-hop regression has 248 gas of slack (worst 169,752 vs the 170,000 the 20% rule allows at 204,000), measured at one CREATE2 layout. C10 measured +330 gas from a NatSpec-only layout change | `test/fullline/fork/BondReadMultiHop.t.sol:82` | TEST / DOC | yes (measured) | **Closed (M, 2026-10-14, final; DR-C-95)** by RA-C-1's measurement: the two-hop route needs **160,038** by the direct (completion) method, a 27% margin at 204,000. Was: folded into RA-C-1 (session (ai)); the layout spread of RA-C-1's worst-class Zap sell: layouts 0, 1, 2 identical per ordering, the orderings 3,161 apart |
| RA-T-5 | Low | Several parts of the new guards have no test and no mutant, contrary to "each new guard has a mutant, killed alone": stage B's call site of `_requireVaultBeforeWire`, `_requireLocalRehearsal`'s fetch path, `_devLockOf`'s RPC half, `_otherLocksOf`'s token filter, the escrow equality in `dynamic_target`, the invariant's `frozenRefusals` | see the finding | TEST | yes (by reading; mutants listed) | **Fixed-pending-verify**: a test and a mutant (killed alone) per gap (DR-D-40; `618640bb`) |
| RA-T-6 | Info | `scrub` does not redact a bracketed IPv6 URL (`http://[::1]:8545/KEY`) | `tools/portal9-deploy:363` | TOOLING | yes | **Fixed-pending-verify** (DR-D-40; `618640bb`) |
| RA-T-7 | Info | `_otherLocksOf` walks every lock of the Safe through the fork (one page of 200 per call). Spam costs ~198k gas per lock and makes the status script slower, not refused | `script/CanaryPortal9.s.sol:158-171` | SCRIPT | no | **Accepted** (M ruling 3; DR-D-41) |
| RA-T-8 | Info | The eventscan cross-check: drpc answers a 1,000-block `eth_getLogs` with HTTP 400 (measured today), so every chunk is split for it. An endpoint that gives up on a chunk only drops the cross-check for that chunk, with a log line | `tools/portal9-eventscan/scan.py:246-293` | TOOLING / DOC | yes (measured) | **Accepted** (M ruling 3; DR-D-41; runbook: read `crossChecked` / `chunks`) |
| RA-T-9 | Info | `tools/portal9-eventscan` (the go-live gate's tool) is outside `AUDITED_PATHS` | `tools/portal9-deploy:247-249` | TOOLING | n/a | **Fixed-pending-verify**: in `AUDITED_PATHS` (DR-D-40; `618640bb`) |
| RA-T-10 | Info | `portal9-broadcast stream()` decodes forge's output as text inside the broadcast. A decode error would close the pipe on a running forge broadcast | `tools/portal9-broadcast:177-187` | TOOLING | no | **Fixed-pending-verify**: decoded with replacement (DR-D-40; `618640bb`) |
| RA-T-11 | Info | `CheckPortal9PreWire` pins the Safe's nonce at 0 (`_expectedSafeNonce`), while the runbook allows rejections the Safe executed | `script/CheckPortal9.s.sol:512-514` | SCRIPT / DOC | no | **Fixed-pending-verify**: `prewire --safe-nonce` (default 0); stage B itself still expects 0 (DR-D-40; `618640bb`) |

**Counts:** Critical 0, High 0, Medium 1 (proven), Low 5, Info 6.

The Medium is a liveness issue for one of the line's own contracts against a stated invariant (I-16). No funds are at
risk: the swap reverts, and the user can retry with more gas. It is ranked Medium, not Low as R2-C-2 was, for three
reasons:
- it is proven, not a margin argument;
- the tail **exceeds** the reserve, by 15–21%;
- it is on a first-party contract that I-16's narrowed wording ("Universal Router routes") leaves out without saying so.

M may reasonably rank it Low on R2-C-2's precedent.

**Disposition (session (ai), 2026-10-13, M's rulings of 2026-10-13):** RA-C-1 STOPPED (DR-C-95, OPEN for M); RA-T-1, RA-T-7,
RA-T-8 accepted; RA-T-2, RA-T-3, RA-T-5, RA-T-6, RA-T-9, RA-T-10, RA-T-11 fixed (`618640bb`); RA-T-4 folded into RA-C-1
(open with it).
The RA-C-1 record: `RA-C-1_first_party_tail_measurement.md`.

**Final disposition (session (aj), 2026-10-14, M's rulings of 2026-10-13 / 14, final):** RA-C-1 **accepted**, DR-C-95
option D (ruled 2026-10-13): `BOND_READ_RESERVE` stays 204,000; guaranteed by ≥ 20%: Universal Router routes of one and
two hops through a Portal 9 pool; accepted limits (a revert when the registry uses its whole stipend, never a loss of
funds): routes of three or more hops and every Zap sell; site rule: every Zap call ≥ 2,300,000 gas, UR routes ≤ 2 hops.
Zap buys (198,995) are covered without the 20% margin, a thin-margin case (2026-10-14). RA-T-4 **closed** (2026-10-14):
the two-hop route needs 160,038 by the direct method, 27% margin. Counts: 12 findings; fixed-pending-verify 7, accepted
4 (RA-C-1, RA-T-1, RA-T-7, RA-T-8), closed by measurement 1 (RA-T-4); none open.

---

## Findings

### RA-C-1 (Medium, proven): the Zap's sell tail exceeds the 204,000 reserve

**Description.**
- The hook's bond read runs on public-class swaps only (`ArgusV6TaxHook.sol:356`, `_class` `:569-579`). The lane
  executor, the escrow and the FeeRouter are FULL class, so they never read. So is the Portal's seed buy; its opening buy
  is SURCHARGE-ONLY, which never reads either.
- The **Zap is public class**: `poolManager.swap` is called with sender = the Zap.
- `ArgusV6Zap.sell` puts the launch swap **first** (`:140`). After the hook returns, the transaction still runs:
  - the rest of the PoolManager swap;
  - the seller's `transferFrom` of the launch token into the PoolManager (a token transfer with dividend settlement);
  - `settle` / `take` of the basket;
  - `basket.redeem` (N constituent transfers and a burn);
  - with `outToken != 0`, up to N v3 legs;
  - the payout and N+2 refunds.
- Basket-quoted launches are the Zap's only launches, and their bond read is the costliest kind (`_basketBond` reads
  each constituent).
- `BOND_READ_RESERVE` (`:105`) = 204,000 was measured on Universal Router routes only (`BondLatchGasSweep`,
  `BondReadMultiHop`). The spec's I-16 row narrows the guarantee to those routes, and §15 accepts three or more hops.
  Nothing mentions the Zap.

**Impact.**
- When the registry's read consumes (nearly) its whole stipend, which is the worst case I-16 is written for, a Zap sell
  at a 650k–900k gas limit reverts (up to 1M with a USDC payout). The same sell with a working registry completes at
  the same limit.
- 650k–900k is the range a wallet estimate plus margin produces: the sell uses ~502k–529k gas.
- The site's headroom (estimate + 804,000) avoids it. Any other wallet or integrator does not.
- No funds are lost.

**Proof.**
- Scratch `test/zz-reaudit/ZapSellTail.t.sol` extends the committed `BondTailFixture` (the same `BondReadTailProbe` and
  the same `_patchReserve` method as `BondReadMultiHop`). It ran on the pinned fork (block 23,926,200, `ARC_RPC_URL` =
  the official endpoint).
- The setup is a WALLET launch on the line's real USDC/EURC basket, pumped past the bond level, then 1,300 quiet blocks.
  `Z_SELLER` sells half its tokens through the real `ArgusV6Zap.sell`.
- Two variants:
  - `outToken = 0` (deliver the constituents);
  - `outToken = USDC`, with one leg (EURC → USDC) through a minimal funded v3-shaped test pool. A real v3 pool costs
    more, so this variant **under**-estimates the real tail.

Core of the scratch (helpers as in `BondTailFixture`):

```solidity
function _zapTry(uint256 g) internal returns (bool ok, bool read) {
    vm.prank(Z_SELLER, Z_SELLER);
    (ok,) = zap.call{gas: g}(zapCall);                     // IArgusV6Zap.sell(p)
    (, uint256 at) = hook.bondTickLive();
    read = at == vm.getBlockNumber();                        // a REAL read refreshed the level
}
// tail: the reserve patched to 60,000, bisect the smallest probe `keep` at which the zap completes behind a real read;
// tail = 60,000 + keep (BondTailFixture._tailAt's method)
// direct: the REAL hook (204,000, unpatched): the real registry vs a registry that burns its stipend (probe keep 0)
function _direct(bool toUsdc, string memory label) internal {
    _armBasket(); zapCall = _sellCall(toUsdc);
    address impl = makeAddr("registry code copy"); vm.etch(impl, address(reg).code);
    uint256 snap = vm.snapshotState();
    for (...) { vm.revertToState(snap); (okReal, readReal) = _zapTry(g); (okBurn, readBurn) = _zprobe(snap, impl, 0, g); }
}
```

```
$ forge test --match-path test/zz-reaudit/ZapSellTail.t.sol --threads 1 -vv          (max RSS 2.50 GB)
[PASS] test_reaudit_zapSell_constituents()
  ZAPSELL outToken=0 (constituents) unpatched 3M: ok/read true true
    gas used (approx) 502147
  ZAPSELL outToken=0 limit / tail   700000 234804 | 800000 228701 | 900000 205897 | 1000000 199794
                                    1100000 193690 | 1300000 181484 | 1500000 110585
  ZAPSELL outToken=0 (constituents) worst tail / reserve 234804 204000
[PASS] test_reaudit_zapSell_toUsdc()
  ZAPSELL outToken=USDC (1 leg, funded test pool) unpatched 3M: ok/read true true
    gas used (approx) 529265
  ZAPSELL outToken=USDC limit / tail 700000 247597 | 800000 241493 | 900000 218690 | 1000000 212587
                                     1100000 206484 | 1300000 194277 | 1500000 117567
  ZAPSELL outToken=USDC (1 leg, funded test pool) worst tail / reserve 247597 204000

$ forge test --match-path test/zz-reaudit/ZapSellTail.t.sol --match-test direct --threads 1 -vv
[PASS] test_reaudit_zapSell_direct_constituents()
  DIRECT outToken=0 limit 650000 | 700000 | 750000 | 800000 | 900000:
     real registry ok/read true true          stipend-burning registry ok/read false false
  DIRECT outToken=0 limit 1000000:
     real registry ok/read true true          stipend-burning registry ok/read true false
[PASS] test_reaudit_zapSell_direct_toUsdc()
  DIRECT outToken=USDC limit 650000 | 700000 | 750000 | 800000 | 900000 | 1000000:
     real registry ok/read true true          stipend-burning registry ok/read false false
```

(The log lines are condensed: one row per limit in the original output; the values are verbatim.)

How to read it:
- The committed single-hop method measured 155,214 (re-run today, below), and two-hop 169,752.
- The Zap sell's tail is 234,804 with no leg and at least 247,597 with one cheap leg. That is 15% and 21% above
  204,000.
- At three constituents (`MAX_CONSTITUENTS = 3`) with real v3 legs it is larger still (not measured).

**Recommendation.** One of these, M's decision (DR-C-94 extension):
- **(a) Redeploy:** a reserve that covers the Zap sell, by the 20% rule on a measured worst case. Measure it with
  three constituents and real v3 legs: it is above 247,597 × 1.2 = 297,117. This raises the read's gas floor and the
  site's headroom.
- **(b) Doc / accept:** narrow I-16 explicitly to Universal Router single- and two-hop routes and say "not the Zap".
  Have the site's Zap transactions use the 804,000 headroom (the direct test shows no revert from 1.0M (constituents)
  / 1.1M+ (USDC) at the measured sizes). Add the Zap to §15's accepted list with the measured tail.
- **Either way:** add the Zap sell (and the Zap buy, which was not measured here) to `BondReadMultiHop`'s measured
  routes.

### RA-T-1 (Low, proven): R2-T-8's block-hash tie does not stop a relaying proxy

**Description.**
- `_requireLocalRehearsal` (`Portal9DeployBase.sol:373-389`) accepts when three things hold:
  - `REHEARSAL_RPC` is `http://127.0.0.1:<port>`;
  - that endpoint answers `web3_clientVersion` `anvil/…`;
  - `eth_call` of a `BLOCKHASH(block.number - 1)` probe through it equals the fork's `blockhash(block.number - 1)`.
- A proxy on 127.0.0.1 that fakes `web3_clientVersion` and relays everything else to Arc answers the probe from
  **Arc**, so both hashes are Arc's and equal.
- The tie proves only that both endpoints see the same chain, not that the chain is local. An anvil fork with no local
  blocks shares Arc's hashes as well.
- The NatSpec (`:369-372`) claims the opposite: "a proxy relaying to Arc can [answer `anvil/`], and Arc's block hashes
  are not a local fork's".
- As in round 2, only a hand-typed `forge script` reaches this: `portal9-broadcast` refuses `_standIns` configs, and
  `_requireArcPins` still forces Arc's addresses.

**Proof.**
- `$SCRATCHPAD/relay_proxy.py` listens on 127.0.0.1:8599. It answers `web3_clientVersion` with `anvil/v1.7.1` and
  relays every other request byte for byte to `https://rpc.mainnet.arc.io`.
- Scratch `test/zz-reaudit/RehearsalProxyBypass.t.sol` calls the real `_requireLocalRehearsal()` and
  `_requireApprovedConfig(c)`, with `c.json = {"_standIns":{…}}`, through a harness (`is Portal9DeployBase`).

```solidity
function test_reaudit_proxyRelayingToArcPassesTheGate() public {
    vm.createSelectFork(PROXY);                       // forge's RPC = the proxy
    assertEq(block.chainid, 5042, "the chain is Arc mainnet");
    vm.setEnv("REHEARSAL_RPC", PROXY);
    ProxyHarness h = new ProxyHarness();
    h.requireLocalRehearsal();
    h.requireApprovedConfig(STANDINS);                // DEPLOY-15 skipped for a _standIns config on Arc
}
function test_reaudit_directArcWithProxyAsRehearsalRpcPasses() public {
    vm.createSelectFork("https://rpc.mainnet.arc.io"); // forge's RPC = Arc itself
    vm.setEnv("REHEARSAL_RPC", PROXY);
    ... same calls ...
}
```

```
$ forge test --match-path test/zz-reaudit/RehearsalProxyBypass.t.sol --threads 1 -vv
[PASS] test_reaudit_directArcWithProxyAsRehearsalRpcPasses() (gas: 955240)
  fork = rpc.mainnet.arc.io directly; REHEARSAL_RPC = the proxy
    chainid 5042 block 25825471
    Arc's own web3_clientVersion: arc/v1
    _requireLocalRehearsal and _requireApprovedConfig(_standIns) PASSED on chain 5042
[PASS] test_reaudit_proxyRelayingToArcPassesTheGate() (gas: 955608)
  fork = the relaying proxy; REHEARSAL_RPC = the proxy
    chainid 5042 block 25825472
    Arc's own web3_clientVersion: arc/v1
    _requireLocalRehearsal and _requireApprovedConfig(_standIns) PASSED on chain 5042
Suite result: ok. 2 passed; 0 failed
proxy: relayed 13 faked 4
```

The proxy was stopped afterwards. No anvil was started, and nothing was signed or sent.

**Recommendation.**
- Verify something only a local anvil can produce, through `REHEARSAL_RPC`. For example:
  - an `anvil_*` / `evm_*` method that Arc refuses, e.g. `anvil_nodeInfo`, whose `forkConfig.forkUrl` / block must be
    consistent;
  - or a state change made through `REHEARSAL_RPC` (`anvil_setStorageAt` on a scratch address) that the fork then
    reads.
- Simplest of all: refuse `_standIns` whenever `block.chainid == 5042`, and run the rehearsal under a different chain
  id (`anvil --chain-id`). That needs the rehearsal's chain-5042 assumptions revisited.
- Correct the NatSpec either way.

### RA-T-2 (Low, proven): `verify_batch` does not bind call arguments

**Description.**
- `check_targets` (`:271-288`) binds each call's `to` (static set or on-chain basket / escrow) and `value == 0`.
- `check_batch` only decodes the arguments and prints them.
- So a swapped bundle that calls a known quote token with `transfer(attacker, X)` or `approve(attacker, max)` passes
  `anchors` and `verify`. So does a known registry with attacker-chosen arguments (e.g. `admitQuote(attackerToken, …)`).
  The anchor sheet then carries the attacker's SafeTx hash.
- The round-2 description named exactly this ("`transfer` / `approve` of any token **to any address** passes"). Its
  first recommendation ("refuse any `to` outside …") was done; its alternative ("or regenerate the bundle and compare
  bytes"), which would also bind the arguments, was not.
- The decoded line is printed, so a careful signer can still see it.

**Proof.** `$SCRATCHPAD/ra_verify_batch_args.py` uses the repo's own fixtures (`test_verify_batch.py`: the committed
anvil canary bundle, `StubRpc` for the chain reads):

```python
b = T.load(T.CANARY)
data = vb.selector("transfer(address,uint256)") + vb.word(ATTACKER).hex() + vb.word(10**12).hex()
b["transactions"].append({"to": c["quotes"]["USDC"]["address"], "value": "0", "data": data})
# anchors --bundle b ... --out sheet ; verify --bundle b ... --anchors sheet --rpc-url https://rpc.mainnet.arc.io
```

```
anchors exit 0
verify exit 0
    6. USDC transfer(address,uint256) value=0 {"to": "0xa7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7", "value": 1000000000000}
    chain: owners and threshold (2 of 2) are the config's; nonce() 0 <= 0; every target known and with code, every value 0, the MultiSend canonical (R2-T-7)
    Portal9 verify-batch PASSED. Signers: compare the hardware wallet's SafeTx hash with the out-of-band sheet.
Ran 1 test ... OK
```

**Recommendation.** In `anchors` (M, from the clean clone at `$AUDIT`), regenerate each bundle with the tool
(`portal9-deploy bundle` / the canary bundle script) and require byte equality with the file being anchored. Or, at
minimum, bind ERC-20 `transfer` / `approve` recipients and spenders to the line, the Portal, Permit2 and the
BasketFactory, and print a WARNING line for every argument that is an address outside the known set.

### RA-T-3 (Low, proven): loopback endpoints are still accepted on production paths

**Description.**
- R2-T-4's fix makes `rpc.is_loopback` a strict IP-literal test, which closes the DNS-name bypass.
- The finding's second recommendation, "refuse loopback in every production path", was done only in
  `portal9-deploy require_arc_rpc` (and so in `portal9-broadcast`).
- `rpc.endpoint_allowed` still admits any loopback, and `verify_batch` (`make_rpc` → `require_allowed`) and the
  eventscan (`eventscan.py:755`) use it with the production config.
- So a signer's `verify --rpc-url http://127.0.0.1:8545`, or a go-live scan against a local fork, reads every "on-chain"
  fact from a node the operator or an attacker controls.

**Proof.** With `ARC_RPC_URL` unset:

```
verify_batch require_allowed(loopback): http://127.0.0.1:8545
eventscan's endpoint_allowed(loopback): True
```

**Recommendation.** Accept a loopback endpoint only with a rehearsal (`_standIns`) config, in `verify_batch` and the
eventscan as `require_arc_rpc` does.

### RA-T-4 (Low): the two-hop regression's margin has 248 gas of slack at one layout

- `BondReadMultiHop:82` asserts `reserve * 10 >= worst * 12`. At 204,000 that allows a worst tail of 170,000.
- Re-run today it measures 169,752, so the slack is **248 gas**. The other figures, all reproduced exactly:
  - p9First, token as currency0: 169,423;
  - p9Last: 146,351 / 146,644;
  - three-hop: 223,732, a shortfall of 19,732;
  - single-hop `tailCost`: 155,214.
- The two-hop routes are measured at the default CREATE2 layout only. C10 showed that a NatSpec-only change moves the
  tail by +330 gas through the layout, which is more than 248.
- So the regression test can fail on a future metadata-only change. The "≥ 20% over the worst two-hop tail" claim is
  not established across layouts, as C10 established it for single-hop.

**Proof (measured).**

```
$ forge test --match-path test/fullline/fork/BondReadMultiHop.t.sol --threads 1 -vv
  TWOHOP worst tail 169423 ... margin (bps) 2040   (p9First, currency0)
  TWOHOP worst tail 169752 ... margin (bps) 2017   (p9First, currency1)
  TWOHOP worst tail 146351 ... margin (bps) 3939   (p9Last, currency0)
  TWOHOP worst tail 146644 ... margin (bps) 3911   (p9Last, currency1)
  THREEHOP worst tail 223732 reserve 204000 / THREEHOP shortfall (gas) 19732
  5 passed
$ forge test --match-path test/fullline/fork/BondLatchGasSweep.t.sol --match-test tailCost --threads 1 -vv
  worst tail 155214   (single-hop: 204,000 / 155,214 = +31.43%)
```

The margins 31.4% (single-hop) and 20.17% (two-hop) are as claimed.

**Recommendation.**
- Run the two-hop sell over C10's 24 layouts once.
- Record its spread.
- Either round the reserve with that spread in mind, or have the test assert against the layout-worst value. (This
  folds into RA-C-1 if the reserve is re-decided.)

### RA-T-5 (Low): guard parts with no test and no mutant

The change log says "each new guard has a mutant, killed alone" ((ag) Part 4). All 54 mutant `find` strings match their
files exactly once (checked). But these parts of the new guards have no test that fails without them, and no mutant:

- **`DeployPortal9Portal.s.sol:72`**, the call `_requireVaultBeforeWire(c, l);`.
  - The fork test calls the internal function directly (`ArgusV6DeployScripts.t.sol:244`), and no mutant list names
    this line.
  - Deleting the call leaves stage B's own vault check (the hand-typed path's only one) silently gone.
  - The rehearsal exercises it only on the happy path.
- **`CheckPortal9PreWire.run()`** (`CheckPortal9.s.sol:502-527`): `_requireReady`, `_requirePredictedMatches` and the
  nonce-0 override. The Python tests fake `pd.run`; only the rehearsal runs it.
- **`_requireLocalRehearsal`'s fetch path** (`Portal9DeployBase.sol:377-386`): the version decode, the `eth_call`
  params, `if (h.length == 32) nodeHash = bytes32(h)`.
  - Every test either passes synthetic hashes to `_rehearsalNodeProblem`, or stops at "not anvil" (closed port) or
    "not loopback".
  - A mutant `nodeHash = forkHash` survives every suite. RA-T-1 shows the path is also weaker than claimed.
- **`_devLockOf`'s RPC half** (`CanaryPortal9.s.sol:110-117`): `checkpoint().launchBlock`, `vm.eth_getLogs`,
  `launchedAt()`. Tests feed recorded logs to `_devLockIn`; only the rehearsal runs `_devLockOf`.
- **`_otherLocksOf`'s token filter** (`:168`). Every lock in `CanaryDevLock.t.sol` is a canary-token lock, so
  `r[i].token == token` can be removed and the counts 1, 2, 205 still pass.
  - Pagination past 200 is genuinely tested: 206 locks → 205, while a single page would give 199.
- **`dynamic_target`'s escrow equality** (`verify_batch.py:266`). No test has `launches(token).escrow` naming a
  *different* non-zero escrow (the attack shape). Only an all-zero record kills R2D18. The dirty-upper-bits checks
  (`r[:12]`, `rec[32:44]`) are untested.
- **`ArgusV6VestingVaultInvariant.t.sol`**:
  - `frozenRefusals` (`:235`) is never asserted, and there is no `afterInvariant`, so nothing proves the freezable /
    fee-token paths ran.
  - In `releaseMany`, `paid[id] += wants[i]` takes `vault.releasable`, not measured deltas, so V-4 is circular for
    batches.
- **Small:**
  - `scan.py block_timestamp`'s `number != number` check;
  - `portal9-broadcast`'s `pd.guarded(main)` and scrubbed echo;
  - `_withoutMetadata`'s malformed-tail `require`.

None of these is wrong code. Each is a guard that could be removed without a test noticing.

**Recommendation.**
- Add a mutant for each item, and a test that kills it.
- Two items need dedicated tests:
  - for the fetch path, a relaying-proxy test (RA-T-1's shape);
  - for the stage-B call site, a fork test that runs `DeployPortal9Portal.run()` with a twin vault in the predicted file
    and expects the R2-T-3 refusal.

### RA-T-6 (Info, proven): `scrub` misses bracketed IPv6 URLs

`URL_RE` excludes `[`, so `http://[::1]:8545/KEY` is not matched at all:

```
'error sending request for url (https://arc.example.com/…)'
'rpc http://[::1]:8545/SECRETKEY123 failed'          <- unredacted
'url=https://arc.example.com/…'
```

Practically harmless, since no keyed endpoint is an IPv6 literal. Allow `[`…`]` directly after `://`.

### RA-T-7 (Info, unproven): `_otherLocksOf` walks every lock of the Safe

- The status line counts third-party locks by paging `locksOf(Safe, off, 200)` over all of them.
- Each lock costs the fork several `eth_getStorageAt` reads.
- A stranger's lock costs ~198k gas (the rehearsal's planted lock: 198,202).
- Thousands of spam locks therefore make `CanaryPortal9Status` slower and heavier on the RPC. I did not show a refusal.
  Forge scripts have a very large default gas limit, and that was not measured.
- Purely informational output. Consider capping the walk, or counting from the `Locked` logs.

### RA-T-8 (Info, measured): the cross-check with drpc

Measured today, read-only, `eth_getLogs` of EURC at the head:

| Range | `rpc.mainnet.arc.io` | drpc |
|---|---|---|
| 1, 10 and 100 blocks | answered | answered |
| 1,000 blocks | (a 429 after my burst) | HTTP 400 |

- So with both official endpoints, every 1,000-block chunk is halved for drpc until it is served. That costs about 10×
  the requests on drpc. It still works.
- An endpoint that gives up on a chunk (`gave up after N attempts`) is logged ("not cross-checked by it"), and the chunk
  stands on one answer. Only an empty single answer is re-read.
- No correct scan is refused (the regression asked about). The cross-check's coverage can quietly shrink under rate
  limits.
- Recommendation: report `crossChecked` / total chunks on the CLEAN line, and have the runbook require a stated minimum.

### RA-T-9 (Info): the eventscan is not audit-bound

`AUDITED_PATHS` now includes `tools/portal9-broadcast` (R2-T-6). `tools/portal9-eventscan`, whose CLEAN gates the
unpause, is still outside it. Add it, or record that the scan is run from the clean clone at `$AUDIT`.

### RA-T-10 (Info, unproven): `stream()` decoding

- `stream()` reads forge's merged stdout/stderr with `text=True`. A `UnicodeDecodeError` (non-UTF-8 output) would raise
  inside the `with Popen` block.
- `guarded` turns it into an exit, and the pipe closes under a forge broadcast that is still running. That forge could
  then die on EPIPE mid-stage.
- Use `errors="replace"`.

### RA-T-11 (Info): the pre-wire check pins Safe nonce 0

- `CheckPortal9PreWire._expectedSafeNonce()` returns 0.
- Runbook §5.3 counts rejections the Safe executed. Any Safe transaction before stage B (e.g. a rejection) would make
  the pre-wire check refuse a correct stage B.
- That is fail-closed and unlikely. Either take `--safe-nonce` as `check` does, or state in the runbook that the Safe
  executes nothing before stage B.

---

## Round-2 fixes verified

- **R2-T-1, closed.**
  - The eventscan compares only Portal-deposited locks; others are listed as third-party activity
    (`eventscan.py:683-725`).
  - A third party cannot make a lock with depositor = the Portal: the Portal locks only inside `launch`, which is
    paused but for the Safe's canaries.
  - The rehearsal's final scan was CLEAN with both planted locks.
- **R2-T-2, closed.**
  - `_devLockIn` selects the Portal-deposited `Locked` in the hook's `launchBlock` (set once in `beforeInitialize`,
    `TaxHook:200`, carried unchanged at `:494`) and checks emitter, `removed`, topics, depositor (the first data word,
    matching the event layout) and the schedule.
  - A same-block forgery by a third party is ignored (tested). Trust in the RPC is the same as for every fork read.
  - The informational `_otherLocksOf` cannot revert on spam, only slow down (RA-T-7).
- **R2-T-3, closed for the tooled path.**
  - `prewire` re-predicts all 17 addresses and pins the vault's exact code hash and sweeper. Stage B checks the vault
    without its CBOR tail.
  - The tail comparison cannot be bypassed: an attacker's code must equal the vault's executable prefix byte for byte,
    and the vault's runtime has no CODESIZE/CODECOPY dependence.
  - Both ran on the real linked build in the rehearsal (log `:4088-4089`: "checks: 36 mismatches: 0", "pre-wire check
    passed", then stage B).
  - A hand-typed stage B still trusts the file for slots other than 7, as the NatSpec says. RA-T-5 covers the
    untested call site.
- **R2-T-4, closed for DNS names** (strict `ipaddress` literal). The second half was not done: RA-T-3.
- **R2-T-5, closed.**
  - `run()`, `guarded()` (uncaught errors and `SystemExit` strings) and `stream()` (line by line) all scrub.
  - Residue: the IPv6 form (RA-T-6) and the decode edge (RA-T-10).
- **R2-T-6, closed as decided:** `tools/portal9-broadcast` is in `AUDITED_PATHS`. The approval stays procedural
  (accepted). See also RA-T-9.
- **R2-T-7, partly closed.**
  - Target, value, MultiSend address and code hash, and the mandatory `--rpc-url` for `verify` are all in place.
  - The basket and escrow identification is sound given an honest official endpoint, and a lying endpoint is outside
    the model (R2-T-4).
  - Arguments are not bound: RA-T-2.
- **R2-T-8, not closed:** RA-T-1, proven.
- **R2-T-9, closed.**
  - Each endpoint's head ≥ `--to-block`, cross-check by subset, empty-chunk re-read, block hash on the timestamp read,
    and the `firstUnlock` check against the lock block's timestamp.
  - Coverage under rate limits: RA-T-8.
- **R2-T-10 (fixed part), closed.** A non-list answer raises `RpcError` (exit 2).
- **R2-C-2, fixed for what it states.**
  - The `src/` diff is the constant and its NatSpec only (`ArgusV6TaxHook.sol:98-105`).
  - 31.4% single-hop, 20.17% two-hop and 223,732 three-hop were each reproduced today.
  - Residue: the Zap path (RA-C-1, Medium) and the 248-gas slack (RA-T-4).
- **R2-C-3, closed with gaps.** `releasedTotal` across partial releases is genuinely tested (the second release fails
  if the per-release amount is emitted). The adversarial-token invariant is weak in places (RA-T-5).

## Accepted, rechecked

- R2-C-1 (`releaseMany` all-or-nothing): accepted, rechecked.
- R2-C-4 (forgeable creator locks; spammable index): accepted, rechecked.
- R2-C-5 (`correctDexFactoryKind` premise): accepted, rechecked.
- R2-T-6's procedural approval: accepted, rechecked.
- R2-T-10's other notes: accepted, rechecked.
- Three or more hops not covered by I-16: accepted, rechecked (223,732 reproduced). The Zap is a separate, new point
  (RA-C-1).

## Regressions (can a new check refuse a correct production deploy?)

- **Pre-wire on the real linked build:** no regression. The rehearsal ran `prewire` and stage B's
  `_requireVaultBeforeWire` on the linked build, and both passed.
- **`verify` without `--rpc-url`:**
  - It refuses by design. The signers need an official endpoint; the public `rpc.mainnet.arc.io` serves `eth_call`
    and `eth_getCode`.
  - No canary or claims batch targets a contract an earlier batch of the same anchor set creates (bundle 2 calls the
    constituents and the BasketFactory; basket and escrow targets come after bundle 2 and the canaries).
- **The cross-check with one endpoint unable to serve `eth_getLogs`:** no refusal; slower (RA-T-8).
- **The planted-lock step and `REHEARSAL_*`:**
  - `step_plant` is rehearsal-only (`guard`: a loopback anvil).
  - `REHEARSAL_RPC` is exported only inside `tools/portal9-rehearsal`.
  - A production config never reaches `_requireLocalRehearsal`.
  - The pre-wire nonce-0 pin could refuse in an unusual case (RA-T-11, Info).

## What I did not cover and why

- **The Zap buy path's tail.** Not measured. Its launch swap is last, so the tail is shorter than the sell's: settle,
  take, N+2 refunds.
- **Zap sells with three constituents and real v3 legs.** Not measured; they are expected to be larger than RA-C-1's
  figures.
- **The C10 24-layout sweep.** Not re-run (`_tailLayouts`). I re-ran only `tailCost` and the whole `BondReadMultiHop`.
- **Heavy files and other fork suites.** I did not run `ArgusV6DeployScripts.t.sol`, `IA3DeployChecks.t.sol`,
  `ToolingD1GateFork.t.sol` or `CanaryDevLock.t.sol`. No proof needed them, and their pass counts are taken from
  (ag) / (ah).
- **Mutation lists and Python suites.** Not re-run. The 54 `find` strings were checked to match.
- **The rehearsal.** Not re-run; its committed log was read.
- **Out of scope:** the keeper and site code (other windows), Portal 8, and `lib/`.
- **Coverage of the round-2 Mediums:** complete (R2-T-1, R2-T-2). The R2-T-3 end-to-end tamper of a real stage B was
  not run; the guard was read and the existing fork test's cases were checked.
