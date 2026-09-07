# `strandedSince` — live-state measurement

> 🔴 **CORRECTION 2026-09-07 - THE CEILING FIGURES BELOW ARE TOOLCHAIN-DEPENDENT.**
> `18,114,739` (the marked ceiling), `+1,359,022`, `+8.111%`, `60.38%` and the `4,541`-gas clear are
> real readings that do not reproduce on forge 1.5.1-stable, which prints **17,554,739** and **1,741**
> from identical source at the same pinned solc. The whole gap is one number multiplied out:
> `(4,541 - 1,741) x 200 = 560,000`. The *unmarked* arms in the same suite - `17,408,189` and
> `17,204,382` - reproduce **to the gas**, and the cold-EOA route (`16,606,195`, `+449,622`, `+2.783%`)
> uses no `vm.cool` and reproduces exactly, so **no conclusion of this round changes**: only the
> precision claimed for the marked ceiling does. Cause, evidence and scope in
> **`STRANDED_SINCE_GAS_CORRECTION.md`**. Figures below are left standing rather than replaced,
> because the record is worth more with its correction beside it than quietly amended.


**Chain:** Arc mainnet, chain id 5042 (read live from `eth_chainId`).
**RPC:** `https://rpc.arc-scan.org` (read-only; no transaction was sent and no contract under `src/` was changed).
**Pinned head:** block **19,325,000**, timestamp 1788629789 = **2026-09-05T17:36:29Z**. Every count below is at that block unless it says otherwise.
**Source read:** `src/ArgusDividendTracker.sol` at `measure/stranded-since` (branched from `origin/argus-rebrand`, tip `b8e5d44`).

---

## VERDICT

**No. No live holder has been affected, and no holder of anything deployed today can be. Zero addresses,
zero dollars.** The defect itself is real and is confirmed in the source: a holder paid in full through
`claim`, `claimTo` or `_withdrawFor` does keep a live stranded marker, loses its remaining grace window,
and can then have its entire settled balance folded back to the other holders by a single later payout
failure — plus permanent exclusion from every future dividend, with no owner and no upgrade path to undo
it. It has harmed nobody because **the code containing it has never been deployed.** Both dividend-tracker
implementations live on Arc — the one behind the current Argus pad and the one behind the retired Ark pad,
each 5,890 bytes — contain no `strandedSince`, `reclaimStranded`, `STRANDED_GRACE` or `flushBank` at all;
all four revert as unknown functions when called on chain today. They were added in commit `71599e8` on
2026-09-03, whose own subject line reads *"for the next deployment"*, one day after the live pad was
deployed on 2026-09-02. Independently of that, the only Argus-family token ever launched on Arc — ARGUS,
`0xeCe5…cb3c`, one of 226 launches across 6 launchpads — was launched with `dividendBps = 0`, so no
dividend tracker was cloned for it at all, confirmed from three separate live sources. And a scan of
every block from 0 to 19,325,000 finds **zero** `StrandedProbed` and **zero** `StrandedRedistributed`
events ever emitted by any contract on Arc. The exposure is entirely prospective, and it is close: this
defect is **one deployment away** from being live, and it goes live the first time a creator launches with
a non-zero dividend split against the current source — which is the configuration the repo's own fork
tests treat as the normal one.

---

## 1. The defect, established from source

### 1.1 Every path that can reduce or clear a holder's claimable balance

Claimable = `withdrawableDividendOf(u)` = `pending[u] + (share × (accPerShare − debt)) >> 128` (`:541-544`).
Enumerated by grepping every write to `pending[...]` and every write to `strandedSince[...]` in `src/`,
not by reading for them:

| # | Path | Line | Effect on claimable | Clears `strandedSince`? |
|---|---|---|---|---|
| 1 | `claim(address user)` | `:584` | `pending[user] = 0`, **full-gas** send to `user`; reverts `PayoutFailed` on failure | **NO** |
| 2 | `claimTo(address destination)` | `:617` | `pending[msg.sender] = 0`, full-gas send to `destination`; reverts on failure | **NO** |
| 3 | `_withdrawFor` — success, via `withdrawDividends()` | `:822` | `pending[user] = 0`, 30k-stipend send succeeds | **NO** |
| 4 | `_withdrawFor` — success, via `withdrawDividendsFor(user)` | `:822` | same | **NO** |
| 5 | `_withdrawFor` — success, via `distributeDividend(users[])` | `:822` | same, per entry | **NO** |
| 6 | `_withdrawFor` — failure | `:872` | `pending[user]` **restored**; no net change | NO — and correctly so (see §4.3) |
| 7 | `reclaimStranded` — payout succeeds | `:699`, `:724` | `pending[user] = 0`, full-gas send succeeds | **YES** — the only clear in the contract |
| 8 | `reclaimStranded` — payout fails, first probe | `:733`, `:737` | `pending` restored; marker **set** to `block.timestamp` | n/a — this is the set site |
| 9 | `reclaimStranded` — payout fails, inside grace | `:733`, `:743` | `pending` restored; no net change | NO (correct — still unpayable) |
| 10 | `reclaimStranded` — payout fails, grace lapsed → fold | `:752`, `:757` | `pending[user] -= amount`, holder `_exclude`d, value folded into `accPerShareX128` | **NO** — a second stale state, measured inert (§3.4) |
| 11 | `_exclude(account)` | `:365-377` | `_settle` then `share = 0`; **does not** reduce `pending` | NO (does not need to) |
| 12 | `_settle` | `:381-392` | only ever **increases** `pending` | n/a |
| 13 | `setShare` | `:275-294` | settles, moves share; `pending` never reduced | n/a |

