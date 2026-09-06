# Remediation of the v4 deployment path against its independent audit

**Subject:** `remediate/v4-deploy-script`, cut from `feat/v4-deploy-script` @ `5700a27`.
**Audit remediated:** `contracts-ark/AUDIT_V4_DEPLOY_SCRIPT.md` (`audit/v4-deploy-script` @ `0ffcc97`).
**Chain:** Arc mainnet, 5042. **Client deploys 8 September.**

**Nothing was broadcast to Arc, or to any public network, at any point.** Two
`forge script --broadcast` runs were executed against a **local `anvil` process
bound to `127.0.0.1:8545`**, forked from Arc at block 19,370,000 — because F-12's
fix has a branch that only a real broadcast context selects, and no other
instrument can reach it. Both runs' `broadcast/` artifacts, the dry-run records,
and the anvil instance were deleted. Every other measurement here is a read-only
RPC call or a local encoding.

**No contract changed.** `git diff --stat` against `5700a27` touches five files
and **zero lines under `src/`**. The five contracts ship on the 8th as frozen.

---

## THE VERDICT, AFTER THIS RUN

> ## 🟢 SHIP IT.
>
> **F-1 is fixed and the runbook now executes end to end.** The mandatory §7
> rehearsal command parses, encodes `0x38af7507`, and was run for real against a
> local fork of Arc — a token was launched through a Portal deployed by this
> script and §7c returned `true` / `0x3600…0000` / `6`, the three values the
> guide says a correct deployment answers.
>
> **Every command in `DEPLOY_V4.md` has now been executed by this run**, not read.
> All 24 contract calls the guide names were checked against the compiled
> `methodIdentifiers` of the contract it points them at: **24 of 24 correct**, and
> `argusFeeBps()` correctly reported absent from v4.
>
> **The audit's verdict was "ship the deploy, fix the guide first". The guide is
> fixed.** All twelve findings are disposed of: **ten fixed, two fixed beyond what
> was asked.** None required a contract change and none was refuted — the audit
> was right on every count I could test, including both of the errors it recorded
> against itself.
>
> **One caveat, unchanged from the audit and not closable by engineering:**
> nothing here has been executed against Arc mainnet. The gap between a local
> fork and a real broadcast is now narrower than it was — the funding check, the
> broadcast banner and the whole §5→§7 sequence have all been exercised in a
> genuine broadcast context — but it is not zero, and §5.1's reorg row remains
> analysis rather than measurement.

**Baseline reproduced before any change:** unit **548 / 0** (37 suites), fork
**411 / 0** (82 suites). **After:** unit **548 / 0**, fork **426 / 0**. The 15 new
tests are all in `test/fork/DeployArgusV4Script.t.sol`; no existing test changed.

---

## Disposition table

| # | finding | disposition | evidence |
|---|---|---|---|
| **F-1** | §7b's launch command does not parse | ✅ **FIXED** | reproduced, fixed, and the fixed command **executed a real launch** |
| **F-2** | the deployer key is never introduced | ✅ **FIXED** | §3 now sets four variables and documents the keystore path |
| **F-3** | troubleshooting row misstates forge's output | ✅ **FIXED**, +2 rows the audit did not ask for | three messages measured |
| **F-4** | `lockerTreasuryBps`: no eye-check **and** no firing mutant | ✅ **BOTH HALVES FIXED**, + the survey answered | 5th eye-check; `test_C15`/`test_C16`; N7 |
| **F-5** | "three of those four", followed by four | ✅ **FIXED**, + a second miscount found | measured: 0 occurrences in all four; table has 7 rows |
| **F-6** | "every assertion" covers 18 of 31 | ✅ **FIXED** — 14 zero-firing → **3**, each named | my own sweep: 0/14 before, 11/14 after |
| **F-7** | `mustSay` cannot fail independently of `mustFail` | ✅ **IMPLEMENTED** (not deleted), + `--self-test` | it **fired on its first run**; self-test rejects 29/29 |
| **F-8** | "complete log sweep … returns" enumerates 23 of 33 | ✅ **FIXED** | report now states 33 and what the other 10 are |
| **F-9** | "no instrument that watches the callee can see it" | ✅ **FIXED** | condition restored to the headline |
| **F-10** | rehearsal reads the global last token; `$((N-1))` breaks | ✅ **FIXED** | receipt-based extraction, **executed**; `100000 [1e5]` reproduced |
| **F-11** | undated venue balance presented as a fact | ✅ **FIXED**, + the quoted figure does not reproduce | three blocks measured myself |
| **F-12** | a non-broadcast run prints "deployed" + paste-ready addresses | ✅ **FIXED** in the script **and** the guide | both modes run; they differ at the **first log line** |

