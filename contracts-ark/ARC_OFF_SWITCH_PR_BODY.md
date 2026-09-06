## Arc has no off-switch, he has three pads — and the instrument that said the repo diverges was the thing that diverged

Closes a three-stage chain on the question *"is there an off-switch on Arc?"*: a live-state
measurement, an independent adversarial audit of it, a remediation, and this verification.
**Base is `arc-chain`.**

### What changed in production: nothing

**Zero executable lines.** The whole chain is documents. Against `arc-chain` (`4776699`) this
branch adds **four files, all new, all under `contracts-ark/`, and modifies and deletes
nothing**:

```
A  contracts-ark/ARC_OFF_SWITCH.md              the measurement, as corrected
A  contracts-ark/ARC_OFF_SWITCH_REMEDIATION.md  the disposition of eleven audit findings
A  contracts-ark/ARC_OFF_SWITCH_VERIFICATION.md the independent re-measurement of that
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
| this close | `close/arc-off-switch` | head of this PR, parent `1b0d804` |

**Integrity — verify this names the right tree before merging.** The three content files, by
content hash. This PR body is excluded from its own list because a file cannot contain its own
hash; everything else is here:

| file | sha256 | git blob |
|---|---|---|
| `ARC_OFF_SWITCH.md` | `f011e92c48663c7360d7b1a6e3396e7c85dc4bf36d153ae97ba1d6af7a3bb2ec` | `9b30f3bdc66e18eeb72d0e8644915970d009053d` |
| `ARC_OFF_SWITCH_REMEDIATION.md` | `ccc4e9af0ba0688383f6e9cf8cc1342149f57f46d56b37ab671db844d087d8f2` | `8f7ab287923e9c7e87613b62a58306c3094dcefb` |
| `ARC_OFF_SWITCH_VERIFICATION.md` | `8df25e8e5596db882bdae96f5e23a774a733c2d76b69f66b0123af061c7dff78` | `0656446b8644751636581a04c88c8e14fe720aed` |

Reproduce in one line — it must print exactly four files and the three hashes above:

```
git diff --name-status origin/arc-chain close/arc-off-switch \
  && git diff --name-only origin/arc-chain close/arc-off-switch | xargs shasum -a 256
```

*The control on that check fires:* appending a single space to `ARC_OFF_SWITCH.md` moves its
sha256 to `cf90776e…04dad0` and its blob to `ea83b531…358239`; and the sibling branches this
could be confused with have visibly different trees — `measure/arc-off-switch` is
`e62a536a…`, `close/stranded-since` is `68a552af…` with **511** changed files against the same
base. A PR body naming the wrong tree is detectable by the command above.

### Gates

| gate | before (`arc-chain` tree) | after (this branch) |
|---|---|---|
| `forge test --no-match-path 'test/fork/*'` | **471 / 24 suites**, 0 failed, 0 skipped | **471 / 24 suites**, 0 failed, 0 skipped |
| `ark-web` — `npm test` | **513 tests, 492 pass, 21 skipped**, 0 failed, 86 suites | **513 tests, 492 pass, 21 skipped**, 0 failed, 86 suites |

Identical both sides, which is the correct result for a change that touches nothing
executable. "Before" was measured with the four documents removed and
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
manager, the nine-file enumeration recomputed from the tree, and an **independent genesis→pin
census — 1,940 ranges, 0 uncovered, 235 logs, 8 emitters, per-emitter counts identical**.

It also raised four of its own. Full text in `ARC_OFF_SWITCH_VERIFICATION.md` §5. **One of them
should be fixed before §5 is forwarded to the client, and it is one clause:**

> 🔴 **V-1 — §5's closing sentence, *"So none of those keys can stop launches on your pads
> either"*, sweeps the blacklister into a conclusion §6.11 explicitly holds open.** The override
> test replaces the quote-asset **contract**, which models the admin, owner, pauser and minter.
> It does not model the **blacklister**, whose power acts on an **account** — and on Arc the gas
> token *is* USDC, so a frozen address cannot pay gas for anything, a launch included. §6.11 says
> so and marks it UNMEASURED because its control failed. §5.1 discloses the omission, but §5.1 is
> not the part that gets forwarded. **This is the pattern this engagement has now recorded three
> times — a body that carries a condition and a headline that drops it — sitting in the sentence
> the client actually reads.** It survived the audit because the audit was assessing a narrower
> sentence about one key; the remediation broadened "that key" to "none of those keys" and the
> argument behind it did not broaden with it. The fix is in §5 of the verification, verbatim.

The other three are smaller and are recorded rather than urgent: §5 gives the client **one** of
the **four** environment-variable names he has to clear (V-2); "exactly `treasuryBps = 1000`" is
exact only to seven significant figures (V-3); and three reproducibility notes, including that
§5's *"no file in your repo lists all three pads"* is falsified by this very PR, since
`ARC_OFF_SWITCH.md` is now that file (V-4).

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
ever touched — is the audit's, and has now been carried twice without re-measurement. So is
§6.11's failed blacklist control (420 of 421 blacklisted addresses had nonce 0 at their own
blacklist block), which is the evidence for a *non-result* and is what V-1 turns on.

### Still not measured by anyone

Whether Arc will sequence a transaction addressed to these contracts at all (§6.12). Whether the
quote asset's blacklister can stop an address transacting at all (§6.11) — attempted, control
failed, deliberately not upgraded. Who holds any of the five quote-asset keys, or whether anyone
does. The Safe's master copy, signer set and threshold. Which `NEXT_PUBLIC_*` name is in force on
the deployed service. The six third-party pads' launch paths.

### Two defects reported and deliberately not fixed

Both are the client's files and neither was touched by any stage: `ark-web/lib/launchDates.ts`'s
comment, which still says the source and the chain disagree when they do not (§6.10); and the
four stale pad lists — `KNOWN_LAUNCHPADS` in `tools/checkup.mjs`, `PADS` in
`tools/measure/tokens.mjs`, `TARGETS` in `tools/measure/creation.mjs`, and `DEPLOYED.md` — none
of which knows the live pad exists.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_01MaV31friC42NLwZHaqeHXq
