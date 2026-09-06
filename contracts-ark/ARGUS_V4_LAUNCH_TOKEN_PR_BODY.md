# `ArgusV4LaunchToken` — the seam closed, the `strandedSince` money defect fixed, and an instrument that can see it

**Base:** `arc-chain` (`4776699d7310a10cf2d3e248b434931948fb200c`) · **Head:** `close/v4-launch-token`, cut from `remediate/v4-launch-token` @ `a68ffec`
**Chain:** Arc mainnet, chain id **5042** · fork pin **19,370,000**, hash `0x1318924bb5473a04c262c2080a8d135122af7dde365c79316285d2d5143cbe68`
**Merge shape:** `git merge-base arc-chain <head>` **equals `arc-chain`** ⇒ fast-forward, zero conflict.
**Nothing is deployed. No transaction was sent by any pass. Every RPC call was read-only.**

---

## Verdict on the 16 September gate

🟡 **SHIP WITH CAVEAT.**

**Caveat 1 — the deployment does not exist on paper.** The three production contracts this PR adds
have **no deploy script, tool, preflight or runbook anywhere in the repository**, and they carry
**four permanent setter-less constructor immutables**, two of which are unchecked against the
deployment they must match:

- **`quoteAsset`** — nothing requires it to be the asset the frozen Portal pools against.
- **`poolManager`** — nothing requires it to be the venue the Portal pools *on*, and this one is
  measured to matter: a launch token wired to a different v4 venue leaves the Portal's actual
  PoolManager an **ordinary shareholder in the reward denominator**, and a `poolManager` with **no
  code at all** launches cleanly. The frozen Portal cross-checks its own PoolManager against a
  StateView (`ArgusV4Portal.sol:511`); the token has no equivalent.

This is not a hypothetical typo: an address-unfiltered census run for this PR found **a second
contract on Arc with a PoolManager-sized 24,009-byte runtime emitting both v4 `Initialize` and
ERC-6909 `Transfer`**. Every instrument in this engagement so far has been pointed at one venue by
a hardcoded constant. The comparison that makes the gap concrete: the v3 tax line has
`script/DeployArgus.s.sol`, broadcast on Arc three times, **and** a preflight tool in front of it.
The v4 launch-token line has neither.

If the gate is *deliver the audited, remediated code*, it is met once caveat 2 is closed and
merging is safe. If it includes *deploy*, it is not met, and the gap is not a code defect.

**Caveat 2 — two things must be edited before this goes in front of the client**, neither of them code:

1. **`V4_LAUNCH_TOKEN_REPORT.md` ships uncorrected**, alongside two documents that say it is wrong.
   Five sentences the audit and the remediation both identified are still in it: `:517` "13
   recipients" (it is **12**), `:355`/`:396` crediting `R12` with a kill that happens by overflow
   panic before the margin it cites is reached (**re-measured here, not inherited**: `R12` applied
   to `src/` makes `test_D1` die with `panic: arithmetic underflow or overflow (0x11)`), `:458` the
   71,826 stipend figure the audit re-measured at 61,118, the residue presented as a property (it
   moves 4.648× with opening FDV), and **zero** mentions of `P-5`. The remediation discloses this (§8 item 9) and declines to fix
   it because it does not own the file — correct process, but a client reads the report first.
2. **Three sentences in `V4_LAUNCH_TOKEN_REMEDIATION.md` whose condition did not survive into the
   headline** — the census claim, the `test_R3` claim and "the reason is measured". All three are
   itemised in `ARGUS_V4_LAUNCH_TOKEN_VERIFICATION.md` §5–§6 with the mutation that shows each.

---

## What this changes

`ArgusV4Portal` has shipped with an open seam: `IArgusV4LaunchToken.initialize(...)` =
`0xc4ee371e`, with the Portal's own natspec recording that the number of `src/` contracts
implementing it was **zero** and the only implementation in the repository was a test double.
This PR closes it with a production implementation, and fixes a money defect an independent
audit found in the reward tracker that ships with it.

