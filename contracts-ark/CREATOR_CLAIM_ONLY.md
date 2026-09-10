# CREATOR FEES BECOME CLAIM-ONLY

**Branch** `feat/creator-claim-only`, off `origin/arc-chain` @ `84467f5`.
**Chain** Arc mainnet 5042. **Nothing was broadcast, deployed, or signed.**
**Scope** `contracts-ark/src/ArgusV4HookedSplitter.sol`, one new test file, this file.
**Toolchain, confirmed in this clone before anything was measured:** OpenZeppelin
**v5.6.1** (`lib/openzeppelin-contracts/package.json`), which is what `make setup`
pins and what the hook's metadata — and therefore every mined hook address —
depends on. `forge-std` is **1.16.2**, and `make setup` does **not** pin it, so that
version is what this clone happens to hold rather than a repository decision.
`forge 1.7.1`, `solc 0.8.24`, `via_ir` off.

---

## 0. THE CORRECTION THAT COMES FIRST

**This is not a security fix, and the brief was right to say so.** `_pushQuote`
already parked instead of reverting — deliberately, on a 100,000 gas stipend,
with `claimableQuote6` and `accountedQuote6` written on the failure branch
(`:1756-1758`, post-change numbering). A hostile creator contract that reverts on receipt could never
jam the crank, and moving to claim-only removes no brick vector. Any document
that says otherwise is wrong.

**One thing in the brief needs correcting in the other direction, and it is
measured.** The brief says the change means "the cranker stops paying for a
stipended call every distribute." In steady state that is true and worth 17.8%.
On the **first** crank of a launch it is false — the change makes the crank
**more** expensive, because two cold `SSTORE`s cost more than the value-call
they replace. §7 has the numbers. It pays for itself on the second crank.

**And one consequence the brief did not name is real. THIS SECTION HAD IT
BACKWARDS AND THE CORRECTION IS MEASURED.** The stipend handed the creator's code
100,000 gas of execution *inside* `distribute()`, between the netting swap and
`_deliverPrincipal`, on every crank and at the cranker's expense. Claim-only
deletes that window.

~~It was **bounded** — 100,000 gas does not buy a v4 `unlock`/`swap`/`settle`
round trip, so the stale `sqrtPriceX96` that `_deliverPrincipal` sizes against
could not be moved from inside it — so this is **attack surface removed, not a
hole closed.** It is not hardening and it is not nothing.~~

🔴 **RETRACTED. THE BOUND IS FALSE AND THE ROUND TRIP FITS WITH ROOM TO SPARE.**
§10 below said in the same breath that this round trip's gas had never been
measured and that the bound was "reasoned from the shape of the call". It has now
been measured, on this branch, against the live chain, in
`test/fork/MeasureStipendWindow.t.sol`:

| measurement | result |
|---|---|
| a full v4 `unlock` → `swap` → `sync`/`transfer`/`settle` → `take`, uncapped | **79,679 gas** |
| `PUSH_GAS_STIPEND` | 100,000 |
| the same round trip called as `_pushQuote` calls it — `(bool ok,) = to.call{value: …, gas: 100_000}("")` | **succeeds** |
| `sqrtPriceX96` across that stipended call | 127277318671447534573 → **127526315492645827865** (+0.196%) |
| the same call at `gas: 30_000` (control) | reverts, price **unchanged** |

So a hostile creator could run a price-moving swap from inside the push, on every
crank, in the window between the `sqrtPriceX96` that `_readPool` snapshots and
the `_deliverPrincipal` that sizes the liquidity add against it. **This is a
hardening. It closes a hole rather than merely removing surface, and the sentence
that said otherwise was the strongest claim in this document made from reasoning
instead of measurement.**

**WHAT IS STILL NOT CLAIMED.** What is measured is that the WINDOW WAS USABLE:
the round trip fits, and it moves the price. No end-to-end exploit was built, so
the *value extractable* through a mis-sized `_deliverPrincipal` is not quantified
here and no severity is asserted from it. The ordering that makes the window
matter is read from the source rather than driven —
`_readPool(c)` → `_allocate(c)` (which held the push) →
`_deliverPrincipal(…, c.sqrtPriceX96)` in `distribute`.

