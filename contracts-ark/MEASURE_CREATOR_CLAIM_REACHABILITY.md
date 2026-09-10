# MEASURE — the create page's probe against the claim-only requirement

**Branch:** `measure/creator-claim-reachability`, cut from `origin/arc-chain` at
**`2bd6b05`** ("The stats bars get room to show growth"), the tip after the eight
PRs merged 2026-09-08/09 — **#32, #33, #34, #35, #36, #37, #38, #39**.

**Scope.** A measurement round. **No fix is built.** Every claim below is a read
of merged source with a file and a line, a chain read against
`https://rpc.arc-scan.org` (Arc 5042), or a `forge build --sizes` on this tree.
Where the answer is a count, the count is printed and its instrument carries a
positive control in the same run.

**Working tree at hand-off:** `src/ArgusV4HookedSplitter.sol` is byte-identical
to `2bd6b05` — `sha256 f5e5d683caa65d22e5c36da8d70c8c31b720f409ebdbeec4939304ac85348a0e`,
re-verified after the three sizing probes in §7. Only this file was added.

---

## 0. THE HEADLINE, AND ITS TWO HALVES POINT OPPOSITE WAYS

**The defect is real, permanent, and already documented.** `creator` cannot be
changed or rescued, and claim-only raises the requirement on that address from
"can accept a transfer" to "can originate a call". `REMEDIATE_CREATOR_CLAIM_ONLY.md`
§6 says this, `ArgusV4HookedSplitter.sol:1885-1894` says this, and
`test/fork/MeasureInKindStranding.t.sol:951` proves it with a positive control at
`:992`. **This round adds nothing to that.**

**What it adds is the reachability, and the reachability is the part that decides
what to do.**

🔴 **THE HARMED CLASS AND THE PROBED CLASS ARE DISJOINT BY CONSTRUCTION, so the
probe cannot detect this defect even in principle.** The `creatorWallet` field is
`readOnly` (`ark-web/app/create/page.tsx:2055`) and is forced equal to the
connected account on every account change (`:761`), because
`ArgusV4HookedPortal` records `creator: msg.sender` (`:1350`, `:1550`) and a typed
address would be a control over nothing. So the probe measures **an address that
is, by definition, signing a transaction in a browser wallet** — which is an
address that can originate a call. The address that *cannot* originate a call
arrives as `msg.sender` only from a **direct contract call to `launch`**, which
never loads this page. **Making the probe ask the harder question would not close
the gap; the population it can reach is not the population that can be harmed.**

🟢 **AND THE HARM IS PROSPECTIVE, NOT LIVE — MEASURED TWICE.**

1. **No claim-only splitter exists on chain.** All **four** `ArgusV4HookedSplitter`
   implementations recorded in `DEPLOYED.md` are the **push** build (§5).
2. **No contract has ever been a creator on this chain.** **0 of 256** distinct
   creators across **25 pads** and **408** `TokenCreated` logs hold code (§4).

**So this is a decision to take before the next Portal deploy, and it is not an
incident.** Nothing is stranded today and nothing can become stranded until a
claim-only splitter is deployed.

---

## 1. WHAT THE PROBE TESTS, AND WHERE IT LIVES

**It lives in `ark-web` and NOWHERE ELSE. There is no on-chain counterpart.**

`ark-web/app/create/page.tsx:878-942`, two reads, debounced 400 ms, deadline
8,000 ms:

| step | line | what it asks |
|---|---|---|
| 1 | `:906` | `eth_getCode(target)`. Empty ⇒ `"wallet"`, **probe stops, nothing renders** |
| 2 | `:916` | `eth_call({to: target, data: "0x"})`. Success ⇒ `"accepts"`; a **revert** ⇒ `"refuses"`; anything else ⇒ `"unknown"` |

Only `"refuses"` blocks the launch button. `"accepts"` renders an advisory
paragraph (`:2103-2110`) whose own copy says "That is the whole of what this page
can check, and it is not proof". The states are enumerated at `:707`.

**So the question the probe answers is: does empty calldata to this address
revert?** That is a proxy for "does it have a `receive()` or a payable
`fallback()`" — i.e. **can it accept a transfer**. It is the push-model
requirement, exactly, and the page's own comment at `:2027-2036` already says so.

**On chain: nothing.** Counted, with a control:

```
$ grep -nE "tx\.origin|extcodesize|code\.length|isContract" \
    src/ArgusV4HookedPortal.sol src/ArgusV4HookedSplitter.sol \
    src/ArgusV4HookedLocker.sol src/ArgusV4TaxHook.sol
```

Five hits, **none of them on `msg.sender`**: `:711-712` check the three *impls*
are not codeless, `:1103` and `:1885` are the anti-grief check that the
*predicted clone address* is empty. **Zero `tx.origin`. Zero code-size check on
the launching account.** POSITIVE CONTROL, same grep across all of `src/`: it
finds `ArgusDividendTracker.sol:957` and `ArgusV4RewardTracker.sol:782`
(`if (user.code.length == 0) revert NotAContract()`), so the instrument detects a
`msg.sender`-shaped code check where one exists.

🔴 **AND THE HOOKED LINE IS 100% CLAIM-ONLY, NOT HALF.** The create page's probe
comment (`:834-848`) describes `ArgusFeeLocker.creator` and the **LP-fee half**
of the creator's income — correct for the **v3** line and misleading here.
`ArgusV4HookedLocker` has **no `creator` and no `claim` at all** — `grep -c
"function claim\|address public creator"` returns **0** — and its whole job is
`_forward()` to the splitter (call `:407`, definition `:437`). So on the line the create page
actually launches into, **every unit of creator revenue passes through
`_accrueQuote` and nothing else.**

---

## 2. CAN `creator` BE CHANGED AFTER LAUNCH? — COUNTED

**Writes to `creator` across `src/`: FOUR, in three contracts, all in an
initializer or constructor.**

```
src/ArgusV4HookedSplitter.sol:688      creator = cfg.creator;     ← initialize()
src/ArgusFeeLocker.sol:226             creator = creator_;        ← v3 line
src/ArgusV4FeeLocker.sol:388           creator = creator_;        ← v4 hookless
src/ArgusV4LaunchConfig.sol:80         mapping(address creator => …)  ← not a write
```

The splitter's one write sits behind `if (_initialized) revert AlreadyInitialized();`
(`:660-661`), so it is reachable **exactly once per clone**.

**Mutating external functions on `ArgusV4HookedSplitter`: FIVE.** `initialize`
(`:659`), `bindRange` (`:733`), `distribute` (`:799`), `unlockCallback` (`:1471`),
`claim` (`:1955`). No setter. No `owner`. No `Ownable`, `onlyOwner`,
`transferOwnership`, `upgradeTo`, `_authorizeUpgrade`, `delegatecall`,
`selfdestruct`, `setCreator`.

POSITIVE CONTROL for that grep: the same pattern across `src/` returns
**eighteen** address-pointer assignments including `ArgusPortal.sol:326-330` and
`ArgusV4HookedPortal.sol:822-826`, so it is finding assignments where they exist.

🔴 **AND THERE IS NO UPGRADE PATH ABOVE IT EITHER.** `splitterImpl` is
`address public immutable` (`ArgusV4HookedPortal.sol:355`), written once at
`:824`, cloned at `:1106`. **Every pointer on that Portal is `immutable`** — the
grep for a mutable one returns nothing but `constant PERMIT2` and five
`immutable`s. **So a splitter behaviour change can only reach chain as a new
Portal**, which is the fact `ark-web/lib/arc.ts:337-343` relies on and it holds.

**Answer: NO. One write, one chance, no route above or below it. Count = 0
post-launch mutators.**

---

## 3. IS THERE ANY RESCUE, SWEEP OR ADMIN PATH? — COUNTED, AND THE ESTATE HAS TWO
   SHAPES THIS CONTRACT DOES NOT

**On `ArgusV4HookedSplitter`: none.** Every match for
`rescue|sweep|recover|claimTo|emergency|owner` in that file is **prose in a
comment saying there is none** — `:311` "NO OWNER, NO SETTERS, NO UPGRADE",
`:510`, `:1671`, `:1690`, `:1887`.

**POSITIVE CONTROL, and it is the finding.** The identical grep across the rest of
the estate returns real functions, and a census of them is what prices the remedy:

| contract | withdrawal shape | `claimTo`? | does the beneficiary have to originate a call? |
|---|---|---|---|
| `ArgusTaxProcessor` | **`claim(address account)`** `:396` — permissionless, pays `account`, full gas | **yes** `:360` | **NO** |
| `ArgusDividendTracker` | **`claim(address user)`** `:804` — permissionless, pays `user` | **yes** `:843` | **NO** |
| `ArgusV4RewardTracker` | `claim()` `:609` + **`withdrawFor(address)`** `:601` | **yes** `:627` | **NO** (via `withdrawFor`) |
| `ArgusFeeLocker` | `claim()` `:442`, `msg.sender` only | no | yes |
| `ArgusV4FeeLocker` | `claim()` `:648`, `msg.sender` only | no | yes |
| **`ArgusV4HookedSplitter`** | **`claim()` `:1955`, `msg.sender` only** | **no** | **yes** |
| `ArgusV4HookedLocker` | *none — drops `claim` entirely* (`:111`) | n/a | n/a |

🔴 **THREE OF THE SEVEN PAYOUT CONTRACTS ON THIS ESTATE CAN ALREADY PAY A
BENEFICIARY THAT CANNOT ORIGINATE A CALL. The splitter is the one that now
REQUIRES it, and it is the only one whose named recipient is unchangeable.**
`ArgusTaxProcessor.claim(address)`'s own natspec (`:392-395`) states the purpose
in as many words: *"forwards all gas, so a contract wallet that was too expensive
for the push still gets paid here."*

**Answer: NO rescue path — and the absence is a divergence from the estate's own
established pattern, not a property of the line.**

---

## 4. THE FAILING CASE — ALREADY CONSTRUCTED, AND NOW PRICED FOR REACHABILITY

### 4.1 The construction exists and is a real call, not a cheat code

`test/fork/MeasureInKindStranding.t.sol:951` `test_F2_aReceivableContractCreatorIsNowStranded`:
`ContractLauncher` (`:55-67`) has **exactly two members** — `go(...)` which calls
`portal.launch(...)`, and `receive() external payable {}`. At `:956-957` an EOA
pranks and calls `cl.go(...)`, so **`msg.sender` at the Portal is genuinely the
contract**. It accrues, `address(cl).balance` stays 0, and no call it can
originate reaches `claim()`. The boundary control is `test_F2b` (`:992`):
`ReceivingCaller`, the same construction with an arbitrary-call entry point added,
claims out in full — so the discriminator is *"can originate a call"*, not
*"is a contract"*.

`test_C5` in `test/unit/ArgusV4HookedSplitterCreatorClaim.t.sol:466` is the unit
twin, with the sharpest control in the set: **one `ReceiveOnly` contract, two
slots, one run** — 0 as creator, `100e18` as treasury.

### 4.2 ⚠️ CORRECTION TO THE EXISTING REPORT: ONE OF ITS TWO REGRESSION ROWS IS NOT REACHABLE

`REMEDIATE_CREATOR_CLAIM_ONLY.md` §6 tabulates two regressions:
`ContractLauncher` and **`ArgusV4RewardTracker` as creator, `QUOTE`** (`test_C2`,
`:663`). The second installs the tracker with **`vm.prank(who)`** —
`_launchAs` at `:171`. A reward tracker **cannot send a transaction**, and that
test's own §B enumeration is the proof: *"no function on `ArgusV4RewardTracker`
takes a target or calldata from its caller, so the tracker can never originate a
call to a Portal"* (`:71-73`). **An address that cannot originate a call to
`claim()` also cannot originate the call to `launch()` that makes it `creator`.**

**So the regression table has ONE production-reachable row, not two.** `test_C2`
still earns its place as a *contrast* — it pins that the discriminator is not the
payout asset — but it is not an exposure.

### 4.3 The two shapes that ARE reachable

The requirement is a **conjunction over two moments**: originate `launch` at
`t=0`, originate `claim` at `t>0`. Only a contract that satisfies the first and
fails the second is exposed.

| shape | reachable? | why |
|---|---|---|
| **(a) narrow-surface launcher** — one hardcoded outbound call plus `receive()` | ✅ | `ContractLauncher` is exactly this, and it is what a launch-helper, deploy-script contract or bundler looks like. Exposed from block one. |
| **(b) authority lost after launch** — an `Ownable`/timelock executor that calls `launch`, then `renounceOwnership()`, or loses its owner key, or has its proposer role revoked | ✅ | Passes every check at launch. Under the push it kept being paid; under claim-only the income stops at the moment of renouncement, permanently. **Renouncing ownership is a routine, advertised move in this market.** |
| (c) **Safe, no module** | ❌ | A Safe originates arbitrary calls via `execTransaction` with owner signatures — no module needed. It passes both moments. It fails only if owners/threshold become unreachable, i.e. shape (b). |
| (d) **vesting wallet / plain payable receiver** (OZ `VestingWallet`, `PaymentSplitter`) | ❌ | Cannot originate `launch` either, so it can never become `creator` through this Portal. Would be the worst case if it could. |
| (e) reward tracker, dividend tracker, splitter, token | ❌ | Same reason as (d). §4.2. |

