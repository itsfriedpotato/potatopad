## `strandedSince`: the marker now means what its comment says, and the comment is now enforced

Closes a five-stage chain on `ArgusDividendTracker`'s `strandedSince` marker: a fix, an independent
adversarial audit of it, a remediation, a verification, and this closing pass. **Base is
`arc-chain`.**

### What changed in production: nothing executable

`src/ArgusDividendTracker.sol` is **comment-only** across the whole chain.

- **0** non-comment changed lines vs `f7af48e` (filtered diff, run not assumed).
- Runtime **executable body byte-identical**: 7,563 bytes both sides, 7,616 total, only the 32-byte
  CBOR metadata hash differs at offset 7,573. EIP-170 headroom 16,960.
- **Storage layout identical to both ancestors** — `f7af48e` and the pre-fix `f4fa945`: 17 entries,
  14 slots, `strandedSince` at slot 10, compared on `(slot, offset, type, label)` plus the full
  `types` dictionary.

### Chain of custody

| stage | branch | commit |
|---|---|---|
| the change | `fix/stranded-since` | `f7af48e` |
| the audit | `audit/stranded-since-fix` | `9bdb48c` |
| the repair | `remediate/stranded-since` | `09c0b82` |
| the verification | `verify/stranded-since` | `1bc7a4d` |
| this close | `close/stranded-since` | head of this PR |

Reports in `contracts-ark/`: `STRANDED_SINCE_MEASUREMENT.md`, `STRANDED_SINCE_FIX.md`,
`AUDIT_STRANDED_SINCE_FIX.md`, `STRANDED_SINCE_REMEDIATION.md`, `VERIFY_STRANDED_SINCE.md` (on
`verify/stranded-since`, which merges alongside as the verification record), `STRANDED_SINCE_CLOSE.md`.
The audit report is byte-identical across branches (`ea1ab5de…67da75`).

### Gates

| gate | result |
|---|---|
| `forge build` | exit 0 |
| unit — `forge test --no-match-path 'test/fork/*'` | **457 / 23 suites**, 0 failed, 0 skipped |
| fork — `--match-path 'test/fork/*' --threads 1`, live Arc 5042, read-only | **266 / 48 suites**, 0 failed, 0 skipped |

419 → 457 across the chain. Nothing deployed, no transaction sent, no key used.

### The defect this closes, and the one it does not

The underlying fix: `strandedSince` was cleared **only** in `reclaimStranded`, so a holder paid in
full through `claim` / `claimTo` / `_withdrawFor` kept a live marker, lost the rest of its grace
window, and could have its entire settled balance folded away by one later failure. All five clear
sites are now covered, and the cross-address class is closed **by exhaustion — 5 of 5 sites**, not by
killing a sample of mutants.

**The residual on the F-1 machinery, in its corrected form.** Three instruments guard the
enumeration: an ABI census (a new external function fails until classified), a source scan (a payout
added inside an existing function fails), and a behavioural test that drives all seven paths. They
catch a new external function; a payout added in **any of nine spellings** of an outbound value call —
`.call{value:`, `.call{gas:, value:`, and the assembly `call`/`callcode` opcodes however the result is
consumed — with the two spellings a line-based scan cannot model refused by name; a second value call
in a clearing function (site count 4 → 5); and a payout in a base contract (the inheritance line is
pinned).

**They do not catch a clear that is present in the paying function but not on the path the value
takes.** The scan is a string scan over one file and cannot follow dataflow. A helper whose clear sits
behind a `bool` parameter — `true` from `claim` so every driven path still clears, `false` from a
hidden path — holds every count and set equality and takes the full suite green with the marker never
cleared. **That is committed as a mutant that still passes**
(`tools/mutate/mutants/path_insensitive_clear.py`, `MUT_SHAPE=parameterised_clear`) rather than
written as a sentence, so it goes stale loudly. The nine-spelling battery is
`tools/mutate/mutants/payout_shape.py`.

This matters because the previous version of that natspec paragraph claimed coverage it did not have:
the scan matched two literal binding forms, and **six of eight spellings of one identical defect took
455 of 455 green with the marker never cleared** — two of them ordinary high-level Solidity with no
assembly at all. Widening it took that to 8 of 8. That was the verification's only finding, and it is
what this pass exists to close.

### F-10 — pre-existing, out of scope, and must be decided deliberately

`claimTo` lets **anyone** drain a holder that anyone can drive: a relayer, an aggregator, or any
share-holding contract exposing a permissionless `execute(target, data)` can be made by a stranger to
call `claimTo(attacker)`, and its dividends leave. Demonstrated by a committed, green test —
`test_auditB2_aDrivableHolderIsDrainableByAnyone`. It predates this change, the marker clear that
follows it is *correct* by the fix's own argument, and it is a property of `claimTo`'s design rather
than of the marker. It is logged in `STRANDED_SINCE_FIX.md` §9 and now also in `ARC_V4_NOTES.md`, the
porter's entry point. **Whoever ports this to v4 should decide it on purpose.**

### The honest bound, not buried

**No `ArgusDividendTracker` clone has ever existed on Arc.** The only Argus-family token launched at
`dividendBps = 0`, so no tracker was ever cloned and **no path in this file has ever run against real
value** — before or after the fix. Every claim in all six documents is bounded by that.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_01ErTBkpnVuPV9TFK9DgSUwm