---

## 1. WHAT THE REPO ACTUALLY SAID — every line of the brief, verified

Each of these was read in the file, not carried from the brief.

| Brief's claim | Verified |
|---|---|
| `claimableQuote6`/`claimableToken18` at `:495-496` | ✅ exact |
| `claim()` at `:1767`, external nonReentrant, both legs | ✅ exact |
| `_pushQuote` at `:1706`, parks on failure | ✅ exact |
| `to.call{value:, gas: PUSH_GAS_STIPEND}` at `:1710` | ✅ exact |
| `claimableQuote6[to] += amountUsdc6` at `:1714` | ✅ exact |
| creator paid at `:1485` by `_pushQuote(creator, forNamed)` | ✅ exact |
| ordering natspec at `:1476` | ✅ exact |
| splitter is an immutable EIP-1167 clone, so live tokens keep push forever | ✅ — `_initialized` set in the constructor (`:604`), no proxy, no setter |
| the creator field is written once with no setter | ✅ — `creator = cfg.creator` at `:647`, one write in the file |

**Nothing in the brief was contradicted by the repo.** Line numbers are
pre-change; the change moves them.

---

## 2. WHICH LEGS CHANGE — the decision, and why it is not a choice

**Only the quote leg changes, because the creator has no other leg.** This is a
population count, not a preference:

```
$ grep -n '_pushQuote(\|_pushToken(' src/ArgusV4HookedSplitter.sol
1009:  _pushQuote(treasury, c.quote6 - qn)      <- treasury
1010:  _pushToken(treasury, c.token18 - tn)     <- treasury
1485:  _pushQuote(creator, forNamed)            <- THE CREATOR. The only one.
```

**Named-address push sites: 3. Creator sites: 1.** `_pushToken(creator, …)` does
not exist and never has. In `_allocate` the token pot's "named" slot is the
**burn**, not the creator (`_shares(c.potToken18, burnBps, …)`, `:1490`), and the
contract's own header table has said so since it was written: *"creator | the
QUOTE asset. Always. Never tokens."*

**Consequence, stated plainly:** `claimableToken18[creator]` remains reachable by
exactly one route — `_pushToken(treasury, …)` failing when the protocol treasury
and the creator are the same address. That is treasury money, not a creator fee,
and `claim()` already pays both legs, so it needs no change. Nothing about the
token leg was touched.

---

## 3. THE CHANGE — eight functional lines

Comments stripped, this is the entire diff:

```solidity
+    event Accrued(address indexed to, address indexed currency, uint256 amount);

-        _pushQuote(creator, forNamed);
+        _accrueQuote(creator, forNamed);

+    function _accrueQuote(address to, uint256 amountUsdc6) private {
+        if (amountUsdc6 == 0) return;
+        claimableQuote6[to] += amountUsdc6;
+        accountedQuote6 += amountUsdc6;
+        emit Accrued(to, quoteAsset, amountUsdc6);
+    }
```

104 insertions, 16 deletions; the remaining ~96 lines are natspec, including
**three corrections to statements the change made false** (§8).

A **third event** rather than reusing `PayFailed`, for the reason F-9 already
established on this contract: an event announcing a failure where nothing was
attempted is a lie to anyone reading logs instead of state. **Indexers watching
`Paid` for the creator will stop seeing it** — that is the visible half of this
change and front ends must move the creator's row to `Accrued` + `Claimed`.

---

## 4. WHAT WAS PROVEN

Six new tests, `test/unit/ArgusV4HookedSplitterCreatorClaim.t.sol`, in
`make test` — no RPC, no fork, no rate limit. **Every fixture is constructed so
the netting swap does not run** (`amountIn == 0`, at which `_capPlan` returns
before touching depth), so no PoolManager is faked and what is measured is the
allocation and the payout — which is all this change touches.