**Shape (b) is the one that matters, because it is invisible at launch time to
every check that exists or could be written.**

### 4.4 THE LIVE POPULATION — 0 of 256, WITH A CONTROL

Population from the merged census's own capture,
`tools/arc-pad-census/.out/launch-logs.json` — `TokenCreated` across all three
Portal generations' topic0s, **no address filter**, head 19,844,321. Creator is
topic2 in all three shapes. `eth_getCode` on each, `latest`, 2026-09-09:

```
TokenCreated logs:                 408
distinct pads:                      25
distinct creators:                 256

CONTROL contract 0xa36c443a…0862 (the live launch Portal): 24,324 code bytes
CONTROL eoa      0x94526a5f…6b6c (the cranker, isContract=false in
                                  .out/cranker.json):          0 code bytes
CONTROL PASSES: the instrument separates a contract from an EOA.

CREATORS WITH CODE:                  0
CREATORS WITH NO CODE:             256
COULD NOT READ:                      0
```

Script: `/private/tmp/.../scratchpad/creator-code-sweep.mjs` (scratch, not
committed — it is 40 lines over `tools/measure-joan/rpc.mjs`).

🔴 **n = 0, AND THE §2 RULE SAYS WHAT THAT MEANS HERE.** n=0 does not falsify the
defect — the defect is a property of the code, proven by two tests with controls.
**It prices it: the exposure is entirely prospective.** It also refines the
existing report's wording, which says EOA creators are *"the overwhelming
majority"*. Measured, they are **100%**, and the platform's own treasury is an
EOA too — `treasury()` on the live launch Portal is
`0x934dea9ab179de155db10519aa89a8c418c50705`, **0 code bytes**.

---

## 5. NOTHING CLAIM-ONLY IS DEPLOYED — MEASURED, NOT READ OFF A DOC

`ark-web/lib/arc.ts:364` sets `DEPLOYED_CLAIM_ONLY_PORTALS = []`, and §328-343
justifies it by naming `0xa5846F00C180c04Ad5f135b67F703a6f3eB318C3` as *"the only
`ArgusV4HookedSplitter` implementation on chain … in `DEPLOYED.md`"*.

**The conclusion is right. Both halves of the reason are wrong.**

⚠️ **It is not the only one.** `DEPLOYED.md` records **four** splitter impls —
`:332` `0xa5846F00`, `:517` `0x1bE0734c`, `:613` `0x0Bf404B3`, `:696`
`0x8557DF2c`.

⚠️ **It is not the one in use.** `cast call 0xa36c443a…0862 "splitterImpl()(address)"`
answers **`0x8557DF2c0aa88218e581cD455421D2F52a572854`** — recorded at
`DEPLOYED.md:696` and in `tools/abi-bundle.mjs:85`, not the address the comment
cites.

**So the list was correct for a reason nobody had checked. Here is the check.**
The claim-only build adds one private function and one event and no getter, so the
ABI cannot tell the two apart — but the **`Accrued` topic0** is a 32-byte constant
in the runtime and the push build has no such event.

```
Accrued(address,address,uint256)   topic0 = 0x25963a14…0af30
PayFailed(address,address,uint256) topic0 = 0x3c85755b…ff389

LOCAL artifact at 2bd6b05 (claim-only):  17,258 B   Accrued=1  PayFailed=1

0x8557DF2c…2854  (LIVE splitterImpl)     17,436 B   Accrued=0  PayFailed=1
0xa5846F00…18C3                          17,436 B   Accrued=0  PayFailed=1
0x1bE0734c…12EE                          17,436 B   Accrued=0  PayFailed=1
0x0Bf404B3…3f1C                          17,436 B   Accrued=0  PayFailed=1
```

`PayFailed=1` on every row is the control that the search is running against real
code rather than an empty string; `Accrued=1` on the local artifact is the control
that the pattern matches when present. **All four deployed impls are the push
build, and 17,436 B is the exact runtime length `CREATOR_CLAIM_ONLY.md` records
for its own pre-change parent — two independent agreements.**

