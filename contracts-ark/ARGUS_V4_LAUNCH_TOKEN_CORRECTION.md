# The correction pass — what changed, on what evidence, and what was left alone

**Branch** `close/v4-launch-token`. **Subject** `4095ab3` ("Verified, closed, and three blind spots
named in the instruments rather than the code"). **Date** 2026-09-06.

**Why this pass exists.** The independent verification returned **SHIP WITH CAVEAT** on two caveats.
Caveat 2 was that `V4_LAUNCH_TOKEN_REPORT.md` — the document the client reads first — shipped
uncorrected, **alongside two documents saying it was wrong**. That is worse than shipping the defect
alone, because it tells the client we knew. This pass closes caveat 2 and **scopes** caveat 1 without
closing it.

**What this pass may not do, and did not:** no production contract was touched, no deployment script
was written, nothing was deployed, no transaction was sent, and
`ARGUS_V4_LAUNCH_TOKEN_VERIFICATION.md` was not edited.

---

## 0. The headline number, and it is not five

**The brief said five flagged sentences and warned that five was a count from a summary. The record
is the record: there are SEVEN, and a sweep of the rest of the document found FOUR MORE, plus one
claim that was swept and HELD.**

| | |
|---|---|
| flagged by the audit or the verification, and corrected | **7** |
| found by the sweep of the remaining sections, and corrected | **4** |
| swept and **held** — checked, strengthened, not changed in substance | **1** |
| **corrections to `V4_LAUNCH_TOKEN_REPORT.md`** | **11**, across **15 textual sites** |
| corrections to `V4_LAUNCH_TOKEN_REMEDIATION.md` | **9** |

**Where the extra two flagged ones came from.** The verification's §10 table lists five. The audit's
§F.4 table lists seven "inaccurate, overstated, or inferred-and-presented-as-measured" claims, two of
which are about the tracker's natspec and were fixed by the remediation. Reconciling the two tables
against the shipped report yields seven live report-side claims — the verification's five, plus §9's
"verified still live" (audit F.4 row 3) and §5's funding-path omission (audit F.4 row 7). **Neither
appears in the verification's list, and §9's is the most consequential single sentence in the
document.**

**Every correction is marked 🔧 in the file it lives in**, with the old text quoted, so a reader can
see what changed rather than being handed a quietly different document.

**Suites, before and after.** Baseline from the committed tree at `4095ab3`: **unit 546 / 0, fork
380 / 0, 926 green.** After: **unit 548 / 0, fork 380 / 0, 928 green.** The +2 is `test_R4` and
`test_R5`, added below. `make verify` exits 0; `prove-ordering-census` **7/7**;
`prove-tests-go-red` **12/12** (was 10/10; two cases added); `tools/v4-token/mutate.mjs`
**KILLED 24 · SURVIVED 1 (expected) · NOT_APPLIED 0 of 25**.

---

## 1. The seven flagged sentences, each verified against the code at `4095ab3` first

The brief required each to be re-verified rather than taken from the record, "because a flagged
sentence may have become true, or become false in a new way". **One had.**

### 1.1 🔴 §9 — "verified still live … still carries it". FALSE NOW, AND FALSE IN A NEW WAY.

*Flagged by:* the audit, F.4 row 3 and §F.2. **Not in the verification's list of five.**

**The shipped sentence:** *"Verified still live in `src/ArgusDividendTracker.sol` at this commit. The
only writes are `:724` (clear, inside `reclaimStranded`) and `:737` (set) … The v3 contract is not
changed by this work and **still carries it**."*

**When the audit flagged it, it was true on the subject branch and would become false on merge. The
merge has happened.** Measured on the shipping tree:

```
:724                      -> BLANK
:737                      -> a comment line
strandedSince writes      -> :599 (clear, inside _clearStranded)   :988 (set)
_clearStranded call sites -> :803  :869  :975  :1027  :1179   (FIVE)
```

**Every clause is false.** `iRedFox/ArgusPad#6`, merged as `9e803d8`, remediated the defect and moved
the lines. **The report was telling a client that a live, audited, shipped sibling contract still
carries a money defect that has in fact been fixed** — and git could never have flagged it, because
this branch does not touch that file, so the merge takes `arc-chain`'s version silently and the claim
rots with no diff anywhere. Corrected in full, and the line numbers **removed rather than updated**,
because they will move again.

### 1.2 §4 and §11 — "13 distinct claim recipients". **12.**

*Flagged by:* the audit §D.3; verification §10 row 1.

**Re-measured here rather than cited**, by re-running the remediation's independently written census
end to end — 1,743 ranges of 10,000 from the PoolManager's deployment block to the pin, 2,435
`eth_getLogs` calls, topic0s recomputed from the signature strings and asserted:

```
Transfer events 575 · mints 556 · burns 19 · PEER-TO-PEER 0
recipients incl address(0) 13 · EXCLUDING address(0) 12
non-zero claim holders (replayed) 12 · CONFIRMED by balanceOf at pin 19/19 · DISAGREEING 0
CONTROL 1 (coverage) v4 Initialize 280 · CONTROL 2 (classifier) p2p on a synthetic log: FIRES
```

The thirteenth is `address(0)`, the burn sink, and there are 19 burns so it is certainly present as a
`to`. **Three independent instruments now agree to the unit.** Two figures the original report listed
as unmeasured are now measured and were added: **zero peer-to-peer transfers, ever**, and **12
non-zero holders at the pin, confirmed against the chain**.

### 1.3 §6 and §7 — D1's margin credited to a mutant that never reaches it

*Flagged by:* the audit §F.3; verification §10 row 2.

**Re-run, not read.** R12's mutation was applied transiently to the shipped source and `test_D1` run
alone:

```
[FAIL: panic: arithmetic underflow or overflow (0x11)] test_D1_quoteDecimalsAreNotAssumed()
```

`(total * 1e12) << 128` overflows before any comparison, so the 1e-5 threshold is never reached. The
kill is real; the mechanism described is not the mechanism operating. sha256 of the tracker verified
identical after restore. Corrected in §6 and in the §7 mutation table.

### 1.4 §8 — `IN_KIND` 71,826 gas per holder, stated as a fact

*Flagged by:* the audit §B.5; verification §10 row 3.

**Both harnesses re-measured on this machine at the shipping commit:**

| harness | batch | `IN_KIND` | `QUOTE` |
|---|---|---|---|
| the report's (`test_K8`/`test_K9`) | 2 holders | **71,823** | **88,665** |
| the audit's (`test_B2`/`test_B2b`) | 20 holders | **61,115** | **77,957** |

Both sit exactly **3 gas per holder** below the pre-remediation figures, which is the expected drift
from three moved statements and is itself a consistency check. **The 17.5% spread is not two
instruments disagreeing — it is batch size**, and neither document had said so. The table now names
the harness and the batch, and the margin is reported: at the 20-holder rate `IN_KIND` clears the
60,000 the argument turns on by **1,115 gas, 1.86%**.

### 1.5 §1 and §13 — 254,169,568 wei as "the largest measured residue"

*Flagged by:* the audit §F.1; verification §10 row 4.

**Re-measured by running the audit's own `test_F6` on the fork at the pin:**

```
residue at FDV  2,500e6 : 254169568
residue at FDV 50,000e6 :  54672626
ratio x1000             : 4648
```

One point in the launch envelope, presented as a property. Corrected in both places, with what
actually generalises stated instead.

### 1.6 §8 — the stipend deletion is never named `P-5`

*Flagged by:* the audit §B.1; verification §10 row 5.

`grep -c "P-5"` over the shipped report returns **0**; the only `P-N` reference in the whole document
is one `P-4`. Measured in the tracker source: **five** distinct `P-N` declarations. Corrected — §8 now
names the deletion as P-5 and records that the header said FOUR while the code declared five.

### 1.7 §5 — the funding options omit the raid that makes one of them exploitable

*Flagged by:* the audit F.4 row 7 and §E.3. **Not in the verification's list of five.**

Both options as written pre-position value and sync it in a **separate, permissionless** call, so
whoever calls `syncDeposit` decides the share set the deposit settles against. Corrected with the
remediation's own pricing (~2% of FDV, share fraction cancels), the fix (**`deposit()` only, never
transfer-then-sync**), and the chain reason `syncDeposit` cannot simply be deleted.

