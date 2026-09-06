# Independent adversarial audit of the v4 deployment path

**Subject:** `feat/v4-deploy-script` @ `5700a27` — `script/DeployArgusV4.s.sol`,
`test/fork/DeployArgusV4Script.t.sol`, `tools/deploy-v4/prove-deploy-assertions.mjs`,
`DEPLOY_V4.md`, `ARGUS_V4_DEPLOY_SCRIPT_REPORT.md`, against the spec they claim to
implement, `ARGUS_V4_LAUNCH_TOKEN_DEPLOY_GAP.md` §4.

**Method.** Audited in a separate clone (`argus-token`) on `audit/v4-deploy-script`.
The subject was unpushed, so its objects were fetched from the other clone into this
one; nothing was checked out there and that tree was not modified. Every number below
was produced by this run. **Nothing was broadcast, on any network.** The only
`forge script` invocations were simulations without `--broadcast`; they wrote
`broadcast/<script>/5042/dry-run/` records containing no transaction hashes, and that
directory was deleted.

---

## 🔴 THE VERDICT

> **SHIP THE DEPLOY, FIX THE GUIDE FIRST.** No defect in the script, the contracts or the
> address resolution blocks 8 September; one broken command in `DEPLOY_V4.md` §7b blocks
> the mandatory rehearsal step and must be fixed before the deploy, along with four other
> documentation errors — all edits to one markdown file, none to any `.sol`.

**The contracts and the deploy script are sound. I found no defect that would produce a
wrong wiring, and the PoolManager decision — the highest-stakes claim in the run — is
correct, reproducible from chain state alone, and does not depend on the external web
document. The 8 September deploy is not blocked by the code.**

**One finding blocks the runbook as written: the mandatory §7 rehearsal launch command
in `DEPLOY_V4.md` does not parse.** That step is the only one that can catch all three
silent failures on the deployed set, and the operator cannot execute it as printed. It
is a one-line fix (F-1). Four further client-facing errors in the guide (F-2…F-5) should
be corrected in the same pass; none of them touches a contract.

**Separately, the report's headline claim that _every_ assertion has been shown to fire
is not true as written** (F-6). Measured: the script contains **31** `require`
statements; **18** are covered by a mutant; the remaining **13** were deleted one at a
time by this audit and **none of them turns anything red**. The report names one
zero-firing assertion; the true count is **14**. This does not change the deploy
decision — the assertions that carry the four permanent immutables are all proven to
fire — but the claim is broader than its evidence.

**Baseline reproduced exactly:** unit **548 passed / 0 failed** (37 suites), fork
**411 passed / 0 failed** (82 suites).

---

## Findings, ranked

| # | finding | blocks 8 Sept? |
|---|---|---|
| **F-1** | `DEPLOY_V4.md` §7b's launch command does not parse. The mandatory rehearsal cannot be run as printed. | 🔴 **blocks the rehearsal step** |
| **F-2** | `$ARK_DEPLOYER_KEY` is used in §5 and §7 but is never listed among the variables §3 tells you to set, and is commented out in `.env.example`. | ⚠️ fix first — §5 fails at the prompt |
| **F-3** | §5's troubleshooting table misstates what forge prints when `ARGUS_V4_TREASURY` is missing. | ⚠️ fix first |
| **F-4** | `ARGUS_V4_LOCKER_TREASURY_BPS` is permanent, `0` is legal, §3 says "read it back in §6" — and §6's checklist omits it. It is also one of the 13 assertions with no firing mutant. | ⚠️ fix first |
| **F-5** | §8.4 says "three of those four are already stale", then names four. Measured: all four. | ⚠️ fix first |
| **F-12** | A run with `--broadcast` forgotten prints the script's full "infrastructure **deployed**" banner, five addresses and "paste into .env" — the exact block §5 calls "a correct result". | ⚠️ bounded, see below |
| **F-6** | "Every assertion … shown to fire" covers 18 of 31 `require`s. 13 have no firing case; the report names 1. | no |
| **F-7** | The prover's `mustSay` cannot fail independently of `mustFail`. The message-level check the prover's header claims is not implemented — though the property is genuinely enforced elsewhere. | no |
| **F-8** | §1.4's "complete log sweep … returns" enumerates 23 of the 33 logs the sweep actually returns. | no |
| **F-9** | §4.2's "no instrument that watches the callee can see it" is contradicted by the next sentence in the same section. | no |
| **F-10** | §7b identifies the rehearsal token as the global last token rather than the one in your own receipt; `$((N-1))` also breaks once `tokenCount() ≥ 100000`. | no |
| **F-11** | The guide quotes the PoolManager's balance as a static fact without the date the report gives it. | no |

---

## 1. The PoolManager decision — re-derived from scratch

### 1.1 The 20-byte claim: confirmed, and pinned harder than the report pins it

My own `eth_getCode` fetch and byte comparison:

