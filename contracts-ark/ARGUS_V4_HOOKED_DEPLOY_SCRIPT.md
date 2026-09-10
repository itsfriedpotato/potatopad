# The v2 deploy script: `script/DeployArgusV4Hooked.s.sol`

**Branch** `build/v4-hooked-deploy-script`, from `remediate/v4-portal-treasury-ceiling` at `1d4f25e`.
**Chain** Arc mainnet 5042. **Fork pin** 19,370,000. **Nothing was broadcast, on any network.**

> **Integration note.** This page was written against a nine-argument
> `ArgusV4HookedPortal`. The dev buy added a tenth, `devBuyMaxBps`, and this page
> has been brought forward on `integrate/hooked-deploy`: §1's environment surface,
> §2's argument table, the second pair-swap hazard in §2, and items 6 and 10 of
> §8. The hook's creation-code hash in §6 was re-measured after the anti-snipe
> window changed the hook's bytecode. Everything else is as it was written.

---

## 0. The correction this round has to make first

**The brief asked this script to mine and deploy the hook as a sixth
infrastructure contract. That is not the architecture, and the measurement that
motivated it answers a different question than the one it was used for.**

`grep 'new ArgusV4TaxHook'` returns zero hits — the brief is right about that,
and it is right *everywhere*, including `test/`. The hook is never constructed
by a `new` expression at all. It is raw CREATE2 from
`type(ArgusV4TaxHook).creationCode`, inside `ArgusV4HookedPortal._deployHook`
(`:783`), **once per launch**, against a salt the launcher mines — and its init
code depends on that launch's own splitter clone address and that launch's
`taxBps`, neither of which exists at infrastructure-deploy time.

`ArgusV4TaxHook`'s own header states why, and it is a bound on blast radius
rather than a detail:

> this hook is deployed ONCE PER LAUNCH, at a CREATE2 address mined for this
> launch's configuration, so a defect in it costs ONE token rather than every
> token the line ever launched.

So there is no hook address for this script to produce, and a script that
produced one would be producing an orphan. **Everything the brief asked for
about the hook is delivered — the exact 14-bit target, mining against the actual
compiled creation code, the three readers agreeing, the loud failure, the
provenance pin — in the two places it can be true:** in the script for the
Portal's half, and in the fork rehearsal for the launch's half, where a real
hook is really CREATE2'd, really self-checks, and really binds.

No `src/` file was changed. No contract change was needed.

---

## 1. What it deploys, in what order

Six contracts. **The order is forced rather than chosen.**

| # | contract | constructor | why it must be here |
|---|---|---|---|
| 1 | `ArgusV4LaunchConfig` | none | the token implementation takes it |
| 2 | `ArgusV4RewardTracker` impl | none | the token implementation takes it |
| 3 | `ArgusV4LaunchToken` impl | `(trackerImpl, POOL_MANAGER, QUOTE_ASSET, launchConfig)` | the Portal takes it **and reads `quoteAsset()` off it inside its own constructor** |
| 4 | `ArgusV4HookedLocker` impl | none | independent |
| 5 | `ArgusV4HookedSplitter` impl | none | independent; **the hookless script does not know this contract exists** |
| 6 | `ArgusV4HookedPortal` | the ten below | takes 3, 4 and 5 |

All six are deployed fresh. There is **no environment surface for any address in
the v4 stack** — a half-supplied "reuse four, deploy two" env surface is a
straightforward way to wire a Portal to an implementation nobody looked at, and
on this line `lockerImpl` and `splitterImpl` are both completely silent.

Exactly **four** values come from the environment, and none is an address in the
Uniswap stack: `ARGUS_V4_HOOKED_TREASURY`, `ARGUS_V4_HOOKED_TREASURY_BPS`,
`ARGUS_V4_HOOKED_DEV_BUY_MAX_BPS` and `ARGUS_V4_HOOKED_ADMIN`. The third arrived
with the dev buy and is tabulated against the hookless line's names in
`DEPLOY_V4.md` §2.1.1; **the fourth arrived with the settable pointers and is
§2.1 below.**
The `ARGUS_V4_HOOKED_` prefix shares no name with `DeployArgus` (`ARK_*`),
`DeployArgusInfra` (`ARK_PORTAL_*`) or `DeployArgusV4` (`ARGUS_V4_*`) — forge
auto-loads `.env`, and the two v4 lines are meant to be deployed from the same
machine, so the collision is waiting rather than hypothetical.

---

## 2. The ten arguments, and what each is asserted against

**Seven of the ten are silent when miswired.** Measured against the constructor
body, argument by argument:

| # | argument | what the **constructor** checks | script assertion, read back off the deployed Portal |
|---|---|---|---|
| 1 | `poolManager_` | **LOUD** — `stateView_.poolManager()` must equal it | `p.poolManager() == POOL_MANAGER` |
| 2 | `positionManager_` | 🔴 **SILENT** — non-zero, and nothing else | `p.positionManager() == POSITION_MANAGER` |
| 3 | `stateView_` | **LOUD** — same check, other side | `p.stateView() == STATE_VIEW` |
| 4 | `tokenImpl_` | **HALF** — code, and `quoteAsset()` must match | `p.tokenImpl() == d.tokenImpl` |
| 5 | `lockerImpl_` | 🔴 **SILENT** — code, and nothing else | `p.lockerImpl() == d.lockerImpl` |
| 6 | `splitterImpl_` | 🔴 **SILENT** — code, and nothing else | `p.splitterImpl() == d.splitterImpl` |
| 7 | `quoteAsset_` | **LOUD** — pinned, `!= ArgusUnits.USDC` reverts | `p.quoteAsset() == QUOTE_ASSET` |
| 8 | `treasury_` | 🔴 **SILENT** — non-zero, and nothing else | `p.treasury() == c.treasury` |
| 9 | `treasuryBps_` | 🔴 **SILENT INSIDE `[1, 3000]`** | `p.treasuryBps() == c.treasuryBps` **and** `== INTENDED_TREASURY_BPS` |
| 10 | `devBuyMaxBps_` | **HALF** — zero is refused by name; silent inside `[1, 10000]` | `p.devBuyMaxBps() == c.devBuyMaxBps` **and** `== INTENDED_DEV_BUY_MAX_BPS` |
| 11 | `admin_` | 🔴 **SILENT** — non-zero, and nothing else | `p.admin() == c.admin` **and** `== INTENDED_ADMIN`, plus P10c/P10d in the preflight |

