# VERDICT: **FAIL** — the guard is right and should ship; the evidence for it is not. Claim 4 is refuted twice, claim 3 is overstated, and the wrong number is already in the contract's natspec.

**Branch verified:** `remediate/v4-portal-treasury-ceiling` @ **`1d4f25e`** (tip confirmed), against
`origin/feat/v4-hooked-line` @ **`5ee4e36`**, which is the commit's parent — one commit, seven files.
**Nothing was broadcast on any network.** Fork pin 19,370,000 throughout. Read-only on `src/`: every
mutation below was applied in a throwaway `git worktree`, and both worktrees are removed.
`ArgusV4HookedSplitter.sol` was not opened for edit.

**What FAIL means here, precisely.** The guard is real, reachable, correctly bounded, and the tests
around it discriminate — I proved all of that independently rather than reading it. What fails is the
**evidence layer**: the branch's headline cost figure is **4× too small**, contradicts a sibling
measurement round in this same repository, and was produced by an instrument that was **deleted and
never committed**; and the guard's stated justification — that the refused state is *"a tracker it has
just guaranteed will never be funded"* — is **false**, measured. Both statements are now in
`src/ArgusV4HookedPortal.sol`, on a contract with no upgrade path, where they will be published as
verified source.

---

## 0. Verdict per claim

| # | claim | verdict |
|---|---|---|
| 1 | `treasuryBps` bound `[1, 1000]` → `[1, 3000]`, zero stays illegal | **CONFIRMED** |
| 2 | A mirror check added, both directions now refused | **CONFIRMED** |
| 3 | Reachable through `launch()` and nothing else, by **two paths** | **WEAKER THAN STATED** — reachable, and only through `launch()`; but it is **one predicate**, not two paths |
| 4 | Not inert: *"13,702 gas against 4,184, permanently"* | **REFUTED**, twice over. The real figure is **37,919**; and the premise "never be funded" is false |
| 5 | Two tests died, neither papered over | **CONFIRMED** — both discriminations demonstrated, not accepted |
| 6 | 21,570 → 21,757 B; 2,451,577 → 2,452,831 gas; baseline reproduced at the branch base | **CONFIRMED** — every figure reproduced to the byte and to the gas |
| 7 | `DEPLOY_V4.md` brought over verbatim; §2.1 requires an exact-value assertion | **CONFIRMED** mechanically — 85 insertions, **0 deletions** |
| 8 | Fork suite 516 → 522, all green | **CONFIRMED** — 516 at `5ee4e36`, 522 at `1d4f25e`, both 0 failed |

**Two findings the branch does not report at all**, both below: a **stale `[1, 1000]`** left in live
test natspec by the very commit that widened the bound (**V-4**), and the fact that a **refused launch
burns 1,750,876 gas** and reverts with the same four bytes as the guard for the *opposite*
misconfiguration, which needs the opposite fix (**V-3**).

---

## 1. 🔴 PRIORITY 1 — THE BLAST RADIUS, AND A DIRECT ANSWER ON THE UI

### The direct answer: the two-step config UI is now MANDATORY, but that is not the change

**It was already mandatory.** `DEPLOY_V4.md` §8.1 rule 4 — which predates this branch and arrived on
it verbatim — already says *"the launch button must not be reachable until `configFor(theConnectedAddress)`
has been read back and shown to the creator."* Nothing about that requirement is new.

🔴 **What IS new, and what the vendor's spec does not currently contain, is that reading the config
back is no longer sufficient.** The Portal now enforces a **biconditional**:

```
configOf[creator].mode != NONE   ⟺   dividendBps != 0
```

Both halves are hard reverts (`InvalidConfig()`). A creator can do exactly what §8.1 rule 4 asks —
read the config back, see `QUOTE`, understand it — and then move the dividend slider to 0 and lose
the transaction. **The UI must now cross-check the two, not merely display them**, and when they
disagree it must offer the `setConfig` transaction rather than the launch button.

### Which creators are affected