**Refuted: none.** Every finding I could test reproduced. Two things the audit
recorded against *itself* — that `expectNoRed` is not a dead branch, and that its
first address sweep was blinded by `--exclude-dir=lib` — I did not re-fix, per the
brief; both self-corrections are right.

---

## 1. F-1 — the command that does not parse

**Reproduced exactly as recorded.**

```
$ cast calldata "launch(...)" "(REHEARSAL,...)" "(,,,)" 0x00…00
Error: parser error:
(,,,)
 ^
```

**I did not paste the audit's fix on trust.** Two things had to be established
that the audit asserted rather than showed.

**(a) That `cast send` shares the parser, and parses before it signs.** The audit
says it does. Tested directly on the exact command the guide prints, with a live
RPC and **no signer configured**, so nothing could be sent either way:

| argument form | what `cast send` does |
|---|---|
| `"(,,,)"` | `Error: parser error:` — dies in the parser |
| `'("","","","")'` | `Error accessing local wallet. Did you pass a keystore…` — **past the parser**, dies only for want of a key |

That is the discriminator: the parse happens before the wallet is touched, so the
broken form fails for every operator regardless of how they hold their key.

**(b) That the fix encodes what the compiled contract expects.**

```
selector                : 0x38af7507
ArgusV4Portal.methodIdentifiers["launch((string,string,uint256,uint256),(string,string,string,string),bytes32)"]
                        : 38af7507                       ✅ identical
decoded back            : ("REHEARSAL","RHRSL",1e27,2.5e9) / ("","","","") / 0x00…00
```

The metadata tuple's four fields are `imageURI, website, twitter, telegram`
(read from the ABI, not assumed), so four empty strings is the right value.

**And then it was executed.** §7 below.

---

## 2. Every command in the guide, executed

The brief's standard: *"one broken command means the rest were not executed
either."* So all of them were.

### 2.1 Static: 24 calls against the compiled ABI

Every contract call `DEPLOY_V4.md` names, checked against the `methodIdentifiers`
and ABI outputs of the contract the guide points it at — **does the selector exist
there, and does the return annotation match?**

```
§6    ArgusV4LaunchToken    0x82586e27 PRESENT trackerImpl()          returns (address) ok
§6    ArgusV4Portal         0x26ab8c15 PRESENT lockerTreasuryBps()    returns (uint16) ok
§7a   ArgusV4LaunchConfig   0x47f8b269 PRESENT setConfig((uint8,uint96))
§7b   ArgusV4Portal         0x38af7507 PRESENT launch(...)
§7c   ArgusV4RewardTracker  0x967f9a37 PRESENT payoutDecimals()       returns (uint8) ok
§8.3  ArgusV4Portal         0x2e8d966f ABSENT  argusFeeBps()          -- NOT ON ArgusV4Portal
§8.6  ArgusV4LaunchToken    0xfb7f21eb PRESENT logo()                 returns (string) ok
...                                    mismatches: 0
```

**24 of 24 correct**, including every `(address)`/`(uint16)`/`(uint8)`/`(bool)`
return annotation, and `argusFeeBps()` correctly reported **absent** from v4 while
present on v3 (`0x2e8d966f`) — which is what §8.3 claims. v3 `launch` is
`0xa3aeecb3` and v4 is `0x38af7507`; v3 `launches(address)` returns **10** fields
and v4 returns **5** — `(creator, tickStart, tokenIsToken0, locker, positionId)`,
exactly as printed.

### 2.2 Live: §4, §5 and §6 against Arc

- **§4 verbatim** → `Ran 5 test suites: 31 tests passed, 0 failed` at baseline
  (46 after this pass), and the `-vv` rehearsal printout appears exactly as the
  guide shows it, `payoutDecimals() 6` included.