### 🔴 2.1 The eleventh argument: `admin_`, and it is the first privileged role
### this line has ever had

`ArgusV4HookedPortal` used to be quotable alongside the frozen Portal's "no
owner, no pause, no upgrade, no fee switch". **Three of those four still hold and
the first does not.** The Portal now carries an `admin` — a Safe — which can
queue and, four hours later, install exactly three values: `lockerImpl`,
`splitterImpl`, and the hook blob. It cannot pause, upgrade, sweep, move value,
change `treasury`, `treasuryBps` or `tokenImpl`, or reach any launch that has
already returned. The contract's own header is the long form; this section is
what the OPERATOR has to get right.

**What makes it worse than argument 8 rather than the same:**

| | `treasury_` | `admin_` |
|---|---|---|
| constructor check | non-zero | non-zero |
| has a setter | no | no |
| has a transfer | n/a | 🔴 **no** — `immutable`, no rotation, no renounce |
| wrong value costs | every protocol fee, forever | the three pointers, forever — frozen if the address is dead, somebody else's if it is not |

So it gets **two** preflight assertions where the treasury gets one:

- **P10c — the exact value.** `c.admin == INTENDED_ADMIN`. A range check cannot
  tell an intended address from a mistyped one; only a constant somebody
  reviewed can. Same mechanism as P10 and P10b, and the same rule: **changing
  `INTENDED_ADMIN` is a source change that has to be reviewed as one.**
- **P10d — it must be a CONTRACT.** `INTENDED_ADMIN.code.length > 0`. The
  reviewed admin is a 2-of-3 SafeL2; an EOA at that address would be a single
  key holding the only privileged role on the line. The Portal's constructor
  cannot make this check — it cannot know a multisig was intended — and this
  script can, because it was reviewed. Same division as F-2's
  range-in-the-constructor / exact-value-in-the-script.

⚠️ **WHAT P10d DOES NOT CHECK, SAID PLAINLY.** It distinguishes a contract from
an EOA and says **nothing** about which contract. Nothing in this repository has
read chain 5042 to confirm that `0xf5A088fd…eeEB` is a SafeL2, that its
threshold is 2, or who its owners are — that is a deploy-day check for a human
and it belongs in §8's by-hand list, not in a `require`.

### 2.2 A twelfth permanent value that is NOT a constructor argument

`timelockDelay` is written by the Portal itself, from its own
`INITIAL_TIMELOCK_DELAY` (4 hours, lowered from 12 before Portal #5; it is a
ratchet, so this is the permanent floor). The postflight reads it back against
`INTENDED_TIMELOCK_DELAY` in this script rather than against the Portal's own
constant, because an assertion that compares a contract with itself cannot fail.

It is a **ratchet** — `raiseTimelockDelay` is the only writer and refuses
anything not strictly greater, bounded above by `MAX_TIMELOCK_DELAY` (30 days).
So the number the postflight reads is also the **lowest this delay will ever
be**, which is the only reading of it worth recording in a deploy log.

### 🔴 The worst single typo is a pair swap the compiler cannot see

`tokenImpl_`, `lockerImpl_`, `splitterImpl_`, `quoteAsset_` and `treasury_` are
five consecutive bare `address` arguments, so **every permutation typechecks.**

Most permutations are loud by accident: swapping `tokenImpl_` with either clone
implementation trips the constructor's `quoteAsset()` cross-check, because
`ArgusV4HookedLocker` and `ArgusV4HookedSplitter` both *have* a `quoteAsset()`
getter and it answers `address(0)` on an uninitialized implementation.

**Exactly one permutation is silent: swapping `lockerImpl_` with
`splitterImpl_`.** Both have code, neither is read again, and the resulting
Portal launches — cloning a splitter where a locker belongs, putting the entire
locked supply and the whole LP fee stream behind a contract that cannot reach
them. That is `test_C5`, and it is why the postflight reads all six addresses
back rather than the four the hookless script reads.

### 🔴 The dev buy added a second such pair, and it is not an address one

`treasuryBps_` and `devBuyMaxBps_` are two adjacent bare `uint16`s, so
transposing them typechecks exactly as the address run does. It is worse than the
address swap in one respect and better in another: worse, because both are
plausible small numbers a reviewer's eye slides over in a diff, where a
transposed address is at least visibly a different address; better, because most
transpositions land outside `treasuryBps`'s `[1, 3000]` and revert at
construction.

**The survivors are the ones to fear.** At the reviewed values the swap is
`(1000, 2000)` becoming `(2000, 1000)`, and both halves are inside every bound
the constructor enforces. What deploys is a Portal taking twice the intended
protocol cut of every token it ever launches, with a dev-buy ceiling half what
was meant, permanently, with no setter.

Neither the compiler nor the constructor can see it. What sees it is that the
two reviewed values are asserted **separately**, by name, in the preflight and
again read back off the deployed Portal - four `require`s over two values, so a
swap fails by a message saying which one moved. `test_C9c` builds the transposed
Portal, asserts that it constructs, and then watches the script refuse it.

### `INTENDED_DEV_BUY_MAX_BPS` is 10000, and that is now a decision rather than a default

**REVIEWED AND CONFIRMED BY THE OWNER, 2026-09-10, for Portal #5.** This section
asked for exactly one thing - that a human look at this number before it became
permanent - and that has now happened. It is recorded here rather than in a chat
log because the value has no setter and nobody can ask again later.

**What was decided: 10000, which is NO CAP.** Not "a ceiling of 10000 basis
points". The guard is `tokensOut > (supply * devBuyMaxBps) / BPS`, so at 10000 it
reads `tokensOut > supply`, which no swap can satisfy. The branch is unreachable
rather than loose, and a creator may take their entire supply inside the launch
transaction, before the pool is visible to anyone.

