## Arc has no off-switch, he has three pads — and the one power we could not bound turned out to be measurable

Closes a chain on the question *"is there an off-switch on Arc?"*: a live-state measurement, an
independent adversarial audit of it, a remediation, a verification, and a correction pass that
applies the four defects the verification found and deliberately did not fix.
**Base is `arc-chain`.**

🔴 **The headline finding of the last stage: the verification's V-1 was closed by MEASURING it,
not by hedging it.** §5 used to end *"none of those keys can stop launches on your pads either"*,
sweeping in the blacklister — the one quote-asset role the override test does not model. It is
now measured: **a blacklisted address cannot get a transaction executed on Arc at all**, 25 of 25
refused against 0 of 25 controls, block-precisely at the freeze boundary. **That is still not an
off-switch on a pad** — it stops a *person*, not a contract — and §5 now says exactly that.

### What changed in production: nothing

**Zero executable lines.** The whole chain is documents. Against `arc-chain` (`4776699`) this
branch adds **five files, all new, all under `contracts-ark/`, and modifies and deletes
nothing**:

```
A  contracts-ark/ARC_OFF_SWITCH.md              the measurement, as corrected
A  contracts-ark/ARC_OFF_SWITCH_REMEDIATION.md  the disposition of eleven audit findings
A  contracts-ark/ARC_OFF_SWITCH_VERIFICATION.md the independent re-measurement of that
A  contracts-ark/ARC_OFF_SWITCH_CORRECTION.md   the four verification findings, applied
A  contracts-ark/ARC_OFF_SWITCH_PR_BODY.md      this file
```

No transaction was ever sent, no key was ever used, nothing was deployed, and nothing under
`src/`, `test/`, `tools/` or `ark-web/` was touched at any stage.

### Chain of custody

| stage | branch | commit |
|---|---|---|
| the measurement | `measure/arc-off-switch` | `3cd47cf` |
| the audit — 11 findings | `audit/arc-off-switch` | `e39496f` |
| the remediation | `remediate/arc-off-switch` | **`1b0d804`**, tree `f409215c4b24f76d738aa335b76185a043d971bd` |
| the verification | `close/arc-off-switch` | `2bd65c5`, parent `1b0d804` |
| the correction — V-1…V-4 applied | `close/arc-off-switch` | head of this PR, parent `2bd65c5` |

**Integrity — verify this names the right tree before merging. RE-DERIVED AT THE CORRECTION
COMMIT.** 🔴 *The previous block hashed three files at `1b0d804`. The correction pass changes the
file set (four → five) and the contents of two of the files below, so that block was stale by
construction the moment it landed — this is the 26-vs-29 hazard, and it is the fourth time it has
come up in this engagement.* The four content files, by content hash. This PR body is excluded
from its own list because a file cannot contain its own hash; everything else is here:

| file | sha256 | git blob |
|---|---|---|
| `ARC_OFF_SWITCH.md` | `7ae8471e69cccbe932550a3d6b24e98bae0d027fd24a7f5327e22f8073850a18` | `fb5f5f4230e400a261d1b3ad0d9fca5e097d7059` |
| `ARC_OFF_SWITCH_REMEDIATION.md` | `2a15ac79894dad261d8830815dbc4431e5a7a9b98a752de0a9bf377af135201a` | `766789b3785148a9e618c9cd267f8ecefceb7481` |
| `ARC_OFF_SWITCH_VERIFICATION.md` | `8df25e8e5596db882bdae96f5e23a774a733c2d76b69f66b0123af061c7dff78` | `0656446b8644751636581a04c88c8e14fe720aed` |
| `ARC_OFF_SWITCH_CORRECTION.md` | `4b55a9a679e2be02a65caa91cab04e6c67a8ad72c8cf1e60c087b686a714ff3a` | `a3d77240466f3b0e73e6850c0e375316386d3d9f` |