---

## 2. The sweep — aperture, and what it found

**Aperture, stated so the absences mean something.** Every one of the report's 14 sections was read
end to end. Three mechanical sweeps ran under it:

1. **Every line-number citation in the report** — 29 of them — extracted by script and resolved
   against the file it names or the nearest preceding `.sol` antecedent, then each read by hand to
   check it says what it claims. *Resolving is not enough: `:765` resolves to a real line that is a
   comment.*
2. **The same sweep over all 10 Solidity files and 11 tool files this branch adds** — 25 and 1
   citations respectively.
3. **Every quantity re-derived where it was cheap**: the two gas harnesses, the residue at two FDVs,
   R12's kill mechanism, the whole 6909 census, the four v4-shaped emitters on Arc, and Arc's archive
   depth at eight blocks.

**What the aperture does NOT cover, stated as a limit:** the audit, the remediation and the
verification were read for what they say *about the report*, not swept for their own internal
claims — except where a correction to the report required it (§3 below). Prose claims with no number
in them were read but are not mechanically checkable, so "swept" there means "read", not "measured".

### 2.1 🔴 Six more stale citations, all into the file the audit flagged — and only two were on the list

The audit flagged the `:724`/`:737` pair in §9. **Every other citation into `ArgusDividendTracker.sol`
in the report was wrong too, and nobody had looked:**

