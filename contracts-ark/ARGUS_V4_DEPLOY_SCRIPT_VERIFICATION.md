# Independent verification of the v4 deployment path

**Subject:** `remediate/v4-deploy-script` @ `d3e6a20`, verified from
`verify/v4-deploy-script` cut from it; delivered on `close/v4-deploy-script`.
**Chain:** Arc mainnet, 5042. **Client deploys 8 September. The intended
`ARGUS_V4_LOCKER_TREASURY_BPS` is 1000.**

**Nothing was broadcast to Arc, or to any public network, at any point.** Every
`--broadcast` in this document went to a **local `anvil` process bound to
`127.0.0.1:8545`**, forked from Arc at block 19,370,000, with `--rpc-url` given
explicitly on every command. A second local anvil on `127.0.0.1:8546` at chain id
1 was used once, to make the wrong-chain refusal fire. Both were killed, and
`broadcast/`, `cache/DeployArgusV4.s.sol` and the `.env` this run wrote were
deleted; `git status` is clean but for the one test file this run adds. Every
other measurement is a read-only RPC call, a local encoding, or a fork test.

**No contract was changed, and that is mechanical rather than asserted:** the
`contracts-ark/src` tree object is `8f89d798b59d5640e561edd92240794a854a48b4`
at the branch base `9629386` **and the identical object at `d3e6a20`**. Two
identical tree hashes are a stronger statement than a zero in a diffstat.

---

## THE VERDICT, AFTER THIS RUN

> ## 🟢 SHIP IT. The remediation's verdict stands.
>
> **I could not refute a single one of its load-bearing claims, and I tried to.**
> The runbook executes end to end: I ran every command in it myself, in order,
> against a local fork, and §7c returned `true` / `0x3600…0000` / `6` — the three
> values the guide says a correct deployment answers. F-1's fixed command parses,
> encodes `0x38af7507` against the compiled `methodIdentifiers`, and launched a
> real token through a Portal this script deployed. F-4's fifth eye-check is
> present and reads back `1000`; `test_C15` and `test_C16` both fire. F-12's two
> modes differ at the **first line of the log**, and the corrected checkbox is
> unsatisfiable from a simulation while the one it replaced is not. All eleven
> new firing tests fire under a **second, independently written** deletion sweep.
> The `mustSay` self-test is real: with the pre-F-7 predicate restored it rejects
> **0 of 2** and exits 1, where the shipped predicate rejects 29 of 29.
>
> **And the number the client's decision turns on is now a measurement, not
> arithmetic.** At 1000 bps, on a rehearsal launch with a real swap on the real
> Arc v4 PoolManager, the locker collected 500.000000 USDC of fees and paid the
> treasury **50.000000 — 10.00%** — and the creator 450.000000. Controls in the
> same file: 2500 bps pays 25.00%, 0 bps pays the treasury nothing.
>
> **Seven findings, none of them a blocker, none of them in a contract.** Six are
> documentation counts that drifted or claims whose scope is narrower than their
> wording; one is an instrument (`test_C21`) that is weaker than the claim it
> supports — and the claim itself I confirmed true by a different measurement.
> **Nothing found here would change what gets deployed on the 8th.**
>
> **The one caveat is unchanged and I agree with how it was handled:** nothing
> has executed against Arc mainnet, §5.1's reorg row is analysis, and adding an
> unrehearsed reorg procedure to a runbook three days out would be a worse trade
> than flagging it. §7 of this document enumerates six *other* things a local
> anvil fork cannot tell you, one of which I measured directly.

**Suite, reproduced from a clean tree:** unit **548 / 0** (37 suites), fork
**426 / 0** (82 suites) as delivered; **432 / 0** (83 suites) with the one
verification file this run adds. Baseline matched exactly.

---

## 0. What this run did, and what it therefore establishes

| | done | not done |
|---|---|---|
| the runbook §3→§7 | **executed, in order, verbatim** — 34 of the 35 command lines in the guide | `cast wallet import --interactive` (§3, keystore path) |
| the deploy | **broadcast, for real**, to a local anvil fork of Arc | anything on Arc mainnet |
| the rehearsal launch | **performed** — a token, a v4 pool, a wired tracker | on Arc mainnet |
| the fee split | **realised and measured** on a rehearsal launch | on Arc mainnet |
| the 31 assertions | prover reproduced 30/30; 11 re-proved by a second sweep | the 3 that cannot fire (correctly disclosed) |
| the contracts | untouched — two identical `src` tree hashes | re-auditing them; out of scope |

---

## 1. The runbook, executed end to end

### 1.1 §4 — the fork rehearsal

```
forge test --match-path 'test/fork/DeployArgusV4Script.t.sol' -vv
Ran 5 test suites: 46 tests passed, 0 failed, 0 skipped (46 total tests)

  === REHEARSAL LAUNCH - the three fields of gap doc s4 item 8 ===
  isExcluded(portal.poolManager())    true
  payoutAsset()                       0x3600000000000000000000000000000000000000
  payoutDecimals()                    6
```

