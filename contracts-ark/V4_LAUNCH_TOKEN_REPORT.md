# The v4 launch token

## 🟡 GATE VERDICT, 16 SEPTEMBER: SHIP WITH ONE CAVEAT — THE DEPLOYMENT IS NOT WRITTEN DOWN

**This line replaces the verification's two caveats with what is true after the correction pass of
2026-09-06.** Caveat 2 — this report shipping uncorrected beside two documents saying it was wrong —
**is closed**: every sentence the audit, the remediation and the independent verification flagged is
corrected below, and the sweep that followed found **six more they had not**. Every correction is
marked 🔧 in place, so a reader can see what changed and why rather than being handed a quietly
different document.

**Caveat 1 stands and is the whole of the caveat.** There is no deploy script, preflight or runbook
anywhere in this repository for the three production contracts this branch adds, and they carry four
permanent setter-less constructor immutables. Two of them — `poolManager` and `quoteAsset` — are
**unchecked against the deployment they must match**, and a wrong `poolManager` is not a launch
failure: it launches cleanly, and it leaves the venue the Portal actually pools on an ordinary
shareholder in the reward denominator. A `poolManager` with no code at all also launches cleanly.
**Scoped, not closed, in `ARGUS_V4_LAUNCH_TOKEN_DEPLOY_GAP.md`, which is the document that decides
whether the September gate is met by code or by a runbook.**

**So: if the gate is _deliver the audited, remediated, corrected code_, it is MET. If it includes
_deploy_, it is NOT met, and the gap is not in the code.** Nothing found in the audit, the
remediation, the verification or this correction pass is a money defect in the shipped contracts on
the intended deployment.

**Suite at the correcting commit:** unit **548**, fork **380**, **928 green, 0 failed**. The counts
in §10 and §14 below are this report's ORIGINAL branch's and are corrected there.

---

**Branch** `feat/v4-launch-token`, from `origin/arc-chain` at **`1bee81a65b7f3d8ca6aadff7f7df3a84475c7014`**
("Arc tokens: a ground, a venue badge, and the address only where it matters", 2026-09-05 20:27:50 -0400),
confirmed by `git rev-parse` before branching rather than taken from a note.

**Chain** Arc mainnet, chain id **5042**, read live from `eth_chainId`.
**Fork pin** block **19,370,000**, hash `0x1318924bb5473a04c262c2080a8d135122af7dde365c79316285d2d5143cbe68`,
timestamp 1788652566. Every fork test runs `--threads 1`.

**What was built.** `src/ArgusV4LaunchToken.sol` — the production `tokenImpl` for `ArgusV4Portal`,
which until now did not exist. Beside it `src/ArgusV4RewardTracker.sol` (holder rewards, both payout
modes) and `src/ArgusV4LaunchConfig.sol` (the per-launch reward flag). `ArgusV4Portal.sol` and
`ArgusV4FeeLocker.sol` are **untouched**; so are the v3 contracts; so is
`test/utils/ArgusV4LaunchTokenMock.sol`.

---

## 0. The headline, and it does not outrun its body

The token is built, it launches through the real Portal against the live Arc v4 stack in both pool
orientations, and the reward mechanism works in both payout modes. **The reward stream has no
protocol funding source on this launch line, and that is a consequence of two frozen contracts
rather than a gap in this token.** §5 measures it. Nothing here is deployed.

---

## 1. The token seam: three binding requirements, quoted and satisfied

The Portal's seam natspec is at `src/ArgusV4Portal.sol:66-138`. Its selector claim was recomputed
rather than trusted: `cast sig "initialize(string,string,string,uint256,address,address,address,address[])"`
= **`0xc4ee371e`**, and `forge inspect ArgusV4LaunchToken methods` reports the new token's
`initialize` at the same four bytes. `ArgusTaxToken.initialize` is `0x0ed7a44f` — genuinely
unrelated, as the natspec says.

### R1 — mint exactly `totalSupply`, in `initialize`

> `:90-92` — "THREE binding requirements on any `tokenImpl` follow… it must mint EXACTLY
> `totalSupply` and no more, in `initialize`"

`ArgusV4LaunchToken.initialize` ends with a single `_mint(supplyRecipient, totalSupply_)`. There is
no other `_mint` in the file. Held by `test_R1_exactSupplyIsMinted` and `test_H1_noHiddenPremint`,
which sums every address the launch could have credited and asserts it equals `totalSupply()`.

### R2 — do not inflate during the mint

> `:92` — "it must not inflate during the mint"

The stronger form is what shipped: **there is no mint entry point on the ABI at all.**
`test_H2_noMintEntryPointExists` probes six spellings (`mint(address,uint256)`, `mint(uint256)`,
`_mint`, `issue`, `burn`, `burnFrom`) from three callers — creator, portal, stranger — and counts
successful calls, with `logo()` as the positive control in the same run so a zero is an absence and
not a broken probe. Result: **0 reachable, control answers.** `test_R2` re-reads `totalSupply()`
across a full Portal launch.

This is the part the Portal explicitly says its anchor cannot check (`:97-111`, `:803-825`): a
`tokenImpl` that reports the asked-for number while crediting ten times more launches cleanly. That
is a property of the implementation, so it is answered here. Mutant `T5-hidden-premint-to-owner`
reproduces exactly that shape and is **killed** by `test_H1`.

### R3 — `0x…dEaD` is an ordinary holder

> `:92-95` — "IT MUST NOT TREAT `0x...dEaD` AS A BURN ADDRESS, because the residue burn runs before
> the anchor and a `totalSupply()` that drops there fails the equality on EVERY launch"

DEAD is not special anywhere in the file. `test_R3_deadIsAnOrdinaryHolder` transfers to it and
asserts `totalSupply()` does not move.

**Reproduced on the real Portal at this pin:** `test_L2_theAnchorHoldsOnARealLaunch` measures the
residue actually burned at **254,169,568 wei** out of 1e27 — the same figure the Portal's natspec
cites (`:798-799`), independently reproduced at a different block. The other orientation burns
250,239,775.

