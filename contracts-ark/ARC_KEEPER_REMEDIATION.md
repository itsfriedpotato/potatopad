# ARC_KEEPER_REMEDIATION.md — answering `AUDIT_ARC_KEEPER.md`

**Subject:** `iRedFox/ArgusPad`, branch `remediate/arc-distribution-keeper`, cut from
`feat/arc-distribution-keeper` at `4b87bc5`
**Audit answered:** `audit/arc-distribution-keeper` at `e6914d1` (20 findings, F-1…F-20)
**Chain:** Arc mainnet 5042. Re-measured 2026-09-06 across heads **19,498,866 – 19,500,590**
**Broadcast:** **none, on any network, at any point.** Every on-chain figure below is an
`eth_call`, a log read, a receipt read, or a fork.
**Contract changes:** **none.** `ArgusV4RewardTracker` and both lockers are untouched; their
deploy PR (#9) is unaffected by anything here.

---

## 0. WHAT THIS RUN DID

| | |
|---|---:|
| audit findings dispositioned | **20 / 20** |
| fixed in code | **9** |
| fixed in documentation | **7** |
| refuted by measurement, code left alone | **2** (F-11's aside, and one of my own) |
| accepted and NOT fixed, with reasons | **4** |
| new defects found in remediation, not in the audit | **2** |
| new tests | **20** (31 → 51) |
| new mutants, each restoring the literal pre-fix source | **8** (17 → 25) |
| new fork tests | **4** (390 → 394) |

**Baselines, all reproduced at the end of this run:**

| suite | required | measured |
|---|---:|---:|
| `forge test --no-match-path 'test/fork/*'` | 548 | **548 passed, 0 failed** ✅ |
| `forge test --match-path 'test/fork/*'` | 390 | **394 passed, 0 failed** ✅ (+4, `KeeperInKindBound.t.sol`) |
| `node --test tools/keeper/keeper.test.mjs` | 31 | **51 passed, 0 failed, 14 suites** ✅ (+20) |
| `node tools/keeper/prove-guards.mjs` | 17/17 | **25/25, tree restored, suite after green** ✅ (+8) |
| `make census` | 0 violations | **0 violations** ✅ |
| keeper cold dry run, live Arc | — | 440 calls, 0 rate-limited, **exit 0** |
| keeper warm dry run, live Arc | — | 51 calls, 0 rate-limited, **exit 0** |

---

## 1. 🔴 THE TWO CLIENT DECISIONS THIS LEAVES OPEN

**Stated first and separately because neither is an engineering question, and
neither is answered by anything in this branch.**

### 1.1 The `IN_KIND` stranding — a deployment constraint on frozen contracts

> **A fee locker whose `creator` is a reward tracker funds holder rewards in
> `RewardMode.QUOTE` and permanently destroys the creator's share of every fee
> harvest in `RewardMode.IN_KIND`.**

This is the obvious way to close the v4 funding gap — `ARC_KEEPER_REPORT.md` §10.5
records it, and on the v4 line nothing else funds a tracker at all — so somebody
will reach for it. In QUOTE it works, proven on a fork. In IN_KIND the tracker's
`receive()` reverts by design, the locker's `_push` never reverts, the creator
share parks in `claimableNative18[tracker]`, `claim()` pays `msg.sender` and the
tracker has no call path that can reach it, and `creator` has no setter.

**"Permanently" is literal.** No owner, no pause, no upgrade, no rescue, no sweep
exists on any contract in this system. The treasury's share still arrives
normally, which is what makes it quiet: everything keeps working and one of the
two recipients silently receives nothing, forever.

**What is decided, and by whom:**

| | |
|---|---|
| **Not reachable today** | `ArgusV4Portal._deployParts:622` initialises the locker with `creator = msg.sender`, and `V4LaunchParams` has no creator field. Nothing to do before 8 September. |
| **Reachable the moment F-2 is fixed** | Taking a `creatorWallet` on the v4 Portal is the v3 fix (`ArgusPortal.sol:517`, shipped 2026-09-03) and is wanted for unrelated reasons. |
| **THE DECISION** | If that Portal change is made, **the QUOTE-only gate must go in the same edit.** A constraint that depends on somebody having read a markdown file is not a constraint. |
| **What we built instead** | The keeper detects the trap and refuses — see §3.3. That is a mitigation, not a fix, and it only helps after the money is already at risk. |

Full write-up, impossible to miss, in the file an operator actually reads:
**`KEEPER.md` §9.**

### 1.2 Who runs the keeper

**Unanswered, and this branch cannot answer it.** The runbook is written both ways
on purpose, but three things are owner-shaped and none is ours to decide:

1. **The hot wallet.** A dedicated EOA has to exist, be funded (~$50), and be
   alerted on below $10. Nothing on chain registers a keeper, so there is nothing
   to configure — but somebody has to hold the key and watch the balance.
2. **The first armed run.** `--send` has **never been exercised on any network**,
   by instruction, on this branch or the audit's. `castSend` is written, read,
   mutation-tested at its refusal boundaries, and **never run**. It remains the
   single largest untested surface in this deliverable. The first armed run should
   be one `collect()` on a locker with a small harvest, watched by a person.
3. **Whether to run at all.** Two third-party keepers are already cranking this
   pad — one has done **78** ARCASH collects at a 35-minute cadence and is still
   running. Running ours alongside is safe (every crank is idempotent) and mostly
   redundant on the v3 line today. The keeper's real value is the v4 line, which
   has nothing deployed on it yet.

---

## 2. THE RECURRENCE, WHICH IS THE ACTUAL FINDING

The audit's blocker was not three defects. It was that **a tool written to close
one specific defect class contained three fresh instances of it**, in the same
session, after its own build had already found and fixed two.

### 2.1 The five instances, side by side

| # | where | "nothing" | "could not look" | found by |
|---|---|---|---|---|
| 1 | `lib/rpc.mjs` | a contract with no such function | a `-32005` rate limit | the build |
| 2 | `.gitignore` | no files to stage | 7 of 11 files invisibly ignored | the build |
| 3 | `discover.mjs` `readTokenParts` | `rewardTracker()` returned `address(0)` | `rewardTracker()` reverted | the audit |
| 4 | `plan.mjs` `planSync` | `NothingDeposited()` | any other revert, including a bare one | the audit |
| 5 | `discover.mjs` + `keeper.mjs` | the walk found no new pad | the walk started past the pad it had already found | the audit |

### 2.2 Why it keeps coming back **in this tool specifically**

Three structural reasons, none of them "insufficient care":

**(a) The tool's entire domain is absence.** A keeper's normal, correct, healthy
answer is *nothing to do*. Almost every function's success path returns an
emptiness — no fees, no tracker, no new pads, no holder owed. When "nothing" is
the most common right answer, the encoding for "nothing" is the path of least
resistance for every error branch too. **The defect class is not incidental to
this domain; it is the domain's own shape.**

**(b) The boundary is lossy, and the idiom that crosses it collapses.** `eth_call`
returns bytes. A revert, a short return, a rate limit, a node restart and a
contract lacking the function all arrive as an error object or a byte string, and
the natural JavaScript for reading one is a single ternary:

```js
const x = r.ok && r.ret.length >= 66 ? decode(r.ret, 0) : null;
```

**That exact ternary appeared five times in this codebase.** It is a copy-paste
idiom, and the idiom *is* the bug: it has one branch for two facts, and the branch
it puts them both in is the one that means "nothing".

**(c) The tests could not tell either, and the disclosure did not say so.** A test
asserting "no tracker ⟹ `act: false`" passes identically whether the read
succeeded or failed. So F-16 (52% of exported symbols untested) and F-1/F-3/F-6
are **the same finding**: all three defects lived in the untested half, and the
tested half's shape would not have caught them anyway without a deliberate
failed-read fixture.

And the strongest evidence that awareness is not the control: **the build knew
this class by name, wrote it into three separate file headers, cited its own two
instances of it — and then shipped three more in the same session.**

### 2.3 What would actually stop it

Not "be careful". Three changes, strongest first:

1. 🔴 **Make the collapse inexpressible at the boundary.** Today `rpc.call`
   returns `{ok, ret}` and every consumer destructures it by hand, so the ternary
   above is always one keystroke away. The structural fix is for `rpc.call` to
   return an **opaque** result with no `.ret` field, readable only through a
   decoder that *requires* a failure branch — `readWord(r, name)` returning
   `{ok:false, why}` rather than a value, with no function anywhere that turns an
   unreadable into a value. **This run built those decoders (`readWord`,
   `readAddr`) and routed the five known sites through them, but they are
   currently *available*, not *mandatory*.** Closing the last step means changing
   `rpc.call`'s return type and touching every call site — a real change, worth
   doing, and larger than a remediation branch should take on unasked.
2. **An AST lint that fails the build on the idiom.** Flag any conditional whose
   test involves `.ok` or a `.length >= 66` and whose alternate is `null`, `0` or
   `false`. It would have flagged all five instances. **AST, never grep** — this
   engagement has already shipped a grep-shaped fence that could not see enclosing
   scope.
3. **A paired-test rule for every field that can be absent.** One test asserting
   the *refusal* on an unreadable read; one asserting the *ordinary empty answer*
   still reads as empty. **Every control added in this run is written as such a
   pair, deliberately** — because a "fix" that turns every zero into a problem has
   not distinguished the two facts either, it has only swapped which one is now
   unreachable.

---

## 3. THE BLOCKER: THE DISCOVERY LAYER

All three fixed. Each has a control that is shown red against the **literal
pre-fix source** — the mutants are `git show 4b87bc5` for the lines that were
wrong, not invented sabotage, because a test that passes against the original
defect has fixed nothing.

### 3.1 F-1 — the deployer walk forgot every pad it discovered · **FIXED**

**The defect.** `keeper.mjs:252–253` advanced `state.deployerHighWater[deployer]`
after every run; nothing persisted the pads the walk found. A pad discovered at
nonce N was reported once, loudly, exit 1 — then absent from every run after,
with **zero problems and exit 0**, while still live.

**Why it was the severe one.** It inverts the file's own design.
`discover.mjs`'s header calls the deployer "the root of trust" and `pads.json` "a
CACHE that saves a cold walk". With the walk amnesiac, **the cache was the only
thing holding the pad list up** — the three live pads appear in every report only
because they are hand-written into `pads.json`, which is the hand-maintained list
the tool exists to stop depending on.

**The fix, in both halves** (`lib/discover.mjs`, `keeper.mjs`):
- discovered pads are persisted to `state.discoveredPads` and **re-verified against
  chain state every run**, exactly as a seeded pad is — a remembered pad that stops
  answering is a problem, not a silent drop;
- a discovered pad absent from the seed is reported on **every** run, not only the
  first. A one-shot notice is missed by everyone who reads the report on any day
  but one.

Either half alone is worse than neither, so the two writes are adjacent in
`keeper.mjs` with a comment saying why.

**Evidence.** `still reports a discovered pad on the SECOND run, with nothing
changed on chain` — two `discover()` runs against one fixture chain, with the
high-water mark carried between them exactly as `keeper.mjs` does it. Run 1 finds
and reports the pad; run 2 must still find it, still report it, and still carry it
forward for run 3. **`M20-the-walk-forgets-what-it-finds` restores the amnesia and
the test goes red, control green.** Live: `state.discoveredPads` is written on
every real run (currently `{}`, correctly — all three live pads are seeded).

### 3.2 F-3 — a failed `rewardTracker()` read printed as `address(0)` · **FIXED**

**The defect.** `readTokenParts` collapsed a reverted or short read into `null` for
all five fields, so a failed `rewardTracker()` and an answered `address(0)`
produced the identical row. `planDistribute` then printed **a literal false
statement about chain state** — *"this launch has no reward tracker (tracker ==
address(0))"* — with `ok: true`, no problem recorded, exit 0. **It is the same
sentence as the report's own central §1 finding, so no reader of the report could
have caught it.**

**The fix** (`lib/discover.mjs`, `lib/plan.mjs`): every read now carries its
outcome beside its value via `readWord`/`readAddr`; failures land in
`readProblems`, which `discover()` surfaces; and `planDistribute` and `planSync`
**refuse** (`ok: false`) when the tracker or the reward mode could not be read.
`symbol`, `decimals` and `totalSupply` carry the same treatment.

**Evidence.** A firing control **and its positive control**:
- `refuses to call a failed rewardTracker() read an address(0)` — a reverting
  `rewardTracker()` must produce `ok: false`, must say `COULD NOT BE READ`, and
  must **not** contain the string `this launch has no reward tracker`;
- `still reports a genuine address(0) tracker as an ordinary absence` — a real
  `address(0)` must still be `ok: true`, `act: false`, with that exact sentence and
  **no** `why` attached.

**`M18-a-failed-read-is-address-zero` is the pre-fix line verbatim** and turns the
first red while the second stays green — which is the only evidence that the fix
distinguished the two facts rather than moving which one is unreachable.

### 3.3 F-6 — `planSync` reported every revert as "nothing unaccounted" · **FIXED**

**The defect.** Four structurally different reverts — `NothingDeposited()`, a
reentrancy guard, an unknown custom error, and a bare revert with no data —
produced identical output with `ok: true`. The discriminator existed in three
forms and was used in none: the tracker declares `NothingDeposited()`, `plan.mjs`
already stored the revert bytes in `row.revert`, and `describeRevert` was imported
into `keeper.mjs` and **never called**.

**The fix** (`lib/plan.mjs`): the revert data is matched against
`NOTHING_DEPOSITED`, **computed** from the signature rather than pasted
(`sig4("NothingDeposited()")` → `0x69b95dc9`, confirmed against `cast sig`) so a
renamed error breaks the match loudly instead of silently widening it. That one
selector is the ordinary answer; **every** other revert is now `ok: false` with
`describeRevert`'s decoding attached. No message text is matched — `sweep.mjs`'s
rule and `rpc.mjs`'s.

**Evidence.** `tells NothingDeposited() apart from every other revert` asserts all
four shapes: the first ordinary, the other three problems.
**`M19-every-revert-is-nothing-deposited`** replaces the selector test with `true`
and the test goes red.

---

## 4. THE CLIENT-FACING NUMBER THAT WAS WRONG BY 1,000× · **FIXED**

### 4.1 F-5, re-derived from the inequality

The inequality and `$24.86` are **exact and re-derived independently**:
`R·s/S ≥ k·C ⟹ s/S ≥ k·C/R`; substituting `S → supply` errs safe since `S ≤ supply`;
the cap fixes `s ≤ supply/1000`, so a floor exists **iff `R ≥ 1000·k·C`**. At
`C = 62,142 × 40 gwei = $0.00248568`: `k=10 ⟹ $24.8568` (**$24.86** ✅),
`k=1 ⟹ $2.4857` (**$2.49** ✅), 25 gwei `k=10 ⟹ $15.5355` (**$15.54** ✅).
**All eight rows of §4.3's table reproduce exactly**, floor, bps and reachability.

> ⚠️ **My first checker reported all three thresholds WRONG, and my checker was
> the thing that was wrong** — it truncated to two decimals where the document
> correctly rounds. Recorded because a remediation that reports a false finding
> against a correct document has done the same damage as the defect it came to
> fix. The three figures are correct as printed.

**The error is entirely in the prose gloss.** The formula's output is **base
units** (`ArgusV4LaunchConfig.sol:20`: *"`minimumShareBalance` is in TOKEN units
(18dp)"*). §4.4 glossed `2.49 × 10²³` base units as *"249 million tokens"*:

```
computed   2.49e23 base units ÷ 1e18  =  248,568 whole tokens   =  0.0249% of supply
document                                  "249 million tokens"  =  "0.025% of supply"
ratio                                     1,002× too large
```

A 1e27-base-unit supply at 18 decimals is **one billion** whole tokens, so 0.0249%
of it is a quarter of a *million*. It also **contradicted the report's own table
three paragraphs above**, which gives `2.49e5`.

**Why it mattered.** A creator converting "249 million tokens" back to base units
sets `2.49e26` = **24.9% of supply**, and `MAX_MINIMUM_SHARE_BPS` silently clamps
them to 10 bps. **The error corrects itself invisibly**, which is exactly how it
survived.

**Corrected formula, stated so it cannot recur:**

> `minimumShareBalance = 10 · C · supply / R`, **in BASE UNITS**, where `supply`
> is also in base units. **Divide by `10^decimals` before speaking to a human.**

### 4.2 The worked example, end to end, at a real supply and a real revenue rate

Every input measured on Arc this run:

| input | value | source |
|---|---|---|
| supply | **1e27 base units** = 1,000,000,000 whole tokens @ 18dp | `totalSupply()` on ARGUS **and** ARCASH — both exactly this |
| LP fee accrual | **26.66 USDC/hour** | ARCASH's full history: 78 collects, 1,394.76 USDC over 52.3 h |
| locker `treasuryBps` | **1000 = 10%** ⟹ creator keeps 90% | `treasuryBps()` on the live ARCASH locker |
| `C` | **$0.00248568** | 62,142 gas × 40 gwei; 40 gwei is the live `eth_gasPrice` |
| `k` | 10 | the margin used throughout |

```
creator's share    = 26.66 × 0.90        = 23.994 USDC/hour
R, cranked DAILY   = 23.994 × 24         = $575.856 per crank
floor = 10·C·supply/R
                   = 43,164,957,906,143,202,467,284 base units
                   = 43,165 whole tokens
                   = 0.004316% of supply = 43 ppm = 0.43 bps
cap = 10 bps       ⟹ REACHABLE, 23× headroom
```

**The check that closes it.** The smallest qualifying holder receives
`R × floor / supply` = **$0.024856** per crank against **$0.002485** to pay them —
**10.0×**, which is the `k` we asked for. The formula returns what it claims to.

### 4.3 🔴 A second creator-facing unit defect, found here and not in the audit · **FIXED**

The same worked example reported its floor as **`0` bps**. `shareFractionBps`
truncates to an integer, and **every reachable floor is below the 10 bps cap by
definition** — so sub-bps is the *normal* case here, not an edge one, and "0 bps"
reads to a creator as *"there is no floor"*, the exact opposite of the truth. The
§4.3 table's `$500` row has the same defect.

Added `shareFractionPpm` and `floorWholeTokens` beside `floorTokens`; the existing
field is kept (callers exist) with a comment naming the trap. Two tests pin all
three, including the 248,568-vs-249-million example itself.

### 4.4 Every other creator-facing number, re-derived

All of KEEPER.md §4 and report §4.1 recomputed from the gas constants:

| claim | computed | verdict |
|---|---|---|
| v3 collect both legs, 25/40 gwei | $0.005290 / $0.008464 | ✅ |
| v3 collect quote leg only | $0.004475 / $0.007160 | ✅ |
| v4 collect warm, real launch token (101,649) | $0.002541 / $0.004065 | ✅ (= 94,991 + 6,658) |
| v4 `distribute` 200 QUOTE (12,457,960) | $0.311449 / $0.498318 | ✅ |
| v3 `distributeDividend` 200 (16,606,195) | $0.415154 / $0.664247 | ✅ |
| all four per-holder costs × three gas prices | 12 cells | ✅ all |
| "~$0.41/day hourly, both lockers" | $0.4063/day | ✅ |
| "$50 is roughly four months" | **123 days** = 4.0 months | ✅ |
| "1,000 holders daily = 5 × 200 ≈ $2.50/day" | 5 batches, $2.49/day | ✅ **QUOTE only** |
| the same in IN_KIND | **17 batches of 61, $2.51/day** | 🔴 **absent from the doc — added** |
| "~$0.33/day observed" | **$0.2676/day** (0.5832 USDC / 2.18 days) | ⚠️ corrected |
| "0.046% of fees harvested" | **0.0418%** ARCASH, 0.0117% ARGUS | ⚠️ corrected (F-17) |

⚠️ **One runbook defect found while checking these:** `KEEPER.md` §2's copy-paste
block began `cd ~/Desktop/"Agent Mac"/potatopad-argus-ingest/contracts-ark` — a
clone-specific absolute path in a file written for a client to follow. Made
relative.

---

## 5. THE `IN_KIND` STRANDING · **DOCUMENTED + INSTRUMENTED**

Contract-level, contracts frozen, so no code fix is possible or attempted.

**Documented:** `KEEPER.md` **§9**, a full section — the one-sentence version, the
six-step mechanism with citations, what "permanently" means concretely, an explicit
never-do/always-do list, what the keeper does about it, and the client decision it
leaves open. Cross-linked from §0, the first thing an operator reads. Report §10.5
carries the same warning at the point that proposes the route.

**Instrumented — the part worth more than a paragraph.** `inspectCreatorRoute`
(`lib/plan.mjs`) reads every locker's `creator()`. If that address has code it is
probed for `rewardMode()` **and** `payoutAsset()` — two-sided, on the `padKind`
precedent, because a false positive here means refusing a healthy locker:

| finding | keeper |
|---|---|
| an EOA | silent. The common case |
| a contract that is not a tracker | reports the route, does not refuse |
| a tracker in `QUOTE` | reports it as a funding path, cranks normally |
| **a tracker in `IN_KIND` or `NONE`** | **refuses `collect()`, records a problem, exit 1, prints how much is already parked** |

🔴 **The refusal is not costless and the keeper says so in the refusal text.** A
collect also delivers the treasury's share, so declining withholds that too, and
cranking is permissionless so anyone can still do it by hand. **That trade belongs
to an operator, not a keeper** — so it stops and names it rather than quietly
choosing either way.

**Evidence.** Four tests: the IN_KIND detection (`strands: true`, `ok: false`,
amount parked reported), **two positive controls** (a QUOTE tracker in the same
slot must **not** be refused; an EOA must be cheap and silent), and one that the
refusal reaches the *decision* — a harvest worth 2,500× its gas is still refused on
a stranding route, while the identical harvest on a safe route still cranks.
**`M21-in-kind-creator-does-not-strand` blinds the sensor and the test goes red.**
Live on Arc: both v3 lockers correctly classified `eoa`
(`0x7d613c63…`, `0x892171d9…`).

---

## 6. THE BOUND ARGUMENT · **RE-DERIVED, AND ENFORCED**

### 6.1 F-9 — `"genuinely bounded"` is true for QUOTE and false for IN_KIND

**QUOTE is bound-safe, and the audit's reasoning is confirmed and strengthened.**
`ArgusV4LaunchToken:324` settles it — `payoutAsset = m == IN_KIND ? address(this)
: quoteAsset`, and `quoteAsset` is a constructor immutable — so **the brief's
hypothetical hostile payout asset is not expressible through the launch path at
all.** `test_F9_4` pins it.

**IN_KIND is not.** The payout asset **is the launch token**, so every payout is a
transfer of it and `_update` runs `_trySetShare` **twice**, each forwarding up to
`SHARE_SYNC_GAS` = 120,000 (`src/ArgusV4LaunchToken.sol:110`). The payout runs code.

### 6.2 The bound, measured rather than estimated

`test/fork/KeeperInKindBound.t.sol`, 4 tests. The ceiling is **proven, not read**:
a token whose tracker implementation burns every drop of gas it is forwarded.

```
P_observed   60,055   distribute(200) IN_KIND, per holder
                      (the build's 60,058 reproduces to 3 gas)
S_observed    9,519   the two real share syncs — by differencing the SAME
                      payout-shaped transfer against a RewardMode.NONE token,
                      which clones no tracker at all
S_max       240,073   the same measurement against the gas-burning tracker.
                      2 × SHARE_SYNC_GAS = 240,000, so the cap binds with
                      73 gas of CALL-and-catch overhead — a hand-derivation
                      would have missed exactly that 73
P_max       290,609 = P_observed − S_observed + S_max
```

**At 200: `29,560 + 200 × 290,609 = 58,151,360` gas against a 30,000,000 block.
IT DOES NOT FIT, by 1.94×.**

> The audit estimated ~250,000/holder and ~50,029,560 at 200. Direction right,
> magnitude understated: it used a bare ERC-20 base and dropped the tracker's own
> per-holder bookkeeping, which stays in the term. Measured: 290,609 / 58,151,360.

### 6.3 The answer, and the enforcement

**IN_KIND must not be batched at 200.** Safe sizes, both computed by the same
arithmetic the fork test prints:

| constraint | IN_KIND | QUOTE |
|---|---:|---:|
| contract `MAX_BATCH` | 200 | 200 |
| **largest that fits the chain** | **103** | 482 |
| **largest under the 60% courtesy budget** | **61** | 289 |
| **what the keeper sends** | **61** | **200** |

**Enforced**, not merely documented: `perHolderSizingGasV4` separates the figure a
batch is **sized** on from the figure it is **priced** with, and `batchPlan` takes
both. Sizing defaults to the price, so no existing caller is silently made less
safe. `planDistribute` now computes and reports the batch size for IN_KIND too —
it still refuses to *decide* an in-kind payout (it has no price for the token) but
it hands the operator the number, because "pay in-kind batches on a schedule you
choose" plus a contract constant reading 200 is how somebody sends a batch that
cannot fit and burns its whole gas failing.

**200 stays safe in practice** — `setShare`'s work is fixed and no holder can
inflate it. It is **observed-safe, not bound-safe**, which is the distinction the
report insists on everywhere else and dropped here.

**Evidence.** `sizes an IN_KIND batch on the bound and a QUOTE batch on MAX_BATCH`
(asserts 61, 103, and that 200 does not fit) plus `keeps the observed cost as the
price and the ceiling as the size`. **`M24-in-kind-sizes-on-the-observation`
restores sizing-on-the-observation and goes red.**

---

## 7. `maxIdle` · **DERIVED**

The audit's point was not that the number is wrong — it is that *"this is a
product decision"* is only an honest sentence with the derivation beside it, and
the derivation was available and not done.

**The band.** `collectDecision`'s own shape bounds where `maxIdleSeconds` can
matter at all:

```
value == 0                       NEVER    (the quote-only refusal)
value <  1 × cost                NEVER    (never crank at a loss)
value >= 100 × cost              CRANK    (the value test fires first)
2 × cost <= value < 100 × cost   ← maxIdle is the ONLY thing that decides
```

Divided by the idle window, that becomes a statement about **accrual rate**:
the branch can fire only if `2C/maxIdle ≤ r < 100C/maxIdle`. At the measured live
v3 collect cost (209,103 gas) and the default 6 h:

| gas price | pending-harvest band | ⟹ accrual band | ARGUS (8.06/h) | ARCASH (26.66/h) |
|---|---|---|---:|---:|
| 40 gwei | $0.016728 – $0.836412 | $0.002788 – $0.139402 /h | **57.8× above** | **191.2× above** |
| 25 gwei | $0.010455 – $0.522757 | $0.001743 – $0.087126 /h | **92.5× above** | **306.0× above** |

**`maxIdle` is inert on every launch on Arc today, by at least 58×**, and would
stay inert set to six minutes or six days. It binds only below about $0.14/hour —
a near-dead pad.

**And the choice has a hard price ceiling**, which is the half that makes it
decidable: a stale crank fires only at ≥ 2× its cost, so it spends at most **50%**
of what it harvests, and at most `86400/maxIdle` fire per locker per day. At 6 h
and 40 gwei that is 4 × $0.008364 = **$0.0335 per locker per day, absolutely
bounded**. That is the entire cost of getting this product decision wrong in the
expensive direction.

**Recommendation: keep 6 h.** Not because it is unmeasurable but because the
derivation shows it changes nothing above $0.14/hour and cannot cost more than
$0.034/locker/day below it.

**Built, not just written.** `maxIdleBand()` is a pure function; `accrualPerHour()`
derives each locker's real rate from its own `FeesCollected` history (excluding the
first log, whose accrual span starts outside the window, and returning `null`
rather than `0` from a single log). The keeper prints the band, the launch's
measured rate and the multiple above it, **on every locker, every run** — verified
live: `this launch is 72.84x ABOVE the band, so --max-idle is inert here`.
**`M25` drops the multiple and the test goes red.**

---

## 8. THE RACE · **MADE REAL, AND PROVEN WITH TWO INSTANCES**

### 8.1 F-7 — the action that races was the one the guard could not see · **FIXED**

`keeper.mjs:371` re-simulated before broadcasting and called it *"the whole of the
race handling, and it is enough"*. It checked `recheck.ok` **and nothing else**.
But `collect()` on an already-harvested position **succeeds and returns `(0,0)`** —
that is the idempotence property the design leans on — so for the one crank that
genuinely races, and which **two other keepers are racing on this pad today**,
`ok` is always true and the guard **could never fire**. The keeper broadcast a
crank it had just been told, in the value it discarded, would harvest nothing.

**Fixed** in a new `lib/broadcast.mjs`, extracted from `main()` so it can be tested
at all — it could not be before. The recheck compares the **return value**, and the
three cranks are treated as the three different things they are:

| crank | how it loses a race |
|---|---|
| `collect()` | succeeds, returns `(0,0)` — or a quote leg now below its own gas cost |
| `syncDeposit()` | **reverts** `NothingDeposited()` — ordinary, not a fault |
| `distribute()` | succeeds, returns a paid count of `0` |

**Evidence — two instances against one locker.** `two keepers against the same
locker: the loser declines instead of burning gas` runs the real broadcast loop
twice against **one shared chain fixture**: instance A's send flips the position to
harvested, instance B re-simulates and must decline. Asserted: A sends, **B sends
nothing**, exactly one transaction between them, and B's reason names the race.
**The send is injected, so nothing is broadcast on any network.**
**`M22-recheck-reads-only-ok` restores the `ok`-only check and the test goes red.**

### 8.2 F-14 — a batch that paid nobody looked like one that paid everybody · **FIXED**

`paidCount` is a return value and a receipt does not carry one; `castSend` accepted
any status-1 receipt as done; and `TOPIC.paid`/`TOPIC.payFailed` were declared in
`lib/abi.mjs` and **referenced nowhere**. `receiptOutcome()` now counts both topics
off the receipt `cast send --json` already returns (no extra RPC call). A
`distribute` receipt with no `Paid` is a **problem**; one with only `PayFailed`
says every payout parked; a receipt with **no logs array at all** reports `null`
and says `UNKNOWN` rather than `0`. **`M23` goes red.**

### 8.3 F-15 — an RPC death mid-loop lost the record of what was already sent · **FIXED**

The recheck sat outside any try/catch, and `saveJson`/`printReport` are downstream
of the loop, so a transport death there unwound `main()` and **transactions already
broadcast lost their receipts from the report entirely**. Now: every recheck is
inside the try, the problem text names how many transactions earlier in the run
were already sent, and **`keeper.mjs` writes the state file BEFORE the broadcast
loop as well as after it**. Tested by a transport that dies on its second call:
the first send's receipt survives, the second is not attempted, one problem is
recorded naming the count.

---

## 9. THE FOUR OVERTURNED PREMISES, AND THE ERRORS INSIDE TWO OF THEM

**All four of the build's corrections hold** — re-measured independently at head
19,498,866. **Two carried errors of their own, and a correction containing an error
is the same failure as the claim it corrected**: it is a confident statement that
travels further than the measurement under it, and it travels with more authority
because it is *already* framed as a fix.

### 9.1 Premise 1 — "the v3 line is under-cranked" — REFUTED, and still refuted

| locker | collects | callers | last |
|---|---:|---|---:|
| ARGUS `0x52aecd78…` | **10** | 6 × `0x7d613c63…`, 3 × `0x54baabad…`, 1 × `0x934dea9a…` (treasury) | 19,473,469 |
| ARCASH `0x0cdd2ef3…` | **78** | **all 78 by `0x337ae649…`**, p50 4,148 blocks (35.0 min) | 19,497,072 |

**The errors inside it — F-10 and F-17, both confirmed and both now fixed:**

1. 🔴 **"Two of the 74 ARCASH cranks harvested exactly zero"** counted the wrong
   thing. Two harvested nothing on *either* leg. **Five harvested zero QUOTE**, and
   the keeper's `value === 0` refusal is **quote-only** — so five is the number
   that characterises its own refusal branch. The three in the gap burned
   **36,031 / 12,416 / 33,935 real tokens** while returning zero quote. **That is
   the M10 case — "no QUOTE accrued is not nothing accrued" — happening in the
   wild, and the row meant to demonstrate the guard was quoting the figure that
   does not.**
2. ⚠️ **"Real cranks paid 25, 40 and 48 gwei"** — **seven** distinct prices appear:
   20, 21.5, 24, 25, 30, 40, 48.
3. ⚠️ **"0.046% of the fees it harvested"** — **0.0418%** (0.5832 USDC of gas
   against 1,394.76 harvested). ARGUS: **0.0117%**.
4. ⚠️ **The accrual rates fell**: 9.14 → **8.06** (ARGUS), 29.91 → **26.66**
   (ARCASH) — lifetime averages over a lengthening span, not a change in trading.

**And the count itself is a moving target** — 74, then 76, then 78, across three
measurements of the same quantity, because that keeper is still running. Every
figure of the form "N cranks" now carries its head in both documents.

### 9.2 Premise 3 — the missing pad — CONFIRMED, headline **outran its body**

**F-8, confirmed hard.** The body's four specific absences are all TRUE, each
re-verified with a positive control: the pad is absent from `tools/checkup.mjs`,
`tools/measure/tokens.mjs`, `tools/measure/creation.mjs` and `DEPLOYED.md`, while
`0x0F1C7Cb2…` is present in all four.

**The headline is FALSE.** *"a pad this repository does not know exists"* and *"the
pad no file in `tools/` names"*: the pad is named in **nine** files, including
`tools/launch.mjs:101` — inside `tools/`, as `const PORTAL`, with a dated comment —
and `ark-web/lib/arc.ts:159`, which lists it **first**, as the current launch
portal, with its deploy block and the six audit fixes it carries. §0.2's "only in
three files" list was also incomplete: it missed those two and
`tools/measure/aggregate.json`.

**This is the third instance in this engagement of a headline that outran its own
body**, and the pattern is the same each time: the body enumerates specific
measurements, the headline generalises them, and **the headline is the part that
travels**. The pad is not undiscovered; it is missing from the deployment record
and the checkup tooling — a real, different, and still-open problem.

*(Premises 2 and 4 — the 88.62 USDC shelf life, and `tools/sweep.mjs`'s staleness —
hold with no errors found. Not restated.)*

---

## 10. EVERY FINDING, DISPOSITIONED

| # | finding | disposition | evidence |
|---|---|---|---|
| **F-1** | the walk forgets every pad it discovers | 🟢 **FIXED** | two-run test + `M20`; `state.discoveredPads` written live |
| **F-2** | v4 Portal carries v3's L-7 (`creator = msg.sender`) | ⬜ **NOT FIXED — CONTRACT, CLIENT DECISION** | citation re-verified: `ArgusV4Portal._deployParts:622` vs `ArgusPortal.sol:517` |
| **F-3** | a failed `rewardTracker()` prints as `address(0)` | 🟢 **FIXED** | refusal test + positive control + `M18` |
| **F-4** | §10.5's fix strands money in IN_KIND | 🟢 **DOCUMENTED + INSTRUMENTED** | `KEEPER.md` §9; `inspectCreatorRoute`; 4 tests + `M21` |
| **F-5** | §4.4's creator guidance wrong by 1,000× | 🟢 **FIXED** | re-derived; worked example at real supply/revenue; 2 tests |
| **F-6** | `planSync` reports every revert as "nothing" | 🟢 **FIXED** | 4-shape test + `M19` |
| **F-7** | pre-send re-simulation inert for `collect()` | 🟢 **FIXED** | two instances, one locker + `M22` |
| **F-8** | §0.2's headline outruns its body | 🟢 **FIXED (docs)** | 9-file enumeration + positive control |
| **F-9** | "genuinely bounded" false for IN_KIND | 🟢 **FIXED + ENFORCED** | fork bound 290,609; batch 200 → 61; `M24` |
| **F-10** | 5 of 78 cranks harvested zero quote, not 2 | 🟢 **FIXED (docs)** | full history re-scan; 3 token-leg amounts named |
| **F-11** | the idempotence figure is the wrong receipt | 🟢 **FIXED (docs)** — **its aside REFUTED** | 115,622 at 19,153,346 & 19,206,915; **179,016 is at BOTH 19,223,507 and 19,451,522** |
| **F-12** | `quoteIsToken0()` is not v4-only | 🟢 **COMMENT FIXED, CODE DELIBERATELY UNCHANGED** | both live v3 lockers answer it: ARGUS `true`, ARCASH `false` |
| **F-13** | the 1-in-5 prior quoted as a measurement | 🟢 **FIXED (comment)** | `ArgusV4Portal` D-2: **40.2%** measured vs 21.09% prior |
| **F-14** | a batch that pays nobody looks like one that pays all | 🟢 **FIXED** | `receiptOutcome` + `M23` |
| **F-15** | RPC death loses the record of what was sent | 🟢 **FIXED** | dying-transport test; state written pre-loop |
| **F-16** | 52% of exported symbols untested | 🟡 **PARTIALLY FIXED** | 70% now; all three planners + `discover` + broadcast bound |
| **F-17** | gas-share and gas-price figures slightly off | 🟢 **FIXED (docs)** | 0.0418%; seven distinct gas prices |
| **F-18** | the cold-run pacing claim did not reproduce | 🟢 **FIXED (docs)** | three runs, three call counts — labelled a reading, not a property |
| **F-19** | dead declarations | 🟡 **PARTIALLY FIXED** | `describeRevert`, `TOPIC.paid`, `TOPIC.payFailed`, `NOTHING_DEPOSITED` now all load-bearing; unused selectors remain |
| **F-20** | an imprecise citation in `ArgusV4LaunchConfig.sol` | ⬜ **NOT FIXED — CONTRACT FILE** | confirmed; see §11 |

**Found in this run, not in the audit:**

| | finding | disposition |
|---|---|---|
| R-1 | `shareFractionBps` truncates every sub-bps floor to `0` — and every *reachable* floor is sub-bps | 🟢 **FIXED** — `shareFractionPpm` + `floorWholeTokens`, 2 tests |
| R-2 | `KEEPER.md` §2's copy-paste block hard-codes a clone-specific absolute path | 🟢 **FIXED** — made relative |

---

## 11. WHAT STAYED UNFIXED, AND WHY

1. **F-2 — the v4 Portal's `creator = msg.sender`.** A contract change on a frozen,
   deploying line. Out of scope by instruction and correctly so. **It is the
   highest-value open item in the audit** and it is a client decision — see §1.1,
   because fixing it is also what makes the IN_KIND trap reachable.
2. **F-20 — the citation in `ArgusV4LaunchConfig.sol`.** It is a natspec comment
   **inside a contract file**. Editing it changes the source and therefore the
   compiled metadata hash of a contract whose deploy PR is open. Not touched.
   (Confirmed accurate: `:641` is the token's `owner` argument; the locker's
   `creator` is at `:622`.)
3. **F-16 — test coverage, partially.** 24/46 → **48/69 (70%)** of exported symbols
   referenced by the suite; the three planners, `discover`, `readTokenParts`, the
   creator-route probe and the whole broadcast loop are now bound. Still unbound:
   `walkDeployer`, `verifySeedPad`, `readPadLaunches`, `padBranding` (all exercised
   *transitively* through `discover()` but not directly), `birthBlock`, `readOwed`,
   `lastCollect`, `holderReader`, and `castSend`. ⚠️ **The instrument is a
   name-reference scan, not a coverage run** — it over-credits transitive exercise
   and under-credits nothing. Treat 70% as an upper bound on what is really pinned.
4. **`castSend` and the armed path — untested, unchanged, and still the largest
   surface.** Nothing was broadcast. `broadcast()` takes an injectable `send` so
   the loop around it is now tested; the `cast` invocation itself is not.
5. **The structural fix for the silent-failure class (§2.3 item 1).** `readWord`
   and `readAddr` exist and the known sites use them, but they are **available,
   not mandatory** — a new call site can still write the collapsing ternary.
   Making it inexpressible means changing `rpc.call`'s return type and touching
   every call site. Worth doing; larger than this branch should take on unasked.
6. **`n = 0` is unchanged and structural.** Both live launches still report
   `tracker == address(0)`. Every reward-distribution path — `planDistribute`, the
   holder scan, the batch bound, the IN_KIND detector — is exercised by tests and
   forks and **by nothing on chain**. The IN_KIND bound is a fork measurement
   against real unmodified contracts, not a production receipt.
7. **A real park.** Arc enforces its blocklist below the EVM; nothing on a fork
   reproduces it. `receiptOutcome`'s `PayFailed` branch is reasoned from the
   contract and tested against synthetic logs, never against a real refusal.

---

## 12. HOW TO REPRODUCE

```bash
export ARC_RPC_URL=https://rpc.arc-scan.org
cd contracts-ark

forge test --no-match-path 'test/fork/*'                  # 548 passed
forge test --match-path 'test/fork/*'                     # 394 passed
forge test --match-path 'test/fork/KeeperInKindBound.t.sol' -vv   # the F-9 bound, printed
node --test tools/keeper/keeper.test.mjs                  # 51 passed, 14 suites
node tools/keeper/prove-guards.mjs                        # 25/25, tree restored
make census                                               # 0 violations

# the tool itself, dry. Sends nothing, on any network.
node tools/keeper/keeper.mjs --state /tmp/remediation-state.json
```

The chain probes behind §4.2, §7 and §9 (the full `FeesCollected` re-scan with
receipts, the supply/`treasuryBps` reads, and the creator-facing number
re-derivation) were throwaway scripts; every figure they produced is quoted inline
above with the head it was read at, and each is one `eth_call` or log read away
from being checked by hand.