The `-vv` printout appears exactly as §4 shows it, `payoutDecimals() 6` included.

### 1.2 §5 — the broadcast, and both modes

Against `anvil --fork-url … --fork-block-number 19370000`, chain id **5042
confirmed before anything was sent**:

```
=== Argus v4: launchpad infrastructure DEPLOYED (broadcast) ===
ArgusV4LaunchConfig   0x5FbDB2315678afecb367f032d93F642f64180aa3
ArgusV4RewardTracker  0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512
ArgusV4LaunchToken    0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0
ArgusV4FeeLocker      0xCf7Ed3AccA5a467e9e704C703E8D87F634fB0Fc9
ArgusV4Portal         0xDc64a140Aa3E981100a9becA4E685f962f0cF6C9
lockerTreasuryBps     1000
ONCHAIN EXECUTION COMPLETE & SUCCESSFUL.
```

### 1.3 §6 — read back off chain

All eleven `cast call`s answered. The codehash `for` loop and `cast block-number`
both run verbatim. The five hashes read back off the deployed contracts are
byte-identical to the five the script printed — which is the point of the step,
since the script could have printed its inputs.

**Eye-check 5 — F-4's addition — is present and it works:**
`portal.lockerTreasuryBps()` answered **`1000`**, the same digits as `.env`.

### 1.4 §7a / §7b / §7c

```
§7a  cast send $C "setConfig((uint8,uint96))" "(1,0)"        status 0x1
     configFor(deployer)  ->  (1, 0)          <- rule 4, read back not assumed
§7b  THE F-1 COMMAND AS FIXED, ON A REAL PORTAL              status 0x1
     receipt extraction via topic[1]:
       token   0xde7bd1068653130684c7c76e8aa8350abd2a48a3
       tracker 0x7B22327B67952cC57cFcC999feF1C3955dE505dC
     cross-check allTokens(0): 0xde7BD1068653130684c7c76E8aa8350abd2A48A3  agree
§7c  true
     0x3600000000000000000000000000000000000000
     6
```

The `TokenCreated` topic the guide hardcodes was **re-derived from the compiled
ABI rather than copied**: `keccak256("TokenCreated(address,address,string,string,bytes32,string,string,string,string)")`
= `0x1d8917231579f8ce39407f0d616f36f357b07329b0ce5164d0754ac15145ce0a`, identical
to `DEPLOY_V4.md:477`, and `token` is the first indexed field, so `topics[1]` is
right.

### 1.5 The §5 troubleshooting table, row by row

Every row I could reach, measured rather than read. All five match the guide:

| condition | what forge actually printed |
|---|---|
| wrong chain (second anvil, chain id 1) | `wrong chain: expected Arc 5042` |
| `ARGUS_V4_TREASURY` missing | `vm.envAddress: environment variable "ARGUS_V4_TREASURY" not found` |
| `ARGUS_V4_TREASURY` = `0x0` | `ARGUS_V4_TREASURY is the zero address` |
| `ARGUS_V4_LOCKER_TREASURY_BPS` missing | `vm.envUint: environment variable "ARGUS_V4_LOCKER_TREASURY_BPS" not found` |
| BPS = 10001 | `ARGUS_V4_LOCKER_TREASURY_BPS is above its maximum of 10000` |
| BPS = 65536 (the truncation case) | `ARGUS_V4_LOCKER_TREASURY_BPS is above its maximum of 10000` |

F-3's fix is correct, including the row the audit did not ask for.

### 1.6 The one command I could not run

`cast wallet import argusV4Deployer --interactive` (§3). It prompts, and running
it would write a keystore. `cast wallet import --help` confirms the subcommand
and argument shape are as the guide writes them. **This is the whole of the gap
behind finding V-2 below.**

---

## 2. F-1 — the blocker

**Reproduced, both directions, with `cast` 1.7.1:**

```
"(,,,)"            -> Error: parser error:  (,,,)  ^
'("","","","")'    -> 0x38af7507...
```

**Encoding checked against the compiled contract, not against the audit:**

```
ArgusV4Portal.methodIdentifiers
  ["launch((string,string,uint256,uint256),(string,string,string,string),bytes32)"]
                       = 38af7507
cast calldata selector = 38af7507      identical
```

**And then it was executed against a real Portal** (§1.4), which is the part a
parse check cannot establish.

### 2.1 The 24 contract calls — re-derived, and the count is a finding

I enumerated the guide's contract calls myself and checked each against the
compiled artifact of the contract the guide points it at.
`tools/verify-v4/` is not where this lives — the enumeration is in this run's
scratch driver, reproduced in full below as a table because the enumeration
*is* the claim.

**Under an exhaustive convention — every `(contract, signature)` pair the guide
names anywhere, §6 through §8.7 — I count 40, not 24. Mismatches: 0.**