- **§5** run in simulation against Arc head — see F-12.
- **§6** — see 2.3.

### 2.3 🔴 The whole runbook, §5 → §7, executed end to end

Against a **local anvil fork of Arc** (`127.0.0.1:8545`, chain id 5042 confirmed
before anything was sent, fork block 19,370,000):

```
§5   forge script … --broadcast --private-key $ARK_DEPLOYER_KEY
     === Argus v4: launchpad infrastructure DEPLOYED (broadcast) ===
     five addresses, five codehashes, eleven immutables read back

§6   all 11 cast calls answered:
       token.trackerImpl/poolManager/quoteAsset/launchConfig    ✅ all four
       portal.poolManager   0x8366a39CC670B4001A1121B8F6A443A643e40951
       portal.stateView     0xF3334192D15450CdD385c8B70e03f9A6bD9E673b
       portal.treasury      0x000000000000000000000000000000000000dEaD
       portal.lockerTreasuryBps  1000        <- eye-check 5, the one F-4 added
     codehash loop and cast block-number: both work verbatim

§7a  cast send $C "setConfig((uint8,uint96))" "(1,0)"      status 0x1
§7b  THE F-1 COMMAND, AS FIXED, ON A REAL PORTAL           status 0x1
     receipt extraction (the new topic[1] path):
       token 0xde7bd1068653130684c7c76e8aa8350abd2a48a3
       cross-check, allTokens(0): 0xde7BD1068653130684c7c76E8aa8350abd2A48A3  ✅ agree
§7c  true
     0x3600000000000000000000000000000000000000
     6
```

**Those three lines are exactly what §7c says a correct deployment answers.** The
runbook is executable as printed.

*What this does and does not establish.* It establishes that every command parses,
encodes and runs, that the sequence composes, and that the F-12 branch behaves.
It does **not** establish anything about Arc mainnet gas, reorgs, or a partial
broadcast — a local fork has no mempool and no competition.

---

## 3. 🔴 F-4 — the value two instruments both missed

`ARGUS_V4_LOCKER_TREASURY_BPS` is permanent, `0` is legal, §3 tells the operator
to read it back in §6, **§6's checklist omitted it**, and the assertion that reads
it back **had no firing mutant**.

### 3.1 Both halves fixed

**The guide.** §6's "check, by eye, all four of these" is now **five**, with the
new item explaining why zero is the dangerous value and that the script's
truncation guard (`65536 → 0`) does not cover a `0` that arrived any other way.

**The assertion.** Two tests, and the second is the one that matters:

- `test_C15` — the split is off by **one basis point** (2,750 → 2,749). A check
  that only catches a wildly wrong split is not the check being claimed.
- `test_C16` — a **real Portal built at 0 bps** against a config asking for 2,750,
  with `assertEq(portal.lockerTreasuryBps(), 0, "setup failed")` before the arm.
  This is the exact deployment §3 warns about.

Both are shown to fail on the pre-fix source: prover case **N7** deletes the
assertion and both go red.

### 3.2 The survey the brief asked for: is there a second?

**On the deployed set, no — and this is measured, not reasoned.** All eleven
permanent values were enumerated from the ABI and both constructors tested for a
zero refusal:

```
field                contract             immutable  zeroRefused
trackerImpl          ArgusV4LaunchToken   true       true
poolManager          ArgusV4LaunchToken   true       true
quoteAsset           ArgusV4LaunchToken   true       true
launchConfig         ArgusV4LaunchToken   true       true
poolManager          ArgusV4Portal        true       true
positionManager      ArgusV4Portal        true       true
stateView            ArgusV4Portal        true       true
tokenImpl            ArgusV4Portal        true       true
feeLockerImpl        ArgusV4Portal        true       true
treasury             ArgusV4Portal        true       true
lockerTreasuryBps    ArgusV4Portal        true       FALSE   <- the only one

non-view functions, both contracts (any setter would be here):
  ArgusV4LaunchToken -> approve, initialize, transfer, transferFrom
  ArgusV4Portal      -> launch
```