### 4.1 Banked only after being shown red on the pre-change source

`git stash push src/ArgusV4HookedSplitter.sol`, test file kept, suite re-run:

```
[FAIL: creator was sent quote: the push is still there: 900000000000000000000 != 0] test_C1
[FAIL: fixture drifted: 0 != 900000000]                                            test_C2
[FAIL: creator share moved: 0 != 360000000]                                        test_C3a
[PASS]                                                                             test_C3b
[FAIL: a crank did not add to the credit: 0 != 900000000]                          test_C4
[FAIL: the receive-only creator was paid: 900000000000000000000 != 0]              test_C5
5 failed, 1 passed
```

**`test_C3b` passes on both sources and that is its job, not a defect.** It is the
*invariance* control — burn and dividend must behave identically before and
after — so a test that went red would mean the change had reached them. It is
kept from being vacuous by its own internal positive control, which moves
`burnBps` and requires the burn figure to move with it.

### 4.2 Claim 1 — the push is gone, and the *branch taken* is asserted

`test_C1`. Three assertions, because "it did not revert" is not evidence —
`_pushQuote` does not revert on either branch either:

- **(a)** `CREATOR.balance == 0` — nothing was sent.
- **(b)** `claimableQuote6(CREATOR) == 900e6` and `accountedQuote6() == 900e6` —
  a **non-zero** value moved into the credit, and both counters moved together.
- **(c)** read off `vm.getRecordedLogs()`: exactly one `Accrued` for the creator
  carrying `900e6`, **zero** `Paid` and **zero** `PayFailed` for the creator.

**Positive control, same run, same instruments:** the **treasury** is still
pushed through the same `_pushQuote`. Its balance moves by `100e18` and its
`Paid` is in the same log array. So both the balance read and the log filter are
shown able to *see* a push in the very run that reports the creator's absence.

### 4.3 Claim 2 — `claim()` pays exactly what was parked, to nobody else

`test_C2`. Parked `900e6` →

- a **stranger**'s `claim()` reverts `NothingToClaim` and leaves the credit intact;
- the creator's `claim()` returns `(900e6, 0)`, moves `CREATOR.balance` by
  **exactly `900e18`** (the 1e12 scale), zeroes `claimableQuote6` **and**
  `accountedQuote6`, and emits one `Claimed` for `900e6`;
- a second `claim()` reverts `NothingToClaim`.

### 4.4 Claim 3 — nothing else in `distribute()` changed

Two tests, covering all four other buckets, each with a positive control.

`test_C3a` — **treasury** and **liquidity**, in the same crank as the accrual, at
allocation `[4000, 0, 0, 6000]`: treasury `100e18` in kind off the top, creator
`360e6` accrued, liquidity remainder `540e6` parked as pending principal,
`accountedQuote6 == 900e6` (conservation). *Control:* the same fixture at
`treasuryBps = 2000` moves all three to `200e18 / 320e6 / 480e6`.

`test_C3b` — **burn** and **dividend**, on a crank with `wQuote == 0` so only the
token branch runs, at `[0, 3000, 3000, 4000]`: treasury `100e18`, burn `270e18`
really transferred to `DEAD`, dividend `270e18` delivered to the tracker with
`syncDeposit` called once, liquidity remainder `360e18` parked. *Control:*
`burnBps` 3000 → 5000 moves the burn to `450e18` and the remainder to `180e18`.

**And the broadest evidence is the suite itself: 603 → 609 tests, 0 failed.** The
603 pre-existing tests cover burn, dividends, liquidity and the treasury far more
widely than these two do, and none of them moved.

### 4.5 Claim 4 — the ordering at `:1476` is load-bearing, and still is

The natspec said the dividend must precede the creator because `_pushQuote`
**parks on failure**, committing `claimableQuote6`/`accountedQuote6` before
`_fundTracker` — a send whose failure path *continues* — which is the shape
`ordering-census.mjs` RULE 1 refuses.