| section | contract | calls |
|---|---|---|
| §6 | `ArgusV4LaunchToken` ×4, `ArgusV4Portal` ×7 | 11 |
| §7a / §7b / §7b-DON'T / §7c | config, portal, token, tracker | 8 |
| §8.1 / §8.2 | `configFor`, `rewardTracker`, `rewardMode`, `deposit`, `syncDeposit` | 5 |
| §8.3 | v4 `launches`/`argusFeeBps`/`allTokens`/`tokenCount`/`poolIdFor`, plus three v3 contrast rows | 8 |
| §8.5 | `collect`, `claim` ×2, `distribute`, `withdraw`, `syncDeposit` | 6 |
| §8.6 / §8.7 | `logo`, `launchFdv` | 2 |
| | | **40** |

Every one resolves in the artifact the guide names, every return annotation the
guide prints matches the ABI, and `argusFeeBps()` is **correctly absent** from
`ArgusV4Portal` while present on the v3 `ArgusPortal` at `0x2e8d966f`. The four
selectors the guide prints literally all match: v4 `launch` `0x38af7507`, v3
`launch` `0xa3aeecb3`, `launches(address)` `0x1f2d8550` **on both**, `logo()`
`0xfb7f21eb`. **`launches(address)` returns 10 fields on v3 and 5 on v4 —
`(creator, tickStart, tokenIsToken0, locker, positionId)`, exactly as §8.3
prints — over the identical selector**, which is the dangerous row and the guide
is right about why.

**Where 24 comes from.** It reconstructs exactly as *the **20** `cast call` /
`cast send` invocations in the guide that target a contract function, plus the
**4** rows that print a literal selector* — 11 in §6, one each for `setConfig`,
`launch`, `rewardTracker`, `tokenCount`, `allTokens`, the three §7c reads and
§7c's nested `poolManager`, then v3 `launch` `0xa3aeecb3`, `launches`
`0x1f2d8550`, `argusFeeBps` `0x2e8d966f` and `logo` `0xfb7f21eb`.
(`cast keccak`, `cast code`, `cast block-number` and `cast wallet import` are
`cast` invocations but not contract calls, and are correctly outside it.) That is
a defensible unit, and the remediation's §2.1 body says "checked against the
`methodIdentifiers` and ABI outputs" of that set. **The verdict's wording —
"All 24 contract calls the guide names" — is broader than the population
counted**, because the guide *names* 40 and *invokes* 20. Finding V-3.

**The checker is proven to fire**: a planted typo in one signature and a planted
wrong expected total each produce a non-zero exit and a named MISMATCH line.

---

## 3. F-4, the split, and the second zero-legal value

### 3.1 The two tests fire

`test_C15` (off by **one** basis point, 2750 → 2749) and `test_C16` (a **real
Portal built at 0 bps** against a config asking for 2750, with the setup asserted
before the arm) both go red when the assertion they guard is deleted — measured
twice, by the shipped prover's case **N7** and again by my own sweep, where N7's
deletion turns **both** of them red and nothing else:

```
  OK   N7   red=4  test_C15…, test_C16…, (each printed twice by forge)
          test_C16… -> [FAIL: next call did not revert as expected]
```

### 3.2 The survey — measured, not read

`test_V5` in this run's verification file **constructs each of the eleven at
zero** and reads the outcome:

```
ArgusV4LaunchToken  trackerImpl / poolManager / quoteAsset / launchConfig   4 refused (ZeroAddress)
ArgusV4Portal       poolManager / positionManager / stateView / tokenImpl
                    / feeLockerImpl / treasury                              6 refused (ZeroAddress)
ArgusV4Portal       lockerTreasuryBps = 0                                   ACCEPTED
SURVEY: 10 of 11 permanent values refused at zero; lockerTreasuryBps accepted 0
```

**And the population of eleven is complete.** Of the five deployed contracts only
two declare `immutable` at all — `ArgusV4LaunchToken` (4) and `ArgusV4Portal` (7);
`ArgusV4LaunchConfig`, `ArgusV4RewardTracker` and `ArgusV4FeeLocker` declare
none, which is deliberate and documented in their headers (an immutable lives in
the implementation's runtime, so a clone would read the implementation's value).
The remaining `public constant`s are source-level and are not deploy-time
choices. **The survey has no hole.**

### 3.3 🟢 THE REALISED SPLIT AT 1000 bps — 10.00%, measured

The client's intended value is 1000. Everything in the engagement so far
established that 1000 *arrives*. Nothing measured what it *pays*. This does:

`test_V1` runs the **real deploy script** at 1000 bps, launches a token through
the Portal it built, executes a **real 50,000 USDC swap on the real Arc v4
PoolManager** at the fork pin, and calls `collect()` **from a stranger**:

```
=== REALISED SPLIT, MEASURED ON A REHEARSAL LAUNCH ===
lockerTreasuryBps             1000
quote fees collected (6dp)    500000000      = 500.000000 USDC (1% of a 50,000 swap)
treasury paid       (18dp)     50000000000000000000   = 50.000000 USDC
creator  paid       (18dp)    450000000000000000000   = 450.000000 USDC
realised treasury share x100  1000           = 10.00%
```

The two halves sum to the whole exactly, the locker keeps no residue, and the
cranker earns nothing. **Controls in the same file, so 10.00% is a reading of the
configured value and not something the path would have produced anyway:**
`test_V2` at 2500 bps realises **25.00%**; `test_V3` at 0 bps pays the treasury
**nothing** and the creator the whole — which is F-4's subject, realised.

The clone also inherits it: `locker.treasuryBps()` on the launch's own locker is
`1000`, its `treasury` is the configured treasury and its `creator` is the
launching account. **The guide, the §6 checklist and the assertions all support
setting exactly 1000, and setting it produces a locker that sends 10.00% to the
treasury.**

### 3.4 The second zero-legal value — per-launch, and it does not touch the deploy

`RewardConfig.minimumShareBalance` is written into `configOf[msg.sender]` by the
**creator**, read once at `initialize`, and has no setter — the tracker's only
non-view functions are `claim, claimTo, deposit, distribute, flushBank,
initialize, reclaimStranded, setShare, syncDeposit, withdraw, withdrawFor`.
Zero is legal and means no floor.

**Confirmed per-launch and creator-chosen by measurement,** not by reading:
`test_V6` puts **two creators through one deployed set** and reads two different
permanent floors off the two trackers —

```
A minimumShareBalance 0
B minimumShareBalance 12345
    (same trackerImpl on both tokens: one deployed set)
```

— and the deploy script's entire environment surface is exactly two variables,
`ARGUS_V4_TREASURY` and `ARGUS_V4_LOCKER_TREASURY_BPS`; the strings
`minimumShareBalance`, `RewardConfig` and `setConfig` appear in
`DeployArgusV4.s.sol` **once, inside a console log**. **It cannot be set at
deploy time. The remediation's scope note is right and this is not a deploy-day
finding.**

⚠️ **One accuracy note on how §8.1 states it.** The guide warns that a creator
who "set `1000000000000000000000` meaning '1,000 tokens' and got the units wrong
by `1e18`" gets a permanent answer. True as to permanence — but
`ArgusV4RewardTracker._effectiveMinShare()` **caps the configured value at
`MAX_MINIMUM_SHARE_BPS` = 10 bps (0.1%) of supply**, so an over-large value is
bounded rather than unbounded. The guide **overstates** that direction, which is
the safe way to be wrong; the under-set direction (a creator who meant a floor
and left it at `0`) is exact as written. Finding V-6.

---

## 4. F-12 — the two modes, measured side by side

Both were run. The discriminators, every one of them a `grep` over the two logs:

| property | dry run | broadcast |
|---|---|---|
| **first line of `== Logs ==`** | `=== Argus v4: SIMULATED - NOTHING WAS DEPLOYED ===` | `=== Argus v4: launchpad infrastructure DEPLOYED (broadcast) ===` |
| paste-ready `ARGUS_V4_*=0x…` lines | **0** | **5** |
| `-- NOTHING TO PASTE … --` | 1 | 0 |
| `ONCHAIN EXECUTION COMPLETE & SUCCESSFUL` | **0** | **1** |
| `SIMULATION COMPLETE` | 1 | 0 |
| `Transactions saved to:` | **1** | **1** |
| the path on that line | `…/5042/dry-run/run-latest.json` | `…/5042/run-latest.json` |

**The banner is the first line of the log block in both modes** — not 68 lines
above anything — so the two are distinguishable at the first line a person reads.
Measured on my run, the banner sits 68 lines above forge's own
`SIMULATION COMPLETE`, exactly the figure the remediation records.

**And the remediation's own correction is confirmed, in both directions.** A dry
run **does** print `Transactions saved to:`, so the checkbox it first wrote was
satisfiable from a simulation and its headline saying otherwise was wrong. The
**corrected** checkbox — `ONCHAIN EXECUTION COMPLETE & SUCCESSFUL` — appears
**zero times** in the dry-run log and once in the broadcast log. **It cannot be
satisfied from a simulation.** The guide's explicit warning not to use
`Transactions saved to:` as the test, with the path difference shown, is correct
and load-bearing.

---

## 5. The instrument work

### 5.1 The prover, reproduced

```
node tools/deploy-v4/prove-deploy-assertions.mjs
  30/30 cases behaved as required
  28 DISTINCT assertion messages shown to fire, of 31 require statements
  script/DeployArgusV4.s.sol verified byte-identical after every case
```

**31 `require` statements re-counted independently: 31.** The count is right.

### 5.2 The eleven, re-proved by a second, independently written sweep