```
len A 24009   len B 24009
keccak A 0xbd3881180b547f5fe817545743cfb4343e96b1bc6640dcd70c106b0066e95626
keccak B 0x6af3562934e317d220786a8c0292cbf23ec5e8064d6e7222805440f7d8176044
differing bytes: 20   runs: 1
  0x3532..0x3545 (20B)  A=8366a39cc670b4001a1121b8f6a443a643e40951   (== A's own address)
                        B=5c72fbe6dbbbc4fd8f98d754db8720feb7a83fa8   (== B's own address)
each address occurs exactly ONCE in its own runtime
DelegateCallNotAllowed() 0x0d89438e present in both; control thisFunctionCannotExist(uint256) absent from both
```

The report *infers* that this immutable is `NoDelegateCall`'s. **I tested it instead** (a transient
fork test, appendix A.1). Calling
`initialize(PoolKey,uint160)` — the one v4 entry point guarded by `noDelegateCall`
with nothing in front of it:

| what was called | result |
|---|---|
| the real A, at A | **ok, 32 bytes returned** (a tick — real execution) |
| A's runtime `vm.etch`ed at a **different** address | **revert `0x0d89438e`**, 4 bytes |
| the same code with **only those 20 bytes** patched to that address | **ok, 32 bytes** — the refusal lifts |
| the real B, at B | **ok, 32 bytes** |

Patching exactly those twenty bytes is what removes the refusal, so they are the operand
of the `NoDelegateCall` check and nothing else. **Confirmed, and by a stronger method
than the report used.**

The same experiment establishes something the report does not say and that sharpens the
stakes: **B is a fully functional PoolManager.** It initialised a pool and returned a
tick. A launch token wired to B is not wired to something broken — it is wired to a
real, working, competing venue. That is why bytecode cannot discriminate, and why the
whole decision has to rest on the live signals.

### 1.2 The initcode and both address derivations: reproduced

```
A: tx input 24258 B = 32-byte salt (all zero) + initcode 24226 B
B: tx input 24226 B (plain CREATE, no salt)
IDENTICAL INITCODE: false — differing bytes 20, runs 1, at 0x5e8e..0x5ea1
  A=9701fb0ade1e269c8f64ec0c7b3cfadb31a13a52  (== tx A's `from`)
  B=697fc17642bd9030eb5ce19636b6d75ecb7720b6  (== tx B's `from`)
that run sits at initcode offset -20 — the tail, where an ABI-encoded ctor arg lives

keccak(initcode A) 0x1debe8d2bf707a0cea57ce3cdf7b399d61515897a5698b37050d2d5df0a95b2c
CREATE2(0x4e59b448…, salt 0, that hash) => 0x8366a39CC670B4001A1121B8F6A443A643e40951  ✅
CREATE(0x697fc176…, nonce 51)           => 0x5C72fBE6DBbbC4fd8f98d754dB8720FeB7A83fA8  ✅
```

Every figure in report §1.2 reproduced, including the keccak. The 20-byte run being at
the initcode's tail is independent corroboration that it is the `initialOwner`
constructor argument.

### 1.3 The six on-chain signals — every one reproduced

I did not take the report's transaction hashes on trust. The RPC serves full archive
state (verified: `eth_getCode` at block 1,000,000 returns `0x` for A, at 1,948,056
returns code), so I **binary-searched each contract's birth block** and read the
creating transaction out of that block myself.