> 🔧 **CORRECTED. This sentence used to call 254,169,568 "the largest measured residue" and present
> the reproduction as evidence of a property. It is one point in the launch envelope.** Re-measured
> here by `test_F6_theResidueIsNotAPropertyOfTheMechanism` on the same supply, same pin, at a second
> opening FDV: **254,169,568 wei at FDV 2,500e6 and 54,672,626 wei at FDV 50,000e6 — 4.648× smaller.**
> The reproduction is real and exact; the framing implied a robustness the number does not have.
> **What actually generalises, and what R3 needs, is that the residue goes to `DEAD` and
> `totalSupply()` does not fall — and that holds at both FDVs.**

### The decision about `mainPool`, and the hazard note

> `:80-81` — "`setMainPool(address)` takes a v3 POOL ADDRESS, and under v4 every pool lives inside
> one singleton and has no address to pass (C-11)."

**`mainPool` becomes nothing.** This token has no `setMainPool` and no `mainPool`. The venue is a
constructor immutable (`poolManager`), known before any launch exists, and it is passed to the
tracker at initialize. That deletes the v3 line's lazy `mainPool` discovery from the transfer path
entirely — the ~113k one-time share update `ArgusTaxToken.SHARE_SYNC_GAS` had to be sized to
survive does not exist here, which is why `SHARE_SYNC_GAS` is 120,000 rather than 200,000.

> `:123-126` — "`extraExempt` is carried… the locker receives the token side of the LP fees straight
> out of the PoolManager, which a tax token would read as a buy."

**Checked in both directions, on the live chain.**

- `test_W2_aTaxTokenWouldSkimTheFeeReceipt` — the hazard is **real**. A tax-shaped token skims
  50e18 of a 1,000e18 fee receipt (500 bps, exactly its buy tax) when the recipient is not exempt.
  The control uses the address the Portal *actually* exempted — read from `p.launches(t)`, not
  invented — and the jar does not move.
- `test_W1_theLockerFeeReceiptIsNotTreatedAsATrade` — for this token it is **vacuous**, and the
  proof is arithmetic rather than assertion: a real harvest paid the locker
  **4,614,560,798,511,238,750,116,011** token-side wei and **exactly that number** reached DEAD.
  Nothing was skimmed in between, the locker's reward share is 0, and `totalSupply()` is unchanged.

**A finding that falls out of R3 + the locker.** `ArgusV4FeeLocker._burnTokenSide` says burning
"makes the token side deflationary" (`:593`). Under R3 that cannot reduce `totalSupply()` — a token
that burned on transfer to DEAD would fail every launch. So the sentence is true of *circulating*
supply and false of `totalSupply()`. It matters here: a reward denominator built on `totalSupply()`
would drift as DEAD accumulates. This tracker's denominator is `totalShares`, and DEAD is excluded.

### One false citation in the seam natspec

`:77` cites `src/ArgusTaxToken.sol:174` for the `InitParams` initializer. **`initialize` is at line
195 and has been at 195 in every commit that has ever touched `ArgusV4Portal.sol`** (checked across
all three: `79cc8aa`, `02d527e`, `ed0d506`). Line 174 is a natspec line for `event DispatchFailed`.
The substantive claim — different arity, different selector — is correct and independently
verified. Only the line number is wrong. Not fixed, because the Portal is frozen; reported.

---

## 2. No transfer tax — reproduced on this pin, with a positive control

`test_A1_aTransferTaxCannotSurviveV4Settlement`. One tax-shaped token, one swap size, **one boolean
apart** — a single `V4DualSwapper` that settles output either as an ERC-20 `take` or as an ERC-6909
`mint`, so a difference in result is attributable to settlement and nothing else.

| | tax jar | buyer receives |
|---|---|---|
| **control** — ERC-20 settled | 47,613,785,543,547,083,746,309,326 | 904,661,925,327,394,591,179,877,209 (ERC-20) |
| **subject** — 6909 claim settled | **0** | 952,275,710,870,941,674,926,186,535 (claim) |

The control fires, so the empty jar is a finding and not a silence. And the arithmetic closes to the
wei: 904,661,925,327,394,591,179,877,209 + 47,613,785,543,547,083,746,309,326 =
952,275,710,870,941,674,926,186,535. **The claim buyer receives exactly what the ERC-20 buyer
received plus the tax the ERC-20 buyer paid.** The tax is not reduced, it is bypassed — `_update`
never runs.

`test_A2` then shows the production token skims nothing on either path: the buyer's balance equals
the pool's credited delta exactly, and the token contract holds nothing.

**Does anything here foreclose the hooked line?** No, and three things are deliberate so that it
does not:

1. The token has **no hook awareness at all** — no `beforeSwap`, no permission bits, no hook address.
   A hooked launch line ships its own Portal and locker, and a hook taxes at the venue, not in
   `_update`. Nothing in this token would have to be removed for that.
2. The venue is an **immutable, not a constant**. A hooked line's tracker excludes the same
   PoolManager; if a future venue differs, it is a constructor argument.
3. The reward tracker is bound to the token, not to a pool or a fee tier, and is funded through a
   permissionless `deposit`/`syncDeposit`. A hook that collects fees can fund it with no change here.

What the hooked line would still need, and this token does not provide: a hook contract with a mined
address, a Portal that mints hooked positions, and a locker that accepts them — `ArgusV4FeeLocker`
refuses hooked pools (`HookedPoolNotSupported`) and `ArgusV4Portal` asserts `HOOKS == address(0)` at
construction *and* per launch.

---

## 3. Holder rewards, and how a frozen seam carries a per-launch flag

`ArgusDividendTracker` was read rather than assumed. Measured facts:

- **It is an EIP-1167 clone target, cloned per launch** — `ArgusPortal.sol:489`,
  `Clones.clone(trackerImpl)`, and only when `dividendBps > 0`.
- **A token binds by being `token`**: `setShare` opens with
  `if (msg.sender != token) revert OnlyToken()`, and the tracker discovers the pool lazily by
  calling `_syncPool()` from inside `setShare`, which staticcalls `token.mainPool()`.
