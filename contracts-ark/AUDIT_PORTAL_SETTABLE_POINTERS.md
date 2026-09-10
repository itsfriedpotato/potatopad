# AUDIT — PORTAL SETTABLE POINTERS

**Subject:** `feat/portal-settable-pointers` at **`a8e76df`**, `src/ArgusV4HookedPortal.sol`.
**Round:** ADVERSARIAL AUDIT. I did not write this branch. Everything below was run on this tree
at that tip, or read live from chain 5042, and every number is the one I measured rather than the
one `PORTAL_SETTABLE_POINTERS.md` reports.
**Chain:** nothing was deployed, broadcast or signed. Two read-only endpoints were used: `eth_call` /
`eth_getStorageAt` against `https://rpc.arc-scan.org` (chainId **5042**, head **20,014,106**), and
`forge test --fork` at the repository's pinned block. No key exists in this session.
**Repairs:** none. Two PoC test files were written, run, and **deleted**; their full source is in §9
so every claim here is re-runnable. `src/` is byte-identical to `a8e76df` — verified by
`git status` after each experiment.

---

## 0. THE VERDICT IN FIVE LINES

1. 🔴 **The central reachability argument is FALSE and I have a passing test.** `executePointer`'s
   comment says a candidate cannot lose its code between queue and execute. **It can** — EIP-6780,
   same-transaction create → `queuePointer` → `selfdestruct` — and a **codeless `lockerImpl`
   installs cleanly** twelve hours later. The guard that was deleted for being unreachable was the
   reachable one. §1.
2. 🔴 **Meanwhile a guard that genuinely IS unreachable shipped, in the runtime, on the new admin
   path.** `_assertHookStore` guard (2) cannot fire when guard (1) passes. Deleting it leaves **664
   of 665 tests green**, and the one red is a **string count over the source file**. §2.2.
3. 🔴 **The empty-blob refusal is one byte deep.** `queueHookCode(hex"00")` is accepted and produces
   exactly the state that refusal says it exists to prevent. MS13 — the two-edit mutant — names a
   property the shipping code does not have. §2.3, §5.2.
4. 🟢 **I verified the Safe. It is what the deploy assumed** — SafeL2 v1.4.1, **2-of-3**, no modules,
   no guard — so §7 item 1 and §8 item 3 are **closed**. 🔴 **But the deployer of record is one of
   the three owners, the other two have never transacted on Arc, and the Safe's nonce is 0.** §4.
5. 🟢 **I drove the launch.** Cold, at the pinned block, with a control: **+8,841 gas, 0.309%.** The
   build's arithmetic (~8,000, ~0.33%) is **confirmed and was slightly conservative** — and the
   instrument it pointed the verification round at would have reported **+2,841**, understating it
   **3.1×**. §7.

**Every number in the build document reproduced exactly.** Sizes, tests, anchors, census, mutants,
all three gates. §7. The defects above are in the arguments and in the guards, not in the arithmetic.

---

## 1. THE CENTRAL CLAIM

> *"a real record byte-identical over ten words after all three pointers move"*

### 1.1 🟢 The bound holds, and I re-derived the leg the build cited rather than measured

`PORTAL_SETTABLE_POINTERS.md` §2.1 marks leg 2 — no launched contract calls back into the Portal —
as another window's measurement, cited not re-derived. I re-derived it here, with a firing control:

```
grep -nE "^[^/]*\b(portal|_portal)\b\s*\.\s*[a-zA-Z]" \
  src/ArgusV4TaxHook.sol src/ArgusV4HookedSplitter.sol \
  src/ArgusV4HookedLocker.sol src/ArgusV4LaunchToken.sol
  -> ZERO matches
```

**Positive control, same instrument, same run:** `ArgusV4LaunchToken.sol:315`'s
`try launchConfig.configFor(owner_)` is found by the same shape of search, so the sweep detects a
launched contract calling out where one does. The absence is real.

Every named surface the brief asked me to attack holds:

| surface | reads | pointer-dependent? |
|---|---|---|
| `poolIdFor(token, hook)` | `quoteAsset` (immutable), `POOL_FEE`, `TICK_SPACING`, both arguments | **no** |
| `predictToken(creator, salt, hook)` | `_grindSalt` over `tokenImpl` (immutable) | **no** |
| `predictSplitter(creator, salt)` | `splitterImpl` | **yes, and correctly so** — it is a forward prediction, and `Launch.splitter` is what a returned launch is read by |
| EIP-1167 clone path | the implementation address inside the clone's own 45 bytes | **no** |
| `ArgusV4TaxHook.sol:905` opening-tax exemption | the hook's own `portal` and `splitter` **immutables**, both fixed at hook construction; `SNIPE_WINDOW = 3` s | **no** |
| `Launch` struct | stores `locker`, `hook`, `splitter` as VALUES at slot 0 | **no** |

Storage layout re-read from the compiler, not from the document: `launches` slot **0**, `allTokens`
slot **1**, then `lockerImpl`+`timelockDelay` packed at **2**, `splitterImpl` **3**, `hookStore`
**4**, `hookCodeLength` **5**, `pointerEta` **6**. Slots 0 and 1 do not move. Confirmed.

### 1.2 🔴 A-1 — THE REACHABILITY ARGUMENT FOR DELETING `_assertCandidate` AT EXECUTE IS REFUTED

`src/ArgusV4HookedPortal.sol:1420-1428` argues the guard is unreachable, condition by condition:

> *"ZERO / NO CODE — `value` is fixed in the op key, and code cannot leave an account. Post-Cancun
> `SELFDESTRUCT` deletes code only in the transaction that created the account, and **no candidate
> here is created in the transaction that executes it**."*

**The sentence names the wrong transaction.** EIP-6780 requires create and destroy to share a
transaction — it says nothing about the *execute* transaction. Create the candidate, queue it, and
destroy it **all inside the queueing transaction**: `queuePointer` sees code and passes the F-5
check; the account is deleted when that transaction ends; twelve hours later `executePointer`
installs an address with `code.length == 0`, because it no longer looks.

**MEASURED — `test_POC1`, passing, source in §9.1:**

```
POC1: lockerImpl installed with code.length = 0
[PASS] test_POC1_codelessLockerImplInstalledThroughAValidQueue()
[PASS] test_POC1b_sameRouteReachesSplitterImpl()
```

The same test carries its own control in both directions:

- **the deleted guard would have caught it** — after the destruction, `queuePointer(LOCKER_IMPL,
  candidate)` on the *same* address reverts `InvalidConfig`, asserted by selector. The refusal that
  exists at queue is exactly the refusal that was removed at execute;
- **the queue is genuinely live** — `pointerEta[pointerOp(...)] > 0` is asserted before the warp,
  so the install is not passing through an empty mapping read.

