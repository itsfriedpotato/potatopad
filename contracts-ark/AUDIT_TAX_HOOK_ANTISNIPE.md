# Adversarial re-audit of `ArgusV4TaxHook`, and the remediation of F-1

Tree audited: `0932c04`, then re-merged onto `a6af2b4` on `origin/arc-chain`.
Prior audited build: `df5ddbb`. Fork: Arc mainnet, chain 5042, pinned at block
19,370,000. All fork runs used `-j 1`.

Tests: `test/fork/AuditV4TaxHookAntiSnipe.t.sol`, 29 tests, all green.
Mutants: `MW1` to `MW9` in `tools/hooked-line/mutants.json`, all killing, each
with a control held green.

Full verification on this tree: **579 non-fork, 885 fork, 0 failed.**
885 is the 856 that existed before, plus this file's 29.

## Verdict

**F-1 and F-6 are closed. F-2 and F-3 are corrected. The code is safe to mine
fresh salts against and deploy.**

Nothing in this audit brings a pool down, loses user funds, or lets a stranger
steal the Portal's exemption. The finding that mattered was that the opening tax
was refundable to the person it was aimed at. It is now `take`n to the treasury
rather than into the splitter's four buckets, and the experiment that measured an
8,989 bps refund now measures zero.

Closing it surfaced a second defect that the fix itself created, which I found by
re-running the audit's own control rather than by inspecting the diff. It is also
closed.

F-1 was one route out of the window. F-6 was a different route to the same place,
measured at 90x, and it predated both the anti-snipe and the F-1 fix. It is now
closed too, in the SPLITTER rather than the hook, so it cost the Portal's EIP-170
budget nothing.

---

## F-1. The opening tax was refundable to the sniper who paid it. CLOSED.

### The defect

The hook sent the whole fee to the splitter, which divides what it holds between
four buckets. Two pay out in the launched token: burn, and an `IN_KIND` dividend.
Burn is gone forever. The dividend is paid pro rata to whoever holds tracker
shares AT THE MOMENT OF THE DEPOSIT, and `distribute()` is `external` with no
access control, so **the payer chose when their own tax was divided.**

A sniper who buys at `elapsed == 0`, waits for the window to shut, buys the
position they wanted anyway, and only then cranks is the dominant claimant of the
dividend they themselves funded.

### What it measured, before

| Shape | Recovered |
|---|---|
| all-dividend `IN_KIND`, crank last | **8,989 bps** of the tax paid |
| all-dividend `IN_KIND`, crank immediately | 917 bps |
| line default `[3000,2000,3000,2000]`, `IN_KIND` | 2,696 bps |
| all-dividend `QUOTE` | 12,540 bps of the sniped spend, as cash |

The `QUOTE` row is the one I expected to come back clean. It did not. The
splitter sells the token pot to pay a quote bucket, and because it sells AFTER
the sniper's own follow-on buy has lifted the price, the sniper is handed back
more quote than the sniped buy cost them. `QUOTE` mode was never a mitigation.

The 917 bps row is what isolates the mechanism. Cranked immediately, the sniper
is diluted by the treasury's own in-kind cut, which is 10% of the taxed leg
against their 1% and is not excluded from the tracker. The exposure was never the
dividend bucket by itself. It was the bucket plus the payer's freedom to choose
the block.

### The fix

The hook already computed `snipeBps` separately, so the fee is split where it is
taken. The `taxBps` share continues to the splitter exactly as before; the
`snipeBps` share goes to a new `treasury` immutable. The treasury has no buckets,
no claimants and no crank, so THE TAX ITSELF cannot flow back to the payer. That
is narrower than "no path by which the payer sees it again", which is what I
first wrote and could not support: see F-6.

Four things were needed to make that exact rather than approximately right.

The clamp now comes out of the opening tax and never out of the creator's:
`rate = MAX_RATE_BPS; snipeBps = rate - taxBps;`. That keeps
`rate == taxBps + snipeBps` true after clamping, which is what the split divides
by, and `taxBps <= 900` against a 9,900 ceiling means it cannot underflow.