**What still bounds it**, because "no cap" overstates the practical position:
`DEV_BUY_MAX_TICK_MOVE` allows 4.00x of price travel and then stops the swap and
refunds the remainder rather than reverting the launch. That is the better
behaved of the two instruments and it is the one actually doing the limiting on
this line.

**The history, kept because it explains the number's shape.** The script shipped
with 2000, carried across from `DEPLOY_V4.md` §3's worked `.env` for the
**hookless** line, and this section used to say - correctly - that a value taken
from a sibling product is not a decision anyone made about this one. It was later
changed to 10000 in the source while this page still said 2000, so for a period
the script and its own runbook disagreed and the disagreement was invisible: the
preflight compares the script's constant against `.env`, and both were 10000.
`AUDIT_SALVAGE_2026-09-09.md` records that gap.

**It is still set rather than left absent**, for the original reason: a script
with no intended value cannot refuse a mistyped one. Changing it means changing
the constant AND `.env` together, in a commit somebody reads - the preflight
refuses any value that disagrees with the constant, and that refusal is the
review being asked for. Zero remains rejected by the constructor and again by the
preflight, because it reads as a bound and behaves as a feature switch.

### The token implementation's four immutables

Nothing on chain relates the token implementation's `poolManager` to the
Portal's. The reward tracker excludes **exactly one venue** — the launch token's
own `poolManager` immutable — so a token naming one venue while the Portal pools
on another leaves every pool holding on the real venue in the reward denominator
as an ordinary shareholder, permanently, with no setter. On Arc that is not a
hypothetical typo: a second live contract carries the PoolManager's exact
24,009-byte runtime.

`token.poolManager() == portal.poolManager()` is one `eq` and it is the highest-value
assertion in the file. `test_C10` shows it firing against the real second venue.

### The four clone targets, checked three ways each

`code.length` (cheap), `extcodehash` against `type(X).runtimeCode` (identity),
and a raw staticcall whose **returndata length** is checked (behaviour). The
identity check is the one that matters: **the hooked Portal's own F-5 fix closed
the length-0 case and nothing else.** `LockerImpostor` and `SplitterImpostor` in
the test file have code, answer `portal()` with 32 bytes, and pass every check
except identity — `test_C17` and `test_C18` assert both weaker checks passing on
them in the same run.

`type(X).runtimeCode` is legal for all four only because none of them has an
immutable, and none has one deliberately: they are clone targets. If a future
edit adds one, the script stops compiling, which is the right way to find out.

### 🔴 The eleventh permanent value, and it is not a constructor argument

**`ArgusV4DevBuy` is an external library reached by DELEGATECALL, so the code at
its address runs with the Portal's storage, the Portal's balance, the Portal's
`msg.sender` and the Portal's reentrancy slot.** The linker writes its address
into the Portal's runtime as a `PUSH20` at each call site. No constructor takes
it, no getter returns it, and until `P13` the ten-argument list above said
nothing about it at all.

**Measured, before the guard existed:** the full 73-test deploy rehearsal ran
**green** under

```bash
--libraries src/libraries/ArgusV4DevBuy.sol:ArgusV4DevBuy:0x00000000000000000000000000000000DeaDBeef
```

and the control that the flag was not simply ignored is that the same decoy
turned **27 of the 30 dev-buy tests red**. So the script would have accepted a
Portal wired, permanently, to arbitrary code on its most dangerous path.

`P13` is `_assertDevBuyLibrary(address(ArgusV4DevBuy))`, in the **preflight** —
the last moment at which a wrong `--libraries` costs nothing, because a
postflight fires when the Portal already exists and is already wired.

**It is an identity check, not a length check**, for the same reason the four
clone targets are: a wrong-but-*real* contract passes `code.length > 0`, and the
failure that lets through is not "the dev buy does nothing", it is "an address
somebody else chose executes inside the Portal". One wrinkle the clone targets do
not have: **a public library rewrites its own first 21 bytes at deploy time.**
The runtime begins `PUSH20 <its own address>` followed by the `ADDRESS EQ` guard
that makes a plain CALL revert and a DELEGATECALL pass, and the compiler leaves
those twenty bytes **zero** in `type(ArgusV4DevBuy).runtimeCode`. The guard
splices the candidate's own address into the placeholder before hashing, which is
stronger than skipping the prologue: it also requires the deployed guard to name
the address it is deployed at, so a library relocated by a raw code copy fails.

**What it does not catch, stated plainly.** It checks the address *this script* is
linked against. It does not disassemble the deployed Portal and read the `PUSH20`
back out. The two are equal because `forge` resolves every link reference in one
build from one `--libraries` map and the Portal is created from creation code
embedded in the script itself — a property of the linker, not something asserted.
A Portal deployed by some other program is outside it. It also says nothing about
whether the library's source is *correct*; `tools/v4-portal/mutate-hooked-devbuy.mjs`
speaks to that.

Both arms are in `test/unit/DeployHookedDevBuyLibrary.t.sol`, which is a **unit**
file on purpose: `make verify` does not run fork tests, and a guard that only goes
red where nobody looks is the same defect in a new place. `L1` accepts the real
library; `L2` refuses the measured codeless decoy; `L3` refuses a real contract
that is not this library; `L4` refuses the library's own bytes at another address;
`L6`/`L7` drive the whole preflight to show the guard is **wired in** rather than
merely present. `MP13` and `MP14` in `tools/v4-hooked-deploy/mutants.json` delete
the call site and the identity half respectively.

---

## 3. 🔴 `treasuryBps`: the exact value, not the range

`DEPLOY_V4.md` §2.1 makes this a hard requirement on this script, and the
independent verify of the ceiling widening was blunter: **until this script
ships, the widened bound's stated mitigation does not exist.** The bound was
`[1, 1000]` and is now `[1, 3000]`, because 10% is the floor and 30% is live —
and widening it cost real typo coverage. `3000` is one keystroke from `1000` and
takes three times the protocol's intended share of every token the Portal ever
launches, permanently, with no setter.