🟢 **`ARC_OFF_SWITCH_VERIFICATION.md`'s sha256 is byte-identical to the one the verification
itself published (`8df25e8e…`), and the other three moved.** That is the check that the
correction pass did not edit the record it was correcting *against*, and it is the reason the
verification's row is worth reading twice.

Reproduce in one line — it must print exactly **five** files and the four hashes above:

```
git diff --name-status origin/arc-chain close/arc-off-switch \
  && git diff --name-only origin/arc-chain close/arc-off-switch | xargs shasum -a 256
```

*Both controls on that check fire, re-run at this commit.* **(1) A planted wrong hash is
caught:** appending a single space to `ARC_OFF_SWITCH.md` moves its sha256
`7ae8471e…850a18` → `3554ed01…f53354` and its blob `fb5f5f42…d7059` → `bc0ea69f…28e7bd0`, so
neither column survives a one-byte edit. **(2) A planted wrong count is caught:** the command
prints five rows against this branch, and the sibling branches this could be confused with print
visibly different sets — `measure/arc-off-switch` is tree `e62a536a…` with a different
`ARC_OFF_SWITCH.md` blob, `remediate/arc-off-switch` is tree `f409215c…` with **four** rows and
no `…_CORRECTION.md` at all, and `close/stranded-since` prints **511**. A PR body naming the
wrong tree, or the wrong number of files, is detectable by the command above.

🟢 **Re-verified mechanically at the correction commit, not by re-reading the table** — a checker
that parses the claimed count and the claimed hashes out of *this file* and compares them against
`git diff --name-only origin/arc-chain HEAD`. **REAL: ✓ matches, 5 files / 4 hashed. CTRL A (one
hash digit flipped): ✗ fires. CTRL B (count changed to "four"): ✗ fires.** Transcript in
`ARC_OFF_SWITCH_CORRECTION.md`. Control A's planted and real hashes differ in the **last digit
only**, so the comparison is over all 64 characters and both are printed in full — a truncated
display of that pair is indistinguishable, and a verifier that cannot show its own failure is
worth nothing.

### Gates

| gate | before (`arc-chain` tree) | after (this branch) |
|---|---|---|
| `forge test --no-match-path 'test/fork/*'` | **471 / 24 suites**, 0 failed, 0 skipped | **471 / 24 suites**, 0 failed, 0 skipped |
| `ark-web` — `npm test` | **513 tests, 492 pass, 21 skipped**, 0 failed, 86 suites | **513 tests, 492 pass, 21 skipped**, 0 failed, 86 suites |

Identical both sides, which is the correct result for a change that touches nothing
executable. "Before" was measured with the five documents removed and
`git diff --stat origin/arc-chain` verified empty in the same run. Fork suites were not run —
they need `ARC_RPC_URL` and nothing here can affect them.

### The answer

**There is no on-chain off-switch on any of the client's three Arc pads.** No owner, no pause,
no admin function, no upgrade path, no SELFDESTRUCT. A bare launch replayed as an `eth_call`
from two addresses that have never done anything on Arc **succeeds on all three pads at four
separate pins — 24 observations, no disagreement** — with three controls firing on every one,
including the refusal control returning the raw revert payload `0x35be3ac8` = `InvalidConfig()`.
He has **three** pads, not the two any operational file in the repo records. The only lever is
the front end, and the fee plumbing behind the pads is immutable and permissionlessly crankable,
so it does not go away when the front end does.

### What the audit found, and what the remediation did with it

Eleven findings. **All eleven upheld — none disputed, none downgraded.** Two blocked the push,
and both were closed by declaring an **instrument** wrong rather than the repo wrong. That is
the most comfortable conclusion available in a case like this, so the verification spent its
effort there and re-derived both from scratch.

**F2 — "this repo's source and its deployed bytecode diverge" was false, and the divergence
claim is gone.** Re-derived independently in the verification, five ways:

- Both keccaks recomputed by two routes: the source's **nine**-parameter `TokenCreated` at
  `ArgusPortal.sol:252-262` hashes to `0x875522b0…`; the audit's "source-derived"
  `0x3db8d3d2…` is the same signature with `string telegram` dropped.
- **The topic was read off the chain from a pad the remediation did not use for this test** —
  the live pad `0xBed9880A…`, with **no topic filter at all**, so the topic was discovered
  rather than looked up: tx `0xe26d110e…749618` at block 19,124,882 carries
  `topics[0] = 0x875522b0…`.
- The 17-word payload decomposed by hand: the nine-parameter layout consumes all 17 words and
  its last offset lands exactly on the last word; the eight-parameter layout consumes 15 and
  never reads two of them.
- `ark-web/lib/launchDates.ts:30-45` writes the eight-parameter string, attributes it to
  `ArgusPortal.sol`, and asserts *"the two disagree"*. **§1.4 had cited that comment as
  independent confirmation; it is where the error came from.** Its constant is nonetheless the
  correct topic, so the file behaves correctly and only its reasoning is wrong.
- **The decisive counter, re-implemented from scratch with both controls firing:** the deployed
  live pad is byte-identical to this repo's compiled `ArgusPortal` except for 29 runs inside
  spans the artifact's own `immutableReferences` declares and one 32-byte metadata hash —
  **460 differing bytes in 30 runs, zero unexplained** — and two sibling contracts
  (`ArgusFeeLocker`, `ArgusDividendTracker`) match **byte for byte including metadata**. All ten
  immutables recovered from the deployed bytes equal their `eth_call` values.

  *Controls:* flipping one byte outside every immutable span and outside the trailer →
  461 bytes / 31 runs / **1 unexplained**; the same artifact against the other pad → size
  mismatch, not a match.

**The instrument really was the thing that diverged. `§6.7` stays struck** — the `0x875522b0…`
preimage is the source's own nine-parameter declaration and was never missing.

**F3 — `collect()` does not pay him 10% of the token side. It burns it.** The remediation
replaced a source reading with the chain, and the verification re-pulled it **with no topic
filter**, so the classification below partitions everything that locker has ever emitted:
38 logs — 1 `Initialized`, 1 `PositionBound`, **9 `FeesCollected`, 18 `QuotePaid`, 9
`TokenFeesBurned`** — zero uncovered ranges and zero unexplained logs. No `QuotePayFailed`,
no `TokenBurnFailed`.

| across the nine real collections | |
|---|---|
| quote side collected | **583.78 USDC** |
| → treasury | **58.38** · → creator **525.40** · → anyone else **0** |
| token side collected | **6,984,246,765,518,076,185,592,772** base units |
| → burned to `0x…dEaD` | **the same number, to the base unit** · → paid to anyone **0** |
| cranked by | the client ×6, his treasury ×1, and **`0x54baabad…babdb` ×2 — an outside address whose entire transaction history on Arc is those two calls (nonce 2, no code)** |

The remediation also caught its own reporting artifact here: a floored integer division printed
the realised split as **9.99% / 90.01%**, which would have told the client his contract was off
by a basis point. The verification reproduced the contract's actual model —
`Σ floor(qᵢ × 1000 / 10000)` = **58,377,717**, exactly the on-chain total — and confirms the
correction: **10.00% / 90.00%**, and the 9.99% was the instrument. *(The realised aggregate is
9.9999994690%, because the contract floors per collection and the source says the remainder goes
to the creator on purpose. The printed figures are right; the remediation's word "exactly" is
the one thing in that paragraph that is not.)*

