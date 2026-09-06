# Correction pass on `ARC_OFF_SWITCH.md`

The verification (`ARC_OFF_SWITCH_VERIFICATION.md` §5) found four defects in the
client-facing document and deliberately applied none of them, because editing the
document under verification would have ended the verification's independence. That
was the right call and it is why this is a separate pass and a separate file.

**This pass applies them.** It does not touch
`ARC_OFF_SWITCH_VERIFICATION.md` — that file is the record that the defects were
found *before* they were fixed, and it has to keep saying so. Nothing under `src/`,
`test/`, `tools/` or `ark-web/` was modified. No transaction was signed or broadcast
and no key was used; every measurement below is `eth_call`, `eth_getLogs`,
`eth_getCode`, `eth_getBalance`, `eth_getTransactionCount`,
`eth_getBlockByNumber` or `eth_getTransactionReceipt` against
`https://rpc.arc-scan.org` (`eth_chainId` = `0x13b2` = **5042**), at head
**19,455,879 → 19,458,947** over the run.

**Two of the four were closed by measuring rather than by hedging** — V-1 outright,
V-3 by re-deriving the arithmetic from the chain. **Two more defects were found by
this pass**, both of the same class, one of them in §5 itself.

---

## V-1 — §5's closing sentence swept the blacklister into a conclusion §6.11 held open

**The defect.** `ARC_OFF_SWITCH.md:973` ended the forwardable paragraph *"So none of
those keys can stop launches on your pads either."* The §4.2 override replaces the
quote-asset **contract** with `0xfe`, which models the admin, the owner, the pauser
and the minter — every power that acts on a contract. It does not model the
**blacklister**, whose power acts on an **account**; §6.11 said exactly that and
marked it **UNMEASURED**, because its control had failed. §5.1 disclosed the
omission, but §5.1 is not the part that gets forwarded.

**The verification offered a hedge. It was not needed — the question is measurable,
and the answer is yes.**

### What was measured

**(a) Arc's gas token is USDC — checked here, not carried from §4.1.** Six real
transactions, each the only one its sender sent in its block: the sender's native
balance falls by exactly `value + gasUsed × effectiveGasPrice` (**6 / 6**), and the
`0x3600…0000` ERC-20 view equals `floor(native / 1e12)` on both sides of every one
(**6 / 6**). Across 20 unrelated live senders at one pin the two views agree
(**20 / 20**). `symbol()` = `USDC`, `decimals()` = 6. One balance, two views, and gas
comes out of it.

**(b) The blacklist population, re-swept.** Full-chain sweep of `0x3600…0000` for
`Blacklisted(address)` / `UnBlacklisted(address)`, 1,946 windows to block
19,455,960: **421 `Blacklisted` (421 distinct), 2 `UnBlacklisted`**. The
`blacklister()` EOA `0x2a2b7ff3…8467` has nonce **423** — exactly those 423 events,
so every transaction it has ever sent is a blacklist action.

**(c) The on-chain route stays dead, and is worse than §6.11 said.** Nonce at each
account's blacklist block vs. at head (or at its unblacklist block): **0 of 421
increased while blacklisted.** That is worth nothing, and now for a stronger reason
than "420 of 421 had nonce 0": **all 419 accounts still frozen hold a native balance
of exactly zero**, and the one account that ever held a balance
(`0xdc8f5a22…`, 6.395464 USDC) was frozen at nonce 3 and released at nonce 3. A
population that could not have paid for a transaction cannot tell you whether it was
forbidden one.

**(d) The instrument that does work — the one already used in §1.3 and §4.2, pointed
at the sender instead of the callee.** `eth_call` carrying a `from` executes against
that block's state. Where the sender is blacklisted at that block, the node refuses
to execute at all.

| cell | result |
|---|---|
| 25 currently-blacklisted senders, identical call, `latest` | **25 / 25 refused** |
| 25 random never-blacklisted senders, identical call, `latest` | **0 / 25 refused** |
| `isBlacklisted()` on the same 25 subjects / 10 controls | **25 true / 0 true** |

**Four controls, all firing.**

1. **Sender, not target.** The refusal also occurs with `to` set to an address with
   no code and `data` empty — nothing of the quote asset's is being entered.
2. **Blacklist, not balance.** A never-blacklisted address with a zero balance is
   answered; a blacklisted address with a zero balance is refused; a funded
   unblacklisted address is answered. Same call, same block.
