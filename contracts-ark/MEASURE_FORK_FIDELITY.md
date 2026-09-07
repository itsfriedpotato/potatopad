# Arc's USDC view under a fork: is the instrument honest?

**Branch** `measure/fork-fidelity`, cut from `origin/arc-chain` @ `21da575`.
**Date** 2026-09-06. **Chain** Arc mainnet, `eth_chainId` = 5042, read live.
**Endpoint** `https://rpc.arc-scan.org` (the repo's `ARC_RPC_URL`).
**Toolchain** forge / anvil / cast 1.7.1, commit `4072e48705af9d93e3c0f6e29e93b5e9a40caed8`; solc 0.8.24, `evm_version = cancun`.
**Primary pin** 19,481,324 — the block the previous round forked at, so this is a reproduction and not a differently-shaped experiment. Chain head when this round started: 19,543,765.

Nothing was broadcast, on any network. No file under `src/` was changed.

---

## VERDICT

🟢 **Forge-forked USDC `balanceOf` is trustworthy. So is anvil's. The previous
round's number was produced by its own setup, not by the fork.**

The forked ERC-20 view at `0x3600…0000` returned the live chain's value for
**every one of the 12 addresses tested at the primary pin, and for both
addresses at all six other pins this repository's fork suites use** — exact
equality, not approximate, across balances spanning 453,945 units to
51,958,132,103 units and including two zeros. It is faithful **by construction
rather than by luck**, for a reason established in §3 and not previously
recorded anywhere in this repo: `balanceOf` is not a precompile call. It is one
`BALANCE` opcode and one `DIV`.

**No measured number in this repository is affected. There is no blast radius,
so this report contains no blast-radius table.** §6 says what the named
candidate claims actually depend on, because "they survive" is worth less than
"here is what they rest on".

**The finding this round did produce is a trap, not a defect** (§4): on Arc,
topping up an impersonated account "for gas" **destroys the USDC it was about to
spend**, because native and USDC are one balance. That is the complete
explanation of the previous round's `1000000`, it is reproduced to the digit
below, and it will bite the next person who replays an Arc transaction on a fork.

**What is genuinely unfaithful is narrower than `DEPLOYED.md` §4 says**, and the
line falls in a place that matters: `totalSupply()` and `transfer()` die on a
bare fork; `balanceOf()` and `decimals()` do not. §3 asserts both halves.

---

## 1. THE ANVIL REPRODUCTION

```
anvil --fork-url https://rpc.arc-scan.org --fork-block-number 19481324 \
      --compute-units-per-second 20 --fork-retry-backoff 5 --retries 15
  -> chain-id 5042, block 19481324
```

The previous round's note that the default invocation dies at genesis on the
client rate limiter held; `--compute-units-per-second 20` was required. Numbers
below are from an **untouched** anvil instance — a second one, started clean
after the control in §2 had modified the first. Live values are `eth_call` to
`0x3600…0000` and `eth_getBalance`, both **at block 19,481,324**, over raw HTTP
from a script that shares no code with foundry.

| address | `balanceOf` live @ pin | `balanceOf` fork | native live @ pin | native fork | |
|---|---:|---:|---:|---:|---|
| `0x467F3ACD…d3f` | 525,687,000 | 525,687,000 | 525,687,000,308,306,112,410 | 525,687,000,308,306,112,410 | = |
| `0x2403099B…537` | 1,030,970,266 | 1,030,970,266 | 1,030,970,266,712,357,790,465 | 1,030,970,266,712,357,790,465 | = |
| `0xBD06241e…3e` | 39,200,000 | 39,200,000 | 39,200,000,000,000,000,000 | 39,200,000,000,000,000,000 | = |
| `0x9A007C9E…9f7` | 531,450,846 | 531,450,846 | 531,450,846,697,579,919,387 | 531,450,846,697,579,919,387 | = |
| `0x47C22Ae2…f64` | 453,945 | 453,945 | 453,945,125,000,000,000 | 453,945,125,000,000,000 | = |
| `0x8E3B02a3…E77` | 690,831,473 | 690,831,473 | 690,831,473,202,028,056,504 | 690,831,473,202,028,056,504 | = |
| `Arc.REF_POOL` | 51,958,132,103 | 51,958,132,103 | 51,958,132,103,000,000,000,000 | 51,958,132,103,000,000,000,000 | = |
| v4 `PoolManager` | 23,025,940,350 | 23,025,940,350 | 23,025,940,350,294,690,150,785 | 23,025,940,350,294,690,150,785 | = |
| `0xc1DB5B45…C4A` | 0 | 0 | 0 | 0 | = |
| `0x03a13352…b75` | 0 | 0 | 0 | 0 | = |
| `0x…dEaD` | 35,543,419 | 35,543,419 | 35,543,419,767,194,657,748 | 35,543,419,767,194,657,748 | = |
| `0x…bEEF` (never used) | 0 | 0 | 0 | 0 | = |

**12 of 12 exact.** And on the same instance:

| call on `0x3600…0000` | live @ pin | fork |
|---|---:|---|
| `decimals()` | 6 | 6 |
| `totalSupply()` | 4,359,305,239,578 | **reverts** |
| `balanceOf(…)` | above | above, exactly |

`totalSupply()` reverting on a fork is real and is reproduced. It is also the
*only* read-path divergence found.

**The relation `balanceOf(a) == floor(native(a) / 1e12)` holds for all 12
addresses on BOTH sides.** This is the property `ArgusUnits` is built on, and it
is now measured on the live chain rather than inherited from a comment.

---

## 2. THE `1000000`, REPRODUCED TO THE DIGIT

The previous round reported forked `balanceOf` = **1000000** where live said
**29328720**, and called it "a wrong answer wearing the shape of a right one".
It is the right answer to a question the round's own setup had changed.

Against the clean fork above, one command:

```
fork balanceOf, untouched          : 525687000
cast rpc anvil_setBalance <addr> 0xde0b6b3a7640000     (= 1e18 wei)
fork balanceOf, after              : 1000000
live balanceOf @ pin, control      : 525687000          <- unchanged
```

`1e18` native wei ÷ `1e12` = **1000000**. Exactly the reported figure, from a
fork that is reporting correctly. On Arc, `setBalance(x, 1 ether)` **is**
`setUsdcBalance(x, 1.000000)`.

This also explains the `transferFrom failed` the round hit while replaying the
swap: an account that had been holding 29.328720 USDC was, by the act of being
funded for gas, left holding 1.000000 — less than the swap needed.

I did not observe the previous round's session and cannot state which command it
ran. What is measured is that **the reported number is exactly what this
mechanism produces**, and that an untouched fork of the same chain at the same
pin reproduces the live chain instead.

---

## 3. THE LOAD-BEARING MEASUREMENT — `vm.createSelectFork`

Every number this program has published came from `forge`, not anvil. Tested
directly, in `test/fork/MeasureForkFidelity.t.sol`.

```
forge test --match-path test/fork/MeasureForkFidelity.t.sol -j 4

[PASS] test_forkedBalanceOfMatchesLiveChain            (12 addresses @ 19,481,324)
[PASS] test_forkedBalanceOfMatchesLiveAtEveryRepoPin   (2 addresses x 6 repo pins)
[PASS] test_forkedViewsAgreeThroughArgusUnits
[PASS] test_forkedDecimalsIsSix
[PASS] test_forkedTotalSupplyReverts
[PASS] test_forkedTransferReverts
[PASS] test_fundingForGasOverwritesTheUsdcHolding
[PASS] test_control_positive_movedBalanceIsSeen
[PASS] test_control_positive_offByOneUnitIsDetected
[PASS] test_control_negative_unfundedAddressIsZero
10 passed; 0 failed
```

Every expected value in that file was read off the live chain **in this run**,
at that exact block. None was copied from a document.

### The six pins the repository actually forks at

Not only the previous round's block. These are every distinct fork block in
`test/fork` — `ArcPoolFixture.FORK_BLOCK` and the five others:

| pin | `REF_POOL` live = fork | `PoolManager` live = fork |
|---:|---:|---:|
| 18,050,000 | 31,622,011,506 | 15,680,209,070 |
| 18,818,000 | 44,662,109,640 | 22,505,280,938 |
| 18,985,000 | 47,192,258,636 | 21,812,083,342 |
| 19,100,000 | 45,469,360,955 | 22,228,494,479 |
| 19,120,000 | 45,755,712,935 | 22,144,454,810 |
| 19,370,000 | 52,986,800,072 | 23,222,231,224 |

The values **move** across pins — `REF_POOL` runs 31.6bn to 53.0bn — so a
`balanceOf` frozen at any one snapshot fails this test. 18,050,000 also
reproduces the exact pair quoted in `ArgusUnits`'s own doc comment
(`31622011506000000000000` native, `31622011506` view), which was a claim in a
comment and is now a passing assertion.

### Why it cannot be otherwise — the mechanism, traced

`DEPLOYED.md` §4 says "Arc's USDC mutating paths are node precompiles revm
cannot execute". The word doing the work is **mutating**, and it is correct.
`debug_traceCall` of `balanceOf(REF_POOL)` on the fork:

```
steps        : 267        returnValue : 51958132103   (= the live value)
BALANCE      : 1          at step 185, depth 2, argument = 0xae60c489…2eea
DIV          : 1
SLOAD        : 2          (the two proxy slots)
DELEGATECALL : 1          (proxy -> implementation)
CALL         : 0          STATICCALL : 0
```

**Zero `CALL`s. The read path never reaches `0x1800…0000` at all.** `BALANCE` is
an ordinary opcode; revm implements it, and on a fork it resolves through
`eth_getBalance` against the remote at the pinned block. The forked read is
faithful by construction.

The precompile is real, and both sides agree it is:

```
0x1800…0000  live code 0xef   fork code 0xef
0x1800…0001  live code 0xef   fork code 0xef
0x1800…0002  live code 0xef   fork code 0xef
```

`0xef` is a marker the Arc client recognises and revm does not. Only
`transfer`/`totalSupply` go there — which is why `ArcNativeUsdcShim` exists, and
why it correctly says `balanceOf` "needs no help".

### Controls

A green suite that cannot go red proves nothing. Four controls, all fired:

1. **Positive — the read is live.** `vm.deal` an address to 1e18; `balanceOf`
   must become exactly 1,000,000 and must differ from the value asserted three
   lines earlier. Without this, the whole file is compatible with a `balanceOf`
   returning a frozen snapshot.
2. **Positive — one unit is visible.** Shift a balance by `ArgusUnits.SCALE`;
   the view must report exactly one more unit. Guards against an assertion that
   passes because both sides read the same expression.
3. **Negative — not everything is plausible.** A never-funded address reads 0.
4. **The broken half is asserted broken.** `totalSupply()` and `transfer()` are
   wrapped in `vm.expectRevert`. A suite that checks only the half that works
   cannot tell you which half you are in.

### Shown red, then restored byte-exact

Adding 1 to one expected value:

```
[FAIL: forked balanceOf disagrees: EOA A: 525687000 != 525687001]
[FAIL: control precondition: 525687000 != 525687001]
```

Swapping two adjacent pin expectations in the six-pin test — a mutation that
survives if the loop reads one fork six times or ignores its index:

```
[FAIL: REF_POOL view disagrees with live: 31622011506 != 44662109640]
```

Both restored and verified by `shasum -a 256` against the pre-mutation copy.

### The test really contacted the chain

A cached run could agree with a cached live read without either being current.
Re-run with the RPC cache bypassed:

```
forge test --match-path … --no-storage-caching -j 4
10 passed; 0 failed;  finished in 28.82s     (cached run: 3.77s)
```

Same values, 7.6x the wall clock. It went to the network.

### The rest of the suite

```
forge test -j 4
126 test suites, 1004 tests passed, 0 failed, 0 skipped
```

---

## 4. THE FINDING: FUNDING FOR GAS DESTROYS THE HOLDING

On every other chain, topping an impersonated sender up before replaying its
transaction is free — native and ERC-20 are different assets, so the top-up
cannot touch the token leg. **On Arc they are one balance.** The reflex that is
safe everywhere else silently overwrites the holding under test, and the
resulting `balanceOf` looks exactly like a fork inventing a number.

Recorded as an assertion, not prose, in
`test_fundingForGasOverwritesTheUsdcHolding`. The rule: **add to the balance,
never set it — and never top up an address whose holdings the test then reads.**

**No fork test in this repository steps on it.** All **39** pre-existing
`vm.deal` call sites in `test/fork` and `test/utils` — counted with comments
stripped, across 16 files, excluding this round's own file — target
locally-created actors (swapper, creator, deployer, tracker, `address(this)`,
`anyone`) or route through `ArcPoolFixture.fundUsdc6` / `fundNative18`, which go
through `ArgusUnits`. The grep that checks this — `vm.deal(` followed by a hex
literal or an `Arc.*` constant — returns nothing, and its control confirms it
fires on both of those forms.

⚠️ **That grep has a blind spot it cannot cover: an address behind a variable**,
and the control demonstrates the miss rather than hiding it. The claim above
therefore rests on a manual read of all 39 sites as well. The only file in the
tree that deals to a live chain address is this round's, deliberately, in a
control, with a restore.

---

## 5. THE `ArgusUnits` CROSSING SURVEY

Question: does any fork-derived measurement cross 6dp ↔ 18dp **without** going
through `ArgusUnits`? A raw `1e12` does the same thing as `toUsdc6` today and
drifts away from it silently if either ever changes.

Instrument: `tools/fork-fidelity/units_crossing_survey.py`. It strips comments
and block comments, classifies each remaining site as `via_library`
(`toUsdc6` / `toNative18` / `isRepresentable` / `splitDust` / `ArgusUnits.SCALE`)
or `raw` (bare `1e12`, `1_000_000_000_000`, or a locally-declared `SCALE`), and
excludes the tolerance argument of `assertApproxEqRel` by position — forge-std
reads that as a 1e18-scaled percentage, so a `1e12` there is 0.0001%, not a
scale factor. **Its control plants three raw crossings, one library crossing,
two crossings inside comments and one `assertApproxEqRel` tolerance: 3 flagged,
1 classified, 3 correctly ignored.**

Counts below are of the tree **as it stood before this round**, i.e. with
`MeasureForkFidelity.t.sol` excluded, so they describe what was already there:

| tree | crossing sites | via `ArgusUnits` | raw |
|---|---:|---:|---:|
| `src/` + `script/` + `test/utils/` | 17 | **17** | **0** |
| `test/fork/` | 86 | 77 | 9 |
| `test/unit/` | 64 | 45 | 19 |

(Including this round's file, `test/fork` is 91 / 82 / 9 — it adds five library
crossings and no raw one.)

🟢 **The production contracts, the deploy script and the fork fixture contain
zero raw crossings.** Every one of the 17 routes through the library.

The nine in `test/fork`, each read:

| site | what it is |
|---|---|
| `ArgusShadowAcquire.t.sol:378` | `SUPPLY / 1e12` on an 18dp **token** supply — a residue threshold, **not a quote-scale crossing**. A false positive of the classifier, reported rather than hidden. |
| `ArgusShadowAcquire.t.sol:605` | `(balBefore - wallet.balance) / 1e12` — a real crossing. **Guarded:** the next line is `assertEq(usdcSpent6, amountIn)` against an independently computed 6dp quantity, so a 1e12 slip fires immediately. |
| `ArgusShadowAcquire.t.sol:607` | `wallet.balance / 1e12` — a real crossing, compared against the 6dp constant `GAS_BUFFER_6 = 250_000`. Same guard. |
| `ArgusV4PadMeasure.t.sol:210` | `assertEq(native18, usdc6 * 1e12)` — this **is** the test that proves the relation. Routing it through the library would make it circular. |
| `ArgusV4PadMeasure.t.sol:234, 241` | Deliberate: `:234` scales both sides to show the FDV/supply ratio is scale-invariant, `:241` scales only the quote leg and asserts the tick **differs** — it is that file's own control. |
| `ArgusV4Portal.t.sol:793`, `AuditV4PortalEntryAndGrief.t.sol:152, 153` | `(gas * 40e9) / 1e12` — gas × gas price is native wei, so the division is correct. **Log lines only; no assertion depends on them.** |

So: **no fork-derived measurement crosses the scales unsafely.** Two crossings
bypass the library and are caught one line later by a comparison against a
known 6dp value; the rest are either deliberate proofs of the relation itself or
console output.

**Two drift surfaces worth naming, neither of them a live error:**

- `test/unit/` declares its own `SCALE = 1e12` in four files
  (`ArgusFeeLocker`, `ArgusV4FeeLocker`, `ArgusTaxProcessor`,
  `ImplementationLock`) rather than using `ArgusUnits.SCALE`. Unit tests are not
  fork-derived, so they are outside the question as asked — but they are four
  copies of a constant that exists once in `src/`.
  `ArgusV4PadMeasure.t.sol:201` asserts `ArgusUnits.SCALE == 1e12`, which pins
  the library end but not the copies.
- **The JS tools cannot use `ArgusUnits` at all** — it is Solidity. Five
  independent declarations of `USDC_SCALE = 1_000_000_000_000n`
  (`sweep.mjs`, `deploy-ark-token.mjs`, `cluster.mjs`, `supply-buy.mjs`,
  `keeper/lib/economics.mjs`); `cluster.mjs` and `keeper/lib/economics.mjs`
  export theirs and the other three redeclare rather than import. All five are
  currently identical, verified. `deploy-ark-token.mjs:671` does check the
  relation against the live chain (`native18 / USDC_SCALE === usdc6`) as a
  preflight, which is the right shape and is the only one of the five that does.

---

## 6. WHAT THE NAMED CLAIMS ACTUALLY DEPEND ON

The brief asked, for each candidate, whether its conclusion survives a lying
`balanceOf`. It does not lie, so all of them survive trivially. The useful
answer is what they rest on instead.

⚠️ These live on `origin/feat/v4-hooked-line`, which **force-updated during this
round's `git fetch`** — another round is actively pushing to it. Quotations are
from `5ee4e36` and were read, not modified. Treat them as of that commit.

| claim | shape | rests on |
|---|---|---|
| **Non-dilution, 632 at 0% tax vs 632 at 9%** | An **equality between two scenes in one run**, on a pool the test creates and primes. | The finding is the equality; a uniform bias in `balanceOf` would appear on both sides and cancel. It does not need that argument. Both controls fire in the same run (the 900-bps launch really collected 634,716,589,003,939,908,057,511; the 0-bps one collected 0). |
| **Treasury cut 10.00% → 100%** | A **ratio**. The report's own line: "every ratio is exactly 0.900". | Two fork-measured quantities divided by each other, plus a closed form `t / (1 − (1−t)·L)` that the measurement confirms rather than assumes. Ratio-shaped throughout. |
| **Tracker funding 0 → 424,695** | A **before/after difference** on a tracker the test funds itself through the tax path. | The "0 before" is an absolute read, but of a contract the test just deployed. Its control is a launch with a **zero** dividend allocation that is never funded — without which "the tracker was funded" and "the tracker gets funded by anything" are the same green. |
| **Bucket told-vs-delivered tables** | Sums that must **reconcile to the input**. | `ArgusShadowCrank.t.sol` deliberately funds with `21_959_668_320_000_000_001` wei — a value with a stray wei that is *not* a 1e12 multiple — precisely to exercise the remainder path. Self-reconciling; no live balance involved. |
| **Sandwich ladders** | Deltas across a swap on a **fixture-created pool**. | Same reasoning. |

None of these ever read a live chain address's `balanceOf` as an absolute. They
read balances of accounts the fixture funded through `ArgusUnits.toNative18`.

**What they do depend on is the shim, not the fork backend** — see §7.

---

## 7. WHAT I DID NOT MEASURE

1. **Whether `ArcNativeUsdcShim` is a faithful emulation of Arc's real
   `transfer`.** This round measured the **fork backend**, which is a different
   question. The shim moves value with `vm.deal`; Arc moves it in the node.
   The nearest existing evidence is
   `ArcPool.t.sol:test_liveReferencePoolGivesTheSameKnownNumberOnBothPaths`,
   which buys through the **live** `REF_POOL` at the pin and asserts a fixed
   `38_102_678_745_599_553_694_314` tokens out through two independent paths —
   a strong end-to-end check that the shim moves the right amount against real
   liquidity. It is not the same as comparing a shim transfer against a real
   Arc transaction, which nothing here does.
2. **The shim's one documented infidelity was not re-probed.** `vm.deal` is not
   journalled, so shim moves survive a reverting frame; the fixture documents it
   and `test_shimBalanceMovesSurviveARevert` proves it. Unchanged by this round.
3. **Arc's node-level blocklist on native transfers.** Below the EVM, not
   emulable, governs every dividend payout. Untouched here.
4. **The previous round's exact commands.** §2 shows the mechanism reproduces
   the reported number; it does not claim to know what was typed.
5. **Any block older than 18,050,000**, and any address beyond the 12 + 2. The
   sample was chosen for spread (six EOAs, four contracts, two zeros, magnitudes
   from 453,945 to 51.9bn) and for being real senders in blocks near the pin —
   not by any statistical criterion.
6. **`totalSupply()` is fabricated by the shim and this round did not need it
   to be right.** Checked instead: `setTotalSupply` has exactly one caller in
   `test/fork` (`ArcPool.t.sol:566`, a test *of the shim*), and **no code under
   `src/` reads USDC's `totalSupply()` at all.** So the fabricated value is not
   load-bearing on any measured claim. Live at the pin it is 4,359,305,239,578.
7. **A gate.** The survey in §5 is a script that was run, not a check wired into
   `npm run verify`. Nothing stops a future raw crossing from landing.
8. **`ffi` stayed false and nothing was broadcast.** The two anvil instances were
   local and are stopped. The second one's balances were modified by the §2
   control and by an imprecise restore afterwards; **no measurement in this
   report was taken from it after that point.**

---

## 8. FILES

| file | what it is |
|---|---|
| `test/fork/MeasureForkFidelity.t.sol` | The load-bearing measurement. 10 tests, 4 controls, both halves of the faithful/unfaithful split asserted. |
| `tools/fork-fidelity/probe.py` | Raw JSON-RPC helper — deliberately shares no code with foundry, so the live side of every comparison is an independent instrument. |
| `tools/fork-fidelity/anvil_vs_live.py` | The §1 table. |
| `tools/fork-fidelity/live_at_pins.py` | The §3 six-pin live readings. |
| `tools/fork-fidelity/units_crossing_survey.py` | The §5 survey, with the control described there. |

`src/` unchanged. `feat/v4-hooked-line`, `rework/*` and `audit/*` untouched.