- **Every payout is a native `.call{value:}`.** It moves no ERC-20 anywhere — the only `IERC20` use
  in the file is a `totalSupply` staticcall. **In-kind payout is therefore not expressible in it**,
  which is why a new tracker exists rather than a reuse.

### The exclusion write paths — the prompt's claim, corrected

The brief says exclusions are "set once at initialize plus one lazily-discovered pool with no setter
anywhere". Measured: **there are three write paths, not two.** `initialize` writes five, `_syncPool`
writes the pool, and **`reclaimStranded` writes a third** — via `_exclude`, permanently excluding a
holder proven unpayable twice, 30 days apart. There is no setter and no un-exclude; that part is
exact.

> 🔧 **CORRECTED — FIVE STALE LINE NUMBERS REMOVED FROM THIS SECTION, AND THEY WERE NOT ON ANYONE'S
> LIST.** The audit flagged the two citations into `ArgusDividendTracker.sol` in §9. A sweep of every
> line-number citation in this report found that **every other citation into that file was wrong
> too**: `:276` for `setShare`'s `onlyToken` (really `:450`), `:345-359` for the lazy pool discovery
> (`_syncPool` is at `:519`), `:261-265` for `initialize`'s five exclusion writes (`initialize` is at
> `:424`, the writes at `:435-439`), `:357` for the pool write, and `:757` for `reclaimStranded`
> (which is at `:929`; `:757` is `withdrawDividends`). Six citations, six wrong, one flagged.
> **Every one of the underlying claims re-verified and holds** — only the numbers were wrong.
> They are removed rather than updated, per the rule F-4 case 1 established: this branch does not own
> that file, the merge takes its version silently, and a number is what expires. The property is
> stated instead, and `RemediateNatspec.test_R3` now enforces the absence of line-number citations
> universally rather than as a four-string blacklist.

**Does this design repeat it?** The no-setter discipline, yes, deliberately — a permissioned
exclusion setter is the funnel `MAX_MINIMUM_SHARE_BPS` exists to bound, handed an owner, and this
line has no owner. **The defect it caused, no** — and the reason is the v4 singleton:

> Under v3, "a rival pool at another fee tier is permanently a shareholder that never claims" is
> reachable because each pool is its own address. Under v4 every pool's inventory sits inside the one
> excluded PoolManager, so the class is structurally unreachable.

> 🔧 **CORRECTED — "the one excluded PoolManager" carries a condition this sentence dropped, and the
> condition is not satisfied by the chain.** The tracker excludes exactly ONE venue, and that venue is
> the launch token's own `poolManager` constructor immutable. It is structurally unreachable **only
> for pools on the venue that immutable names.** Measured on Arc 5042 by this correction pass, with no
> address filter: there are **three distinct ERC-6909 `Transfer` emitters and four distinct v4
> `Initialize` emitters** on the chain, and `0x5c72fbe6dbbbc4fd8f98d754db8720feb7a83fa8` carries
> **exactly 24,009 bytes — the canonical PoolManager's runtime size — with a different bytecode
> hash** (`0xbd3881180b547f5f…` vs `0x6af3562934e317d2…`, re-read live here). **A launch token wired
> to the second venue excludes the second venue and leaves the canonical PoolManager an ordinary
> shareholder in the denominator.** That is not a defect in this token — it is a deployment
> parameter nothing checks, and it is why `ARGUS_V4_LAUNCH_TOKEN_DEPLOY_GAP.md` exists. The v3-pool
> residual below is real; a **second v4 PoolManager is the nearer neighbour and was named nowhere.**

`test_X3_aRivalV4PoolCannotDiluteTheDenominator` opens a genuine second pool on the same token at
fee 3000 / spacing 60 on the live PoolManager, seeds it, and shows nothing new enters the
denominator. **The residual, stated because it is not zero:** a *v3* pool for this token would be a
separate address and *would* be an unexcluded shareholder, permanently. There is no mechanism
against that and no setter to add one.

### The per-launch flag

