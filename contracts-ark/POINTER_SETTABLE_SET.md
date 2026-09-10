# POINTER_SETTABLE_SET — turning "WIDE" into a list

**Branch:** `measure/pointer-settable-set`, cut from `remediate/portal-hook-blob-extraction` at `47e3aea`.
**Base:** rebased onto `origin/arc-chain` at **`7a0cf93`** (the PR #32 merge). §6.2 re-checks the size ladder against that head; §3 records what #32 established about `ArgusV4DevBuy`.
**Subject:** `src/ArgusV4HookedPortal.sol` as it stands on that branch — 1,916 lines, runtime **17,594 bytes**.
**Scope:** read-only measurement. **No `src/` change is committed by this branch** — the controls in §6.1/§6.2 plant a mutation, build, and restore, each verified with an empty `git diff src/` afterwards. No broadcast, no deploy, no key.
**Chain:** 5042 (Arc mainnet). Nothing was sent to it; every number below comes from the source tree
or from a local `forge build`.

This round does not write the pointer. It produces the list someone else builds from.

🔴 **SECOND ROUND, 2026-09-08. TWO THINGS IN THE FIRST DRAFT WERE WRONG AND ONE WAS UNMEASURED.**

1. **§2's I-1 counted `tokenImpl` as ONE pointer. It is FOUR.** Installing a `tokenImpl`
   installs the reward-tracker implementation, the reward registry and a `poolManager` in
   the same write, and three of the four are not readable by the Portal at all. The
   inclusion list is corrected in §2 and the real blast radius is §4.5. **§4's
   "per-pointer" framing inherited the error and is retitled**; the BACKWARD half of the
   bound (§4.2) survives untouched and is still the strongest statement here.
2. **The size ladder was measured against `arc-chain` at `84467f5`. `arc-chain` was then
   `f8957e0`, and is now `7a0cf93`.** Every figure has been re-derived against `f8957e0`
   (**§6.1**) and re-checked against `7a0cf93` after the rebase that merged PR #32
   (**§6.2**). Nothing in the ladder's runtime column moved at either head, and that is a
   measurement with a control, not an argument — but the ladder turned out not to be
   reproducible to the byte from its own description, which is its own finding.

---


> ## 🔴 THE WINDOW THIS DOCUMENT ARGUES FROM IS NOW FOUR HOURS, NOT TWELVE
>
> `INITIAL_TIMELOCK_DELAY` was lowered from 12 hours to **4 hours** on
> 2026-09-09, before Portal #5 was deployed, so the line can be iterated on while
> it is new. Every security argument below rests on a window in which a queued
> hostile change is visible on chain before it can execute, and **that window is
> now a third of what these sections were written against.**
>
> Nothing about the SHAPE of the argument changes: the change is still announced
> by `PointerQueued`, still cannot execute early, and still cannot reach a token
> that has already launched. What changes is how long a defender has to notice
> and react, and the answer is four hours rather than half a day. If nobody is
> actually watching the queue, the number was never the protection anyway.
>
> It is a one-way ratchet, so **4 hours is now the permanent floor** for this
> Portal. `raiseTimelockDelay` can take it up to 30 days at any time, with no
> timelock on the raise itself, and there is no function to bring it back down.
> The intended path is to raise it once the implementations stop moving.
>
> The byte-count tables further down are left labelled as they were measured.
> They measure a code increment, and the constant's value does not move them.

## 0. WHAT WAS MEASURED, AND WITH WHAT

Three instruments, each with a control that fires.

| instrument | what it answers | control |
|---|---|---|
| `forge build --sizes` in the repo | the real runtime size | reproduces DEPLOYED.md's shape; 17,594 / margin 6,982 |
| a **scratch copy** of `src` + `lib` outside the repo, same `solc 0.8.24` / `optimizer runs=200` / `cancun` | the size cost of a design that does not exist yet | **built the unmodified Portal at exactly 17,594** before any variant was cut — so the lab is the same instrument as the repo |
| `forge inspect ArgusV4HookedPortal storageLayout` + `immutableReferences` from the artifact | the pointer set, from the compiler rather than from my grep | compiler says **12 immutables, 2 storage slots**; my hand-derived list matches at 12 and 2 |
| **SECOND ROUND** — the same seven variants built in **two labs**, one at `arc-chain` `84467f5` and one at `f8957e0`, compared as metadata-stripped bytecode | whether the arc-chain move touched any figure in the ladder | a planted change to `ArgusV4DevBuy.DEV_BUY_MAX_TICK_MOVE` (read by the Portal at `:334`) moves the code hash at unchanged length — so "identical" can fail, §6.1 |
| **THIRD ROUND** — one variable isolated in the working tree: `src/ArgusV4HookedSplitter.sol` reverted to `f8957e0`, rebuilt, Portal runtime hashed with link placeholders zeroed and the CBOR trailer stripped | whether PR #32's Splitter rewrite reaches the Portal's bytes | the same `DEV_BUY_MAX_TICK_MOVE` plant, re-run on this instrument in this session: hash moves `c5bf61b0… → ef44cad0…` at unchanged length and restores — so three identical rows are not a dead rebuild, §6.2 |

The scratch lab lives in the session scratchpad, not in this repo. Every "+N bytes" figure below is a
**compiled measurement**, not an estimate.

🔴 **ONE PREMISE IN THE BRIEF IS STALE.** The brief says `treasuryBps` "was deliberately bounded
`[1,1000]`". The code on this branch bounds it `[1, 3000]` — `ArgusV4HookedPortal.sol:748`,
`if (treasuryBps_ == 0 || treasuryBps_ > 3_000) revert InvalidConfig();`. The widening is deliberate and
argued at `:729-747`: 10% is a floor the client stated, 30% is live, and the F-2 block says in terms that
the typo defence moved to the deploy script (`DEPLOYED.md` §"`treasuryBps` is 1000 and the script asserts
the exact value"). **This does not change the exclusion ruling** — the argument for excluding
`treasuryBps` is that it is money, not that its range is narrow — but a spec that recites `[1,1000]`
would be describing a Portal that is not the one being replaced.

---

## 1. EVERY IMPLEMENTATION POINTER, DERIVED FROM THE FILE

The compiler reports **12 immutable references in the deployed bytecode** and **2 storage slots**. That
is the whole pointer surface; there is no third place for one to hide. `PERMIT2` is a `constant`, so it
is in the runtime as a literal and is listed for completeness.

| # | name | line | points at | class |
|---|---|---|---|---|
| 1 | `poolManager` | `:344` | the v4 PoolManager singleton | **INFRASTRUCTURE** |
| 2 | `positionManager` | `:345` | the v4 PositionManager | **INFRASTRUCTURE** |
| 3 | `stateView` | `:346` | the v4 StateView | **INFRASTRUCTURE** |
| 4 | `tokenImpl` | `:348` | the EIP-1167 target every launch's TOKEN is cloned from — 🔴 **and, transitively, three more implementation-level values it carries as its own immutables: §2 I-1, §4.5** | **IMPLEMENTATION** |
| 5 | `lockerImpl` | `:349` | the clone target for every launch's LP LOCKER | **IMPLEMENTATION** |
| 6 | `splitterImpl` | `:350` | the clone target for every launch's fee SPLITTER | **IMPLEMENTATION** |
| 7 | `quoteAsset` | `:354` | Arc's `0x3600` ERC-20 view of USDC | **INFRASTRUCTURE** (pinned to a constant, `:793`) |
| 8 | `treasury` | `:357` | protocol destination for both revenue streams | 🔴 **MONEY** |
| 9 | `treasuryBps` | `:369` | the protocol's cut of both streams | 🔴 **MONEY** |
| 10 | `devBuyMaxBps` | `:374` | supply ceiling on a creator's opening buy | **PARAMETER** |
| 11 | `hookStore` | `:388` | the contract whose runtime is `0x00 ‖ type(ArgusV4TaxHook).creationCode` | **IMPLEMENTATION** |
| 12 | `hookCodeLength` | `:393` | that blob's length | **IMPLEMENTATION** (companion — see below) |
| — | `PERMIT2` | `:232` | `0x0000…78BA3`, a `constant` | **INFRASTRUCTURE** |

**Storage**, both compiler-confirmed:

| slot | name | line | what it is |
|---|---|---|---|
| 0 | `launches` | `:470` | per-launch record, keyed by the token that was actually deployed |
| 1 | `allTokens` | `:471` | the launch index |

Neither is a pointer to an implementation. `launches[token].locker` / `.hook` / `.splitter` are the
addresses one launch produced, written once by `_record` (`:1543-1557`) and never rewritten. They are
outputs, not inputs.

**`hookCodeLength` is one pointer with `hookStore`, not a separate parameter.** They are read together
at exactly one site — `_hookInitCode`, `:1824`, `_readHookCode(hookStore, hookCodeLength)` — and a store
without its length is unreadable. Anything that makes one settable must make both settable in the same
transaction or the Portal reads a truncated blob and CREATE2s a hook nobody mined.

---

## 2. INCLUSION LIST — the four items that may become settable

⚠️ **FOUR ITEMS, SEVEN VALUES.** I-1 is four (§4.5) and I-4 is two that must move together;
I-2 and I-3 are one each. The list is ordered by how much of a future launch each item moves.

### I-1 `tokenImpl` (`:348`) — 🔴 **ONE WRITE, FOUR POINTERS**
Read at exactly two sites, both derived from a compiler grep over the file, both on or predictive of the
launch path:
- `:1113` `b.token = Clones.cloneDeterministic(tokenImpl, tokenSalt)` — inside `_deployParts`
- `:1879` `Clones.predictDeterministicAddress(tokenImpl, salt, address(this))` — inside `_grindSalt`,
  reached from `launch` and from the `predictToken` view (`:1727`)

**No post-launch read exists.** A replacement must satisfy the ABI the Portal's fixed call sites demand:
`quoteAsset()` (`:799`), `rewardTracker()` (`:1187`, `:1319`), the frozen eight-argument
`initialize(string,string,string,uint256,address,address,address,address[])` (`:1129-1139`), and
`balanceOf` / `totalSupply` / `transfer` as `_mintCurve` uses them (`:1461`, `:1491`, `:1502`, `:1507`).

🔴 **The setter must re-run the constructor's cross-check at `:799`**
(`IArgusV4LaunchTokenView(v).quoteAsset() != quoteAsset` → `InvalidConfig`). Without it, the settable
design reopens F-3 — the miswiring the constructor block at `:762-799` documents as *perfectly silent*:
a Portal against an 18-decimal quote deploys, launches, and passes every post-condition, and
`_sqrtPriceX96FromFdv` opens at exactly the same tick, so there is no on-chain quantity that differs.
It must also re-run the F-5 code-length check (`:705-708`): OZ's own warning, quoted in that block, is
that a clone of a codeless implementation initializes *successfully* and does nothing.

🔴 **THE FIRST DRAFT OF THIS LIST TREATED `tokenImpl` AS ONE POINTER. IT IS FOUR, AND THREE
OF THE FOUR ARE INVISIBLE TO THE PORTAL.** `ArgusV4LaunchToken` carries four
immutables and no setter for any of them, so each one is chosen once, by whoever deploys the
implementation, and is thereafter a property of the `tokenImpl` address rather than of the
Portal. Installing a new `tokenImpl` installs all four **in the same transaction, with no
separate call and nothing that reverts**:

| | immutable | line | what a `tokenImpl` write also moves | cross-checked today? |
|---|---|---|---|---|
| a | `trackerImpl` | `:119` | the **reward-tracker implementation**, cloned at `:326` inside `_wireRewards` | **NO** |
| b | `launchConfig` | `:153` | the **reward registry** — where every creator's `RewardMode` lives | **NO** |
| c | `poolManager` | `:140` | the address the token marks **tax-exempt** at `:276`, and hands the tracker at `:328` | **NO** |
| d | `quoteAsset` | `:145` | the quote leg | **yes** — `Portal:799` |

**Measured, from the compiler and the compiled bytecode rather than from a reading of the
file:**

- The artifact's `immutableReferences` for `ArgusV4LaunchToken`: **4**. The source declares
  exactly four, at `:119`, `:140`, `:145`, `:153`. The counts agree, so there is no fifth.
- `grep -nE "function set|trackerImpl *=|launchConfig *=" src/ArgusV4LaunchToken.sol` returns
  only the two constructor assignments, `:220` and `:223`. **POSITIVE CONTROL:** the same
  `function set` grep over `ArgusV4LaunchConfig.sol` and `ArgusV4RewardTracker.sol` returns
  `setConfig:86` and `setShare:406` — the instrument finds setters where setters exist.
- Selector occurrences in the **compiled runtime of each contract**, counted rather than
  reasoned about:

  | selector | in `ArgusV4HookedPortal` runtime | in `ArgusV4LaunchToken` runtime |
  |---|---|---|
  | `trackerImpl()` `0x82586e27` | **0** | 1 |
  | `launchConfig()` `0x5293fc6f` | **0** | 2 |
  | `rewardTracker()` `0x6bcb411a` | **2** | 1 |

  ⚠️ **AND THE THIRD ROW IS THE ONE TO READ CAREFULLY, BECAUSE IT CORRECTS A CLAIM THIS
  ROUND WAS HANDED.** The claim was "all three getters are absent from the Portal, twice
  each on the token implementation". Measured here: absent from the Portal for two of the
  three, and twice on the token for one of the three. `rewardTracker()` appears **twice in
  the Portal's runtime** — but as an OUTBOUND CALL, at `:1187` and `:1319`, made against
  the token clone. **A selector present as a call is not a pointer**, which is exactly what
  §5 concludes by a different route; the count does not disturb the conclusion, and the
  conclusion should not be quoted with the count attached to it.

🔴 **THE PORTAL CANNOT READ THREE OF THE FOUR, SO THE SETTER CANNOT CHECK THEM WITHOUT NEW
CODE.** `IArgusV4LaunchTokenView` (`ArgusV4HookedPortal.sol:85-93`) declares exactly two
functions — `quoteAsset()` and `rewardTracker()`. A setter that wants to assert anything
about a candidate's `trackerImpl`, `launchConfig` or `poolManager` has to widen that
interface first. **That is a real line item in whatever gets built, not a note.** The size
ladder in §6 does not include it: every variant there re-runs only the checks the
constructor already runs.

### I-2 `lockerImpl` (`:349`)
One read: `:1107` `b.locker = Clones.clone(lockerImpl)`. Must accept
`initialize(IV4PositionManager,address,address,address)` (`:1108-1109`) and
`bindPosition(uint256,address)` (`:1034`). F-5 code-length check required in the setter.

### I-3 `splitterImpl` (`:350`)
Two reads: `:1101` (`cloneDeterministic`) and `:1697` (the `predictSplitter` view). Must accept the exact
thirteen-field `SplitterConfig` (`:1337-1351`) and `bindRange(int24,int24)` (`:1047`) — `_initSplitter`
is code, not a pointer, so a replacement is ABI-locked to that struct.

### I-4 `hookStore` + `hookCodeLength` (`:388`, `:393`) — **admit with the caveat in §5, or not at all**
One read: `:1824`. This is the largest lever on the list: the blob is `ArgusV4TaxHook`'s creation code,
so swapping it changes the tax engine, the anti-snipe schedule and the bond latch for every future
launch. `DEPLOYED.md` records that all three hooked deploys of 2026-09-07 existed *only* because
"every one is a change to `ArgusV4TaxHook` … there is no route to amend a hook in place, so each is a
new set." I-4 is the pointer that removes that constraint, and it is also the one that cannot carry the
constructor's proof (§5).

### Not on the list, and why: `devBuyMaxBps` (`:374`)
A PARAMETER, not an implementation. It is read once, at `:1070`, and passed into
`ArgusV4DevBuy.devBuy`. Making it settable is defensible on its own merits and it is *not* money — but
it is outside the stated scope, which is "what future launches are BUILT FROM". Naming it here so the
omission is a decision rather than an oversight. **Its inclusion is M's call, not this measurement's.**

---

## 3. EXCLUSION LIST — and the coupling question answered from the code

The brief asks a specific question: does a settable-implementation design *force* any of these to move
with it? **Measured answer for all five: no.** Every one of them is consumed by the Portal's own fixed
code and handed to the things it builds; none is read *by* an implementation pointer.

| pointer | why excluded | is it forced to move? |
|---|---|---|
| `treasury` `:357` | 🔴 MONEY | **No.** Read at `:1344` (into `SplitterConfig`) and `:1829` (into the hook's constructor args). Both are launch-time writes *from* the Portal *into* the thing it is building. A replacement `splitterImpl` still receives `treasury: treasury` from `_initSplitter`, which is code. |
| `treasuryBps` `:369` | 🔴 MONEY | **No.** Read at `:1349` (`SplitterConfig`) and `:1565` (the `FeeConfigured` event). Same shape. |
| `poolManager` `:344` | INFRASTRUCTURE | **No.** A new `lockerImpl` is handed `positionManager` at `:1109`; a new hook blob is handed `address(poolManager)` at `:1826`. Nothing reads back. |
| `positionManager` `:345` | INFRASTRUCTURE | **No.** Same. |
| `stateView` `:346` | INFRASTRUCTURE | **No.** But see the hazard below. |
| `quoteAsset` `:354` | INFRASTRUCTURE, and pinned | **No** — and it is pinned to `ArgusUnits.USDC` at `:793`, so it is not settable in any case without deleting that pin. |

### 🔴 `ArgusV4DevBuy` — EXCLUDED, AND IT IS NOT ON THE TABLE ABOVE BECAUSE IT IS NOT A POINTER

*Added after the rebase onto `arc-chain` `7a0cf93`, which merged the dev-buy library measurement
round (PR #32, `MEASURE_DEVBUY_LIBRARY_SHIPS.md`). The spec has to say something about this
library, and the honest thing it has to say is that the question does not apply.*

`ArgusV4DevBuy` is a **linked library**, not an implementation pointer. It is not an immutable and
not a storage slot; it does not appear in `forge inspect storageLayout` and it is not one of the 12
immutables §1 derives. Its address is written into the Portal's **runtime bytecode** at link time,
at two 20-byte slots — measured on this branch's artifact, `deployedBytecode.linkReferences` gives
`start: 2660` and `start: 4421`, matching the two `__$…$__` placeholders the build leaves. The two
slots correspond to the two call sites, `ArgusV4DevBuy.devBuy` (`:1070`) and
`ArgusV4DevBuy.unlockBody` (`:1634`); `:334` reads `DEV_BUY_MAX_TICK_MOVE` as a compile-time
constant and is inlined, so it consumes no slot. **Not two libraries — one library, two slots.**

| | |
|---|---|
| what it is | a `library` with `external`-visibility functions, reached by `DELEGATECALL` |
| where its address lives | **in the Portal's own runtime bytes**, not in a slot the Portal can read or write |
| is it settable? | **No, and it cannot be made settable by anything in this spec.** Changing it means recompiling and redeploying the Portal. |
| is it forced to move by a settable-implementation design? | **No.** Nothing on the inclusion list reads it, and it reads nothing on the inclusion list. |

🟢 **AND IT IS LIVE, WHICH IS WHY IT BELONGS HERE RATHER THAN IN A FOOTNOTE.** PR #32 measured it on
Arc 5042 at **`0x45Ac73afe111526dFE26a9378B26cbbd81918811`**, 4,604 bytes, with **four deployed
Portals delegatecalling into it** — two `DELEGATECALL` sites each, eight in total — one of which has
launched 19 tokens. So this is not a branch artefact and not a future concern: the exclusion list is
describing a dependency that is already carrying live launches.

🔴 **THE CONSEQUENCE FOR A TIMELOCK, AND IT CUTS THE OTHER WAY FROM EVERYTHING ELSE IN §3.** Every
row in the table above is excluded because it is *safe* to leave fixed. This one is excluded because
it is **fixed whether anyone likes it or not**, and that is a weaker guarantee than it looks. A
settable `splitterImpl` is visible on chain for four hours before it can be used (§3's narrow
sentence). A change to `ArgusV4DevBuy` is not visible at all through any Portal state — it arrives as
a **new Portal**, and whoever is reading `tokenImpl()` and `splitterImpl()` to detect admin action
will not see it. **A spec that promises "every implementation change is visible for four hours"
must exclude the library from that promise by name, or the promise is false.**

🔴 **AND THE TRAP THAT MAKES THAT WORSE, MEASURED BY #32: THE LIBRARY'S CREATE2 ADDRESS MOVES WHEN A
COMMENT MOVES.** Foundry deploys it through the canonical CREATE2 deployer at salt zero, so the
address is a pure function of the compiled init code — which includes the CBOR metadata hash, which
covers comments and NatSpec. #32 measured a `private` → `internal` change plus its NatSpec on
`DEV_BUY_MAX_TICK_MOVE` moving the predicted address from `0x2345F9Ce…B954` to `0x348384C2…7314`
while changing **no executable byte** — and *neither* address holds code on Arc, while the live
library sits at `0x45Ac73af…8811`. **The live line cannot be re-derived from either head.** The
spec must therefore treat the library address as a **deploy-time input to be read back from the
chain and asserted**, never as something re-derivable from source — which is what `arc-chain`'s
`_assertDevBuyLibrary` already does, splicing the candidate's own address into the runtime prologue
before hashing, because a public library's runtime begins `PUSH20 <its own address>` and a bare
`keccak256(type(ArgusV4DevBuy).runtimeCode)` therefore never matches a deployed one.

⚠️ **What this section does NOT claim.** It does not claim the library is safe, audited, or
correctly linked on the four live Portals — #32's report owns that question and answers it. It
claims only what §3 is for: that a settable-implementation design neither forces the library to move
nor is blocked by it, and that the library's immutability is a *fact about the deploy*, not a
guarantee the admin surface provides.

🔴 **THE SENTENCE THAT JUSTIFIES THE TIMELOCK SURVIVES, BUT ONLY IN A NARROWER FORM, AND THE
SPEC MUST SAY THE NARROW ONE.** "A compromised admin cannot reach anyone's money" is **true for every
launch that already exists** — §4 proves that, and it is the strongest form of the claim available. It is
**not** true for money that future launches will generate: `splitterImpl` *is* the program that receives
`treasury` and `treasuryBps` and decides what to do with them, and a malicious replacement could ignore
both. That is not a defect in the design; it is what "WIDE" means. **What the timelock buys is the
four hours in which a queued malicious `splitterImpl` is visible on chain before any launch is built
from it.** A spec that keeps the wide sentence is claiming more than the code supports.

🔴 **A SECOND HAZARD, IF THE EXCLUSION LIST IS EVER RELAXED.** `:761` asserts
`stateView_.poolManager() == address(poolManager_)` — at construction, once. The block at `:757-760`
says why (`:757-760`): "A StateView pointed at a different PoolManager would make the salt loop's predicate answer
about the wrong chain-state and would never once look wrong." If either of those two ever became
settable, that invariant would have to move into the setter, and it would have to be checked on **both**
setters, because either half can break it alone. They are one pointer wearing two names. Stated here so
a future round does not have to rediscover it.

---

## 4. THE BOUND — what a swap reaches, and the proof that it reaches backwards not at all

🔴 **THIS SECTION WAS TITLED "THE PER-POINTER BOUND" AND THAT TITLE WAS WRONG.** There are
two bounds here and only one of them is per-pointer:

- **Backwards — §4.2 — holds, per pointer, for all four.** A launch that has returned never
  reads the Portal again. Nothing on this list can reach a launch that already exists. This
  is the strongest claim in the document and it is unaffected by the correction.
- **Forwards — §4.3 — is NOT per-pointer.** `tokenImpl` is one write and four
  implementation-level values (§2 I-1). A reader who took "four pointers may become
  settable" as "four things move" would be counting seven. The corrected count and the
  consequence are **§4.5**.

### 4.1 The bound, confirmed for all four inclusion-list pointers

*This subsection is about PRIVILEGE over launched contracts, and it is per-pointer and
correct as written. The forward-reach correction is §4.5 and does not touch it.*

The brief's bound is: the four portal-gated entry points are one-shot latches `launch()` already spent,
and the only live privilege is the opening-tax exemption at `ArgusV4TaxHook.sol:898`, which expires after
`SNIPE_WINDOW = 3` seconds. **Confirmed, from the code, and it holds for every pointer on the list.**

The four gates — a grep for portal-identity checks across all of `src/` returns nine, of which five
belong to the v3 and hookless-v4 lines; these four are the hooked line's whole surface:

| gate | line | latch | spent at |
|---|---|---|---|
| `ArgusV4TaxHook.beforeInitialize` | `:697` `sender != portal` | `:698` `poolId != bytes32(0)` → `AlreadyBound` | `Portal:1445`, inside `poolManager.initialize` |
| `ArgusV4TaxHook.bindBond` | `:763` | `:764` `bondBound` → `BondAlreadyBound` | `Portal:1056` |
| `ArgusV4HookedLocker.bindPosition` | `:297` | `:298` `positionId != 0` → `PositionAlreadyBound` | `Portal:1034` |
| `ArgusV4HookedSplitter.bindRange` | `:693` | `:694` `rangeBound` → `RangeAlreadyBound` | `Portal:1047` |

All four are called inside `launch()` and all four latch in that same transaction.

`ArgusV4TaxHook.sol:898` — `if (sender != portal && sender != splitter)` — is the fifth privilege and the
only live one. It gates `snipeBps = _snipeTaxBps()`, and `_snipeTaxBps` returns `0` once
`elapsed >= SNIPE_WINDOW` (`:1064-1069`, `SNIPE_WINDOW = 3` at `:522`). Three seconds after a launch the
exemption is worth nothing. **It is also untouched by this whole design**: it is keyed on the *Portal's
address*, and a settable-pointer Portal is the same address as before — that is the entire point of it
being an alternative to a new Portal.

### 4.2 THE PROOF THAT A PRE-SWAP LAUNCH IS UNTOUCHED — three independent legs

**Leg 1 — the clone bakes its target into its own runtime.** `Clones.clone` writes the implementation
address *into the deployed bytecode*:
`lib/openzeppelin-contracts/contracts/proxy/Clones.sol:54-56` builds
`3d602d80600a3d3981f3363d3d373d3d3d363d73‹impl›5af43d82803e903d91602b57fd5bf3`. An existing token,
locker or splitter clone does not consult the Portal to find its implementation — the address is in its
own code and cannot be moved by anyone. The hook is not even a clone: it is CREATE2'd with full runtime
(`Portal:1371-1375`) and its code is fixed at its address forever.

**Leg 2 — no launched contract ever calls back into the Portal.** Measured:

```
grep -nE "portal\)\.|IArgusV4HookedPortal|portal\.[a-z]" \
    src/ArgusV4HookedSplitter.sol src/ArgusV4HookedLocker.sol \
    src/ArgusV4TaxHook.sol src/ArgusV4LaunchToken.sol src/ArgusV4RewardTracker.sol
→ 0 hits
```

**POSITIVE CONTROL, run in the same shape so the zero means something:** the same grep for a
cross-contract call that *does* exist returns `ArgusV4LaunchToken.sol:315`
`try launchConfig.configFor(owner_)`. The instrument detects a presence, so the absence is real.
The `portal` variable is used at exactly five sites across the three contracts (`TaxHook:697,763,898`,
`Locker:297`, `Splitter:693`) and at every one of them it is an **identity comparand** — it is never
dereferenced. The Portal is not on any post-launch read path.

**Leg 3 — the token grants the Portal nothing.** `ArgusV4LaunchToken` stores `portal` (`:176`, written
`:269`) and uses it only to exempt that address (`:275`, `:286`). Its own header says it at `:37-39`:
"this contract has NO mint entry point of any kind — not owner-gated, not portal-gated, none," pinned by
`test_R2_totalSupplyIsConstantAcrossTheWholeLaunch`.

Legs 1 and 2 are each sufficient alone. Leg 2 is the stronger statement and it is the one to put in the
spec: **a launch that has returned never reads the Portal again, so no value the Portal holds can change
anything about it.**

### 4.3 WHAT A SWAP *DOES* CHANGE, PER ITEM

| pointer | for a launch made AFTER the swap | for a launch made BEFORE |
|---|---|---|
| `tokenImpl` | 🔴 **FOUR THINGS, NOT ONE** — new ERC-20 implementation (transfer semantics, exemption set, reward wiring) **and** `trackerImpl` **and** `launchConfig` **and** the token's `poolManager` (§2 I-1, §4.5). Every future token address moves too — `_grindSalt:1879` predicts against the impl. | untouched (legs 1–3) |
| `lockerImpl` | new custody code for the permanent LP position and the LP-fee harvest path | untouched |
| `splitterImpl` | new distribution program for the tax and LP-fee streams — the money path for future launches, though not `treasury`/`treasuryBps` themselves | untouched |
| `hookStore`+`len` | new tax engine, anti-snipe schedule, bond latch, and the whole `afterSwap` settlement | untouched |

### 4.4 🔴 THE ONE PLACE THE BOUND IS NOT THE WHOLE STORY

The bound in the brief is about *launched* contracts, and it holds. But two of the four pointers also
change what a **view returns to a caller who is mid-flight**, and that is a third state neither
"before" nor "after" covers.

`predictSplitter` (`:1697`) → `hookInitCodeHash` (`:1680`) → the caller mines `hookSalt` off chain. The
hook's init code contains the *predicted splitter address* (`:1828`) and the *hook blob* (`:1824`).
Therefore:

- **swapping `splitterImpl` moves every predicted splitter address**, which moves every hook init-code
  hash, which **invalidates every hook salt mined before the swap**;
- **swapping `hookStore` does the same**, directly.

The consequence is a reverted launch (`HookDeployFailed` at `:1375`, or `HookSaltInvalid` at `:1378`),
not a loss — and the mine itself is "8ms of keccak" per `:1678`, so re-mining is free. Two pointers are
clean here: `tokenImpl` and `lockerImpl` do not enter the hook's init code at all (the nine constructor
args are enumerated at `:1825-1835`).

**A second-order effect worth one line in the spec:** `_deployParts:1100` refuses a repeat launch by
checking `predictSplitter(msg.sender, salt).code.length != 0` → `LaunchGriefed` (the F-4 guard). After a
`splitterImpl` swap the predicted splitter for an old `(creator, salt)` is a *fresh* address, so that leg
of the guard stops firing. **The guard still holds**, because `_grindSalt:1879-1880` independently
refuses an occupied *token* address — and the token salt, `keccak256(abi.encode(creator, userSalt))`
(`:1878`), does not depend on `splitterImpl`. The F-4 guard survives on its token leg. It would *not*
survive a simultaneous `tokenImpl` + `splitterImpl` swap, after which an old `(creator, salt)` becomes
launchable again — which is correct behaviour, not a defect, but it means `predictToken` answers
differently for the same inputs across a swap and an indexer that cached predictions is stale.

### 4.5 🔴 THE ACTUAL BLAST RADIUS OF I-1

A `tokenImpl` write is the largest single action on this list after I-4, and it is larger
than the inclusion list made it look. What one such transaction changes, for every launch
built after it:

1. **The token program itself.** Transfer semantics, the exemption set, `_wireRewards`,
   `_mintCurve`'s view of `balanceOf` / `totalSupply` / `transfer`. This is the part the
   first draft described.
2. **The reward-tracker implementation** (`trackerImpl:119` → cloned at `:326`). There is
   no other route to it: §5 establishes that neither the Portal nor `ArgusV4LaunchConfig`
   holds a reference to a tracker implementation. A tracker change and a token change are
   **the same change**, and a round that wants only the first still redeploys and reinstalls
   the second.
3. **The reward registry** (`launchConfig:153`). If the new implementation does not name the
   same `ArgusV4LaunchConfig` address, every creator's stored `RewardMode` becomes
   unreadable to new launches and they land on `RewardMode.NONE`. **Nothing reverts** — that
   is a legal launch, and `Portal:1319`'s F-11 mirror lets a `dividendBps == 0` launch
   straight through. The failure is silent and it is per-creator.
4. **The token's `poolManager`** (`:140`), whose whole job is `isExempt[poolManager] = true`
   at `:276` plus being handed to the tracker at `:328`. A `tokenImpl` naming a different
   PoolManager produces tokens on which the v4 singleton is **not tax-exempt**. Nothing in
   the Portal's constructor or in any proposed setter reads it; `Portal:761` checks
   `stateView.poolManager()` against the PORTAL's `poolManager` and says nothing about the
   TOKEN's.

**Only row (d), `quoteAsset`, is checked** — `Portal:799` — and that check exists
because F-3 measured its absence to be perfectly silent. **Items 2, 3 and 4 are the same
shape as F-3 and have no check at all today.** The constructor's cross-check is one of four
that a faithful setter would need, and the other three require widening
`IArgusV4LaunchTokenView` first (§2 I-1).

**What this does NOT change:** §4.2 still holds in all three legs. A pre-swap launch reads
none of these four values from anywhere but its own frozen clone target, so the backwards
bound is untouched by the correction. **The claim that breaks is "one pointer, one thing",
not "a swap cannot reach backwards".**

**What it means for whoever decides:** I-1 is not the cheapest item on the inclusion list
just because it is the first. It is the item with the widest silent surface, and its setter
is the only one on the list that needs an interface change before it can check what it is
installing.

---

## 5. THE REWARD TRACKER — where it lives, and what would have to become settable

**Established from the code. It is on neither of the two places the brief names.**

- **Not on the Portal.** `rewardTracker` appears in `ArgusV4HookedPortal.sol` at `:92`, `:1187` and
  `:1319` only. All three are the *view interface* and the two F-1 / F-11 dividend guards, which read
  `rewardTracker()` off the **token clone that was created one call earlier**. The Portal holds no
  reference to a tracker implementation and no reference to the registry. `:1180-1184` says so in the
  file's own words: "The frozen Portal could not see it because it holds no reference to the registry;
  neither does this one, and it does not need one — it asks the token."
- **Not on `ArgusV4LaunchConfig`.** The whole contract is 100 lines and holds exactly one mapping,
  `configOf` (`:80`), plus `setConfig` and `configFor`. There is no address of any kind in it.
- 🔴 **It is `ArgusV4LaunchToken.trackerImpl` — `src/ArgusV4LaunchToken.sol:119`,
  `address public immutable trackerImpl`,** set once in the constructor at `:220`, cloned at `:326`
  (`address tracker = Clones.clone(trackerImpl)`) inside `_wireRewards`.

Confirmed there is no setter:

```
grep -nE "function set|trackerImpl *=|launchConfig *=" src/ArgusV4LaunchToken.sol
→ 220: trackerImpl = trackerImpl_;
  223: launchConfig = launchConfig_;
```

**POSITIVE CONTROL:** the same `function set` grep over `ArgusV4LaunchConfig.sol` and
`ArgusV4RewardTracker.sol` returns `setConfig:86` and `setShare:406`. The instrument finds setters where
setters exist, so the absence in the token is real.

It is an **immutable on the implementation**, which is why every clone reads the same value —
the token's own header says it at `:80-84` (“an immutable lives in the IMPLEMENTATION's runtime code”): "an immutable lives in the IMPLEMENTATION's runtime code, so
every clone reads the same value."

### The answer

**The Portal cannot reach the reward-tracker implementation directly, and it does not need to.**
`trackerImpl` is reachable **transitively through `tokenImpl`**, which is already inclusion item I-1.
A new reward-tracker implementation for future launches is a new `ArgusV4LaunchToken` deployed with a
different `trackerImpl_`, installed by setting `tokenImpl`.

**So this is not the finding the brief anticipated.** It is not unreachable without a new Portal — but
the reachability is *indirect*, and the spec must say so plainly, because the indirection has three
consequences nobody would guess from `DEPLOYED.md`, which lists the tracker impl as a first-class row:

1. **You cannot change the tracker without also changing the token.** They are one pointer. A round that
   only wants a tracker fix still redeploys and reinstalls `ArgusV4LaunchToken`.
2. **The registry moves with it too.** `launchConfig` is the *same shape* — `:153`,
   `ArgusV4LaunchConfig public immutable launchConfig`, set at `:223`, no setter. `DEPLOYED.md` records
   the front end finding it as `Portal.tokenImpl().launchConfig()`, "never hardcoded". **So installing a
   new `tokenImpl` silently repoints the reward registry**, and every creator's stored `RewardMode`
   becomes unreadable to new launches unless the new token names the same registry address.
   🔴 **This is a real trap and it should be a check in the setter, not a note in a runbook:** a
   `tokenImpl` setter should assert `IArgusV4LaunchToken(v).launchConfig() == tokenImpl.launchConfig()`
   unless a registry migration is intended, because the failure is exactly the silent kind — every
   affected creator lands on `RewardMode.NONE`, which is a *legal* launch, and per `Portal:1319` the
   F-11 mirror guard would then let a `dividendBps == 0` launch straight through. Nothing reverts.
   ⚠️ **AND THE CHECK CANNOT BE WRITTEN AGAINST THE INTERFACE THE PORTAL HAS.**
   `IArgusV4LaunchTokenView` (`:85-93`) declares `quoteAsset()` and `rewardTracker()` and nothing
   else, so this assertion needs a widened interface before it needs a setter. Same for
   `trackerImpl()` and for the token's `poolManager()` — see §4.5, which is where the full
   four-value radius is stated.
3. **`DEPLOYED.md` lists `ArgusV4RewardTracker (impl)` as its own row in all three deploy records**
   (`:143`, `:217`, `:393`, `:472`). That row is honest about what was *deployed*; it is misleading
   about what is *pointed at*, because nothing in the Portal points at it.

---

## 6. SIZE — measured, not estimated

Every row is a compiled build of the real Portal with the variant applied, in a scratch tree outside this
repo, at the project's own `solc 0.8.24` / `optimizer runs=200` / `evm_version=cancun`.

⚠️ **THE TABLE BELOW IS THE FIRST ROUND'S LAB, BUILT WHEN `arc-chain` WAS `84467f5`. IT IS LEFT
EXACTLY AS IT WAS MEASURED.** It has since been re-derived against `f8957e0` and the variant
sources have been rebuilt from scratch — **§6.1**, which is where the numbers to act on are.

| variant | runtime (B) | Δ vs base | margin to EIP-170 | selectors |
|---|---|---|---|---|
| **baseline** (this branch, unmodified) | **17,594** | — | **6,982** | **32** |
| `admin` slot + getter + `NotAdmin`, nothing settable | 17,639 | +45 | 6,937 | 33 |
| + 1 settable pointer (`tokenImpl`, guarded setter) | 17,941 | +347 | 6,635 | 34 |
| + 2 settable (`+lockerImpl`) | 18,074 | +480 | 6,502 | 35 |
| + 3 settable (`+splitterImpl`) | 18,195 | +601 | 6,381 | 36 |
| **+ 12h timelock, raise-only ratchet** (queue / cancel / execute / raiseDelay) | **19,241** | **+1,647** | **5,335** | **39** |
| + settable hook blob (I-4: `queueHookCode` / `executeHookCode`) | **20,353** | **+2,759** | **4,223** | **41** |

**Reading the ladder:**

- the `admin` slot is a **fixed +45**, paid once whether one pointer is settable or four;
- the **first** settable pointer costs +302 on top of that, because it carries the `quoteAsset`
  cross-check the constructor does at `:799`;
- each **additional** pointer is **+121 to +133** — cheap, because the setters share the guard;
- the **timelock plus raise-only ratchet is +1,046** over the three-pointer variant. That is the
  expensive half, and it is expensive because it is a mapping, four external functions and four errors,
  not because of the delay;
- the **hook blob (I-4) is +1,112** on its own — the single most expensive item on the list.

---

### 6.1 RE-DERIVED AGAINST `arc-chain` AT `f8957e0`

**The short answer: no runtime figure in the ladder moved, and that is a measurement with a
control rather than an argument. What moved is init code — by exactly 31 bytes, at every
rung — and the hook blob, which is the same 31 bytes.**

**What actually changed on `arc-chain` between `84467f5` and `f8957e0`:** 41 commits, and in
`contracts-ark/src/` **exactly one file** — `ArgusV4TaxHook.sol`, +43/−13.
🔴 **`ArgusV4HookedPortal.sol` IS BYTE-IDENTICAL BETWEEN THE TWO ARC-CHAIN HEADS** (`git diff
84467f5 f8957e0 -- src/ArgusV4HookedPortal.sol` is empty), **so the premise that "the dev buy
has landed on the Portal since" is not what happened.** The dev buy was already there at
`84467f5` — `ArgusV4DevBuy` is imported at `:25`, `devBuyMaxBps` is declared at `:374` and
called at `:895`, all of it present in the tree this ladder was originally built against.
The Portal did not move; its hook dependency did.

**Method.** Two labs, identical except for the arc-chain head they carry:

| lab | tree | Portal source |
|---|---|---|
| **OLD** | `contracts-ark` at `84467f5` | this branch's extracted Portal |
| **NEW** | `contracts-ark` at `f8957e0` | this branch's extracted Portal |

Both labs get `lib/` from the repo, `test/` and `script/` removed so a harness that has not
been updated for an eleventh constructor argument cannot mask a build failure — *it did mask
one on the first attempt: every rung reported the baseline's numbers because the build had
failed and `forge` served a stale artifact. The control that caught it was that V2 must
differ from V1 and did not.* Every variant is then generated from one script, written into
**both** labs, and built in both.

#### The re-derived ladder — identical in both labs, at every rung

| variant | runtime (B) | Δ vs base | margin to EIP-170 | selectors | init (NEW) | init (OLD) |
|---|---|---|---|---|---|---|
| **baseline**, unmodified | **17,594** | — | **6,982** | **32** | 26,249 | 26,280 |
| `admin` slot + getter + `NotAdmin` | 17,639 | +45 | 6,937 | 33 | 26,358 | 26,389 |
| + 1 settable (`tokenImpl`) | 17,960 | +366 | 6,616 | 34 | 26,671 | 26,702 |
| + 2 settable (`+lockerImpl`) | 18,115 | +521 | 6,461 | 35 | 26,814 | 26,845 |
| + 3 settable (`+splitterImpl`) | 18,258 | +664 | 6,318 | 36 | 26,938 | 26,969 |
| **+ 12h timelock, raise-only ratchet** | **18,909** | **+1,315** | **5,667** | **39** | 27,595 | 27,626 |
| + settable hook blob (I-4) | **19,855** | **+2,261** | **4,721** | **41** | 28,539 | 28,570 |

🟢 **THE INVARIANCE IS NOT INFERRED — IT IS BYTE EQUALITY.** For all seven rungs the compiled
runtime is identical between the two labs **not merely in length but in content**: strip the
CBOR metadata trailer and the remaining executable bytes hash the same. On the baseline the
full runtime differs in exactly **32 bytes, every one of them in the last 43 — inside the
53-byte CBOR metadata trailer**, which is a 32-byte source-set hash and its framing. The
metadata hash covers `ArgusV4TaxHook.sol`, so it was always going to move. Nothing
executable moved.

🟢 **POSITIVE CONTROL, SO THE SEVEN "IDENTICAL"s MEAN SOMETHING.** A dependency change that
*does* reach the Portal's runtime was planted and detected: `ArgusV4DevBuy.DEV_BUY_MAX_TICK_MOVE`
`13_863 → 13_861` — read by the Portal at `:334` — moved the metadata-stripped code hash
`01ac62c7… → 57e6df63…` **at an unchanged runtime length of 17,594**. Restoring the value
restored the hash. The instrument detects a dependency change, so its silence on the TaxHook
change is a finding rather than a blind spot.

#### What DID move, and it is consistent to the byte

| quantity | at `84467f5` | at `f8957e0` | Δ |
|---|---|---|---|
| `ArgusV4TaxHook` runtime | 5,206 | **5,175** | −31 |
| `ArgusV4TaxHook` **creation code** (what the store holds) | 6,109 | **6,078** | −31 |
| the hook store's runtime (`blob + 1` STOP byte) | 6,110 | **6,079** | −31 |
| Portal **init** code, every rung | see table | see table | **−31, all seven** |

The init-code delta is −31 at all seven rungs and equals the creation-code delta exactly.
That is the whole mechanism: on this branch `type(ArgusV4TaxHook).creationCode` is referenced
in the constructor and nowhere else, so the blob lives in init code, and a smaller blob is a
smaller init code and an unchanged runtime. **§7's premise is measured, not assumed, and it
is measured across a real change to the hook.**

🟢 **INDEPENDENTLY CORROBORATED BY THE REPOSITORY ITSELF.** `arc-chain` at `f8957e0` has
already moved its own pin: `test/HookCreationCodePin.t.sol:115` reads `PINNED_LENGTH = 6_078`
(was `6_109`) with a new `PINNED` hash. Two instruments that do not share a method — a
`forge build` in a scratch lab, and the client's own committed pin — give the same number.

#### The ordering did not change, and nothing crosses a threshold

Both ladders are monotonic in the same order, and the selector counts match the first
round's at **every rung — 32 / 33 / 34 / 35 / 36 / 39 / 41.** The smallest margin anywhere on
either ladder is **4,062 bytes** (first round's four-pointer design plus the unmeasured +161).
Nothing on either ladder is within 4,000 bytes of EIP-170.

#### 🔴 BUT THE LADDER IS NOT REPRODUCIBLE TO THE BYTE FROM ITS OWN DESCRIPTION, AND THAT IS A FINDING

The first round's variant sources lived in a session scratchpad and are gone. This round
rebuilt them from the descriptions in §6 and §8. The selector counts came out identical at
all seven rungs and the `admin`-only rung reproduced **exactly** (17,639 / +45 / 6,937 / 33),
so the reconstruction is faithful in shape. The middle and top rungs are not:

| rung | first round | re-derived | spread |
|---|---|---|---|
| + 1 settable | 17,941 | 17,960 | +19 |
| + 2 settable | 18,074 | 18,115 | +41 |
| + 3 settable | 18,195 | 18,258 | +63 |
| + timelock | 19,241 | 18,909 | **−332** |
| + hook blob | 20,353 | 19,855 | **−498** |

**That spread is two implementations of one design, not chain drift** — it is zero between the
two labs and non-zero between the two authors, which is the decomposition the two-lab method
buys. The first round's marginal readings (`+121 to +133` per extra pointer, `+1,046` for the
timelock, `+1,112` for the blob) become `+155 / +143`, `+651` and `+946` here. **Nobody should
treat any single rung as "the cost of the design" to better than about ±500 bytes.** What is
robust across both is the *shape*: the admin slot is a fixed and trivial +45, additional
pointers are cheap and roughly equal, and the timelock and the hook blob are each an order of
magnitude more expensive than a pointer. The decision-relevant quantity is the margin, and it
is ≥4,000 bytes on every rung of both ladders — so this uncertainty does not reach the
decision.

#### ⚠️ ONE REBASE HAZARD, WORTH ONE LINE IN WHATEVER SHIPS

`6,109` / `5,206` / `6,110` appear at **21 sites** across the files this branch adds or
changes, this document excluded: five in `src/ArgusV4HookedPortal.sol` itself (`:828`,
`:900`, `:901`, `:908`, `:1797`), five in `EXTRACTION_REPORT.md`, five in
`REMEDIATE_HOOK_BLOB_EXTRACTION.md`, five across three test files and one in `DEPLOYED.md`.
All become stale the moment the branch is rebased. Exactly **one** of them is a hard assertion rather than prose —
`HookCreationCodePin`'s `PINNED_LENGTH` — and the branch does not touch that file, so a rebase
takes `arc-chain`'s already-corrected version and the pin lands right. **The test will be
green and the comments will be wrong**, which is the class this repository has been
correcting all week. `PortalHookStoreGuards.test_S3` also survives — it asserts a ratio, and
`24,576 / 6,079 = 4.04` where its comment says 4.02.

🔴 **THE REBASE HAS NOW HAPPENED — ONTO `7a0cf93` — AND THIS PREDICTION LANDED. MEASURED
AFTER IT: 17 sites, not 21, and they are still there.** `git grep` for the three numbers across
`src/*.sol`, `test/` and `*.md`, this document excluded: **5** in `src/ArgusV4HookedPortal.sol`,
**4** in `EXTRACTION_REPORT.md`, **3** in `REMEDIATE_HOOK_BLOB_EXTRACTION.md`, **2** in
`test/PortalHookStoreGuards.t.sol`, **2** in `test/fork/AuditV4HookedPortal.t.sol`, **1** in
`test/PortalHookBlobIdentity.t.sol`. The count fell from 21 to 17 because `DEPLOYED.md` was one of
the files the rebase merged, and it took `arc-chain`'s corrected copy. **Both halves of the
prediction held exactly:** `HookCreationCodePin.t.sol:115` reads `PINNED_LENGTH = 6_078` and is
green, and `PortalHookStoreGuards.t.sol:309` still carries the comment `24,576 / 6,110 = 4.02x`
against a live ratio of `24,576 / 6,079 = 4.04`. **Seventeen comments are wrong and every test is
green — which is precisely why this hazard was written down before the rebase rather than after.**
Repairing them is a mechanical pass and is deliberately NOT done here: this branch is a measurement
round, and rewriting 17 comment sites across six files would put an unreviewable diff on top of the
thing being reviewed.

### 6.2 RE-CHECKED AGAINST `arc-chain` AT `7a0cf93` (the PR #32 merge)

**Short answer: nothing in §6.1 moved. The ladder stands at the new head, and unlike §6.1 this
did not need a two-lab rebuild — the reason it did not is itself the measurement.**

`arc-chain` advanced `f8957e0 → 7a0cf93`, five commits, of which `7a0cf93` is the PR #32 merge
*"The library was never an artefact, and four Portals on Arc have been delegatecalling into it
since 2026-09-07"*.

**What changed under `contracts-ark/src/` in that range: exactly one file** —
`ArgusV4HookedSplitter.sol`, +208/−124. 🔴 **`ArgusV4HookedPortal.sol` AND
`ArgusV4DevBuy.sol` ARE BOTH BYTE-IDENTICAL BETWEEN `f8957e0` AND `7a0cf93`** (`git diff
f8957e0 7a0cf93 --` on each is empty). So the two sources the ladder is built out of did not
move at all.

⚠️ **THAT IS NOT SUFFICIENT ON ITS OWN, AND ASSUMING IT WOULD HAVE BEEN THE ERROR THIS DOCUMENT
KEEPS CATCHING.** `ArgusV4HookedSplitter.sol` **is in the Portal's compiled metadata source
set** — 27 sources, and the Splitter is one of them, alongside `ArgusV4TaxHook.sol` and
`libraries/ArgusV4DevBuy.sol`. A source in that set moves the metadata hash even when it moves
no executable byte, which is exactly the mechanism §6.1 documented for the TaxHook. So the
Splitter change *could* have reached the Portal artifact and had to be measured, not reasoned
about.

**Method — one variable, isolated.** Rather than rebuild two labs, revert `src/ArgusV4HookedSplitter.sol`
alone to its `f8957e0` content in the working tree, `forge build --force`, hash the Portal's
runtime with both `__$…$__` library placeholders zeroed and the CBOR trailer stripped, then
restore and rebuild.

| tree | Portal runtime (B) | link placeholders | CBOR trailer (B) | metadata-stripped SHA-256 |
|---|---|---|---|---|
| `HEAD` (Splitter at `7a0cf93`) | **17,594** | 2 | 53 | `c5bf61b0d09d6105e9638068…` |
| Splitter reverted to `f8957e0` | **17,594** | 2 | 53 | `c5bf61b0d09d6105e9638068…` |
| restored | **17,594** | 2 | 53 | `c5bf61b0d09d6105e9638068…` |

**Identical. The Splitter change does not reach the Portal's executable bytes.**

🟢 **POSITIVE CONTROL, RUN ON THE SAME INSTRUMENT IN THE SAME SESSION, BECAUSE A ROW OF THREE
IDENTICAL HASHES IS ALSO WHAT A BROKEN REBUILD LOOKS LIKE.** §6.1's own control was re-run
here: `ArgusV4DevBuy.DEV_BUY_MAX_TICK_MOVE` `13_863 → 13_861` moved the stripped hash
`c5bf61b0d09d6105e9638068… → ef44cad04c3fbeaa60da5f73…` at an unchanged runtime length of
**17,594**, and restoring the constant restored the hash. The instrument detects a dependency
change reaching the Portal. **Its silence on the Splitter is therefore a finding and not a
stale artifact** — which matters, because §6.1 records that this exact lab once served a stale
artifact through a failed build and reported the baseline's numbers at every rung.

🟢 **AND THE REPOSITORY'S OWN INSTRUMENT AGREES, INDEPENDENTLY.**
`test/HookCreationCodePin.t.sol:115` reads `PINNED_LENGTH = 6_078` at `f8957e0`, at `7a0cf93`
and at this branch's `HEAD` — unchanged across the merge. The hook creation code that §6.1's
`−31` column is about did not move again.

**Therefore every figure in §6.1's ladder — runtime, Δ, EIP-170 margin, selectors, and both init
columns — carries over to `7a0cf93` unchanged, and the baseline is still 17,594 / 6,982 / 32.**

⚠️ **What was NOT re-run at `7a0cf93`:** the seven-variant two-lab rebuild itself. §6.1's
fourteen builds were not repeated. The claim here is narrower and should be read as narrow — *the
inputs to that ladder are unchanged, proven by byte equality on the one input that could have
moved* — rather than as a fresh derivation of the ladder.

---

### The question the brief asks

> If per-launch `quoteAsset` were later added at its measured +161 bytes, does it still fit?

**Yes, with room, on either shape — and now on either ladder, which is four answers and all
four are yes:**

| design | ladder | runtime | + 161 | margin left |
|---|---|---|---|---|
| 3 settable pointers + 12h timelock + ratchet | first round | 19,241 | **19,402** | **5,174** |
| 3 settable pointers + 12h timelock + ratchet | re-derived (§6.1) | 18,909 | **19,070** | **5,506** |
| 4 settable pointers (incl. hook blob) + timelock + ratchet | first round | 20,353 | **20,514** | **4,062** |
| 4 settable pointers (incl. hook blob) + timelock + ratchet | re-derived (§6.1) | 19,855 | **20,016** | **4,560** |

The worst of the four leaves **4,062 bytes**, so the ±500-byte spread between the two ladders
(§6.1) cannot change the answer. **The +161 itself is still not a measurement — see the
provenance note immediately below, which this round did not close.**

⚠️ **PROVENANCE ON THE +161: I COULD NOT FIND IT IN THIS TREE.** A grep for `161` across
`contracts-ark/*.md` returns nothing matching a byte measurement. It is used above as the brief's
figure, arithmetic only. **If that number is load-bearing for a decision, re-measure it** — everything
else in this table was.

### Two size facts that are not bytes

- 🔴 **The surface pin WILL go red, and that is the pin working.**
  `test/unit/HookedPortalUnlockSurface.t.sol:297,308,396` pins the hooked Portal's external surface at
  **exactly 32 entries**. Measured: the unmodified artifact has **32 function entries** — the pin and the
  compiled ABI agree, so the pin is a live instrument. The three-pointer + timelock design takes it to
  **39**; the four-pointer design to **41**. The spec must state the new number and the reviewer must
  approve it as a number, not let a test be relaxed to whatever the build produced. This is the same
  discipline `:381-386` records for `hookStore` being `private` — two public getters took the surface to
  34 and the pin went red, and the fix was to obey the pin, not to move it.
- **New storage appends cleanly.** `forge inspect storageLayout` shows only `launches` (slot 0) and
  `allTokens` (slot 1). OZ 5.6.1's `ReentrancyGuard` uses a namespaced slot
  (`_reentrancyGuardStorageSlot()`, `ReentrancyGuard.sol:59`), so it occupies no numbered slot and
  cannot be collided with. `admin`, `timelockDelay` and the queue mapping land at slot 2 onward.

---

## 7. 🔴 THE ONE PLACE THE DESIGN DOES NOT CARRY ITS OWN PROOF — I-4

The constructor proves the hook blob twice, at `:845-862`:

```solidity
bytes memory hookCode = type(ArgusV4TaxHook).creationCode;
...
if (keccak256(store_.code) != keccak256(abi.encodePacked(bytes1(0x00), hookCode)))
    revert HookStoreMalformed();
if (keccak256(_readHookCode(store_, hookCode.length)) != keccak256(hookCode))
    revert HookStoreUnreadable();
```

Both comparisons are against `type(ArgusV4TaxHook).creationCode` — a **compile-time literal**. The whole
point of the extraction on this branch is that the literal is referenced *in the constructor and nowhere
else* (`:842-846`), so the blob lives in init code and never in the runtime — **6,109 bytes on
this branch, 6,078 after the rebase (§6.1), still 6,078 at `7a0cf93` (§6.2), and the
extraction's premise was measured across that very change rather than assumed.**

**A runtime setter therefore cannot reproduce that proof.** There is no on-chain copy of the audited hook
to compare against. What survives is only the weaker half:

- `HookStoreMalformed` degrades from *"these bytes are the audited `ArgusV4TaxHook`"* to
  *"these bytes are the ones the admin just submitted"*;
- `HookStoreUnreadable` — the round-trip through the production reader — **survives intact and is still
  worth having**, because it catches a truncated or mis-offset store independently of who authored the
  bytes.

The measured variant in §6 implements exactly that: `queueHookCode(bytes calldata)` deploys the store,
runs both checks *against the admin's own submission*, and queues `(store, length)` behind the delay.
It is honest about what it proves.

**The consequence to put in front of whoever decides:** for I-1 through I-3, the timelock is what makes a
malicious swap *visible* for the delay window. For I-4 it is **the only thing that makes it visible at all**,
because the contract can no longer tell an audited blob from an arbitrary one. `ArgusV4TaxHook` is the
contract that runs on every trade, computes the tax, and settles the token leg inside `PoolManager.swap`.
**I-4 is a different risk class from I-1/I-2/I-3 and should be decided separately**, with the honest
statement being: *the delay window plus an off-chain hash pin (`test/HookCreationCodePin.t.sol`, which
`DEPLOYED.md` records as carrying the hash before each broadcast) is the whole control.*

The alternative that keeps the constructor's proof is the status quo: a hook change stays a new Portal,
which is what all three deploys of 2026-09-07 already were.

---

## 8. WHAT I MEASURED, WHAT I REFUSED TO CONCLUDE, AND WHERE MY OWN INSTRUMENTS WERE WRONG FIRST

### Measured
- The pointer set, from `forge inspect storageLayout` and the artifact's `immutableReferences`:
  **12 immutables, 2 storage slots**. My hand-derived list agrees at both counts. Re-checked
  against `f8957e0`: still 12 and 2.
- **SECOND ROUND.** `ArgusV4LaunchToken` carries **four** immutables — the artifact's
  `immutableReferences` says four and the source declares four — with **no setter for any of
  them**, positive control firing. That is what makes I-1 four pointers and not one (§2, §4.5).
- **SECOND ROUND.** Selector occurrences counted in compiled runtimes rather than reasoned
  about: `trackerImpl()` 0 on the Portal / 1 on the token, `launchConfig()` 0 / 2,
  `rewardTracker()` **2** / 1. The two on the Portal are outbound calls at `:1187` and `:1319`,
  not a pointer — **and they refute the shape of the claim this round was handed** (§2 I-1).
- **SECOND ROUND.** The whole size ladder rebuilt from scratch and run in **two labs** —
  `arc-chain` at `84467f5` and at `f8957e0` — seven variants each, fourteen builds. Runtime
  identical at every rung, and identical as **bytes** once the metadata trailer is stripped,
  with a planted dependency change proving the comparison can fail (§6.1).
- **SECOND ROUND.** `ArgusV4TaxHook` 5,206 → 5,175 runtime and 6,109 → 6,078 creation code;
  Portal init code −31 at all seven rungs, equal to the creation-code delta exactly.
  Corroborated by `arc-chain`'s own `HookCreationCodePin.t.sol:115`, which already reads 6,078.
- **THIRD ROUND, after the rebase onto `arc-chain` `7a0cf93`.** `ArgusV4HookedPortal.sol` and
  `ArgusV4DevBuy.sol` are byte-identical between `f8957e0` and `7a0cf93`; the only `src/` change is
  `ArgusV4HookedSplitter.sol`, which **is** in the Portal's 27-source metadata set and therefore had
  to be measured rather than dismissed. Reverting it alone leaves the Portal's runtime identical at
  17,594 bytes and identical as metadata-stripped bytes (`c5bf61b0…`), with the
  `DEV_BUY_MAX_TICK_MOVE` control firing on the same instrument in the same session (§6.2).
- **THIRD ROUND.** The rebase hazard this document predicted for itself **landed and was measured
  after the fact**: 17 stale `6,109`/`5,206`/`6,110` sites across six files, `PINNED_LENGTH = 6_078`
  green, and `PortalHookStoreGuards.t.sol:309`'s `4.02x` comment still wrong against a live `4.04`
  (§6.1's hazard block).
- **THIRD ROUND.** `ArgusV4DevBuy` added to the exclusion list as a **non-pointer** — two 20-byte
  link slots at runtime offsets 2660 and 4421 from `deployedBytecode.linkReferences`, two call sites
  (`:1070`, `:1634`), and a compile-time constant read at `:334` that consumes no slot (§3).
- The baseline size, **17,594 / margin 6,982 / 32 selectors** — reproducing the brief's figures exactly,
  and reproducing them a second time inside the scratch lab before any variant was cut.
- Seven compiled size variants (§6). Every "+N bytes" is a build, not an estimate.
- Zero callbacks from any launched contract into the Portal, **with a positive control that fires**.
- No setter for `trackerImpl` or `launchConfig` on the token, **with a positive control that fires**.
- The four portal-gated latches and their spend sites, by line.
- `SNIPE_WINDOW = 3` (`TaxHook:522`) and `_snipeTaxBps` returning 0 past it (`:1068`).

### Refused to conclude
- **I did not verify anything on chain.** Every address in `DEPLOYED.md` is a document. The live hooked
  Portal is recorded as `0x7A17Ab01…` with treasury `0x934DEA9A…`; I read that, I did not read chain 5042.
- **The Safe `0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB` appears nowhere in this repository** — a
  case-insensitive grep across the whole tree returns zero hits. I cannot confirm from the code that it
  is a 2-of-3, that it is live, or that it differs from the recorded treasury (it does differ from
  `0x934DEA9A…`, which is the only thing I can say). My measured variants used a separate `admin`
  address; that choice is the spec's, not mine to validate.
- **The +161 bytes for per-launch `quoteAsset` is the brief's number, not mine.** I could not locate the
  measurement in this tree and I did not re-derive it. **Still true after the second round — I
  re-derived the ladder and did NOT build this variant.** All four fit answers in §6 are
  arithmetic on somebody else's byte count. It is the one number in this document that has
  never been compiled.
- **SECOND ROUND: I could not reproduce the first round's variant sources, and I did not tune
  mine until they matched.** The scratchpad lab is gone. The reconstruction agrees on selector
  count at all seven rungs and reproduces the `admin` rung exactly, and differs by up to 498
  bytes at the top. I report both ladders rather than picking the one I like; **any rung quoted
  to the byte as "the cost of the design" is overclaiming, mine included.**
- **I did not run the test suite.** `npm`/`forge test` was not invoked; the surface-pin numbers come from
  reading the test file and counting the compiled ABI, not from a red or green run. The claim "the pin
  will go red at 39" is arithmetic over a measured 32 and a measured 41, not an observed failure.
- **I did not measure gas.** Converting four immutables to storage adds four SLOADs per launch on a
  transaction that already deploys five contracts. It is certainly small relative to that; I did not
  quantify it and will not assert it.

### Where my own instruments were wrong first (second round first, then the first round's)

- 🔴 **SECOND ROUND: MY FIRST LADDER RUN WAS ENTIRELY FICTIONAL AND IT PRINTED SEVEN CONFIDENT
  ROWS.** `forge build --skip test` did not skip `test/utils/ArgusV4HookedPortalHarness.sol`,
  which passes ten constructor arguments to a Portal that now wants eleven. Every build failed,
  `forge` left the previous artifact on disk, and my reader parsed it — so all seven variants
  reported the baseline's 17,594 / 32 selectors. **The only reason this is a paragraph and not
  a shipped table is that V2 must differ from V1 by construction and did not.** A rung that
  cannot fail is not a measurement; the fix was to delete `test/` and `script/` from the labs
  and to make a non-zero exit stop the run instead of falling through to a stale file.
- ⚠️ **SECOND ROUND: my first positive-control patch did not compile and I nearly read the
  failure as a result.** `perl -pi -e` matched a substring and produced `9999_863`, which does
  not fit in `int24`. The build failed loudly, which is the only reason it did not become
  evidence. The control that finally fired was `13_863 → 13_861`.
- ⚠️ **SECOND ROUND: the premise I was handed — "the dev buy has landed on the Portal since" —
  is not what the diff says.** The Portal source is byte-identical across the two arc-chain
  heads and the dev buy was already present at `84467f5`. I checked it rather than reciting it,
  and the re-derivation stands either way; but a spec written from the premise would have been
  describing a change that did not happen.
- 🔴 **My first size measurement gave the wrong per-pointer cost, and I would have shipped it.** The
  first variant made `tokenImpl` settable *and* introduced the `admin` slot in the same build, reading
  **+345 bytes for "one settable pointer"**. That number is wrong as a marginal cost: +45 of it is the
  admin slot, which is paid once regardless. I caught it only by going back and adding an
  `admin`-only control with nothing settable. **The true marginal cost of the second and third pointers
  is 121–133 bytes — roughly a third of what my first reading implied.** A spec built on the first
  number would have priced a four-pointer design about 600 bytes too high.
- **My first variants used `admin = treasury_` as a shortcut**, which conflates the admin key with the
  money destination — precisely the confusion §3 exists to prevent. I re-measured with `admin_` as a real
  eleventh constructor argument with its own zero-check: **identical runtime, 17,639.** The shortcut did
  not contaminate the ladder, but only because I checked; I had no right to assume it.
- **I planned to estimate §6 and measured it instead.** The brief asked for an estimate. An estimate of a
  contract's runtime size across an optimiser is a guess, and this contract has 6,982 bytes of margin —
  a decision that turns on whether something fits deserves a build.
- **The brief's `[1,1000]` premise for `treasuryBps` is stale** (§0). I checked it against `:748` rather
  than reciting it, which is the only reason this document does not repeat it.