**Three production contracts, all additions:**

| file | what |
|---|---|
| `src/ArgusV4LaunchToken.sol` | the production `tokenImpl`: fixed-supply ERC-20, holder rewards, **no transfer tax** (a transfer tax cannot survive v4 — an ERC-6909 claim settlement never runs `_update`) |
| `src/ArgusV4RewardTracker.sol` | pro-rata holder rewards, ported from the live `ArgusDividendTracker` with **five** named departures |
| `src/ArgusV4LaunchConfig.sol` | where a creator writes the reward mode for their own next launch, because a frozen seam cannot carry a per-launch flag |

**Relative to `arc-chain` this PR modifies no existing production contract at all.** Every `src/`
change is a new file. The five frozen files (`ArgusV4Portal.sol`, `ArgusV4FeeLocker.sol`,
`ArgusTaxToken.sol`, `ArgusPortal.sol`, `test/utils/ArgusV4LaunchTokenMock.sol`) are byte-identical
across the subject commit, `arc-chain` and this head.

### The defect that was fixed

`ArgusV4RewardTracker._payOrPark` called `_clearStranded(user)` **before** a send that
deliberately does not revert. When the send failed, the park branch restored `pending`,
`totalPaid` and `accountedBalance` — three of the four fields it had written — and not the fourth.
So **a payout that moved no value erased the marker that starts the 30-day stranded grace
window.** Consequences, both reproduced: stranded value could be held permanently unrecoverable by
one always-failing permissionless call per window, *and* — because `reclaimStranded` is the only
post-launch path to `_exclude` — a permanently unpayable holder stayed in `totalShares` forever,
diluting every honest holder on every future deposit.

**The fix is three lines moved**, in `claim`, `claimTo` and `_payOrPark`: the clear now sits after
the send, unconditionally, in all three. The two paths that revert gain nothing functionally; they
gain that there is no longer a correct-looking pattern to copy from — `_payOrPark` **is** `claim`
with the revert replaced by a park, and that single edit is what created the defect.

The four demonstrations invert. Ten simulated years of griefing now redistribute **exactly** what
the ungriefed control does — not a smaller difference, none.

---

## Gates, all re-run independently on the merge candidate

| gate | result |
|---|---|
| unit suite (`--no-match-path 'test/fork/*' --threads 1`) | **546 passed, 0 failed, 0 skipped**, 37 suites |
| fork suite, end to end at the pin (`--threads 1`) | **380 passed, 0 failed**, 77 suites |
| `make census` (ordering + restoration, `--expect-contracts 10`) | 10 contracts discovered, **0 violations**, exit 0 |
| `prove-ordering-census.mjs` | **7/7**, incl. the real pre-remediation v3 tracker as a historical control |
| `prove-tests-go-red.mjs` | **10/10**, each red on the sentence naming the property |
| `tools/v4-token/mutate.mjs` | **KILLED 24 · SURVIVED 1 · NOT_APPLIED 0 of 25** |
| `make verify` | **exit 0** |

**Before and after are the same numbers, and that is the point:** the close pass changed no code.
Both figures were produced from the committed tree, single-threaded, against
`ARC_RPC_URL=https://rpc.arc-scan.org`.

---

## Integrity

