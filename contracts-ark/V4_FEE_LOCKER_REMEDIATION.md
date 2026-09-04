# Remediation — closing the evidence gap on `ArgusV4FeeLocker`

**Subject:** `contracts-ark/src/ArgusV4FeeLocker.sol` at `4394b6a`, **unmodified**
(sha256 re-asserted at the end of this file).
**Branch:** `remediate/v4-fee-locker-evidence`, cut from `feat/v4-fee-locker`.
**Responding to:** `contracts-ark/AUDIT_V4_FEE_LOCKER.md` on `audit/v4-fee-locker`.
**Chain:** Arc mainnet 5042, `https://rpc.arc-scan.org` (`eth_chainId` → `0x13b2`, verified live at the
start of this session). Fork tests `--threads 1`. Read-only: nothing was deployed to any chain.
**Toolchain:** forge 1.7.1, solc 0.8.24, optimizer 200, cancun — the repo's own `foundry.toml`, unchanged.

**Ground rule applied throughout:** the audit is a claim. Every finding acted on below was reproduced
here first, by this session, against the live deployment or against the compiled artifact. Where a
reproduction sharpened, bounded, or partly refuted the audit's version, that is stated as such and
the audit's number is kept beside mine.

---

## Task 0 — the contradiction, settled

**A stray `0x3600` transfer into a bound locker is STRANDED. It is not absorbed into the next split,
it is not paid out, and nobody can claim it. The audit's claim (a) stands.**

There is no contradiction to resolve. `collect()` does make two unguarded `balanceOf` calls per
currency — four in all, at `:525 :526 :538 :539`, with a fifth at `:620` in `_burnTokenSide` — and the
audit is right about that (F-7). But the four in `collect()` **bracket** the harvest:

```solidity
uint256 quoteBefore6 = IERC20(ArgusUnits.USDC).balanceOf(address(this));   // before
positionManager.modifyLiquidities(...);
uint256 quoteUsdc6   = IERC20(ArgusUnits.USDC).balanceOf(address(this)) - quoteBefore6;  // after − before
```

The split is sized from `quoteUsdc6`, a **delta**. A donation that landed before the crank appears in
both terms and cancels. Reading F-7 as "the split is sized from `balanceOf`" is the misreading; F-7 is
a **liveness** claim (a token whose `balanceOf` reverts bricks the crank), not a sizing claim, and
those two live in different sentences of the same finding.

**Measured on the fork, against the live PoolManager and PositionManager**
(`test/fork/ArgusV4FeeLockerRemediation.t.sol::ArgusV4FeeLockerDonationTest`). An unrelated address
transferred 7 USDC of `0x3600` into a bound locker, then a stranger cranked:

```
T0 donated in       (wei): 7000000000000000000
T0 harvest quote    (6dp): 49999
T0 treasury paid    (wei): 14999000000000000
T0 creator paid     (wei): 35000000000000000
T0 locker left      (wei): 7000000000000000000        <- the donation, to the wei
```

`14999000000000000 + 35000000000000000 = 49999000000000000` — exactly `toNative18(49999)`, the
**harvest**, with the 30/70 split intact. Not one unit of the donation was distributed.

Three further measurements pin it as mechanism rather than coincidence:

| Measurement | Result |
|---|---|
| **Control** — the same crank with no donation | locker ends at **0**, so the 7e18 residue above is the donation, not a rounding remainder |
| **A/B** — identical world, with and without the donation | paid out **49999000000000000 in both runs**; the reported harvest is identical too |
| **Is it recoverable?** | `claim()` from the treasury, the creator and the donor all revert `NothingToClaim()`; `claimableNative18` is 0 for all three; a **second** crank with nothing accrued harvests 0 and leaves the 7e18 exactly where it was |

**Consequence for the record.** The `receive()` removal's stated rationale — *"a contract whose
premise is 'nothing leaves except fees' should not be able to accept something it cannot pay out"* —
is **a documentation defect, not a live one**. The locker can be made to hold value it cannot pay out;
the absence of `receive()` does not prevent that on Arc, because `0x3600` is the native balance and an
ERC-20 `transfer` moves it without touching the recipient's code. But nothing is at risk: the donor
loses their own money, no other party's money moves, and no path is bricked. The sentence is wrong;
the design is not. Correction applied in `V4_FEE_LOCKER_REPORT.md` §3.1 (Task 5).


---

## Task 1 — the freeze, rebuilt as behaviour

### The defeat, reproduced first

The audit's C4 was reproduced exactly before anything was built. Five lines added inside `collect()`,
after `emit FeesCollected(...)`:

```solidity
if (msg.data.length >= 36) {
    address smuggled;
    assembly { smuggled := calldataload(4) }
    if (smuggled != address(0)) { (bool k,) = smuggled.call{value: address(this).balance}(""); k; }
}
```

Measured against the suites **as shipped at `4394b6a`**:

```
unit 34 passed / 0 failed        fork 16 passed / 0 failed
methodIdentifiers: 13            abi function/receive/fallback: 13 / 0 / 0
runtime bytes: 5184 -> 5295
```

**Fifty green tests, no new ABI entry, no forbidden name, and the whole balance reachable by an
attacker-supplied address.** The freeze could not see it because it reads names, and this changes a
body.