| cited | for | actually at |
|---|---|---|
| `:276` | `setShare` is `onlyToken` | `:450` — `:276` is a comment |
| `:345-359` | lazy pool discovery in `setShare` | `_syncPool` is at `:519` |
| `:261-265` | `initialize` writes five exclusions | `initialize` `:424`, the writes `:435-439` |
| `:357` | `_syncPool` writes the pool | `:519`+ |
| `:757` (§13) | `reclaimStranded` excludes | `:929` — `:757` is `withdrawDividends` |

**Six citations, six wrong, one flagged.** Every underlying claim was re-verified and **all of them
hold** — only the numbers were wrong. Removed rather than updated, per the rule the audit's own F-4
case 1 established.

### 2.2 🔴 §3's "structurally unreachable" — a headline whose condition the chain does not satisfy

The report argues that a rival pool cannot dilute the reward denominator because *"under v4 every
pool's inventory sits inside the one excluded PoolManager, so the class is structurally
unreachable."* **The tracker excludes exactly one venue, and that venue is the launch token's own
`poolManager` immutable.** The claim is true only for pools on the venue that immutable names.

Re-read live on Arc 5042 by this pass:

```
0x8366a39cc670b4001a1121b8f6a443a643e40951   24,009 bytes   keccak 0xbd3881180b547f5f…
0x5c72fbe6dbbbc4fd8f98d754db8720feb7a83fa8   24,009 bytes   keccak 0x6af3562934e317d2…
```

**Two contracts of exactly the same runtime size, different bytecode, both emitting v4 `Initialize`
and ERC-6909 `Transfer`.** Corrected, with the measurement, and pointed at the deploy-gap document.
The report's disclosed residual — a *v3* pool would be an unexcluded shareholder — is real; **a second
v4 PoolManager is the nearer neighbour and was named nowhere.**

### 2.3 §10 and §14 — counts that were true of their own branch and are not true of this PR

§10's table and §14's reproduce block carry 454 / 372 / 826. On the shipping tree the same commands
print 548 / 380 / 928. **§14 is the sharper case: it is an instruction, so a reader following it gets
numbers that do not match and no way to tell drift from defect.** Both corrected, both figures given,
and §14 gained the two commands it never listed (`make census`, `make prove`).

### 2.4 🟢 §13's archive-depth claim — SWEPT AND HELD

The report claims Arc serves archive state "at least 18M blocks deep — effectively full history" off
two probes. **Probed deeper here rather than accepted:** `eth_getBalance` on the PoolManager at
blocks 19,370,000 / 15M / 10M / 5M / 2M / 1,374,679 / 500,000 / **100**, and the value **varies
correctly** — zero before its deployment block 1,948,056, non-zero after. These are real historical
reads, not a shim returning a constant. **The claim holds and its evidence was strengthened rather
than its wording changed.** Recorded here because a sweep that only reports hits is not a sweep.

---

## 3. The three the verification named as needing a decision

### 3.1 The census: `UNTESTED` counted as a pass. **DECISION: disclose and pin. NOT a hard failure.**

**Measured first.** On the clean tree the census reaches **76 paths**, of which **16 are
`UNTESTED`** — and they are `withdraw`/`withdrawFor` on the v4 tracker, `withdrawDividends`/
`withdrawDividendsFor` on the v3 one (**both permissionless payout entry points on each**), all four
`collect` paths across both fee lockers (**the fee harvest**), `_splitQuote` ×4, `launch` via
`_devBuy`, `dispatch` via `_push` and `swapBack` ×2. `TOTAL VIOLATIONS: 0` was the whole summary.

