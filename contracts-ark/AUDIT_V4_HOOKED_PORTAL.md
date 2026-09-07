# `ArgusV4HookedPortal` — independent adversarial audit

**Target:** `contracts-ark/src/ArgusV4HookedPortal.sol` at `feat/v4-hooked-line` **`7dbed1b`**
(`iRedFox/ArgusPad`), audited on branch `audit/v4-hooked-portal`. Arc mainnet **5042**.

**Scope.** The Portal and nothing else. `ArgusV4TaxHook` is under a separate independent audit
against this same commit; `ArgusV4HookedSplitter` is being reworked elsewhere. Both were read only
as far as the Portal's *use* of them required, and every observation about them is labelled
out-of-scope where it appears.

**Method.** Nothing in `src/` was changed. Nothing was broadcast. One test file was added —
`test/fork/AuditV4HookedPortal.t.sol`, 22 tests, all against the live Arc v4 stack on a fork — so
that every claim below is a measurement rather than a reading. Every finding that could be
demonstrated, was.

---

## 0. THE VERDICT

> **DOES NOT BLOCK merging this branch.**
> **THREE FINDINGS BLOCK A MAINNET DEPLOY OF THIS PORTAL: F-3, F-5 and F-2 — all of them
> constructor-argument silence, none of them fixable after the transaction that deploys it.**

The Portal's *posture* is the one the frozen line established and it holds: one state-changing
external function, no owner, no pause, no upgrade, no setter, no `receive`, no `fallback`. The
per-launch mining is sound and its failure mode is an honest revert. The curve mathematics really is
a copy and not a re-derivation.

What is wrong is one level up. **This Portal takes nine constructor immutables where the frozen one
takes seven, and the two it gained are the two the frozen one deliberately refused to have.** The
frozen Portal writes `ArgusUnits.USDC` as a compile-time constant at all five of its sites; this one
takes the quote asset as a deploy-time argument checked only for non-zero. And where the frozen line
has one clone implementation to get right, this one has three — none of which is checked for having
any code at all. Both miswirings produce a launch that succeeds, passes every one of the Portal's own
post-conditions, and is permanent.

---

## 1. BASELINES — REPRODUCED BEFORE ANYTHING WAS TRUSTED

Every figure the build reports was re-run on this machine at `7dbed1b` before a single finding was
written. **All of them reproduce.**

| claim | reproduced | evidence |
|---|---|---|
| unit **569 passed, 0 failed** | ✅ 569 / 0, 39 suites, exit 0 | `forge test --no-match-path 'test/fork/*'` |
| fork **447 passed, 0 failed** | ✅ 447 / 0, 92 suites, exit 0 | `ARC_RPC_URL=https://rpc.arc-scan.org forge test --match-path 'test/fork/*'` |
| census **TOTAL VIOLATIONS: 0** | ✅ 0, pins 14 / 27 hold, exit 0 | `make census` |
| **`make verify` exit 0** | ✅ exit 0 | `make verify` |
| mutants **24/24** | ✅ 24/24, tree pristine, exit 0 | `node tools/hooked-line/prove-hooked-mutants.mjs` |
| restore-safety **3/3 traps** | ✅ crash / SIGINT / exit all RESTORED, correct trap asserted each time, negative control fires | `tools/hooked-line/prove-restore-safety.sh` |
| hooked `launch()` **2,397,761 gas** | ✅ **2,397,761** | `HookedMeasureTest.test_MEASURE_2` |
| unhooked `launch()` **1,158,996 gas** | ✅ **1,158,996** | same run, frozen Portal beside it |
| hook CREATE2 alone **704,367 gas** | ✅ **704,367** | same test |
| Arc block gas limit **30,000,000** | ✅ **30,000,000**, read live | `eth_getBlockByNumber("latest")`, block 19,508,804, chain id `0x13b2` = 5042 |

**A launch fits in a block with room to spare: 2,397,761 / 30,000,000 = 8.0%.** The hooked launch
costs **2.07×** the unhooked one and the delta is 1,238,765 gas, of which 704,367 is the hook's own
CREATE2. Nothing here is close to a block limit.

**After adding this audit's test file:** unit **569**, fork **469** (447 + 22), `make verify` exit 0,
census 0 violations. No pre-existing test moved.

### 1.1 The byte-identity claim — CONFIRMED, with a firing control

The claim that all ten pre-existing contracts are byte-identical to a clean `origin/arc-chain` build
is the one that cannot be undone if wrong, so it was measured rather than argued.

`origin/arc-chain` is `637207a`, **the direct parent of `7dbed1b`**. The branch is exactly one
commit, and its source diff is purely additive: four new `src/` files, **zero lines changed in any
pre-existing source**, one `Makefile` change (the two census pins).

A separate `git worktree` was checked out at `origin/arc-chain`, given its own `out/` and `cache/`,
and built independently. Comparing **creation bytecode, deployed bytecode and the solc metadata
object** for all ten:

```
ArgusDividendTracker  ArgusFeeLocker  ArgusPortal  ArgusTaxProcessor  ArgusTaxToken
ArgusV4FeeLocker  ArgusV4LaunchConfig  ArgusV4LaunchToken  ArgusV4Portal  ArgusV4RewardTracker
                                                        ALL TEN: IDENTICAL
```