**Code tree object at `a68ffec`:** `c850e71351cfd9a40b13eb92da1545a5d6aebce9`
(`git rev-parse a68ffec^{tree}` — this branch's tree, not the audit's or the subject's).

**Manifest hash over the changed set** — sha256 of the sorted `"<sha256>  <path>"` lines for the
**24** files `arc-chain..a68ffec` changes, each blob read from the commit rather than the worktree:

```
a7d4ad84ffebc3de5b34a47bd2b56987818661980d75fe20c962cd129b771ba1   (24 files)
```

Reproduce:

```
for f in $(git diff --name-only arc-chain a68ffec | sort); do
  printf "%s  %s\n" "$(git show a68ffec:"$f" | shasum -a 256 | cut -d' ' -f1)" "$f"
done | shasum -a 256
```

**File count in this PR: 26** — those 24 (23 additions + `contracts-ark/Makefile` modified), plus
the two close documents added by `close/v4-launch-token`:
`ARGUS_V4_LAUNCH_TOKEN_VERIFICATION.md` and `ARGUS_V4_LAUNCH_TOKEN_PR_BODY.md`. The manifest hash
deliberately covers the 24 and not the two, so that it is computable from `a68ffec` alone and does
not have to contain itself.

Per-file sha256 for all 24, the frozen-file table, and **a control that fires** (the same hash
procedure run against the two files that did change, showing it detects a difference) are in
`ARGUS_V4_LAUNCH_TOKEN_VERIFICATION.md` §8.

---

## What the close pass attacked, and what it found

Eight adversarial mutants, sharing no code with the remediation's own harnesses. Each applied one
transient `src/` edit, ran the probes, restored unconditionally and re-verified sha256. **`src/`
was byte-identical after every case, and the working tree is clean.**

**Held** (6 of 8):

- A new external payout under a **different name** (`rescueTo`, not the `sweepTo` the remediation's
  own mutant uses) is caught in both layers — the census fires RULE 2, and the surface test fires
  on its **size** assertion rather than on the hardcoded name. F-5's closure is not name-bound.
- Moving the park restore **behind an internal call** does not evade RULE 1 — it still reports
  `strandedSince is NOT restored on the failure path`. The census follows writes transitively.
- An emptied `_clearStranded` and a silenced `ShareSyncFailed` are both caught (by the subject's
  pre-existing `test_P4` and `test_G2`).
- The two surface pins the remediation's own prover never shows red (`S3`, `S4`) **do** go red when
  a function is added to the contracts they pin. Every added test that can go red has now been
  shown to.

**Two blind spots, both in instruments, neither in a contract:**

- 🟠 **The ordering census is green on the same money defect, twice.** (a) Moved one statement
  higher — *above* the `if (amount == 0) return 0;`, outside RULE 1's commit block — `make census`
  reports **0 violations and exits 0**. (b) Larger: the census classifies **16 of the 76 paths it
  walks** as `UNTESTED (low-level send whose success is never read)` **and counts every one as a
  pass**. Those 16 include `withdraw` and `withdrawFor` — both permissionless payout entry points —
  and all four `collect` paths on both fee lockers, i.e. the fee harvest. Moving the identical
  defect into `withdrawFor` leaves `make census` green and exit 0. Both times the behavioural layer
  catches it. **The two-layer claim is true; the one-layer summary is not, and `TOTAL VIOLATIONS: 0`
  currently hides `UNTESTED: 16`.** The cheap fix is to gate on that count the way the census
  already gates on `--expect-contracts`.
- 🟠 **`test_R3_noLineNumberIsCitedIntoTheV3Tracker` is a four-literal blacklist.** A citation of
  `:803` — a real current call site in the file it polices — leaves it green. It is live for the
  four it knows and dead for everything else.

**A third, found by dropping an assumption rather than by mutating:** the ERC-6909 census was
re-derived here for the third time and — unlike both prior instruments — **with no address
filter**. Every headline figure reproduces to the unit (575 transfers, 556 mints, 19 burns, **0
peer-to-peer ever**, **12 recipients not 13**, 280 `Initialize` as the coverage control, and all 19
non-zero `(owner, id)` pairs confirmed by `balanceOf` at the pin). What the filter was hiding is
that **three** contracts emit ERC-6909 `Transfer` on Arc and **four** emit v4 `Initialize`, one of
them with the canonical PoolManager's exact 24,009-byte runtime size and a different bytecode hash.
The tracker excludes exactly one venue. That is caveat 1's `poolManager` half, and it is why it is
a caveat rather than a note.

**And the class it was meant to close came back in its own new work:** `AuditV4LaunchToken.t.sol:268`
says *"(measured: one call site, `ArgusV4RewardTracker.sol:765`)"*. At this commit `:765` is a
comment; the call site is `:822`. The substance is right and re-derived; the number is not, and the
word attached to it is "measured". `test_R3` is scoped to the *other* file, so nothing on the
branch can see it.

---

## The two questions a reviewer will ask

### Does the launch-token seam inherit the Portal's hardcoded USDC?

**No, and it is measured rather than argued.** The Portal's six-decimal-ness is an **address
binding** (`ArgusUnits.USDC` at five sites), not an arithmetic one — its executable code contains
zero occurrences of `1e12`, `SCALE`, `toUsdc6` or `toNative18`. The tracker takes the payout asset
as a parameter, records its `decimals()` and **never scales by it**.

Driven end to end at five decimal scales — quote assets at **0, 2, 6, 8 and 18 decimals**, two
holders with half the supply each: every holder was paid **exactly half the pot in that asset's own
units**, at every scale. Above 18 decimals, and for a quote asset that cannot answer `decimals()`
or has no code, the launch is a **hard refusal at `initialize`**, not a silent mis-scale.
`IN_KIND` ignores `quoteAsset` entirely.

**So a non-6-decimal quote asset is reachable and is not a money defect** — the arithmetic is exact
at every scale. What it reaches is the deploy-time gap in the caveat above.

### Can the harvest brick?

**Park, not revert — against a reverting payout asset and a false-returning one, both measured on
the keeper batch path.** A hostile asset armed against one holder in a two-holder `distribute`
leaves the batch returning `paidCount == 1`, the other holder paid, the blocked holder's value
parked.

**One exception, and it is bounded:** an asset that **burns all the gas** takes the batch out of
gas rather than parking, because `_transfer` is a raw `call` with no gas cap (P-5 deleted the
stipend). **This is not reachable on the intended deployment** — the payout asset is either the
launch token (a plain OpenZeppelin `ERC20`) or `quoteAsset`, and with `quoteAsset = 0x3600…0000`
there is no such asset to reach. It is listed because it composes with the caveat: *the one
deploy-time parameter nothing checks is the same one that could turn a parking payout path into a
bricking one.*

The reward line's funding was re-enumerated from the tracker's live surface: **four paths, all
permissionless, none of them a protocol path**, and six admin-shaped funding spellings probed with
**0 reachable** against a live control. `ArgusV4FeeLocker.sol` contains no reference to a tracker.

---

## What remains unmeasured, by every pass including this one

1. **Arc's node-level blocklist.** Not emulable on a fork. F-1's reproduction models an unpayable
   holder with an asset returning `false`, which exercises the branch faithfully and is **not
   evidence about the blocklist**. **F-1's reachability on the real chain rests on it; the
   correctness of the fix does not.**
2. **`0x3600`'s failure semantics** — proxy-shaped code with zero EIP-1967 slots, node-implemented.
   The fix is correct under both revert and false-return.
3. **Nothing is deployed.** "It launches" is a statement about block 19,370,000 on a fork.
4. **F-2's cost rate.** The gain side is exact; the ~2%-of-FDV raid threshold is arithmetic on a
   modelled round-trip cost, not a measured profit.
5. **No mutant is scored against the fork suite** — 1,134 lines with zero mutation coverage.
6. **The `heldPayout` bank** is still not entered by the solvency invariants.
7. **This repository has no CI runner** — zero workflow files outside vendored `lib/`, re-verified
   with a positive control. Every gate above runs only when a person types it.

---

Full method, every measurement, the six mutants and the third independent ERC-6909 census are in
**`contracts-ark/ARGUS_V4_LAUNCH_TOKEN_VERIFICATION.md`**, added by this PR.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_01TvvzPDCYADyzHEu8N4uuz3