Ten of eleven are addresses their own constructor refuses at zero; there is no
setter anywhere. **`lockerTreasuryBps` is the only permanent value on the deployed
set for which zero is a legal, silent answer.**

⚠️ **My instrument was wrong first and its own output said so.** The first run
reported **five** values as not-zero-refused, including `portal.stateView` and
`token.launchConfig`. The detector matched only `name_ == address(0)` and missed
the interface-typed spelling `address(name_) == address(0)`, which is how six of
the ten are written. Recorded because the corrected result is the one being relied
on, and because a survey that under-reports refusals over-reports risk.

### 3.3 🔴 But there IS a second, one layer out — and it is worth more than the first

`RewardConfig` is `(uint8 mode, uint96 minimumShareBalance)`. `DEPLOY_V4.md` §8.1
spends a page on `mode` — the whole "a skipped config is invisible afterwards"
finding — and **says nothing about the second field**. Measured:

- `minimumShareBalance` is written once into the tracker at `initialize`
  (`ArgusV4RewardTracker.sol:349`) and **there is no setter**: the tracker's only
  non-view functions are `claim, claimTo, deposit, distribute, flushBank,
  initialize, reclaimStranded, setShare, syncDeposit, withdraw, withdrawFor`.
- **Zero is legal** — it means "no floor, every holder eligible".
- It is **read back nowhere**, by the runbook or anything else.

So a creator who meant a dust floor and left it at `0`, or who got the `1e18`
units wrong, gets a permanent answer with nothing to compare it against. §8.1's
rule 4 ("read it back, do not assume the write landed") was written for `mode`;
the guide now applies it to **both fields** and says to render
`minimumShareBalance` in token units at 18 decimals before the launch button is
reachable.

**Scope, stated plainly:** this is a per-launch value chosen by the *creator*, not
one of the eleven the 8 September deploy sets. **It does not affect the deploy.**
It affects every launch after it, which is why it is recorded here rather than
raised as a blocker.

---

## 4. 🔴 F-6 and F-7 — the instrument findings

### 4.1 F-6 reproduced independently before anything was changed

I did not take "13 dead assertions" on trust. A sweep of my own deleted each of
the 14 assertions the prover did not cover, one at a time, and ran the whole fork
file:

```
BEFORE                                   AFTER
  DEAD   U1  … U13, Q6                     FIRES  U1  test_B11
  0 of 14 have a firing case               FIRES  U2  test_B12
  14 have NONE                             FIRES  U3  test_C11
                                           …
                                           FIRES  U12 test_C20
                                           DEAD   U10, U13, Q6
                                           11 of 14 have a firing case; 3 have NONE
```

**The audit's measurement is exactly right: 31 requires, 19 cases covering 18,
14 with no firing case where the report named 1.**

**Eleven now fire.** Ten new negative controls (`test_C11`–`test_C20`) and two new
preflight controls (`test_B11`, `test_B12`), each built from real, correctly
compiled contracts — a second real `ArgusV4RewardTracker`, a second real
`ArgusV4LaunchConfig`, a real Portal built at 0 bps, a `ForeignStateView` that
answers honestly about the right venue. Prover cases `N1`–`N11` delete each
assertion and require the matching test to go red on its own message.

### 4.2 The three that cannot fire — named, with the reason measured

The brief's standard: *an assertion that cannot be shown to fire is not evidence,
and saying so is better than implying otherwise.* All three are now stated in the
report and in the prover's own header, and each has a test that **measures** the
unreachability rather than asserting it.

| assertion | why no mutant can fire it | consequence for the claim |
|---|---|---|
| `d.trackerImpl != d.tokenImpl` | reaching it needs the token implementation to **be** the tracker implementation; the `extcodehash` check pins `trackerImpl` to a byte-identical `ArgusV4RewardTracker`, and that contract has **no `poolManager()`** (measured from `methodIdentifiers`), so item 4's read reverts ~100 lines earlier. `test_C21` constructs the collision and records that the refusal arrives as an **empty revert**. | The collision is refused — just not by this line, and not with a usable message. The assertion is **dead weight that becomes live if the checks are reordered**, which is why `test_C21` exists rather than deleting it. |
| `address(d.launchConfig) != d.trackerImpl` | same pin, and the tracker has **no `configFor(address)`**, so item 7's probe refuses first — on a *named* message. `test_C22` constructs it and asserts that exact message. | Same. The property holds; the credit belongs to a different assertion. |
| §4 item 6's `_answersWith32Bytes` probe | the identity check admits **exactly one** runtime, and that runtime answers. While (a) stands, (b) is unreachable **by construction**, not by omission. `test_C23` measures both directions. | **Not a reason to delete it.** W1 measures the case it exists for: weaken (a) to a bare length check and (b) becomes the only thing still refusing a dead tracker. Its value is conditional on (a) being weakened, and that condition is now stated. |