**Positive control:** appending one comment line to `ArgusV4Portal.sol` in the baseline worktree and
rebuilding moved its deployed bytecode `d79193a76e1b4e44 → 82ea7191cc4b681d`. The comparison can see
a difference, so the ten identicals mean something. The control was reverted and the worktree
restored.

---

## 2. THE POSTURE, AGAINST THE FROZEN PORTAL'S STANDARD

`ArgusV4Portal`'s header (`:172-176`) reads *"no owner, no pause, no upgrade, no fee switch"*; its
`launch()` (`:570`) carries no access control; it has **7** `public immutable`s and no setters.

**This Portal's posture is the same, and it is structural rather than promised.** Measured by
enumerating every function in the source:

| | count | detail |
|---|---|---|
| `external`/`public` **state-changing** | **1** | `launch` only |
| `external`/`public` **view** | 8 | `hookInitCodeHash` `hookCreate2Salt` `predictSplitter` `predictHook` `predictToken` `poolIdFor` `totalFeeBpsOf` `tokenCount` `getTokens` |
| owner / governance / admin | **0** | no `Ownable`, no `owner`, no role |
| pause / upgrade / proxy / `delegatecall` / `selfdestruct` | **0** | none present |
| setters of any kind | **0** | every immutable is written once, in the constructor |
| `receive` / `fallback` | **0** | deliberate; `test_E5` proves the Portal refuses native value |
| `public immutable` | **9** | +2 over the frozen line — see F-3 |

`test_E4` probes eight authority selectors (`owner()`, `setTreasury`, `setTreasuryBps`, `pause`,
`unpause`, `upgradeTo`, `transferOwnership`, `renounceOwnership`); **all eight fail to dispatch**,
and the control — `tokenCount()` through the same probe — returns a word, so the probe can see a
function that exists.

**It has not acquired an owner, a switch, or a mutable path.** It has acquired **two extra permanent
inputs**, which is a different and, on this line, a worse thing: an owner is at least visible in the
ABI and can be renounced. A constructor argument is invisible after the transaction that sets it.

---

## 3. FINDINGS, RANKED

| # | severity | finding | blocks deploy? |
|---|---|---|---|
| **F-3** | **HIGH** | `quoteAsset` moved from a compile-time constant to an unverified deploy-time immutable, and a miswiring is *perfectly* silent — the opening tick is identical | **YES** |
| **F-5** | **HIGH** | `tokenImpl` / `lockerImpl` / `splitterImpl` are never checked for code; a clone of an empty address swallows every call and the launch completes green | **YES** |
| **F-2** | **MEDIUM** | `treasuryBps` accepts `0` and `10000`; the flat 10/90 spec is nowhere enforced, and both ends are permanent | **YES** |
| **F-1** | **MEDIUM** | The Portal sells a `dividendBps` it could prove is unpayable, and `FeeConfigured` advertises it as permanent | no — but the front end must close it |
| **F-10** | **MEDIUM** | **3 of the Portal's 18 named refusals are exercised by the build's own tests.** The four position-verification checks — this line's only proof the position landed behind *this* hook — have never been shown to fire | no |
| **F-7** | **LOW** | H-4 says the curve maths is duplicated "verbatim, comments included". The bodies are verbatim; **the comments are not**, and the parity test covers 2 of the 3 copied functions | no |
| **F-8** | **LOW** | The Portal embeds the hook's creation code and sits at **86.3% of EIP-170** | no |
| **F-9** | **LOW** | The mining ceiling a front end needs is not stated, and the spike's "worst case 57,198" is a sample max, not a bound — this audit measured **114,482** | no |
| **F-4** | **LOW** | `MAX_SALT_TRIES` and `LaunchGriefed` are inert on the launch path; a repeated salt surfaces as OpenZeppelin's `FailedDeployment` | no |
| **F-6** | **INFO** | `HookSaltInvalid` is unreachable with the shipped hook — `n = 0` | no |

---

### F-3 — HIGH. `quoteAsset` became a deploy-time immutable, and getting it wrong is invisible

**The frozen Portal cannot have this bug.** It writes `ArgusUnits.USDC` (`0x3600…0000`) directly at
`ArgusV4Portal.sol:651`, `:653`, `:712`, `:749` and `:986`. There is no argument to get wrong, and
its constructor takes seven values, none of them a quote asset.

**This Portal takes it as constructor argument 7 of 9 and validates only `!= address(0)`.** Nothing
relates it to the PoolManager, to the token implementation's own `quoteAsset` immutable, to the
6-decimal assumption baked into `startFdvUsdc6`, or to anything else.

**Measured (`test_F3_aWrongQuoteAssetLaunchesCleanly`).** A Portal constructed with an 18-decimal
mock ERC-20 as `quoteAsset`:

- deploys — the constructor accepts it;
- **launches** — token, hook, locker and splitter all deploy, the pool opens, the curve mints;
- passes **every** post-condition the Portal makes of itself: `NotSingleSided` does not fire,
  `SeedFailed` does not fire, `SupplyNotAnchored` does not fire, `_verifyPosition` passes all four of
  its checks;
- the splitter's `quoteAsset()` reports the wrong asset, self-consistently, because the Portal fed it
  the same wrong value;
- the hook's `beforeInitialize` quote-in-pair check **passes**, because the Portal fed the hook the
  same wrong value too.