**The other nine, each verified against the code and the chain rather than against the report's
description of them:** F1 (§5 spoke for three pads where the body measured two — closed by
measuring the third, the live one, a different 16,176-byte contract) · F4 ("4.63e22 ARGUS" is
**46,255.26 ARGUS**, 0.0046% of supply) · F5 (a bare launch dies if the v3 factory or the
position manager is stubbed — the two contracts nobody had looked at; neither carries a key that
can be used to break it) · F6 (**nine** files name exactly two pads, not two files; three are
live tools, and the report card `checkup.mjs` names **no launchpad at all** for a token launched
on his own newest pad — verified against the real transaction) · F7 (deleting the hardcoded
addresses is a no-op if any of four env vars is set, and emptying the list takes the **whole
site** down at module load) · F8 (**five** privileged roles on the quote asset, not one) ·
F9 (pad 6 does expose `tokenCount()`; the cross-check is six pads, not five) · F10 ("changed
only the salt" also zeroed `value`) · F11 (everything but the off-switch verdict is single-pin,
and the pending-fee figure swings **42.7×** inside one day of chain).

### What the verification found, and what is still open

**The verification reproduces every figure in both documents.** Every pin hash, the archive-depth
controls, the full dispatch and selector surface on all three pads, the 24-observation stranger
replay **digit for digit including `predictToken`**, the opcode scan with all four unit controls
and the live proxy control, 15 proxy-slot reads with the ZeppelinOS control firing, the nine
collections, the six-pin volatility table, the five quote-asset roles, the factory and position
manager, the pad-list enumeration recomputed from the tree, and an **independent genesis→pin
census — 1,940 ranges, 0 uncovered, 235 logs, 8 emitters, per-emitter counts identical**.

It also raised four of its own, and applied none of them, because editing the document under
verification would have ended the verification's independence. **The correction pass
(`ARC_OFF_SWITCH_CORRECTION.md`) applies all four, and found two more.**

> 🟢 **V-1 — CLOSED BY MEASUREMENT, not by the hedge the verification offered.** §5's closing
> sentence, *"So none of those keys can stop launches on your pads either"*, swept the
> blacklister into a conclusion §6.11 held open: the override test replaces the quote-asset
> **contract**, modelling the admin, owner, pauser and minter, and does not model the
> **blacklister**, whose power acts on an **account**. §6.11's own control had failed, so it read
> UNMEASURED. **A different instrument answers it.** `eth_call` carrying a `from` executes
> against that block's state, and where the sender is blacklisted the node refuses to execute at
> all: **25 of 25 currently-blacklisted senders refused, 0 of 25 random controls**, with four
> firing controls — the refusal is target-independent (it fires on an empty call to an address
> with no code), it is the blacklist and not the balance (a broke unblacklisted sender is
> answered, a broke blacklisted one is not), it tracks the freeze **block by block rather than
> current state** (the only two addresses ever released are unblacklisted today and are still
> refused inside their old freeze windows and answered one block outside them, 13.8M blocks
> apart), and pure reads about the same address answer normally. The gas-token premise was
> measured too rather than carried: across six live transactions the sender's native balance
> falls by exactly `value + gasUsed × effectiveGasPrice` and the `0x3600…0000` view tracks it.
> **§6.11 is struck and rewritten, a new §6.11a carries the instrument and its limits, and §5
> now separates the four contract-scoped roles from the blacklister and states the distinction
> the finding turns on: it stops a *person* from doing anything on Arc, and leaves the pads
> running for everyone else.** Limits stated in the forwardable text: nothing was broadcast, so
> this is a refusal to execute a simulation and not an inclusion observed to fail; and Arc has
> one RPC endpoint answering today, which reports the refusal without saying why.

The other three are applied too. **V-2:** §5 now names all four `NEXT_PUBLIC_*` names in
precedence order off `arc.ts:190-193`, says the first non-empty one wins outright, and tells him
to clear every one that is set. **V-3:** the 10/90 split was re-derived from the nine on-chain
collections (`treasury × 10000 == total × 1000` is **FALSE**; realised
9.9999994690% / 90.0000005310%) and **confirmed not to reach §5**, which states the configured
rule and reports realised amounts in USDC that round correctly — so §5 was left alone and the
false "exactly" was struck where it actually lives, in the remediation. **V-4:** the tense fixed
on *"no file in your repo lists all three pads"*, §0's topic-OR set named and reproduced at block
18,819,901, and §6.13's paraphrase-in-quotation-marks replaced with the source line verbatim.