3. **Block-precise, and it follows the freeze rather than the current state.** The
   only two accounts ever released — `0xdc8f5a22…` (frozen 13,901,582, released
   14,047,909) and `0xfa357659…` (frozen 59,595, released 66,100) — are **not
   blacklisted today**, and are still answered at the block before their freeze,
   refused at the freeze block and throughout it, and answered again at the block of
   their release. 8 of 8 trials per cell, interleaved. The two subjects sit 13.8M
   blocks apart. **A screen applied to an address list cannot produce this**, and a
   screen using current state would have allowed all four cells.
4. **Only execution is refused.** `eth_getBalance`, `eth_getTransactionCount` and
   `eth_getCode` on a blacklisted address all answer normally — 842 such calls ran
   clean in step (c).

### What is still NOT established

- **The refusal's own text was never read.** The gateway returns HTTP 503 with
  `{"reason":"unreachable","retry_after_seconds":3}`. The discriminator is measured;
  the mechanism's error message is not.
- **One instrument only.** Arc has exactly one RPC endpoint answering today:
  `arc-mainnet-rpc.baracat.meme` returns 502, `rpc.labsapis.com/mainnet/arc` returns
  a whitespace-padded ASCII table rather than JSON-RPC (as this repo's own
  `.env.example` warns), `arc.drpc.org` answers `Unknown network`, Infura needs a
  key. So this could not be reproduced on a second node.
- **Nothing was broadcast.** This is a refusal to execute a *simulated* transaction,
  not an inclusion observed to fail. §6.12 — whether Arc will sequence a transaction
  at all — is untouched and stays unmeasured.
- ⚠️ **`eth_estimateGas` is not a usable instrument on this endpoint.** It returned
  `unreachable` for the blacklisted subject *and* for the control, so it discriminates
  nothing. Only `eth_call` was used. Recorded because reading its blacklisted-sender
  failure alone would have looked like confirmation and been worth nothing.

### What the sentence says now

§5 no longer closes on *"none of those keys can stop launches on your pads either."*
It now separates the four contract-scoped roles — *"So the admin, the owner, the
pauser and the minter cannot disable your pads"* — from the blacklister, states the
measurement and its counts in the client's terms, and then holds the line the whole
finding turns on: **it stops a *person* from doing anything at all on Arc, launching
included, and leaves the pads running for everyone else. Nobody can use it to turn a
pad off.** The two limits above are stated in the forwardable text, not only in §6.

**Body changes made so the paragraph is actually supported:**

- **§6.11 struck and rewritten.** It no longer reads UNMEASURED; the failed on-chain
  control is kept, with the zero-balance fact that makes it worse, and the item now
  points at a new **§6.11a** carrying the instrument, the four controls, the
  gas-token measurement and the limits.
- **§5.1 updated.** Its bullet used to name the blacklister as a deliberate omission.
  It now records that the omission is closed, states the exact strength of the claim,
  and adds the instruction that matters: *do not tighten it into "the blacklister can
  turn off a pad."*
- 🔴 **§4.1 corrected — a fifth defect, of the same class, one layer down in the
  body.** It read that the §4.2 override *"is strictly worse for the client than
  pause, **blacklist** or a hostile upgrade."* That is false and it is V-1's own
  error in the body: disabling the contract removes a callee from the launch path,
  while blacklisting disables an *account* whose balance is the balance it pays gas
  from. An override cannot stand in for it. `blacklist` removed from that list, with
  the reason stated and the reader sent to §6.11a.
- **§5's preamble** no longer says every sentence is supported by §1–§4, because the
  closing paragraphs now rest on §6.11a.

---

## V-2 — §5 gave the client one environment-variable name out of four

**Verified against the code, not the finding.** `ark-web/lib/arc.ts:189-198` reads

```
const configured = (
  process.env.NEXT_PUBLIC_ARGUS_PORTALS ||   // 190
  process.env.NEXT_PUBLIC_ARGUS_PORTAL  ||   // 191
  process.env.NEXT_PUBLIC_ARK_PORTALS   ||   // 192
  process.env.NEXT_PUBLIC_ARK_PORTAL    ||   // 193
  ""
)
```

A `||` chain, so **the first name holding a non-empty value wins outright and the
rest are ignored**; the hardcoded `DEPLOYED_PORTALS` is reached only when all four
are unset or empty. A repo-wide grep finds the four names **only** in `arc.ts` itself
(and one in the error string at `:227`) and there is no `ark-web/.env.local`, so
which one is in force is a property of the deployed service.

**What the sentence says now.** §5 names all four in precedence order, states that
the first non-empty one wins, notes the two `ARK_` spellings are the pre-rebrand
names still read deliberately, and gives the actionable instruction the old text
could not: **check all four on the service and clear every one that is set** —
because clearing only the first while a later one still holds addresses leaves the
pads listed and looks exactly like the change not working.