**The change strengthens that reason rather than disturbing it.** `_accrueQuote`
writes the same two fields **unconditionally**, so the commit block RULE 1
reconstructs in front of `_fundTracker` is now populated on *every* crank rather
than on the unlucky ones.

Proven, not argued — **mutant O1**, the two statements transiently swapped:

```
DEFECT  R1  _allocate  via:_fundTracker
        DEFECT (parks, and claimableQuote6, accountedQuote6 are NOT restored
                on the failure path)
TOTAL VIOLATIONS: 1      (census exit 2)
```

Unswapped, the census reports `TOTAL VIOLATIONS: 0`. The natspec at that site now
names this mutant instead of the constraint it used to merely assert.

**What RULE 1 now sees — the full row-by-row diff, baseline vs change:**

```
-  ok  R1  _allocate  via:_pushQuote  UNTESTED (low-level send whose success is never read)
   paths total   162 -> 161
   UNTESTED       43 -> 42
   VIOLATIONS      0 ->  0
```

**Exactly one row removed. Zero rows added. Zero verdicts changed.** The row is
gone because `_accrueQuote` performs no send at all, so `_allocate` has one fewer
send site — the census can now see *more* of what remains, which is why it
refuses the old pin (§9).

### 4.6 Claim 5 — a creator who never claims loses nothing, and one who cannot claim loses everything

`test_C4`: three cranks accrue `900e6` each, `CREATOR.balance` stays `0`
throughout, a **fourth crank with no new arrival returns `(0, 0)`** and does not
move the credit — which is the assertion that the parked money is not being
re-split as revenue — and one `claim()` pays the full `2700e18`, leaving
`accountedQuote6 == 0`.

`test_C5` is **the cost of this change, measured rather than argued.**

> `creator` is `ArgusV4HookedPortal.launch`'s `msg.sender` (`:1170`), written
> once in `initialize` (`:647`). There is **no setter, no owner, no rescue path,
> and no EOA requirement** — `grep` for `tx.origin` in the hooked Portal returns
> nothing. **A contract can be the creator, permanently.**

So the test deploys a `ReceiveOnly` contract — it can accept value and cannot
originate a call — and puts it in **both** slots:

- as **creator**: it accrues `900e6`, its balance stays `0`, a stranger's `claim()`
  reverts and cannot move it. There is no caller anywhere that can. **Permanent.**
- as **treasury**, same contract, same run: it is **paid `100e18`**.

**That contrast is the control.** It rules out "the fixture is simply unpayable"
and isolates the stranding to the claim-only path. **Claim-only raises the
requirement on the creator address from *can accept a transfer* to *can make a
call*, forever, on a contract that cannot be patched.** Under the push, such an
address was paid automatically. This is the one thing in this change that a
client should be made to say yes to out loud.

---

## 5. SIZE

| | baseline `84467f5` | change | delta |
|---|---|---|---|
| `ArgusV4HookedSplitter` runtime | **17,436 B** | **17,588 B** | **+152 B** |

Headroom to EIP-170 (24,576): **6,988 bytes**. It grew despite deleting a call
site because `_pushQuote` remains (the treasury still uses it) and `_accrueQuote`
plus the `Accrued` topic are additive.

> ⚠️ **THAT 6,988 IS STALE, AND IT IS ALSO SIX BYTES FROM A DIFFERENT
> CONTRACT'S FIGURE, WHICH IS HOW IT GOT QUOTED AT THE WRONG ONE.** It was
> correct at runtime 17,588. `daaa586` then removed `_postTreasury` and the last
> `_pushToken` call site, so the splitter fell to **17,258 B / 7,318 B** - and
> the `ArgusV4HookedPortal`'s margin at that same commit is **6,982 B**, six
> bytes away, which is the number that has been circulating in briefs as "the
> splitter's headroom". They are two different contracts and only one of them is
> where a splitter change lands.
>
> **Current, measured on `feat/splitter-claim-for` with `forge build --sizes
> --skip 'test/**'`:** the splitter is **17,313 B**, margin **7,263 B**, after
> `claim()` was replaced by `claim(address account)` (+55 B). The Portal is
> unchanged at 17,594 B / 6,982 B. See `REMEDIATE_SPLITTER_CLAIM_FOR.md` §2.