**Rounding favours the splitter, in one direction, deliberately.** The treasury's
share is floored and the splitter takes the remainder, so a creator's stream is
never a unit short of its exact entitlement. Rounding the other way would let a
swap sized to leave a remainder shave the creator by up to `rate - 1` units on
every in-window swap.

The division is skipped entirely when `snipeBps == 0`, which is the overwhelming
majority of the hook's life, so steady state pays one comparison and is otherwise
unchanged.

The returned hook delta is `fee + toTreasury`. Naming only the splitter's share
would leave the PoolManager's currency accounting short by the treasury's and
revert the whole unlock.

The treasury reaches the hook as a constructor argument passed through from
`ArgusV4HookedPortal.treasury`, which already refuses zero, so this is a new
argument rather than a new configuration surface. The hook refuses zero as well.

### What it measures, now

Every row re-run unchanged except for the routing:

| Shape | Before | After |
|---|---|---|
| all-dividend `IN_KIND`, crank last | 8,989 bps | **0** |
| all-dividend `IN_KIND`, crank immediately | 917 bps | **0** |
| line default, `IN_KIND` | 2,696 bps | **0** |
| all-dividend `QUOTE` | 12,540 bps | **0** |
| `creatorBps = 10000`, creator snipes own launch | 4,367,370 quote | **0** |

### The controls, because four zeroes are worthless on their own

Every one of those zeroes is equally satisfied by a harness that has stopped
being able to see a refund at all. Three separate controls rule that out.

`test_A7_control_theInstrumentStillSeesARefundOfTheCreatorsTax` points the same
apparatus, the same crank and the same claim at the CREATOR'S tax instead: a
`taxBps = 900` launch bought outside the window, whose 900 bps still reaches the
splitter. The dividend bucket still returns more than 5,000 bps of it to a
dominant holder. So the harness can still detect recovery, and the zeroes are the
fix rather than the measurement going quiet.

`test_A2_control_theCreatorBucketStillPaysTheCreatorsTax` shows the creator
bucket still pays creators in quote in steady state, so A2's zero is not a
splitter that has stopped paying anyone.

`test_A4_control_theSameSequenceWithTheTaxBurned` is unchanged from the original
audit and still returns 0 bps, which is what rules out "the tax was never taken".

And `MW4` routes the opening tax back to the splitter, reproducing F-1 exactly as
it was measured, which turns `test_A4_crankingLastNoLongerRecoversTheOpeningTax`
red.

---

## The regression the fix created, and how it was caught

Routing the opening tax away from the splitter broke something that had been true
only by accident.

The splitter's own netting swap in `distribute()` is `sender == splitter`, so it
was charged the opening tax like anyone else. That was HARMLESS while the fee was
`take`n straight back to it: it measures its output by balance rather than by the
delta, so the round trip cancelled exactly. Sending the opening share to the
treasury broke the cancellation.

`test_A3_theCrankIsTaxNeutralInsideTheWindow` is the audit's own control and it
went red immediately. The in-window crank delivered **22,172** against the
out-of-window control's **2,217,192**, which is the 1% that survived. Because
`distribute()` is permissionless, a stranger could have fired a crank in the
launch block and sent 99% of whatever it was processing to the treasury.

The splitter is now exempt from the opening tax alongside the Portal. It is
exempt rather than refunded, because a refund is precisely the arrangement F-1
was about. `MW3` deletes that exemption and turns A3 red.

Worth stating plainly: **the fix was wrong on its first pass, and what caught it
was a control written for the original finding rather than any review of the
diff.**

---

## F-2. The natspec had Arc's block time wrong by a factor of six. CORRECTED, CONSTANT UNCHANGED.