---

## V-3 — "exactly `treasuryBps = 1000`" is not exact

**Re-derived from the chain in this run rather than taken from the verification.**
Nine `FeesCollected` events on the ARGUS locker `0x52AeCd78…62F3`:

```
quote side total          583,777,201  (583.777201 USDC)
Σ floor(qᵢ × 1000/10000)   58,377,717  (58.377717)   <- matches the chain exactly
creator (remainder)       525,399,484  (525.399484)
exact 10% of the total     58,377,720.1
treasury × 10000 == total × 1000   ->  FALSE
realised                   9.9999994690% / 90.0000005310%
amounts that are exact tenths      2 of 9
token side burned          6,984,246.765…  ARGUS
```

**CONFIRMED: it does not reach §5.** A grep of the whole of §5 for `exact`,
`precise`, `treasuryBps`, `10%`, `90%` returns no assertion of exactness — §5 states
10/90 as the *configured rule*, which is what `treasuryBps = 1000` is, and reports
the realised amounts in USDC (583.78 / 58.38 / 525.40), all three of which round
correctly from the figures above. The only occurrence of the word in the chain is
`ARC_OFF_SWITCH_REMEDIATION.md:497`.

**So §5 was left alone**, and the false clause was corrected where it actually lives:
the remediation's *"— exactly `treasuryBps = 1000`, as the contract says it should
be"* is struck in place (not deleted), with the re-derivation above and the point
that survives it — **the client's contract is not off by a basis point; the figure is
a correct rounding, not an identity.**

---

## V-4.1 — "no file in your repo lists all three pads" is falsified by this PR

**Measured mechanically on both trees** (`git ls-tree -r`, case-insensitive on the
three pad prefixes, rather than by transcribing a table):