**Realisability with the actual 2-of-3.** The PoC's `SafeBatch` *is* the admin, so `msg.sender` at
`queuePointer` is the admin. With the real Safe the equivalent is **one** `execTransaction` with
`operation = DELEGATECALL` into a deploy helper: the helper's code runs in the Safe's context, so
the CREATE is the Safe's and the call to `queuePointer` carries `msg.sender == Safe`. That is the
ordinary Safe batching path — it is what MultiSend is. Three separate Safe transactions would NOT
work, because EIP-6780 needs one.

**Severity, stated honestly.** This is admin-only; no external party can reach it. It is a footgun
and an argument defect, not an exploit. But:

- the harm if it lands is **F-5 exactly** — this repository's own measured result, that a Portal
  with a codeless `lockerImpl` "launches GREEN with the entire locked supply permanently
  unreachable", because an EIP-1167 clone of a codeless implementation initialises successfully and
  `extcodesize` on the clone cannot see it;
- the build **asked** for this argument to be verified or refuted, and cited `SpinnerWheel`'s F-15
  ruling as precedent. F-15's ruling was about a guard whose *mutant survives*. This guard's mutant
  does not survive — §9.1 is the test that kills it;
- restoring `_assertCandidate(kind, value)` in `executePointer` costs, by the build's own R2/R4
  ladder, on the order of tens of runtime bytes against **3,977** of margin.

🟢 **One leg of the argument DOES hold and I could not break it.** `PointerUnchanged` cannot become
true between queue and execute: `pointerEta` is keyed by `keccak256(kind, value)`, `_writePointer`
is the only writer of the three pointers and is reached only from `executePointer` through a queue
entry it deletes first. The build was right about the condition it thought was the hard one and
wrong about the one it treated as obvious.

### 1.3 🔴 A-3 — THE BOUND IS ON-CHAIN ONLY, AND ONE OFF-CHAIN READER'S INVARIANT IS BROKEN

§2.2 closes with **"No `ark-web` file is modified by this branch"** and treats that as the safety
statement. It is true, and it is not the safety statement. Two `ark-web` files rest their
correctness on the sentence this branch makes false, and they say so in those words:

`ark-web/lib/arc.ts:336-338`:
> *"WHY A LIST OF PORTALS AND NOT A READ. The splitter is a `Clones.cloneDeterministic` off
> `ArgusV4HookedPortal.splitterImpl`, **which is `immutable` with no setter and no upgrade path, so a
> new splitter build can only reach chain as a NEW PORTAL** — which partitions the two behaviours by
> Portal address exactly."*

`ark-web/lib/fees.ts:100-102` repeats it as the justification for the `claimOnly` field.

`portalIsClaimOnly(portal)` is therefore a **per-Portal boolean answering a per-launch question**.
Once `splitterImpl` is settable, one Portal address clones the push build before the pointer moves
and the claim-only build after it, and `CLAIM_ONLY_PORTALS` cannot express that. The consequence is
the exact inversion `arc.ts` describes two paragraphs earlier: a balance in `claimableQuote6` means
**"a transfer FAILED to deliver"** on one build and **"the ordinary healthy state"** on the other —
*"Same mapping, same ABI, opposite news."*