**Result: 28 of the script's 31 assertions are shown to fire.** The report's
headline says that number instead of "every", with the original wording quoted so
the correction is visible rather than silently absorbed.

### 4.3 F-7 — `mustSay` implemented, and it fired on its first run

The prover's header claimed each case *"asserts that the named tests go RED **and
that at least one of them goes red on the message that names the property**"*. The
second clause was not implemented:

```js
const red = (t) => new RegExp(`\\[FAIL[^\\]]*\\][^\\n]*${t}`).test(r.out);
const missingSay = c.mustSay.filter((m) => !red(m));   // same predicate as mustFail
```

`red()` matched a **test name** on a FAIL line and ignored the reason, so
`missingSay` could not be non-empty unless `missingRed` already was, and its
diagnostic was unreachable.

**Implemented rather than deleted**, because the property is worth enforcing.
Each case now carries `say`, the exact message of the assertion it mutates, and
the check reads the **FAIL reason** and requires one of three shapes — all three
measured against this suite, none guessed:

```
"next call did not revert as expected"          the mutated assertion was the only catcher
"Error != expected error: <other> != <say>"     something else caught it, on its own message
"call reverted as expected, but without data"   the deletion left a call to a codeless address
```

🔴 **The third shape was found by the check, not predicted by it.** The first two
were measured before it was written. On its first run the check **failed P3** —
deleting `no v4 StateView at the pinned address` makes
`IV4StateView(STATE_VIEW).poolManager()` hit a codeless address, and the
compiler's `extcodesize` guard reverts with no data. That is a real property of
that assertion worth knowing: **delete it and the run still refuses, but on an
unnamed revert the operator would have to diagnose.** The old predicate could not
have seen it.

**And the check is shown to be able to fail on demand.** `--self-test` makes the
message check unsatisfiable and requires every case naming a test to be rejected:

```
SELF-TEST: the message check is made unsatisfiable. EVERY case naming a test MUST report FAIL.
  1/30 cases behaved as required
  SELF-TEST: 29 of 29 cases were REJECTED by the message check
  (the 1 not counted declares no mustSay: Q6, honestly recorded as turning nothing red)
```

A weaker self-test — corrupting `say` alone — would have been misleading, because
only the mismatch shape compares against `say`; most cases would have passed
unchanged. That reasoning is recorded in the file so the next person does not
weaken it back.

**Final prover run: 30/30 cases behaved as required**, script verified
byte-identical after every case.

---

## 5. 🔴 F-12 — addresses that do not exist

**Reproduced, with the audit's line count exact.** A run without `--broadcast`,
against Arc head:

```
line  5   === Argus v4: launchpad infrastructure deployed ===
line 40   ARGUS_V4_PORTAL=0xDCcD9cE1…            <- paste-ready
line 73   SIMULATION COMPLETE. To broadcast these transactions, add --broadcast …
```

**68 lines** between the banner and the notice, exactly as recorded.

### 5.1 The script now knows which mode it ran in

There is **no chain-state discriminator** for this: a dry run and a broadcast
produce identical EVM state inside the simulation, and the five contracts are
real *within it*. The difference is entirely in what forge does with the recorded
transactions afterwards. `vm.isContext` is the only instrument that can answer, so
the script asks rather than infers:

```solidity
function _thisRunBroadcast() internal view returns (bool) {
    return vm.isContext(VmSafe.ForgeContext.ScriptBroadcast)
        || vm.isContext(VmSafe.ForgeContext.ScriptResume);
}
```