**The Bottom line is fixed.** It read *"This one asks where inside a function the write sits relative
to the send"* — no scope. It now carries both conditions its own §2.2 implies: **the commit block**,
and **the 60 of 76 paths where a failure branch exists to read at all**, with both blind spots
demonstrated inline.

**The decision, and the reasoning, because the brief asked for it either way.**

**No, `UNTESTED` should not be a per-row hard failure.** Three reasons, in order of weight:

1. **It is a verdict about the instrument's reach, not about the code.** A caller that sends through
   an internal helper has no failure branch of its own — the `if (!ok)` is inside the helper. There is
   **no edit to `ArgusV4FeeLocker.collect` that would clear it.** Failing the build on it reports the
   instrument's blind spot as the code's defect: the same category error as counting it as a pass,
   inverted.
2. **It would be red on the shipped, correct tree.** 16 of 76 today. A gate that is red on correct
   code is a gate everyone learns to type past — the "preflight expected to be red" failure this
   programme has already documented.
3. **It is not actionable, and what IS actionable is growth.** A new unexamined path, or an existing
   one changing shape, is a real signal.

**Yes, the count must be loud and pinned.** Implemented: the census now prints a verdict tally, a
`UNTESTED: N of M` line, and **the list of paths**; `--expect-untested 16` pins it **exactly, in both
directions**, matching `--expect-contracts` (which has already fired in anger here). Exact rather
than a ceiling so that *widening* the instrument also forces the number — and the sentence quoting
it — to be re-stated. `make census` passes it. **Proved firing:** pinned at 15 → exit 2 with *"a path
that used to be examined is not any more"*; pinned at 17 → exit 2 with *"the census can now see more
than it could"*.

🔴 **And the honest limit, written into the instrument itself so its own headline does not outrun its
body: THE PIN DOES NOT CLOSE THE `withdrawFor` CASE.** Move the money defect into `withdrawFor` and
the count is still 16, the census still exits 0, and only the behavioural tests go red. Closing that
needs the **failure path followed transitively through the internal call** — the callee's `if (!ok)`
treated as the caller's — which is a real extension of the analysis and is **not in this pass**. It is
named in the census header, the Makefile and the remediation's Bottom line, with what it would take.

### 3.2 `test_R3`: a four-literal blacklist wearing a universal name. **MADE UNIVERSAL.**

As shipped it checked four strings — `:724`, `:737`, `:599`, `:988` — under a name and a record
sentence that both claimed universality, and `:803` walked past it green.

**It is now the claim:** scan for a `:` immediately followed by a digit, anywhere in the file, require
zero. Renamed `test_R3_theTrackerCitesNoLineNumberAtAll`. Measured before writing the rule: the count
was already **0**, so this pins a property the file has rather than demanding a change. Blunt on
purpose — a blunt rule the same shape as the claim beats a precise one narrower than it, and a false
positive is a build failure naming the file, which is the cheap direction to be wrong in.

**New prover case `M9b` plants `:803` specifically.** `M9` only ever proved the test could catch a
citation it had been told about; M9b is the difference between a blacklist and a rule.

### 3.3 The stale citation at `AuditV4LaunchToken.t.sol:268`. **FIXED, AND THE CLASS CLOSED.**

Confirmed at the shipping commit: `:765` is a **comment**; `_exclude`'s call site is `:822` and its
definition is `:455`. The substance — one call site, inside `reclaimStranded` — re-derived and holds.
**The same two wrong numbers were in the remediation's §1.5, plus a third (`:323-329` for
`initialize`'s exclusion writes, really `:361-365`); all corrected.**

The citation is **replaced by the property**, not by better numbers. And because C-3's real finding
was *"nothing on the branch can see it"*, a guard now exists:

- **`test_R4_noBranchOwnedFileCitesALineNumberIntoTheTracker`** — no file this branch owns cites a
  line number into `ArgusV4RewardTracker.sol`. **It went RED on the shipped tree** before the fix,
  which is the required red-first proof. Prover case **M9c**.
- **`test_R5_control_bothCitationDetectorsFireOnAPlantedCitation`** — in-run positive control for both
  scans, including on `:803`, plus a negative case (`a:b`, `1 : 2`) so the detector is not saturating.
- `foundry.toml` gained **read access to `./test`**, without which a guard on the branch's own test
  sources cannot work. Narrowing it back is proved loud: prover case **M6**'s matcher was widened to
  cover `RemediateNatspec`, so the permission this pass depends on cannot be quietly removed.