**A range check cannot distinguish an intended 3000 from a mistyped one. Only a
script that was told which number was meant can.**

```solidity
uint16 internal constant INTENDED_TREASURY_BPS = 1_000;   // reviewed as source
...
require(c.treasuryBps == INTENDED_TREASURY_BPS,
        "treasuryBps is not the value this deploy was reviewed for");
```

It **refuses**; it does not warn. Three layers, and they fail differently:

1. **`_checkBps`** bounds the value to `3000` *before* the `uint16` cast. `65537`
   casts to `1`, which the constructor **accepts** — a Portal paying its treasury
   one basis point forever with every on-chain bound satisfied. Checking the
   semantic bound before the cast is the truncation guard. (`test_B12`)
2. **The preflight** asserts the exact reviewed value before any broadcast.
   `test_B11` runs it against `1`, `999`, `1001`, `2000` and `3000` — every one
   legal to the constructor — and includes the positive control in the same test.
   `test_B16` measures the deployer's nonce and shows a refused preflight creates
   no contract.
3. **The postflight** asserts it twice off the deployed Portal: against the
   config (a Portal that did not take what it was handed) and against the
   constant (a run whose config was wrong in a way the preflight would have had
   to be bypassed to reach — `--skip-simulation` and `--resume` are exactly that).

Mutants `MP10`, `MQ9` and `MQ10` delete one layer each and show a bad deploy
passing. Changing the number is a source change in a commit somebody reads.

---

## 4. 🔴 The registry decision, settled and written down

**Does the hooked Portal share the hookless line's `ArgusV4LaunchConfig`?
No file on any branch recorded an answer. It does not: it gets its own.**

It matters because this Portal refuses a launch whenever the token and the
slider disagree about whether the launch pays holders — **both** directions,
F-1 at `:692` and F-11 at `:736`:

```
dividendBps != 0  with no tracker   -> InvalidConfig
dividendBps == 0  WITH a tracker    -> InvalidConfig
```

and whether a tracker is cloned is decided by one thing: what
`configFor(msg.sender)` says. The registry **persists by design** — its own
header says "a creator who launches twice and changes nothing gets the same
reward mode both times."

| choice | day one |
|---|---|
| **shared** | every creator who *ever* called `setConfig(QUOTE)` or `setConfig(IN_KIND)` on the hookless line arrives already carrying it. Their first hooked launch at `dividendBps == 0` — the natural default — **reverts**, with a bare `InvalidConfig()` that names nothing. F-11 path A firing on an entire pre-existing population. |
| **own** (chosen) | population zero. Every creator reads `RewardMode.NONE`, so `dividendBps == 0` works by default and `dividendBps != 0` reverts until the creator makes the one `setConfig` transaction `DEPLOY_V4.md` §8.1 already requires. |

The failure moves from *"an existing user is broken by a state they cannot see"*
to *"a new user has not done step one yet"*, which is the failure the runbook is
written for.

**`test_R2` builds the shared world and measures it** — it is a measurement, not
an argument. `test_R1` and `test_R3` measure both sides of the chosen world.

**How it is enforced, and what the assertion can and cannot add.** The
enforcement is structural and it is in `_deploy`: `new ArgusV4LaunchConfig()`,
with no environment variable and no reuse path anywhere in the file. A registry
cannot be handed to this script. 🔴 **Population-zero is not verifiable on
chain** — `ArgusV4LaunchConfig` has no enumeration, `configOf` is a bare mapping,
so nothing can ask it how many creators it carries. `_assertOwnRegistry` samples
the two addresses a handed-over registry would most likely already carry and is
labelled a smoke check; it is what would notice if an env surface were ever
added. Mutant `MR1` deletes it.

---

## 5. The mining procedure, and its failure proof

### The procedure

```
splitter = portal.predictSplitter(creator, tokenSalt)
initHash = portal.hookInitCodeHash(splitter, taxBps)
find hookSalt such that
  CREATE2(portal, portal.hookCreate2Salt(creator, hookSalt), initHash)
  has low 14 bits == 0x2044
```

**The init-code hash is asked of the Portal, never rebuilt.** `ArgusV4HookedPortal`
states the reason: "A miner that rebuilt this init code itself would be mining
against its own copy of the hook's constructor arguments, and would produce a
salt this Portal rejects for a reason no error message could explain." There is
no cached hash and no hardcoded salt anywhere in the script — `test_E5` proves
it by mining against two Portals with *different* hook init code and requiring
the two answers to differ.

The search loop computes the CREATE2 preimage locally, because 16,384 external
calls do not finish inside one call's gas. That makes it a reimplementation of
the thing under test, so **it is bracketed on both sides**: before the loop the
salt formula is probed against `hookCreate2Salt` on the deployed Portal
(`test_C27` shows that probe firing); after it, every caller hands the winner
back to `predictHook` and requires agreement, and the rehearsal then *launches*
against the answer.

`0x2044` is an **exact 14-bit equality, not a subset test**, because Uniswap's
`Hooks.validateHookPermissions` compares all fourteen flags with `!=`. It is
written as a literal in the script and checked against `ArgusV4HookFlags.REQUIRED`
in the preflight — the same discipline as `INTENDED_TREASURY_BPS`.

Measured: mean 16,384 tries; this suite's own runs land inside the bound with a
122× margin, and `test_E1` asserts the try count is non-zero and under 500,000
across six (creator, salt, tax) combinations.

### The failure proof — and *which* refusal fires

There are two refusals and **the first hides the second**:

- **`test_E3`** — an off-target salt (found by asking the Portal which salts it
  calls invalid, so the test aims at a known-bad input) reverts the launch with
  `HookDeployFailed`. That is `ArgusV4TaxHook:380` — the hook's own constructor
  asserting its address and refusing to exist — firing on the production path.
  The CREATE2 returns zero and the Portal reports it.
- **`test_E4`** — the Portal's own re-read of the mask (`:796`) has **n = 0**
  with the shipped hook, because the constructor gets there first.
  `ArgusV4HookedPortalUncheckedHookHarness` is the same Portal with the hook's
  init code replaced by one that does not self-check, and it is the only way to
  reach `HookSaltInvalid`. It is also the only thing standing between a future
  hook that stops checking itself and an untaxed pool.