⇒ **`DEPLOYED_CLAIM_ONLY_PORTALS = []` is correct today and the front end's
"failed delivery" copy is the right reading of every balance a user can currently
see.** The comment's *reason* should be replaced with this measurement.

---

## 6. `_pushToken` — DEAD, ON PURPOSE, IN TWO DELIBERATE STEPS, AND FREE

**Not an accident, and not a leg the claim-only change disconnected.**

Call-site count per revision of `src/ArgusV4HookedSplitter.sol`, every one an
ancestor of `arc-chain` (verified with `git merge-base --is-ancestor`):

| commit | date | `_pushToken` call sites | what happened |
|---|---|---|---|
| `7dbed1b` | 09-06 | **2** — `_pushToken(treasury, forTreasury)` `:481`, `_pushToken(creator, forCreator)` `:482` | the line as first written |
| `3ab6929` | 09-06 | **1** | *"The slider allocates value, and each bucket is paid in ONE currency"* — the creator becomes quote-only; the **creator** call site is deleted |
| `4fc1ffc` | 09-08 | **1** — `_pushToken(treasury, c.token18 - tn)` `:1039` | unchanged |
| `daaa586` | 09-08 | **0** | *"The treasury is paid in USDC now, and never in the launched token."* Its own body: **"`_pushToken(treasury, ...)` is gone."** |
| `c107393` | 09-09 | **0** | the claim-only merge — **did not touch this** |

**Consequence, today.** `claimableToken18` (`:522`) is written in exactly one
place, `_pushToken`'s failure branch (`:1915`), and `_pushToken` is `private` with
zero callers — **so that mapping is provably always zero and `claim()`'s second
branch (`:1971-1976`) is unreachable, not rare.** `accountedToken18` is *not*
dead: it carries **parked principal** (`:818`, `:1821`), an unrelated
mechanism. The token pot's named slot is the **burn**, sent straight to
`0x…dEaD` by `_allocate` (`:1618`), which is why no creator token leg exists.

🟢 **AND KEEPING IT COSTS NOTHING. MEASURED: deleting `_pushToken` outright moves
the runtime by ZERO BYTES** — 17,258 → 17,258. The optimiser already strips it.
So `ark-web/lib/fees.ts:299-315` — *"KEPT AND READ ANYWAY, not deleted … the cost
of reading a mapping that answers zero is one word"* — is correct on chain as well
as in the front end, and there is **no size argument for removing it**.

⚠️ **ONE CORRECTION.** The merge commit `c107393`'s own body says the token pot's
named slot is the burn *"so `_pushToken(creator, ...)` does not exist **and never
has**"*. It existed, at `7dbed1b:482`, three days earlier. The **present-tense**
half is right and load-bearing; the historical half is false.

**Verdict: intended and dead. Leave it. Recommend one line of natspec on `:1908`
naming it as retained-for-a-future-caller, so the next reader does not re-derive
this.**

---

## 7. WAS THIS REACHABLE BEFORE CLAIM-ONLY?

**Yes — but over a class the probe already caught. Claim-only extends the trap to
the class the probe explicitly clears.** That is the precise statement, and it is
what makes this "an old exposure made worse" rather than a new one.

Under the push (`_pushQuote`, `:1832-1843`): a **100,000 gas** stipended value
call (`PUSH_GAS_STIPEND`, `:332`), parking to `claimableQuote6` on failure and
never reverting.

| creator address | push | claim-only | probe verdict |
|---|---|---|---|
| EOA | paid | claims out | `"wallet"` — nothing renders |
| contract, `receive()`, can originate calls | paid | claims out | `"accepts"` |
| **contract, `receive()`, CANNOT originate calls** | **PAID IN FULL** | **STRANDED FOREVER** | **`"accepts"` — cleared** |
| contract, `receive()` costs > 100k gas, cannot call | stranded | stranded | `"accepts"` — cleared (a 21k-gas `eth_call` with no value does not price a 100k stipend) |
| contract, reverts on receipt | stranded | stranded | **`"refuses"` — blocked** |

**Row 3 is the regression and it is the only one.** Row 4 is the pre-existing
exposure, and the probe never caught it either — so the pre-claim-only trap was
real but its population was bounded by *"the push actually failed"*, which is a
visible, self-announcing state (`PayFailed`) with a `claimableQuote6` balance a
user could see and ask about. **After claim-only the trapped set is every
contract creator that cannot originate a call, including one that passes every
check, and it announces itself as `Accrued` — the event that means "healthy".**