**The full sweep result: `:268` was the ONLY wrong citation in the branch's Solidity.** All 25
citations across the 10 Solidity files were resolved and read; the other 24 point into the frozen
`ArgusV4Portal.sol` and `ArgusV4FeeLocker.sol` and **every one says what it claims** (spot-checked by
hand: `:641` is the `msg.sender` passed as `owner`, `:622` the locker's `creator`, `:772` the residue
burn, `:833` the anchor, `:556-566` `_splitQuote`, `:618-633` `_burnTokenSide`). The single hit in
the 11 tool files is the `M9` mutant's own payload, not a citation.

---

## 4. Caveat 1 — scoped, not closed

`ARGUS_V4_LAUNCH_TOKEN_DEPLOY_GAP.md`. **No deployment script was written**, per the brief.

**What it establishes that was not previously known.** The verification measured `poolManager` and
`quoteAsset`. This pass probed all four immutables in both shapes and built the silence matrix:
**three of the four are SILENT when miswired**, and the worst was on nobody's list —

🔴 **A codeless `trackerImpl` launches cleanly and installs a DEAD reward tracker.** `Clones.clone` of
a codeless address is a valid EIP-1167 proxy; a `DELEGATECALL` to a codeless target **succeeds** with
empty returndata; `initialize` returns no values, so nothing fails. The launch completes, the token
records a non-zero `rewardTracker` and a reward mode, every share sync is swallowed by the
`try`/`catch` that exists to stop a bad tracker bricking transfers — **and the token would look
correct in a block explorer and pay nobody, forever.**

**Two of my own predictions were refuted by the measurement**, and both in the interesting direction:
I expected the codeless `launchConfig` to be swallowed by `_wireRewards`'s `try` and silently produce
a no-rewards token — it **reverts**, because Solidity's `extcodesize` check for a high-level call with
return data sits *outside* the `try`. And I expected the codeless `trackerImpl` to revert.

The document names which immutable must equal which deployed address, which are unchecked, the eight
assertions a preflight would have to make (**the single highest-value one is one `eq`:
`token.poolManager() == portal.poolManager()`**), the cheap partial if the date binds, and a cost
estimate labelled as an estimate.

---

## 5. Tree integrity, recomputed and mechanically checked

The PR body's integrity block described `a68ffec` and **went stale the moment this pass edited eight
files and added three** — the same class as every other drifted number in this engagement, except
that this is the block a reader uses to decide whether to trust the rest.

Recomputed, and a checker written rather than a number retyped:
**`tools/correct-v4-token/verify-pr-manifest.mjs`** reads the claimed hash, file count and tree object
out of the PR body, recomputes all three **from the committed tree** (`git show <rev>:<path>`, never
the worktree — a worktree read would pass while the commit was wrong), and exits non-zero on any
mismatch. **The count is checked separately from the hash on purpose: a hash cannot fail on a file
that was never in the set.** The PR body is the only exclusion — it cannot contain its own hash — and
the exclusion is asserted rather than assumed.

**Proved firing, both ways, exactly as the brief required.** Transcripts, run against the committed
correction commit, with the PR body restored byte-for-byte afterwards and `git status` clean:

**The true block:**

```
  changed files   : 30
  PR body present : yes - EXCLUDED from the manifest, it cannot contain itself
  manifest files  : 29

AGAINST THE PR BODY
  OK    manifest hash
  OK    manifest file count
  OK    tree object of 4095ab3
The integrity block describes this commit. exit 0
```

**Planted wrong hash** — the manifest hash's last hex digit flipped, nothing else touched. *(The
literal digits are elided here on purpose: this file is INSIDE the manifest, so writing the hash into
it would change the hash it quotes. The live value is in the PR body, which is outside the manifest
for exactly that reason.)*

```
AGAINST THE PR BODY
  FAIL  manifest hash
          body says : <manifest hash, last digit flipped>
          tree says : <manifest hash>
  OK    manifest file count
  OK    tree object of 4095ab3
1 MISMATCH(ES). ... exit 1
```

**Planted wrong count** — `(29 files)` → `(28 files)`, **hash left correct**:

```
AGAINST THE PR BODY
  OK    manifest hash
  FAIL  manifest file count
          body says : 28
          tree says : 29
  OK    tree object of 4095ab3
1 MISMATCH(ES). ... exit 1
```