I did not take the prover's word for N1–N11. A separate driver deletes the same
eleven assertions one at a time and runs **the whole 46-test fork file** rather
than one `--match-contract`, and its criterion is the **observed** red set
printed in full rather than a pre-declared list:

```
  OK   N1   test_B11…   [FAIL: Error != expected error:
                         PositionManager names a different PoolManager: wrong venue?
                         != no v4 PositionManager at the pinned address]
  OK   N2   test_B12…    OK  N3  test_C11…    OK  N4  test_C12…
  OK   N5   test_C13…    OK  N6  test_C14…    OK  N7  test_C15… + test_C16…
  OK   N8   test_C17…    OK  N9  test_C18…    OK  N10 test_C19…    OK  N11 test_C20…

  tree byte-identical after every case (sha256 625c2f687c7707ff…)
  11/11 deletions turned the named test red
```

**Each deletion turns red exactly the test that names it and nothing else** —
so the eleven assertions are non-overlapping in what they uniquely catch. The one
exception is instructive and is disclosed by the FAIL reason above rather than
hidden: deleting the **PositionManager code check** leaves the *cross-link* check
to catch the same defeat, on a different message. The prover's `mustSay` accepts
that shape and says so.

**The control fires.** The same driver with **no edit applied** produces an empty
red set on all eleven runs — so the reds above are caused by the deletions and
not by anything ambient.

⚠️ **And that control mattered.** Earlier in this run I started a `forge test`
while the prover was mid-case, and got a reproducible-looking
`test_C14 … [FAIL: next call did not revert as expected]`. It was my own error:
the prover had the script mutated and a live `.mutbak` on disk.
`ARGUS_V4_DEPLOY_SCRIPT_REMEDIATION.md` §10's warning — *do not run anything else
against the tree while it runs* — is not boilerplate, and I am recording that I
tripped over it rather than quietly discarding the run.

### 5.3 The three that cannot fire

| assertion | claim | my verdict |
|---|---|---|
| `d.trackerImpl != d.tokenImpl` (`test_C21`) | refused ~100 lines earlier by item 4's read, on an empty revert | **claim TRUE, instrument WEAK.** Finding V-4. |
| `address(d.launchConfig) != d.trackerImpl` (`test_C22`) | item 7's probe refuses first, on a named message | **sound.** It asserts the exact string `token.launchConfig() does not answer configFor(address)`, which a bare `expectRevert` could not have established. |
| §4 item 6's `_answersWith32Bytes` probe (`test_C23`) | unreachable while the identity check stands | **sound.** The identity check admits exactly one runtime, so n=1 *is* the whole population; C23 shows that runtime answers, and shows the converse (an impostor answers and is still refused). W1 measures the case the probe exists for. |

**On `test_C21`.** It arms a **bare `vm.expectRevert()`**, which accepts *any*
revert — including the collision message it says is unreachable. As written it
establishes "something reverts", not "something other than this assertion
reverts". So I measured it directly instead (`test_V4`): a low-level staticcall
into `postflight` with the collision constructed returns **`ok == false` and
returndata of length 0**, and that returndata is not
`Error(string)("tracker and token implementations collide")`. **The remediation's
claim is correct.** The instrument supporting it is one `bytes("")` short of
saying so.

### 5.4 🔴 `mustSay` and `--self-test` — re-derived, and the self-test is real

`--self-test` reproduces: **29 of 29 cases rejected**, exit 0, the thirtieth (Q6)
correctly not counted because it declares no `mustSay`.

**But "it rejects 29 of 29" is not evidence that the self-test can fail.** So I
built the control the brief asks for. I copied the prover, restored the
**pre-F-7 predicate verbatim** — `const saysIt = (t) => red(t)`, a test *name* on
a FAIL line with the reason ignored, which is exactly the implementation the
remediation quotes as broken — and truncated the case list to two so the control
costs two forge runs instead of thirty:

```
CONTROL  (pre-F-7 predicate, 2 cases)   SELF-TEST: 0 of 2 cases were REJECTED   exit 1
POSITIVE (shipped predicate, 2 cases)   SELF-TEST: 2 of 2 cases were REJECTED   exit 0
```

**The predicate is the only variable between those two runs.** The self-test
genuinely discriminates the implemented property from the un-implemented one, so
it is **not** an eighth instance of the "a self-test that cannot fail" defect.
It is the opposite: an instrument that would have caught the very thing F-7
found.

The three FAIL shapes the check accepts were all observed in my own runs, the
third — `call reverted as expected, but without data` — included.

---

## 6. Suite and baseline

| | claimed | measured here |
|---|---|---|
| unit | 548 / 0 | **548 / 0**, 37 suites |
| fork, as delivered | 426 / 0 | **426 / 0**, 82 suites |
| fork, at `feat/v4-deploy-script` | 411 | consistent: 426 − 15 new tests |
| `DeployArgusV4Script.t.sol` | 46 | **46**, 0 failed |
| fork, including this run's verification file | — | **432 / 0**, 83 suites |
| `require` statements in the script | 31 | **31** |
| lines under `src/` changed | 0 | **0** — and the `src` tree hash is identical at base and HEAD |