There is **no partial-withdrawal path**. Every payout site assigns `pending = 0` outright (`:584`, `:617`,
`:822`); the only non-zeroing decrement is `reclaimStranded`'s `-=` at `:752`, which removes exactly the
amount it restored. This matters for the fix and is picked up in §4.4.

`strandedSince` is written in exactly **two** places, both inside `reclaimStranded`: set at `:737`,
cleared at `:724`. That is the whole surface.

### 1.2 The intended invariant

The contract states it itself, at `:201-203`:

> *"When `reclaimStranded` first proved `user` could not be paid even at full gas. Zero until that happens,
> **and cleared the moment a later full-gas attempt succeeds**."*

Stated as an invariant: **`strandedSince[u] ≠ 0` if and only if the most recent full-gas payout attempt to
`u`'s own address failed, and `u` has been continuously unpayable since that timestamp — so that
`STRANDED_GRACE` is measured over an unbroken interval of demonstrated unpayability.**

### 1.3 Does the code hold it? No.

`claim(address user)` at `:587` executes `(bool ok,) = user.call{value: amountNative18}("")` — a full-gas
payout attempt to the holder's own address. That is *the same probe* `reclaimStranded` performs at
`:718-720`, at the same gas, to the same address. When it succeeds, `reclaimStranded` clears the marker
and `claim` does not. The docstring's own words are falsified by the function two hundred lines below it.

What the code actually establishes is weaker: *"at some past instant one full-gas attempt failed, and no
full-gas attempt **routed through `reclaimStranded`** has succeeded since."* Success through `claim`,
`claimTo` or any of the three `_withdrawFor` entry points breaks the interval without breaking the marker,
so the marker outlives the condition it names and `STRANDED_GRACE` is measured over wall time the holder
spent demonstrably healthy and demonstrably paid.

Note the ordering of evidence, because it makes the omission worse rather than merely inconsistent: a
successful `_withdrawFor` pays the holder at a **30,000-gas stipend** (`:856-859`). Anything payable at 30k
is payable at full gas. So paths 3–5 produce *strictly stronger* evidence of payability than the probe
`reclaimStranded` clears on, and are still ignored.

**The defect exists as described.** It is not, however, the whole of the claim in the brief: the brief says
"a single later failure can fold their balance back to everyone else", and that is exactly right — see
§3.3 for the demonstrated sequence.

---

## 2. What is actually deployed

`DEPLOYED.md` is a document. It was checked and it is wrong again: it records the live Portal's
`tokenCount()` as **0**; the live value read at the pinned head is **1**. Everything below is read off
chain or built from source.

### 2.1 There is no ARGUS dividend tracker. Three independent live sources agree.

| Source | Call | Result |
|---|---|---|
| The token's own storage | `ArgusTaxToken(0xeCe5…cb3c).dividendTracker()` | `0x0000…0000` |
| The Portal's own record | `ArgusPortal(0x0F1C…587A).launches(0xeCe5…cb3c).tracker` | `0x0000…0000` |
| The tax processor | `ArgusTaxProcessor(0x863a…6d61).dividendTracker()` | `0x…dEaD` (the sentinel) |

The reason is in the launch config, read live: `ARGUS.config()` returns
`(buyTaxBps 100, sellTaxBps 100, creatorBps 10000, burnBps 0, **dividendBps 0**, creator 0x7d61…beE4,
taxDuration 0, minimumShareBalance 0)`. `ArgusPortal.sol:489` reads
`b.tracker = p.tax.dividendBps > 0 ? Clones.clone(trackerImpl) : address(0)` — so at `dividendBps == 0` no
tracker clone is deployed. The processor corroborates: `dividendBps() = 0`, `dividendBucket() = 0`; not one
wei of dividend has ever been bucketed. The repo's own pre-launch rehearsal already asserted this state —
`test/fork/ArgusShadowLaunch.t.sol:797`, *"a dividend tracker was deployed for a dividend-free launch"*.

So the address the brief asked me to find does not exist. **A measurement against the wrong address would
be worse than none, and the honest result here is that there is no address to measure.**

### 2.2 The deployed implementation is NOT the source that was read

Both tracker implementations named in `DEPLOYED.md` were fetched and compared against local builds.
Creation blocks were pinned by binary search on `eth_getCode` over historical blocks (Arc's public RPC
serves archive state — verified: the Argus impl has 0 bytes at block 18,325,226 and 5,890 bytes at
18,825,226), not taken from the document.

| | address | created | runtime |
|---|---|---|---|
| ArgusDividendTracker impl | `0xE12D948844dEb5D87A5185d8499224c2592d4AC3` | block **18,817,860**, 2026-09-02T18:14:55Z | 5,890 B |
| ArkDividendTracker impl (retired) | `0xa40F772BD63668EFC938c46d6989a91b01F5D672` | block **18,298,472**, 2026-08-30T16:21:20Z | 5,890 B |
| local build of `src/ArgusDividendTracker.sol` @ `measure/stranded-since` | — | — | **7,392 B** |