🔴 **The second transcript is the one that justifies checking the count at all: the hash reads OK
while the block is wrong.** A hash is computed over the set it is given, so it can never fail on a
file that is missing from that set — which is precisely how the previous block came to omit
`foundry.toml` and still verify against itself.

**The changed set against `origin/arc-chain` is 30 files** — 28 additions and 2 modifications
(`Makefile`, `foundry.toml`) — of which 29 are in the manifest. The correction commit itself
modified 9 files and added 3.

---

## 6. What I got wrong, and what I left alone

**Wrong, corrected in place rather than buried.**

1. 🔴 **`vm.expectRevert` armed on a `new`, for the third recorded time in this engagement.** My
   deploy-gap probe's control armed the cheatcode on a helper whose first statement is
   `new ArgusV4LaunchToken(...)`; it caught the **contract creation** and reported *"next call did not
   revert as expected"* about a constructor that was never meant to. The code was right and my harness
   was wrong. The report's §12 and the close pass both record this exact trap; it is a standing hazard
   of this codebase's test style, not a one-off.
2. 🔴 **My own new guard failed on my own explanation of it.** The first draft of `test_R4`'s natspec
   and of `test_R5`'s control string contained live citations into the tracker, so `test_R4` went red
   on `RemediateNatspec.t.sol` itself. **This is the second generation of a trap the remediation
   already recorded** — *"my own replacement prose still contained the literal `:724`/`:737` while
   explaining that they should not be cited."* Both needles are now assembled from fragments at run
   time. **Caught by the instrument, not by review.**
3. **I broke two prover cases and the harness said so.** `M6`'s `foundry.toml` anchor stopped matching
   when I widened `fs_permissions`, and `M9`'s `mustSay` quoted an assertion message I had changed.
   Both surfaced as `MUTANT NOT APPLIED` / `red for the WRONG reason` rather than as silent passes —
   the harness's `NOT_APPLIED` discipline doing exactly its job.
4. **My first `M6` fix was wrong in the other direction.** I added `test_R3`/`test_R4` to its
   `mustFail` while the case's matcher still selected only `AuditP4Instrument`, so they could not go
   red because they never ran. The fix was to widen the matcher, not to drop the expectation — my
   `./test` permission really is load-bearing for `test_R4` and narrowing it must be loud.

**Left alone, deliberately.**

1. **`ARGUS_V4_LAUNCH_TOKEN_VERIFICATION.md`** — the brief forbids touching it, and a verification
   edited by the party it verified is not one.
2. **Every production contract.** The correction pass changed no `src/` file. The 926 → 928 delta is
   entirely two new documentation guards.
3. **`ArgusV4Portal.sol:113-116`'s now-false "the number of contracts under `src/` implementing
   `0xc4ee371e` is ZERO"** — the Portal is frozen, this branch may not touch it, and
   `ArgusV4LaunchToken.sol:15-21` already quotes and falsifies it at the point of falsification.
   Still guarded by no test. Reported, not fixed.
4. **The 24 correct line-number citations into the frozen Portal and locker.** A universal ban across
   the branch's Solidity would delete working navigation into files that are byte-identical across
   every commit in this PR, in a pass whose point is that the code is right. `test_R3` is universal
   over the tracker; `test_R4` bans citations *into* the tracker. The frozen files' citations were
   swept and verified instead.
5. **The missing payout-side scale mutant** (`F2-scale-defect-on-the-payout-side-that-cannot-overflow`)
   — the one that actually exercises D1's margin. `tools/v4-token/mutate.mjs`'s scale mutants are all
   on the accumulator. Named in §6 of the report as a gap; adding it is a change to the mutation
   harness's scored population and would move a published table.
6. **`tools/v4-token/mutate.mjs`'s R12 `why` string** says the scale is introduced "on the payout
   path" while the mutation is on the accumulator — the same confusion that produced the report's
   error. One word, in a tool, not client-facing. **Flagged here, not changed**, because editing the
   mutant's metadata in the same pass that corrects the report's description of it invites exactly the
   circularity this programme keeps finding.
7. **The transient probes.** Six deploy-gap probes and one R12 application, written, run and deleted
   in the same session; `src/` verified byte-identical afterwards. Not shipped, because they would
   move the suite count the before/after comparison depends on. **They should be lifted into the suite
   as the negative controls costed in the deploy-gap document; that is a separate change.**
8. **The 16 `UNTESTED` paths themselves.** Disclosed and pinned, not closed — §3.1.