🔴 **AND THIS AUDIT'S OWN HYPOTHESIS ABOUT IT WAS WRONG, WHICH MAKES THE FINDING WORSE.** The first
version of the test asserted the miswired launch would price 1e12 off, and **its own control refuted
that**: `_sqrtPriceX96FromFdv` is a function of `supply` and `startFdvUsdc6` only — the quote asset's
decimals never enter it — so the miswired Portal opens at **exactly the same tick** as the correct
one. `assertEq(L.tickStart, good.tickStart)` now passes, as an assertion.

So there is **no on-chain quantity that differs**. The pool is priced at an identical ratio against
an asset worth a different amount per unit, and the only witness anywhere is which address sits in
the `PoolKey`. The test now asserts that the two PoolIds differ and that the two Portals name
different quote assets — the two facts that *are* observable — and nothing else is.

**Why it matters more here than on the frozen line.** Everything this Portal launches is permanent
per token: no setter on the hook, no setter on the splitter, no setter on the locker, no setter here.
A Portal deployed against the wrong quote is not a bad transaction, it is a bad *line*, and every
token it ever launches inherits it.

**Closing it costs one line**, and the frozen Portal already shows the shape:
`if (quoteAsset_ != ArgusUnits.USDC) revert InvalidConfig();` — or, if the parameter must stay for a
future non-USDC line, `IERC20Metadata(quoteAsset_).decimals() == 6` plus a cross-check against
`IArgusV4LaunchToken(tokenImpl_).quoteAsset()`, which the token already stores as its own immutable.

---

### F-5 — HIGH. The three clone implementations are never checked for code

`Clones.clone` and `Clones.cloneDeterministic` carry OpenZeppelin's own warning, in the file this
Portal imports:

> *"This function does not check if `implementation` has code. A clone that points to an address
> without code cannot be initialized. Initialization calls may appear to be successful when, in
> reality, they have no effect and leave the clone uninitialized."*

The Portal checks `tokenImpl_`, `lockerImpl_` and `splitterImpl_` for `!= address(0)` and **nothing
else**. Measured: the string `code.length` appears exactly once in the whole contract (`:884`, inside
the salt grind, about a *predicted* address).

An EIP-1167 proxy pointing at an empty address has 45 bytes of code, so Solidity's `extcodesize`
check on a high-level call passes. `DELEGATECALL` to an address with no code **succeeds** and returns
empty. And every call the Portal makes into the locker and the splitter — `initialize(...)`,
`bindPosition(...)` — **returns nothing**, so there is no return value whose absence could be noticed.

**Measured (`test_F5_aCodelessLockerImplLaunchesCleanlyAndStrandsEverything`).** A Portal with
`lockerImpl = 0xDEADBEEF01` (no code):

```
launch()                                              SUCCEEDS
IERC20(token).totalSupply() == SUPPLY                 the anchor holds
positionManager.ownerOf(positionId) == locker         the position was delivered
locker.code.length                                    > 0   (the 45-byte stub)
locker.call("positionId()")                           ok = true, returndata length = 0
```

**Control (`test_F5_control`):** the same call on a real locker returns 32 bytes and decodes to the
bound position id. So the probe can tell a live locker from a dead one, and the dead one is what a
launch produced.

**The consequence is total and permanent for every token that Portal launches.** The entire supply is
minted into a v4 position owned by a proxy that cannot `collect`, cannot `forward`, and cannot do
anything at all. The LP fee stream — half the revenue this line exists to route — is unreachable
forever, by anyone.

`test_F5b` shows the same for `splitterImpl`: launch succeeds, splitter answers nothing, and every
tax the hook ever takes is delivered to a contract that cannot distribute it.

**This codebase already knows the fix.** `ArgusV4LaunchToken`'s own constructor requires its
`launchConfig` registry to *have code*, not merely to be non-zero. Three `if (x.code.length == 0)
revert` lines in this constructor close it.

---

### F-2 — MEDIUM. `treasuryBps` accepts 0 and 10000; the 10/90 spec is enforced nowhere

The specification is a flat 10/90 on both streams, `treasuryBps = 1000`, permanent at Portal deploy.

**Confirmed: there is no setter.** `treasuryBps` is `uint16 public immutable`, written once in the
constructor, and no function on this contract or on the splitter can change it. The Portal's natspec
states this and it is true.

**The only validation is `if (treasuryBps_ > ArgusConstants.BPS) revert InvalidConfig();`.** So the
legal range is `[0, 10000]` and `1000` is nowhere required, nowhere defaulted, and nowhere asserted.

**`0` is legal (`test_F2`).** Portal deploys with `treasuryBps() == 0`; a launch runs; a real trade
in both directions puts revenue in the splitter; `distribute()` pays the creator normally (the
control — money did move) and pays the treasury **exactly zero, in both currencies, forever**.

**`10000` is legal (`test_F2b`).** Portal deploys; the treasury takes **the whole** token leg; the
creator receives **zero**. `_split` computes `rest = amount - forTreasury`, which is `0`, so the
creator's entire four-way slider becomes arithmetically dead while `FeeConfigured` continues to
advertise it to every indexer.

**The repository has already written this warning down and not applied it.** `.env.example`, on the
v3 line's `ARK_PORTAL_LOCKER_TREASURY_BPS`:

> *"Bounds are checked BEFORE the uint16 cast, and that ordering is why: 65536 truncates to 0, and
> the Portal's own `> BPS` guard accepts 0 happily. **You would get a Portal whose treasury takes
> nothing, forever, with no setter and no error at any point.**"*

That is this finding, verbatim, about a different Portal, in this repo, before this branch existed.

**Fix:** `if (treasuryBps_ == 0 || treasuryBps_ > 1000) revert InvalidConfig();` — or pin it to the
constant the spec names.

---

### F-1 — MEDIUM. The Portal sells a dividend share it could prove is unpayable

**The launch-config trap was inherited, not closed.** `ArgusV4LaunchToken:315` reads the reward mode
with `try launchConfig.configFor(owner_)`, and this Portal calls the *same frozen eight-argument
seam* with `owner_ = msg.sender`. A creator who has not made a prior transaction to
`ArgusV4LaunchConfig` launches with `RewardMode.NONE` — silently, exactly as `DEPLOY_V4.md` §8.1
documents for the hookless line.

**On this line the consequence is larger, because this Portal also sells the creator a dividend
share.** `launch` validates that `creatorBps + burnBps + dividendBps + liquidityBps == 10000` and
nothing more. It never relates `dividendBps` to whether the token it just deployed has a reward
tracker.

**Measured (`test_F1`).** Creator with no config — the default state — launching at
`[creator 40%, burn 20%, dividend 30%, liquidity 10%]`:

```
cfgReg.configFor(creator).mode            == NONE          (fixture, asserted)
launch()                                     SUCCEEDS
token.rewardTracker()                     == address(0)
splitter.rewardTracker()                  == address(0)
splitter.dividendBps()                    == 3000          <- still advertised
creator's paid share after distribute()   == rest * 4000/10000   (control: the split ran)
```

The dividend bucket reaches nobody. Both legs take the splitter's `else` branch and go to liquidity.

**The Portal is structurally unable to see this** — `test_F1b` shows it holds no reference to the
registry among any of its eight addresses. But **the information is in the same transaction**: the
splitter reads `token.rewardTracker()` inside `initialize`, one call after the token is built. The
Portal could read it too and refuse `dividendBps != 0 && rewardTracker == address(0)`. **This
contract is not frozen. The constraint that forced the trap on the hookless line does not apply
here.**

**What is and is not already covered — stated precisely, because the build did more than nothing.**
`test_D4` proves the splitter does not revert in this state, and report §4.4 documents the *mode
mismatch* case (a tracker exists but in the wrong currency). Neither covers *no tracker at all beside
a nonzero advertised dividend*, and it is not one of §15's three pre-deploy decisions. The gap is not
"untested mechanism" — it is that the Portal **emits `FeeConfigured(token, hook, 100, taxBps,
treasuryBps, creatorBps, burnBps, dividendBps, liquidityBps)` as the permanent, never-amended fee
configuration of a token that will never pay a dividend**, and every indexer and front end that reads
that event will say "30% to holders".