The old comment read "Arc produces a block roughly every three seconds, so this
is the launch block and its immediate successor". Measured over 20,000 real
blocks ending at 19,594,320: 10,125 seconds, so **0.50625 s per block**, with two
or three blocks sharing each one-second timestamp.

The window is therefore about **5.93 blocks**, not two. `SNIPE_WINDOW` and
`SNIPE_SHIFTS` are UNCHANGED at 3 and 14; what was wrong was the sentence, not
the constant.

The natspec now carries the measurement, the sample size and the block it was
taken at, plus the consequence the old sentence hid: roughly two blocks at 9,900
bps, then two at 618, then two at 19, so the window is a hard wall for about two
blocks and a formality after that.

Three seconds is kept knowing that, as a decision rather than an oversight. The
two blocks the wall covers are the ones a sniper actually wants, since a bot
watching for `Initialize` bids in the launch block or the one after it; and
widening the window to make the later tiers bite would tax early humans who are
not bots. The comment records the trade and the three numbers a later round needs
to re-derive it if Arc's cadence moves.

## F-3. A safety comment named the wrong contract. CORRECTED.

The C-19/C-20 justification claimed "the splitter has no `receive()`".
`ArgusV4HookedSplitter.sol:1797` has one and says it is required; the LOCKERS are
the contracts with none. The conclusion was right for the wrong reason. The
comment now says what actually carries it: `PoolManager.take` moves `0x3600` as
an ERC-20 transfer and never as a native send, so no recipient's `receive()` is
reached and neither recipient needs one.

## F-4. Mutation coverage. CORRECTED, AND MY ORIGINAL CLAIM WAS OVERSTATED.

I reported that the 148 anchors contained nothing inside the anti-snipe. That was
wrong, and the anchor checker is what told me so rather than any re-reading:
`M30h-snipe-exemption-inverted` in `tools/v4-portal/mutate-hooked-devbuy.mjs`
already covered the Portal's exemption. I had grepped one manifest of four.

What genuinely had no coverage was the cap, the window boundary, the early
return, the one-shot bind's effect on `launchedAt`, and, once it existed, the
split. Eight mutants now cover them, registered in
`tools/hooked-line/mutants.json` so the next round does not rediscover them:

| Mutant | Guard removed | Killed by |
|---|---|---|
| MW1 | the `MAX_RATE_BPS` clamp | `test_D1` |
| MW2 | the Portal's exemption | `test_B1_control` |
| MW3 | the splitter's exemption | `test_A3` |
| MW4 | opening tax routed back to the splitter, ie F-1 itself | `test_A4` |
| MW5 | the rounding inverted, shorting the creator | `test_F1` |
| MW6 | early return back to `taxBps == 0` | `test_S3` |
| MW7 | the one-shot bind | `test_C1` |
| MW8 | hook delta covering only the splitter's share | `test_F4` |

All eight kill, each with a named control held green.

The anchor checker also caught real ROT while I was doing this. Adding the
splitter to the exemption made `M30h`'s anchor stop matching, so that mutant was
silently not being applied at all. It is re-anchored.
`prove-mutant-anchors.mjs` now reports **156 anchors, all occurring exactly
once.**

MW1's failure mode is stronger than the natspec claimed and is now recorded in
it. Deleting the cap does not merely overcharge: the hook asks the PoolManager to
pay out 10,800 bps of a leg that holds 10,000, and the swap reverts
`ERC20InsufficientBalance`. **The cap is what keeps the pool tradeable.**

## F-6. The splitter was an untaxed buy proxy during the window. CLOSED.

This is a different route out of the window from F-1, it is not closed, and it
is not something the F-1 fix created. I am reporting it rather than fixing it
because every remedy trades against properties the splitter's own audit history
says are load bearing.

### The path

`ArgusV4HookedSplitter.sol:1797` is `receive() external payable {}`, and its own
natspec says anyone may send it the quote leg natively. On Arc the gas token IS
the quote. `distribute()` computes its arrivals as
`balanceOf(quoteAsset) - accountedQuote6`, so a donation counts as revenue.