| # | signal | my measurement | agrees with report |
|---|---|---|---|
| 1 | `StateView.poolManager()` | `0x8366a39c…` | ✅ |
| 2 | `PositionManager.poolManager()` | `0x8366a39c…` | ✅ |
| 3 | `UniversalRouter.poolManager()` | `0x8366a39c…` | ✅ |
| 4 | provenance | A born blk **1,948,056** (2026-05-27T00:02:19Z), PositionManager **1,948,068** (00:02:26), StateView **1,948,075** (00:02:29) — 19 blocks, 10 seconds, all from `0x9701fb0a…` through `0x4e59b448…` at nonces 13/16/18. B born blk **12,936,873** (2026-07-30T05:29:10Z), plain `CREATE` from `0x697fc176…` nonce 51. | ✅ exact |
| 5 | inventory | A **22,620,526,085** = **$22,620.53**; B **832** = **$0.000832** | ✅ (A has moved from the report's $22,463.54, as a live venue would; B identical) |
| 6 | owner | A `0x33f26c5d69e2c40956f22c6195b6a499cf4151e8`; B `address(0)` | ✅ |

**Signal 6's activity counts, swept the same way.** I ran the identical full-life,
no-topic-filter sweep over the canonical PoolManager: blocks 1,948,055 → 19,476,994,
**2,338 calls, 0 gaps, 17,530,167 of 17,530,167 blocks covered.**

| | A (canonical) | B (the second) |
|---|---|---|
| v4 `Initialize` | **282** | 1 |
| `Swap` | **4,678** | 8 |
| **`ModifyLiquidity`** | **440** | **0** |
| ERC-6909 `Transfer` | 579 | 22 |
| `Donate` | 1 | 0 |
| total logs, all topics | **5,982** | 33 |
| distinct txs | **4,969** | 13 |
| activity | continuous across 17.5M blocks | one 2-hour window, then silence for 6.5M blocks |

The report gives 280 and 575 where I get 282 and 579; its sweep ended at head ≈19,470,684
and mine at 19,476,994, so a live venue gaining two pools and four transfers across ~6,300
blocks is the expected direction and magnitude. **And the cleanest structural
discriminator is one neither document names: A has 440 `ModifyLiquidity` events and B has
zero.** Real liquidity has been provided on A thousands of times and never once on B.

Signal 3 is worth more than the report claims for it: the UniversalRouter was deployed
**by a different EOA** (`0x96aaf1e8…`, plain CREATE, nonce 0) at block 10,864,607, two
months after the trio. It is a third party's production router independently choosing A.

### 1.4 🔴 Does the decision survive without the external web document? **Yes — and it is not close.**

The brief asks this because a deploy that cannot be justified from chain state alone is
justified by something nobody controls. My answer, stated precisely:

**Signals 1 and 2 are not evidence. They are binding constraints.** `ArgusV4Portal`'s
frozen constructor contains
`if (stateView_.poolManager() != address(poolManager_)) revert InvalidConfig();`
(`ArgusV4Portal.sol:511`), and `STATE_VIEW` is a constant of the deploy script. With
that StateView, **a Portal wired to B cannot be deployed at all** — the constructor
reverts. Signal 2 is the same shape one level out: the PositionManager is the contract
that will custody every launch's LP position, and it answers to A. Choosing B would
require also finding a StateView and a PositionManager that name B; none is in evidence
anywhere on this chain.

**And "is A really Uniswap v4?" is answered behaviourally, not documentarily.** The fork
suite deploys the real Portal against A's real bytecode at a pin and launches a token
through it end to end (`test_D1`), and my own live-head simulation (§5.2 below) ran the
whole script against A at block 19,478,139 with no assertion firing. A functions as this
Portal's v4 venue. Whether Uniswap's repository says so changes nothing about that.

So: **remove signal 7 entirely and the decision is unchanged.** The report frames it
correctly — its §1.3 heading is "The six signals", with the seventh explicitly an
addendum — and its §7.1 item 3 scopes the document to the one narrow sub-claim it is
load-bearing for ("these are genuinely Uniswap's v4-core source"), which is *not*
load-bearing for the deploy. That framing is honest and I am not disturbing it.
**I deliberately did not fetch the document**; see §9.

### 1.5 The negative result: re-swept with my own ranges, 0 uncovered

The RPC caps `eth_getLogs` at 10,000 blocks (measured: 10,000 accepted, 20,000 refused
`-32614`). The report used 654 calls at that cap. **I swept at 7,500 so my chunk seams
fall in different places** — a boundary bug survives a re-run at the same size.

```
B, blocks 12,936,872 .. 19,476,449 (one block BEFORE its birth, to head)
872 calls, span 7500, no address filter beyond the subject, NO topic filter
GAPS 0   overlaps 0   blocks covered 6,539,578 of 6,539,578
```

**0 uncovered, confirmed.** But my no-filter sweep returns **33 logs, not the 23 the
report enumerates**:

| topic0 | count | event |
|---|---|---|
| `0x1b3d7edb…` | 22 | ERC-6909 `Transfer` |
| `0x40e9cecb…` | **8** | **`Swap`** |
| `0x8be0079c…` | **2** | **`OwnershipTransferred`** |
| `0xdd466e67…` | 1 | v4 `Initialize` |
| `0xf208f491…` | **0** | `ModifyLiquidity` |

The report's Initialize=1 and Transfer=22 are exactly right, as is the pool
(`currency0 0x3600…`, `currency1 0x373a3d34…`, **fee 0, spacing 60, hooks
`0xf0420187…`**), the window (12,936,873–12,951,056), and the 2 EOAs. Its "11 distinct
txs" is correct **on its own denominator** — restricted to Initialize+Transfer I also
get 11; over all 33 logs it is 13. That is a narrower aperture, not an error.

**The two omitted events do not weaken the conclusion; one strengthens it.**
`OwnershipTransferred` shows `0x0 → 0x697fc176…` at block 12,936,873 and
`0x697fc176… → 0x0` at block **12,937,536** — renunciation **663 blocks (~11 minutes)
after deployment**, which is positive on-chain evidence for a claim the report inferred
only from `owner() == 0`. And **8 `Swap`s with 0 `ModifyLiquidity`** is a pool that was
traded with no liquidity ever added through the standard path — the signature of a
custom-curve or no-op hook, which is exactly the "somebody's hook experiment" reading the
report gives it. The negative result holds. See **F-8** for the presentation issue.

---

## 2. TEST_D4 — the mechanism is exactly as reported

Verified from scratch (transient fork test, appendix A.2), building the dead clone
directly rather than through a launch, so the mechanism is isolated:

```
dead clone (Clones.clone of a CODELESS target) code length : 45
dead: raw staticcall ok? true   returndata length 0
live: raw staticcall ok? true   returndata length 32        <- control, same run
dead: typed read through an external frame succeeded? false
dead: typed uint8 read succeeded? false                     <- not type-specific: it is the decoder
delegatecall to a codeless address ok? true                 <- the root mechanism
```

And the cheatcode claim, tested as a test **designed to fail**: `vm.expectRevert()` armed
on `IAnswersAddress(dead).payoutAsset()` fails with
**`next call did not revert as expected`** — the exact string the report quotes.

**The runbook instruction that follows is correct.** "Treat an empty answer as a failure,
never as a zero" is the right sentence, and the postflight's returndata-length probe is
the right shape of check. The danger it names is real and I reproduced every step of it.
The only defect here is presentational (**F-9**).

---

## 3. W1 — both directions reproduced

Executed the shipped prover: **19/19 cases behaved as required**, script verified
byte-identical after every case. I then applied W1 by hand and read the raw per-test
results rather than the prover's verdict:

```
W1 applied: extcodehash identity check -> bare length check
[PASS] test_C5_postflightRefusesACodelessTrackerImpl        <- dead tracker STILL caught
[FAIL: next call did not revert as expected]
       test_C6_postflightRefusesATrackerImpostorThatPassesBothWeakerChecks
                                                            <- impostor WALKS THROUGH
Suite result: FAILED. 9 passed; 1 failed.
```

The asymmetry is exactly as claimed, and the failure message confirms the mechanism:
with only a length check `_postflight` did not revert on the impostor at all. **The gap
doc's sentence about item 6 is measured, and the argument for keeping both checks holds.**

---

## 4. The controls and the mutants

### 4.1 What the prover proves — reproduced

All ten postflight negative controls construct a **real** defeat and arm
`vm.expectRevert(bytes("<exact message>"))` — **18 `expectRevert` call sites in the file
and every single one arms an exact message string** (a bare `grep` gives 21; three of
those are comments). Several also assert the defeat took (`assertEq(…, "setup
failed")`) before arming. The wrong venue is the **real** `0x5c72fbe6…`, and `test_A1`
carries a genuine negative control (Ethereum's canonical v4 PoolManager address is empty
on Arc, so "has code" is a measurement rather than a tautology about a chain). This is
well-built.

### 4.2 🔴 F-6 — "every assertion" is 18 of 31

The script contains **31** `require` statements. The prover has 19 cases covering **18
distinct** assertions (W1 re-targets Q5's). **13 are never mutated.** I deleted each of
the 13 in turn and ran the whole new fork file:

```
13 unmutated assertions, deleted one at a time
  DEAD  1  require(POSITION_MANAGER.code.length > 0, …)              NOTHING went red
  DEAD  2  require(QUOTE_ASSET.code.length > 0, …)                   NOTHING went red
  DEAD  3  require(t.poolManager().code.length > 0, …)               NOTHING went red
  DEAD  4  require(t.trackerImpl() == d.trackerImpl, …)              NOTHING went red
  DEAD  5  require(address(t.launchConfig()) == address(d.launchConfig), …)  NOTHING went red
  DEAD  6  require(p.feeLockerImpl() == d.lockerImpl, …)             NOTHING went red
  DEAD  7  require(p.lockerTreasuryBps() == c.lockerTreasuryBps, …)  NOTHING went red
  DEAD  8  require(address(p.stateView()) == STATE_VIEW, …)          NOTHING went red
  DEAD  9  require(address(p.positionManager()) == POSITION_MANAGER, …) NOTHING went red
  DEAD 10-13  the four implementation-collision checks               NOTHING went red

  0 of 13 have at least one firing case; 13 have NONE
```

Adding Q6 — which the report *does* disclose — the true count of assertions with zero
measured firing cases is **14**, not 1. The report's §7.1 item 7 applies the right
standard to one assertion and does not sweep the rest.

**Disposition: does not block.** Every assertion carrying one of the four permanent
immutables is proven to fire, and most of the 13 are defensible belt-and-braces:
several are unreachable behind an earlier check (#3 cannot fire while the identity check
at item 4 precedes it and the Portal constructor forbids a codeless venue), and #10–13
are near-tautological. **But one of the 13 matters** — #7,
`p.lockerTreasuryBps() == c.lockerTreasuryBps`, is the read-back of the only
operator-chosen permanent value with no other check anywhere, and the runbook's eye-check
omits it too (**F-4**). Two instruments miss the same value.

### 4.3 🔴 F-7 — the prover's `mustSay` cannot fail

The prover's header states that each case "asserts that the named tests go RED **and that
at least one of them goes red on the message that names the property** — not on an
unrelated one". The second clause is not implemented:

```js
const red = (t) => new RegExp(`\\[FAIL[^\\]]*\\][^\\n]*${t}`).test(r.out);
const missingSay = c.mustSay.filter((m) => !red(m));
```

`red()` matches a test **name** on a `[FAIL: …]` line and ignores the reason entirely, and
`mustSay` uses the identical predicate as `mustFail`. Measured across the 19 cases:
`mustSay` is textually identical to `mustFail` in **18**, and in the one case where it
differs (Q1) it is a strict **subset**. So `missingSay` is non-empty only when
`missingRed` already is, and the diagnostic `"red, but not on the named test"` is
unreachable.

**The property is nonetheless enforced — by the tests, not the prover.** Every control
arms `vm.expectRevert` with the exact assertion message, so a red on the wrong reason
surfaces as `Error != expected error`. Together with `mustPass` (unrelated tests must
stay green in the same run), the conclusion "19/19 assertions fire on their named
property" stands. What is wrong is the prover's account of itself.

**Correction to my own first reading:** I initially took `expectNoRed` for a dead branch.
It is not — Q6 sets it, and Q6 is honestly recorded as the one case where nothing goes
red. That part of the instrument does what it says.

---

## 5. Fork versus a real broadcast on Arc

### 5.1 The class, enumerated

| risk | handled? |
|---|---|
| **Deployer balance checked against the wrong account** | ✅ **handled — verified, see 5.2.** `msg.sender` follows the signing key. |
| **CREATE addresses depend on the deployer's nonce** | ✅ nothing in the script depends on a computed address; every value is read back off the deployed contract. Fork addresses differ from real ones and the report says so. |
| **Five transactions, not one — a part-broadcast run** | ⚠️ partially. `forge script` gates the *whole* broadcast behind one simulation, which is stronger than a per-tx guard for this purpose, and the script's NatSpec refuses to claim atomicity it does not have. Orphans remain possible on a network drop; the runbook says start again, never `--resume`. **Nothing in the tooling enforces that.** |
| **A reorg mid-sequence** | ❌ **not handled by script or guide.** A reorg after §6's read-back would leave `DEPLOYED.md` recording addresses that no longer exist. The guide never says to wait for finality or to re-read later. Low probability, cheap to add. |
| **Gas / price movement** | ⚠️ `MIN_DEPLOYER_BALANCE = 3e18` is carried over from the v3 set and gas was never measured for v4 — the report states this (§7.1 item 9). It errs toward refusing. |
| **The fork froze state the chain would have moved** | ✅ **structurally handled.** The preflight re-reads the StateView and PositionManager cross-links **live at deploy time**, so a Uniswap redeploy between now and 8 September refuses rather than mis-wires. This is the case §1.5 of the report exists for and it is correctly built. |
| **RPC serving stale/partial state** | ✅ the failure mode is a refusal; the guide says to try an alternate RPC before believing a "no code" result. |

### 5.2 The funding check reads the right account — measured

This is the most plausible "green on a fork, different on a broadcast" defect in the
script, because the fork tests reach `_preflight` through a prank and so cannot observe
it. Four simulations, no `--broadcast`:

| invocation | `msg.sender` | funding check |
|---|---|---|
| `--private-key <poor>` (bal 8.4e14) | the key's address | **refuses** — `deployer underfunded for gas` |
| `--sender <rich>` **+** `--private-key <poor>` | the key's address | **refuses** — the private key wins over `--sender` |
| `--sender <rich>` (bal 2.26e22), no key | `--sender` | passes |
| neither | `0x1804c8AB…` (forge default, bal 0) | refuses |

**With the documented deploy command (`--private-key`), the balance check tests the
account that will actually sign.** No defect.

That third run is worth keeping: **the entire script executed clean against live Arc head
state (block 19,478,139)** — preflight, five deploys, postflight and the full report —
not merely against the pinned fork at 19,370,000. The report's §7.1 item 1 caveat
("a statement about one pinned block") is now one block-height wider than it was.

---

## 6. The guide, read as the client

Read in order, as someone who has read none of the audit documents. I encoded every
contract call the guide names — the 18 `cast` command lines in §6, §7a, §7b and §7c, plus
the three selectors §8 cites (`poolIdFor`, `launchFdv`, `logo`) — **21 encodings, of which
20 are correct and one is not**, and checked every selector against the compiled
`methodIdentifiers` of the contract the guide points it at. All 21 selectors exist on the
right contract, `logo()` = `0xfb7f21eb` included. The §4 rehearsal command was run
verbatim and gives exactly the stated result: **31 tests passed, 0 failed**.

### 🔴 F-1 — the mandatory rehearsal launch command does not parse

`DEPLOY_V4.md` §7b:

```bash
cast send $P "launch((string,string,uint256,uint256),(string,string,string,string),bytes32)" \
  "(REHEARSAL,RHRSL,1000000000000000000000000000,2500000000)" \
  "(,,,)" \
  0x00…00
```

```
$ cast calldata "launch(…)" "(REHEARSAL,…)" "(,,,)" 0x00…00
Error: parser error:
(,,,)
 ^
```

The empty-string tuple `"(,,,)"` is rejected by cast's ABI argument parser, which
`cast send` shares. **This is §7 — the step the guide itself calls "the step that catches
all three silent failures, and it is the only one that can", and marks mandatory.** An
operator following the guide exactly cannot perform it.

**Fix:** quote the empty strings — `'("","","","")'`. Verified: with that argument the
call encodes to `0x38af7507…`, the correct v4 selector.

This is the shape the brief warns about: a guide right about the contracts and wrong
about a command.

### F-2 — the deployer key is never introduced

§3 says to edit `.env` and "set exactly these three": `ARC_RPC_URL`,
`ARGUS_V4_TREASURY`, `ARGUS_V4_LOCKER_TREASURY_BPS`. §5 and §7 then use
`$ARK_DEPLOYER_KEY`, which appears nowhere in §3 and is **commented out** in
`.env.example`. An operator who follows §3 exactly reaches §5 with an empty variable.
It also carries the v3 `ARK_` prefix that §3 spends a paragraph explaining v4
deliberately avoids, and `.env.example` recommends a keystore + `--account` that the
guide never mentions.

### F-3 — a troubleshooting row that misdescribes what the operator will see

§5's table: *"`ARGUS_V4_TREASURY is the zero address` | unset or set to `0x0` | … Note
that forge will **also** say this if the variable is missing entirely."*

Measured, by simulation with the variable unset:

```
Error: script failed: vm.envAddress: environment variable "ARGUS_V4_TREASURY" not found
```

Forge does **not** say that. The script's own NatSpec is right where the guide is wrong —
it says bare `vm.envAddress` is used precisely so "a missing variable must revert and
name itself". Same remedy either way, but the table teaches the operator to expect the
wrong string, and this is the table they will read while something is going wrong.

### 🔴 F-4 — the step that can be performed correctly and still leave the deployment wrong

This is the brief's question, and the answer is `ARGUS_V4_LOCKER_TREASURY_BPS`.

- It is **permanent, with no setter**, and **`0` is legal** — the treasury takes nothing
  from LP fees, forever.
- §3 flags exactly this and says *"read it back in §6 rather than assuming."*
- **§6's checklist does not contain it.** §6 prints it in the bash block, then says
  "Check, by eye, all four of these" and lists poolManager, quoteAsset,
  trackerImpl/launchConfig, and treasury. The bps value is printed and never checked.
- It is also **assertion #7 of the 13 with no firing mutant** (§4.2).

So an operator can execute §3, §5 and §6 perfectly, tick all four eye-checks, and ship a
Portal that pays the treasury 0% forever. Nothing in the runbook, the checklist or the
mutation suite would have said otherwise. **Fix: add it as a fifth eye-check in §6.**

### F-5 — a count that contradicts its own list

§8.4: *"🔴 **Three of those four are already stale** … named in `tools/launch.mjs`,
`ark-web/lib/arc.ts`, `tools/LAUNCH.md`, `ARGUS_INTEGRATION.md` and `argus-abi.json` —
and in **none** of `checkup.mjs`, `measure/tokens.mjs`, `measure/creation.mjs` or
`DEPLOYED.md`."*

Four files are named as lacking it. My measurement: the third pad
`0xBed9880A0ba12722ba4b8791c0B6F8c74338246C` is absent from all four (`DEPLOYED.md`
contains 0 occurrences; the three registers each name exactly two pads). **The number is
four, not three.** The section heading ("four files name the pads") also sits over a
seven-row table.

### F-12 — the output a person could mistake for success

This is the brief's other question, and the answer is §5's success block.

A `forge script` run **without `--broadcast`** deploys nothing, yet the script's own
`_report` still prints, verbatim:

```
=== Argus v4: launchpad infrastructure deployed ===
...
-- paste into .env --
ARGUS_V4_PORTAL=0xDCcD9cE1232b893eacdcA9bBF779349EEE798e30
```

Those addresses do not exist on chain. §5's "**What a correct result looks like**" shows
precisely this block and instructs *"Copy that whole block somewhere before you close the
terminal"* — and says nothing about confirming a transaction hash, a block number, or the
absence of a simulation notice.

**Bounded, and I am not ranking it higher than that.** Forge prints
`SIMULATION COMPLETE. To broadcast these transactions, add --broadcast …` — but **68 lines
after** the banner the guide points the operator at, at the very bottom of a long run. And
§6's read-back catches it properly, because `cast call` against a codeless address fails
rather than answering. So the failure is recoverable and probably caught one section later.

**It is still worth one line in the guide**, because the word in the script's own banner is
"deployed" and on that run nothing was: §5 should say to confirm transaction hashes and
that the run did **not** end in `SIMULATION COMPLETE` before copying anything.

### F-10 — the rehearsal reads the wrong token if anyone else launches

§7b finds the token with `allTokens(tokenCount() - 1)` — the **global last** launch, not
the one in your receipt. A third-party launch landing between your `launch()` and your
read makes §7c report on someone else's token, which can produce a **false pass**. At
deploy time the pad is new and unannounced so `N` is 1 and the expected case is correct;
this is low probability, but §7 is the check everything else defers to, and the correct
instrument is the token address in your own transaction receipt.

Separately, `export N=$(cast call … "tokenCount()(uint256)")` then `$((N-1))`: `cast`
annotates uint256 output with scientific notation from **100,000** upward
(measured: `9999` prints bare, `100000` prints `100000 [1e5]`), and `$((N-1))` then
fails with `bad base syntax`. Harmless at the rehearsal, wrong later.

### F-11 — an undated number presented as a fact

§2 states the venue "holds $22,463.54". The **report** dates that measurement
(2026-09-06, head 19,470,684); the **guide** does not. I measured **$22,620.53** on the
same day. An operator checking on 8 September sees a different number in the one section
telling them not to trust addresses from elsewhere.

---

## 7. The front-end section — every claim verified

Re-derived from the compiled artifacts' `methodIdentifiers` and ABI outputs, not from
the sources:

| claim | my measurement |
|---|---|
| v4 `launch` selector `0x38af7507`, v3 `0xa3aeecb3` | ✅ exact, both |
| `launches()` — v3 10 fields, v4 5 | ✅ v4 is exactly `(creator, tickStart, tokenIsToken0, locker, positionId)` |
| `argusFeeBps()` absent on v4 | ✅ present on v3, absent on v4 |
| `allTokens`/`tokenCount` present and equivalent | ✅ |
| `logo()` = `0xfb7f21eb` | ✅ |
| `launchFdv(address)` the only price anchor | ✅ same selector `0xb4fe3f12` on both, v3 returns 2 values, v4 returns 1 |
| **93 ABI functions across five contracts** | ✅ **22 / 20 / 35 / 13 / 3 = 93**, exactly |
| four-name env fallback at `arc.ts:189-193` | ✅ lines 190–193, `||` chain, replaces the list |
| three registers each name two pads; a third v3 pad in none of them nor `DEPLOYED.md` | ✅ |
| "Found: 7. Reported: 7." | ✅ §8.1–§8.7 |

**One thing the report understates.** Its table gives `launches(address)` as "10 fields vs
5 fields" but not that **both carry the identical selector `0x1f2d8550`**. That makes the
mismatch undetectable by selector probing: the call succeeds and the *decode* is what
goes wrong — the same failure shape as the dead tracker in §2, one layer out. Worth
saying in a section written for a front-end engineer.

**An instrument error of my own, reported rather than buried.** My first repo-wide address
sweep used `grep --exclude-dir=lib`, intending Foundry's `lib/`; it also excluded
`ark-web/lib/`, so it did not find the third pad in `arc.ts` and appeared to contradict
the report's citation. **The report was right and my instrument was blind exactly where
the question lived.** Re-run without that exclusion, every citation in §5.2 holds. My
corrected sweep adds one file the report does not list, `tools/measure/aggregate.json`,
which is generated output rather than a source register.

---

## 8. The pattern: headlines that outrun their bodies

Read every client-facing claim in `DEPLOY_V4.md` and every headline claim in the report
against the failure that has bitten this engagement five times. **Sentences checked: the
whole of `DEPLOY_V4.md` §0–§10, the report's §THE ONE LINE, §1, §3, §4, §5, §6 and §7,
and the console text the script itself prints at the client. Instances found: five.**

1. 🔴 **The report's ONE LINE — the worst placement.** *"every assertion in the script has
   been shown to fire by a mutation that deletes or weakens it, 19 cases."* The body (§3.1)
   correctly scopes its table to gap-doc §4 items 1–9. The headline says *every assertion*.
   Measured: 18 of 31, with 13 proven to have no firing case. **(F-6)**
2. **Report §1.4.** *"A complete log sweep over its entire life … returns: v4 Initialize 1,
   ERC-6909 Transfer 22."* "Complete … returns" reads exhaustive; it enumerates 23 of 33.
   **(F-8)**
3. **Report §4.2.** *"No instrument that watches the callee can see it."* The very next
   sentence says the postflight probe checks returndata length — which is an instrument
   watching the callee, and it does see it. The condition the body carries ("watches for a
   *revert*") is dropped in the headline. Left uncorrected, a reader could conclude the
   returndata-length probe is pointless, which is the opposite of the finding. **(F-9)**
4. **`DEPLOY_V4.md` §8.4.** *"Three of those four are already stale"*, immediately followed
   by four. **(F-5)**
5. **The script's own banner**, which is client-facing text like any other:
   *"=== Argus v4: launchpad infrastructure **deployed** ==="*, printed identically on a run
   that broadcast nothing. The condition ("if this run was a broadcast") lives 68 lines
   below, in forge's output rather than the script's. **(F-12)**

**Against that, the two places it would have mattered most are clean.** The report does
*not* claim the preflight gives per-transaction atomicity — it explains at length that
`forge script` gives a simulation gate instead, and the script's NatSpec repeats it. And
the PoolManager section's headline ("six independent live signals agree… A seventh,
external") carries its condition correctly and keeps the external document outside the
count. Those are the two headlines that could have caused real damage, and both hold.

---

## 9. What I did not measure, and why

1. **I did not fetch `Uniswap/UniswapX → playbook/chains/arc.md`.** Deliberate. The brief
   requires the decision to stand on chain state alone, and §1.4 establishes that it does.
   Fetching it could only have corroborated a decision already closed, and I did not want a
   verified quotation to read as part of the load-bearing argument. **Consequence: I have
   not checked that the report quotes it accurately.** That is the one signal in the report's
   seven I have not independently touched, and the decision does not rest on it.
2. **`0x5c72fbe6…`'s source was not read**, and neither was A's. I established behaviourally
   that both execute as v4 PoolManagers (§1.1) and that their initcodes differ only in the
   owner argument, which is stronger than the census's claim and still narrower than "this is
   Uniswap's published v4-core".
3. **`0xd490ddc2…` (17,110 B) and `0x46514314…` (20,629 B) were not characterised.** Out of
   scope for the two-venue question, as in the report.
4. **Nothing was broadcast, so nothing about a real broadcast is measured** — only the
   simulation path (§5.2). The reorg and part-broadcast rows in §5.1 are analysis, not
   measurement.
5. **Gas was not measured** for the v4 set; I did not improve on the report's own admission.
6. **The running front end was never executed.** Like the report, I read both ABIs; I did not
   render a page.
7. **`ArgusV4Portal` and `ArgusV4FeeLocker` were not re-audited.** Frozen, unchanged by this
   commit (verified: `5700a27` touches 7 files, +3,408 lines, 0 deletions, **0 lines under
   `src/`**, and the only file under `test/` is the new one).

---

## 10. What blocks 8 September, restated

**Blocking:** F-1 only, and it is a one-line edit to `DEPLOY_V4.md` §7b —
`"(,,,)"` → `'("","","","")'`. Without it the mandatory rehearsal cannot be run, and the
rehearsal is the only step that sees all three silent failures on the deployed set.

**Fix in the same pass, all documentation:** F-2 (name the deployer key in §3), F-3
(correct the missing-variable row), **F-4 (add `lockerTreasuryBps` to §6's eye-checks)**,
F-5 (three → four), F-12 (tell the operator to confirm the run actually broadcast).

**Not blocking, but the record should be corrected before it is quoted onward:** F-6 and
F-7 — narrow the report's "every assertion" to what was measured, and either implement
the prover's `mustSay` as a message check or delete the field and the sentence describing
it. F-8, F-9, F-10, F-11 as noted.

**Not found:** any defect that would produce a wrong wiring, any wrong address, any
assertion that admits a miswiring it claims to refuse, any control that is green for the
wrong reason, and any divergence between the fork and a real broadcast in the one place
it was most likely (the funding check).

---

## Appendix A — the audit's own instruments

Both were written under `contracts-ark/audit-tmp/`, run against Arc, and **deleted in the
same session**, deliberately: adding test files would move the 548/411 suite counts that
this branch's before/after identity depends on. This follows the precedent
`ARGUS_V4_LAUNCH_TOKEN_DEPLOY_GAP.md` §7 set for its own probes. Enough is recorded here
to rebuild either one.

**A.1 — `NoDelegateCallProbe`.** Fork Arc at head. Take `A.code`. Call
`initialize((address,address,uint24,int24,address),uint160)` — the only v4 entry point
guarded by `noDelegateCall` with no `onlyWhenUnlocked` in front of it — four ways, with a
plain `call` (not `staticcall`: `initialize` is non-`view`, so a staticcall reverts with
empty returndata and the controls lose their meaning). Assert the first four bytes of the
returndata against `DelegateCallNotAllowed()` = `0x0d89438e`:
(i) against the real A — must **not** be that selector; (ii) A's code `vm.etch`ed at a
different address — must **be** it; (iii) the same code with bytes `0x3532..0x3545`
overwritten with that address — must **not** be it; (iv) the real B at B — must **not**
be it. The offset is not a constant to trust: derive it from your own byte diff.

**A.2 — `DeadTrackerMechanism`.** No fork needed. `Clones.clone(address(0xDEAD04))` for
the dead proxy and `Clones.clone(address(new Real()))` for the control, where `Real` has
`payoutAsset() returns (address)`. Assert: the dead clone is 45 bytes; a raw
`staticcall("payoutAsset()")` on it returns `ok == true` with `returndata.length == 0`
while the control returns 32; a **typed** read routed through
`address(this).staticcall(abi.encodeWithSignature("readAddr(address)", dead))` fails while
the control succeeds — the external hop is what puts the ABI decode in a frame a
low-level call can observe; the same holds for a `uint8` return, which is what shows it is
the decoder and not one type; and `address(0xDEAD04).delegatecall(...)` succeeds. Finally,
a test **designed to fail**: `vm.expectRevert(); IAnswersAddress(dead).payoutAsset();`
fails with `next call did not revert as expected`.

**Verification that the tree was restored.** The prover, my 13 extra mutants and the
manual W1 all rewrite `script/DeployArgusV4.s.sol` in place. After every case
`git diff --stat` on that file is empty, and the closing suite run reproduces the
baseline unchanged: **unit 548 / 0, fork 411 / 0.**

**One observation about the fork suite itself, recorded because it is easy to
misread.** A closing run made *while my own 2,338-call log sweep was still hitting the
same RPC* reported **3 failures**; an immediate re-run with the load gone gave
**411 passed, 0 failed**. The fork suite is RPC-sensitive under concurrent load and can
fail transiently for reasons that have nothing to do with the code. `DEPLOY_V4.md` §4
already tells the operator this — "Common cause: `ARC_RPC_URL` unset or rate-limited" —
and that guidance is correct and worth keeping. **A single red fork run is not by itself
evidence of a defect; re-run it clean before believing it.**
