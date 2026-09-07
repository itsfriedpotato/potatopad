# The `strandedSince` ceiling figures are toolchain-dependent, and here is the one number that moves

**Branch** `integrate/ceiling-evidence`. **Subject** every document and comment quoting the
`ArgusBatchGasCeilingTest` ceiling, and `src/ArgusDividendTracker.sol`'s natspec. **Date** 2026-09-07.

**Why this pass exists.** It is a by-product of an unrelated reconciliation. Two rounds fixed the same
`ArgusV4HookedPortal` natspec in parallel and disagreed about a gas figure; measuring rather than
arbitrating showed the disagreement was neither round's error but a property of the forge binary
taking the reading. A sweep for other figures with the same exposure found this one, and found that
**this repository had already met the same phenomenon here, fixed the instrument, and left the claim
standing.** `test/unit/ArgusBatchGasCeiling.t.sol` widened an assertion floor from 2,000 to 500 because
the value it guarded was toolchain-dependent, recorded both machines' numbers in a comment while doing
it, and did not go back to the natspec the number had been published in. That is the whole failure mode
in one file: the fix was applied to the instrument and not to the claim.

**Nothing about the contract's behaviour is in question.** No defect is reported here, no logic
changed, and no conclusion of the `strandedSince` round is withdrawn. Only the precision claimed for
four figures is.

---

## 1. What was measured

Every suite in the repository that calls `vm.cool` was re-run under **forge 1.5.1-stable**, commit
`b0a9dd9ceda36f63e2326ce530c10e6916f4b8a2`, at the pinned `solc 0.8.24` the repository has always used,
on the same source. `ArgusBatchGasCeilingTest` prints four arms:

| arm | marker | recorded | forge 1.5.1-stable | |
|---|---|---|---|---|
| (a) 200 cold EOAs, re-cooled | none | 17,408,189 | **17,408,189** | ✅ exact |
| (b) 200 stipend-burners, unmarked | none | 17,204,382 | **17,204,382** | ✅ exact |
| (c) 200 stipend-burners, marked — **the ceiling** | live | 18,114,739 | **17,554,739** | ❌ −560,000 |
| (d) the clear on a clean cold slot | live | 86,892 / 82,351 → **4,541** | 75,692 / 73,951 → **1,741** | ❌ −2,800 |

And the arithmetic closes with nothing left over:

```
(4,541 - 1,741) x 200 holders = 560,000 = 18,114,739 - 17,554,739
```

**One root cause, not two disagreeing measurements.** A later reader who reproduces either column
should not conclude the other was wrong, and should not pick a side.

## 2. The trigger is the marker, not `vm.cool`

Arms (a) and (b) re-cool 201 accounts apiece and reproduce **to the gas**. Arms (c) and (d) re-cool the
same way and do not. The single thing that separates them is whether a metered holder carries a live
`strandedSince` marker, and therefore whether the metered call performs the clear.

The clear's `SSTORE` goes **non-zero to zero and earns a refund**. `gasleft()` does not model refunds -
they are applied at the end of a transaction, not during it - so how much of one surfaces inside a
`gasleft()` delta is a property of the revm build rather than of this contract.
`ArgusBatchGasCeiling.t.sol:238-262` reached that conclusion first, when it widened its own floor; this
pass confirms it against two more arms that hold still, which is the control that comment did not have.

⚠️ **This explains THIS file and does not generalise.** The same sweep found a `vm.cool`-derived
transfer figure in the v4 hooked line whose *unstranded* arm - a plain ERC20 transfer that zeroes
nothing - also moves between the two binaries, by 5,600 gas. A refund cannot account for that, so at
least one further mechanism is in play there and it is **unexplained rather than guessed at**. See
`ARGUS_V4_PORTAL_CEILING_EVIDENCE.md` §1.3. The rule that holds across both is narrower and duller: a
reading taken through `vm.cool` may move between forge builds; a reading taken without it has not
moved once in anything measured here.

## 3. What was changed

**`src/ArgusDividendTracker.sol`** - the only contract natspec carrying an affected figure. The ceiling
becomes a band, **17,554,739 to 18,114,739**, with both readings, the forge version named in the source,
and the multiplication above written out so the next round cannot re-derive one figure and call the
other wrong. `{_clearStranded}`'s note becomes **1,741 to 4,541** with the refund reason attached. The
cold-EOA figures beside them are **untouched**, because they use no `vm.cool` and reproduce exactly -
which is itself the most useful thing on the page.

🔴 **The natspec edit is free, and that was established rather than assumed.** The deployed
`ArgusDividendTracker` implementation is `0xE12D948844dEb5D87A5185d8499224c2592d4AC3`
(`DEPLOYED.md`, 2026-09-02, block 18,817,852). Its runtime is **5,890 bytes**; this tree's is **7,616**.
`strandedSince` first entered the source on 2026-09-03, in a commit titled "for the next deployment",
and `4,541` on 2026-09-05. **None of this natspec is in any verified on-chain source**, so it can still
be corrected at no cost. The next deployment gets the corrected text.

And the edit moved no code. Runtime **7,616 bytes** before and after, of which a 53-byte solc metadata
block; the **7,563-byte code region hashes `d5f951abe0b6f24aa5d560126ab5890e548f6a50f6ed8686948515642b73b4cb`
on both sides**, and only the whole-object digest moves
(`9f7fae4b...` → `ea057cfa...`) because metadata digests the source text and therefore its comments.

**The six reports** are annotated in place rather than rewritten, and point here. Their figures are
struck where they are stated as headline results. Nothing is silently replaced: a round's record is
worth more standing with its correction beside it than quietly amended.

**`MEASURE_STALE_CONFIG_COST.md`** carries the same annotation for a different reason. Its **rig is
sound** - every assertion in `test/fork/MeasureStaleConfigCost.t.sol` is relational or loose, it passes
on both binaries, and its own `test_Z1` and `test_M3` invariants still hold. Only its **prose** records
a figure that does not reproduce.

## 4. What was deliberately not changed

`test/unit/ArgusMoneyPathProbe.t.sol:465` asserts `hi - lo > 5,000` against a measured 11,008. That is
2.2x of headroom on a *width* - a difference of two cooled readings, where a shift in each largely
cancels - rather than on an endpoint. Reviewed and left alone.

No assertion anywhere in the tree now pins a `vm.cool`-derived figure tightly enough to go red on the
other machine. The two that did are both closed: `ArgusBatchGasCeiling.t.sol:263` (floor 2,000 → 500,
by the earlier round, for this cause) and `AuditV4HookedPortal.t.sol`'s `test_V1a` (band widened on this
branch, same reason).