On a token-weighted allocation, `_net` finds `needQuote < qn` and the crank BUYS
token with that quote. That buy is `sender == splitter`, which is exempt. Under
`IN_KIND` the tokens land in the dividend bucket, and a dominant holder claims
them.

### Measured

`test_A8_donatedQuoteBuysThroughTheExemptSplitter` donates 2,000,000 units of
quote at `elapsed 0` and again, on an identical launch, after the window shuts:

```
IN  window: quote processed 2,000,000   tokens acquired 717,817,238,572,306,171,938,894
OUT window: quote processed 2,000,000   tokens acquired 717,817,238,572,306,171,938,894
in-window acquisition as bps of the out-of-window one: 10,000
```

Byte-identical. **The window prices this path at exactly nothing**, and the
out-of-window arm is the control that makes that mean something.

`test_A9_theDonatedQuotePathDeliversTokensToItsPayer` closes the round trip with
the creator as beneficiary, which is the realistic shape rather than a convenient
one: they hold the dev buy, which is exempt, so they are the dominant tracker
shareholder without first handing the treasury 99% of an in-window buy.

```
quote donated                                   2,000,000
tokens delivered to the payer                   706,498,509,551,800,658,857,568
tokens the same quote buys an ordinary buyer      7,838,191,095,793,450,026,740
```

**90x.** The creator acquires in the launch block, at roughly pool price plus the
LP fee and the treasury's cut, what the public is being charged 99% for.

### What it is and is not

It is NOT a refund of the opening tax, and it is NOT a regression. Before the fix
the splitter's buy paid 99% and the 99% came straight back to it, so the pot was
the same size and this path worked identically. F-1's fix neither opened it nor
closed it.

It IS a bypass of the anti-snipe for anyone who can be the dominant tracker
shareholder at crank time, which in the launch block means the creator, because
the dev buy is the only exempt way to hold tokens. It is also a way past
`devBuyMaxBps`, since the tokens arrive through the dividend bucket rather than
through `launch()`.

A third party has a much harder time: to dominate the tracker they must hold
tokens, and in-window that costs them 99% to the treasury, which then dilutes
them. The creator is the realistic attacker.

### The fix

The splitter refuses a netting BUY while `currentSnipeTaxBps() != 0` and carries
the arrivals whole to the next crank, which is the shape `NettingSwapFailed`
already used: no treasury cut, no payout, no budget spent, and the money stays in
the contract's balance as the next crank's revenue. Disclosed as
`NettingBuyDeferred`.

ONLY THE BUY. Selling the token leg inside the window is not an acquisition, so a
launch whose allocation wants quote is not delayed at all. The delay is bounded by
the window and the crank cannot freeze, because the condition is a function of the
clock and nothing else.

AN UNREADABLE HOOK COUNTS AS SHUT. The read is a low-level `staticcall` so a hook
that does not answer is a `false` rather than a revert that takes the crank with
it. Failing the other way would let an unreadable hook refuse every netting buy
forever, which is a permanent freeze traded against a three-second window, and the
hook is deployed by the same Portal in the same transaction and answers from
immutables plus one storage word, so nobody whose buy this guards against can make
the read fail.

**IN THE SPLITTER, NOT THE HOOK, and that was the binding constraint.** The
splitter is CLONED per launch rather than spliced into the Portal's runtime, so
its bytes are its own. `ArgusV4HookedPortal` is unchanged at **450 bytes** of
margin; `ArgusV4HookedSplitter` went 17,079 to 17,436, so 7,497 to 7,140.

### What it measures now

```
IN  window: quote processed 0            tokens acquired 0
OUT window: quote processed 2,000,000    tokens acquired 717,817,238,572,306,171,938,894
```

The out-of-window arm is the control that makes this a WINDOW RULE rather than a
broken crank, and A9 closes the round trip the same way: 0 delivered to the payer
inside the window, **706,498,509,551,800,658,857,568 delivered once the window
shuts**, so the path is deferred rather than broken.