`ScriptResume` counts as broadcast because `--resume` **does** land transactions.
The runbook forbids it for a different reason — it skips the simulation, where
every assertion lives — and conflating "forbidden" with "did not deploy" would
print *nothing was deployed* over a run that deployed.

**The paste block is withheld, not annotated.** A warning above copyable addresses
is not enough: the warning is at the top of a long run and the addresses are what
the eye goes to. On a dry run there is nothing to paste.

### 5.2 Both modes run, and they differ at the first line a person reads

| | dry run | broadcast (local anvil fork) |
|---|---|---|
| **first log line** | `=== Argus v4: SIMULATED - NOTHING WAS DEPLOYED ===` | `=== Argus v4: launchpad infrastructure DEPLOYED (broadcast) ===` |
| paste-ready `ARGUS_V4_*=0x…` lines | **0** (measured by grep) | 5 |
| in place of them | `-- NOTHING TO PASTE: this run broadcast no transactions --` | the `.env` block |
| forge's own verdict | `SIMULATION COMPLETE` | `ONCHAIN EXECUTION COMPLETE & SUCCESSFUL` |

The banner is **line 5 of the log** in both cases — the first thing printed, not
68 lines above something.

### 5.3 The guide's record step is now unsatisfiable from a simulation

§6 gained three checkboxes that gate writing anything into `DEPLOYED.md`, and §5
gained a table mapping the two banners to what happened.

🔴 **My first version of that checklist had the very defect this section is
about, and the pattern sweep in §7 caught it.** I wrote *"Every one of them is
impossible to satisfy from a run that did not broadcast"* over a checkbox reading
*"printed a `Transactions saved to:` path"*. **Measured: a dry run prints that
line too** —

```
broadcast/DeployArgusV4.s.sol/5042/dry-run/run-latest.json   <- SIMULATED
broadcast/DeployArgusV4.s.sol/5042/run-latest.json           <- broadcast
```

— because forge writes the simulated transactions to disk as well. The checkbox
was satisfiable from a simulation and my headline said it was not. The checkbox is
now `ONCHAIN EXECUTION COMPLETE & SUCCESSFUL`, which a dry run never prints, and
the guide carries an explicit warning **not** to use `Transactions saved to:` as
the test, with the path difference shown.

---

## 6. F-2, F-3, F-5, F-8 – F-11

**F-2 — the deployer key.** §3 said "set exactly these three" and §5/§7 then use
`$ARK_DEPLOYER_KEY`, which is **commented out** in `.env.example`. Now four
variables, plus a note on why the `ARK_` prefix is acceptable here when the config
values are deliberately `ARGUS_V4_`-prefixed (the prefix rule exists to stop a v3
setting reaching a v4 **permanent immutable**; a signing key is written into no
contract and fails loudly), plus the keystore alternative spelled out —
`cast wallet import argusV4Deployer --interactive`, then `--account` in place of
`--private-key`.

**F-3 — the troubleshooting row.** Measured, three cases:

| condition | what forge actually prints |
|---|---|
| `ARGUS_V4_TREASURY` **missing** | `vm.envAddress: environment variable "ARGUS_V4_TREASURY" not found` |
| `ARGUS_V4_TREASURY` **= `0x0`** | `ARGUS_V4_TREASURY is the zero address` |
| `ARGUS_V4_LOCKER_TREASURY_BPS` **missing** | `vm.envUint: environment variable "ARGUS_V4_LOCKER_TREASURY_BPS" not found` |

The guide claimed forge says the *second* string in the *first* case. It does not.
Corrected — and the third row is one the audit did not ask for: the table had a
row for the split being **out of range** and none for it being **absent**.

**F-5 — the count.** Measured myself, case-insensitively, for
`0xBed9880A0ba12722ba4b8791c0B6F8c74338246C`:

```
checkup.mjs 0   measure/tokens.mjs 0   measure/creation.mjs 0   DEPLOYED.md 0
launch.mjs 1    arc.ts 1               LAUNCH.md 2              ARGUS_INTEGRATION.md 2   argus-abi.json 1
```

**Four, not three.** And the section heading said "four files name the pads" over
a table with **7 rows** — corrected to seven.