`test_E2` shows a mined salt is bound to the creator, the tax **and** the token
salt — a salt is worthless for any other launch.

### The three readers of `REQUIRED`, each executed

| reader | site | how it is shown to agree |
|---|---|---|
| the hook | `ArgusV4TaxHook:239`, `:380` | `test_H1` reads `REQUIRED_FLAGS()` **and** `hookFlags()` off a hook a real launch really CREATE2'd — the second is a measurement of the deployed address, the first only a claim |
| the locker | `ArgusV4HookedLocker:310` | `test_H3` clones the implementation *this script deployed*, initializes it against an off-target hook, and gets `HookPermissionsRejected(mask)`. 🔴 **`test_H4` is the positive control and without it H3 proves nothing** — an on-target hook gets *past* the mask gate and fails at the next check, `NotPositionOwner` |
| the Portal | `ArgusV4HookedPortal:796`, `:1026` | `test_H2` probes the deployed Portal both ways and requires at least one refusal in 32 unmined salts; `_assertHookPredicate` does the same at deploy time |

`test_H5` puts all three beside the reviewed literal on one line — worth exactly
what its inputs are worth, which is why H1–H4 execute each reader first.

---

## 6. Provenance, pinned as an output of the deploy

**Arc cannot verify source.** `DEPLOYED.md` records why: arc-scan verifies
through Sourcify, and Sourcify lists Arc *testnet* (5042002) and not mainnet
(5042). So the only provenance this deployment will ever have is what the deploy
writes down.

A pool's `PoolKey` names its hook forever, and no relocation exists — twenty-one
routes were driven in `AUDIT_HOOK_PERMANENCE.md` and none works. Mining is cheap,
so re-mining is not the hazard. **The hazard is silent divergence later:** someone
recompiles months from now to verify the source, gets different creation code
because the optimizer runs or the EVM version moved, derives different hook
addresses, and concludes the wrong thing about a live deployment.

### What the deploy prints, and what re-derives it

```
hook creation code keccak256 (no constructor args)
  0xc1d86d94708c4703c70654b7adfda55a51e8dca68d55c51aca8d43a0b63dc46a
solc              0.8.24
evm_version       cancun
optimizer         true, runs=200
bound to Portal   <the address this run deployed>
```

🔴 **That hash has moved twice since this page was written and it will move
again on any edit to `ArgusV4TaxHook`, comment-only edits included** — the CBOR
metadata trailer hashes every source in the compilation unit. It was
`0xb2af4463…` over 4,417 bytes here, and before that `0xeae11c89…` over 4,019.
The value above is 4,899 bytes and is the one `test/HookCreationCodePin.t.sol`
pins; `DEPLOYED.md`'s provenance block carries the same pair, and
`test/fixtures/hook-salt-miner.json` carries salts mined against it. **Those
four move together or not at all.** If a run prints something else, read
`DEPLOYED.md` and the pin test before concluding anything about the deployment —
this page is a build report and the pin test is the thing that goes red.

Four independent things have to agree, and each check fails differently:

1. **`_assertHookProvenance`, in the script, before the run is called a success.**
   It asks the *deployed* Portal for `hookInitCodeHash(splitter, taxBps)` and
   compares it against the same hash rebuilt from `type(ArgusV4TaxHook).creationCode`
   as compiled in this run. Creation code carries the CBOR metadata trailer,
   which hashes the compiler version, the optimizer settings and every source in
   the compilation unit — so this equality also proves the two were compiled the
   same way. `test_F1` shows it firing against a Portal whose hook init code
   really is different.
2. **`test_F2` reads the settings back out of the compiler's own metadata** in
   `out/ArgusV4TaxHook.sol/ArgusV4TaxHook.json` — a different artifact, produced
   by a different program — and requires them to equal the script's constants. A
   recompilation at different settings goes red here *before* it makes a hook
   address wrong. Measured now: `0.8.24+commit.e11b9ed9`, `cancun`,
   `{enabled: true, runs: 200}`.
3. **`test_F3` requires three independently produced copies of the creation code
   to agree** — the artifact on disk, the bytes the compiler handed the test, and
   the copy embedded in a freshly deployed Portal's runtime.
4. **`tools/v4-hooked-deploy/`** carries the mutation harness that keeps 1–3 from
   becoming decoration.

🔴 **The hash is not compared against a checked-in constant, deliberately.**
Creation code hashes every source in its compilation unit, so a pinned hash
would go red on any edit to `ArgusV4TaxHook.sol` or anything it imports —
including edits that change nothing about a deployment. **What is checked in is
the settings; the hash is an output the deploy writes down.** The value above is
this tree's, at this commit.

**What the pin does not prove, stated plainly:** it does not prove the hook
source is correct, and it does not pin a hook *address* — there is no hook
address to pin. It says only that the hook this Portal will build is the hook in
this tree.

---

## 7. The mutation table — every assertion shown red

**34 cases, all `ok`.** Each deletes one assertion from the script, runs the
suite, and requires the negative control aimed at that assertion to go **red**
— a bad deploy now accepted — while a named control stays **green** in the same
run. Every case additionally requires forge's *"next call did not revert as
expected"* to appear, which distinguishes *"the bad deploy passed"* from
*"something else caught it"*.

```
node tools/v4-hooked-deploy/prove-deploy-mutants.mjs
```