---

## 7. The one uncloseable caveat, and what else a local fork cannot tell you

### 7.1 The reorg row — I agree with the call

**Adding an unrehearsed reorg procedure to a runbook three days before a
permanent deploy is a worse trade than flagging it**, and the remediation is
right to raise it as a client decision. A procedure nobody has executed is not a
control; it is text that an operator will follow under pressure on the one day it
matters. The honest position — *this is analysis, not measurement, and here is
who has to decide it* — is the correct one.

**What I would put to the client in one line:** decide, before the 8th, how many
blocks constitute "settled" on Arc, and do not run §6 or §7 until the §5 block is
that deep. That is a number the client's own operations know and we do not.

### 7.2 What else differs between a local anvil fork and a real Arc broadcast

Six things, the first measured directly in this run:

1. 🔴 **Arc's native-USDC precompile is not reproduced by either instrument.**
   `0x3600…0000` is an ordinary 1,799-byte contract whose implementation reaches
   a chain-level precompile at `0x1800…0000`, which on both live Arc and anvil is
   the single byte `0xef`. **Measured: an ERC-20 `transfer` of USDC on my anvil
   fork reverts with empty returndata**, while the same call works on Arc.
   Anvil never executes it; the forge fork suite substitutes a shim
   (`ArcPrecompiles.install()`). **This does not touch the runbook** — §5 moves no
   USDC, `launch()` is not payable and mints single-sided token, and §7c only
   reads, which is exactly why the end-to-end run succeeded. **It does bound what
   the run proves:** every fee-collection and reward-funding path in §8.2/§8.5 has
   been exercised against a *model* of that precompile, never the real one. The
   report's §7.1 does not name this and should.
2. **The assertions gate the simulation, not the broadcast.** Forge simulates at
   head *N* and the transactions land in *N+k*. Every preflight read — code
   presence, the two cross-links — is taken at *N*. On anvil that gap is zero. On
   Arc it is real, and the report's §2.1(a) states the mechanism honestly while
   the guide does not say the state could move in between. Negligible in practice
   (Uniswap deployments do not move) but it is the true shape of the guarantee.
3. **Gas price and transaction type.** The guide names no gas flags. Anvil's fork
   priced this run at 60 gwei; Arc's real fee market, and whether it accepts
   EIP-1559 or wants `--legacy`, are untested. A wrong choice fails loudly.
4. **Nonce contention.** Anvil gives a fresh account and mines instantly. On Arc a
   pending transaction from the same deployer collides with forge's nonce.
   Unmentioned; the mitigation is a deployer used for nothing else that day.
5. **RPC drop mid-sequence.** Anvil cannot rate-limit or drop. This is the
   part-broadcast case §7.2 already names; the guide handles the *outcome*
   ("start again"), not the *prevention* (`--slow`, an alternate RPC ready).
6. **The treasury's receivability and Arc's node-level blocklist** are not in
   forked state at all, so no fork can answer them. §3 correctly puts this on the
   operator.

🟢 **And one thing this run closes rather than opens.** Report §7.1 item 9 says
`MIN_DEPLOYER_BALANCE = 3e18` is carried from the v3 set and that v4 gas "is an
inference, not a measurement". **It is now measured:** the five deploys used
**7,580,522 gas** (config 230,544 · tracker 1,979,645 · token 1,225,421 · locker
1,219,420 · portal 2,925,492), against forge's 9,854,677 estimate. That is
**below** the v3 line's 13.4M, so the carried-over floor errs in the safe
direction with room to spare, and the direction item 9 worried about — an
underfunded deploy slipping through — is not present. Gas *used* is deterministic
given the same bytecode and EVM version; gas *price* on the day is not.

---

## 8. Findings

Seven. **None is a blocker, none is in a contract, and none changes what gets
deployed on the 8th.** Six are documentary; one is an instrument.

| # | where | finding | severity |
|---|---|---|---|
| **V-1** | `ARGUS_V4_DEPLOY_SCRIPT_REPORT.md` §4 | the transcript block's per-suite counts are pre-remediation while its total is post | doc |
| **V-2** | `ARGUS_V4_DEPLOY_SCRIPT_REMEDIATION.md` verdict | "Every command in `DEPLOY_V4.md` has now been executed" — 34 of 35 | doc |
| **V-3** | same, verdict | "All 24 contract calls the guide names" — the guide *names* 40 and *invokes* 20 | doc |
| **V-4** | `test_C21` | a bare `vm.expectRevert()` cannot establish the unreachability it is cited for | instrument |
| **V-5** | `ARGUS_V4_DEPLOY_SCRIPT_REPORT.md` §2 | three line counts stale after the remediation | doc |
| **V-6** | `DEPLOY_V4.md` §8.1 | the over-set `minimumShareBalance` risk is bounded at 0.1% of supply; the guide does not say so | doc |
| **V-7** | `DEPLOY_V4.md` §8.4 | "seven files name the pads" over a table naming **eight** files in seven rows | doc |