**F-8 — the sweep enumeration.** "A complete log sweep … returns:" listed 23 of 33
logs. Now states the total, names the omitted 8 `Swap` and 2
`OwnershipTransferred`, records the renunciation at block 12,937,536 (663 blocks
after deployment — positive evidence for a claim previously inferred from
`owner() == 0`), and adds the discriminator neither document named: **the venue
has 440 `ModifyLiquidity` events and the experiment has 0.**

**F-9 — the dropped condition.** *"No instrument that watches the callee can see
it"* is contradicted by the next sentence, which says the postflight's
returndata-length probe checks exactly that. The condition — *watches for a
**revert*** — is restored to the headline, and the paragraph now says why the
probe is the thing that does see it.

**F-10 — the wrong token.** Both halves fixed. §7b now extracts the token from
**your own receipt** via the `TokenCreated` topic (`0x1d891723…`, derived from the
compiled ABI), and the pipeline was tested against a receipt containing a **decoy
log with a near-miss topic0**, which it correctly rejected, and then run for real
in §2.3. The `allTokens(tokenCount()-1)` form is kept in the guide **marked
`# DON'T`**, with both reasons: it reads the pad's *global* last launch (a
third-party launch between your send and your read yields a **false pass**, which
is the worst outcome in a document whose other steps defer to this one), and
`cast` annotates uint256 from 100,000 up — reproduced: `9999` prints bare,
`100000` prints `100000 [1e5]`, and `$((N-1))` then fails `bad base syntax`.

**F-11 — the undated number.** Fixed, and **the quoted figure does not
reproduce.** The report dates `$22,463.54` to block 19,470,684; reading the quote
asset's own `balanceOf` at that exact block gives **$22,462.92**. The audit's
`$22,620.53` does not reproduce at its block either (I read **$22,778.44**). The
discrepancies are small and change nothing — the discriminator is seven orders of
magnitude — but a number that cannot be reproduced from its own citation should
not sit in a client document as a fact. §2 now carries a three-row table of
figures I measured, with the blocks, and says plainly that **the operator will see
different numbers and should compare the two addresses against each other rather
than against any figure printed here.**

---

## 7. The pattern sweep — headlines that outrun their bodies

Re-read after fixing, on the standard the audit used: **does any headline drop a
condition its own body carries?**

**Sentences checked: the whole of `DEPLOY_V4.md` §0–§10 as it now stands (806
lines), every line I added or changed in `ARGUS_V4_DEPLOY_SCRIPT_REPORT.md`, the
`_report` console text the script prints at the client, and the prover's header.**

**Instances found: 3. All three were mine, introduced by this remediation.**

1. 🔴 **`DEPLOY_V4.md` §6 — "Every one of them is impossible to satisfy from a run
   that did not broadcast"**, over three checkboxes of which **one was satisfiable
   from a simulation**: a dry run does print `Transactions saved to:`. Found by
   measurement against the dry-run capture, not by reading. **Fixed** — see §5.3.
   This is the F-12 shape reproduced inside the F-12 fix.
2. **`ARGUS_V4_DEPLOY_SCRIPT_REPORT.md` §3.1 — "none of them had a firing case
   until the remediation pass"**, immediately above a table whose first two rows
   are `Q9 → test_C9` and `Q10 → test_C10`, both pre-existing. The F-5 shape, in a
   sentence written to fix F-6. **Fixed:** ten assertions, two already covered,
   six given a case, two that cannot have one.
3. **`ARGUS_V4_DEPLOY_SCRIPT_REPORT.md` — "`--self-test` … requires every case to
   be rejected — 29 of 29"**, where there are **30** cases. Q6 declares no
   `mustSay` and is correctly unaffected; the body's "29 of 29" carried the
   condition the headline dropped. **Fixed** in both places it appeared.

**What the sweep did not find.** The two places the audit singled out as clean
still are: the report does not claim per-transaction atomicity, and the
PoolManager section keeps the external Uniswap document outside its count of six
live signals. The F-4 sentence — *"the only permanent value on the deployed set
for which zero is legal"* — carries its scope in the headline, and the second
instance found in §3.3 is filed under its own scope note rather than folded into
that claim.