| id | assertion deleted | must go RED | what happens instead |
|---|---|---|---|
| `MP1` | the chain check deleted - the script would deploy to whatever chain it is pointed at | `test_B2_preflightRefusesTheWrongChain` | no revert at all |
| `MP6` | the StateView cross-link deleted - the four pinned addresses stop being one deployment | `test_B7_preflightRefusesAStateViewNamingAnotherPoolManager` | no revert at all |
| `MP7` | the PositionManager cross-link deleted - the ONLY check on it anywhere in this repository | `test_B8_preflightRefusesAPositionManagerNamingAnotherPoolManager` | no revert at all |
| `MP8` | the zero-treasury check deleted - the Portal's own ZeroAddress fires after five contracts exist | `test_B9_preflightRefusesAZeroTreasury` | no revert at all |
| `MP9` | the deployer balance floor deleted - five orphans and no Portal | `test_B10_preflightRefusesAnUnfundedDeployer` | no revert at all |
| `MP10` | 🔴 DEPLOY_V4.md 2.1 DELETED. The EXACT-VALUE treasuryBps assertion is the ONLY mitigation the widened [1, 3000] bound has, and without it a 3000 - one keystroke from 1000 - deploys silently and permanently | `test_B11_preflightRefusesEveryLegalValueThatIsNotTheReviewedOne, test_B16_arefusedPreflightDeploysNothing` | no revert at all |
| `MP11` | the reviewed 0x2044 literal moved to 0x2045 AND its check deleted - the miner would search for a permission set no contract on this line accepts | `test_B14_theReviewedHookPermissionSetIsTheOneTheContractsUse` | no revert at all |
| `MP12` | the quote-asset decimals check deleted | `test_B15_preflightRefusesAQuoteAssetThatIsNotSixDecimals` | no revert at all |
| `MB1` | the bps truncation guard deleted - 65537 casts to 1 and the constructor accepts it | `test_B12_checkBpsRefusesEverythingAboveTheCeiling` | no revert at all |
| `MQ1` | the read-back on argument 1, poolManager deleted | `test_C1_refusesAPortalWiredToTheOtherPoolManager` | masked -> `portal.stateView() is not the pinned StateView` |
| `MQ2` | the read-back on argument 2, positionManager - SILENT on chain: the constructor checks non-zero and nothing else deleted | `test_C2_refusesAPortalWiredToTheWrongPositionManager` | no revert at all |
| `MQ3` | the read-back on argument 3, stateView deleted | `test_C3_refusesAPortalWiredToAnUnpinnedStateView` | no revert at all |
| `MQ4` | the read-back on argument 4, tokenImpl deleted | `test_C4_refusesAPortalWiredToADifferentTokenImpl` | no revert at all |
| `MQ5` | the read-back on argument 5, lockerImpl - half of the ONE permutation the compiler cannot see deleted | `test_C5_refusesTheSilentLockerSplitterSwap` | masked -> `portal.splitterImpl() is not the splitter this script deployed` |
| `MQ6` | the read-back on argument 6, splitterImpl - the other half, and an argument the hookless line does not have deleted | `test_C6_refusesAPortalWiredToADifferentSplitterImpl` | no revert at all |
| `MQ8` | the read-back on argument 8, treasury - SILENT on chain deleted | `test_C7_refusesAWrongTreasury` | no revert at all |
| `MQ9` | the read-back on argument 9a, the split the Portal took deleted | `test_C8_refusesASplitThePortalDidNotTake` | masked -> `portal.treasuryBps() is not the value this deploy was reviewed for` |
| `MQ10` | the read-back on 🔴 argument 9b, DEPLOY_V4.md 2.1's read-back half - what stands when the preflight is bypassed deleted | `test_C9_refusesAConsistentButUnreviewedSplit` | no revert at all |
| `MT1` | 🔴 the venue agreement deleted - the reward tracker would exclude an address that is not the venue, forever | `test_C10_refusesATokenWiredToTheOtherVenue` | no revert at all |
| `MT5` | the token/tracker binding deleted | `test_C11_refusesATokenBoundToATrackerThisRunDidNotDeploy` | no revert at all |
| `MT6` | the token/registry binding deleted | `test_C12_refusesATokenBoundToARegistryThisRunDidNotDeploy` | no revert at all |
| `MI1` | the tracker length check deleted | `test_C14_refusesACodelessTrackerImpl` | masked -> `trackerImpl is not this repository's ArgusV4RewardTracker` |
| `MI2` | the tracker IDENTITY check deleted - an impostor with code that answers payoutAsset() passes both weaker checks | `test_C13_refusesATrackerImpostorThatPassesBothWeakerChecks` | no revert at all |
| `MI5` | the registry IDENTITY check deleted - and this is what makes the configFor probe under it reachable | `test_C15_refusesARegistryImpostor` | masked -> `launchConfig does not answer configFor(address)` |
| `MI8` | 🔴 the locker IDENTITY check deleted - the Portal's own F-5 fix closes length-0 and nothing else | `test_C17_refusesALockerImpostorThatPassesBothWeakerChecks` | no revert at all |
| `MI11` | 🔴 the splitter IDENTITY check deleted - the argument the hookless line does not have at all | `test_C18_refusesASplitterImpostorThatPassesBothWeakerChecks` | no revert at all |
| `MD1` | the six-address distinctness check deleted - the defence in depth under every identity check | `test_C20_theDistinctnessCheckFiresAndIsOtherwiseUnreachable` | no revert at all |
| `MR1` | 🔴 THE REGISTRY FRESHNESS CHECK DELETED - the deploy decision that nothing on any branch recorded | `test_R4_theRegistryFreshnessCheckFires` | no revert at all |
| `MH1` | 🔴 the hook PROVENANCE pin deleted - the Portal could carry any build of ArgusV4TaxHook | `test_F1_theDeployedPortalCarriesThisRepositorysHookCreationCode` | no revert at all |
| `MH2` | the miner/Portal address agreement deleted | `test_C25_refusesAPortalWhoseAddressDisagreesWithTheMiner` | masked -> `the Portal's hook predicate accepted eight unmined salts: it cannot refuse` |
| `MH3` | the predicate's POSITIVE half deleted | `test_C24_refusesAPortalThatRejectsTheAddressItWasMinedFor` | no revert at all |
| `MH4` | the independent mask re-read deleted - the script would take the Portal's word for its own predicate | `test_C26_refusesAPortalThatCallsTheWrongMaskValid` | masked -> `the Portal's hook predicate accepted eight unmined salts: it cannot refuse` |
| `MH5` | the predicate's NEGATIVE half deleted - a predicate that only ever says yes | `test_C23_refusesAPortalThatAcceptsEveryUnminedSalt` | no revert at all |
| `MH6` | the miner's pre-loop salt-formula probe deleted | `test_C27_theMinerRefusesAPortalWhoseSaltFormulaItDoesNotShare` | no revert at all |

### 🔴 Seven of the thirty-four are MASKED, and that is a finding rather than a footnote

For seven cases, deleting the assertion does **not** make the bad deploy pass
silently — a **different** layer refuses it, with a different message, and the
aimed test goes red because the message changed rather than because nothing
reverted. The `what happens instead` column names the layer that survives in
each case, which is a stronger statement than the absence of a revert:

- `MQ1` — the StateView pin two lines later. (`test_C1`'s Portal *has* to be built
  on a lying StateView or the constructor refuses it, so the venue disagreement
  never gets a chance to be the tell.)
- `MQ5` — the `splitterImpl` read-back, i.e. the other half of the same swap.
- `MQ9` — `DEPLOY_V4.md` §2.1's read-back half.
- `MI1` — the tracker identity check (a codeless account's `codehash` is zero).
- `MI5` — `_configForAnswers`, **exactly as §8 predicted**: this is what makes
  that otherwise-unreachable probe reachable.
- `MH2`, `MH4` — the predicate's negative half.

The other twenty-seven produce no refusal at all when deleted. **Those are the
ones where the assertion is the only thing standing between a miswired
deployment and a green run** — including `MQ2` (`positionManager`), `MQ6`
(`splitterImpl`), `MQ8` (`treasury`), `MQ10` and `MP10` (`treasuryBps`), `MT1`
(the venue agreement), `MI8`/`MI11` (the locker and splitter identities), `MR1`
(the registry decision) and `MH1` (the hook provenance pin).

🔴 **The first guess at `MQ1`'s masking layer was wrong** — it was reasoned from
the miswiring rather than measured, and the harness said so. Every entry in the
column is now measured.

### The two instrument defects this table found in itself

- 🔴 **`MP10`'s first `mustSay` asked for the very message the mutant deletes.**
  A deletion mutant's evidence of red-for-the-right-reason is that the refusal is
  *gone*, not that the refusal's own text appeared. It reported `WEAK` on the
  single most important assertion in the file while the assertion was in fact
  perfectly load-bearing.
- 🔴 **The correction was then over-applied, and only a full run caught it.** The
  fixed `mustSay` was pushed to all 34 cases after spot-checking five, and seven
  cases went `WEAK` on the next full run — the seven that are masked. Both
  defects are the same shape: a `mustSay` that asserts what the author expected
  rather than what the instrument measures. **The lesson is the one already in
  this repository: a spot check of five is not a run of thirty-four.**
- **The harness's final `git status` check counts an unrelated tracked
  modification as a failure.** That is correct behaviour — it cannot tell a
  leaked mutation from a deliberate edit, and it should not try — so a run
  against a dirty tree reads `n-1/n`. The clean run in §9 is from the committed
  tree.

### Restore safety, proven before the first mutant

```
./tools/v4-hooked-deploy/prove-restore-safety.sh
pristine script/DeployArgusV4Hooked.s.sol 41d3ed420a7da77b
  crash  (exit 1):   RESTORED    TRAP=uncaughtException
  signal (exit 130): RESTORED    TRAP=SIGINT
  exit   (exit 7):   RESTORED    TRAP=exit
  control: an edited file compares DIFFERENT, so the three above mean something