The seam is frozen and carries no config slot. Three options were considered; two rejected in
writing (`ArgusV4LaunchConfig`'s header):

1. **A post-launch owner setter** — rejected. The token is tradeable the instant `launch` returns,
   so the mode would be at its default for a real window.
2. **One `tokenImpl` per mode** — rejected. `tokenImpl` is a Portal constructor immutable, so a
   second mode means a second Portal, two launch indexes and two addresses, to express one flag.
3. **A pre-launch registry, keyed by the creator** — shipped. The creator writes their config before
   launching; the token reads it during `initialize` and copies it into its own storage. **No window
   exists at all**, because the config is fixed before the token does.

The key is `msg.sender` at write and `owner` at read, and `ArgusV4Portal._deployParts:641` passes
its own `msg.sender` as `owner` — so a config written by A can only be read by a launch A signed.
`test_F4_configIsKeyedToTheLaunchSigner` and mutant `C1-config-keyed-on-tx-origin` (killed) hold it.
An unwritten config is `RewardMode.NONE` by construction, pinned by `test_F2` so a member added at
enum position zero cannot silently change what an absent config means.

**One flag, one code path.** `RewardMode` resolves to exactly one stored address:

```solidity
address payoutAsset = m == RewardMode.IN_KIND ? address(this) : quoteAsset;
```

Nothing else in the tracker branches on the mode except `receive()`. Mutant
`T7-in-kind-pays-the-quote-asset` collapses that ternary and is killed.

**Reflections compound and inherit the exclusion**, both measured:
`test_K1_inKindCompounds` shows an in-kind payout raising the recipient's share with no further
transfer (the payout *is* a token transfer, so `_update` → `setShare` runs);
`test_K2_inKindInheritsTheExclusion` shows the venue, the locker and DEAD accruing nothing.

---

## 4. The exclusion problem: an excluded holder, constructed and then restored

**Count the instances first.** ERC-6909 claim activity on Arc, swept over the PoolManager's whole
life — deployment block 1,948,056 (bisected, confirming the Portal's own figure exactly) to the pin,
1,743 `eth_getLogs` ranges of 10,000, no sampling:

| | count |
|---|---|
| ERC-6909 `Transfer` events | **575** |
| …of which mints (`from == 0`) | 556 |
| …of which burns (`to == 0`) | 19 |
| **peer-to-peer** (`from != 0 && to != 0`) | **0** |
| distinct claim recipients **excluding `address(0)`** | **12** |
| distinct currency ids | 8 (including `0x3600` itself) |
| **positive control** — v4 `Initialize`, same sweep, same instrument | **280** |

The control fires (280, against the Portal's 270 counted over a window ending 202,447 blocks
earlier — consistent). So **claim-holding on Arc is n = 12, not n = 0**: this exclusion has real
subjects.

> 🔧 **CORRECTED, 13 → 12.** The thirteenth recipient is `address(0)`, the burn sink, and there are
> **19 burns**, so it is certainly present as a `to`. A burn sink is not a claim holder. Re-derived
> **three independent times** — by the audit, by the remediation's separately written census, and by
> this correction pass re-running that census end to end over all 1,743 ranges — with every other
> figure agreeing to the unit, so the two instruments agree and the difference was one definitional
> choice. **And a second measurement the original report did not make: there have been ZERO
> peer-to-peer claim transfers, ever** — all 575 events are mints or burns, with the classifier's
> peer-to-peer branch shown firing on a synthetic log in the same run, so the zero is a measurement
> and not a silence. **A claim on Arc has never once moved between addresses**, which makes this
> exclusion's practical bite smaller than the raw count suggests.

### X1 — the cost, in money

`test_X1_aClaimHolderIsExcluded`. Two buyers, same pool, differing only in settlement:

```
ordinary holder ERC-20 balance : 888,659,730,034,543,613,590,732,057
claim holder    CLAIM balance  :  52,388,269,136,691,847,143,266,528
claim holder    ERC-20 balance : 0
reward to ordinary holder      : 999,999,999      (of a 1,000e6 deposit)
reward to claim holder         : 0
```

The claim holder's tokens are inside the PoolManager, which is excluded, so **nobody earns on that
position at all** — it is not redistributed to the venue, it is simply outside the denominator, and
the whole deposit goes to the holder who settled the other way.

### X2 — redemption restores it

`test_X2_redemptionRestoresTheShare` drives a real `burn` + `take` against the live PoolManager.
The `take` is an ordinary ERC-20 transfer out of the PoolManager, so it runs `_update` and
`setShare` like any other receipt — **there is no special case anywhere in the token or the tracker
for this.**

```
share after redemption : 52,388,269,136,691,847,143,266,528   (== the claim burned)
reward to restored holder : 55,670,134
reward to ordinary holder : 944,329,865
```

Proportional to shares to within 1e-4 relative. **The cost redemption does not undo:** rewards
deposited while the holder was excluded are gone for good — redemption is forward-only, and the test
asserts it.

*An assertion of mine was wrong first here.* The first version asserted the two holders' payouts
were roughly equal and went red at 94%. They are not equal and never were: the two buys were the
same size *in quote*, and the first moved the price far up a single-sided launch curve, so the
second bought 17× fewer tokens. The invariant is proportionality to shares, not equality, and that
is what is asserted now.

---

## 5. 🔴 Where the reward stream comes from — the finding

**On the hookless v4 line, no protocol mechanism funds holder rewards.** This is not a gap in the
token; it is a consequence of two frozen contracts:

- there is no transfer tax and there cannot be one (§2);
- `ArgusV4FeeLocker.collect()` splits the **quote** side between `treasury` and `creator`
  (`:556-566`) and **burns** the token side to DEAD (`:618-633`). Neither destination is a tracker,
  and the locker is immutable.

Measured, not reasoned — `test_Y1_theLockerDoesNotFundRewards`:

```
treasury received : 90,000,000,000,000,000,000   (30%, lockerTreasuryBps 3000)
creator  received : 210,000,000,000,000,000,000  (70%)
tracker  received : 0
```

So the plumbing is complete and correct and nothing automatically fills it. **Two funding paths do
exist, and both are measured:**

**(a) Permissionless — needs no new contract.** `deposit()` and `syncDeposit()` are unrestricted, and
on Arc a plain native send credits the quote balance with no ERC-20 call at all, which is why
`syncDeposit` is mandatory rather than convenient. `test_Y3_anybodyCanFundRewards`: a stranger sends
500e6 and a holder can take it.

> 🔧 **CORRECTED — THE FUNDING BRIEF HAS A CONSTRAINT THIS SECTION OMITTED, AND IT IS EXPLOITABLE.**
> Both options as written pre-position value and then sync it in a **separate call**, and
> `syncDeposit` is permissionless. **Whoever calls it decides the share set the deposit settles
> against**, so a raider who buys in between the transfer and the sync takes a pro-rata slice of a
> deposit that was already sitting in the contract when they arrived. The remediation priced it: with
> a 1% pool fee a round trip costs 2% before impact, the share fraction cancels out of the arithmetic,
> and **a pre-positioned deposit exceeding roughly 2% of FDV is profitable to raid at any position
> size.** (The cost side is a model over a pool fee plus impact, not a measured profit — the gain side
> is exact.)
>
> **The fix costs nothing and it is not new machinery: fund through `deposit()`, never by a plain
> transfer followed by `syncDeposit()`.** `deposit()` pulls and distributes in the SAME call, so no
> window exists — measured: a raider positioning after a `deposit()` takes **0** and the honest holder
> takes the full 1,000e6. A production router must `approve` + `deposit` in one transaction. The
> deposit transaction itself remains sandwichable in the mempool; that is a race, not a standing
> invitation. **`syncDeposit` cannot simply be removed**, for a chain reason rather than a design one:
> on Arc a plain ERC-20 transfer of the quote asset moves the balance below the EVM with no call to
> the recipient, so the tracker cannot observe arrival. **The exposure is not removable by making the
> contract cleverer — only by not using that funding path.**

**(b) A creator-side router — the whole path, end to end.**
`ArgusV4Portal._deployParts` passes its own `msg.sender` as **both** the token's `owner` and the
locker's `creator` (`:622`, `:641`), so a contract that calls `launch` receives the creator side of
every fee harvest for the life of the launch. `test_Y2_aCreatorSideRouterCanFundRewardsEndToEnd`
drives swap → LP fee → locker → router → tracker → holder:

```
LP fee -> router (creator side, native18) : 210,000,000,000,000,000,000
router -> tracker (usdc6)                 : 210,000,000
tracker -> holder (usdc6)                 : 209,999,999
```

**The router is deliberately NOT shipped.** It is a test harness. A production version takes custody
of a real revenue stream and is its own audit surface; building one quietly inside this task would
be scope this brief did not ask for. The mechanism is proven and the decision is the client's.

**This is the top open question for the client**: rewards on the hookless line are fundable but not
self-funding. Options are (a) accept discretionary funding, (b) commission the creator-side router, or
(c) carry rewards on the hooked line only.

---

## 6. Decimals: parameterised by having no constant at all

**Standing rule applied:** nothing new hardcodes an 18-decimal quote or the string `WETH`.
Verified: `grep -c WETH` over the three new sources is **0**.

The stronger property shipped instead of parameterisation. The accumulator, `pending`, the bank and
every event are denominated in **the payout asset's own units**. There is no `1e12`, no `SCALE`, no
`toNative18` and no 18-decimal assumption on the reward path — the contract is **decimals-agnostic
by construction**, which beats a parameter because a parameter can be threaded wrongly and an absent
constant cannot. `decimals()` is still read once at `initialize` and recorded, so an asset that
cannot answer is refused at launch rather than surfacing later.

**The test that fails if it is hardcoded** — `test_D1_quoteDecimalsAreNotAssumed` runs the identical
distribution against a 6-decimal and an 18-decimal payout asset:

```
6dp  paid : 499,999,999
18dp paid : 499,999,999,999,999,999,999
```

Each is half the deposit in that asset's own units, less one unit of the accumulator's deliberate
truncation. **Report the margin, not just the score:** the two runs differ by a relative delta of
**2e-7**; the defect being screened for is a factor of **1e12**, i.e. a relative delta of ~1e12. The
threshold sits at **1e-5** — five orders of magnitude above the honest residual and seventeen below
the defect.

Mutant `R12-hardcoded-1e12-scale` introduces a 1e12 scale defect and is **killed** by three tests.
`R6` (ceiling removed) and `R7` (unreadable decimals defaulted to 18) are killed by `test_D3` and
`test_D2`, each of which carries a control just inside the boundary.

> 🔧 **CORRECTED — THE MARGIN ABOVE IS SOUND AND IT IS NOT WHAT KILLS `R12`.** This section offered
> D1's margin analysis as the evidence for the kill. Re-measured here by applying R12 transiently to
> the shipped source and running D1 alone:
>
> ```
> [FAIL: panic: arithmetic underflow or overflow (0x11)] test_D1_quoteDecimalsAreNotAssumed()
> ```
>
> **D1 dies by overflow, before any comparison happens.** R12 scales the ACCUMULATOR
> (`accPerShareX128 += ((total * 1e12) << 128) / shares`), and `(total * 1e12) << 128` overflows
> `uint256` — so the carefully computed 1e-5 threshold is never reached. **The kill is real; the
> mechanism described was not the mechanism operating.** The margin is exercised by a scale defect on
> the PAYOUT side, which divides and therefore cannot overflow; the audit built exactly that mutant
> (`F2-scale-defect-on-the-payout-side-that-cannot-overflow`) and D1 then fails on the number, not on
> a panic. **That mutant is still missing from `tools/v4-token/mutate.mjs`, whose scale mutants are
> all on the accumulator** — a named gap, not a defect. Same shape as `R1` one section below: a
> single-line mutation cannot distinguish two layers, and the report credited the wrong one.

**And the quote asset is 6 decimals, asserted live:** `test_L0` reads `decimals()` off
`0x3600…0000` on the fork and asserts 6.

---

## 7. Mutation table

`node tools/v4-token/mutate.mjs`. Baseline gate green at 42 tests across 2 suites before anything is
mutated. The harness inherits `tools/v4-portal/mutate.mjs`'s refuse-if-`.mutbak`-exists guard —
a killed run otherwise leaves a mutant in the tree and a second run would overwrite the good backup
with it.

**KILLED 24 · SURVIVED 1 (expected) · NOT_APPLIED 0 · of 25.** No unexpected verdicts.

| id | status | killed by |
|---|---|---|
| `T1-update-order-inverted` | KILLED | `test_A3`, `test_A4` |
| `T2-no-try-catch-on-setShare` | KILLED | `test_G2_aRevertingTrackerCannotBrickATransfer` |
| `T3-sender-share-not-updated` | KILLED | `test_G2` |
| `T4-recipient-share-not-updated` | KILLED | `test_A3`, `test_A4` |
| `T5-hidden-premint-to-owner` | KILLED | `test_H1_noHiddenPremint` |
| `T6-portal-not-exempt` | KILLED | `test_E4_theTwoExclusionSetsAgree` |
| `T7-in-kind-pays-the-quote-asset` | KILLED | `test_F3`, `test_K1_inKindCompounds` |
| `T8-initialize-is-not-one-shot` | KILLED | `test_S2`, `test_S3` |
| `T9-venue-not-exempt-on-the-token` | KILLED | `test_S4`, `test_E4` |
| **`R1-pending-zeroed-after-the-transfer`** | **SURVIVED (expected)** | — see below |
| `R1b-compound-no-settle-and-pending-zeroed-late` | KILLED | `test_K5_inKindPayoutCannotDoubleCredit` |
| `R2-stranded-marker-not-cleared-on-payment` | KILLED | `test_P4_aPaidHolderGetsAFreshGraceWindow` |
| `R3-settle-against-the-argument` | KILLED | `test_A3_aDepositSettlesAtTheShareHeldWhenItLanded` |
| `R4-venue-not-excluded` | KILLED | `test_E1_venueIsExcludedFromTheStart` |
| `R5-native-accepted-in-every-mode` | KILLED | `test_N1` |
| `R6-decimals-ceiling-removed` | KILLED | `test_D3_over18DecimalsIsRefused` |
| `R7-unreadable-decimals-defaulted` | KILLED | `test_D2_unreadableDecimalsAreRefused` |
| `R8-deposit-burnt-instead-of-banked` | KILLED | `test_E2` |
| `R9-accounted-balance-not-debited` | KILLED | `test_K5`, `test_K6` |
| `R10-sync-counts-the-whole-balance` | KILLED | `test_A4_syncDepositCountsOnlyTheUnaccountedDelta` |
| `R11-exclude-after-the-fold` | KILLED | `test_P5` |
| `R12-hardcoded-1e12-scale` | KILLED | `test_D1`, `test_A3`, `test_A4` — 🔧 **but D1 dies on an OVERFLOW PANIC, not on its margin; see §6** |
| `R13-false-return-treated-as-success` | KILLED | `test_P4`, `test_P5`, `test_P7` |
| `R14-failed-payout-reverts` | KILLED | `test_P7_aFailedPayoutParks` |
| `C1-config-keyed-on-tx-origin` | KILLED | `test_A3`, `test_A4` |

### The survivor, and the sentence it falsified

`R1` moves the zeroing of `pending` to after the transfer — the in-kind reentrancy trap. **It
survives the whole suite**, and my natspec had already asserted it would go red. That sentence was
wrong and has been rewritten.

What actually makes the path safe is the `_settle` at the *top* of `_payOrPark`: it advances
`_debtX128[user]` to `accPerShareX128`, so the reentrant `_settle` returns on its first line no
matter where `pending` was zeroed. Zeroing first is genuine depth — the layer that would still hold
if the settle were removed — but it is not the thing doing the work today, and a single-line
mutation cannot see through the two. `R1b` removes **both** and is killed by
`test_K5_inKindPayoutCannotDoubleCredit`, which is how the stack is measured. Same shape as
`ArgusV4Portal`'s D-5, where M6 and M7 survive and the compound M20 is the real instrument.

R1 stays in the harness marked `expectSurvive`, so if a future change ever makes it killable that
shows up as **UNEXPECTED** rather than as a silently improved score.

### Two survivors that were real test gaps

`R3` and `R10` survived the first sweep. Neither was depth — both were **missing tests**, and the
missing tests were written rather than the mutants excused:

- `R3` (settle after the share update) survived because no test had a deposit land *between* two
  share changes for the same holder — the only shape that distinguishes settling at the old share
  from the new one. `test_A3_aDepositSettlesAtTheShareHeldWhenItLanded` now does, in both
  directions.
- `R10` (sync counts the whole balance) survived because every existing sync ran against an
  `accountedBalance` of zero, where the delta and the balance are the same number.
  `test_A4_syncDepositCountsOnlyTheUnaccountedDelta` funds the tracker first, so they differ.

---

## 8. A bug the tests found, not review

The first draft carried a `PAYOUT_GAS_STIPEND` of 60,000, ported from `ArgusDividendTracker` along
with its (correct, for v3) reasoning about hostile recipients eating a keeper's gas.

**It was wrong twice.**

1. **The threat class does not exist here.** An ERC-20 `transfer` calls no recipient hook — no
   `receive`, no fallback, nothing. A recipient cannot spend the caller's gas, return data, or
   refuse. The only code a payout runs is the payout asset's, and that address is fixed at
   `initialize`. `test_P8_anErc20PayoutRunsNoRecipientCode` pays a contract whose every entry point
   reverts, with a positive control first confirming it really does refuse a bare call.
2. **At 60,000 it was below the cost of an in-kind payout**, which transfers the token and therefore
   runs two `SHARE_SYNC_GAS`-bounded share updates inside the payout. **Every batched `IN_KIND`
   payout would have failed and parked** — the batch reporting zero paid and the tokens never
   moving. Found by `test_K8_distributeWorksInKind` going red.

The stipend was deleted, on the precedent of the Portal's own D-5: a guard that can refuse nothing
is furniture. What is given up is named — there is no per-holder gas bound inside `distribute`, so
`MAX_BATCH` is a ceiling and not a safe default.

> 🔧 **CORRECTED — THIS DELETION IS `P-5`, THE FIFTH DELIBERATE DEPARTURE, AND THIS REPORT NEVER SAID
> SO.** `grep -c "P-5"` over the original text returned **0**. The tracker's header said the port had
> "FOUR DELIBERATE DEPARTURES… each is named so a reviewer can check the list against the code", and
> the code declared five — P-5 being declared forty lines below the block holding P-1…P-4, and
> cross-referenced three more times. **The one number in a sentence inviting a reviewer to check the
> list was the number that did not match, and the departure it hid is the one that DELETED A GUARD.**
> This report discussed that deletion across §7 and §8 and never noticed. The header now reads
> **FIVE**, and `RemediateNatspec.test_R1` counts the `P-N` declarations against the header's spelled
> numeral and fails **in either direction** — so the count is now enforced rather than asserted.

**Measured per-holder cost, for keeper sizing — and the batch size is part of the measurement:**

| harness | batch | `IN_KIND` per holder | `QUOTE` per holder | 200 holders (`QUOTE`) | vs Arc's 30M limit |
|---|---|---|---|---|---|
| this report's (`test_K8`/`test_K9`) | **2 holders** | 71,823 | 88,665 | 17.7M | fits, ~41% headroom |
| the audit's (`test_B2`/`test_B2b`) | **20 holders** | **61,115** | **77,957** | 15.6M | fits, ~48% headroom |

> 🔧 **CORRECTED — 71,826 WAS STATED AS A FACT AND IT IS A HARNESS OUTPUT.** Both rows were
> re-measured on this machine at the correcting commit; both sit 3 gas per holder below the figures
> published before the remediation moved three statements, which is the expected drift and is why the
> table now names the harness. **The 17.5% spread is not two instruments disagreeing — it is batch
> size:** per-holder cost falls as the fixed per-call overhead amortises across a larger batch, so
> a 2-holder batch is the most expensive per holder and the least representative of a keeper's run.
>
> 🔴 **REPORT THE MARGIN, NOT JUST THE SCORE, AND THE MARGIN IS THIN.** Reason 2 of the deletion below
> turns on `IN_KIND` exceeding 60,000. At the 20-holder rate it does so by **1,115 gas — 1.86%.** A
> slightly cheaper batch shape and reason 2 inverts. **Reason 1 — that an ERC-20 payout runs no
> recipient code at all — is what carries the deletion; reason 2 is a single-harness observation and
> should not be read as a property.** `MAX_BATCH = 200` remains a ceiling on batch SIZE, not on cost.

**And `SHARE_SYNC_GAS`, sized against measurement:** one first-time-holder `setShare` costs
**30,838** gas. The cap is 120,000 — **3.89× headroom**. `test_G1` asserts it rather than trusting
the comment.

---

## 9. The ported defect, fixed

`ARC_V4_NOTES.md` §4 blocked this port on a finding: `strandedSince` is cleared **only** inside
`reclaimStranded`, so a holder paid in full through any other route keeps a live marker and loses
its whole grace window — the next failure redistributes immediately instead of starting a fresh
month.

**That was true of `src/ArgusDividendTracker.sol` when this branch was cut. It is not true now.**

> 🔧 **CORRECTED, AND THIS IS THE MOST CONSEQUENTIAL CORRECTION IN THE DOCUMENT: THE ORIGINAL
> SENTENCE TOLD THE CLIENT THAT A LIVE, AUDITED, SHIPPED SIBLING CONTRACT STILL CARRIES A MONEY
> DEFECT. IT DOES NOT.** The text read: *"Verified still live in `src/ArgusDividendTracker.sol` at
> this commit. The only writes are `:724` (clear, inside `reclaimStranded`) and `:737` (set) …
> The v3 contract is not changed by this work and **still carries it**."*
>
> **Every clause of that is now false, and it was already false the moment this branch merged.**
> `iRedFox/ArgusPad#6` (merged as `9e803d8`) remediated the defect on `arc-chain` and moved the lines
> that named it. Re-measured on the shipping tree: `:724` is **blank**, `:737` is **a comment**, the
> clear is at `:599` inside `_clearStranded` and the set at `:988`, and `_clearStranded` now has
> **five call sites** — `withdrawDividends` among them — so a holder paid through any route has the
> marker cleared. **The v3 contract is remediated.**
>
> **Git could never have flagged this**, which is the whole lesson: this branch does not touch that
> file, so the merge takes `arc-chain`'s version silently and a documentation claim about it rots
> with no diff anywhere. The line numbers are not corrected to `:599`/`:988` — they are **removed**,
> because they will move again, and `RemediateNatspec.test_R3` now fails the build if any
> line-number citation reappears in the tracker source.
>
> **What survives, and it is the part that mattered:** the defect was real at the time it was found,
> it is the reason this tracker was built differently, and the fix in the new tracker stands on its
> own evidence below. Nothing about the v4 line changes.

Fixed in the new tracker: every path that moves value calls `_clearStranded`.
`test_P4_aPaidHolderGetsAFreshGraceWindow` drives probe-fail → recover → paid → fail again a year
later, and asserts the first later failure only *probes*. `test_P5` is its positive control: with no
intervening payment, two failures a grace window apart **do** redistribute — without it, a
`reclaimStranded` that never redistributed anything would pass P-4. Mutant `R2` is killed.

---

## 10. Suite counts

| | before | after | added |
|---|---|---|---|
| unit (`--no-match-path 'test/fork/*'`) | 412 | **454** | +42 |
| fork (`--match-path 'test/fork/*'`, `--threads 1`) | 357 | **372** | +15 |
| **total** | **769** | **826** | **+57** |

> 🔧 **CORRECTED — THESE ARE THIS REPORT'S OWN BRANCH'S NUMBERS AND THEY ARE NOT THE PR'S.** The
> table above describes `feat/v4-launch-token` at `3afb40c`, which is what the header says this
> document is about, and it is left standing for that reason. But this report ships INSIDE a PR whose
> tree is three commits further on — the `arc-chain` merge, the remediation and this correction —
> and a client reading the three documents together sees 826, then 926, then 928. **On the shipping
> tree, measured at the correcting commit: unit 548, fork 380, 928 green, 0 failed, 0 skipped.**
> The remediation added 100 unit tests and 8 fork tests; this correction pass added 2 unit tests
> (`test_R4`, `test_R5`).

All green, 0 failed, 0 skipped. New source: 1,311 lines across three contracts; 2,334 lines of
tests; 433-line mutation harness.

Deployed sizes: `ArgusV4LaunchToken` 5,242 B · `ArgusV4RewardTracker` 8,703 B ·
`ArgusV4LaunchConfig` 820 B. All far inside the limit.

---

## 11. What I could not measure, named as unmeasured

1. **Nothing is deployed.** No v4 contract of this line exists on Arc — `DEPLOYED.md` records no v4
   addresses. Every Portal and locker in these tests is deployed fresh on the fork. "It launches" is
   a statement about a fork at one pin, not about a live pad.
2. **Arc's node-level blocklist is not emulable.** It is the production reason a payout can fail and
   must park rather than revert. The tests model the *shape* with an asset that returns `false`;
   that exercises the branch faithfully and is **not evidence about the real blocklist**.
3. **The real quote asset's precompile is a shim on the fork.** `ArcPrecompiles.install()` etches
   `0x1800…0000`; Foundry cannot run the `0xef` marker. All quote movement in these tests goes
   through that emulation.
4. **The creator-side router is a harness, not a product.** §5(b) proves the mechanism. It has had no
   audit, holds no invariants of its own, and must not be deployed as written.
5. **`RewardMode.IN_KIND` has never run against a real fee stream** — only against deposits the tests
   made. The locker burns the token side, so nothing funds an in-kind stream automatically.
6. **The 6909 census counts events, not current holders.** 575 transfers / **12** recipients is a
   flow measurement over the PoolManager's whole life; it does not say any of them hold a claim on an
   Argus token (none exist). 🔧 **CORRECTED twice.** The count was 13 and the thirteenth was
   `address(0)` (§4). And the "how many hold a non-zero claim *now*" half is **no longer unmeasured**:
   the replay says **12 non-zero `(owner, id)` pairs at the pin and every one was confirmed by an
   `eth_call` to `balanceOf` at that block, 0 disagreeing** — so the holder count equals the recipient
   count, meaning no recipient has fully exited. What stays unmeasured is narrower and is stated
   instead: a holder whose position was created by a mechanism emitting no ERC-6909 `Transfer` is
   invisible to any of these sweeps. **And the census is single-venue by construction** — see §3's
   correction: it filters on one PoolManager address, and Arc carries a second contract of exactly
   the same runtime size emitting the same two events.
7. **No mainnet transaction was sent.** Read-only RPC throughout, as instructed.
8. **Long-run interaction, unmodelled:** DEAD accumulates the token side of every fee harvest
   forever and `totalSupply` never falls, so the maximum achievable `totalShares` shrinks over time.
   If DEAD ever holds more than 99.9% of supply, `HELD_FLUSH_MIN_SHARE_BPS` can no longer be met and
   banked deposits would rely entirely on the 7-day expiry. Not reached in any test.
9. **`ArgusDividendTracker`'s own suite was not re-run against the new token** — the two do not
   interact, and the v3 line is untouched.

---

## 12. Instrument notes — two traps hit in this run

Both are Foundry cheatcode-scope traps of the same class, and both first produced a *green-looking
wrong answer* or a misattributed failure:

- **`vm.expectRevert` armed the wrong call.** `at19.initialize(…, address(new MockQuote(19)), …)` —
  the argument-position `new` *is* a call, so the cheatcode caught the contract creation and reported
  "next call did not revert as expected". The deployment has to be hoisted.
- **`vm.prank` was consumed by an argument.** `IERC20(t).transfer(x, IERC20(t).balanceOf(swapper))` —
  the `balanceOf` call spent the prank, so the transfer ran as the test contract and reverted with
  `ERC20InsufficientBalance` at four sites. The read has to be hoisted.

**Rule: hoist every call out of an argument position when a cheatcode is armed.**

And one about absence claims, which matters beyond this repo:

> **A selector absent from a bytecode grep is not proof the function is absent.**
> `balanceOf(address,uint256)` = `0x00fdd58e` does **not** appear in the deployed PoolManager's
> runtime code, and **calling it returns 0** — while a genuinely absent selector
> (`thisFunctionCannotExist(uint256)`) reverts. `test/utils/ArcV4.sol`'s header already records the
> converse (a selector present in bytecode may be a constant, not a dispatch entry); this is the same
> caveat pointed the other way, and it is the first measured instance of it in this repo. Every
> absence claim in this report rests on execution, not on grep.

---

## 13. Corrections to the record

| claim | source | measured |
|---|---|---|
| `ArgusTaxToken.initialize` is at `:174` | `ArgusV4Portal.sol:77` + the brief | **`:195`**, in every commit that ever touched the Portal |
| Arc serves archive state ~5.4 days deep | the brief | **Far deeper — and this correction pass probed deeper than the report did and it still holds.** `eth_getBalance` on the PoolManager answers at blocks 19,370,000 / 15M / 10M / 5M / 2M / 1,374,679 / 500,000 / **100**, and the value VARIES correctly across them — zero before its deployment block 1,948,056, non-zero after — so these are real historical reads and not a shim returning a constant. **Archive state resolves to genesis.** Swept and held |
| exclusions have two write paths | the brief | **three** — `reclaimStranded` also excludes, permanently, via `_exclude` 🔧 *(line number removed: it had drifted, see §3)* |
| "dividends stay on v3" | our own note | **not the client's ruling** — it was our default under an "unless you say otherwise" heading. Superseded 2026-09-05: *"leave the pool rewards alone. this is standard."* Rewards ship on v4 |
| the locker's token-side burn is "deflationary" | `ArgusV4FeeLocker.sol:593` | true of **circulating** supply; `totalSupply()` cannot fall, because R3 forbids it |

Confirmed rather than corrected: the PoolManager's deployment block **1,948,056** (bisected exactly),
the seam selector **`0xc4ee371e`**, the residue **254,169,568 wei at FDV 2,500e6** 🔧 *(not "the
largest" — see §1)*, and all five live v4 addresses with their cross-links — each with a negative
control (the canonical mainnet v4 PoolManager address is empty bytecode on Arc).

---

## 14. Reproduce

```bash
cd contracts-ark
make setup
export ARC_RPC_URL=https://rpc.arc-scan.org

forge test --no-match-path 'test/fork/*'                 # 548 on the shipping tree (454 on this report's branch)
forge test --match-path 'test/fork/*' --threads 1        # 380 on the shipping tree (372 on this report's branch)
node tools/v4-token/mutate.mjs                           # 24 killed / 1 expected survivor / 0 not-applied
```

🔧 **CORRECTED — the two counts above were this report's branch's, so a reader running these commands
on the PR got numbers that did not match and no way to tell whether that was drift or a defect.**
Both are given now. `make verify` (census + unit) exits 0 on the shipping tree, and there is **no CI
runner in this repository** — not one workflow file outside vendored `lib/` — so every number here
has a person's keystroke behind it and nothing runs it automatically.

**And the two things a reviewer should run that this block never listed:**

```bash
make census    # 10 contracts, 76 paths, 16 UNTESTED (pinned), TOTAL VIOLATIONS: 0
make prove     # 7/7 against the census, 12/12 against the test suite
```