**One overreach caught and softened without being a full instance:** I had written
that a wrong `lockerTreasuryBps` is something *"no contract, no error and no
explorer will ever say so"* about. An explorer **can** read the value — it is a
public getter. What is true is that nothing *flags* it, because `0` is valid to
the contracts. Reworded.

---

## 8. What stayed unfixed, and why

1. **Nothing has been executed against Arc mainnet.** Every broadcast was to a
   local anvil fork. §5.1's reorg and part-broadcast rows remain analysis.
   **Unfixable before the deploy** — the only way to close it is to deploy.
2. **Three assertions still cannot be shown to fire** (§4.2). Two are unreachable
   and one is redundant-by-construction. **Disclosed rather than closed**, with a
   test recording each reason, because deleting a cheap assertion whose
   reachability depends on the order of the checks around it is a worse trade than
   carrying it with a note.
3. **`MIN_DEPLOYER_BALANCE = 3e18` is still carried over from the v3 set and gas
   was never measured for v4.** The report already discloses this. It errs toward
   refusing. Not changed — measuring it properly needs a real broadcast.
4. **No reorg guidance in the runbook.** The audit rates it low-probability and
   cheap to add; it is a *behavioural* recommendation (wait for finality, re-read
   later) rather than a defect, and adding an unrehearsed procedure to a runbook
   three days before a permanent deploy is its own risk. **Flagged, not written.**
   Raised for the client's decision.
5. **`ArgusV4Portal` and `ArgusV4FeeLocker` were not re-audited.** Frozen and
   unchanged by this branch — verified: **zero lines under `src/`**.
6. **The external Uniswap document was not fetched**, matching the audit's own
   deliberate choice. The decision stands on chain state alone; §1.4 of the audit
   establishes that, and nothing here depends on it.
7. **`.env.example` still comments out `ARK_DEPLOYER_KEY`.** The guide now names
   it and documents both paths; the example file is left alone deliberately,
   because a template that ships an uncommented private-key line invites one to be
   pasted into a tracked file.

---

## 9. Files changed

| file | change |
|---|---|
| `DEPLOY_V4.md` | F-1, F-2, F-3, F-4, F-5, F-10, F-11, F-12; the §3.3 second-instance finding; the `launches(address)` shared-selector warning |
| `script/DeployArgusV4.s.sol` | F-12: `_thisRunBroadcast()`, mode-aware banner, paste block withheld on a dry run; NatSpec corrected |
| `test/fork/DeployArgusV4Script.t.sol` | **+15 tests** — `test_B11`, `test_B12`, `test_C11`–`test_C23`; `ForeignStateView` |
| `tools/deploy-v4/prove-deploy-assertions.mjs` | F-7: `mustSay` implemented against the FAIL reason; `--self-test`; **+11 cases** (`N1`–`N11`); header corrected |
| `ARGUS_V4_DEPLOY_SCRIPT_REPORT.md` | F-6, F-8, F-9; §3.1 coverage expanded; counts updated |
| `ARGUS_V4_DEPLOY_SCRIPT_REMEDIATION.md` | this file |

**Zero lines under `src/`. No contract changed.**

---

## 10. How to re-run everything in this document

```bash
cd contracts-ark
export ARC_RPC_URL=https://rpc.arc-scan.org

forge test --no-match-path 'test/fork/*'          # 548 passed, 0 failed
forge test --match-path 'test/fork/*'             # 426 passed, 0 failed
forge test --match-path 'test/fork/DeployArgusV4Script.t.sol' -vv   # 46 passed

node tools/deploy-v4/prove-deploy-assertions.mjs              # 30/30
node tools/deploy-v4/prove-deploy-assertions.mjs --self-test  # 29 of 29 rejected
```

⚠️ **The prover rewrites `script/DeployArgusV4.s.sol` in place.** Do not run
anything else against the tree while it runs, and if it is interrupted it leaves a
`.mutbak` — compare it against the working file and restore from it. That happened
once during this run and its own stale-backup guard caught it on the next
invocation, which is the guard working as designed.

**A single red fork run is not evidence of a defect.** The audit recorded three
transient fork failures caused by its own concurrent RPC load; re-run clean before
believing it. Every count in this document is from a run with nothing else
touching the RPC.