Nothing is lost in the meantime: the deferred arm still holds the donation, and
the next crank after the window processes it in full. `MW9` deletes the deferral
and turns A8 red while `test_A3` stays green.

## F-5. The window check is redundant with the schedule. Informational, kept.

`elapsed >= SNIPE_WINDOW` relaxed to `>` survives the whole suite, and correctly:
at `elapsed == 3` the schedule already evaluates `9900 >> 14`, and `2**14 > 9900`,
so it is zero anyway. This is a measured non-finding rather than a test gap, and
it is not registered as a mutant because an equivalent mutant cannot be required
to fail.

`test_E1_theScheduleIsZeroPastTheWindowWithOrWithoutTheGuard` pins the arithmetic
the survival rests on, including the two regimes the guard hides: a shift past
255, which `SHR` defines as zero rather than as undefined behaviour, and the
multiply, which cannot overflow for any value the `uint40` slot can express. The
guard is defence in depth and is correct to keep. A reader should simply not
believe it is what closes the window.

---

## Size, which was the binding constraint

`_deployHook` splices `type(ArgusV4TaxHook).creationCode` into the Portal's
runtime, so every byte added to the hook is a byte added to the Portal.

| | Portal runtime | Portal margin | Hook initcode |
|---|---|---|---|
| before | 23,603 | **973** | 4,417 |
| after | 24,126 | **450** | 4,899 |

It fits, with 450 bytes to spare. No guard was trimmed to make it fit.

### F-7. The real ceiling was a HARNESS, and a green suite could not see it

**`forge test` does not enforce EIP-170.** An oversize contract deploys happily
inside the test EVM, so 579 non-fork and 885 fork tests were green while
`forge build --sizes` exited 1. I had run that command repeatedly and never seen
it, because I piped it into a `grep` every time and read grep's status instead of
forge's. That is the whole defect and it was mine.

The Portal is not the binding constraint. Three test harnesses INHERIT it, so
every byte the hook gains is a byte on the Portal and on all three, and the
nearest one to the ceiling is what fails first:

| | before this fix | after |
|---|---|---|
| `ArgusV4HookedPortalPositionHarness` | 24,811, margin **-235** | 24,468, margin **108** |
| `ArgusV4HookedDevBuyHarness` | 24,466, margin 110 | 18,631, margin 5,945 |
| `ArgusV4HookedPortalCurveHarness` | 24,410, margin 166 | 18,563, margin 6,013 |
| `ArgusV4HookedPortal` | 24,126, margin 450 | 24,126, margin 450 |

The Position harness exposes `_verifyPosition`, whose cost is the ABI decoder for
a fifteen-field `Built` carrying a nested `V4PoolKey` and a dynamic `string`.
`_verifyPosition` reads SEVEN of those fifteen and all seven are static, so the
wrapper now takes the seven directly and assembles the struct itself. That
deletes the decoder rather than any behaviour, and saves 343 bytes.
(`Built calldata` was measured 17 bytes worse in an earlier round and is not the
answer.)

The eight fields left zero are the point rather than a shortcut: nothing in
`_verifyPosition` reads them, so a wrapper that accepted them would be claiming
they can change the answer. The tests still build a whole `Built` from a real
launch and still perturb exactly one field of it; only the last hop into the
Portal is narrowed.

**No coverage was traded for the bytes**, and that is measured rather than
asserted: all eight `test_H*` cases still pass including the control that the
unperturbed struct passes every check, and MP10, MP11 and MP12, the three
mutants that delete the F-10 checks this harness exists to reach, all still kill.

### The durable half: the hook's creation code leaves two of the three harnesses