⚠️ **Separately, and NOT changed by claim-only: the Arc native blocklist.** A
blocklisted creator fails the push (parks) and fails `claim()`
(`msg.sender.call{value:}` at `:1966` reverts `TransferFailed`) on **both**
builds. This is old and unchanged — but it is the case `claimTo` exists for on
`ArgusTaxProcessor:360`, `ArgusDividendTracker:843` and
`ArgusV4RewardTracker:627`, and **the splitter is the only payout contract on the
estate with no such exit.** A blocklisted address can still sign.

---

## 8. THE REMEDY, PROPOSED AND PRICED — NOT BUILT

### 8.1 First, the byte budget, because the brief's number is the wrong contract

⚠️ **THE ~6,982 SPARE IS THE PORTAL'S, NOT THE SPLITTER'S, AND THE REMEDY LANDS
ON THE SPLITTER.** Measured on `2bd6b05`, `forge build --sizes`:

| contract | runtime | EIP-170 margin |
|---|---|---|
| `ArgusV4HookedPortal` | 17,594 | **6,982** ← the brief's figure |
| `ArgusV4HookedSplitter` | 17,258 | **7,318** |

🔴 **AND `CREATOR_CLAIM_ONLY.md`'S OWN "6,988 B of headroom" IS THE SPLITTER'S,
SIX BYTES FROM THE PORTAL'S 6,982 AND EASY TO CONFLATE.** It was measured at
runtime 17,588 (24,576 − 17,588 = 6,988). Today's splitter is **17,258** — 330 B
smaller — because `daaa586` removed `_postTreasury` and the last `_pushToken` call
**after** that figure was recorded. **The claim-only report's size line is stale;
the splitter has 7,318 B, not 6,988 B.**

### 8.2 The options the existing report lists, and the one it misses

`REMEDIATE_CREATOR_CLAIM_ONLY.md` §6 offers four: ship as is; refuse the launch on
chain; keep the push and add the claim beside it; add a rescue path/setter. **The
third is rejected there because it "gives up the two properties §4 measures". It
gives up only one of them, and that is the whole opening.**

`ArgusV4HookedSplitter.sol:1861-1881` names the two properties claim-only bought:

1. **The creator's money stops moving on a stranger's crank.**
2. **The crank stops handing untrusted code a 100,000-gas window inside
   `distribute()`** — between the `sqrtPriceX96` snapshot in `_readPool` and the
   `_deliverPrincipal` that sizes the liquidity add against it. **Measured, not
   reasoned:** a full v4 `unlock`/`swap`/`settle` round trip costs 79,679 gas,
   fits in the stipend, and moves the pool price
   (`test/fork/MeasureStipendWindow.t.sol`).

🔴 **PROPERTY 2 IS THE SECURITY PROPERTY AND IT DOES NOT DEPEND ON WHO CALLS THE
WITHDRAWAL. IT DEPENDS ON THE VALUE CALL NOT HAPPENING INSIDE `distribute()`.**
A withdrawal function is its own transaction, outside the reentrancy guard's
crank path and after every price snapshot has been consumed. **So a
permissionless withdrawal keeps property 2 in full and costs only property 1 —
and property 1 is a preference about scheduling, not a defence.**

### 8.3 RECOMMENDED — `claim(address account)`, permissionless, full gas, reverting

Exactly `ArgusTaxProcessor.claim(address)` (`:396`) and
`ArgusDividendTracker.claim(address)` (`:804`), which have carried this shape on
this estate since before the v4 line existed. Pay `account`, not `msg.sender`;
forward all gas; revert on failure, because a caller who asked for a specific
payout is entitled to learn it did not arrive.

**What it fixes.** Row 3 of §7 and shapes (a) and (b) of §4.3 — anyone, including
the keeper that already cranks `distribute()`, can settle a stranded creator. It
does **not** fix the Arc blocklist row; that needs `claimTo`, and `claimTo` cannot
help an address that cannot call, so the two are complements, not alternatives.

**What it gives back.** Property 1 only, and only for the *withdrawal*: the
**crank** still never touches creator code, which is what §4 of the claim-only
report actually measured. Say so plainly rather than claiming the change is free.

**Priced, on this tree, three probes, source restored and re-hashed after each:**