The two deployed implementations are the same *size* but are **not byte-identical** to each other (measured
directly) — the rebrand changed embedded strings. They are identical in the only respect this measurement
turns on: neither contains any of the four functions in §2.3.

**They differ, and not by metadata.** Byte-level comparison (`tools/measure/bytediff.mjs`):

- deployed vs current source: first divergence at byte **11**, 5,584 bytes differ, executable bodies
  **5,837 vs 7,339 bytes** — a 1,502-byte gap.
- deployed vs a local build of commit **`34458fe`** ("Rebrand the pad contracts: Ark -> Argus",
  2026-09-02): executable bodies **byte-identical** (5,837 = 5,837). The only difference is the 32-byte
  IPFS hash inside the trailing 53-byte CBOR metadata, which encodes the build path and is expected to
  differ. Both carry the same solc tag `0.8.24`.

**Conclusion: the live implementation is the source at `34458fe`, not the source containing the defect.**

### 2.3 The four functions are absent from the deployed code

Function presence was determined by extracting every `PUSH4` immediate from the runtime with a decoder
that skips `PUSHn` payload bytes (so a constant's data cannot be mistaken for an opcode), then
intersecting with the artifact's `methodIdentifiers`.

**Positive control:** the same extractor run against the local build of the current source finds
**34 of 34** ABI selectors, including all four in question. The instrument detects presence.

| selector | function | local build | deployed Argus impl | deployed Ark impl |
|---|---|---|---|---|
| `0x8d1305a5` | `strandedSince(address)` | PRESENT | **ABSENT** | **ABSENT** |
| `0x935e6d00` | `reclaimStranded(address)` | PRESENT | **ABSENT** | **ABSENT** |
| `0x399685e6` | `STRANDED_GRACE()` | PRESENT | **ABSENT** | **ABSENT** |
| `0x4ca436bc` | `flushBank()` | PRESENT | **ABSENT** | **ABSENT** |
| | *(other 30)* | PRESENT | PRESENT | PRESENT |

Confirmed live rather than only statically, by `eth_call` against `0xE12D9488…4AC3` at head:

```
HELD_FLUSH_MAX_WAIT()      -> 604800        <-- CONTROL: the deployed impl answers
totalShares()              -> 0             <-- CONTROL
pending(0x…01)             -> 0             <-- CONTROL
strandedSince(0x…01)       -> execution reverted
reclaimStranded(0x…01)     -> execution reverted
STRANDED_GRACE()           -> execution reverted
flushBank()                -> execution reverted
```

### 2.4 Provenance

`git log -S` over `contracts-ark/src/` puts the first appearance of `reclaimStranded`, `strandedSince` and
`flushBank` in a single commit:

```
71599e8  2026-09-03  Audit 2026-09-03: the mediums and the lows, for the next deployment
```

The implementation was deployed **2026-09-02T18:14:55Z**. The feature landed the following day, and its
commit message says where it is meant to go. Nothing is wrong with that; it is simply why no live holder
is exposed.

---

## 3. The three queries

Because §2 establishes that no `ArgusDividendTracker` clone exists on Arc *and* that the deployed
implementations contain no `strandedSince` storage or accessor at all, all three queries are run against a
population that is empty for two independent reasons. Each is reported with the population it ran over,
the instrument used, and a positive control proving that instrument can return non-zero.

### 3.0 The population, counted

Counted rather than assumed, and the first count was **wrong**, which is why it is spelled out. Scoping to
the two pads `DEPLOYED.md` names gives "1 token". A chain-wide scan of every block from **0 to 19,325,000**
for `TokenCreated` finds **226 launches from 6 distinct pads**, only one of which is the Argus Portal; the
other five are launchpads this repo does not document. So the honest population is the one below, taken
from the wider set:

| measurement | value | how |
|---|---|---|
| `TokenCreated` events, blocks 0–19,325,000 | **226** | chain-wide log scan, 8 shards, contiguous |
| distinct launchpads emitting them | **6** | `0xcad7ee36…` (195), `0x86f7ac9f…` (19), `0x24196cd6…` (9), `0xe18afd44…` (1), **`0x0f1c7cb2…` the Argus Portal (1)**, `0xbed9880a…` (1) |
| of those, **Argus/Ark-family tokens** (EIP-1167 clones of `0x122c82cf…` or `0xfad4E87b…`) | **1** | `eth_getCode` on all 226, clone target decoded from the 45-byte 1167 stub |
| Argus-family tokens with a dividend tracker | **0** | §2.1 |
| `ArgusDividendTracker` / `ArkDividendTracker` clones on Arc | **0** | §3.0.1 |
| ARGUS holders with a positive balance | **149** | reconstructed from 1,744 `Transfer` logs, blocks 18,819,901–19,325,000 |
| …of which are **contracts** | **2** | `0x6a3bacaa…` the main pool (22,142 B) and `0xc6b7e05f…` (4,471 B, 55,555 ARGUS) |
| …of which are EOAs | **147** | — |

*Control on the holder reconstruction:* the summed-`Transfer` balance was compared against live
`balanceOf()` at the pinned block for the top 8 holders — **8/8 match**, to the wei.

#### 3.0.1 No Argus-family tracker has ever emitted anything on Arc

Chain-wide scan, blocks **0 → 19,325,000**, for the OR of all ten tracker event topics plus a control
topic in the same request. Arc's nested topic0 OR-array support was probed first with its own control
(`[[Transfer, TokenCreated]]` returned 455 = `[Transfer]` 455 + `[TokenCreated]` 0, while the flat
positional form correctly returned 0). Results:

| event | count |
|---|---|
| `ShareUpdated` | 651 |
| `Claimed` | 60 |
| `PoolExcluded` | 3 |
| `Deposited` | 1 |
| **`StrandedProbed`** | **0** |
| **`StrandedRedistributed`** | **0** |
| `TokenCreated` *(positive control, same scan)* | 226 |

The 715 tracker-shaped logs come from **20 distinct emitters** — and none of them is an Argus tracker.
`ShareUpdated`, `Claimed`, `Deposited` and `PoolExcluded` are generic signatures shared with the
`PotatoRewardToken` lineage this contract was ported from, so the scan deliberately over-collects and then
discriminates on bytecode. For each of the 20 emitters the runtime was fetched (resolving through the
1167 stub where the emitter is a clone) and the same validated `PUSH4` extractor applied:

- emitters whose code contains `strandedSince` (`0x8d1305a5`): **0 / 20**
- emitters in the Argus/Ark tracker family, keyed on `HELD_FLUSH_MAX_WAIT()` (`0x26fda72d`, present in
  both deployed impls): **0 / 20**
- **positive control:** the same extractor on the current local build reports
  `strandedSince=true STRANDED_GRACE=true reclaimStranded=true HELD_FLUSH_MAX_WAIT=true`.

The two distinctive topics, `StrandedProbed` and `StrandedRedistributed`, exist in no other lineage and
returned **zero across the entire chain**.

### 3.1 Query (a) — zero claimable balance, non-zero `strandedSince`

**Count: 0. Addresses: none. Amount at risk: 0.**
No contract on Arc exposes `strandedSince`, so the storage the query reads does not exist. Nothing was
skipped for rate limits or range caps: the scan is contiguous over blocks 0–19,325,000.

**Positive control** — `test_queryA_control_paidInFullByClaimKeepsALiveMarker`,
`test_queryA_control_claimToAlsoKeepsALiveMarker`,
`test_queryA_control_batchPayoutAlsoKeepsALiveMarker` in
`test/unit/ArgusStrandedSinceStale.t.sol`. Against the current source on a local chain, this state is
reached with no adversary and no unusual step: a vault is down, is probed once by `reclaimStranded`, comes
back up, and is paid in full by `claim`. Result: `withdrawableDividendOf = 0`, the vault's balance moved by
the full 100 ether, and `strandedSince` is still the original stamp. **All three pass**, so the query is
looking for a state that is reachable — it is simply not present on Arc.

*One honesty note on the third control:* the batch variant keeps its marker for a reason **independent** of
the defect — the vault's `receive()` costs more than the 30k stipend, so `distributeDividend` parks it
rather than paying it. That is recorded in the test itself so the control is not read as proving more than
it does. The first two controls are clean.

### 3.2 Query (b) — a stale timestamp following a successful claim

**Count: 0. Addresses: none. Amount at risk: 0.** Same reason as (a).

**Positive control** — `test_queryB_control_theStaleMarkerKeepsCountingFromTheOldFailure`. It asserts more
than survival: 29 days after a successful `claim`, the marker still reads the *original* failure timestamp
and the remaining grace is **1 day**, not the full 30. The window is consumed by wall time the holder spent
healthy and paid. **Passes.**

### 3.3 Query (c) — funds approaching redistribution because of a stale marker

**Count: 0. Addresses: none. Amount at risk: 0. Blocks to firing: not applicable — no marker exists to
expire.**

Reporting the margin, since a count of zero on its own says nothing about how close this is:

- **Margin in deployments: 1.** The defect is present in `HEAD` of the branch the next deployment will be
  cut from. Nothing else stands between it and live holders.
- **Margin in configuration: one field.** A creator setting `dividendBps > 0` on any future launch clones a
  tracker (`ArgusPortal.sol:489`). ARGUS was launched at `dividendBps = 0`; the repo's own fork tests
  launch at `dividendBps = 5000`, i.e. the exposed configuration is the one the test suite treats as
  normal.
- **Margin in exposed holders, if ARGUS had launched with dividends: 1 of 149.** `reclaimStranded` reverts
  `NotAContract` on any address with no code (`:690`), so only contract holders are reachable. ARGUS has
  two contract holders; one is the main pool, which `_syncPool` excludes from shares. That leaves exactly
  **one** exposed address, `0xc6b7e05f49c7919b602b4ba61adcaa124cffec6a`, holding 55,555 ARGUS — 0.0056% of
  the 1e9 supply.
- **Margin in grace, once a marker is stale: zero.** Not "reduced" — *gone*. See below.

**Positive control** — `test_queryC_control_oneLaterFailureFoldsEverythingWithNoGrace`. The full harm
sequence, driven end to end against the current source:

1. Vault holds a 50% share; 200 ether is deposited; the vault is owed 100 ether.
2. Vault is temporarily down. Someone calls `reclaimStranded` — permissionless. Marker stamped at T₀.
3. Vault recovers and is **paid in full** by `claim`. `withdrawableDividendOf = 0`. Marker still T₀.
4. **31 days of healthy operation.** A fresh 200 ether deposit; the vault is owed 100 ether again.
5. One outage — an hour, a guardian pause, a migration. Someone calls `reclaimStranded` once.
6. **The entire 100 ether is folded to the other holders in that single call.** No second probe, no
   window. The vault is `_exclude`d permanently: a later `setShare` pushing a fresh balance leaves its
   share at 0, asserted in the test.

**Negative control** — `test_queryC_negativeControl_aCleanHolderGetsItsFullWindow`. The *identical* outage
against a holder whose marker was never set costs it nothing: it is probed, stamped, keeps every wei, and
gets a full 30 days. **The only difference between the two tests is the stale marker.** That is what
isolates the defect from the design.

Attack cost, since both calls are permissionless and require no capability: two `reclaimStranded` calls, 30
days apart, each timed to any transient outage. There is no privilege to acquire.

### 3.4 A second stale state, reported separately because it is inert

`reclaimStranded`'s redistribute branch does not clear the marker either — `pending[user] -= amountNative18` at
`:752` and `_exclude(user)` at `:757` leave `strandedSince[user]` at its old value. This is measured
**inert** and is reported as an observation, not a finding: `_exclude` pins the share at 0, `setShare`
short-circuits on `_excluded` (`:279`), so nothing can accrue to `pending` again and `reclaimStranded`
can never get past its `NothingToClaim` guard for that address. Demonstrated in
`test_theMarkerSurvivesRedistributionButIsInert`. It matters only as a hazard for any future change that
makes exclusion reversible — see §4.6.

### 3.5 Why the existing test suite did not catch this

`test/unit/ArgusStrandedValue.t.sol` contains two tests aimed squarely at this property —
`test_reclaim_aHolderThatRecoversInsideTheWindowIsPaidNotRobbed` (`:551`) and
`test_reclaim_aClearedMarkerRestartsTheWindow` (`:580`). Both are green. Both route the holder's recovery
**through `reclaimStranded` itself**, which is the one function that clears. Neither lets the holder
recover through `claim`, `claimTo`, `withdrawDividends`, `withdrawDividendsFor` or `distributeDividend`.
The suite's blind spot is precisely the defect's surface.

---

## 4. Why the fix is not a one-liner

The fix is not written here. What follows is what a correct one must not break, each hazard named against
this code with the sequence that breaks it.

### 4.1 `claimTo` success is not evidence that the holder is payable

`claimTo` (`:609-624`) sends to `destination`, not to `msg.sender`. Its entire reason for existing, per its
own docstring at `:595-600`, is that `msg.sender` **cannot receive** — Arc enforces a blocklist on native
transfers below the EVM. So a patch that clears `strandedSince[msg.sender]` on a successful `claimTo`
clears the marker on exactly the population for which the marker is true.

There *is* a valid clear here, but it rests on a different fact: a caller of `claimTo` demonstrably **can
make an outbound call**, and the class `reclaimStranded` serves is a contract that can neither call nor
receive (`:640-645`, enforced at `:690`). The evidence is "it could call", not "the payout succeeded". The distinction is
load-bearing: if anyone later adds a relayed or signature-authorised `claimTo` — a holder authorising an
operator to route its dividends — the "it could call" evidence evaporates while the clearing code stays,
and a blocklisted holder becomes permanently un-reclaimable. That re-opens finding M-2's compounding half:
the address stays in the denominator and diverts a fixed fraction of every future deposit into a hole.

### 4.2 `_withdrawFor` is the batch path, and the cost is real but smaller than the comment implies

`:204-212` rejects touching the marker in `_withdrawFor` because it "would put a constant on the one loop
whose gas ceiling is a live constraint". That reason is real; it is worth stating with a number rather
than a warning, because the number changes how much weight it should carry.

Measured (`test/unit/ArgusBatchGasProbe.t.sol`, a full 200-holder batch of cold addresses):

| | gas |
|---|---|
| `distributeDividend(200)` as it stands | **16,156,573** (80,782/holder — the `MAX_BATCH` docstring's "~85k, ~17M" is honest and slightly conservative) |
| + 200 cold `SLOAD`s (EIP-2929, 2,100 each) — the cheapest a marker check can be | +420,000 |
| resulting total | 16,576,573 — **+2.59%** |

Against Arc's 30M block limit that is 55.3% of a block. **It does not change whether a 200-batch fits.**

> 🔴 **CORRECTED 2026-09-05 — see the ADDENDUM at the end of this file.** The table above is labelled
> *"Measured"* and only its first row is: rows two and three are an arithmetic projection over
> EIP-2929 opcode prices, and the projection is **6.6% low on the delta**. The measured figures, and
> the reachable ceiling this section does not reach at all, are in the addendum.
So the constraint is a cost to weigh, not a wall, and a fix that clears in `_withdrawFor`'s success branch
is affordable. It should be argued on that measured number rather than on the docstring, which reads as if
the path were closed.

### 4.3 The failure branch must keep writing nothing

`_withdrawFor`'s failure branch (`:861-876`) must not be "harmonised" into setting the marker. A stipend
failure is routine for any contract with a non-trivial `receive()` and is evidence of nothing. Concrete
sequence: `distributeDividend([victim])` is permissionless; the victim is a `GasHungryHolder` whose
`receive()` costs more than 30k but which `claim` pays without complaint; an attacker calls the batch to
stamp the marker, waits 30 days, calls it again, and folds the balance of a holder that was always
payable. This is the failure mode the docstring at `:647-661` explicitly designed against — "the gate is
not a count of anything" — and the repo already holds the negative control for it
(`test_reclaim_paysAContractThatIsOnlyTooExpensiveForTheStipend`).

### 4.4 Key the clear on the event, not on the state

There is no partial withdrawal today (§1.1), so "cleared on full payment" and "cleared on any payment" are
currently the same rule. That makes the tempting state-shaped formulation — *clear the marker whenever
`pending[u]` reaches zero* — look correct. It is not, in two directions:

- **It mis-fires today.** `reclaimStranded`'s fold drives `pending[user]` to zero at `:752`. That is the
  one branch where the holder has been *proven* unpayable; clearing there is backwards.
- **It breaks the moment partials exist.** A 1-wei partial payment would clear a marker on a holder that
  cannot receive the remaining balance.

A correct fix keys on the event — *a payout to `u`'s own address succeeded* — not on the resulting balance.

### 4.5 Ordering: clear after the call, never before

Every payout here lands effects before the send and undoes them on failure. A clear placed **before** the
call inherits that pattern's obligation and will not be undone unless it is written to be. `claim` and
`claimTo` revert on failure so the whole transaction unwinds and a pre-call clear is harmless there. **In
`_withdrawFor` it is not**: that path does not revert, it restores `pending` at `:872` and returns 0. A
pre-call clear there survives a failed payout, and the sequence is self-sustaining:

1. A keeper runs `distributeDividend` daily. Each run clears the marker before attempting the send.
2. The send fails — the holder is genuinely unpayable. `pending` is restored; the marker stays cleared.
3. `reclaimStranded` stamps a fresh marker.
4. Tomorrow's batch clears it again.

The 30-day window never elapses, `reclaimStranded` can never fold, and finding M-2 is fully re-opened by a
patch whose stated purpose was to make the marker more accurate. Clearing in the `ok` branch — the shape
`reclaimStranded` already uses at `:724` — is the correct placement, and is safe because every external
entry point is `nonReentrant`.

### 4.6 The redistribution accounting must not be touched

`reclaimStranded`'s fold is deliberately ordered and deliberately narrow: `pending[user] -= amountNative18`
(`:752`, not `= 0`, so a balance arriving by another route is not swallowed), then `_exclude` **before** the
fold (`:757`, so the holder cannot earn back a slice of its own reclaimed dividends), then
`accPerShareX128 += (amountNative18 << 128) / remaining` (`:773`). It touches neither `totalDepositedNative18` nor
`totalPaidNative18`, because the value was counted as deposited when it arrived and nothing left the
contract; `unfundedNative18()` (`:901-904`) is computed from exactly those two fields against the live
balance. **A marker fix must be a pure marker change and must write no accounting field**, or
`unfundedNative18` starts reporting a shortfall that does not exist.

Related, and the reason §3.4 is reported at all: a tempting simplification is to clear the marker inside
`_exclude`, on the theory that a holder leaving the denominator no longer needs one. `_exclude` is also
reached from `_syncPool` (`:357`) for the main pool, which never had a marker, so that is merely noise
today. It becomes a real problem only if exclusion is ever made reversible — at which point the stale
post-fold marker of §3.4 stops being inert and arms an immediate re-fold. Either clear it in the fold
branch or record explicitly that exclusion is permanent and the staleness is deliberate.

### 4.7 The docstring is part of the defect

`:201-203` asserts the marker is "cleared the moment a later full-gas attempt succeeds". That sentence is
false of the code beneath it. A fix that changes the code and leaves the comment merely relocates the
error: the next reader inherits the same wrong model, and the two tests in §3.5 were written from it.

---

## 5. The v4 question

**Is this contract on the path of any v4 work? Not today — and it is already logged as a blocker for the
moment it is.**

- `src/ArgusV4FeeLocker.sol` is the only v4 contract in `src/`. It does not import, reference or call the
  tracker; its single mention of the word is a comment at `:224` explaining why its own payout stipend is
  30k. Nothing in the v4 fee-locker path can reach `strandedSince`.
- `../ARGUS_V4_HOOK_BRIEF.md` (repo root) — the build brief for the v4 work — contains **zero** occurrences of
  "dividend". Its scope is moving the transfer tax to a pool hook.
- `V4_FEE_LOCKER_REPORT.md:26` lists `ArgusDividendTracker.sol` under **UNCHANGED** with its hash.
- `../ARC_V4_NOTES.md:110-114` (repo root) already carries the item, and correctly:

  > **`[BLOCKED] Holder-rewards token line on v4`** — if this ports Argus's dividend tracker, note an
  > audit finding from this week: `strandedSince` is cleared **only** inside `reclaimStranded` … Fix or
  > consciously exclude it before porting.

**What porting it unchanged would mean.** The tracker is venue-agnostic — it never touches a pool, and its
only external reads are `totalSupply()` and `mainPool()` on the token (`:328`, `:348`). So it *would* port
cleanly, which is the hazard: nothing about a v4 migration would surface the defect, and the port would
carry it into a fresh set of clones with the same properties that make it unrecoverable — no owner, no
sweep, no upgrade path.

One thing to check at port time rather than a finding, and flagged as **unverified inference about code
that does not exist yet**: the tracker's exclusion of the graduation pool is a lazy `staticcall` for
`mainPool()` (`:345-359`) that expects a single per-pair pool address. Uniswap v4 holds balances in a
PoolManager singleton rather than in per-pair contracts, so whatever `mainPool()` is made to return on a
v4 launch decides which addresses stay in the dividend denominator — and therefore how large the class is
that `reclaimStranded` can be aimed at. I have not measured this: no v4 token line exists in `src/`, so
there is nothing to read. It is named here only so that the port does not decide it by accident.

### Pattern count: the same clear-only-in-one-place shape elsewhere in `src/`

Every mutable state variable in `src/` was inventoried and each condition-marker checked for whether its
clear sites cover every path that can end the condition.

> 🔴 **CORRECTED 2026-09-05.** This table is a **HAND inventory**, and the sentence above says so. It
> was later cited in `STRANDED_SINCE_FIX.md` §7.1 as *"the assignment-count scan"* and *"the
> measurement's pattern-count instrument"*, as though a program had produced it. No such program
> existed. One does now — `tools/measure/marker-assignment-scan.mjs` — and it reproduces the set/clear
> counts in this table for `strandedSince`, `heldSince` and `_excluded` exactly. See the addendum.

| marker | file | set sites | clear sites | verdict |
|---|---|---|---|---|
| **`strandedSince`** | ArgusDividendTracker `:213` | 1 (`:737`) | 1 (`:724`) | **INSTANCE** — 5 paths end the condition without clearing |
| `heldSince` | ArgusDividendTracker `:169` | 2 (`:438`, `:764`) | 2 (`:453`, `:517`) | correctly paired — every write that zeroes `heldNative18` (`:452`, `:516`) also zeroes `heldSince`; every 0→non-zero (`:439`, `:765`) sets it |
| `_expectedPoolCallback` | ArgusPortal `:245` | 1 (`:728`) | 1 (`:736`) | correctly paired — cleared unconditionally on the line after the swap; a revert unwinds it |
| `_expectedPoolCallback` | ArgusTaxToken `:166` | 1 (`:642`) | 1 (`:649`) | correctly paired — same shape |
| `_excluded` | ArgusDividendTracker `:217` | 6 | 0 | **not an instance** — permanent by design and documented as the price of closing M-2's compounding half |
| `graduated`, `bonded`, `_initialized` | TaxToken/Portal/all | one-way latches | 0 | not an instance — no condition to end |
| `totalSupplyCache`, `mainPool` | ArgusDividendTracker | write-once caches | 0 | not an instance — cache of an immutable fact |
| `claimable` / `claimableNative18` | TaxProcessor `:89`, FeeLocker `:151`, V4FeeLocker `:291` | balances, not markers | — | not an instance |

**Count of the pattern in `src/`: exactly one — `strandedSince` itself.**

That count is worth trusting only because the search returned non-trivial negatives: it found three
correctly-paired markers (`heldSince`, and `_expectedPoolCallback` twice), including one — `heldSince` — in
the *same contract*, four state slots away, with the same `uint64` timestamp shape and the same
"zero means the condition is not active" convention. The search can tell a paired marker from an unpaired
one, and it found the unpaired one exactly once.

---

## Appendix — instruments

All under `contracts-ark/tools/measure/`, read-only, no dependencies beyond Node's `fetch`. Raw JSON-RPC,
one request at a time (Arc refuses batching), with `eth_getLogs` windowed at 10,000 blocks and halved on
the 20,000-result refusal.

| file | what it does |
|---|---|
| `scan.mjs` | RPC helper + windowed `eth_getLogs` with retry and result-cap splitting |
| `probe-or.mjs` | proves Arc supports nested topic0 OR-arrays, with a flat-form control |
| `head.mjs` | pins the head block and its timestamp |
| `creation.mjs` | binary-searches exact contract creation blocks over archive `eth_getCode` |
| `tokens.mjs` | enumerates both pads' `allTokens` and reads each token's config + tracker |
| `archive-probe.mjs` | establishes that the RPC serves archive state, and how deep |
| `shard.mjs` / `aggregate.mjs` | the 8-shard chain-wide tracker-event scan and its rollup |
| `emitters2.mjs` | resolves every tracker-shaped emitter through its 1167 stub and checks its dispatch table |
| `family.mjs` | classifies all 226 launched tokens by implementation |
| `holders.mjs` | reconstructs ARGUS holders from `Transfer` logs, cross-checked against live `balanceOf` |
| `selectors.mjs` | `PUSH4` dispatch-table extractor (skips `PUSHn` payloads) |
| `bytediff.mjs` | byte-level runtime comparison, splitting the CBOR metadata trailer |

Derived results are committed (`aggregate.json`, `emitters.json`, `family.json`). The raw per-shard log
dumps (~780 KB, mostly unrelated contracts' events) are not; they regenerate deterministically at the
pinned head with:

```sh
export ARC_RPC_URL=https://rpc.arc-scan.org
HEAD=19325000; N=8; STEP=$(( (HEAD+1) / N ))
for i in $(seq 0 $((N-1))); do
  F=$(( i * STEP )); T=$(( (i+1) * STEP - 1 )); [ $i -eq $((N-1)) ] && T=$HEAD
  SHARD_FROM=$F SHARD_TO=$T SHARD_TAG="s$i" node tools/measure/shard.mjs &
done; wait
node tools/measure/aggregate.mjs
```

Test support added (no `src/` file was modified):

| file | what it does |
|---|---|
| `test/unit/ArgusStrandedSinceStale.t.sol` | the positive and negative controls for queries (a), (b), (c) — 7 tests, all passing against the current source. **They assert the defect. If a fix lands, they are expected to fail, and that failure is the fix's evidence.** |
| `test/unit/ArgusBatchGasProbe.t.sol` | measures the real 200-holder batch cost behind §4.2 |

---

## ADDENDUM — corrections, 2026-09-05 (`remediate/stranded-since`)

**This document was deliberately not edited by the fix, because it is a pinned record and the fix
report's §3.3 said so.** It is corrected here rather than rewritten: nothing above has been deleted,
every citation into it still resolves, and each correction is anchored by a pointer at the passage it
supersedes. The trigger is an independent adversarial audit of the fix
([`AUDIT_STRANDED_SINCE_FIX.md`](./AUDIT_STRANDED_SINCE_FIX.md)); the full remediation is in
[`STRANDED_SINCE_REMEDIATION.md`](./STRANDED_SINCE_REMEDIATION.md).

### A1 — §4.2's gas table is labelled "Measured" and is two-thirds projection

Row one (16,156,573) is a measurement and reproduces exactly. Rows two and three are arithmetic over
EIP-2929 cold-`SLOAD` prices. Measured instead:

| batch of 200, first payout | pre-fix (`f4fa945`) | post-fix (`f7af48e`) | delta | post-fix share of a 30M block |
|---|---|---|---|---|
| cold EOAs — §4.2's own probe | 16,156,573 | 16,606,195 | +449,622 (**+2.783%**) | 55.35% |
| cold EOAs, every account re-cooled | 16,958,567 | 17,408,189 | +449,622 (+2.651%) | 58.03% |
| contract recipients burning the whole 30k stipend | 16,754,760 | 17,204,382 | +449,622 (+2.683%) | 57.35% |
| **the same, each carrying a live marker — the CEILING** | **16,755,717** | **18,114,739** | **+1,359,022 (+8.111%)** | **60.38%** |

So §4.2's **+420,000 / +2.59%** is **+449,622 / +2.783%** on its own recipient shape — the projection
is 29,622 gas, or 6.6%, low on the delta — and ~~**+1,359,022 / +8.111%**~~ **+799,022 to +1,359,022 / +4.77% to +8.111%** at the reachable ceiling.
The gap on the first is the internal call itself: a `JUMP`/`JUMPDEST` pair, the stack traffic and the
`uint8` push, ~148 gas per holder that opcode-price arithmetic does not see. **Worth carrying to every
other hand-computed gas argument in this repo: arithmetic over opcode prices systematically
under-counts a helper call.**

Two measurement artefacts that produced the understatement, both worth knowing before running another
gas probe in this repo:

1. **Foundry executes a whole test body in one transaction context**, so every slot a set-up loop
   touches is warm when the measurement runs. `vm.cool` on every touched account and on the contract,
   immediately before the measurement, is the only way to measure the state a real transaction starts
   in.
2. **Cold, code-less EOAs are the CHEAPEST recipient this function can have**, not the worst case:
   they consume none of the 30,000-gas stipend.

Instrument: `test/unit/ArgusBatchGasCeiling.t.sol`, run against a clean `f4fa945` worktree for the
pre-fix column. Its own `test_ceiling_d` carries a band assertion because the naive form of that
measurement — no warm-up before the marked run — reports the clear at 55,840 gas instead of ~4,500, a
12× overstatement that looks exactly like a real result.

### A2 — the block-fit cliff, and what `MAX_BATCH` buys

Not in this document at all. Measured by transiently raising `MAX_BATCH` to 5,000 and sweeping in
steps of five:

| recipient shape | pre-fix: largest batch fitting 30M | post-fix | first that does not (post-fix) |
|---|---|---|---|
| cold EOAs (typical) | 350 | **345** | 350, at 30,433,334 gas |
| stipend-burning contracts, marked (worst case) | 355 | **330** | 335, at 30,321,524 gas |

**The fix moved the cliff closer** — by 5 in the typical case and by 25 in the worst. **`MAX_BATCH = 200`
is what makes that non-binding**, and it is a hard revert rather than a convention: a 201-entry array
reverts `BatchTooLarge`, so `distributeDividend` cannot reach the cliff by any route. Margin at the
measured worst case: **1.65×**.

Also measured, and worth correcting in passing: `MAX_BATCH`'s own natspec says *"Measured worst case
is ~85k gas per holder"*. It is **90,573**. Pre-existing; not changed.

### A3 — the pattern table was a hand inventory, and the instrument now exists

`tools/measure/marker-assignment-scan.mjs`. Reproduces §7.1 of the fix report character-for-character
including line numbers, and reproduces this document's own table for `heldSince` (2 SET / 2 CLEAR) and
`_excluded` (6 SET / 0 CLEAR) — the positive controls that make its `strandedSince` negative mean
something.

**Its verdict was and is correct, and its blindness is the point:** an assignment count reads
`1 SET / 1 CLEAR` on both the broken and the fixed source. The count that carries the verdict is *how
many paths can END the condition versus how many clear*, which no assignment scan can compute — that
needs the call graph. It is asked in Solidity instead, by
`test_fix_docstring_theExternalSurfaceIsCensused` and
`test_fix_docstring_everyValueBearingCallSiteAlsoClears`.

**Every other row of the pattern table above is still a hand check**, re-read but not re-derived by
any program. That is stated so it is not mistaken for a machine result a second time.