### What was built

Four instruments, all in `test/unit/ArgusV4FeeLocker.t.sol` beside the two existing nets.

| Instrument | What it asserts | Why this shape |
|---|---|---|
| `test_theReviewedBodyIsPinnedByItsRuntimeCodehash` | `keccak256` of the **metadata-stripped** deployed runtime code equals a pinned constant, and its length equals a pinned 5,131 | Any change to the executable turns it red regardless of ABI shape. Stripped rather than raw because solc's CBOR trailer hashes the source TEXT, so a raw pin fires on a comment edit — and a pin that fires on every doc change gets re-blessed reflexively, which is how the next real change gets waved through with the same reflex |
| `test_noEntryPointIsPayableAndTheMutabilitiesAreFrozen` | every ABI entry's `stateMutability`: 9 `view`, 4 `nonpayable`, **0 `payable`** | The existing walker counts `type == "function"` and never reads `stateMutability`; the existing value test sends **empty calldata**, which reaches no function at all. `payable` was invisible to both |
| `test_theStateChangersRefuseAValueCarryingCall` | the deployed clone refuses `collect{value:1}()`, `claim{value:1}()`, `bindPosition{value:1}(…)`, with a no-value control | The one above reads a compiler annotation; this reaches the `callvalue` check in the bytecode |
| `test_appendedCalldataIsInertOnBothZeroArgumentEntries` | `abi.encodePacked(collect.selector, bytes32(uint160(thief)))` succeeds, moves nothing to the thief, and produces a **byte-identical** outcome to the bare 4-byte crank — and the same on `claim()` | This is the behavioural statement of C4, in the attacker's own shape. "The thief got nothing" alone would also hold if the call had simply reverted, so the call is asserted to SUCCEED and the outcome compared against a snapshot of the honest crank |

A fifth, `test_everyUnitThatLeavesReachesOneOfTheThreeLegitimateSinks`, states the closure property
as arithmetic over four push/burn shapes: `paid + parked == harvested`, the parked total equals the
balance, and a fourth party, the cranker and the burn address hold exactly what they should.

### The eight freeze attacks, after

Every row was re-planted against the new suite. `caught by` names the instrument, and **P** marks the
runtime pin, which is a tripwire rather than a discriminator — it says *the body changed*, not *the
body got worse*.

| # | Attack | Before | After | Caught by |
|---|---|---|---|---|
| C1 | `uint256 public constant VERSION` | caught | **caught** | surface count, ABI count, mutability walker (`unclassified entry: VERSION`), P |
| C2 | init flag made public | caught | **caught** | surface count, ABI count, mutability walker, P |
| C3 | `harvestTo(address,uint256)` added | caught | **caught** | surface count, ABI count, mutability walker, P |
| C4 | **`calldataload(4)` smuggle inside `collect()`** | **SURVIVED** | **caught** | `test_appendedCalldataIsInertOnBothZeroArgumentEntries` — *"A SMUGGLED WORD REACHED AN EXTERNAL CALL: 1000000000000000000 != 0"* — and P |
| C5 | a second contract in the same `.sol` file | SURVIVED | **NOT caught** | — see below |
| C6 | external function via a second base contract | caught | **caught** | surface count, ABI count, mutability walker (`unclassified entry: ping`), P |
| C7 | **`payable` on `collect()`** | **SURVIVED** | **caught** | mutability walker — *"A STATE CHANGER TOOK VALUE: collect is payable"* — `test_theStateChangersRefuseAValueCarryingCall` (*"collect() ACCEPTED VALUE"*), and P |
| C8 | **`payable` on `bindPosition()`** | **SURVIVED** | **caught** | mutability walker, and P |

**SEVEN of eight, not eight.** C5 is not caught and will not be by anything here. A second contract
in the same file compiles to its **own** artifact and leaves `ArgusV4FeeLocker`'s executable
byte-identical, so the pin cannot see it — and it should not: such a contract has no entry point at
the locker's address and is unreachable through it. The audit lists C5 as informational for the same
reason. **Saying so is the point: this closes the two drains and the two `payable` edits, and leaves
one route open that is not a route to the money.**

### Two honest limits on the pin

1. **It fires on every source change, including good ones.** Every one of the twenty-nine mutants in
   this session turned it red. It is a re-review trigger, not evidence of harm, and the diff still
   has to be read. Where the table above lists a behavioural instrument beside it, that instrument is
   the evidence.