🔴 **Two further defects of the same class, found by the correction pass's sentence-by-sentence
sweep of §5** — 26 sentences read, 6 changed, 20 left as they stand. **(1) §4.1 said the §4.2
override is "strictly worse for the client than pause, blacklist or a hostile upgrade."** That is
V-1's own error one layer down in the body, and it is false: an override of a contract cannot
stand in for the freezing of an account. **(2) §5 and §2.4 both said "nine files name exactly two
pads each"; the count is TEN**, on `arc-chain` and on this branch, recomputed with `git ls-tree
-r` rather than by transcribing a table — `contracts-ark/STRANDED_SINCE_MEASUREMENT.md` was
already on `arc-chain` and was missed. The four *tools* named in the remedy are unaffected.

**Named as closed by argument rather than by measurement**, because that is the class that has
cost this engagement most: F5's *"the factory owner cannot pause, cannot remove a pool, cannot
turn off the 1% tier"* rests on selector **absence** in the runtime plus one stated inference —
a dispatch entry cannot exist without its 4-byte constant appearing in the code — which is sound
here only because the factory was separately measured not to be a proxy. And F8's *"this cannot
weaken the conclusion"* is reasoning, correct for the four contract-scoped roles and not
reaching the fifth. Both are named in the verification rather than absorbed.

### What is carried, through two layers now

Stated so "verified" is not read as wider than it is. The **count** of three pads is re-derived
here by CREATE derivation with a firing control and by an independent log census. The evidence
for its **exhaustiveness** — the deployer key's closed nonce range 0–354, all 355 transactions
classified, the CREATE closure to level 2, the pad test over all 1,048 addresses that key has
ever touched — is the audit's, and has now been carried twice without re-measurement.
~~So is §6.11's failed blacklist control.~~ **No longer carried: the correction pass re-swept the
blacklist population from genesis (421 `Blacklisted`, 2 `UnBlacklisted`, 1,946 windows; the
`blacklister()` EOA's nonce is 423, exactly those events) and re-ran the nonce comparison. The
on-chain control fails harder than reported — all 419 accounts still frozen hold a native balance
of exactly zero, so that population could not have paid for a transaction whether or not it was
forbidden one. The verdict comes from the simulation instrument instead.**

### Still not measured by anyone

Whether Arc will sequence a transaction addressed to these contracts at all (§6.12) — and the
correction pass does **not** touch this: a refusal to execute a simulation says nothing about
inclusion. Who holds any of the five quote-asset keys, or whether anyone does. The Safe's master
copy, signer set and threshold. Which `NEXT_PUBLIC_*` name is in force on the deployed service —
all four are now named for the client, but which is set lives on his service and not in this
repo. The six third-party pads' launch paths. ~~Whether the quote asset's blacklister can stop an
address transacting at all.~~ **MEASURED — moved off this list; see §6.11a and the correction
document, including what remains unestablished about it (the refusal's own error text, and a
second endpoint to reproduce it on).**

### Two defects reported and deliberately not fixed

Both are the client's files and neither was touched by any stage: `ark-web/lib/launchDates.ts`'s
comment, which still says the source and the chain disagree when they do not (§6.10); and the
four stale pad lists — `KNOWN_LAUNCHPADS` in `tools/checkup.mjs`, `PADS` in
`tools/measure/tokens.mjs`, `TARGETS` in `tools/measure/creation.mjs`, and `DEPLOYED.md` — none
of which knows the live pad exists.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_01MaV31friC42NLwZHaqeHXq