**This is not hypothetical.** Both `arc-chain` and this branch already carry the claim-only splitter
(`_accrueQuote` present in both), and `arc-chain` has moved further still (#47, #48). The moment
Portal #5 ships with settable pointers, "which splitter build did THIS launch clone" becomes a real
question that nothing on chain and nothing in `ark-web` answers.

**Not this branch's code to fix, and the audit's to rule on:** either the splitter gains a version
marker readable per clone, or `claimOnly` moves from a Portal lookup to a per-launch resolution, or
`splitterImpl` is dropped from the settable set. §2.2's scope check ("does `ark-web` still decode?")
was the right check and it was not the whole question.

### 1.4 ⚠️ A-4 — "mid-flight" is reachable, and I could not make it matter

`launch()` is `nonReentrant`; the five admin entry points deliberately are not (`test_HP2b`). The
dev-buy refund is a native `call` to the creator inside the launch frame — `launch`'s own comment at
the `QuoteConsumed` check says *"Reached after the refund, so the creator's own fallback has already
run"*. So an admin that is also the creator can call `executePointer` **from inside a launch**.

Everything after that point reads only values already resolved into `Built memory`, so I could not
build a consequence. Recorded anyway, because the atomicity argument rests on **ordering**, not on a
guard, and there is no test that would go red if a line reading a pointer were added after the
refund.

---

## 2. `queueHookCode`

### 2.1 🔴 B-1 — WHAT AN ADMIN CAN INSTALL IS: ANYTHING

Both guards compare the store against **the caller's own bytes**. Neither says anything about what
those bytes *are*. The build discloses the degradation; what it does not spell out is the reach.

**MEASURED — `test_POC5`, passing, source in §9.2.** `type(NotAHook).creationCode` — a contract with
no hook interface at all, whose constructor takes no arguments so the nine encoded ones are trailing
data it ignores — passes both guards, and:

```
assertEq(hookInitCodeHash(...),
         keccak256(abi.encodePacked(adminBytes, abi.encode(nine args))))   // PASSES
```

asserted against an **independently rebuilt preimage**, not against the Portal's own arithmetic. So
every future launch CREATE2s whatever contract those bytes construct, into a v4 hook slot with
`afterSwap` and `afterSwapReturnDelta` permissions, called on every trade of that pool forever.

**The header's "It cannot pause, cannot upgrade, cannot move value" needs its second clause read
carefully.** It is true of launches that have already returned — §1.1 above holds. For *future*
launches the hook, the splitter and the locker **are** the value path, and all three are now
admin-chosen. The honest sentence is: *the admin cannot touch a launch that exists, and decides
entirely what the next one is made of.*

### 2.2 🔴 B-2 — GUARD (2) CANNOT FIRE, AND NO BEHAVIOURAL TEST CAN SEE IT

Guard (1) is a whole-content equality: `keccak256(store_.code) == keccak256(0x00 || hookCode)`. Given
it, the store's runtime is exactly `n+1` bytes, byte 0 is `STOP`, bytes `1..n` are `hookCode`. Guard
(2) does `extcodecopy(store, dest, 1, n)` and compares to `hookCode`. **That is forced.** Guard (2)
cannot fail when guard (1) passes — not "unlikely to", *cannot*.

**MEASURED.** Deleted guard (2) from `_assertHookStore`, rebuilt, ran `make test`'s exact command:

```
forge test --no-match-path 'test/fork/*'
  -> 664 passed, 1 failed
[FAIL: guard (2) HookStoreUnreadable is gone, moved or duplicated: 0 != 1]
      PortalHookStoreGuards.test_S2_theDeployTimeRefusalsAreStillInTheSource
```

The single red is `vm.readFile(SUBJECT)` followed by `_count(src, GUARD_2)` — **a string count over
the source file.** Not one of the 665 tests distinguishes a Portal that has guard (2) from a Portal
that does not, by behaviour.

🔴 **This is the same doctrine the build applied to `executePointer`, applied backwards, in both
directions at once.** §1.1 of the build document: *"a guard nothing can reach … its mutant survives
and the coverage it appears to add is imaginary."* That description fits guard (2) exactly and does
not fit the guard that was deleted (§1.2). The build removed the reachable one and kept the
unreachable one, and the unreachable one now sits in the **runtime** — `queueHookCode` is the reason
`_assertHookStore` left the init code at all, and the build measures that move at **+1,077 bytes**.

⚠️ **The framing is also inverted.** The NatSpec says *"WHAT SURVIVES INTACT ACROSS BOTH CALLERS is
guard (2) … it is worth exactly as much on the runtime path as it is on the deploy path."* Guard (2)
is worth zero on both paths. Guard (1) is what does the work, and it is what degrades — from "these
bytes are the audited hook" to "these bytes are the ones the admin submitted".

Tree restored; `git status` clean after the experiment.

### 2.3 🔴 B-3 — THE EMPTY-BLOB REFUSAL IS ONE BYTE DEEP

`queueHookCode`'s refusal is defended in its own comment:

> *"A zero-length blob … produces a Portal whose every future launch CREATE2s the nine encoded
> arguments with no program in front of them."*

**MEASURED — `test_POC6`, passing, §9.2.** `queueHookCode("")` reverts `InvalidConfig`, as designed.
`queueHookCode(hex"00")` **is accepted**: the store's runtime is `0x00 0x00`, length 2, which clears
`_assertCandidate`'s `< 2` floor. The installed blob is a single `STOP`, and the init code every
future launch CREATE2s is *one STOP byte followed by the nine encoded arguments* — the named state,
reached with one byte.

`_deployHook` (`:1937-1951`) then checks **only** `hook != address(0)` and the flag mask. **There is
no `extcodesize` check on the produced hook.** A CREATE2 whose init code begins with `STOP` returns a
non-zero address with an empty runtime, and the launch does not die until v4's `Hooks` library fails
to decode a selector from a call to an account with no code — three contracts later, with a revert
that names none of this.

That is a brick and not a theft, and the build says bricking is the risk it is refusing. The finding
is that **it does not refuse it**: the check bounds a length, not a program.

### 2.4 ⚠️ B-4 — `_assertCandidate` IS DEAD ON THE `HOOK_STORE` PATH

Reached from `queueHookCode`, all three conditions are structurally satisfied:

| condition | why it cannot fire |
|---|---|
| `value == address(0)` | `_deployHookStore` already reverts `HookStoreDeployFailed` on a zero `create` return |
| `code.length < 2` | `hookCode.length >= 1` is enforced one line earlier, so store code is `>= 2` |
| `value == _currentPointer(kind)` | a fresh `create` at a new Portal nonce can never equal the incumbent store |

The third has a second consequence, measured in **`test_POC7`**: submitting **identical bytes twice**
produces **two different stores** and reinstalls the same hook at a new address. `PointerUnchanged`
never protects the hook pointer, and every submission leaves another abandoned store on chain.

Only the `< 2` floor has any job at all, and only as a second spelling of §2.3's refusal under
mutation (MS13). It is not defence in depth; it is the same one-byte-deep bound written twice.

### 2.5 🟢 B-5, B-6 — the census disclosure is accurate, and the mitigation is real

**Confirmed independently.** `tools/remediate-v4-token/ordering-census.mjs:249` matches
`YUL_SENDING = new Set(["call", "callcode", "delegatecall"])`. `create` and `create2` are absent, so
the census cannot see `queueHookCode`'s create — nor `_deployHook`'s create2, nor the constructor's.
**Positive control:** `delegatecall` *is* in the set, so the matcher does detect a Yul send where one
exists; the blindness is specific to creates. §7's disclosure is exactly right and **"160 / 41 / 0,
unchanged" must not be read as coverage of `queueHookCode`.**

Two properties in the design's favour that the document undersells:

- **No admin byte executes at queue time.** The 10-byte init stub `61 LLLL 80 600A 3D 39 3D F3`
  `CODECOPY`s from offset 10 and `RETURN`s. The payload is never entered, so there is no reentrancy
  and no constructor-side effect from `queueHookCode`'s create.
- **A submission is fully recoverable during the twelve hours.** `HookCodeStored` carries
  `keccak256(hookCode)`, and the bytes themselves are `eth_getCode(store)` minus the leading `STOP`.
  A watcher can reconstruct and diff the exact submission against the reviewed hook before the delay
  elapses. That is the strongest part of the mitigation and it genuinely works.

---

## 3. THE TIMELOCK

### 3.1 🟢 Twelve hours is twelve hours in the only direction that matters

I could find no path that makes an in-flight change land **sooner**:

- `_queue` overwrites `pointerEta[op]` with `now + delay`, which is strictly later than any earlier
  value for the same op;
- `raiseTimelockDelay` refuses anything `<= previous`, so there is no lowering at all;
- `cancelPointer` deletes and a re-queue restarts the clock from `now`;
- `executePointer` `delete`s the entry before writing, so a change is one-shot (MS3).

The re-validation question is §1.2: **refuted**, on two of its three conditions.

### 3.2 🔴 C-3 — NO EXPIRY, **AND NO WAY TO ENUMERATE WHAT IS OUTSTANDING**

The build names the missing expiry as open item 1. The half it does not name is worse.

**MEASURED — `test_POC3`:** a queue made now executes cleanly after `eta + 730 days`.
**MEASURED — `test_POC4`:** the only read is `pointerEta(pointerOp(kind, value))`. You must already
know the exact `(kind, value)` to ask. There is no count, no list, no iteration, and a wrong guess
returns **zero — which is indistinguishable from "nothing is queued".**

**Pricing it.** Three properties compose into something none of them is alone:

1. a queued op is a **standing authorization** whose twelve hours of notice were spent, once,
   possibly months ago, when nobody was watching;
2. the **only party who can cancel it is the party whose compromise is the threat** — `cancelPointer`
   is `onlyAdmin`;
3. **nobody can enumerate the outstanding set.** The design's own visibility argument — *"the delay
   makes a malicious change VISIBLE"* — reduces to replaying `PointerQueued` / `PointerCancelled` /
   `PointerChanged` from deployment and reconciling them by hand. The chain will not answer "is
   anything queued?" at all.

So a compromised key executes any forgotten op **instantly**, and no monitor built on state reads
could have told anyone the op was there.

**The cheap fix is not an expiry.** An expiry changes liveness properties the client approved in
terms, which is why the build declined it, and that reasoning is sound. **One `uint256 public
queuedCount`, incremented in `_queue` and decremented in `cancelPointer` and `executePointer`, makes
"is anything outstanding?" a one-call read**: zero is a clean answer and non-zero is a prompt to go
read the logs. One slot, two `++/--`, and it converts open item 1 from a disclosure into something
monitorable. That is the audit's recommendation and it is not a repair made here.

---

## 4. THE ADMIN — READ LIVE FROM CHAIN 5042

The build's §7 says *"Nothing in this repository has read chain 5042"* and §8 item 3 leaves the Safe
unverified. I read it.

### 4.1 🟢 D-1 — IT IS WHAT THE DEPLOY ASSUMED. §7 ITEM 1 AND §8 ITEM 3 ARE CLOSED

`0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB`, chainId **5042**, head **20,014,106**:

| read | value |
|---|---|
| `eth_getCode` | 173 bytes, the canonical Safe **proxy** runtime |
| slot 0 (singleton) | `0x29fcB43b46531BcA003ddC8FCB67fFE91900C762` — the canonical cross-chain **SafeL2 v1.4.1** address, **24,421 bytes** of code on Arc |
| `VERSION()` | `"1.4.1"` |
| `getThreshold()` | **2** |
| `getOwners()` | `0x7d613c63…beE4`, `0x80e550d9…5C02`, `0x9d8E7171…44a7` — three distinct EOAs (`code.length == 0` on all three) |
| `getModulesPaginated(0x1, 10)` | **`[]`** — no modules |
| guard slot `0x4a204f62…c34c8` | **`0x0`** — no guard |
| fallback handler slot | `0xfd0732Dc9E303f09fCEf3a7388Ad10A83459Ec99` — canonical CompatibilityFallbackHandler 1.4.1 |
| balance | 30.0 (native, 18dp) |

**It is a 2-of-3 SafeL2 with no modules and no guard.** P10d asserted only that the address carries
code; the stronger statement is now measured. ⚠️ I compared the singleton against the well-known
deterministic SafeL2 1.4.1 address and against `VERSION()`; I did **not** diff its runtime against an
independently obtained copy of Safe 1.4.1, so "canonical" here is an address match plus a version
read, not a bytecode equality.

### 4.2 🔴 D-2 — THE DEPLOYER OF RECORD IS ONE OF THE THREE OWNERS

`0x7d613c6316eDe9d257f3BF512777Cb4Ea4A6beE4` is **owner #1** of the admin Safe **and** is
`DEPLOYED.md`'s deployer of record for every Argus contract on Arc (`DEPLOYED.md:6, 316, 506, 602,
686`). Measured on chain: **nonce 407**, balance 105.48.

The other two owners:

| owner | nonce on Arc | balance |
|---|---|---|
| `0x80e550d91e6b018C8618ac8bF16480859fC25C02` | **0** | **0** |
| `0x9d8E7171CEA1B2619859c526B01085FA45B444a7` | **0** | **0** |

So the 2-of-3 that is the entire authority model over this line has **one live, heavily-used,
deploy-hot key** and two keys with no on-chain history whatsoever. A compromise of the deployer key
is one of the two signatures required. (A Safe owner does not need gas to sign, so nonce 0 is not
proof an owner *cannot* sign — it is proof that nobody has ever seen them do it here.)

This is the launchpad **H-1** pattern on a different product: *"the deployer EOA is a signer. No
independent veto."* The Portal's constructor checks only `admin_ != address(0)` — no disjointness
against `treasury` or anything else; `test_A0` asserts `admin != treasury` on the fixture, not on
chain. `PoolAllowlist` in the rh-spin line refuses a deployer-held role in its constructor; this one
does not.

### 4.3 🔴 D-3 — THE SAFE HAS NEVER EXECUTED A TRANSACTION

`nonce()` = **0**. The authority that will hold the only privileged write on this line has never been
exercised: no two owners have ever co-signed anything through it.

**Deploy-day recommendation, free and reversible:** after the Portal is live, run one
`queuePointer` + `cancelPointer` pair through the Safe. It costs two transactions, proves the 2-of-3
can actually sign, proves `onlyAdmin` accepts the real Safe rather than the pinned constant, and
leaves the Portal in the state it started in. Note that `raiseTimelockDelay` is **not** available as
a rehearsal — it is a one-way ratchet and the smallest legal step is permanent.

### 4.4 ⚠️ D-4 — the runbook points at a list that does not contain the item

`ARGUS_V4_HOOKED_DEPLOY_SCRIPT.md` §2.1: *"that is a deploy-day check for a human and it **belongs in
§8's by-hand list**."* §8's by-hand list has ten items and the Safe is not one of them. Moot for the
Safe's shape now that §4.1 measures it; still open for §4.2 and §4.3, which belong on that list.

### 4.5 🟢 D-5 — THE IMMUTABLE ADMIN FAILS SAFE, AND THE BUILD NEVER SAYS SO

If the owners are lost, or the Safe migrates to a different address, then no pointer can ever be
queued or executed again, any queued op freezes with them, and **the Portal degrades to exactly the
posture every prior audit certified: no owner, no pause, no upgrade.** That is the strongest
available argument for `immutable` and §1.1 does not make it — it argues only that a Safe rotates
owners without changing its address, which is true for rotation and not for migration to a different
governance stack (a DAO, an OZ `TimelockController`). Safe can migrate its *singleton* in place via a
delegatecall migration, so a version upgrade is not a lost-address event; a change of governance
shape is.

The real cost of no transfer is the other case: **a compromise is permanent and unrevocable.** Nobody
— not the deployer, not the treasury, not a court — can remove a hostile admin. The remedy is Portal
#6 and a front-end migration. ⚠️ **That was the remedy before this change too**, so the change does
not enlarge the worst-case *remedy*; it enlarges the set of ways to reach it, and it makes the
remedy's cost (every launch on the old Portal keeps pointing at it) newly relevant to a key
compromise rather than only to a deploy typo.

---

## 5. THE MUTANTS

### 5.1 🟢 15/15 reproduced

```
node tools/settable-pointers/prove-pointer-mutants.mjs
  -> "15/15 cases proved the guard"
  -> "FINAL: git status is unchanged across the run (tree clean)."
  exit 0, 84 s
```

### 5.2 🔴 E-2, E-3 — BOTH TWO-DRAFT CASES CHECKED, AND BOTH ARE WEAKER THAN THE MANIFEST SAYS

**MS9 does not delete a gate.** `if (value == address(0)) revert ArgusErrors.ZeroAddress();` **never
changes whether a call reverts.** For every `kind`, `address(0).code.length == 0` is below both
floors (1 and 2), so the F-5 check one line below refuses it regardless. The mutant changes only the
**error name**, and `test_D1` is an error-name pin.

The build's note says this in its body and its headline does not. Answering the question as asked:
**yes, MS9 is graded on a selector rather than a behaviour** — and that is *correct as a
test-discipline case*, which is what the build claims for it. What is not correct is the manifest's
own framing, *"Each case deletes ONE gate"*. The honest reading of the set is **14 gates and one
error-name pin**, and the `ZeroAddress` line itself is a diagnostic rather than a guard: delete it
and no refusal decision changes anywhere.

**MS13 names a property the shipping code does not have.** Its `why` is *"an empty hook blob is
accepted: every future launch CREATE2s nine arguments and no program"*. §2.3 reaches **that exact
state on the unmutated contract** with `hex"00"`. The two edits it needs are two spellings of a
one-byte-deep refusal, so the survival of the one-edit draft was read correctly as "two independent
guards" and incorrectly as evidence the *condition* is covered. It is not: the condition is
reachable without mutating anything.

### 5.3 ⚠️ E-4 — the set has no case for guard (2), and could not have one that fails

Any mutant deleting `_assertHookStore` guard (2) survives every behavioural test (§2.2). A manifest
entry for it would have to be graded against `test_S2`'s **string count**, which is a mutation test
scored on the source text rather than on the compiled contract. That is the same category of
instrument the build correctly rejected for `test_HP2` when it replaced a count of signatures with
`test_HP2b`'s `vm.record` measurement — applied here, it would be the count, not the measurement.

---

## 6. THE RATCHET

### 6.1 🔴 F-1 — THIRTY DAYS IS ONE TRANSACTION AWAY, WITH NO DELAY, PERMANENTLY

**MEASURED — `test_POC2`, passing, §9.1:**

```
raiseTimelockDelay(30 days)          -> succeeds, block.timestamp UNCHANGED
queuePointer(LOCKER_IMPL, impl)      -> eta == t0 + 30 days
raiseTimelockDelay(12 hours)         -> reverts DelayNotRaised
```

**What an admin gains by raising toward the ceiling: nothing it did not already have.** "No pointer
moves" is already reachable by not calling a setter, at zero cost and with no code. A raise adds only
a public promise, made by the party who can still queue whatever it likes — it constrains *when*, not
*whether*.

**What it costs: a thirty-day floor on remediation, applied to the honest admin as well.** The
sequence that matters:

1. a key is compromised;
2. the attacker calls `raiseTimelockDelay(30 days)` — **instant, no notice, no delay of its own**;
3. the owners rotate the Safe and regain control;
4. the reversal of anything the attacker queued, or any corrective pointer change at all, **cannot
   land for thirty days.** There is no path down. Ever.

So the ratchet is a **griefing primitive available to a single compromise at zero notice**, and its
defensive value duplicates a decision that needs no code. The build's argument — *"the delay exists
to slow changes DOWN, so making it longer is the safe direction and delaying the safe direction buys
nothing"* — treats "longer delay" as unconditionally safe. It is safe against a hostile *pointer* and
unsafe against a hostile *raise*.

**The ceiling is right and the argument for it is right.** What is wrong is the exemption: this is
the one admin action that is instant, permanent and irreversible, and it is the one that is not
behind the timelock. Putting `raiseTimelockDelay` behind the *current* delay costs the honest
operator twelve hours to tighten a knob nobody is in a hurry to tighten, and removes the primitive
entirely. Named for the audit's ruling, not repaired here.

---

## 7. WHAT I MEASURED — EVERY BUILD NUMBER, RE-RUN

### 7.1 The gate

| target | build | **measured here** |
|---|---|---|
| `make verify` | exit 0, 78.7 s | **exit 0**, 83.3 s |
| `make verify-full` | exit 0, 107 s | **exit 0** |
| `make prove` | exit 0 | **exit 0** — 5/5 artifact isolation · 12/12 ordering-census · 5/5 tests-go-red (6 not run) · **15/15 pointer** · tree clean after every run |
| `make test` | 665 / 0 | **665 passed, 0 failed, 52 suites** |
| `make anchors` | 270 / 349 / 8 | **270 anchors, 349 test refs, 8 manifests**; all 270 occur exactly once, all 349 resolve |
| `make census` | 160 / 41 / 0 / 14 / 8 | **160 paths, 41 UNTESTED, 0 VIOLATIONS, 14 contracts, 8 libraries** |
| `make frozen` | 10/10 IDENTICAL, hook pinned, controls fire | **10/10 IDENTICAL**, `ArgusV4TaxHook` IDENTICAL to `2419510`, both controls **MOVED** |
| pointer mutants | 15/15 | **15/15** |

### 7.2 Size — reproduced, including the base, from an independent worktree at `78d799b`

| contract | build | **measured** |
|---|---|---|
| `ArgusV4HookedPortal` runtime / margin | 20,599 / 3,977 | **20,599 / 3,977** |
| `ArgusV4HookedPortal` init | 29,381 | **29,381** |
| **R0** `78d799b` runtime / margin | 17,594 / 6,982 | **17,594 / 6,982** |
| **R0** init | 26,249 | **26,249** |
| Δ runtime / Δ init | +3,005 / +3,132 | **+3,005 / +3,132** |
| `ArgusV4HookedSplitter` | 17,258 / 7,318, byte-identical | **17,258 / 7,318 on both trees** |
| `ArgusV4TaxHook` / `Locker` / `LaunchToken` | 5,175 / 7,745 / 5,242 | **all three exact** |
| `IdentityPortal` | 27,945 / −3,369 (was 24,783 / −207) | **both exact** |

The R0/R4 anchors the build offered as its ladder's control both reproduce on a tree I built myself.

### 7.3 🟢 THE LAUNCH THE BUILD DID NOT DRIVE — MEASURED, COLD, WITH A CONTROL

`forge test --fork` at the repository's pinned block, same fixture, base tree vs branch tree:

| | base `78d799b` | this branch | **delta** |
|---|---|---|---|
| `launch()`, Portal account and slots **COLD** (`vm.cool`) | 2,863,365 | **2,872,206** | **+8,841 — 0.309%** |
| `launch()`, warm | 2,863,365 | 2,866,206 | +2,841 — 0.099% |
| `test_MEASURE_2` as written | 2,863,394 | 2,866,235 | +2,841 |

**The control is the base column.** Cold and warm are **identical to the gas** on `78d799b`, because
immutables have no slots to be cold about. That is what proves `vm.cool` is measuring the quantity in
question rather than noise.

🟢 **The build's arithmetic is CONFIRMED.** §4 said *"about four cold SLOADs ≈ 8,000 gas … roughly
0.33%"* and labelled it arithmetic. The measured cold figure is **8,841 (0.309%)** — the estimate was
right and slightly low. Open item 4 is closed.

🔴 **But the instrument the build named would have reported the wrong number.**
`test_MEASURE_2_launchGasAgainstTheUnhookedPortal` mines the hook salt **in the same transaction as
the launch**, and mining calls `predictSplitter` and `hookInitCodeHash`, which read `splitterImpl`,
`hookStore` and `hookCodeLength` and **warm them**. Run as written it gives **+2,841**, understating
production by **3.1×**. A production launch is the first thing in its transaction to touch the
Portal's storage. Whoever writes this into the record must add `vm.cool(address(portal))` immediately
before the call — the full test is in §9.3.

### 7.4 The surface pins

`test_HP1` (surface **42**), `test_HP2` (state-changing **7**), `test_HP2b` and its control, `test_HP3`
— all green on this tree. `test_HP2b`'s `vm.record` approach is the right instrument and its two
controls are real; it is the strongest new test on the branch.

### 7.5 `make prove` — exit 0

Five provers, tree-mutating, run on a clean tree at `a8e76df`:

```
prove-private-artifacts       5/5   cases proved the isolation
prove-ordering-census        12/12  cases proved the guard
prove-tests-go-red            5/5   cases proved the instrument  (6 not run)
prove-blob-mutants / nonce-ledger / settable-pointers
prove-pointer-mutants        15/15  cases proved the guard
FINAL: git status is unchanged across the run (tree clean)   x3
PROVE_EXIT=0
```

---

## 8. WHAT I DID **NOT** ESTABLISH

- **No external-party attack exists on any of this.** All five new entry points are `onlyAdmin` and
  I found no route past the modifier. §1.2, §2.1, §2.3 and §6.1 are all admin-reachable only. Where
  I say "attacker" I mean a party holding the admin key.
- **I did not drive a launch against a malformed store.** §2.3 shows the store installs and shows
  `_deployHook` has no code check; I did not run a fork launch on a one-byte blob to record which
  revert the creator actually sees. That is the one place §2.3 stops short of the whole story.
- **I did not diff the SafeL2 singleton's runtime** against an independently obtained Safe 1.4.1
  build. §4.1 is an address match plus `VERSION()`, not bytecode equality.
- **I did not re-derive the four-rung size ladder.** I reproduced its two anchors (R0 and R4) from
  an independent build, which is what makes the ladder's endpoints credible; R1–R3 are the build's.
- **I did not run the fork suites.** `make test-fork` was not run; the three fork measurements in
  §7.3 are targeted runs of two tests.
- **I did not measure the `ark-web` consequence in §1.3 against a running front end.** It is derived
  from the two files' own stated invariant and from the shipped `portalIsClaimOnly` signature.

## 8.1 ⚠️ THE BRANCH IS NOT ON `arc-chain`

The brief says *"now on arc-chain"*. After `git fetch origin` at the start of this session:

```
origin/feat/portal-settable-pointers  a8e76df
origin/arc-chain                      94c2971
git merge-base --is-ancestor <branch> <arc-chain>  ->  NOT MERGED
```

`arc-chain` carries two commits the branch does not (`dd567bd` #47, `94c2971` #48) and
`src/ArgusV4HookedSplitter.sol` differs between them by 21 insertions / 90 deletions. **Everything in
this audit was measured on `a8e76df`.** The merge will have to resolve that splitter, and §1.3 is why
it matters beyond the diff.

## 8.2 🔴 G-1 — THE CONTRACT'S OWN NATSPEC CONTRADICTS ITS CODE ON THE LOAD-BEARING POINT

`src/ArgusV4HookedPortal.sol:1326`, inside `queuePointer`'s doc block:

> *"THE CANDIDATE IS VALIDATED HERE AND AGAIN AT EXECUTE. Here so a typo costs one reverted
> transaction instead of twelve hours; there because `PointerUnchanged` is the one condition that can
> become true between the two."*

`executePointer` does not validate, deliberately, and §1.1 of the build document says the
re-validation was removed. This is a first-draft leftover the removal missed, and it is **the
paragraph a reviewer reads before reaching the block that explains the opposite** — sixty lines
earlier in the file. It also asserts, as settled, the exact reachability claim §1.2 refutes.

---

## 9. THE PROOFS OF CONCEPT

Written, run, and **deleted** — the tree at `a8e76df` is unmodified. Both files drop into
`contracts-ark/test/` and run with `forge test --match-path <file> -vv`. All eight assertions pass.

### 9.1 `test/ZZAuditPointersPoC.t.sol` — the admin gates

```solidity
// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {console2} from "forge-std/console2.sol";
import {ArgusV4HookedPortal} from "../src/ArgusV4HookedPortal.sol";
import {IV4PoolManager, IV4PositionManagerPad, IV4StateView} from "../src/ArgusV4Portal.sol";
import {ArgusUnits} from "../src/libraries/ArgusUnits.sol";
import {ArgusErrors} from "../src/types/ArgusTypes.sol";

contract CtorStub2 {
    address public poolManager;
    constructor(address pm) { poolManager = pm; }
    function quoteAsset() external pure returns (address) { return ArgusUnits.USDC; }
}

/// A candidate implementation that can delete its own code, but ONLY in the
/// transaction that created it (EIP-6780).
contract Suicidal {
    function alive() external pure returns (uint256) { return 1; }
    function kill() external { selfdestruct(payable(msg.sender)); }
}

/// Models a Safe executing one `execTransaction` with operation = DELEGATECALL
/// into a deploy helper: several operations, ONE transaction, msg.sender == admin.
contract SafeBatch {
    function batchCreateQueueDestroy(ArgusV4HookedPortal portal) external returns (address candidate) {
        Suicidal s = new Suicidal();
        candidate = address(s);
        // The F-5 check passes here: the account has code inside this transaction.
        portal.queuePointer(ArgusV4HookedPortal.Pointer.LOCKER_IMPL, candidate);
        // EIP-6780: created in THIS transaction, so the account is deleted at its end.
        s.kill();
    }

    function batchCreateQueueDestroySplitter(ArgusV4HookedPortal portal) external returns (address candidate) {
        Suicidal s = new Suicidal();
        candidate = address(s);
        portal.queuePointer(ArgusV4HookedPortal.Pointer.SPLITTER_IMPL, candidate);
        s.kill();
    }
}

contract ZZAuditPointersPoC is Test {
    ArgusV4HookedPortal internal portal;
    SafeBatch internal adminSafe;
    address internal stub;
    address internal constant PM = address(0xA11CE);
    address internal constant POSM = address(0xB0DE);
    address internal constant TREASURY = address(0x7EA5);

    address internal poc1Candidate;
    address internal poc1bCandidate;

    function setUp() public {
        stub = address(new CtorStub2(PM));
        adminSafe = new SafeBatch();
        portal = new ArgusV4HookedPortal(
            IV4PoolManager(PM), IV4PositionManagerPad(POSM), IV4StateView(stub),
            stub, stub, stub, ArgusUnits.USDC, TREASURY, 1_000, 10_000, address(adminSafe)
        );
        // THE BATCH RUNS HERE, in setUp, because SELFDESTRUCT's account deletion
        // is applied at the END of the transaction - so the queueing transaction
        // and the observing transaction have to be different ones. A Safe
        // MultiSend is exactly one transaction.
        poc1Candidate = adminSafe.batchCreateQueueDestroy(portal);
        poc1bCandidate = adminSafe.batchCreateQueueDestroySplitter(portal);
    }

    /// A-1: the removed re-validation WAS reachable.
    function test_POC1_codelessLockerImplInstalledThroughAValidQueue() public {
        address candidate = poc1Candidate;
        assertEq(candidate.code.length, 0, "EIP-6780 did not delete the account");

        // The build's own guard would refuse this address today...
        vm.prank(address(adminSafe));
        vm.expectRevert(ArgusV4HookedPortal.InvalidConfig.selector);
        portal.queuePointer(ArgusV4HookedPortal.Pointer.LOCKER_IMPL, candidate);

        // ...but the operation queued while it still had code is still live.
        bytes32 op = portal.pointerOp(ArgusV4HookedPortal.Pointer.LOCKER_IMPL, candidate);
        uint64 eta = portal.pointerEta(op);
        assertGt(eta, 0, "the operation was not queued");

        vm.warp(eta);
        vm.prank(address(adminSafe));
        portal.executePointer(ArgusV4HookedPortal.Pointer.LOCKER_IMPL, candidate);

        assertEq(portal.lockerImpl(), candidate, "the pointer did not move");
        assertEq(portal.lockerImpl().code.length, 0, "lockerImpl is not codeless");
        console2.log("POC1: lockerImpl installed with code.length =", portal.lockerImpl().code.length);
    }

    /// A-2: the same route reaches SPLITTER_IMPL.
    function test_POC1b_sameRouteReachesSplitterImpl() public {
        Suicidal s = Suicidal(poc1bCandidate);
        assertEq(address(s).code.length, 0, "not deleted");
        bytes32 op = portal.pointerOp(ArgusV4HookedPortal.Pointer.SPLITTER_IMPL, address(s));
        vm.warp(portal.pointerEta(op));
        vm.prank(address(adminSafe));
        portal.executePointer(ArgusV4HookedPortal.Pointer.SPLITTER_IMPL, address(s));
        assertEq(portal.splitterImpl(), address(s));
        assertEq(portal.splitterImpl().code.length, 0);
    }

    /// F-1: the ratchet reaches its ceiling in ONE transaction, no delay, irreversible.
    function test_POC2_thirtyDaysInOneCallNoDelay() public {
        uint256 t0 = block.timestamp;
        vm.prank(address(adminSafe));
        portal.raiseTimelockDelay(30 days);
        assertEq(portal.timelockDelay(), 30 days);
        assertEq(block.timestamp, t0, "time passed");

        address impl = address(new Suicidal());
        vm.prank(address(adminSafe));
        uint64 eta = portal.queuePointer(ArgusV4HookedPortal.Pointer.LOCKER_IMPL, impl);
        assertEq(uint256(eta), t0 + 30 days, "remediation is not floored at 30 days");

        vm.prank(address(adminSafe));
        vm.expectRevert(ArgusV4HookedPortal.DelayNotRaised.selector);
        portal.raiseTimelockDelay(12 hours);
    }

    /// C-3a: a queued operation never expires.
    function test_POC3_queuedOpNeverExpires() public {
        address impl = address(new Suicidal());
        vm.prank(address(adminSafe));
        uint64 eta = portal.queuePointer(ArgusV4HookedPortal.Pointer.LOCKER_IMPL, impl);
        vm.warp(eta + 730 days);
        vm.prank(address(adminSafe));
        portal.executePointer(ArgusV4HookedPortal.Pointer.LOCKER_IMPL, impl);
        assertEq(portal.lockerImpl(), impl, "a two-year-old queue did not execute");
    }

    /// C-3b: the queue is not enumerable. A wrong guess reads zero, which is
    ///       indistinguishable from "nothing is queued".
    function test_POC4_queueIsNotEnumerable() public {
        address a = address(new Suicidal());
        vm.prank(address(adminSafe));
        portal.queuePointer(ArgusV4HookedPortal.Pointer.LOCKER_IMPL, a);
        assertEq(portal.pointerEta(
            portal.pointerOp(ArgusV4HookedPortal.Pointer.LOCKER_IMPL, address(0xdead))), 0);
        assertGt(portal.pointerEta(
            portal.pointerOp(ArgusV4HookedPortal.Pointer.LOCKER_IMPL, a)), 0);
    }
}

/// A "hook" that is not the audited hook. Its constructor takes no arguments,
/// so `abi.encode(nine args)` is trailing data it ignores - which is what makes
/// arbitrary bytes installable.
contract NotAHook {
    address public immutable owner;
    constructor() { owner = tx.origin; }
    function drain(address to) external { payable(to).transfer(address(this).balance); }
}

contract ZZAuditHookBlobPoC is Test {
    ArgusV4HookedPortal internal portal;
    address internal stub;
    address internal constant PM = address(0xA11CE);
    address internal constant POSM = address(0xB0DE);
    address internal constant TREASURY = address(0x7EA5);
    address internal constant ADMIN = 0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB;

    function setUp() public {
        stub = address(new CtorStub2(PM));
        portal = new ArgusV4HookedPortal(
            IV4PoolManager(PM), IV4PositionManagerPad(POSM), IV4StateView(stub),
            stub, stub, stub, ArgusUnits.USDC, TREASURY, 1_000, 10_000, ADMIN
        );
    }

    function _install(bytes memory blob) internal returns (address store) {
        vm.prank(ADMIN);
        uint64 eta;
        (store, eta) = portal.queueHookCode(blob);
        vm.warp(eta);
        vm.prank(ADMIN);
        portal.executePointer(ArgusV4HookedPortal.Pointer.HOOK_STORE, store);
    }

    /// B-1: the two guards accept ARBITRARY bytes. Nothing checks what they are.
    function test_POC5_arbitraryBytesPassBothStoreGuards() public {
        bytes32 before_ = portal.hookInitCodeHash(address(0xBEEF), 100, 100);
        bytes memory blob = type(NotAHook).creationCode;
        address store = _install(blob);

        assertEq(store.code.length, blob.length + 1, "store does not hold the blob");
        assertEq(store.code[0], bytes1(0x00), "no STOP prefix");

        bytes32 after_ = portal.hookInitCodeHash(address(0xBEEF), 100, 100);
        assertTrue(before_ != after_, "the hook the Portal builds did not change");

        // EXACTLY the admin's bytes plus the nine arguments, rebuilt independently.
        bytes32 expected = keccak256(
            abi.encodePacked(blob, abi.encode(
                PM, address(portal), address(0xBEEF), TREASURY, ArgusUnits.USDC,
                portal.POOL_FEE(), portal.TICK_SPACING(), uint16(100), uint16(100)
            ))
        );
        assertEq(after_, expected, "the init code is not the admin's bytes plus the nine arguments");
    }

    /// B-3: the empty-blob refusal is ONE BYTE DEEP.
    function test_POC6_oneByteStopBlobIsAccepted() public {
        vm.prank(ADMIN);
        vm.expectRevert(ArgusV4HookedPortal.InvalidConfig.selector);
        portal.queueHookCode("");

        address store = _install(hex"00");
        assertEq(store.code.length, 2, "store is not two bytes");
        bytes32 h = portal.hookInitCodeHash(address(0xBEEF), 100, 100);
        assertGt(uint256(h), 0);
    }

    /// B-4: two stores holding IDENTICAL bytes are two addresses, so
    ///      PointerUnchanged never fires for the hook blob.
    function test_POC7_identicalBytesReinstallableForever() public {
        bytes memory blob = type(NotAHook).creationCode;
        address s1 = _install(blob);
        bytes32 h1 = portal.hookInitCodeHash(address(0xBEEF), 100, 100);
        address s2 = _install(blob);
        assertTrue(s1 != s2, "two submissions produced one store");
        assertEq(h1, portal.hookInitCodeHash(address(0xBEEF), 100, 100),
                 "identical bytes produced a different hook");
    }
}
```

### 9.2 The guard-(2) mutation

Delete these three lines from `_assertHookStore` and run `forge test --no-match-path 'test/fork/*'`:

```solidity
        if (keccak256(_readHookCode(store_, hookCode.length)) != keccak256(hookCode)) {
            revert HookStoreUnreadable();
        }
```

Result: **664 passed, 1 failed** — `PortalHookStoreGuards.test_S2_theDeployTimeRefusalsAreStillInTheSource`,
a `vm.readFile` string count.

### 9.3 `test/fork/ZZAuditColdLaunchGas.t.sol` — the cold launch

```solidity
// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {console2} from "forge-std/console2.sol";
import {HookedLineBase, RewardMode} from "./ArgusV4HookedLine.t.sol";

/// The per-launch cost of moving four immutables into storage, measured with
/// the Portal's account and slots COLD.
///
/// WHY THIS EXISTS BESIDE `test_MEASURE_2`. That test mines the hook salt in the
/// SAME transaction as the launch, and mining calls `predictSplitter` and
/// `hookInitCodeHash` - which read `splitterImpl`, `hookStore` and
/// `hookCodeLength` and WARM them. A production launch is the first thing in its
/// transaction to touch the Portal's storage, so the fixture's number is a warm
/// one and understates it 3.1x.
contract ZZAuditColdLaunchGas is HookedLineBase {
    function setUp() public { _fork(); }

    function test_COLD_launchGas() public {
        _setMode(RewardMode.NONE, 0);
        bytes32 s = _saltFor(creator, true);
        (bytes32 hs,,) = _mineHook(creator, s, 500);
        vm.cool(address(portal));
        vm.prank(creator);
        uint256 g0 = gasleft();
        portal.launch(_params(500, [uint16(3000), 2000, 0, 5000]), _meta(), s, hs);
        console2.log("COLD launch() gas", g0 - gasleft());
    }

    function test_WARM_launchGas() public {
        _setMode(RewardMode.NONE, 0);
        bytes32 s = _saltFor(creator, true);
        (bytes32 hs,,) = _mineHook(creator, s, 500);
        vm.prank(creator);
        uint256 g0 = gasleft();
        portal.launch(_params(500, [uint16(3000), 2000, 0, 5000]), _meta(), s, hs);
        console2.log("WARM launch() gas", g0 - gasleft());
    }
}
```

Run it on `78d799b` too — that tree prints the same number for both, which is the control.

### 9.4 The chain reads

```
export ETH_RPC_URL=https://rpc.arc-scan.org
cast chain-id                                                     # 5042
cast storage 0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB 0         # singleton
cast call    0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB "VERSION()(string)"
cast call    0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB "getThreshold()(uint256)"
cast call    0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB "getOwners()(address[])"
cast call    0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB "nonce()(uint256)"
cast call    0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB \
             "getModulesPaginated(address,uint256)(address[],address)" 0x1 10
cast storage 0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB \
             0x4a204f620c8c5ccdca3fd54d003badd85ba500436a431f0cbda4f558c93c34c8   # guard
```

---

## 10. THE LIST FOR THE ROUND THAT FOLLOWS

Ordered by what has to be decided before a deploy, not by severity.

| # | item | § | who |
|---|---|---|---|
| 1 | 🔴 Restore `_assertCandidate` in `executePointer`, or replace the reachability comment with a correct one. The claim as written is false. | §1.2 | build |
| 2 | 🔴 Rule on `splitterImpl` vs `ark-web`'s `portalIsClaimOnly`. A per-Portal boolean cannot answer a per-launch question once the pointer moves. | §1.3 | audit + front end |
| 3 | 🔴 `queueHookCode(hex"00")` — decide whether a length floor is the bound that was intended. | §2.3 | build |
| 4 | 🔴 `raiseTimelockDelay` is the only instant, permanent, irreversible admin action, and it is the one outside the timelock. | §6.1 | audit |
| 5 | 🔴 Deploy-day: the deployer of record is an owner of the admin Safe; two owners have never transacted; the Safe's nonce is 0. Add all three to §8's by-hand list, and rehearse the 2-of-3 with a queue+cancel. | §4.2-4.4 | M / deploy |
| 6 | ⚠️ `queuedCount` — one slot that makes "is anything outstanding?" a one-call read instead of log archaeology. | §3.2 | build |
| 7 | ⚠️ Guard (2) is unreachable and is defended only by a string count. Delete it, or grade it on behaviour. | §2.2 | build |
| 8 | ⚠️ `src/ArgusV4HookedPortal.sol:1326` states the opposite of what `executePointer` does. | §8.2 | build |
| 9 | ⚠️ MS9 is an error-name pin, not a gate; MS13 names a property the code does not have. Restate the manifest's count. | §5.2 | build |
| 10 | ✅ Per-launch gas: **+8,841, 0.309%, measured cold with a control.** Open item 4 closed — with `vm.cool`, or the number goes in 3.1× low. | §7.3 | closed |
| 11 | ✅ The Safe is a 2-of-3 SafeL2 v1.4.1, no modules, no guard. Open item 3 closed. | §4.1 | closed |
| 12 | ⚠️ The branch is not on `arc-chain` and the splitter differs by 21/90 lines. | §8.1 | merge |