```

Five defences, and **the mutants compile into `out-deploy-mutants/` and
`cache-deploy-mutants/`, not `out/`** — a trap cannot answer SIGKILL, and the
separate build path does not need to. `.gitignore` now carries `out-*-mutants/`
and `cache-*-mutants/` as globs; the two earlier harnesses' directories had been
sitting untracked since they were written.

---

## 8. 🔴 What a human still has to get right by hand

**This is the honest measure of whether the script did its job.** Everything
below is something no assertion in it can reach.

1. **The treasury address is the one you meant.** Immutable, takes 10% of both
   streams, and nothing on chain checks it. The script can only prove the Portal
   took the address `.env` gave it.
2. **`INTENDED_TREASURY_BPS` is the number the client agreed to.** The script
   asserts `.env` against the constant; it cannot assert the constant against
   anyone's intent. §2.1's own words: the read-back catches a script that
   asserted against the *wrong constant*, which no assertion inside that script
   can detect.
3. **The rehearsal launch.** Nothing in the deploy has launched a token, mined a
   hook or bound a locker. Run the fork suite.
4. **The front end mines the hook salt, and there is no default.** A launch with
   an unmined `hookSalt` reverts — it does not open an untaxed pool — but a front
   end that cannot mine cannot launch at all. It must call `predictSplitter`,
   `hookInitCodeHash`, `hookCreate2Salt` and `predictHook` on **this** Portal.
5. **The front end points at *this* registry.** A creator configured on the
   hookless line's `ArgusV4LaunchConfig` is **not** configured here (§4).
6. **A creator at `RewardMode.NONE` launching with `dividendBps != 0` reverts
   `DividendWithoutRewardTracker`; a configured creator launching with
   `dividendBps == 0` reverts `RewardTrackerWithoutDividend`.** Opposite causes
   needing opposite fixes - raise the dividend, or clear the reward config - and
   both now carry their own selector where both were once `InvalidConfig`, so
   the front end can say which. It still has to decode them: a named error
   nobody reads is a bare one. `test_R2` and `test_R3` assert the pairing, so
   folding the two back together turns one of them red.
7. **The treasury can receive, and is not on Arc's node-level blocklist.** Every
   payout on this line is a native call. **No fork test covers this at all** —
   Arc blocks native transfers below the EVM and neither revm nor the harness
   reproduces it.
8. **Record the provenance block (§6).** Arc cannot verify source. If it is not
   written down at deploy time it cannot be recovered.
9. **Do not use `--skip-simulation` or `--resume`.** Both route around the
   simulation, which is where every assertion in this script lives.
10. 🔴 **`INTENDED_DEV_BUY_MAX_BPS` is 2000 and nobody has chosen that number
    for this line.** It is the sharper case of item 2: the treasury share has a
    stated intent behind it and this does not. See §2's note. The script prints
    this as item 7 of its own by-hand list on every run.

### Assertions with n = 0 real defeats, disclosed rather than left green

Four assertions in the script cannot be made to fire through `postflight` on any
set the Portal will construct. Each is kept, each is reached through an exposed
half so it is shown to fire, and each is here so nobody later reports "every
assertion has been shown to fire" over a blind spot — which is exactly what
happened to the hookless script's audit, where thirteen deleted assertions
turned nothing red.

| assertion | why unreachable | reached by |
|---|---|---|
| `token.quoteAsset() == QUOTE_ASSET` and `== p.quoteAsset()` | the Portal's constructor reads `quoteAsset()` off `tokenImpl_` and refuses a mismatch, and `quoteAsset_` is itself pinned to `ArgusUnits.USDC` | `test_C21` |
| `token.poolManager() has no code` | needs a Portal whose own `poolManager` is codeless, which is refused three assertions earlier | `test_C22` |
| `_assertDistinct` (all 15 pairs) | every implementation slot above it carries an identity check, so any collision fails one of those first; the one collision they cannot see (`tokenImpl` against another slot) will not construct | `test_C20` |
| `_configForAnswers` | the registry identity check above it fires first on any registry that cannot answer | `test_C16` (discrimination), mutant `MI5` |
| `p.quoteAsset() == QUOTE_ASSET` | the Portal pins it; a Portal with a foreign quote does not exist | no control — disclosed, not claimed |

The four `_assertHookPredicate` requires and the miner's own probe have no
natural defeat either — a real Portal cannot be built that disagrees with itself
— so `test_C23`–`test_C27` mock the Portal's answers one at a time. **That is
weaker evidence than a real miswiring and is labelled as such: it proves the
script reacts correctly to each answer, not that any Portal gives them.**

---

## 9. Gate

Reproduced at base `1d4f25e` before any work, and again at HEAD.

| gate | base | HEAD |
|---|---|---|
| `forge test --no-match-path 'test/fork/*'` | 576 passed, 0 failed | **576** passed, 0 failed |
| `forge test --match-path 'test/fork/*'` | 522 passed, 0 failed | **590** passed, 0 failed (+68 new) |
| `make census` | TOTAL VIOLATIONS: 0 | TOTAL VIOLATIONS: **0** |
| `make verify` | exit 0 | **exit 0** |
| `tools/v4-hooked-deploy/prove-deploy-mutants.mjs` | — | **34/34 cases proved the assertion** |
| `tools/v4-hooked-deploy/prove-restore-safety.sh` | — | exit 0, three traps named |

No `gas: 0` / Cloudflare `edge_rate_limited` failures were seen in any fork run;
the base run was checked for them explicitly (`grep -c "gas: 0)"` = 0).

**EIP-170 headroom on the hooked Portal is unchanged at 2,819 bytes** (runtime
21,757 B, 88.53%), as it must be — nothing under `src/` was touched. Measured at
HEAD, not assumed.

The deploy script's own runtime is **123,442 bytes**, far over EIP-170. That is
expected and is how `DeployArgusV4.s.sol` already works: forge does not apply
the contract size limit to a script, and a script is executed rather than
deployed. It embeds the creation code of six contracts plus
`type(ArgusV4TaxHook).creationCode` (4,417 B at the time of this measurement,
4,899 B now — see the note in §6) for the provenance pin, and, since the
library guard below, `type(ArgusV4DevBuy).runtimeCode` as well.

### Fork parallelism

Started at `-j 4` for the base run: **522 passed, 0 failed, 64 s**, no `gas: 0`.
The clone was warm, which is the condition the brief says makes the default
fine. Later runs used `-j 2`. No rate limiting was encountered at any point.

### Two things not done, and why

- **`forge fmt` was not run**, per the constraint. The tree is ~148 diff-lines
  from fmt at base and `make verify` does not call it.
- **`src/ArgusV4HookedSplitter.sol` was not touched**, per the constraint. It is
  *referenced* — `type(ArgusV4HookedSplitter).runtimeCode` for the identity check
  — which self-updates against whatever the live rework lands, since no hash is
  hardcoded.
- **`test/fork/ArgusV4HookedLine.t.sol` was not touched.** The new suite
  deliberately does **not** inherit from `HookedLineBase`; it carries its own
  fork setup, its own orientation scan and its own miner. The cost is a
  duplicated 20-line loop, and the duplication is not silent — both loops are
  required to agree with `predictHook`, which is the only authority either has.

### One file outside the brief's scope was changed

`test/fork/AuditV4HookedPortal.t.sol:437` said "The bound is now `[1, 1000]`"
— left stale by the commit that widened it to `[1, 3000]`. It is a natspec line,
not an assertion, which is why the suite stayed green over it. Corrected in
place with the reason recorded. `src/ArgusV4HookedPortal.sol:442`'s `[1, 1000]`
is a *historical* reference and is correct as written; it was left alone.

---

## 10. An instrument defect this round produced, and the rule it earns

The suite's first full run was **33 red out of 63**, and every one of them
reported `next call did not revert as expected` about a helper.

```solidity
vm.expectRevert("...");
harness.postflight(d, _config());   // <- _config() calls harness.intendedTreasuryBps()
```

`vm.expectRevert` arms on **the next call**, and Solidity evaluates an argument
expression *before* the call it is an argument to. So the arm was consumed by
`harness.intendedTreasuryBps()`, which does not revert, and `postflight` was
never reached.

🔴 **The pass/fail split was itself the control.** The three tests that passed
were exactly the three whose config was a local variable. Nothing had to be
guessed.

This repository already had the rule one layer up — never *construct* inside an
armed `expectRevert`, recorded three times. **This is the same rule for
arguments, and it is now recorded as the fourth instance:** `test_C19` was
written with four `new` expressions inside an armed `expectRevert`, in a file
whose own helper comment warns against exactly that.

The fix is structural rather than a discipline: the script's constants are
cached into storage at `_fork()`, so no call site can make an external call by
accident.