Shrinking the wrapper got the build to exit 0, but it left the Position harness
at 108 bytes, which the next hook change would spend. The repo already contained
the better pattern: `ArgusV4HookedPortalUncheckedHookHarness` is 18,307 where the
Portal is 24,126, because it overrides `_hookInitCode` to return a trivial
constant and so never carries `type(ArgusV4TaxHook).creationCode` at all.

Two of the three harnesses qualify, and both now take that override:

| | before | after |
|---|---|---|
| `ArgusV4HookedDevBuyHarness` | 24,466, margin 110 | 18,631, margin **5,945** |
| `ArgusV4HookedPortalCurveHarness` | 24,410, margin 166 | 18,563, margin **6,013** |

The Curve harness exposes two `pure` functions and its suite never launches. The
DevBuy harness takes the hook as an ADDRESS and swaps against a pool that already
exists, so it never reaches `_deployHook`; its own setUp says "nothing here ever
clones it, no launch happens on this". The mined hook address moves for both, but
consistently, because `predictHook` and `hookInitCodeHash` route through the same
override.

**The Position harness could not take it while it still launched**, and that was
measured rather than assumed. With the override applied, `test_H0` failed: the
mined address still carries the required flag bits (the revert data names a hook
ending `...2044`), so the PoolManager calls `beforeInitialize` on it, and
`NoSelfCheckHook` has no such function, so the launch reverted inside
`initialize`.

So the launch moved off it. `_built()` now launches through a PLAIN
`ArgusV4HookedPortal` built with byte-identical constructor arguments, and only
`_verifyPosition` is reached through the harness, which frees the override there
too:

| | before | after |
|---|---|---|
| `ArgusV4HookedPortalPositionHarness` | 24,468, margin 108 | 18,623, margin **5,953** |

That is the same question asked of the same state rather than a weaker one.
`_verifyPosition` reads the struct it is passed and the PositionManager, and
derives the pool id from Portal CONSTANTS - `POOL_FEE`, `TICK_SPACING`,
`quoteAsset` - which two instances with the same arguments share.

**The agreement is asserted rather than relied upon.** `_built()` now checks that
the harness and the launching Portal derive the same pool id for the launched
token before anything else runs, so if that ever stops holding the suite says so
at the seam instead of failing eight tests downstream with a message about a pool
mismatch that would read as a real finding.

**The checks still kill.** MP10, MP11 and MP12, which delete the three F-10
checks this harness exists to reach, all still fail their named test with their
control held green, and all eight `test_H*` cases pass including the control that
the unperturbed struct passes every check.

**Size is no longer a live constraint from test infrastructure.** All three
harnesses now sit near 6,000 bytes of margin, and the contract nearest EIP-170 is
`ArgusV4HookedPortal` itself at 450, which is the shipped contract and the right
place for the ceiling to bind.

`forge build --sizes; echo $?` is now part of what I run before reporting done.

The hook hit the 0.8.24 non-via-IR stack limit on the first attempt, which the
`_feeOn` natspec had warned about. Two slots were freed rather than turning on
`via_ir`, which is off repo-wide and is not this branch's to change: the pool-id
check's two hashes are brace-scoped so they die at the end of the check, and
`fee` is reused as the splitter's share instead of taking a second name.

### The three artifacts that move with the creation code

All in this change, as `HookCreationCodePin.t.sol`'s failure message requires:

```
creation code   4,417 -> 4,899 bytes
hash            0xb2af4463... -> 0x4674f401... (the routing change)
             -> 0x90a376ce55ae0162e523ba7bfbdee3e4cf22dbe23a7eb585d3b6ac96b4a66590
```

**The last of those moves was COMMENT-ONLY and the byte count did not change.**
Recording the Pons distinction and the window's block-time decision left the
creation code at 4,899 bytes to the byte and still moved the hash, because the
CBOR metadata trailer hashes the sources. A pin on the length alone would have
been green while every mined salt was dead. That is the pin test's own claim
about itself, demonstrated on this tree rather than asserted, and it is now
recorded in the test's natspec.