*(Out of scope, noted in passing: the splitter's disclosure event carries reason
`DIVIDEND_ASSET_MISMATCH` in this state, which is factually the wrong reason — there is no tracker
whose asset could mismatch. That is the splitter's, which is being reworked.)*

---

### F-10 — MEDIUM. Three of eighteen refusals are exercised

The Portal declares **18** errors. Searching the whole test tree for each name, restricted to the
hooked line's own suites and excluding this audit's file:

| exercised by the build's tests | never shown to fire |
|---|---|
| `TaxTooHigh`, `InvalidAllocation`, `HookDeployFailed` | `InvalidConfig`, `TickRangeInvalid`, `PriceOutOfRange`, `LaunchGriefed`, `NotSingleSided`, `SeedFailed`, `LiquidityOverflow`, `SupplyTooLarge`, `SupplyNotAnchored`, `PoolMispriced`, `PositionPoolMismatch`, `PositionRangeMismatch`, `PositionLiquidityMismatch`, `PositionNotDelivered`, `HookSaltInvalid` |

**The frozen Portal's tests do not cover these.** They are a different contract with different
bytecode, and `V4PortalMutationCanary.t.sol` states in its own header that it does not import
`src/ArgusV4Portal.sol` — it certainly does not import this one; `grep -c HookedPortal` returns **0**.

**The four that matter most on this line are all in the unexercised column.** `_verifyPosition`'s
natspec calls itself *"THE CHECK THE LOCKER CANNOT MAKE"*, and on this line it has a job it does not
have on the frozen line: `PositionPoolMismatch` compares the full five-field key, **whose fifth field
is the hook**, so it is the only check anywhere that the position landed behind *this launch's* hook
rather than behind none or behind another. It has never been red.

**Mutation coverage says the same thing from the other side.** Of the 24 mutants, **3 edit the Portal**
(MP1 removes the tax ceiling, MP2 removes the allocation sum at both sites, MH5 removes the hook mask
re-check together with the hook's own assertion). The 15 refusals above have no mutant.

This is not a claim that any of them is wrong. It is a claim that **nothing in this repository would
notice if one of them were deleted**, on a contract whose every output is permanent.

---

### F-7 — LOW. "Verbatim, comments included" is false, and the parity test covers two of three

H-4 names three functions and says they are *"duplicated verbatim, comments included"*, held honest
by `HookedMathParityTest`.

**The bodies are genuinely verbatim.** Extracting each function from both files and comparing after
stripping comments:

| function | body identical to the frozen Portal's | comment lines frozen → copy |
|---|---|---|
| `_liquidityForWholeSupply` | **yes** | 2 → **0** |
| `_sqrtPriceX96FromFdv` | **yes** | 17 → **1** |
| `_alignToSpacing` | **yes** | 0 → 0 |

So the copy claim holds for the code and **"comments included" is false**. The 17 dropped lines are
not decoration: they record that `Math.mulDiv` **panics** rather than reverting past `2**256`, that a
test swept the input space `launch` actually admits and **found 253 pairs that reach it**, that the
first version of that test asserted the panic was unreachable and **went red**, and that the bound is
exact rather than conservative. A future editor of *this* copy is the person who needs that and it is
the copy that lost it.

**And the differential test covers two of the three.** `ArgusV4HookedPortalHarness` exposes
`alignToSpacing` and `liquidityForWholeSupply`; `ArgusV4PortalHarness` exposes the same two.
`_sqrtPriceX96FromFdv` is `private` in both and takes a `Built memory` whose type differs between the
contracts, so it **cannot** be compared directly without editing the frozen contract — a real
constraint, and one H-4 does not mention.

Its only cross-check is `test_M4`, which launches through both Portals and compares the opening tick
— **at one point**, the fixture's fixed `SUPPLY` and `FDV`. M1 and M2 are fuzzed; the function
carrying the exact overflow bound is not. The test is otherwise well built: it drives two
independently-compiled bodies rather than a reimplementation, and `test_M3` is a working control that
already caught its own fixture once.

**Fix:** fuzz `test_M4` over `supply` and `startFdvUsdc6` through both Portals. Both are launchable;
no visibility has to change.

---

### F-8 — LOW. The Portal is at 86.3% of the contract size limit

`_hookInitCode` splices `type(ArgusV4TaxHook).creationCode` — **4,243 bytes** — into the Portal's own
runtime.

```
ArgusV4HookedPortal   runtime 21,200 B    EIP-170 headroom  3,376 B    86.3% of the limit
ArgusV4Portal         runtime 13,120 B    EIP-170 headroom 11,456 B    53.4%
```

Every byte added to the hook is a byte added to the Portal. Since the hook **can never be fixed in
place** — a corrected hook is a different `PoolId` with no liquidity in it — a v2 hook necessarily
means a v2 Portal, and a v2 hook more than ~3.3 KB larger than this one would produce a Portal that
cannot be deployed at all. Worth writing down before someone discovers it under time pressure.

---

### F-9 — LOW. The mining ceiling is a front-end decision nobody has been given a number for

The Portal does **not** mine. It verifies. So it has no try ceiling and no exhaustion behaviour of its
own — see §4. The ceiling lives in the front end, which is not in this repository, and the number it
should use has not been stated.

**Independently measured, n = 48** (`test_G1`, a fresh miner per sample over varying creator, salt and
`taxBps`):

```
min        72
mean   18,630        (geometric with p = 2**-14 has mean 16,384)
max   114,482
samples over 50,000 tries:  3 of 48
```

`SPIKE_V4_TAX_HOOK.md` §6 reports mean 13,206 over n = 20 with a **"worst case 57,198"**. That figure
is a **sample maximum of twenty draws, not a bound**, and reading it as one is a mistake a front end
will make: this audit's 48 draws found **114,482**, twice it, and `exp(-57198/16384) = 3.0%` of
launches would exceed it. For a 1-in-10,000 miss rate the ceiling needs to be about **151,000 tries**
— still milliseconds of keccak.

**The failure mode at the ceiling is honest, whatever the number is.** There is no fallback anywhere:
a front end that gives up simply does not submit a transaction, and a wrong salt that *is* submitted
reverts (F-6). No path produces a pool with no tax.

---

### F-4 — LOW. `MAX_SALT_TRIES` and `LaunchGriefed` are inert on the launch path

`_grindSalt` loops up to `MAX_SALT_TRIES = 64` and reverts `LaunchGriefed()` on exhaustion. **On the
launch path the loop cannot iterate past `tries == 0`, so `LaunchGriefed` is unreachable.**

The argument: the token address at `tries == 0` is occupied only if a previous launch used the same
`(creator, salt)`; that launch necessarily deployed the splitter at `_splitterSalt(creator, salt)`
first, in the same atomic transaction; and `Clones.cloneDeterministic` at an occupied address reverts.
So step 1 always dies before step 4 is reached.

**Measured, not argued.** `test_F4` launches, then launches again with the same salt, and the revert
is **OpenZeppelin's `Errors.FailedDeployment`** — from the splitter clone — not `LaunchGriefed`.
`test_F4b` confirms the launch took the `tries == 0` address, and that the *view* moves to `tries == 1`
afterwards while no launch can.

H-3 already documents the *second* predicate (the `getSlot0` pool check) as unreachable and keeps it
deliberately, which is a defensible call. What is not documented is that the **loop** is inert and that
`LaunchGriefed` names a condition a caller can never see. A caller who repeats a salt gets a bare
`FailedDeployment` from a library, on a contract that declares sixteen named errors.

---

### F-6 — INFO. `HookSaltInvalid` has zero reachable instances

`_deployHook` makes two independent refusals: the hook's own constructor asserts its address carries
`ArgusV4HookFlags.REQUIRED` and refuses to exist otherwise, and the Portal then re-reads the mask off
the deployed address.

**With the shipped hook the first always fires first.** A wrong salt reverts inside the constructor,
`CREATE2` returns `address(0)`, and the caller sees `HookDeployFailed()`. `test_F6` proves it against
a salt shown to be off-target by `predictHook` first; `test_F6_control` launches successfully on a
mined salt in the same fixture, so the revert is about the salt and not about `launch`.

The natspec is honest about why the second check is kept — *"would catch a hook implementation whose
constructor no longer performs it"* — and that is a real reason. Recorded only so nobody reads
`HookSaltInvalid` in a trace expecting to have seen it: with this hook, `n = 0`.

---

## 4. THE PER-LAUNCH MINING — ANALYSED AGAINST THE FOUR QUESTIONS

**Does the mined address's low 14 bits match the hook's declared permissions exactly?** **Yes, and it
cannot drift.** There is **one** definition — `ArgusV4HookFlags.REQUIRED` in the hook's own file —
read by the hook's constructor, by the Portal's `_deployHook`, by `predictHook`, and (out of scope,
but load-bearing) by `ArgusV4HookedLocker.bindPosition`. There is no second copy of `0x2044` anywhere.
`test_F7` asserts on a real launch that the deployed hook's low 14 bits are `REQUIRED`, that
`REQUIRED == 0x2044`, and that `ALL_MASK == 0x3FFF`. `0x2044` decodes to
`BEFORE_INITIALIZE (1<<13) | AFTER_SWAP (1<<6) | AFTER_SWAP_RETURNS_DELTA (1<<2)`, and those are
exactly the two callbacks the hook implements plus the delta permission its non-zero `afterSwap`
return requires. **A mismatch that deployed clean and failed on every pool is not reachable.**

**What is the try ceiling, and what happens at it?** **The Portal has none, by design, and this is
the right call.** `Hooks.validateHookPermissions` compares all fourteen flags with `!=`, so the target
is exact and the search is geometric with an unbounded tail — on-chain mining would revert for a
reason no caller could predict or price. The caller mines off chain; the Portal verifies. The
exhaustion question therefore belongs to the front end (F-9). **The Portal's own failure mode is a
revert with no fallback anywhere:** `HookDeployFailed` (measured) or, unreachably,
`HookSaltInvalid(produced, mask)`. There is no branch that continues with a different address.

**Can two launches collide on a salt or an address?**

- **Two different creators: no.** Both the hook CREATE2 salt (`keccak256(abi.encode(creator,
  hookSalt))`) and the splitter salt (`keccak256(abi.encode(creator, salt, SPLITTER_SALT_DOMAIN))`)
  mix in `msg.sender`, and both use `abi.encode` with fixed-width words — **not** `abi.encodePacked`,
  so there is no concatenation ambiguity to exploit. Colliding would require a keccak preimage
  collision.
- **The same creator twice on the same salt: yes, and it reverts.** F-4: at the splitter clone, with
  OpenZeppelin's error rather than the Portal's.
- **The token and the splitter cannot collide with each other** — the domain separator is there for
  exactly that and it works.

**Is the salt influenced by anything an attacker can choose or grind?** The launcher controls
`hookSalt` completely and can grind it freely — but **the only addresses the Portal will accept are
those whose low 14 bits are exactly `0x2044`**, so within their freedom the permission bits are fixed.
The remaining ~146 bits are theirs, and nothing depends on them: the hook is not a pool currency, the
currency ordering is token-vs-quote, and steering the `PoolId` would require a preimage collision on
the full five-field key. **A launcher who steers the mined address cannot steer the permission bits.**

The anti-front-running argument in H-1 also holds. A raw caller salt would be visible in the mempool
and CREATE2 to an occupied address fails, so an observer could deploy the identical hook first and
every retry would fail identically. Mixing the creator in moves the attacker's hook elsewhere, and
since the splitter address is *also* creator-derived, the attacker's init code differs too — so their
hook is not merely at a different address, it is a different contract.

**The one structural point worth stating plainly:** the splitter salt is derived from the **token**
salt and not the hook salt, and H-2 is right that this is load-bearing rather than tidy. Deriving it
from `hookSalt` would make the splitter address move on every mining attempt, which moves the hook's
init code, which moves the address being mined for — a fixed point, not a search, and unminable. The
code does the right thing here.

---

## 5. THE SILENCE MATRIX — ALL NINE IMMUTABLES

What is permanent, whether `0` is legal, what is checked, and what a miswiring looks like from
outside. **The deploy-gap work on the frozen line found three of four immutables silent. This Portal
has nine, and five of them are silent.**

| # | immutable | `0` legal? | what the constructor checks | miswired → what an outside observer sees |
|---|---|---|---|---|
| 1 | `poolManager` | no | non-zero **and** `stateView_.poolManager() == poolManager_` | 🟢 **LOUD** — constructor reverts `InvalidConfig` |
| 2 | `positionManager` | no | non-zero only | 🟡 **LOUD AT FIRST LAUNCH** — a POSM on another PoolManager cannot mint into this pool; `_verifyPosition` re-reads the full key from it and would refuse anyway. No cross-check, but no silent path either |
| 3 | `stateView` | no | non-zero **and** its `poolManager()` matches | 🟢 **LOUD** — constructor reverts |
| 4 | `tokenImpl` | no | non-zero only | 🟡 **LOUD BY ACCIDENT** — measured (`test_F5c`): an empty impl **does** revert, because the Portal reads `balanceOf` back and empty returndata cannot be decoded. It is loud because this path happens to read a value, not because anything checks the impl — the locker and splitter never read one back, and they are silent. Any implementation with a working ERC-20 surface and a matching 8-arg `initialize` is still accepted, and the natspec concedes it "cannot verify" its honesty. **No `code.length` check — F-5** |
| 5 | `lockerImpl` | no | non-zero only | 🔴 **TOTALLY SILENT — F-5.** An empty impl produces a green launch whose locked supply is permanently unreachable. Measured |
| 6 | `splitterImpl` | no | non-zero only | 🔴 **TOTALLY SILENT — F-5.** An empty impl produces a green launch whose every tax is permanently stranded. Measured |
| 7 | `quoteAsset` | no | non-zero only | 🔴 **TOTALLY SILENT — F-3.** Wrong asset, identical tick, every post-condition passes. Measured. The frozen Portal uses a constant here |
| 8 | `treasury` | no | non-zero only | 🔴 **TOTALLY SILENT.** Revenue is paid to whatever address this is, forever. Nothing on chain relates it to anything, and there is no setter on the Portal or the splitter |
| 9 | `treasuryBps` | **YES — F-2** | `<= 10000` only | 🔴 **TOTALLY SILENT AT BOTH ENDS.** `0` ⇒ the protocol earns nothing forever; `10000` ⇒ the creator earns nothing forever. Both measured |

**Four things are checked. Three of them check the same address set** (`poolManager`/`stateView`
against each other, plus `POOL_FEE`/`TICK_SPACING` self-consistency and the
`POOL_FEE / 100 == TOTAL_FEE_FLOOR_BPS` pin, which are checks on constants and cannot fail as
shipped). **Five of the nine values that decide where the money goes are checked for non-zero and
nothing else.**

---

## 6. THE CURVE MATHEMATICS — IS IT A COPY?

**Yes.** Extracted from both files and compared token-for-token: all three function bodies are
**identical** to `ArgusV4Portal`'s. This is a copy, not a re-derivation, and there is no drift today.

**And the differential test is capable of failing.** It is a real differential: two harnesses expose
two independently-compiled bodies and the test compares them, rather than reimplementing the
arithmetic — which would share the copy's blind spot. `test_M3` is a working control that asserts the
comparison can tell two different inputs apart, and its own comment records that its first version
**failed** because both fixture ticks rounded to the same value — the control catching its own
fixture, which is the control working.

What it does not do is cover `_sqrtPriceX96FromFdv`, and the comments did not survive the copy. **F-7.**

---

## 7. WHAT THE PORTAL REFUSES, AND WHETHER EACH REFUSAL IS REACHABLE

**Reachable and now tested** (this audit's `test_E1`/`E2`/`E3`, plus the build's own):
`TaxTooHigh` — the ceiling is exactly 900, and 900 launches while 901 reverts; `InvalidAllocation` —
the four shares must sum to exactly 10000; `HookDeployFailed` — every mis-mined salt.
**`taxBps == 0` is legal and means no tax at all**, and `totalFeeBpsOf` then returns `100`, the pool's
own LP fee alone — the "1% minimum" edge the report is right to keep flagging.

**Reachable but never exercised:** the eleven listed in F-10 — every position check, the
single-sidedness check, the supply anchor, the price bounds, the tick bounds, the pool-mispricing
check.

**Unreachable as shipped:** `LaunchGriefed` (F-4), `HookSaltInvalid` (F-6). Two of the eighteen named
errors cannot be produced by any caller.

**And two constructor branches cannot fail as written** — `POOL_FEE & 0x800000`, and
`MIN/MAX_USABLE_TICK % TICK_SPACING` — because all four operands are `constant`. They are pins against
a future edit, which is a legitimate reason to have them; they are not runtime validation.

---

## 8. INSTRUMENT FINDINGS

### I-1 — the mutation harness shares `out/` and `cache/`, and the window is real but self-healing

**Checked as asked.** `foundry.toml` sets no `paths.artifacts` and no `cache_path`; `runTests` in
`prove-hooked-mutants.mjs` invokes `forge test` with no `--out`, no `FOUNDRY_PROFILE` and no env
override. So mutants compile into the same `out/` and `cache/` everything else reads.

**Measured, both directions:**

```
artifact BEFORE                     96911a9e9291ba48
mutation applied, forge build       6964df1b8f46af15
source restored (git status clean)  6964df1b8f46af15   <- POISONED, and invisible
next plain `forge build`            96911a9e9291ba48   <- self-healed
```

So the hazard exists — a killed run leaves an artifact that `git status`, the source and a diff all
call clean — **but it is bounded**: foundry keys its cache on source *content hash*, so the very next
compile of that file rewrites the artifact. Only a tool that reads `out/` **without** compiling can
be fooled, and the one such tool here, the ordering census, runs `forge build --ast --force` first
and is immune. **Not a blocker, and the framing that "only a failing test dissents" is too strong:
`forge build` dissents.**

### I-2 — the harness's restore safety is genuinely proven, and I re-proved it before touching a mutant

`prove-restore-safety.sh` was run before the first mutant of this audit. All three modes — uncaught
exception, SIGINT, `process.exit` — restored; the script asserts **which trap fired**, not merely that
the file came back; and its negative control (appending a line and requiring the sha comparison to
notice) fires. Exit 0, no leaked `.mutbak`, `git status` clean before and after. It is a good harness.

### I-3 — `make verify` is narrower than its name

`verify: census test`. It does **not** run the fork suite, the mutants, or the restore prover. Since
`test` excludes `test/fork/*`, **`make verify` exit 0 says nothing about the money path** — every
launch, every swap and every distribution on this line is a fork test. The reproduce block in the
report does list the extra commands; the Makefile target does not, and its own comment already
concedes there is no CI runner to notice.

---

## 9. WHAT I DID NOT MEASURE

Stated as unknown rather than assumed.

1. **`ArgusV4TaxHook` and `ArgusV4HookedSplitter` on their own terms.** Out of scope by instruction.
   Read only far enough to audit the Portal's use of them. Two out-of-scope observations are recorded
   where they arose (the `DIVIDEND_ASSET_MISMATCH` reason string under F-1; the splitter's
   permissionless `initialize`, which is safe only because the deployment and the initialization are
   in one atomic transaction — I did not look for a second caller).
2. **Whether any Portal has ever been deployed.** `script/` contains no deploy path for
   `ArgusV4HookedPortal` — `grep` returns zero hits across both scripts — and `DEPLOYED.md` records
   the v3 line only. The silence matrix in §5 is therefore about a deployment that does not yet
   exist, which is the only time it is useful.
3. **Long-run and multi-position behaviour.** Every measurement here is one launch, one or two
   positions and a handful of swaps at one pinned block (19,370,000), in pools these tests created.
4. **Arc's real gas.** All gas figures are revm-at-cancun. They reproduce the build's numbers exactly,
   which is what was asked; neither set is a mainnet measurement.
5. **The quote-leg amounts are shim-conditioned**, per the build's own C-24 disclosure. This audit's
   `treasuryBps` tests assert on the **token** leg for exactly that reason, and use the quote leg only
   to show the treasury received nothing.
6. **A miswired `treasury` or `positionManager` was not driven end-to-end.** Row 2 of the silence
   matrix is the only one reasoned from the code path rather than measured; rows 4, 5, 6, 7 and 9 are
   measured. Row 4 was reasoned first and then measured, and the measurement changed its verdict from
   "partly silent" to "loud" — which is why row 2 is labelled rather than asserted.
7. **The front end.** F-1's fix and F-9's ceiling both land partly outside this repository, and
   nothing in `ark-web` was read.
8. **No fuzzing of my own.** The 22 tests added are point measurements with controls, not a fuzz
   campaign.

---

## 10. REPRODUCE

```
git checkout audit/v4-hooked-portal          # 7dbed1b + this audit's test file
cd contracts-ark
export ARC_RPC_URL=https://rpc.arc-scan.org

make verify                                                   # census 0 violations, 569 unit, exit 0
forge test --match-path 'test/fork/*'                         # 469 passed (447 baseline + 22)
forge test --match-path 'test/fork/AuditV4HookedPortal.t.sol' # this audit alone, 22 passed
forge test --match-contract AuditHookedPortalMiningTest -vv   # F-8, F-9
forge test --match-contract HookedMeasureTest -vv             # the gas baselines
tools/hooked-line/prove-restore-safety.sh                     # BEFORE the mutants
node tools/hooked-line/prove-hooked-mutants.mjs               # 24/24
```

**Byte-identity re-check:** `git worktree add <dir> origin/arc-chain`, copy `remappings.txt` and
symlink `lib/`, `forge build --skip 'test/**'`, then compare `bytecode.object`,
`deployedBytecode.object` and `metadata` for the ten pre-existing contracts between the two `out/`
directories. Perturb one baseline source by a comment to confirm the comparison fires.

---

## 11. THE SHORT LIST FOR THE CLIENT

Three constructor lines close the three deploy blockers:

```solidity
if (quoteAsset_ != ArgusUnits.USDC) revert InvalidConfig();                      // F-3
if (tokenImpl_.code.length == 0 || lockerImpl_.code.length == 0
        || splitterImpl_.code.length == 0) revert InvalidConfig();               // F-5
if (treasuryBps_ == 0 || treasuryBps_ > 1_000) revert InvalidConfig();           // F-2
```

One more closes the product trap, and this Portal — unlike the frozen one — is allowed to:

```solidity
// after the token is initialized, before the splitter is:                       // F-1
if (p.dividendBps != 0
        && IArgusV4HookedTokenMin(b.token).rewardTracker() == address(0))
    revert InvalidConfig();
```

And two are documentation, not code: **F-10** — the eleven unexercised refusals, above all the four
position checks — and **F-9** — a stated mining ceiling for the front end, which should be about
151,000 tries and not the spike's 57,198.

---

*Audited independently at `7dbed1b`. No `src/` file was modified. Nothing was broadcast. No fix was
applied — every finding above is a demonstration, not a patch.*