| | `origin/arc-chain` | `close/arc-off-switch` |
|---|---|---|
| files naming **all three** pads | **0** | **3** — `ARC_OFF_SWITCH.md`, `…_REMEDIATION.md`, `…_VERIFICATION.md` |
| files naming exactly **two** | **10** | **10** |
| files naming exactly **one** | 9 | 10 (the extra is this PR's own body) |

**What the sentence says now.** *"no file in your repo **listed** all three pads
**until this report**"* — with the tense fixed, the three files that do name all
three identified, and the point that keeps the remedy alive: **not one of them is a
file any code reads**, so the fix to `checkup.mjs` / `tokens.mjs` / `creation.mjs` /
`DEPLOYED.md` is still owed.

---

## V-4.2 and V-4.3 — the two remaining reproducibility notes, both applied

**V-4.2 — §0's topic-OR result did not say which three topics.** Reproduced here
from scratch. The ARGUS launch is at block **18,819,901** on pad `0x0F1C7Cb2…`, which
carries **four** logs. Filtered to that pad, at that block:

```
[0x875522b0…]  TokenCreated, 9-param, as deployed   -> 1
[0x3db8d3d2…]  the "source-derived" topic           -> 0
[0x21cef7e4…]  CurveOpened                          -> 1
[0xa54419a4…]  PartsDeployed                        -> 1
OR {0x875522b0…, 0x3db8d3d2…, 0x21cef7e4…}          -> 2 logs, 2 distinct topic0   <- the claim
OR {0x875522b0…, CurveOpened, PartsDeployed}        -> 3 logs, 3 distinct topic0
```

The set had to be named: an equally plausible three-element set demonstrates the same
property with different numbers, so "the OR of three topics returned exactly 2" was
not reproducible as written. §0 now names the block, the pad and all three topics,
and says why.

**V-4.3 — §6.13 put a paraphrase in quotation marks.** `ArgusPortal.sol:603-604`
reads *"and it catches a griefer who / created and priced this pool between
{_grindSalt} and here"*; §6.13 rendered it as *"a griefer who pre-creates a pool at
the predicted address"*. The gloss was accurate and the finding is unaffected, but a
hand-typed string attributed to a source file is the exact shape of the F2 defect, in
a document whose subject is F2. Now quoted verbatim from the file, with the
substitution recorded rather than silently swapped. The cited `:614` for
`revert PoolMispriced()` was re-checked and is right.

---

## The §5 sweep — every remaining sentence, against the pattern

**The pattern:** *a body that carries a condition, a headline that drops it.* It has
now bitten four times in this engagement, and V-1 is the fourth. §5's forwardable
text splits into **26 sentences**. All 26 were read against the body that supports
them, using `ARC_OFF_SWITCH_VERIFICATION.md` and `AUDIT_HOOK_PERMANENCE.md`'s named
pattern as a checklist rather than as reassurance.

**6 of the 26 changed.** **20 were left as they stand.**

| # | sentence | disposition |
|---|---|---|
| 01 | "You have three launchpads live on Arc, not two…" | 🔴 **CHANGED.** §6.3 holds open a pad deployed from a key that is not `0x7d613c63…` and that this key has never touched; §5 asserted a flat census. Now stated as a **floor** — "a complete walk of that key… treat it as a floor rather than a census of every pad in existence" — with the residue named and handed to the one person who can close it. |
| 02 | no owner / pause / admin / upgrade path; `owner()` and `paused()` revert | left. **Re-measured this run**: `owner()` and `paused()` revert on all three pads at head. |
| 03 | replayed launch succeeded on all three pads at four pins | left; §1.3, 24 agreeing observations, and it says "simulated". |
| 04–06 | v3 factory and position manager; the factory owner's reachable power | left. §4.2b derives every "cannot" from the runtime's own selector surface, so the one condition the body carries — the Safe's master copy, signer set and threshold were not read — **cannot enlarge the conclusion**: who holds the key does not change what the key can reach. Recorded rather than papered over. |
| 07 | "the only lever you have is the front end" | left. Still true after V-1: the blacklister is not his lever, and §6.13's `PoolMispriced` grief stops one launch *attempt*, not launches. |
| 08 | the environment variable | 🔴 **CHANGED — V-2.** |
| 09–10 | empty list throws at module load; removing the route is a code change | left. **Re-read**: `arc.ts` throws on `ARGUS_PORTALS.length === 0`. |
| 11 | a stranger already launched on the newest pad | left. **Re-measured**: pad code 0 bytes at 19,056,396 and 16,176 bytes at 19,056,397 (ts 1788493820 = 03:50:20 UTC); the stranger's launch at 19,124,882 (ts 1788528488 = 13:28:08 UTC); gap **9h 37m 48s**, which is what "nine hours and thirty-eight minutes" rounds from. |
| 12 | "no file in your repo lists all three pads" · "**Nine** files name exactly two pads each" | 🔴 **CHANGED TWICE.** V-4.1 for the tense — **and a sixth defect found by this sweep: the count is TEN, not nine, on both trees.** §2.4's table missed `contracts-ark/STRANDED_SINCE_MEASUREMENT.md`, an `{0x0F1C7Cb2…, 0xBed9880A…}` file already on `arc-chain` when the count was taken. §2.4 and §5 both corrected, and §2.4 now says the count was taken with `git ls-tree -r` rather than by transcribing a table. |
| 13 | "Four of them" name the stale pair | left — **4** is right; the missed file is in the *other* pairing, so the tools paragraph is unaffected. |
| 14–16 | the concrete consequence in the three tools | left. **Re-read**: `KNOWN_LAUNCHPADS` at `checkup.mjs:183`, `PADS` at `tokens.mjs:3`, `TARGETS` at `creation.mjs:5` all exist under those names. |
| 17 | treasury immutable, 1% of tax + 10% of the USDC side | left. **Re-measured**: `treasury()` reads `0x934dea9a…0705` on all three pads at head; the 100 bps protocol fee is the `arkFeeBps` row in §4.3's own table. |
| 18–19 | two lockers, positions 6978 / 7193, permissionless `collect()` | left; §4.3. |
| 20 | "the USDC side is split 10% to your treasury and 90% to that launch's creator" | left — **deliberately, and this is V-3's disposition.** It states the configured rule, which is exactly what `treasuryBps = 1000` is; the realised aggregate differs by **3.1 units of 1e-6 USDC out of 583.78**, and §5 reports the realised split as USDC amounts that round correctly, not as a percentage. Nothing here is a condition the headline drops. |
| 21 | nine collections, 583.78 / 58.38 / 525.40 USDC, 6,984,247 ARGUS, two cranks by an outsider | left. **Every figure re-derived from the chain this run** (table under V-3); the outside caller `0x54baabad…` has nonce **2** and no code at head, so "whose only two transactions on Arc are those two calls" holds. |
| 22–23 | 88.62 USDC / 46,255 ARGUS pending at block 19,394,800; the 42.7× swing | left; §4.3, and the sentence already carries its own pin and its own "this was a read-only simulation". |
| 24 | five roles exist and are not yours; the blacklister is not dormant | 🔴 **CHANGED — V-1.** "the strongest of them" was itself the error: the override does not model the blacklister, and the blacklister is the stronger of the two along the one axis that reaches a launch. **"not dormant" re-measured**: 423 blacklist actions, and the role EOA's nonce is 423. |
| 25 | what the override test reached | 🔴 **CHANGED — V-1.** Now "four of the five act on the *contract*, and we tested those together at their worst". |
| 26 | "So none of those keys can stop launches on your pads either." | 🔴 **CHANGED — V-1.** Replaced by the measured answer and the distinction it turns on. |

---

## What was deliberately left alone

1. **`ARC_OFF_SWITCH_VERIFICATION.md` — not touched at all.** It is the independent
   record that these four defects were found before they were fixed. Its §5 still
   reads as findings against an unfixed document, and its §7.5 still says they were
   reported and not applied. That is correct and must stay. ⚠️ **It therefore now
   contains one stale figure of its own** — its F6 row and §2 carry the "nine files"
   count this pass measured as ten. Named here rather than edited there.
2. **Everything under `src/`, `test/`, `tools/` and `ark-web/`.** Including the two
   defects this chain reported and chose not to fix: `launchDates.ts`'s comment
   (§6.10) and the four stale pad lists (F6). They are the client's to change and
   remain open. **The V-2 finding does not change that** — naming four variables is a
   documentation fix, not a code fix.
3. **§5 sentence 20's 10/90.** V-3's disposition, argued above.
4. **The `arc-chain` file counts in §2.4 were corrected but the *remedy* was not
   softened.** Three documents now name all three pads and none of them is read by
   any code, so the instruction to add `0xBed9880A…` to the three tools and
   `DEPLOYED.md` stands unchanged.
5. **§6.12.** Whether Arc will sequence a transaction at all is still unmeasured by
   anyone, and V-1's measurement does not touch it: a refusal to execute a simulation
   is not an observation about inclusion.

---

## Gates

| suite | before this pass | after this pass |
|---|---|---|
| `forge test --no-match-path 'test/fork/*'` | **471 passed, 0 failed, 0 skipped — 24 suites** | **471 passed, 0 failed, 0 skipped — 24 suites** |
| `ark-web` — `npm test` | **513 tests, 492 pass, 0 fail, 21 skipped — 86 suites** | **513 tests, 492 pass, 0 fail, 21 skipped — 86 suites** |

Identical, which is the expected result: this pass changes four markdown files and
adds a fifth, and touches nothing executable. `forge` 1.7.1. Fork suites were not run
— they need `ARC_RPC_URL` and are outside a docs-only change.

### The PR body's integrity block

**Re-derived at the correction commit.** This pass changes the file set (four → five)
and the contents of two of the files that block hashes, so the block the verification
checked was stale by construction the moment this commit landed. This is the
26-vs-29 class, and it is the fourth time this specific hazard has come up in this
engagement, so it was re-verified **mechanically** — by a checker that *parses* the
claimed count and the claimed hash table out of `ARC_OFF_SWITCH_PR_BODY.md` and
compares them against `git diff --name-only origin/arc-chain HEAD`, rather than by
re-reading the table.

```
REAL   — the block as committed                    claimed 5 files / 4 hashed
                                                   branch  5 files / 4 hashable   ✓ MATCHES
CTRL A — one hash digit flipped in the body        ✗ MISMATCH
         ARC_OFF_SWITCH.md sha256
           body   7ae8471e69cccbe932550a3d6b24e98bae0d027fd24a7f5327e22f8073850a19
           branch 7ae8471e69cccbe932550a3d6b24e98bae0d027fd24a7f5327e22f8073850a18
CTRL B — file count changed to "four" in the body  ✗ MISMATCH
         file count: body says 4, branch has 5
```

**Both controls fire**, so the check can tell a right block from a wrong one in both
of the ways this hazard has actually appeared — a hash that no longer matches its
file, and a count that no longer matches the tree. ⚠️ **Control A's two hashes differ
in the last digit only**, which is why the checker compares the full 64 characters
and prints them in full: a truncated display of that pair looks identical, and a
verifier whose output cannot distinguish pass from fail is the dead-instrument
failure this program keeps finding.

`ARC_OFF_SWITCH_PR_BODY.md` is excluded from its own hash table because a file
cannot contain its own hash; the file *count* covers it, which is what control B
tests. 🟢 **And `ARC_OFF_SWITCH_VERIFICATION.md`'s sha256 in that table is
byte-identical to the one the verification published for itself
(`8df25e8e…7dff78`) while the other three moved — the check that this pass did not
edit the record it was correcting against.**