### V-1 — the §4 transcript does not add up, and it is presented as a run

```
report §4:                              measured, this run:
  Ran 3  … ScriptTest                     3
  Ran 10 … PreflightTest                 12
  Ran 10 … PostflightTest                23
  Ran 4  … RehearsalTest                  4
  Ran 4  … FrontEndContractTest           4
  Ran 5 test suites: 46 tests passed     46
       per-suite sum = 31                46
```

The block reads as a verbatim `forge test` transcript. **Its parts are the
pre-remediation 31 and its total is the post-remediation 46**, so it is a
transcript no run has ever produced. Nothing downstream depends on it — the
headline 46 is correct and I reproduced it — but it is the F-8 class exactly: a
block that reads as a measurement and is a composite. **Fix: paste a real
transcript, or drop the per-suite lines.**

### V-2 — "every command … executed", and one was not

35 executable command lines appear in fenced blocks in `DEPLOY_V4.md`. I ran
**34**. The one I did not is `cast wallet import argusV4Deployer --interactive`
in §3 — it prompts, and it writes a keystore. The remediation's own body scopes
correctly (§2.1 "24 calls against the compiled ABI", §2.2 "§4, §5 and §6", §2.3
"§5 → §7 executed end to end") — **§3's setup commands are outside every one of
those scopes while the verdict says "every command".** This is the pattern's
sixth instance and it is in the verdict paragraph, which is the part that travels.
**Fix: "every command in §4 through §7", which is true and is what was done.**

### V-3 — 24 counts invocations; the sentence says "names"

See §2.1. 40 under an exhaustive convention, 0 mismatches either way. The claim
is *true of what it counted* and the wording is broader than that. **Fix: "all 24
contract calls the guide *invokes*, plus the four selectors it prints."**

### V-4 — `test_C21` is one `bytes("")` short

`vm.expectRevert()` bare accepts the collision message it is cited as ruling out.
The **claim is true** — I measured the refusal's returndata length as 0 — but
C21 does not measure it. **Fix: `vm.expectRevert(bytes(""))`, one word.**
`test_V4` in this run's file does it the other way, by reading the returndata,
and is the evidence either way.

### V-5 — three stale line counts in report §2

| file | report says | actual |
|---|---|---|
| `script/DeployArgusV4.s.sol` | **673** | **742** |
| `test/fork/DeployArgusV4Script.t.sol` | ~1,300 | 1,416 |
| `tools/deploy-v4/prove-deploy-assertions.mjs` | ~470 | 588 |

The 69-line gap on the first is exactly the F-12 work the remediation added to
that file and updated everywhere except this table. The rows in the same table
for `DEPLOYED.md` (+68) and `.env.example` (+35) are **correct** — I checked them
against the diff.

### V-6 — §8.1 overstates one direction

`_effectiveMinShare()` caps the configured floor at 0.1% of supply, so the
"units wrong by `1e18`" case is bounded. Overstating a risk is the safe way to be
wrong; it is listed because it is a condition the body does not carry.

### V-7 — the F-5 fix substituted rows for files

The heading now reads "seven files name the pads" over a table of **seven rows
naming eight file paths** — the last row bundles `ARGUS_INTEGRATION.md` and
`argus-abi.json`. And `🔴 **All four of those are already stale**` sits directly
under that table, where "those" has no antecedent of size four until the *next*
sentence supplies one. **F-5 was a miscount corrected with a different
miscount.** F-5's substance re-measured and reproducing exactly:
`checkup.mjs 0 · measure/tokens.mjs 0 · measure/creation.mjs 0 · DEPLOYED.md 0 ·
launch.mjs 1 · arc.ts 1 · LAUNCH.md 2 · ARGUS_INTEGRATION.md 2 · argus-abi.json 1`.

---

## 9. The pattern sweep — sixth instance and beyond

**Standard: does a headline drop a condition its own body carries?**

**Sentences checked: 759** across the three documents — 316 in `DEPLOY_V4.md`,
243 in `ARGUS_V4_DEPLOY_SCRIPT_REPORT.md`, 200 in
`ARGUS_V4_DEPLOY_SCRIPT_REMEDIATION.md`, counted after stripping fenced code
blocks (they are transcripts, not claims). Of those, **191 lines are
headline-shaped and carry a universal or absolute quantifier** — 67 / 71 / 53 in
those three files: bold, a heading, a blockquote, or a 🔴/⚠️ marker, containing
one of *every · all · none · never · always · only · cannot · impossible ·
exactly · nothing · zero · complete · each* — and those 191 were the ones read
against their bodies one at a time.