**Every creator whose *current* stored mode is `QUOTE` or `IN_KIND`, launching at `dividendBps == 0`.**
Not "some" — the predicate is `configOf[creator].mode != NONE` and nothing else. The config has no
expiry, no nonce and no per-launch reset (`ArgusV4LaunchConfig`, its own header: *"a creator who
launches twice and changes nothing gets the same reward mode both times"*), so this is **anyone who
has ever set a non-`NONE` mode and not since overwritten it with `NONE`.**

### Can a creator be locked out entirely? No — and this is the mitigating fact

**Measured, `test_F11c` and reproduced by me:** the same creator, same stale `QUOTE` config, launching
with **`dividendBps = 1`** (one basis point) **launches normally.** So no creator is ever blocked from
launching. They are blocked only from launching a **zero-dividend** token, and only until they send one
`setConfig(RewardMode.NONE)`. I verified the remedy works end to end (`test_VC2`, mine): after
`setConfig(NONE)` the same launch produces a token with `rewardTracker() == address(0)`.

### What the failure looks like from a front end — and it is bad

Measured on the fork (`test_VE`, mine, instrument removed after):

| | |
|---|---|
| gas burned by the **refused** launch | **1,750,876** |
| gas for the **same** launch after `setConfig(NONE)` | 2,452,781 |
| the refusal as a fraction of a successful launch | **71.4%** |
| revert data | `0x35be3ac8` — **4 bytes, bare `InvalidConfig()`** |
| other sites in `launch()`'s call tree returning that identical selector | **3** (`:555` bad supply/FDV, `:694` F-1, `:809` pool mispriced) |

🔴 **The revert carries no argument, no reason string, and — the sharpest form of the problem — it is
the same four bytes as F-1, the guard for the OPPOSITE misconfiguration.** `:694` fires when a launch
allocates a dividend with no tracker; `:738` fires when it allocates none against a tracker. **The two
need opposite fixes — raise the slider, or clear the config — and they are indistinguishable on the
wire.** A front end cannot tell the creator which one they hit; it has to have read `configFor()`
itself beforehand. And the creator has already paid for off-chain hook mining plus 1.75M gas by the
time they find out. **This makes the pre-check a hard product requirement, not a nicety.**

### Today's real population is ZERO — and the day-1 population depends on an unrecorded decision

**COUNT THE INSTANCES.** `DEPLOY_V4.md` §1: *"`DEPLOYED.md` records no v4 address today, so this is
a fresh deployment of all five."* There is no `ArgusV4LaunchConfig` on Arc, so there are **no stored
configs and no affected creators right now.**

🔴 **But the day-1 population turns on a choice nobody has written down.** The hooked Portal does not
take the registry as a constructor argument — it inherits it through `tokenImpl`, and
`ArgusV4LaunchToken.launchConfig` is an immutable set at *that* contract's construction. So:

- if the hooked Portal is built on a **new** `ArgusV4LaunchToken` pointing at a **new**
  `ArgusV4LaunchConfig`, the hooked line starts with an empty registry and **nobody is affected on
  day 1**;
- if it reuses the **hookless line's** `tokenImpl` — which nothing forbids, and which is the cheaper
  deploy — then **every creator who ever set `QUOTE`/`IN_KIND` for a hookless v4 launch inherits the
  refusal on their first hooked launch**, with no launch of their own on the hooked line to have
  warned them.

**Nothing in the repository records which it will be, because no hooked-line deploy script exists
anywhere** — I searched every remote branch for one and found none, which corroborates the commit's
own statement. **This is the single question the front-end vendor's spec depends on, and it is
currently unanswered.**

### What to tell the vendor, in one paragraph

Keep the §8.1 two-step flow; it was always required. Add one rule: before enabling the launch button,
read `ArgusV4LaunchConfig.configFor(connectedAddress)` and refuse to submit unless
`(mode != NONE) == (dividendBps != 0)`. When they disagree, present the fix as a transaction — either
`setConfig(NONE)` for a creator who wants no rewards, or a non-zero dividend slider for one who does —
and say which. Do not rely on the revert to explain anything: it is four bytes shared with eleven
other conditions, and it arrives after 1.75M gas.

---

## 2. Claim 3 — reachability: CONFIRMED, but it is one predicate, not two paths

I wrote my own probe from the contracts (`VerifyMirrorReach.t.sol`, six cases, run against the
**unmodified** source at `5ee4e36`), because the branch's probe was deleted. Every case reaches the
state **through `portal.launch()` and nothing else** — no cheatcode wrote storage, no contract was
called directly.

```
[PASS] test_VA_pathA_staleConfigSecondLaunchStrandsATracker
  A launch1 token   0x0c542748e80c044AB29c1291f62547C384903deD
  A launch1 tracker 0x2473E1a35Dbb779A5E50B4437c176c63E69BBBd0
  A launch2 token   0x2084AF5bC2F5a549b841f8Abca0098D9369ff7b2
  A launch2 tracker 0x8B778246BFfDd984D95a5E26eeF3D6fC3D983296
  A launch2 splitterDiv 0
[PASS] test_VB_pathB_firstLaunchStrandsATracker            (IN_KIND, first launch, no prior launch)
[PASS] test_VB2_pathB_quoteModeAlsoStrands                 (QUOTE reaches it too)
[PASS] test_VC_control_noConfigMeansNoTracker              (CONTROL fires)
[PASS] test_VC2_control_setConfigNoneClearsIt              (CONTROL fires)
```

**The four addresses reproduce the branch's transcript exactly.** That is independent corroboration of
its measurement, not of its framing.

**The seam claim is CONFIRMED at the source.** `IArgusV4LaunchToken.initialize` is eight arguments
(`name, symbol, logoURI, totalSupply, supplyRecipient, owner, portal, extraExempt`) and carries no
reward field; `ArgusV4LaunchToken._wireRewards` clones off `launchConfig.configFor(owner_)` **alone**
(`src/ArgusV4LaunchToken.sol:315`). `dividendBps` genuinely never reaches the token.

### Where the claim is weaker than stated

🔴 **"TWO paths" overstates the structure. There is exactly one reachability condition:
`configOf[creator].mode != NONE` at launch time.** `_wireRewards` is the only writer of
`rewardTracker`, and it is gated on that predicate and nothing else. PATH A ("stale config, second
launch") and PATH B ("first launch, no prior launch") are two **narratives over one predicate** — which
is why PATH B's token and tracker addresses in the branch's own transcript are byte-identical to PATH
A's *first* launch. They are the same launch.

**This does not make the guard dead code** — the condition is reachable, twice demonstrated, with two
controls firing, so the `n = 2` note in the branch's §8 is better read as `n = 1` condition with two
populations. **The distinction that actually matters is the one Priority 1 uses:** a creator needs no
prior launch to be caught, so the affected population is not "repeat launchers".

**One inconsistency, harmless:** the natspec at `ArgusV4HookedPortal.sol:717` describes PATH B as
`setConfig(QUOTE)`; the report §2 describes it as `setConfig(IN_KIND)`. Both reach the state — I
measured each separately — so nothing is wrong, but the two documents do not say the same thing.

---

## 3. 🔴 Claim 4 — REFUTED TWICE. The cost is 37,919 gas, and the state is not "unfundable"

### 3a. Reconciling the two gas numbers — they are one effect, and this branch measured it wrong

Two rounds in this repository report the same phenomenon:

- **this branch:** 13,702 with the stranded tracker against 4,184 without — a 9,518 surcharge, 3.3×;
- **`measure/stale-config-cost` @ `19190da`:** a flat 37,919 per transfer, worst case 41,258 against a
  `SHARE_SYNC_GAS` budget of 120,000.

**They do not agree, and the difference is not framing — one of them is measuring a transaction shape
that cannot occur.** I built one instrument that measures both arms side by side on the same launch:

| arm | stranded tracker | no tracker | surcharge | ratio |
|---|---|---|---|---|
| **1 — `vm.cool` before the measurement** (what a standalone transaction pays) | 51,810 | 13,891 | **37,919** | 3.73× |
| **2 — no cool: a repeat transfer, same two parties, inside one transaction** | 16,609 | 4,291 | 12,318 | 3.87× |

*(fork gas, `gasleft()` deltas, execution only — no 21,000 intrinsic, no calldata; both parties
established shareholders so neither pays a cold-slot premium.)*

🔴 **Arm 1's surcharge is 37,919 — the sibling round's figure, reproduced to the gas, by a different
instrument on a different fixture.** My absolute columns sit ~1,806 below the sibling's (51,810 vs
53,616; 13,891 vs 15,697) because the launch shapes differ, and **that offset appears in both arms and
cancels exactly** — which is the signature of a delta that is a property of the code rather than of
the fixture.

🔴 **Arm 2 reproduces this branch's numbers' shape: 4,291 against its 4,184.** That identifies what it
measured. A second transfer between the same two parties **inside a single transaction** finds both
balance slots already dirty, so each `SSTORE` costs 100 instead of 2,900. **The branch's comment calls
this "warm slots"; it is not warm, it is dirty, and no standalone transfer is ever in that state.**
The tell is 4,184 itself — no real ERC-20 transfer costs four thousand gas in execution.

**Which number a reader should quote, and for what:**

- **the per-transfer surcharge is 37,919 gas.** Quote this. The 21,000 intrinsic cancels in a
  difference, so it is the same number whether you frame it as execution gas or whole-transaction gas —
  which is why the sibling's whole-transaction pair (75,285 vs 37,365) differs by 37,920.
- **the ratio depends on framing and must be labelled: 3.7× execution, 2.02× whole-transaction.** The
  user-facing multiplier is 2.02×; this branch's "3.3×" is neither, being computed on dirty slots.
- **41,258** is the worst case — a recipient's first touch — and is what to compare against
  `SHARE_SYNC_GAS = 120,000` (34.4%, 2.9× headroom).

⚠️ **FORK GAS, NOT LIVE GAS**, for every figure in this section. `ArcNativeUsdcShim` is honest on value
against the real `0x3600` but diverges 2.67× on gas (74,634 live vs 19,908 fork). The sibling round
checked its delta at two pins 250,000 blocks apart and got 37,919 at both; I checked at one.

🔴 **The instrument is gone.** `test/fork/ProbeMirrorReach.t.sol` exists in no commit on any branch —
I checked `git log --all`. So `13,702 / 4,184 / 9,518` is **unreproducible from this repository**, and it
is nonetheless written into `src/ArgusV4HookedPortal.sol:725-726` and `AuditV4HookedPortal.t.sol:781-782`,
where it will be published as verified source on a contract with no upgrade path. **The direction of the
error favours the guard's opponents — the real waste is four times larger — so the guard is more
justified than its own comment argues. That does not make the number safe to ship.**

### 3b. 🔴 The premise is false: the refused configuration works, and pays

The natspec says the guard refuses *"A LAUNCH THAT CLONES A TRACKER IT HAS JUST GUARANTEED WILL NEVER
BE FUNDED"*. **Measured on the unmodified source, that is not true.**

`ArgusV4RewardTracker.deposit(uint256)` (`:486`) and `syncDeposit()` (`:510`) are both `external` with
**no access control** — anyone may fund any tracker. And **the `DEPLOY_V4.md` this very branch imported
names them as *the* funding model for the v4 line** (§8.2): *"a `QUOTE` or `IN_KIND` tracker starts life
holding nothing, with nothing scheduled to ever put anything into it. Rewards exist only if something
calls `deposit()` … or `syncDeposit()`."*

So I launched exactly the refused shape and funded it the documented way (`VerifyGuardPremise.t.sol`,
mine, against `5ee4e36`):

```
[PASS] test_VF_theRefusedConfigurationPaysAHolderInPractice
  tracker totalDeposited  500000000        (500 USDC, deposited by a third party)
  holder withdrawable     499499999
  ... and the holder's claim() really increased their balance.
```

**A `QUOTE` tracker with `dividendBps == 0` is a working, externally-funded rewards configuration.**
`dividendBps == 0` means *the splitter* will never fund it — not that nothing will. The guard forbids a
coherent product: a project paying holder rewards out of off-chain revenue rather than out of the trade
tax.

**How much this costs, stated fairly, because it is less than it sounds:** `test_F11c` proves
`dividendBps = 1` is legal against the same tracker, and I reran it. So the externally-funded model
survives at a **one-basis-point forced allocation** — a workaround that costs almost nothing and that
**nobody has written down anywhere.** The finding is therefore not "the guard breaks a product"; it is
that **the guard's justification is overstated, the trade it makes was never presented as a trade, and
the one-line workaround is undocumented.**

**The substantive half of claim 4 stands and is stronger than claimed:** the misconfiguration is
genuinely not inert, and it costs 37,919 gas per transfer forever, not 9,518.

---

## 4. Claim 1 — the widened ceiling: CONFIRMED, with the mitigation still entirely prospective

Behaviour, measured at `1d4f25e`:

```
[PASS] test_F2_treasuryBpsZeroIsRefusedAtConstruction        0      refused
[PASS] test_F2b_treasuryBpsTenThousandIsRefusedAtConstruction 10000 refused
[PASS] test_F2c_theBoundIsExactlyOneToThreeThousand           1, 1000, 3000 accepted; 3001 refused
[PASS] test_F2d_...CarriesThirtyPercentToTheSplitterAndPays   a 3000 Portal really pays at 3000
```

Both edges proved load-bearing by mutation, in a throwaway worktree:

| my mutant | edit | result |
|---|---|---|
| **M-3** | `> 3_000` → `> 4_000` | `test_F2c` **RED**; `test_F2`, `test_F2d`, `test_F2b`, `test_F2_control` green |
| **M-4** | drop the `== 0` clause | `test_F2_treasuryBpsZeroIsRefused` **RED**; the other four green |

I also ran the branch's own `MP3`/`MP14`/`MP15`/`MP16` through the repository's real runner
(`tools/hooked-line/prove-hooked-mutants.mjs`): **all four printed `ok`** with the stated reds and held
greens. *(The run's `3/4` footer is its restore-safety check firing on **my** edit to `mutants.json`,
not a failed case — and it fired correctly, which is a point in that instrument's favour.)* Count is
42 → **45**, verified. `MP3`'s anchor and `mustFail` repair is real and necessary — both would otherwise
have failed as anchor errors.

**Nothing else silently weakened.** The splitter's independent bound is `cfg.treasuryBps > ArgusConstants.BPS`
(`ArgusV4HookedSplitter.sol:548`), i.e. `<= 10000` — never tighter than 3000, so the widening cannot have
outrun it, and `test_F2d` drives that end to end. The hookless `ArgusShadowLaunch.t.sol:399` assertion of
`1_000` is on `ArgusV4Portal.lockerTreasuryBps`, a different contract and a different field; unaffected.

### 🔴 V-4 — a stale `[1, 1000]` left in live test source by the commit that widened it

`test/fork/AuditV4HookedPortal.t.sol:437`, in `test_F2_treasuryBpsZeroIsRefusedAtConstruction`:

> `///      The bound is now `[1, 1000]`. RED-FIRST: against the pre-remediation`

**The commit renamed `test_F2c` to `…OneToThreeThousand` two functions below this line and did not
touch it.** It is the exact stale-citation class this repository has a rule about — and
`RemediateNatspec.test_R4`, the check that reads the branch's own test sources, only looks for line-number
citations into the tracker, so nothing could have caught it. Cosmetic, but it is the one place a reader
checking the bound would land first.

### The honest position on the widening itself

The argument in the commit is sound: `treasuryBps` is a constructor immutable, so a 30% line is a second
Portal whichever number sits in the bound, and all the ceiling decides is redeploy-versus-reaudit. And
the cost is stated rather than buried, which is right.

🔴 **But the stated mitigation does not exist yet, anywhere.** §2.1 requires a deploy script to assert an
exact value; **no deploy script for the hooked line exists on any branch** — I searched all of them and
found none, corroborating the commit's own admission. **So the net position today is that typo coverage
was reduced and nothing has replaced it.** That is defensible only for as long as nobody deploys, and the
`[1, 3000]` bound will not stop `3000` typed for `1000`.

---

## 5. Claim 5 — the two tests that died: CONFIRMED, and both discriminations demonstrated

### `test_D3b` really discriminates

My **mutant M-1** removed the mirror check entirely from the Portal source:

```
[FAIL: next call did not revert as expected] test_D3b_thePortalRefusesTheLaunchD3ControlUsedToMake
[FAIL: next call did not revert as expected] test_F11_dividendZeroAgainstAClonedTrackerIsRefused
[FAIL: next call did not revert as expected] test_F11b_theSameRefusalOnAFirstLaunchWithNoPriorLaunch
[PASS] test_D3_control_atZeroDividendAllocationTheTrackerIsNeverFunded
[PASS] test_F11c_...  [PASS] test_F11_control_...  [PASS] test_F1_...  [PASS] test_L2_...
```

**That is exactly the pattern the branch claims for MP16, and it is the load-bearing one:** `test_D3b`
goes red because the Portal really would build that launch again, while `test_D3_control` stays green —
which is the positive evidence that D3's move to a harness splitter did not just delete a failing test.

### The positive control in `test_D3_control` is load-bearing

My **mutant M-2** removed the transfer that funds the control splitter, leaving the tracker at zero for a
reason unrelated to the dividend weight — the vacuous pass the control is supposed to catch:

```
[FAIL: CONTROL: distribute() moved nothing, so the tracker check is vacuous: 0 <= 0]
       test_D3_control_atZeroDividendAllocationTheTrackerIsNeverFunded
```

**It fires, on its own message.** Demonstrated, not accepted.

### Are the new assertions at least as strong?

- **`test_D3_control`** — assertion moved from `totalDeposited() == 0` to `totalDeposited() == depositedBefore`,
  which is equivalent-or-stronger, and **gained** the positive control plus two fixture assertions
  (`tracker != 0`, `sp.dividendBps() == 0`). It genuinely still exercises shipped code: I checked
  `ArgusV4HookedSplitterHarness` (`test/utils/ArgusV4HookedPortalHarness.sol:127`) and it **overrides
  nothing** — it adds four view exposers over the real `ArgusV4HookedSplitter`, so `distribute()` is the
  shipped implementation. **The loss is standing, not strength**, and the branch states it plainly: the
  subject is now a harness-initialized splitter rather than a Portal-produced launch, and the quote leg is
  out of reach. Paired with `test_D3b`, the pair covers what the single test used to.
- **`test_L2`** — CONFIRMED, and the claim is stronger than the branch words it. The test asserts
  `taken > 0`, `d != 0` and `taken == (taken + got) * 500 / 10_000`. **It asserts no absolute amount at
  all** and only a ratio of the hook's tax, so the four-way allocation cannot affect it even in principle.
  Passes at `1d4f25e`.

---

## 6. Claim 6 — size, gas, and the baseline: CONFIRMED to the byte and to the gas

Reproduced myself, `forge build --sizes` at each commit in separate worktrees:

| | `5ee4e36` (base) | `1d4f25e` | delta | branch stated |
|---|---|---|---|---|
| runtime | **21,570** | **21,757** | +187 | ✔ |
| runtime margin | **3,006** | **2,819** | −187 | ✔ |
| initcode | **23,213** | **23,400** | +187 | ✔ |

`test_MEASURE_2_launchGasAgainstTheUnhookedPortal`, run by me at both commits:

| | gas |
|---|---|
| **measured at `5ee4e36`, before any edit** | **2,451,577** — identical to the figure stated at `47cc189` |
| **measured at `1d4f25e`** | **2,452,831** |
| delta | **+1,254 (+0.0512%)** |

🔴 **The baseline claim is the one worth having checked, and it holds.** 2,451,577 reproduces exactly at
the branch base, so there was no undetected gas drift between `47cc189` and `5ee4e36`.

**The "worst case, and the only one that moved" reasoning is CONFIRMED at the source.** `test_MEASURE_2`
runs `_setMode(RewardMode.NONE, 0)` with allocation `[3000, 2000, 0, 5000]` — `dividendBps == 0`. The two
guards short-circuit on opposite conditions, so exactly one `rewardTracker()` staticcall is ever made: on a
dividend-bearing launch the first guard makes it and the second short-circuits (cost unchanged); on a
dividend-zero launch the first used to short-circuit making no call, and now the second makes it. The
measured path is the only one that could have moved.

---

## 7. Claim 7 — "verbatim": CONFIRMED mechanically

```
blob origin/arc-chain:contracts-ark/DEPLOY_V4.md   b540eddfe4ffd0f97b22c1eab2b8b834642c89ef
blob HEAD:contracts-ark/DEPLOY_V4.md               28eb2a391e8e8d5741942efd12a56a7dd504333b
git diff <arc-chain blob> <HEAD blob>              1 file changed, 85 insertions(+)
```

**Zero deletions and zero modified lines** — the file is byte-identical to mainline's outside one inserted
block. That is the mechanical proof, not a reading.

The inserted block is `## 2.1`, at line 119, **between §2 and §3**, so no existing section renumbers and
no cross-reference breaks. It contains verbatim the `require(treasuryBps == INTENDED_TREASURY_BPS, …)`
snippet, the refuse-don't-warn rule, the "a range check cannot distinguish an intended 3000 from a mistyped
one" argument, and the tie-back to the §6 read-back and the `65536 → 0` `uint16` truncation. **It says what
the commit claims it says.**

Section **8.1 exists** (line 640), so the Portal's natspec citation of "`DEPLOY_V4.md` section 8.1" now
resolves on this branch — which was the stated reason for bringing the file over, and it is satisfied.

---

## 8. Claim 8 and the gate: CONFIRMED

| | measured by me |
|---|---|
| fork suite at `5ee4e36` | **516 passed, 0 failed** (104 suites) |
| fork suite at `1d4f25e` | **522 passed, 0 failed** (104 suites) |
| the +6 | `test_F2d`, `test_F11`, `test_F11b`, `test_F11c`, `test_F11_control`, `test_D3b` — exactly six |
| `make verify` | **exit 0** |
| `make census` | **TOTAL VIOLATIONS: 0**, 14 contracts / 41 untested — **both pins unmoved** |
| `make test` | **576 passed, 0 failed** (39 suites) |

⚠️ **I could not reproduce the throttling the branch reports, and this is a difference worth recording.**
The branch says `-j 4` on a cold clone drew HTTP 429s from `rpc.arc-scan.org` and that it fell back to
`-j 2`. On this clone, cold for this branch, **`-j 4` completed 522/522 in 57 seconds with zero failures**,
and the base run 516/516 in 50 seconds. The hazard is real and the branch is right that a 429 is
indistinguishable from a red suite in the summary line — it just did not fire here.

⚠️ **The mutant runner is not wired into `make`.** `make verify` is `census test`, which is unit tests only;
`tools/hooked-line/prove-hooked-mutants.mjs` is invoked by nothing. Consistent with this repository's own
disclosure that it has no CI runner, and not introduced by this round — but it means the 45 mutants,
including the three added here, run only when a person types the command.

---

## 9. The frozen set — verified myself, at the source, which is stronger than bytecode

Rather than trust the branch's `prove-frozen-bytecode.sh`, I compared **git blob hashes for every file
under `contracts-ark/src`** — a source-identity check that cannot be fooled by a compiler or a build flag.

**Against `origin/arc-chain`** — all ten frozen contracts **IDENTICAL**: `ArgusV4Portal`,
`ArgusV4FeeLocker`, `ArgusV4LaunchToken`, `ArgusV4RewardTracker`, `ArgusV4LaunchConfig`, `ArgusTaxToken`,
`ArgusPortal`, `ArgusTaxProcessor`, `ArgusDividendTracker`, `ArgusFeeLocker`.

**Against the branch base `5ee4e36`, all 22 source files:**

```
**DIFFERENT**  contracts-ark/src/ArgusV4HookedPortal.sol
IDENTICAL      every other file, including ArgusV4TaxHook, ArgusV4HookedSplitter,
               ArgusV4HookedLocker and libraries/ArgusV4Liquidity.sol
```

**Exactly one source file moved.** `ArgusV4HookedSplitter.sol` was not touched, as instructed — and the
whole-tree diff is the seven files the commit names and nothing else.

---

## 10. Findings, in the order they should be acted on

| id | finding | where |
|---|---|---|
| **V-1** 🔴 | **`13,702 / 4,184 / 9,518` is wrong.** It measures a repeat transfer with already-dirty slots; the standalone cost is **37,919**, reproduced to the gas against `measure/stale-config-cost`. The instrument that produced it was never committed, so the figure is unreproducible from this repository — and it sits in natspec on a contract with no upgrade path. | `src/ArgusV4HookedPortal.sol:725-726`; `test/fork/AuditV4HookedPortal.t.sol:781-782` |
| **V-2** 🔴 | **"guaranteed will never be funded" is false.** `deposit`/`syncDeposit` are permissionless and are the funding model `DEPLOY_V4.md` §8.2 names; the refused shape pays a holder 499.499999 USDC, measured. Rewrite as *"a tracker the splitter will never fund"*, and document that `dividendBps = 1` preserves the externally-funded model. | `src/ArgusV4HookedPortal.sol:695-735` |
| **V-3** 🔴 | **The refusal costs 1,750,876 gas (71% of a launch) and returns a bare `InvalidConfig()` — the same four bytes as F-1, the guard for the opposite misconfiguration, which needs the opposite fix.** Not reported by the branch, and it is what makes the front-end pre-check mandatory. Consider a named error — the Portal already declares eighteen, and the Portal's OWN F-4 remediation (a repeated salt returning a bare library error) is the precedent for naming a condition rather than letting a bare error out. | `src/ArgusV4HookedPortal.sol:694` and `:738` (4 sites in the launch path, 8 more in the constructor) |
| **V-4** ⚠️ | **Stale `[1, 1000]`** in live test natspec, left by the commit that widened the bound. | `test/fork/AuditV4HookedPortal.t.sol:437` |
| **V-5** ⚠️ | "Two paths" is one predicate (`configOf[creator].mode != NONE`) with two populations. Reachability is unaffected; the `n = 2` framing is not. | report §2, `ArgusV4HookedPortal.sol:706-720` |
| **V-6** ⚠️ | The natspec says PATH B is `setConfig(QUOTE)`, the report says `IN_KIND`. Both reach it; the documents disagree. | `ArgusV4HookedPortal.sol:717` vs report §2 |
| **V-7** ⚠️ | **The `[1, 3000]` widening's stated mitigation does not exist.** No hooked-line deploy script exists on any branch, so typo coverage was reduced and nothing replaced it. | `DEPLOY_V4.md` §2.1 |
| **V-8** ⚠️ | **Whether the hooked line shares the hookless line's `ArgusV4LaunchConfig` is unrecorded**, and it decides the day-1 blast radius of the new refusal. | no deploy script; `ArgusV4LaunchToken.launchConfig` immutable |

**None of these requires a source change to the guard.** V-1, V-2, V-4, V-6 are corrections to text
that ships with the contract; V-3 is a judgement call the client should make before deploy; V-7 and V-8
are deploy-time decisions with no owner.

---

## 11. What I ran, so it can be re-run or disputed

- Worktrees at `5ee4e36` and `1d4f25e`, both removed at the end; `git worktree list` and
  `git status --short` clean on the verifying clone.
- **Instruments I wrote** (all removed; reproduced from this document if wanted):
  `VerifyMirrorReach.t.sol` (6 cases: 2 reachability narratives, a mode cross-check, 2 controls, the
  two-arm gas measurement), `VerifyGuardPremise.t.sol` (the refused shape funded and claimed),
  `VerifyRefusalCost.t.sol` (refusal gas and revert shape, with a positive control that the same launch
  succeeds once the config is cleared).
- **Every instrument I added carries a control that was shown to be able to fail.** The gas test asserts
  the recipient actually received the token and that the stranded arm is strictly more expensive; the
  refusal test asserts the same launch succeeds after `setConfig(NONE)`; the premise test asserts a
  no-config launch gets no tracker. The two mutants M-1/M-2 exist precisely to show the branch's own new
  tests can go red.
- **Mutants applied and reverted:** M-1 (mirror check removed), M-2 (control splitter unfunded — a test
  mutation), M-3 (`3_000` → `4_000`), M-4 (`== 0` clause dropped), plus the repository's own MP3/MP14/MP15/MP16
  through `prove-hooked-mutants.mjs`.
- **Fork gas is not live gas.** Every gas figure above is fork gas at pin 19,370,000; `ArcNativeUsdcShim`
  is value-honest against the real `0x3600` but diverges 2.67× on gas.