1. `test/HookCreationCodePin.t.sol`, the pin and the byte count.
2. `DEPLOYED.md`, the provenance block.
3. `test/fixtures/hook-salt-miner.json`, regenerated with
   `prove-hook-salt-miner.mjs`, which reports PROVER PASSED.

This move also added a CONSTRUCTOR ARGUMENT, which the anti-snipe change did not.
So it moved `hookInitCodeHash(splitter, taxBps)` for every pair as well as the
bare creation code, and **every hook salt mined before this is dead.** Four other
places rebuild that init code independently and all four moved with it: the
deploy script's own copy, the provenance cross-check in
`DeployArgusV4HookedScript.t.sol`, and two measurement harnesses.

The hook's external surface grew by one read, `treasury()`, and
`test_C1_theHooksExternalSurfaceIsExactlyThis` went red on the count exactly as
it is built to. It is updated to 19, and the eight forbidden names are unchanged.

---

## The six questions, answers unchanged by the remediation

**1. Can the exemption be stolen? No.** `ArgusV4DevBuy` is an external library so
`DELEGATECALL` keeps `address(this)` as the Portal; the Portal has two non-view
entry points and no `receive` or `fallback`; `unlockCallback` is refused even
when pranked AS the PoolManager, so both guards are live. The Portal's own dev
buy is charged exactly 500 bps and none of the opening tax. The exemption is also
pool-scoped, because the pool-id check runs first.

The exemption list is now two entries rather than one. Exempting the splitter
cannot reopen F-1, because the splitter can no longer receive the opening tax at
all. It did NOT follow that the exemption was inert, and F-6 was what that cost: the
splitter's output goes to the buckets rather than to its caller, but on an
`IN_KIND` dividend allocation the buckets are claimable by a dominant holder. The
splitter now refuses a netting BUY while the window runs, which is where that is
closed.

**2. Can the window be extended, restarted or skipped? Not by any path I could
reach.** `launchedAt` is written once behind the same one-shot as the bind.
Replaying `beforeInitialize` reverts `AlreadyBound` and the timestamp does not
move. It cannot be zero on a live pool and cannot be opened already spent. Miner
influence remains REASONED rather than measured, and a clock that jumps closes
the window rather than reverting on the hot path.

**3. Is `MAX_RATE_BPS` sufficient? Yes**, and it is now pinned as an equality
rather than an inequality, with the split asserted alongside it. At
`taxBps = 900` inside the window the fee is exactly 9,900 bps of the leg, the
creator's share is 900 of 9,900, the treasury's is 9,000 of 9,900, and the two
sum to the fee. Exact-output charges rather than reverts, on the input leg, at
roughly twice the pool's price.

**4. Does the moved early return open anything? No.** A zero-tax launch already
received LP-fee revenue before the window existed, so the premise did not hold.
The splitter's crank is measured byte-identically tax-neutral inside and outside
the window, which is now true by exemption rather than by the accidental
cancellation described above.

**5. Integer shifts. Safe at every reachable elapsed**, and safe in the regimes
the guard hides. See F-5.

**6. Round-trip economics.** Sandwiching the dev buy is unreachable, since the
pool does not exist before the launch transaction. The creator bucket returns
cash rather than position, and now returns nothing at all for an in-window snipe.
F-1 is closed, and F-6, which was the round trip that still worked at 90x, is
closed too. Nothing in this report is left open.

## What I could not determine

Whether Arc's sequencer can move `block.timestamp` far enough to present a
post-window block on demand. I measured the cadence and the monotonicity; the
policy is not readable from the chain.

Whether a keeper cranks `distribute()` promptly in production. This mattered a
great deal to F-1 and matters much less now, since the opening tax no longer
passes through the splitter at all.

One tooling note: `prove-hooked-mutants.mjs` prints a summary count one lower
than the number of mutants it reports as `ok`, saying "3/8" for four passes and
"3/4" for four. The per-mutant verdicts are the ones I relied on. I did not
change that script.