*(That number is stated after being re-measured against the word list printed
here. My first pass said 198, from a wider list that also matched `any`,
`entire`, `no one` and `unsatisfiable`. A count is only as good as the criterion
printed beside it, which is the whole subject of this section.)*

**Instances found: 4.** V-2 (the sixth instance of the engagement's pattern),
V-3, V-1 and V-7. Two are in the remediation's own verdict paragraph; two are
counts that drifted.

**What the sweep did NOT find, having looked:**

- The three the remediation caught itself are genuinely fixed. §6's checkbox now
  says `ONCHAIN EXECUTION COMPLETE & SUCCESSFUL` and I proved a dry run cannot
  produce it; §3.1's "none of them had a firing case" is now "ten assertions, two
  already covered, six given a case, two that cannot have one"; and "29 of 29"
  carries "every case that names a test" in both places.
- **F-4's headline carries its scope in the headline itself** — *"the only
  permanent value **on the deployed set** for which zero is legal"* — and the
  second instance in §3.3 is filed under its own scope note rather than folded
  in. This is the sentence most at risk in the document and it is written
  correctly.
- The report does **not** claim per-transaction atomicity; §2.1(a) states the
  weaker true thing and names the two flags that route around it.
- §1.3's "six signals" keeps the external Uniswap document outside the count and
  labels it "a seventh, external and non-circular".
- `DEPLOY_V4.md` §0's *"Step 7 is the only one that can see all three silent
  failures at once"* is scoped by the sentence immediately before it (*"Sections 4
  to 6 all run against addresses the script itself computed"*) and by the layered
  table above it, which credits §4 correctly. **Near-instance, not an instance**
  — the condition is adjacent rather than dropped.
- The `syncDeposit()`-is-mandatory finding, the `launches(address)` shared-selector
  warning and the "an empty answer is a failure, never a zero" rule all carry
  their conditions and all reproduce.

---

## 10. What I did not do

1. **Nothing was executed against Arc mainnet.** Same limit as the remediation's,
   and it is the reason the ship verdict has a caveat rather than none.
2. **`ArgusV4Portal` and `ArgusV4FeeLocker` were not re-audited.** Out of scope
   and frozen — verified by identical `src` tree hashes rather than by a diffstat.
3. **The running front end was not executed.** §8.3's ABI mismatch I re-measured
   from both compiled ABIs; how the site *renders* a v4 Portal is still unmeasured.
4. **`cast wallet import --interactive` was not run** (V-2, and the reason it is
   a finding rather than a footnote).
5. **The audit at `audit/v4-deploy-script` @ `0ffcc97` could not be read.** That
   branch and that commit do not exist in this remote, and no file named
   `AUDIT_V4_DEPLOY_SCRIPT.md` exists on any branch. **Every finding F-1…F-12 was
   therefore verified against the remediation's own restatement of it plus the
   code, never against the audit's text** — which is a weaker position for
   *refuting* an audit finding than for confirming one, and none needed refuting.
   The subject documents are `ARGUS_V4_DEPLOY_SCRIPT_REPORT.md` (the audit-side
   report, added at `5700a27`) and `ARGUS_V4_DEPLOY_SCRIPT_REMEDIATION.md`.
6. **I did not re-flag the three errors the remediation recorded against itself**,
   nor the two the audit recorded against its own work. I confirmed the F-12
   checkbox correction by measurement (§4) because the brief asked for it.

---

## 11. How to re-run everything in this document

```bash
cd contracts-ark
export ARC_RPC_URL=https://rpc.arc-scan.org

forge test --no-match-path 'test/fork/*'                              # 548 / 0
forge test --match-path 'test/fork/*'                                 # 432 / 0
forge test --match-path 'test/fork/DeployArgusV4Script.t.sol' -vv     # 46 / 0
forge test --match-path 'test/fork/VerifyV4DeployScriptSplit.t.sol' -vv   # 6 / 0

node tools/deploy-v4/prove-deploy-assertions.mjs                # 30/30
node tools/deploy-v4/prove-deploy-assertions.mjs --self-test    # 29 of 29 rejected

node tools/verify-v4/check-integrity.mjs                        # exit 0
node tools/verify-v4/check-integrity.mjs --plant-wrong-hash     # exit 1
node tools/verify-v4/check-integrity.mjs --plant-wrong-count    # exit 1
```

The end-to-end runbook rehearsal needs a local fork and **must not be pointed at
Arc**:

```bash
anvil --fork-url $ARC_RPC_URL --fork-block-number 19370000 --port 8545
# then DEPLOY_V4.md §3-§7 with ARC_RPC_URL=http://127.0.0.1:8545
```

⚠️ **The prover rewrites `script/DeployArgusV4.s.sol` in place.** Do not run
anything else against the tree while it runs. I did, once, and got a red test
that was my own doing (§5.2).