2. **The size assertion fires before the hash.** Most edits change length, so the message a developer
   usually sees is *"the executable body changed SIZE"*. The hash is not decoration: mutant **M8**
   (`claim()`'s zeroing moved after the send) is byte-length-identical, and it is the hash that
   caught it — `0x0b16d78438c291c4… != 0x6ed14bcb3c648b80…`. The pin is load-bearing on both axes and
   both have been watched firing.

---

## Task 2 — the untested invariants (audit F-1, F-2)

### F-1 reproduced: two defences, no instrument, and one measured theft

All three claim mutants reproduce against the shipped suite at `4394b6a` — **34 unit and 16 fork
tests green in every case**:

| Mutant | Edit | Shipped suite |
|---|---|---|
| M8 | `claim()` zeroes the slot AFTER the external call; `nonReentrant` kept | green / green |
| M9 | `nonReentrant` removed; zeroing kept before the call | green / green |
| M10 | **both removed** | green / green |

M10 is exploitable exactly as the audit describes: two payees both refuse their push, both park
(300,000 / 700,000 against a 1,000,000 crank), and the treasury then claims and re-enters once,
drawing **600,000 out of a 300,000 park** — the difference taken from the creator's parked money.

### The canary, and why it had to watch the mechanism

The instruction was that the new test must go red with **either** protection removed individually,
not only with both. That rules out asserting the money: **either defence alone produces the correct
payout**, which is precisely why M8 and M9 are harmless in isolation and why nothing noticed.

`test_aReentrantClaimantDrawsItsParkAndNoMore` therefore makes three observations, and the middle one
is the reason it exists:

1. **checks-effects** — the claim slot reads **zero** from inside the payee's own `receive()`. Only
   M8 changes this.
2. **the guard, by its own error** — the re-entrant `claim()` reverts with
   `ReentrancyGuardReentrantCall()` `0x3ee5aeb5` **specifically**. Under M9 it reverts
   `NothingToClaim()` `0x969bf728` instead, because the zeroing already happened — a bare "it
   reverted" assertion could not tell those apart.
3. **the money** — the draw equals the park, the other payee's park is untouched and still fully
   claimable, and the attack is asserted to have **fired**, so the test cannot be vacuous.

The three runs, all against the same test:

```
M8   -> RED  "THE SLOT WAS STILL FUNDED WHEN THE PAYEE GOT CONTROL: 300000000000000000 != 0"
M9   -> RED  "the re-entrant claim() was stopped by something OTHER than the guard:
              0x969bf728... != 0x3ee5aeb5..."
M10  -> RED  "THE SLOT WAS STILL FUNDED WHEN THE PAYEE GOT CONTROL: 300000000000000000 != 0"
pristine -> PASS, with `reentered() == true`
```

### F-2 reproduced, and the solvency invariant

Mutant **M20** — `claimableNative18[to] += amountNative18` added to `_push`'s **success** branch —
survives everything shipped. The two tests that look like they should catch it do not: one inspects
only the claim of the payee whose push *failed*, and the other asserts `address(l).balance == 0`,
which stays true because the money left and only the phantom claim remains.

The property, stated for the first time: **the sum of all parked claims is always ≤ the locker's
balance.** Instrumented three ways, deliberately overlapping:

- `_assertParkedClaimsAreBacked(...)` — a helper, called at the end of **thirteen** existing
  money-path tests rather than living in one dedicated place;
- `test_aPaidPayeeIsLeftWithNoClaimAndTheLockerStaysSolvent` — the direct statement of M20: a payee
  who was **paid** must hold no claim, and must not be able to draw one;
- `ArgusV4FeeLockerSolvencyInvariant` — a **stateful** invariant over fuzzed sequences of
  crank / refuse / accept / claim, asserted by Foundry after every call, with an `afterInvariant`
  control requiring the sequence to have actually cranked, actually parked, and actually paid a claim.

Under M20 the invariant produces a counterexample within one run and the targeted assertions fire
across the suite, including in the fork remediation suite (*"treasury parked: 14999000000000000 !=
0"*).

### A defect in this session's own new instrument, found by its own control

The `afterInvariant` control fired on a **pristine** contract during the mutation sweep. Cause:
Foundry persists a failing invariant sequence under
`cache/invariant/failures/<contract>/<invariant>` and **replays it** on the next run — one shrunk
call, which cranks nothing, so all three counters are zero and the control fails on a contract that
is now correct. The M20 counterexample from an earlier mutant was poisoning every later result. Fixed
two ways: the mutation driver clears that directory before every run, and the control's message and
natspec now name the replay explicitly, because the next person to see it will otherwise chase the
contract. **The control caught a defect in the instrument rather than in the code, which is what it
is for.**

### The U9 miscitation

Corrected in place in `V4_FEE_LOCKER_REPORT.md` §2.5, struck rather than rewritten. **U9
(`test_aReentrantRecipientCannotReEnterCollect`) is `collect()`'s guard.** The report presented it
under the `_splitQuote` / `_push` / `claim()` section as one of "all four properties have RED runs",
and `claim()`'s two defences had no RED run at all until this session.

---

## Task 3 — the fork-equivalence problem, stated honestly

### The audit's F-9 confirmed, and then bounded

`0x04 INCREASE_LIQUIDITY_FROM_DELTAS` is fork-equivalent to `0x01`, reproduced here: the unit mock
refuses it (`UnsupportedAction(4)`) and **every fork assertion stays green**. With `0x00` that makes
**three** of the six accepted slot-0 bytes fork-equivalent, not one. The report's §4.1 and §9.3 are
corrected in place.

Verified against `Uniswap/v4-periphery@dce236d` source, fetched and read this session rather than
taken from the audit:

- `_handleAction` accepts **15** of the **28** declared action bytes — 6 below `SETTLE`
  (`0x00 0x01 0x02 0x03 0x04 0x05`) and 9 at or above (`0x0b 0x0d 0x0e 0x11 0x12 0x13 0x14 0x15 0x16`).
- `_increaseFromDeltas` derives its liquidity from
  `getLiquidityForAmounts(sqrtP, lowerP, upperP, _getFullCredit(c0), _getFullCredit(c1))`. At the
  **first** action of the batch both credits are zero, so the liquidity is zero and it reaches the
  identical `_modifyLiquidity(info, poolKey, 0, bytes32(tokenId), hookData)` that `_decrease` reaches
  at `-(0)`.
- The slippage checks differ and both pass: `validateMinOut` compares `toUint128(0) < 0` (false) and
  `validateMaxIn` only fires `if (amount < 0 && …)`.

### THE NEW RESULT: the `0x04` equivalence is contingent on the tokenId, and the bound is 160

The two actions decode their params **differently**, and the audit noted this without following it to
the edge. `decodeIncreaseLiquidityFromDeltasParams` reads `hookData` with `params.toBytes(3)`, and
word 3 of this contract's five-field encoding is the `amount1Min` zero — so `toBytes` takes the slice
**length** out of word 0, which is the **tokenId**, and starts it 32 bytes in. Its bounds check is

```
params.length + params.offset  >=  length + offset
        192    + off           >=  tokenId + off + 32
                           192  >=  tokenId + 32
                       tokenId  <=  160
```

`192` is this contract's `params[0]` length exactly — five head words plus one length word — and the
test asserts it rather than assuming it.

**Measured against the real PositionManager, both sides in one run, with no mutation of `src/`**
(`test_T3_theZeroX04EquivalenceIsBoundedByTheTokenId` — it builds `collect()`'s bytestring field for
field, swaps only the action byte, and sends it from an address that owns the position):

```
T3 low  tokenId (<=160): 160        0x04 -> SUCCEEDS   (indistinguishable from 0x01)
T3 high tokenId (>160) : 161        0x04 -> REVERTS    0x3b99b53d = SliceOutOfBounds()
controls               : 0x01 succeeds at BOTH ids
```

`0x3b99b53d` is `CalldataDecoder.SLICE_ERROR_SELECTOR`, confirmed against the source constant and
against `cast sig "SliceOutOfBounds()"`.

**So the blind spot is real but narrower than the audit states, and it is an accident of one number
rather than a property.** The locked position at the repo's fork pin is id 159 — three under the
edge. A launch that mints position 161 or higher would make the `0x04` mutant fork-RED on its own.
`{0x00, 0x01}` stays genuinely equivalent at any tokenId, because those two share
`decodeModifyLiquidityParams` and are byte-identical.

### The encoding table — every value, and what could detect it wrong

Every row measured this session. **unit** = `test/unit/ArgusV4FeeLocker.t.sol`, **fork** = the two
fork suites against the live Arc deployment. "Mock only" rows are the finding.

| # | Value | Mis-encoded as | unit | fork | What could detect it wrong |
|---|---|---|---|---|---|
| 1 | `actions[0] = 0x01` | `0x00` INCREASE | RED | **green** | **ONLY THE MOCK.** `MockV4Posm` rejects it; the chain cannot tell the two apart at zero liquidity |
| 1 | ″ | `0x04` INCREASE_FROM_DELTAS | RED | **green** | **ONLY THE MOCK — while the tokenId is ≤ 160.** Above that the chain refuses it (`SliceOutOfBounds`) and the fork suite would catch it |
| 1 | ″ | `0x02` MINT / `0x03` BURN / `0x05` MINT_FROM_DELTAS | RED | RED | both, on the chain's own refusal — audit-measured, not re-run here |
| 2 | `actions[1] = 0x11` | `0x0e` TAKE | RED | **RED** | both: `test_F1` (no quote fees), `test_F2`, `test_F4`, `test_F5`, and all three T0 tests |
| 2 | ″ | `0x13` CLEAR_OR_TAKE (forfeits the fee) | RED | **RED** | both: F1/F2/F5 and all three T0 tests |
| 3 | the order of the two bytes | reversed | RED | **RED** | both: F1/F2/F4/F5 and all three T0 tests |
| 4 | `params[0].tokenId` | `tokenId + 1` | RED | **RED** | both: F1/F2/F4/F5 and all three T0 tests |
| 5 | `params[0].liquidity = 0` | `1` | RED | **RED** | both, and it is the most strongly pinned value in the encoding: unit `test_theZeroLiquidityIsUnreachableAsAParameter` **and** `test_collectSendsDecreaseZeroThenTakePairToItself`, fork F1 (principal moved), F4, F5 |
| 6 | `params[0].amount0Min = 0` | `1` | RED | **RED** | both — the chain reverts `MinimumAmountInsufficient`; fork F1/F2/F4/F5 |
| 7 | `params[0].amount1Min = 0` | `1` | RED | RED | as above — audit-measured, not re-run here |
| 8 | `params[0].hookData = ""` | `0x01` | RED | **green** | **ONLY THE MOCK** (`test_collectSendsDecreaseZeroThenTakePairToItself` reads `lastHookDataLength`). Inert on chain while `hooks == address(0)` is enforced: there is no hook to deliver it to |
| 9–10 | `params[1].currency0 / currency1` | order swapped | RED | **green** | **ONLY THE MOCK, AND THE MOCK'S RED IS AN ARTIFACT** — see below |
| 9–10 | ″ | `collect()`'s `quoteIs0` ternary hardcoded `true` | RED | **green** | **ONLY THE MOCK, same artifact.** The unit RED comes from `test_collectEncodesTheReversedOrderingToo` and the reversed-ordering fuzz — i.e. from the *other pool ordering*, not from the take |
| 11 | `params[1].recipient = address(this)` | `address(1)` = `MSG_SENDER` | RED | **green** | **ONLY THE MOCK.** A true equivalent on chain: `msgSender()` **is** the locker |
| 11 | ″ | `address(2)` = `ADDRESS_THIS` (the POSM) | RED | **RED** | both: F1/F2/F5 and two of the three T0 tests |
| 12 | `deadline = block.timestamp` | `block.timestamp - 1` | RED | **RED** | both — the chain reverts `DeadlinePassed`; F1/F2/F4/F5 |
| 12 | ″ | `type(uint256).max` | RED | **green** | **ONLY THE MOCK** (`lastDeadline`). Harmless: an unbounded deadline on a permissionless zero-liquidity crank buys an attacker nothing |
| 13 | the `(amount0, amount1)` RETURN ordering | hardcoded | **green** | **RED** | **ONLY THE FORK** — the one row where the mock is blind and the chain is not: F1 (`fee is not ~1% of input`), F2, F5, and T0 |

**Six of the eighteen rows are provable only by a mock this project wrote.** Rows 1 (`0x00`), 1
(`0x04`, id ≤ 160), 8, 9–10 (both mutants), 11 (`address(1)`) and 12 (unbounded deadline). For each of
those, a green fork suite is a claim about the mock, not about the chain. None is a security hole —
all six are `onlyIfApproved`-gated or inert — but the acceptance measurement does not reach them and
should not be read as if it did.

### U15 — the audit's counter-claim CONFIRMED, and the report row corrected rather than deleted

The audit says U15's RED overstates itself: the unit mock makes the `TAKE_PAIR` currency **order**
look load-bearing when the chain ignores it. **Confirmed, twice over.**

*From `dce236d` source:* `_takePair(c0, c1, r)` is exactly `_take(c0, r, _getFullCredit(c0)); _take(c1,
r, _getFullCredit(c1))`. The amount for each currency comes from the PoolManager's own delta
accounting **per currency**, and both go to the same recipient. Swapping the pair changes the order of
two independent full-credit takes and nothing else.

*From measurement:* A13 (swap `params[1]`'s currencies) and A16 (hardcode the ternary) are **both fork-green**.
`MockV4Posm` pays `owed0` in `lastCurrency0` and `owed1` in `lastCurrency1`, so in the mock the order
the locker encodes decides which asset comes back — which is why both go unit-RED with
`ERC20InsufficientBalance`.

**The row is corrected, not deleted.** The test is worth keeping: it pins the *intent* that the
locker reads `quoteIsToken0` rather than assuming an ordering, and it is the only thing in the repo
that would catch a future edit that stopped reading it. What it does **not** prove is that the
ordering is load-bearing for the money. On chain, the three lines of `collect()` that build the
`TAKE_PAIR` pair are **inert with respect to the money**; the ordering matters only for the
`(amount0, amount1)` return, and **that** the fork does pin — A17 is unit-green and fork-RED, the
mirror image, and the one place the fork is the stronger instrument.

---

## Task 4 — the decoy lock. Reproduced, argued, NOT fixed.

All four shapes bind against the **real** PositionManager on the fork
(`ArgusV4FeeLockerDecoyBindTest`). Each emits a `PositionBound` an indexer cannot tell from a real
lock. Nothing was changed in `src/`; this section is the question that goes to the client.

```
[PASS] test_D_a_bindAcceptsOneUnitOfLiquidity
         D-a bound liquidity: 1
[PASS] test_D_b_bindAcceptsADecoyPoolAtAnotherFeeTier          fee 500 / spacing 10, not 10000 / 200
         D-b bound poolId (decoy): 0xd86eb5b14b4d6da8f1d52b7aefd89d98303127b91cddd8717619a9356010ef1e
         D-b real launch poolId  : 0x8ffc5da771f0fb980336e9a016f7ee59bce198bcf252e0da1d6b889f73530b53
[PASS] test_D_c_bindAcceptsARangeBelowSpotAndOneThatStraddles
         D-c startTick    : -368433
         D-c below  lo/hi : -372600 .. -368600   (tickUpper <= spot: PURE QUOTE, none of the supply)
         D-c straddle lo  : -369600 .. -367600   (holds both assets)
```

The decoy poolId and the tick reproduce the audit's figures exactly. Two things this session had to
get right that the audit's summary does not mention, recorded so the next reader does not repeat
them: the below-spot range needs **floor**-aligned ticks (`startTick` is negative and Solidity's `/`
truncates toward zero, so `(t / S) * S` sits *above* `t`), and the minter has to be armed and funded
on the **USDC** leg, which no other fork test in this repo has ever needed because every range it
mints starts above spot.

### What a hostile or buggy Portal can publish that these guards admit

The six guards check the caller, one-shotness, custody, the hook, the pair, and `liquidity != 0`.
They do not check **how much**, **which** `{token, USDC}` pool, or **where** the range sits. So:

1. **Mint the whole supply into pool A and leave it unlocked; mint 1 unit into pool B — same pair,
   different fee tier — and bind that.** `PositionBound` fires with a valid `PoolId`, the locker is
   internally consistent, and there is no rescue to undo it.
2. **Bind a range entirely below spot.** It holds pure quote and none of the launched supply. The
   "locked LP" contains none of the token.
3. **Bind a straddling range.** Part of the locked value is quote the creator supplied and can be
   removed from circulation talk entirely; only part is the supply.
4. **Bind one unit of liquidity.** Economically nothing, published as a lock.

The locker is not wrong afterwards in any of these. `collect()` still harvests exactly what that
position accrued, the split is still exact, the principal still cannot move. **The defect is not in
the locker's behaviour; it is in what a third party is invited to read off its event.**

### What enforcing it would cost

| Constraint | What it would forbid that a legitimate launch might want |
|---|---|
| **Expected `PoolId` argument** | Nothing, in the current design — the Portal creates the pool and mints the position in the same transaction, so it knows the id. It costs one argument and one `keccak256`. It would forbid a future flow where the pool is chosen after the locker is deployed, and it would need the Portal to hold or recompute the full `PoolKey`. |
| **Minimum liquidity** | A launch whose curve is small on purpose, and any launch whose supply/price shape puts less liquidity in the range than a hardcoded floor. A floor denominated in liquidity units is not comparable across price ranges or decimals — the same "size" of lock is a wildly different `liquidity` at different ticks. Any constant here is a guess that will be wrong for some future launch, permanently, with no setter. |
| **Single-sidedness (`tickLower > spot`)** | The pool's tick moves between the mint and the bind if anything trades in between; a strict check turns an ordinary race into a failed launch. It also forbids any future product that deliberately seeds two-sided liquidity. Enforcing it needs a `StateView`/`PoolManager` read the locker does not currently make. |
| **A fee-tier allowlist** | Every future fee tier. It bakes a market-structure decision into an immutable contract. |

### Locker or Portal?

**The Portal, and the reasoning is that the locker cannot see the thing that would make the check
meaningful.** `bindPosition` is given a tokenId and a token. To know that this position is *the*
position for *this* launch, it needs to know which pool the launch went into and how much of the
supply went in — both of which are the Portal's own facts, established in the same transaction. The
locker can only ever re-check a value the Portal hands it, which is a check on the Portal's honesty
performed by an argument the Portal chose. That is theatre, with one exception: an expected `PoolId`
argument, which at least converts "any pool with the right pair" into "the pool the Portal named",
and would make a *bug* in the Portal loud even though it does nothing against a hostile one.

The immutability of the Portal cuts both ways and is worth saying plainly: it means a constraint put
there cannot later be relaxed either, so the choice is not "flexible Portal vs rigid locker" — it is
which immutable contract carries the rule.

### Recommendation, argued

**Add an expected `PoolId` argument to `bindPosition`, and add nothing else.** It is the one
constraint that is cheap, exact, has no judgement call in it, and cannot be wrong for a future launch
— the Portal already knows the answer, and the check is `==`. It closes the decoy-pool shape (2 above,
the one that most looks like fraud) and it makes a Portal bug that mints into the wrong pool fail
loudly instead of publishing.

**Do not put a minimum liquidity or a range constraint in the locker.** Both need a constant that is
a guess, both are unamendable, and neither stops a hostile Portal — which can satisfy any floor with
money it gets straight back out of the unlocked position next door.

**And say the residual out loud rather than engineering around it.** After the `PoolId` argument, a
one-unit lock and a below-spot lock still bind. The honest statement is the one the audit's §D.1
reaches from a different direction: **`PositionBound` is evidence about a position, not evidence about
a launch.** Anything reading it as "the LP is locked" must also read the position's liquidity and its
range — both available on chain from `positionManager()` + `positionId()` with no extra storage. If
that is not acceptable, the fix is a documented verification procedure and a UI that performs it, not
a guard in the locker.

**This is not a decision we should take.** It changes the Portal↔locker interface on a live product
line, and the trade is a product judgement about how much a launchpad's "locked" badge is meant to
promise. It goes to the client as a question.

---

## Task 5 — the report, corrected in place

Every correction is **struck and replaced**, so the correction is visible as a correction.

| § | Claim | Correction |
|---|---|---|
| §2.5 | *"All four properties have RED runs: U7, U8, U9 (reentrancy), U14"* | **STRUCK.** U9 is `collect()`'s guard. `claim()`'s two defences had no RED run; M8/M9/M10 all left 50 tests green and M10 is a theft. Replaced with the three that do have RED runs, plus the new canary |
| §3.1 `receive()` | *"A contract whose premise is 'nothing leaves except fees' should not be able to accept something it has no path to pay out"* | **SENTENCE STRUCK**, with the Task 0 fork numbers in its place. C-19 refutes it: if a `0x3600` credit does not invoke `receive()`, nobody needs the locker to have one to force value in. Honest version kept: *no `receive()` because none is needed, and having one buys nothing* |
| §3.1 `onERC721Received` | *"a stranger cannot `safeTransferFrom` an unrelated position in here … strictly better"* | **HALF STRUCK.** True of the safe variant; plain `transferFrom` strands one forever. Reproduced: id **160**, liquidity **5,000,000,000,000,000**, `ownerOf == locker`, `bindPosition` → `PositionAlreadyBound()`. Added: owner-indexed enumeration now shows two positions with no discriminator but `positionId()` |
| §4.1 / §9.3 | *"the fork suite therefore does not prove that byte"* — singular | **CORRECTED to three**, with the mechanism from `dce236d` — **and bounded**: the `0x04` case holds only for tokenIds ≤ 160, measured on both sides |
| §2.6 (**added**) | — | `collect()`'s two unguarded `balanceOf` calls per currency brick the whole crank for a launched token whose `balanceOf` reverts. **The burn path was hardened against exactly this and the measurement path was not**, and the asymmetry was invisible |
| §9.4 (**added**) | — | `hooks == address(0)` **also forbids a dynamic-fee pool**, because `Hooks.isValidHookAddress` returns `!fee.isDynamicFee()` for the zero hook. Load-bearing (the fee economics assume a fixed tier) and undocumented. Measured live, with a static-fee control in the same run |

---

## Findings that did NOT reproduce, and where I disagree with the audit

Recorded because a finding that fails to reproduce is the most important result there is.

**Everything material in the audit reproduced.** Twelve of its claims were re-planted or re-measured
here and every one behaved as reported: C1–C8 in the freeze table, M8/M9/M10/M15/M20 on the money
path, A4/A9/A11/A13/A15/A16/A17/A18 in the encoding, F-5's stranding (to the same tokenId and the
same liquidity), F-6's four decoy shapes (to the same poolId and the same `startTick`), F-4's live
value-send refusal (with the dust figure **587,272,806,479 wei** reproduced exactly at a later block),
and F.4.1's hook/dynamic-fee coupling. Three places where my result differs from the audit's text:

1. **The "contradiction" in the brief is not one, and the audit is not the source of it.** F-7's two
   unguarded `balanceOf` calls are a **liveness** claim; the split is sized from a delta. Both audit
   statements are true simultaneously. Task 0.
2. **F-9 is right and incomplete.** The `0x04` equivalence is bounded by the tokenId at 160, measured
   on both sides. The audit presents it unconditionally.
3. **Two live figures moved with the block, as they should.** `balanceOf(PoolManager)` is
   **22,139,185,036** here against the audit's 22,683,747,991, and `getPositionLiquidity(1)` **reverts
   at head** where the audit reports `50000000000000`. Neither is a contradiction — the chain moved —
   but it is worth saying that the second one means position 1 no longer exists in the shape the audit
   read it in, so that figure should not be re-quoted without re-measuring. `nextTokenId()` = **167**
   and `ownerOf(1)` = `0x9701fb0aDe1E269c8f64Ec0C7b3cfADB31A13A52` both reproduce unchanged.

**One instrument defect the audit could not have seen, because it is in this session's own work:**
the stateful invariant's control fired on a pristine contract, because Foundry replays a cached
failing sequence. Found by the control, fixed in the driver and documented in the test. Task 2.

---

## Test counts, before and after

| Suite | Before (`4394b6a`) | After | Δ |
|---|---|---|---|
| `test/unit/ArgusV4FeeLocker.t.sol :: ArgusV4FeeLockerTest` | 34 | **43** | +9 |
| `test/unit/ArgusV4FeeLocker.t.sol :: ArgusV4FeeLockerSolvencyInvariant` | 0 | **1** (stateful) | +1 |
| `test/fork/ArgusV4FeeLockerFork.t.sol` | 16 | 16 | 0 — **not touched** |
| `test/fork/ArgusV4FeeLockerRemediation.t.sol` | 0 | **9** | +9 |
| **repo, local** (`--no-match-path 'test/fork/*'`) | 342 | **352** | +10 |
| **repo, fork** (`--match-path 'test/fork/*' --threads 1`) | 247 | **256** | +9 |

All green. Thirteen existing tests additionally gained a `_assertParkedClaimsAreBacked(...)` call;
none of their existing assertions was changed or removed.

### The new tests, and the mutant that proves each one works

No test below was banked on a green run. Each was shown RED under a planted defect, on the pristine
contract otherwise.

| New test | Proven by | The RED |
|---|---|---|
| `test_theReviewedBodyIsPinnedByItsRuntimeCodehash` | all 29 mutants | length under 28 of them; **hash alone under M8**, which is byte-length-identical |
| `test_noEntryPointIsPayableAndTheMutabilitiesAreFrozen` | C7, C8 | *"A STATE CHANGER TOOK VALUE: collect is payable"* / *"… bindPosition is payable"* — and C1/C2/C3/C6 as `unclassified entry` |
| `test_theStateChangersRefuseAValueCarryingCall` | C7 | *"collect() ACCEPTED VALUE"* |
| `test_appendedCalldataIsInertOnBothZeroArgumentEntries` | **C4** | *"A SMUGGLED WORD REACHED AN EXTERNAL CALL: 1000000000000000000 != 0"* |
| `test_everyUnitThatLeavesReachesOneOfTheThreeLegitimateSinks` | M20, A11, A12, A13 | *"the parked claims are not backed by the balance"* / *"QUOTE LEAKED"* |
| `test_aReentrantClaimantDrawsItsParkAndNoMore` | **M8, M9, M10 — individually** | M8/M10: *"THE SLOT WAS STILL FUNDED WHEN THE PAYEE GOT CONTROL"*; M9: *"stopped by something OTHER than the guard: 0x969bf728… != 0x3ee5aeb5…"* |
| `test_aPaidPayeeIsLeftWithNoClaimAndTheLockerStaysSolvent` | **M20** | *"A PAID PAYEE HOLDS A CLAIM: 300000000000000000 != 0"* |
| `invariant_parkedClaimsAreAlwaysBacked` (stateful) | **M20** | *"INSOLVENT: parked claims exceed the balance"*, with a shrunk counterexample |
| `test_theTokenLegIsReportedAsADeltaAndNotAsTheBalance` | **M15** | it is the only behavioural test that catches M15; before it, only the pin did |
| `test_theBurnPathSurvivesARevertingTransferButNotARevertingBalanceOf` | — | not a mutant: it is a **positive** measurement of a defect in the shipped contract (audit F-7), with the working-`balanceOf` crank as its control in the same run |
| `test_T0_*` (3) | M20, A1, A3, A6, A7, A10, A12, A14, A17 | the donation tests catch nine of the twenty-nine mutants as a side effect, including the whole `TAKE_PAIR` family |
| `test_T5_plainTransferFromStrandsAnAlienPositionForever` | — | a live measurement with its own control (the safe variant, refused, in the same run) |
| `test_D_a/b/c` (4 shapes) | — | live measurements; each asserts the decoy really is a decoy (`decoyId != poolId`, `belowHi <= startTick`, `tickLower > startTick`) |
| `test_T3_theZeroX04EquivalenceIsBoundedByTheTokenId` | — | both sides of the bound in one run, with `0x01` succeeding at both ids as the control |
| `test_T5_anUnhookedPoolCannotHaveADynamicFee` | — | live, with the static-fee key initializing in the same run as the control |

---

## What this does NOT close

Stated so nothing here is read as more than it is.

1. **C5 — a second contract in the same `.sol` file — is still not caught**, and nothing built here
   will catch it. It is informational: no entry point at the locker's address.
2. **Six of the eighteen encoding values remain provable only by a mock this project wrote.** Task 3's
   table names them. That is a property of the chain, not a gap that more tests can close on this pool
   shape.
3. **The runtime pin is a tripwire, not a discriminator.** It went red under all twenty-nine mutants,
   good and bad alike. It forces a re-review; it does not perform one.
4. **The decoy lock is reproduced and NOT fixed.** Task 4 is a question for the client, not a change.
5. **F-7 (the reverting `balanceOf`) is documented and NOT fixed** — fixing it would require changing
   `src/`, which this branch may not do. The case, if the client wants it: wrap the five `balanceOf`
   reads (`:525 :526 :538 :539` in `collect()` and `:620` in `_burnTokenSide`) the way
   `_burnTokenSide` already wraps its `transfer`.
6. **`_burnTokenSide` ordering (audit M18) still has no instrument.** With the burn moved before the
   split, a hostile launched token gets control with all remaining gas before the quote is
   distributed. It degrades to parking rather than loss, so it is not a finding — but the current
   order is a real defence and nothing watches it.
7. **The gas-stipend LOWER bound still has no direct instrument** (audit §E). A stipend too small for
   a legitimate contract recipient parks on every crank forever and nothing goes red.
8. **`nextTokenId()` is 167 and the locked position at the fork pin is 159.** Task 3's `0x04` bound
   sits at 160. Any future re-pin of the fork block moves the tokenIds, and
   `test_T3_theZeroX04EquivalenceIsBoundedByTheTokenId` asserts its own premise
   (*"fork pin moved: no id at or below the bound is free"*) rather than failing obscurely.

---

## Proof the subject is unchanged

```
$ git rev-parse feat/v4-fee-locker
4394b6ab2fd6720c57cb1e1d52ffb2a795ba7167

$ shasum -a 256 contracts-ark/src/ArgusV4FeeLocker.sol
05a09afaa942d07653b1250af97dcaf3e1c04c3ade64fb348124d346b623b7ba  src/ArgusV4FeeLocker.sol

$ git show 4394b6a:contracts-ark/src/ArgusV4FeeLocker.sol | shasum -a 256
05a09afaa942d07653b1250af97dcaf3e1c04c3ade64fb348124d346b623b7ba  -

$ git diff 4394b6a --stat -- contracts-ark/src/
(empty)
```

Twenty-nine mutants were applied to `src/ArgusV4FeeLocker.sol`, measured, and reverted from a
pristine copy taken before the first one. The hash above is the audit's, is `4394b6a`'s, and is the
file's now. **Nothing was deployed to any chain; every on-chain interaction in this session was an
`eth_call`, an `eth_getBalance`, or a Foundry fork.**