| variant | splitter runtime | Δ | margin | Portal Δ |
|---|---|---|---|---|
| baseline `2bd6b05` | 17,258 | — | 7,318 | — |
| **(A) `claim(address)` REPLACES `claim()`** | **17,352** | **+94** | 7,224 | **0** |
| (B) `claimFor(address)` ADDED beside `claim()` | 17,832 | +574 | 6,744 | **0** |
| delete the dead `_pushToken` | 17,258 | **0** | 7,318 | 0 |

**Size does not bind, by a factor of 77 on variant (A).** `forge build --sizes`
with `--skip test/**` was used for (A) because it is an ABI break that fails nine
call sites in `ArgusV4HookedSplitterCreatorClaim.t.sol`; the **same** src-only
build reproduces the baseline at 17,258, so the comparison is like-for-like.

**Prefer (A).** It is 480 B cheaper, and it leaves one withdrawal function rather
than two that differ in a way a reader must infer. The ABI break costs **one line**
in the front end: `ark-web/components/FeeClaimCard.tsx:117` becomes
`"function claim(address) returns (uint256 amountUsdc6, uint256 amount18)"`, and
that file **already carries a `claim(address)` entry at `:61`** for the v3
processor and already branches per line, so the card's shape does not change.

**Portal bytes: zero, in every variant.** But the Portal **must still be
redeployed** — `splitterImpl` is `immutable` (`:355`) — so the deploy cost is a
Portal deploy either way, at unchanged 17,594 B / 6,982 B margin.

### 8.4 Rejected, with reasons

| option | why not |
|---|---|
| **`claimTo(address)` alone** | Still requires the creator to originate a call. It fixes the blocklist row and **not one row of §4.3**. Add it *beside* (A) if the blocklist is in scope; never instead. |
| **Refuse a contract `msg.sender` at launch** | "Can originate a call" is not observable from `EXTCODESIZE`. `msg.sender == tx.origin` would refuse every Safe and smart account — a class that works today and is 100% of the *contract* creators anyone would want. Also unenforceable: 0 of 256 live creators are contracts, so it would gate a population of zero while breaking a future one. |
| **A `setCreator` or a sweep** | `ArgusTaxProcessor.sol:353-357` already ruled on this in writing: *"a settable payout destination … would hand whoever holds that power the entire fee stream."* Do not reopen it. |
| **Revert to the push** | Gives back the 79,679-gas measured price-manipulation window inside `distribute()`. Property 2 is worth keeping. |
| **Ship as is** | Defensible *today* — n=0, nothing deployed — and it becomes indefensible the moment shape (b) happens, because there is no patch. The cost of (A) is 94 bytes. |

### 8.5 Front-end items, no contract bytes

1. **`ark-web/app/create/page.tsx:2027-2036`** already flags the probe as
   insufficient. Add that it is also **unreachable** for the harmed class (§0), so
   nobody spends a round trying to strengthen it.
2. **`ark-web/lib/arc.ts:328-343`** — replace the "only implementation on chain"
   reason with §5's `Accrued`-topic measurement. **Keep the empty list.**
3. **`ark-web/app/create/page.tsx:834-848`** — the probe's docstring describes the
   **v3** `ArgusFeeLocker` and its "LP-fee half". On this line it is **all** of the
   creator's revenue (§1).
4. `ArgusV4HookedSplitter.sol:1908` — one natspec line marking `_pushToken`
   retained-not-forgotten, and that it costs 0 bytes (§6).

---

## 9. WHAT THIS ROUND DID NOT DO

- **Built nothing.** No source change survives this branch; §7's probes were
  reverted and the file re-hashed.
- **Ran no test suite.** The three probes were `forge build` only. The claim that
  variant (A) breaks nine test call sites is the compiler's, quoted; the claim
  that it is otherwise correct is **untested and must not be treated as
  measured**.
- **Deployed nothing, signed nothing, broadcast nothing.** All chain reads were
  `eth_getCode`, `eth_call` and `eth_getLogs` against
  `https://rpc.arc-scan.org`.
- **Did not price the gas of variant (A).** It should be cheaper than `claim()`
  by one `CALLER` and dearer by one calldata word; nobody measured it.
- **Did not measure whether any live creator EOA has since gained code**
  (EIP-7702 delegation). A delegated EOA can still sign, so it cannot land in row
  3 — but it *can* make the probe read `"refuses"` on an address that is
  perfectly payable, which is a false-positive direction worth one probe later.