---

## 6. THE FROZEN LINE

Instrument: sha256 of `bytecode.object`, `deployedBytecode.object` and
`rawMetadata` for every artifact whose `compilationTarget` is under `src/` — **47
artifacts: 22 with runtime bytecode, 25 zero-runtime interfaces.** **Positive control first**: a probe function planted transiently in
`ArgusV4FeeLocker` moved **8 contracts including `ArgusV4TaxHook`**, and
reverting it restored the fingerprint file byte-identically. The instrument can
see a bytecode change, including one that reaches the frozen hook.

**Against that control, the change moves two contracts and no more:**

| Contract | creation | deployed | metadata | runtime |
|---|---|---|---|---|
| `ArgusV4HookedSplitter` | moved | moved | moved | 17,436 → 17,588 |
| `ArgusV4HookedPortal` | moved | moved | moved | **24,355 → 24,355** |
| **the other 20 contracts with bytecode** | **identical** | **identical** | **identical** | **identical** |

Plus **7 of the 25 zero-runtime interface artifacts** (6 in the splitter's file,
1 in the Portal's) whose *metadata only* moved — they have no bytecode and are
never deployed — and **18 interfaces untouched.** So of 47 artifacts, **9 moved,
and only 2 of those have any executable bytes at all.**

**The Portal's move is the metadata trailer and nothing else, localised to the
byte:**

```
ArgusV4HookedPortal deployed bytecode, origin/arc-chain vs this branch
  same length          : True (24,355 bytes)
  differing nibbles    : 59
  all inside final 53B : True     <- the CBOR metadata block
  first differing byte : 24,312 of 24,355
```

**Zero executable bytes moved.** The Portal imports the splitter, so the
splitter's source hash is inside the Portal's metadata, so the IPFS hash in its
CBOR trailer changes. **This is unavoidable** — no edit to the splitter, including
a comment-only one, can leave it alone — and it means **the Portal must be
redeployed alongside the splitter.** I did not touch the Portal; a parallel window
owns it.

🟢 **THE MINED HOOK ADDRESSES ARE SAFE, AND THIS WAS THE LOAD-BEARING QUESTION.**
`ArgusV4TaxHook` imports only `V4PoolKey` from `ArgusV4FeeLocker` and **does not
import the splitter**, so the splitter is not in the hook's compilation unit.
`test/HookCreationCodePin.t.sol` — whose own header warns that a *comment-only*
edit moved that hash once before — **passes** on this branch. Every mined salt and
every hook address in `DEPLOYED.md` and `test/fixtures/hook-salt-miner.json`
survives unchanged.

---

## 7. GAS — the brief's second claim, measured

Transient probe, identical source on both sides, `distribute()` only, wrapped in
`gasleft()`. **Not committed**, because an assertion-free test banked in the suite
is a dead instrument by this repo's own standard.

| crank | push (`84467f5`) | claim-only | delta |
|---|---|---|---|
| first (cold slots) | 129,881 | **137,759** | **+7,878 — WORSE** |
| second (steady) | 35,981 | **29,559** | **−6,422 (−17.8%)** |
| third (steady) | 35,981 | **29,559** | **−6,422 (−17.8%)** |

Second and third are byte-identical, so "steady state" is a plateau rather than
one reading. **The brief's claim is right in steady state and wrong on the first
crank**: two cold `SSTORE`s (0 → non-zero on `claimableQuote6[creator]` and on
`accountedQuote6`) cost more than the value-call to a not-yet-existing EOA they
replace. **Break-even lands inside the second crank** (+7,878 once, −6,422 per
crank thereafter), so for any launch that is cranked more than once the saving is
real. Margin: the steady-state saving is 6,422 gas against a 29,559-gas crank —
not a rounding artifact.

---

## 8. NATSPEC THE CHANGE MADE FALSE, AND CORRECTED

Three statements in the file stopped being true and were rewritten rather than
left to rot:

1. **`PUSH_GAS_STIPEND` (`:303`)** said *"there are exactly two named-address
   recipients here (treasury, creator)"*. There is now **one**: the treasury.
2. **The header table (`:186`)** — the creator row is marked `CLAIM-ONLY`.
3. **"NOTHING HERE MAY REVERT BECAUSE ONE DESTINATION FAILED" (`:263`)** — now
   records that the creator's bucket no longer sends *at all*, and that this is a
   change of **custody policy, not of liveness**: the push already parked, so the
   property that section asserts held before and holds after, by one fewer
   mechanism.

---

## 9. WHAT IS RED, AND WHOSE IT IS

`make verify` is `anchors census keeper test`. **It is red at `origin/arc-chain` in
this clone before any edit**, and the brief named two of the three.

| gate | baseline `84467f5` | this branch | mine? |
|---|---|---|---|
| `anchors` | **RED** — 4 of 170 rotted: MN3/MN4/MN6/MN7, all → `ArgusV4HookedPortal.sol` | **identical** | ❌ pre-existing |
| `census` | **RED** — saw 8 libraries, pin says 7 (~~`ArgusV4HookFlags` is the eighth~~ — **WRONG NAME, see the note under this table**) | **still red, same reason** | ❌ pre-existing |
| `keeper` | **RED** — 71/72; `ArgusV4HookedPortal.launches` returns 10 words, `lines.mjs` says 9 | **identical, 71/72, same test** | ❌ pre-existing — **and not named in the brief** |
| `test` | **GREEN**, 603/603 | **GREEN, 609/609** | ✅ +6, 0 failures |

🔴 **THE `census` ROW NAMED THE WRONG EIGHTH LIBRARY, AND THE CORRECTION IS
`REMEDIATE_CREATOR_CLAIM_ONLY.md` §7's, NOT THIS FILE'S.** It is repeated here
because this is the table a reader reaches first and the two disagreed.
`ArgusV4HookFlags` is declared in `src/ArgusV4TaxHook.sol` and was already
present at `af9fa26` — the commit that WROTE `--expect-libraries 7` and exited 0
while counting it — so it was one of the seven all along. The eighth is
**`ArgusV4Curve`** (`src/libraries/ArgusV4Curve.sol`), added by `e5ab247` to buy
EIP-170 headroom back off the Portal. Re-verified independently on
`arc-chain` `90c1273`: the file is absent at `af9fa26` and at `e5ab247^` and
present at `e5ab247`, and the census lists both libraries side by side today.
✅ The row's verdict — pre-existing, not this branch's — was and is correct; PR
#34 has since restated the pin to `8 / 41` and `make census` exits **0**.

🔴 **ONE GATE CHANGE IS MINE AND I COULD NOT APPLY IT.** With the library pin
corrected so the census runs at all, it now exits 2 on a *second*, new pin:

```
INSTRUMENT REACHED 161 PATHS AND COULD NOT EXAMINE 42 OF THEM, EXPECTED 43.
The census can now see more than it could; update the number and the sentence
that quotes it.
```

**The correct new value was `--expect-untested 42`** at the time this was
written, one token in the `census:` target of `contracts-ark/Makefile`. The census
is refusing an *improvement* — one unexaminable path was removed and none added
(§4.5) — which is exactly what that pin is for. **I did not make the edit: the
brief scopes this window to `src/`, `test/` and `*.md`, and the Makefile is none of
them.**

⚠️ **SUPERSEDED — the value is now 41, and 42 would be wrong.** `arc-chain` moved
under this branch when PR #32 merged: `daaa586` removed a *second* untested path
(`ArgusV4HookedSplitter._net (via:_pushToken)`, the token-side push to the treasury)
without restating its own pin. Two branches each removed one row, independently, and
neither could see the other's. See `REMEDIATE_CREATOR_CLAIM_ONLY.md` §7.0 for the
row-level accounting; the pin is `41` and both departures are named on the Makefile
target.

---

## 10. WHAT I REFUSED TO CONCLUDE

- ~~**That the 100,000-gas callback was exploitable.** I state it is *bounded* by
  100,000 gas and that a v4 `unlock`/`swap`/`settle` round trip does not fit in
  it. **I did not measure that round trip's gas on this branch**, so the bound is
  reasoned from the shape of the call, not from a number I ran. Treat it as the
  reason the surface was small, not as a proof it was zero.~~
  🔴 **THIS REFUSAL WAS CORRECT AND THE CLAIM IT GUARDED WAS NOT.** Refusing to
  conclude the callback was exploitable was right. But §0 went on to assert the
  OPPOSITE conclusion — that it was *not* — from the same unmeasured bound, which
  is the same error in the other direction and the more expensive one, because it
  is the direction that reassures. Measured on this branch: the round trip costs
  **79,679 gas**, fits inside the 100,000 stipend, and moves the pool price. See
  §0 and `test/fork/MeasureStipendWindow.t.sol`.
- **That fork behaviour is unchanged.** `ARC_RPC_URL` is unset in this clone and
  `make verify` does not include `test/fork/*`. **The 25 fork suites — including
  `ReworkV4Splitter3`, which is where the netting swap, the sandwich ladder and
  the F-1/F-2 measurements actually live — were not run.** Every fixture here is
  built so the swap does *not* run, which makes the unit proofs clean and makes
  them silent about the swap. An adversarial audit should run the fork suite.
- **That `make test` passing means the money path is covered.** It means 609
  unit tests pass. The census still reports **41 unexamined paths** (42 when this
  was written, before the rebase onto `7a0cf93`), four of them on this contract's
  `_deliverPrincipal`.
- **That the client wants this.** §4.6's stranding is permanent and irreversible,
  and it is a product decision, not an engineering one.

---

## 11. WHERE MY OWN INSTRUMENTS WERE WRONG FIRST

Four, all caught in-session, all by something other than my own reading.

1. **I deleted a live constant while editing a comment.** My python replacement
   for the `PUSH_GAS_STIPEND` natspec included the declaration line in the
   *match* and omitted it from the *replacement*, silently removing
   `uint256 private constant PUSH_GAS_STIPEND = 100_000;`. Caught by the
   compiler, not by me: `Undeclared identifier ... :1748`. **A comment edit that
   spans a code line is a code edit.**
2. **I wrote `address(0xT1)` in the test fixture.** Not hex. Caught by the
   compiler.
3. **I left a no-op `vm.store(...)` in `test_C5`** with the wrong arity, from a
   draft where the control was built differently. Caught by the compiler, and it
   would have been noise in a test whose whole value is the contrast it draws.
4. **My natspec cited a test that does not exist.** I wrote *"`test_C7` swaps
   them transiently and asserts the census reports DEFECT"* before deciding the
   ordering control would be a **census mutation**, which is not a forge test and
   could never be `test_C7`. Nothing would have failed on this — it would simply
   have shipped a citation to nothing, in a comment whose entire job is to stop a
   future reader swapping two lines back. Corrected to name mutant O1 and §4 of
   this file. **This is the same class as the four rotted anchors in §9: a
   pointer that no longer points at anything, in a file that reads as maintained.**

---

## 12. FILES

```
M  contracts-ark/src/ArgusV4HookedSplitter.sol                              (+104 -16)
A  contracts-ark/test/unit/ArgusV4HookedSplitterCreatorClaim.t.sol          (6 tests)
A  contracts-ark/CREATOR_CLAIM_ONLY.md                                      (this file)
```

Not pushed. This goes to an independent adversarial audit before it reaches the
client.
