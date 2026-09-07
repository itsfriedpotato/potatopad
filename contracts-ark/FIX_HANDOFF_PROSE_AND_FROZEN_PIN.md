# The comments were wrong and the gate was red for someone else's reason — both are closed, and the bytecode did not move

**Branch:** `fix/handoff-prose-and-frozen-pin`, cut from `verify/v4-hooked-splitter-3` @ `a24c18b`.
**Answers:** `VERIFY_V4_HOOKED_SPLITTER_REWORK_3.md` §1.7 (a false natspec) and §6 (a red gate reported green).
**Chain:** Arc mainnet 5042, fork pin 19,370,000, fork runs at `-j 4`. **Nothing broadcast, on any network.**
**Scope:** comments in one `src/` file, one tooling pin, two corrections to one report. **No behavioural change to any contract.**

---

## 0. 🔴 READ THIS FIRST — THE DEFAULT BYTECODE HASH DID MOVE, AND NOT BECAUSE I EDITED MORE THAN COMMENTS

The brief says a comment-only change must move nothing, and that if the hash moves I edited more
than comments. **The hash moved. The premise is wrong, and here is the measurement rather than the
claim.** solc appends a CBOR trailer containing an IPFS digest **of the metadata, which hashes the
source text** — so *any* source byte, comment included, moves the default hash. Diffed byte by byte:

```
runtime bytecode, default settings   34,158 hex chars both sides   (17,079 bytes)
  differing hex chars                58
  first difference at hex index      34,072   (43 bytes from the end)
  last  difference at hex index      34,135

  BEFORE tail: ...5822 1220 3c9f79a1fcd81511b20798895abb28087ce10d6d7332da4bda9921e44419ca19 64736f6c63430008180033
  AFTER  tail: ...5822 1220 e169c08b1be27113bc4f7f0baf9538b63273bd012d4a19367f993d71a5584760 64736f6c63430008180033
```

`5822 1220 <32 bytes>` is the sha2-256 multihash inside the metadata trailer. **The difference is
exactly those 32 bytes and nothing else** — the 17,036 executable bytes ahead of it are identical.
Rebuilding both sides with the metadata digest disabled removes the ambiguity entirely:

| `ArgusV4HookedSplitter`, `bytecode_hash=none` `cbor_metadata=false` | BEFORE (`a24c18b`, pristine worktree) | AFTER (this tree) |
|---|---|---|
| **runtime** sha256 | `98786b63bdfe5af82840de47902a2115ade72b4cc7e920e67f9f53875c219c96` | `98786b63bdfe5af82840de47902a2115ade72b4cc7e920e67f9f53875c219c96` |
| **creation** sha256 | `ba593f01dc13de0ef393bac38056ba3071d27f906d1e429c4570804139a7cca2` | `ba593f01dc13de0ef393bac38056ba3071d27f906d1e429c4570804139a7cca2` |

**IDENTICAL on both, 17,026 runtime bytes.** For completeness the default-settings hashes are
runtime `8182c937…caff7` → `36837ef7…b1310` and creation `e89ee158…e327d2` → `6f25971a…4edaaf`,
which is the metadata digest and only the metadata digest. The BEFORE side was built in a detached
worktree at `a24c18b` with its own `out/`, never by hashing an `out/` I did not build — F-7's rule.

Independently: `git diff -- src/` filtered to lines that are not `///` returns **0 lines.**

---

## 1. THE NATSPEC ON `_deliverPrincipal` — `ArgusV4HookedSplitter.sol:1464`

**Was** (all three sentences false of the code three lines below them):

```
///      🔴 THE RESIDUE IS MEASURED, NOT REPORTED. C-2 - a delta is an
///      instruction, only a balance is a receipt - ... the locker's RETURNED
///      `residue*` was parked as though it were money in hand. ...
///
///      What is parked is now `balanceAfter - balanceBefore` on each leg,
///      bounded above by what was offered. The locker's report is used for
///      nothing but the {PrincipalDelivered} event's `liquidityAdded` ...
```

**Now** — four paragraphs, in the file's voice. The first says what the code does: the residue comes
from the locker's RETURN, clamped to what was offered and then to what this contract holds that is
not already owed. The remaining three record **what the fix rests on**, which the verify established
and no source file carried:

- **The two bounds buy SOLVENCY, not the A-1 property.** A locker that forwards a harvest *and* the
  residue and reports THEIR SUM stays under the offer and under the free balance, so **neither bound
  binds** and the harvest is parked as principal exactly as before — measured in the verify's §1.5,
  1e23 of planted harvest parked with both bounds holding and the contract solvent throughout.
- **That shape is unreachable through the Portal** — `ArgusV4HookedPortal` clones an `immutable`
  `lockerImpl` (`:234`, `:487`), and the splitter's `locker` is written once in `initialize` (`:622`)
  with no setter. Every hostile locker in the suite arrives by `vm.store`.
- **So the property rests on two facts, not on the bounds:** the locker's report is a BALANCE READ
  (`ArgusV4HookedLocker.sol:570`, after `_increase` at `:568`, before the step-3 `_forward` at
  `:575`), and `ArgusV4LaunchToken` does not tax transfers — its header records the tax as ABSENT,
  not disabled. **Change either and the bounds keep the contract solvent while A-1 returns. An
  auditor should check them there.**

Every citation above was re-read from source in this round before being written down; that is the
defect class this round exists to close.

---

## 2. THE FROZEN-SEAM PROVER — PINNED TO `637207a`

`prove-frozen-bytecode.sh` forwards to `audit-frozen-bytecode.sh` (F-7), so the fix is in the latter
and both are fixed. **Verified before touching anything:** all ten frozen sources on this branch are
byte-identical to the merge-base `637207a`. Only `ArgusV4Portal.sol` differs from `origin/arc-chain`,
and it differs because **arc-chain moved** — four commits on 2026-09-06 (`7005d92`, `5efe9c0`,
`8b180f3`, `f4a3889`, the creator's dev buy), now 22 commits ahead of the pin.

**Was:** `mkbase arcchain origin/arc-chain` — a moving ref, with a hardcoded and stale
`audit branch (3ab6929)` in the header line. Verdict a function of the day it ran.
**Now:** `BASE_REF=${FROZEN_BASE_REF:-637207a…}`, the merge-base, and it says so:

```
== BASELINE PIN ==
  frozen baseline : 637207a  2026-09-06  /create: drop the LP fee qualifier
  why this commit : the merge-base of this branch and arc-chain - the commit
                    these ten sources were frozen against. Pinned because
                    origin/arc-chain MOVES and this gate is about the branch.
  NOTE (not a failure): origin/arc-chain is 22 commits ahead of the pin
                    (0eadf0a). If you expected this gate to
                    compare against the arc-chain TIP, that is a different
                    question - run FROZEN_BASE_REF=origin/arc-chain to ask it.

== TEN FROZEN CONTRACTS: this tree (<your HEAD>) vs pinned baseline (637207a) ==
IDENTICAL  ArgusV4Portal            d1ae7832afae53571ad29e6d
  ... the other nine ...
  10/10 identical                                                    exit 0
```

The left-hand SHA is whatever HEAD you run it from — it is printed for provenance and the verdict does
not depend on it, because the ten frozen sources are not touched by this commit. It is left as
`<your HEAD>` here rather than pinned to a literal, because a report that names its own commit goes
stale the moment that commit is amended, which is the same stale-citation class this round is closing.

**IT IS NOT WEAKENED, AND THAT IS SHOWN RATHER THAN ASSERTED.** The baseline is still an independent
tree built in its own worktree with its own `out/`; the ten sources are still compiled and hashed, not
diffed; the header now prints the real HEAD instead of a stale literal. Both of the script's own
positive controls fire:

```
CONTROL FIRES: perturbed ArgusFeeLocker 4108fb3b78466d4418c3 != eed954b52027c8dea6ed
CONTROL FIRES: perturbed ArgusV4TaxHook 0d318dd1b921ad758f93 != ba747ce3ff55c0eeec5b
```

And the direction that actually matters — **does the pinned gate still catch THIS BRANCH moving a
frozen contract?** I added a real, state-visible `uint256 public constant FROZEN_GATE_CONTROL` to
`ArgusV4Portal.sol` and re-ran it:

```
== TEN FROZEN CONTRACTS: this tree vs pinned baseline (637207a) ==
*** MOVED  ArgusV4Portal            d1ae7832afae53571ad29e6d -> cf7ffe6d4d0a573ec3ae0149
  9/10 identical                                                     EXIT=1
```

The perturbation was reverted with `git checkout --` and the tree rebuilt.

---

## 3. THE TWO CORRECTIONS TO `ARGUS_V4_HOOKED_SPLITTER_REWORK_3.md`

**§2, the near-miss.** It blamed the allocation. Struck and replaced, quoting the correction:

> 🔴 **CORRECTED — THIS PARAGRAPH BLAMED THE WRONG VARIABLE.** It previously said the allocation
> `[5000, 0, 0, 5000]` was the cause: that the principal add **reverted** there with
> `PrincipalAddFailed` … **It does not.** … the add SUCCEEDS on both, `used` is
> 777,252,271,344,023,660,155,331 on `f3969f8` and 891,555,420,597,984,686,522,058 here … **The
> cause of the original degenerate state was NOT the allocation, and it has not been established.**

The box's *purpose* survives, because the verify forced the control to fire with a locker that
forwards twice and consumes nothing — that transcript is now quoted in the box, so the section rests
on a control shown to work rather than on a story that was wrong.

**§6, the frozen seam.** It reported the gate green. Struck and replaced, quoting the correction:

> 🔴 **CORRECTED — THIS SECTION REPORTED THE GATE GREEN AND IT WAS RED.** … Run on 2026-09-06 that
> gate returned **9/10 and exit 1** — `ArgusV4Portal` MOVED — **and the cause is external to this
> branch.** … **The baseline moved; the branch did not.**

with the pin, the reason for it, and the new 10/10 transcript printed underneath.

---

## 4. BASELINES, REPRODUCED ON THIS BRANCH

| gate | result |
|---|---|
| `forge test --no-match-path 'test/fork/*'` | **576 passed, 0 failed** — 39 suites, exit 0 |
| `forge test --match-path 'test/fork/*' -j 4` | **514 passed, 0 failed** — 110 suites, exit 0 |
| `node tools/hooked-line/prove-hooked-mutants.mjs` | **44/44**, exit 0 |
| `make census` | **TOTAL VIOLATIONS: 0** (41 of 142 UNTESTED, both pins unmoved), exit 0 |
| `make verify` | **exit 0** |
| `bash tools/hooked-splitter/prove-frozen-bytecode.sh` | **10/10**, both controls fire, exit 0 |

`prove-restore-safety.sh` exits 0 with crash / signal / exit all RESTORED and its control firing.
**The endpoint was probed before any fork result was believed** — three `eth_blockNumber` calls,
`http=200` in ~0.27 s each, block advancing `0x12aa0a0 → 0x12aa0a5`. No suite hit a 429 and no suite
was re-run.

⚠️ **One thing worth knowing about the mutation harness.** Run against a *dirty* tree it reports
`43/44`, and the missing case is not a surviving mutant — all 44 print `ok`. Its last check asks git
whether anything under `src`, `test` or `tools` is modified, and it counts a dirty tree as a failure.
The 44/44 above is from the committed tree. `MA1` (A-1 restored as a balance delta) and `MA2` (F-8
reopened, solvency clamp removed) — the two mutants that guard exactly what the new natspec
documents — both went red on their named test and held their control green.

---

## 5. WHAT I DID NOT DO

`test/fork/ArgusV4HookedLine.t.sol` untouched (live merge-conflict surface). `forge fmt` not run.
No `src/` behaviour changed and no contract edited beyond `///` lines. F-2, the tick and the sell leg
not re-litigated — the verify settled what is settled and left one open design option, and that is
the client's. Nothing pushed.

**Still open and unchanged by this round:** the verify's §1.5 residual — on the locker's
`ForwardFailed` path the residue is reported but kept, which rework 2's balance delta parked as 0 and
this one parks as `min(report, free)`. Reachability is very low and it is disclosed in the verify,
not closed here.
