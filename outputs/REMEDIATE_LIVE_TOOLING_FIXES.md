# Remediation — the class fix that did not hold, the backstop that was gone, and the counts with no height

**Date** 2026-09-08 · **Chain** Arc mainnet 5042 · **Branch** `remediate/live-tooling-defects`, off
`fix/live-tooling-defects` @ `903fe54` · **Endpoint** `https://rpc.arc-scan.org`
**Toolchain, printed before anything was measured** — OpenZeppelin `lib/openzeppelin-contracts/package.json`
**5.6.1** (the Makefile pin, and it is inside every mined hook address), forge **1.7.1**, node **v26.0.0**, macOS.
`contracts-ark/.env` does not exist here; `ARC_RPC_URL` was passed per command from `.env.example`'s public default.

**Read-only against the chain. No broadcast, no deploy, no key.** Every `src/` mutation below was
transient, applied by a harness that verifies its own edit landed before believing any verdict, and
restored with a `sha256` check printed in the run — never assumed. `git status` at the end shows no
modified file under `contracts-ark/src/`.

**Scope of the changes:** `tools/`, `test/`, `outputs/` and `*.md` only.

---

## 0. THE FINDINGS, WHO FOUND THEM, AND HOW EACH CLOSED

| | finding | found by | closed by | the control that says so |
|---|---|---|---|---|
| **F-1** | the class fix binds the fixture's *bookkeeping*, not its *salts*: one `src/` line moves every mined address with `make test` green | the independent audit (`AUDIT_LIVE_TOOLING_FIXES.md` §F-1) | `binding.portalArgs` + four new assertions (E–H) that re-derive every address through this tree's own Portal, no RPC | A1 and A2 reproduced RED, `--attack none` green, 611/611 |
| **F-2** | the width backstop is gone (v3 and v4hooked both return 10) and `padKind`'s header still promised it | the audit (§F-2) | `readLaunch` guard three: decode bounds from quantities the *contracts* constrain, ceiling read off the pad | both misroute directions refused, both truthful decodes unchanged, mutants M48–M51 |
| **F-3** | §2.5's "live result" is not a transcript, and its `was: 0` is false | the audit (§F-3) | §2.5 replaced with a real pinned run and the fabricated lines removed | the transcript is quoted from a log this run produced |
| **F-4** | the PR is 5 commits / 26 files, not "7 modified, 2 added" | the audit (§F-4) | §8 corrected, with the merge-base measured | `git merge-base` + `git diff --name-only` |
| **F-5** | §6.3 overstated the `make anchors` gap: `prove-guards.mjs` throws `ANCHOR LOST`, so it is a **cost** gap | the audit (§F-5) | §6.3 corrected **and** the gap closed — the keeper's manifest is now the fifth `make anchors` reads | 170 → 221 anchors; the four pre-existing rots measured identical at `903fe54` |
| **F-10** | `rpc.mjs:243` hardcodes `"latest"`, so no keeper number can be re-derived | the audit (§F-10) | `Rpc({blockTag})` + `keeper.mjs --at-block`, refused with `--send` | an archive control that fires: the same slot answers differently at two heights |
| — | every published count carried no block height | the brief | three tools pinned; every number below carries the height it was taken at | the same |

---

## 1. F-1 — THE CLASS FIX DID NOT HOLD, AND IT WAS THE POINT OF THE ROUND

### 1.1 Reproduced first, before anything was changed

`tools/remediate-live-tooling/attack-fixture-binding.mjs`, run at `903fe54` with the shipped
`test/HookFixtureBinding.t.sol` (A–D only):

```
ATTACK A1   one line in src/ArgusV4HookedPortal.sol - a domain separator in _hookCreate2Salt
  make test                       EXIT=0   607 passed, 0 failed, 47 suites
  HookFixtureBindingTest          ok. 4 passed; 0 failed
  the fixture promises            0xc2fad87735952e4a23299b2d305fbc52018ee044   low 14 bits 0x2044
  unmutated derivation            0xc2fad87735952e4a23299b2d305fbc52018ee044   <- control: reproduces the fixture
  under A1 the Portal uses        0x26eb6bb011a95afa868bd6396fd61d515b9202ed   low 14 bits 0x02ed

ATTACK A2   a comment in src/ArgusV4TaxHook.sol + three hand-patched binding fields + the pin
  new creation code               0x0e516596…  (6109 bytes, was 6109)   <- identical length, CBOR trailer moved
  make test                       EXIT=0   607 passed, 0 failed
  the fixture still promises      0xc2fad877…e044, which the mutated tree will never deploy to
```

Both reproduce the audit's numbers exactly, including `0x26eB6bb0…02ed`. The harness restores every
file it touches and prints the `sha256` verdict per file; it rebuilds `out/` afterwards, because it
deliberately runs in the repository's own artifact directory (seven unit suites read `out/` through
`vm.readFile` and `foundry.toml` pins the literal `./out`, so a redirected `FOUNDRY_OUT` would make
the mutation invisible to them — the false-pass shape a parallel window measured on the committed
provers).

### 1.2 What A–D actually bound

Only **A** compares the fixture to the tree, and only to the hook. **B** re-hashes the fixture's own
tail; **C** and **D** are the fixture checking itself. Nothing bound `mined.hookSalt`, `mined.hook`
or the four negatives — the salts a creator pays to mine — and the fixture's dependency set is wider
than the hook: its generator deploys `ArgusV4HookedPortal` **from this tree**
(`test/fork/ArgusV4HookedLine.t.sol:220`), so `_hookCreate2Salt`, `_splitterSalt`, `POOL_FEE`,
`TICK_SPACING`, `splitterImpl` and the Portal's own address are inputs to every address in the file.

### 1.3 The fix: re-derive the addresses, offline

Every address in the fixture is
`CREATE2(portal, hookCreate2Salt(creator, hookSalt), hookInitCodeHash(predictSplitter(creator, tokenSalt), buy, sell))`,
and all three of those are `public` on the Portal. What was missing was a way to *stand that Portal
up* without a fork, because `address(this)`, `poolManager`, `splitterImpl`, `treasury` and
`quoteAsset` all enter the derivation.

- **The handshake now prints the Portal's ten constructor inputs** (`HSM:portalArgs.*`), and the
  generator records them as `binding.portalArgs`.
- **`test/HookFixtureBinding.t.sol` rebuilds that Portal**: stubs etched at the four addresses that
  do not enter the derivation, the Portal constructed with the recorded values, then `vm.etch`ed at
  the recorded portal address so `address(this)` is right. The constructor is part of the check — it
  refuses any quote asset that is not `ArgusUnits.USDC`.
- **E** asserts the tree reproduces `binding.splitter` and `binding.initCodeHash`.
  **F** asserts the mined salt derives to `mined.hook` **and** that it carries
  `ArgusV4HookFlags.REQUIRED`. **G** asserts each negative derives to its recorded address and is
  valid for the inputs it was mined for (non-vacuity). **H** asserts each is invalid under the
  happy-path inputs.

The fixture was **regenerated by its own generator** — not hand-edited — with `ARC_RPC_URL` set:
handshake, mine, write, cross-check on a fork, three deliberate breaks that must each turn the
cross-check red at the named assertion, restore. `PROVER PASSED`, and the handshake reproduced the
committed values byte for byte (portal `0xA4AD4f68…`, splitter `0xc1cA0905…`, initCodeHash
`0x725b2ca4…`), which is what makes the regeneration a re-mine rather than a different deployment.

### 1.4 After

```
--attack none   EXIT=0   611 passed, 0 failed, 47 suites      HookFixtureBindingTest 8/8
--attack a1     EXIT=1   609 passed, 2 failed                 test_F, test_G
                the message names the re-mine, and the address the test derived
                (0x669d927f…12b4) is the address the offline harness derived independently
--attack a2     EXIT=1   609 passed, 2 failed                 test_F, test_G
```

`test_E` stays green under A2 — correctly: A2 patches the bookkeeping so the bookkeeping agrees. It
is `test_F`/`test_G`, the salts, that cannot be satisfied without re-mining.

### 1.5 What this still does NOT bind, stated rather than implied

- **The prose fields.** `_README`, `note`, `generatedAt`, `tries`, `ms` are not checked, because
  nothing derives an address from them. The `_README` now says so instead of claiming that *any*
  non-regeneration edit goes red — which was false when written and is the sentence the brief asked
  to be made true or deleted.
- **The live pads.** This fixture describes a Portal deployed **on a fork**, which is what the miner
  cross-check needs. It is not a statement about `0xa36c443a` or any deployed pad.
- **That a green suite means a creator's salt works today.** It means the salt matches *this tree*.
  If the deployed Portal differs from this tree, that is a different question and the census owns it.

---

## 2. F-2 — THE WIDTH BACKSTOP WAS GONE AND THE HEADER STILL CLAIMED IT

### 2.1 The claim, and the measurement

`discover.mjs`'s `padKind` header promised: *"{readLaunch} therefore re-checks the returned WORD
COUNT against the kind and refuses a mismatch … so a wrong verdict here fails loudly one call
later."* True while v3 was the only ten-word line. `SHAPES.v4hooked[10]` made the widths collide.

`tools/remediate-live-tooling/width-collision-control.mjs` fetches live `launches()` returndata and
decodes it offline through **both** the committed `903fe54` libraries and this tree's, at block
**19,872,265**:

```
v3 launch      pad 0x0F1C7Cb2…  token 0xece5ca8b…  10 words
hooked launch  pad 0xa36c443a…  token 0xa4824d19…  10 words     <- the two widths are equal

THE PROBE - a v3 launch decoded as `v4hooked`
  BEFORE  ok=true  witnessed=true  hook=0x…0001  buyTaxBps=7.663094487259474e+47
                                   positionId=472035471999010235001134595937169411076269236979
  AFTER   ok=false  "the hook at word 4 is 0x…0001, whose low permission bits are 0x0001 and not
                     0x2044 … this is not a hook, it is another line's word read at this line's offset"

THE PROBE, OTHER DIRECTION - a hooked launch decoded as `v3`
  BEFORE  ok=true  witnessed=true  locker=0x…00b5  positionId=376400
  AFTER   ok=false  "bonded at word 4 is 1317918415747826616364083700207965749943321305156, which is
                     not a bool - this struct is not a v3 Launch"

CONTROL 1  the same v3 launch as `v3`          BEFORE ok=true / AFTER ok=true, locker and positionId identical
CONTROL 2  the hooked launch as `v4hooked`     BEFORE ok=true / AFTER ok=true, hook/tax/tickBond identical
```

Both controls matter more than the probes: a bound set so tight that it refuses everything would
look like a fix and would be a worse defect than the one it replaces.

### 2.2 What replaced the width

A third guard in `readLaunch`, driven by a required `bounds` field per line in `lines.mjs`. None of
it is a width; each is a quantity a **contract** constrains, so it holds for every real launch on its
line and fails for a struct that belongs to another one:

| bound | where the number comes from |
|---|---|
| the hook's low 14 bits are `0x2044` | `ArgusV4HookFlags.REQUIRED` under `ALL_MASK`. The hook's own constructor asserts this about its address, so a launch exists only if it held |
| tax legs `<= MAX_TAX_BPS` | **read off the pad** (`MAX_TAX_BPS()`), falling back to the line table and reporting which source was used |
| `tokenIsToken0` / `bonded` are 0 or 1 | a bool is the cheapest impossible value; the raw word is now kept beside the decoded bool, because `word === 1n` collapses "false" and "this is not a bool" |
| the locker exists | a launch that exists always has one |

They run only when `creator != 0`: `launches()` on an unknown key returns the zero struct, and that
is an answer, not a malformed one.

### 2.3 🔴 READING THE CEILING OFF THE PAD WAS NOT A FLOURISH — TWO LIVE PADS DISAGREE WITH THE TABLE

At block **19,872,265**, `MAX_TAX_BPS()` per pad:

```
0x056B278e  v4hooked   8 words   tokenCount 0    MAX_TAX_BPS  900
0xfA6d6aB9  v4hooked   9 words   tokenCount 0    MAX_TAX_BPS  900
0x7A17Ab01  v4hooked   9 words   tokenCount 1    MAX_TAX_BPS 1000
0xa36c443a  v4hooked  10 words   tokenCount 19   MAX_TAX_BPS 1000
three v3 pads                                    reverts (the line has no tax, and is not probed)
```

`lines.mjs` declares 1000, because that is what this tree compiles. **Two live Portals enforce 900.**
No launch exists on either today, so nothing is mis-bounded right now — but a table-sourced ceiling
would have accepted a 950 bps leg on a pad that could never have produced one, which is exactly the
"a word this large is not a tax rate" signal being thrown away. The fallback is still there for a pad
that does not answer, and the source of the number is reported per pad.

### 2.4 The bound accepts every real launch — measured, not assumed

At **19,872,265**, over all 22 live launches (`tools/remediate-live-tooling/measure-live.mjs`):

```
hooked launches 20; their hook low-14-bit values:  0x2044 x20      <- 20 of 20, no exceptions
hooked launches with a tax leg over MAX_TAX_BPS:   0
    and two launches sit EXACTLY at the ceiling (BARC sell 1000, ELIZABAO sell 1000),
    which is why the comparison is `<=` and not `<`
```

### 2.5 Mutation coverage

`prove-guards.mjs` gains four, and `51/51 guards proven | tree restored: yes | suite after: green`:

- **M48** the whole guard removed → the both-directions test goes red (this is the pre-fix behaviour).
- **M49** the hook-permission-bits check removed → red.
- **M50** the bool check removed → red (this is the *other* direction, which the width never caught).
- **M51** the ceiling taken from the table instead of the pad → the ceiling test goes red. This is the
  half-repair that passes every test whose fixture happens to agree with the table.

Each names a different control test that must stay green, and every one of the four was run.

### 2.6 A second pad-level discriminator exists and is not used — measured, reported, not wired in

`discover.mjs` says, correctly, that there is **no other pad-level discriminator** than the ABI
width, because `bondFdvUsdc6()`, `tickBondFor(address)` and `bondTick()` answer on no pad. That is
true of the pads the census probed and it is **no longer true of the newest Portal**: this tree's
`ArgusV4HookedPortal` publishes `uint8 public constant LAUNCH_STRUCT_WORDS = 10`, and at 19,872,265
`LAUNCH_STRUCT_WORDS()` answers **10 on `0xa36c443a`** — the pad carrying 19 of the 22 launches — and
**reverts on the other six**. So the busiest pad on the chain will now tell you its own struct width,
and it agrees with what `launches(address(0))` reports.

I did not wire it in. It corroborates the width probe rather than replacing it, it is available on
exactly one pad, and adding a probe means teaching every RPC double to answer it — which the suite's
fidelity system correctly forces (it is how the `MAX_TAX_BPS()` probe was caught the moment it was
added). **Recorded as available evidence, at a height, rather than spent.**

### 2.7 What I did not claim

- **That a misroute is reachable today.** All seven live pads classify correctly under `padKind`'s
  two-sided probes at 19,872,265. This is defence in depth, restored, plus a comment that was false
  and is now the measurement.
- **That the bounds are a `padKind` replacement.** They catch the *consequence* of a wrong kind, one
  call later — which is exactly what the header used to promise and what the width stopped doing.

---

## 3. THE THREE FALSE REPORT CLAIMS

All three are corrected in `outputs/LIVE_TOOLING_FIXES_2026-09-08.md`, in place, marked as
corrections rather than silently rewritten.

**F-3 — §2.5 was presented as a transcript and two of its five lines are not printed by the keeper.**
`struct-width refusals: 0` and `planned crank rows: 51` occur nowhere in `tools/keeper/`. The
substance of both was true; the defect is that a reader cannot tell which lines the tool emitted, in
a report whose own §4 is about instruments that print things they did not measure. **And its
`was: 0 planned rows` is false** — the audit ran the `arc-chain` keeper libraries against the live
chain and measured **7** action rows before the fix, because the three decodable launches always
planned. §2.5 now carries a real, pinned run.

**F-4 — the PR is five commits and 26 files.** Corrected in §8, with the merge-base measured
(`84467f5`) rather than assumed.

**F-5 — §6.3 overstated the anchors gap.** The rot was never silent: `prove-guards.mjs:73-74` throws
`MUTANT NOT APPLIED` and `:610-613` prints `ANCHOR LOST` and increments `bad`; `make keeper` is
inside `make verify`, so M5 (0 occurrences) and M28 (2) would both have gone red and been named. It
is a **cost** gap — 51 suite runs instead of milliseconds, and after `census` instead of first.

---

## 4. EVERY COUNT, WITH THE BLOCK IT BELONGS TO

Three parties measured this chain within about twenty minutes of each other and got three different
answers. None of them was wrong.

| quantity | subject report @ 19,853,567 | audit @ 19,860,359 | this run @ 19,872,265 |
|---|---|---|---|
| pads | 7 | 7 | **7** |
| launches | 21 | 22 | **22** |
| launches on `0xa36c443a` | 18 | 19 | **19** |
| deployer nonce | — | 403 | **404** |
| hooked launches | 19 | 20 | **20** |
| never cranked | 6 | **7** (those six **+ ARCHITECTS**) | **6 again** — `ARCHITECTS` now reads `collect 1 distribute 1` |
| control: launches that DO show a crank | 15 of 21 | 15 of 22 | **16 of 22** |
| `rewardTracker()` zero on both contracts | 8 of 19 hooked | 9 of 20 | **9 of 20** |
| `rewardMode` correlation | 19/19 | 20/20 | **20/20** — every zero is `NONE`, every tracker is `QUOTE` |
| `FeesCollected` / `Distributed` logs | 265 / 106 | 274 / 115 | **280 / 122** |
| keeper action rows | 51 (all `hold`) | 64 | **64** (57 `hold` + 7 `CRANK`) |

🔴 **THE BRIEF SAID "SEVEN NEVER-CRANKED, NOT SIX". BOTH ARE RIGHT AND NEITHER IS DURABLE.**
`ARCHITECTS` was the 22nd launch and had never been cranked when the audit measured it at
19,860,359; by 19,872,265 it has one collect and one distribute, so the set is the same six the
subject report named. This is the clearest single argument for the pin: the same tool, the same
instrument, three answers, no error anywhere.

⚠️ The count of six is **not** the interesting set, and the subject report says so itself: `BARC` has
0 collects and 18 distributes, and `SQUIRREL`/`CASH`/`ROOM` have collects and 0 distributes at this
height. On the hooked line `collect()` only forwards to the splitter, so a launch with collects and
no distributes is money one hop short of everybody it is owed to. That set is larger than six and it
is not what "never cranked" counts.

**Provenance, identical in all three:** a deployer nonce walk over `0x7d613c…6beE4`, not the seed
file — the seed holds six of the seven pads and the seventh carries 19 of the 22 launches.

🔴 **THE 18/19 SPLIT IS NOT A DISAGREEMENT AND CAN BE CHECKED BY ANYONE**, which is the whole point
of pinning. `eth_call` `tokenCount()` on `0xa36c443a`:

```
19,500,000  ->  0x        (the pad does not exist yet - a short return, NOT a zero)
19,700,000  ->  5
19,800,000  ->  13
19,853,567  ->  18        <- the subject report's number, at the subject report's height
19,860,359  ->  19        <- the audit's number, at the audit's height
19,872,265  ->  19
```

⚠️ **The endpoint serves archive state.** The audit's first explanation for why `51` could not be
re-derived — that it does not — was invented and it retracted it; this table is the same probe run
again. **The obstacle was `rpc.mjs:243`.**

---

## 4.1 🔴 `51` WAS REAL, AND THE SENTENCE BESIDE IT DOES NOT REPRODUCE

The audit could not re-derive `planned crank rows: 51` and said so. With `--at-block` it is one
command. Replayed at **the subject report's own height, 19,853,567**:

```
launches: 21                                  <- the subject's number, exactly
grep -E '^\s+(hold|CRANK)\s' | sort | uniq -c
  51 hold                                     <- the 51, exactly
  10 CRANK
rpc: 1113 calls, 0 rate-limited
```

**So `51` was a real measurement and it is the count of `hold` rows.** What does not reproduce is the
sentence beside it — *"All 51 rows are `hold` … the keeper is saying these harvests are not yet worth
their gas"*. At that height this tree's keeper also plans **ten `CRANK` rows**, and they are not
marginal:

```
CRANK  splitter-distribute POTATO   splits 12.614949 USDC + 4.1e24 token units   harvest is 1912x its gas cost
CRANK  splitter-distribute ARK      splits  6.200795 USDC + 5.0e23 token units   harvest is  670x its gas cost
CRANK  collect             POTATO   harvest 1.682899 USDC                        earns 5.34 USDC/hour
CRANK  splitter-distribute JOAN / LOCK / 5042 / BARC   parked principal from a liquidity add that failed earlier
```

⚠️ **I did not explain the difference and I am not asserting the subject's run was wrong.** Its
keeper ran unpinned across 19,848,893 → 19,853,567 and I ran this tree's code at the endpoint of that
range with a fresh state file; the gas price is live even in a pinned run (below), and `state.json`
caches `lastCollect` heights. None of those plausibly flips a 1912× row, so the honest statement is:
**the number reproduces, the characterisation does not, and the gap is unexplained.** A reader should
treat "all rows are hold" as a sentence about one run, not about this keeper.

⚠️ **A pinned run is pinned in STATE, not in PRICE.** `eth_gasPrice` takes no block parameter, so two
pinned runs at 19,872,265 priced the same rows at **20.00** and **21.50 gwei**. Everything else about
them was identical — 7 pads, 22 launches, 64 rows, 1,144 RPC calls, both times. The keeper's header
now says this rather than leaving a reader to assume a pin covers it.

---

## 5. F-10 — THE KEEPER CAN NOW BE AIMED AT A BLOCK

`Rpc` takes `blockTag`; `eth_call`, `eth_getCode`, `eth_getBalance`, `eth_getTransactionCount` and
`eth_estimateGas` use it; `blockNumber()` returns the pin when pinned and `headBlockNumber()` is
there for the "how far behind am I" line. `keeper.mjs --at-block N` wires it, and the report gains
`readAt`, `pinned`, `chainHead` and `blocksBehindHead`.

**Two refusals, both fired:**

```
--send --at-block 19853567   -> "--send and --at-block are opposites: a pinned run decides from
                                 state that is no longer current"        exit 2
--at-block notanumber        -> "block pin \"notanumber\" is not a block number or 0x-quantity"
```

A pin must never silently become `latest`; that is the same collapse `rpc.mjs`'s own header rejects
for rate limits, one field over. And a pinned run may not broadcast: every decision in it is made
against state that has moved.

`tools/arc-pad-census/crank-history.mjs` gained the same flag, for the same reason — it was reading
`"latest"` on every call while naming the head it started at.

---

## 6. WHAT I REFUSED TO CONCLUDE

- **That the eight-word shape is right.** `0x056B278e` still has `tokenCount() == 0`. It is
  `witnessed: false`, it says so on every row it decodes, and this run did not change that.
- **That the deployed pads run this tree.** The fixture work proves the fixture matches *this tree*.
  Whether `0xa36c443a`'s hook is this tree's bytecode was not re-examined; the census's finding that
  it is one revision earlier stands as written.
- **That a misrouted `kind` is reachable in production.** It is not, at my pin, on any of the seven
  pads. I did not enumerate what a future Portal could answer.
- **Anything about `aggregate.json`'s `controlEmitters` labelling.** Untouched, as instructed. I did
  read the file to check one number: it records **195**, where the report's §5 says 288. Flagged, not
  investigated, not changed.
- **That `make verify` passes.** It does not, and it did not before this branch: `make anchors` is
  red on four `MN*` anchors rotted against `src/ArgusV4HookedPortal.sol`, which is outside the
  permitted scope to re-anchor and could not be re-proven without a multi-hour fork mutation run.

---

## 7. WHERE MY OWN INSTRUMENTS WERE WRONG FIRST

1. **`if (!k.kind) continue` counted 150 pads in the first 150 nonces.** `padKind` returns
   `{kind: "not-a-pad"}` for a refusal — a **string**, and every string is truthy. The walk was
   classifying every codeless address as a pad. Caught by a progress line I had added for an
   unrelated reason (the walk is slow), which is the only reason it was caught at all rather than
   producing a confident wrong census.
2. **The rebuilt Portal died `CreateCollision` before it ever ran.** The fixture's addresses are
   CREATE addresses of the *fork test contract* at nonces 1–7, and a forge test contract starts at
   the same address with the same nonce — so my stubs walked straight into them. Fixed with
   `vm.setNonce(address(this), 4096)` and recorded in the test, because the next person will hit it.
3. **I ran two copies of the live measurement against the same endpoint and the same log file.** They
   rate-limited each other and the log looked hung. The second run is the one reported; the first was
   killed, not blended.
4. **My archive control asked a question at a height where the contract did not exist.** `eth_call`
   answered `0x`, `BigInt("0x")` threw, and the whole run exited "COULD NOT MEASURE" — correctly, but
   for a reason that was mine. A short return is not a zero; the control now reads it as "no answer"
   and picks a witness height above the pad's deployment.
5. **A label in that control said `at 19,500,000` beside a number read at 19,700,000** for one run,
   after I moved the witness height and missed the string. A wrong label on a right number is the
   exact class this remediation is about; it is fixed and it is recorded here rather than quietly.
6. **My first suite-line parser reported "(that suite did not run)" for suites that had run.** The
   regex expected `Suite result:` on the line after the `Ran N tests for …` header. The totals were
   right and the per-suite line — the one that stops a green total from hiding a red file — was
   blank, which is the least useful place to be wrong.
7. **I read `EXIT=0` off a pipeline whose last command was `tail`.** `node prove-mutant-anchors.mjs |
   tail` reports `tail`'s status, and the real exit is 1. This is item 9 of the subject report's own
   §4, committed again while writing about it; the anchors numbers here come from a run with no pipe.
8. **The keeper's new probe was refused by the suite's own doubles, and the refusal was right.**
   `padTaxCeiling` sent `MAX_TAX_BPS()` to v3 pads, which do not declare it — *"the keeper sent a
   selector the real contract cannot answer"*. The fix is not to teach the doubles to answer it: it
   is to not send it, because the line has no tax. The fidelity system caught a design error in
   fifteen seconds that would otherwise have been a revert nobody read.
9. **My nine-word test fixture carried a hook address no hook can have** (`0x…0888`). It was fine
   while nothing checked the permission bits and it made the new bound unwitnessable the moment there
   was one. A fixture that could not exist on chain cannot witness a guard about the chain.

---

## 8. GATE STATE

| | at `903fe54` | now |
|---|---|---|
| `forge test --no-match-path 'test/fork/*'` | 607 / 0, 47 suites | **611 / 0, 47 suites** |
| `test/HookFixtureBinding.t.sol` | 4 tests | **8 tests**, and A1/A2 now red it |
| `node tools/keeper/keeper.test.mjs` | 76 / 0 | **78 / 0** |
| `node tools/keeper/prove-guards.mjs` | 47/47 | **51/51 proven, tree restored** |
| `node tools/keeper/prove-rpc-fakes.mjs` | 40 doubles + missing-artifact | unchanged |
| `node tools/hooked-line/prove-mutant-anchors.mjs` | 170 anchors, **4 rot (pre-existing)** | **221 anchors, the same 4 rot** |
| `make census` | red (pre-existing: 8 libraries against a pin of 7) | unchanged |
| `make verify` | red at `anchors`, so `census`/`keeper`/`test` never run under it | unchanged |

⚠️ **THE TWO "pre-existing" LABELS IN THAT TABLE ARE HALF WRONG AND §9.2 MEASURES WHICH HALF.**
`make census` is red on `arc-chain` too, so that one is the repo's. The four rotted anchors are
**not** — they are green at `f8957e0`, re-anchored upstream, so they are this branch's staleness and
they disappear on merge. "Pre-existing on this branch" and "pre-existing in this repository" are
different claims and this table made only the second one.

**No `src/` file is modified.** The three transient mutations (`ArgusV4HookedPortal.sol`,
`ArgusV4TaxHook.sol`, and the pin/fixture pair) were restored and verified by `sha256` inside the
harness that made them.

---

## 9. THE STALE CENSUS CONSTANT, AND WHAT `arc-chain` HAS ALREADY OVERTAKEN

Added 2026-09-08, after `git fetch origin` moved `arc-chain` from `3526a8c` to **`f8957e0`** — 39
commits ahead of this branch's merge base (`84467f5`), including `d88e529` (`claim()` wired to the
splitter) and, load-bearing for everything below, **`2419510`**, which changed `src/ArgusV4TaxHook.sol`.

### 9.1 🔴 `DOCUMENTED_HASH` WAS A FORECAST COPIED OUT OF A DOCUMENT, AND BOTH THE CHAIN AND THE MERGE TARGET HAD MOVED PAST IT

`tools/arc-pad-census/hook-bytes.mjs` carried
`DOCUMENTED_HASH = 0x9c0e9a3e…` at 6,109 bytes, transcribed from a `DEPLOYED.md` block written under
a heading that said the hook was **not yet deployed**. Nothing re-derived it after it was written
down, and nothing in this repository reads `DEPLOYED.md`, so it could not go red on its own.

**Established off the chain, not off the document.** Part (A) of that same tool extracts the deployed
creation code from `ArgusV4HookedPortal`'s runtime and *checks* the slice: it hashes the candidate
with the nine constructor args and requires the result to equal what the Portal's own
`hookInitCodeHash(splitter, buy, sell)` answers. A wrong offset or a wrong length cannot pass it.

```
pad     0xa36c443a797771df82533b8b4a86f0affd970862      hook 0xe6d9817363fc91cd15eb0e9ceeba038913e12044
Portal.hookInitCodeHash(0xfe1373cd…, 300, 300) = 0x6dc7fcda6de61471b443584f70620eae0f80f012081a65c4285fe8a148151e0d
Portal runtime 24,324 bytes; anchored at 24,199; creation code ends at 24,239
SELF-VALIDATED slice [18,161 .. 24,239), 6,078 bytes
keccak256(deployed creation code, NO args) = 0x20806181287d15cdaffed9d21305db8ee98fdcbfe3c8bb252884e912d3db85ae
```

| | keccak256 | length |
|---|---|---|
| **deployed, extracted from the Portal runtime** | **`0x20806181…85ae`** | **6,078** |
| `arc-chain` @ `f8957e0`, compiled here (OZ 5.6.1 / 0.8.24 / cancun / runs=200) | `0x20806181…85ae` | 6,078 |
| this branch @ `903fe54`, compiled here | `0x9c0e9a3e…eef8` | 6,109 |
| the old constant | `0x9c0e9a3e…eef8` | 6,109 |

**Two independent routes to the number and one of them never touched the chain.** `DEPLOYED.md` on
`arc-chain` records the same hash and length, and `HookCreationCodePin.t.sol` there pins the tree to
it — both are corroboration, neither is the source.

**Controls.** The pad-wide sweep reports **one** distinct (runtime length, metadata tail) pair across
all **19** hooks on that pad, so the probe is not a sample of a mixed set. The tool prints `MATCH …
delta 0` on the pinned pad and, run under `PAD=`, says plainly that a different reading on a
different pad is another hooked line rather than a regression — four hooked pads are live and they do
not all carry the same hook revision.

The constant is now `CHAIN_PINNED_HASH` / `CHAIN_PINNED_LEN` / `CHAIN_PINNED_PAD`. The rename is the
point: it pins the **chain**, `HookCreationCodePin.t.sol` pins the **tree**, and part (B) is where
the two are put beside each other. On this branch (B) now correctly prints `DIFFER`, because this
branch's hook source is the one `2419510` moved past.

### 9.2 EVERY GATE, RE-RUN ON BOTH SIDES

Run here, same machine, same `lib/` (OZ 5.6.1), forge 1.7.1, node v26.

| gate | this working tree | `arc-chain` @ `f8957e0` |
|---|---|---|
| `forge test --no-match-path 'test/fork/*'` | **611 / 0**, 47 suites, exit 0 | 603 / 0, 46 suites, exit 0 |
| `node tools/keeper/keeper.test.mjs` | **78 / 0** | 76 / 0 |
| `node tools/keeper/prove-rpc-fakes.mjs` | 40 doubles + missing-artifact, exit 0 | — |
| `node tools/keeper/prove-guards.mjs` | **51 / 51**, tree restored, exit 0 | 48 / 48, exit 0 |
| `node tools/hooked-line/prove-mutant-anchors.mjs` | **221 anchors / 5 manifests, 4 ROT, exit 1** | 173 anchors / 4 manifests, **0 rot, exit 0** |
| `make census` | **red — 8 libraries against a pin of 7**, exit 2 | **red, identically**, exit 2 |

Two things that were being carried as "pre-existing" are now separated by measurement:

- **`make census` is red on `arc-chain` too, for the same reason** (`ArgusV4HookFlags` is the eighth
  library against `--expect-libraries 7`). Repo-wide, not this branch's, and not this branch's to fix.
- **`make anchors` is GREEN at the tip.** `MN3`/`MN4`/`MN6`/`MN7` still exist there by id — upstream
  re-anchored them onto the current `src/ArgusV4HookedPortal.sol` in `1c18671`/`2419510`. So the four
  rots are **this branch's staleness, not the repo's**, and they disappear on merge rather than
  needing a fix here. That corrects §8's "pre-existing" label, which was true of the branch and read
  as true of the repo.

### 9.3 WHAT `f8957e0` OVERTAKES, AND WHAT IT DOES NOT

| working-tree change | overtaken? | measurement |
|---|---|---|
| **the salt-miner fixture's DATA** (`initCodeHash 0x725b2ca4…`, `hookCreationCodeHash 0x9c0e9a3e…`, the mined salts) | 🔴 **YES, on merge** | `2419510` changed the hook, the pin **and** the fixture in one commit; upstream's fixture is `initCodeHash 0xa5365a16…`, mined against the 6,078-byte hook. Every salt in this branch's fixture is mined against the 6,109-byte one |
| `test/HookFixtureBinding.t.sol` (A–H) | no | the file does not exist on `arc-chain`, or at this branch's merge base |
| `readLaunch` guard three / `lines.mjs` `bounds` / `padTaxCeiling` | no | `arc-chain` closed the width question a *different* way (`LAUNCH_STRUCT_WORDS()` + a `v4bond` row) and its own header concedes the residue: *"THE COLLISION THAT WOULD BE SILENT IS `v3` AGAINST `v4bond`, which are BOTH ten words"*. The bounds are the second lock on exactly that |
| `Rpc({blockTag})` / `keeper.mjs --at-block` / `crank-history.mjs --at-block` | no | `tools/keeper/lib/rpc.mjs` is byte-identical between `84467f5` and `f8957e0`; `crank-history.mjs` does not exist upstream |
| the keeper manifest inside `make anchors` | no | `prove-mutant-anchors.mjs` reads 4 manifests upstream and 5 here |
| the four rotted anchors | 🔴 **YES** | green at the tip; nothing to carry |

**Nothing here is dead code to drop.** The one thing that is genuinely overtaken is fixture *data*,
and it cannot be regenerated on this branch: the generator compiles this tree, so re-running it here
reproduces `0x9c0e9a3e…` again. It has to be regenerated **after** the merge, against the merged
`src/`, and `test_A` is the assertion that will say so — which is the guard this branch exists to add,
doing its job on the first real occasion it had.

### 9.4 ⚠️ THE MERGE IS NOT CLEAN, AND THAT IS A PROPERTY OF THE ALREADY-PUSHED COMMITS

`git merge origin/arc-chain` at `903fe54`, run in a throwaway worktree, conflicts in four files:

```
contracts-ark/test/fixtures/hook-salt-miner.json
contracts-ark/tools/keeper/keeper.test.mjs
contracts-ark/tools/keeper/lib/lines.mjs
contracts-ark/tools/keeper/prove-guards.mjs
```

All four predate this remediation — they are `614bc31…903fe54` against `84467f5…f8957e0`, two
independent rewrites of the same keeper line table. The substantive one is `lines.mjs`: this branch
probes the struct width **per Portal** (`padShape`), upstream asks the Portal to **declare** it
(`LAUNCH_STRUCT_WORDS()`) and adds a fourth `v4bond` row. Those are complementary — a declared
constant that the older Portals revert on, plus a measured width, plus the bounds this run added —
but they have to be reconciled by hand, by someone who has read both, and not by a merge driver.

### 9.5 WHAT THE MERGE ACTUALLY DID — RUN, NOT FORECAST

§9.3 and §9.4 above are forecasts, written before the merge. They are kept as written because the
part they got wrong is worth more than a corrected sentence. Both are now history, and in two
different ways:

**The four-file conflict §9.4 predicted is closed, and it was closed by `123bfac`, not by this run.**
That commit is itself a merge (`Merge: 7bd6caa f8957e0`) and it is where `padShape` and
`LAUNCH_STRUCT_WORDS()` were reconciled into one table — the declaration where it exists, the probe
where it does not, a refusal naming both numbers where they disagree, and `v4bond` demoted from a
kind to a shape. `arc-chain` has moved on since (`f8957e0 → 182cb70`, PRs #32/#33/#34/#35/#36 and the
hook-blob extraction), and **none of the twelve commits in that range touches any of the four files**
— measured with `git diff --quiet f8957e0 origin/arc-chain -- <path>` on each. So the second merge
conflicts in **one** file, and it is not one of the four.

**The one conflict, and why both sides are right.** `tools/hooked-line/prove-mutant-anchors.mjs`:
this branch added `tools/keeper/prove-guards.mjs` to `MANIFESTS`, `arc-chain` added
`tools/blob-extraction/mutants.json`. Neither replaces the other and both entries survive.

🔴 **AND THE PROSE AROUND THE LIST IS THE INTERESTING HALF, BECAUSE BOTH SIDES GOT IT RIGHT ALONE AND
WRONG TOGETHER.** The sentence "FIVE manifests" was correct on `arc-chain` (4 + blob-extraction) and
"Three manifests" was correct nowhere — this branch added a fifth entry and never restated it. Merged,
the list is **six** and neither count survives. The banner prints `MANIFESTS.length`, so the running
number was never wrong; only the sentence was. It now reads six, and the correction names which half
was whose. The same paragraph carried a second stale number in the other direction: "three shapes"
against a list that gained `readKeeperManifest` **on this branch**, so the bullet list is extended and
that correction is attributed here rather than absorbed into the merge's credit.

**§9.3's last paragraph was right about the mechanism and wrong about the timing.** It said the
fixture "has to be regenerated **after** the merge … and `test_A` is the assertion that will say so".
The regeneration happened inside `123bfac`; by the time this merge ran, `test/fixtures/hook-salt-miner.json`
already recorded `hookCreationCodeLen 6078` / `hookCreationCodeHash 0x20806181…`, and all eight
`HookFixtureBinding` tests are green **on the committed fixture, before anything is regenerated**.

That makes the green worth nothing on its own, so it was made to go red on purpose. Planting
`7bd6caa`'s fixture — the pre-merge one, mined against the 6,109-byte hook — into the merged tree:

```
[FAIL: … is stale: the hook's creation code has moved since it was written, so EVERY salt in it is
 dead and a creator mining against it pays for an address that can never launch …
 0x9c0e9a3e70a4c8f1… != 0x20806181287d15cd…]  test_A_theFixtureRecordsThisTreesHookCreationCode()
```

5 of 8 red (A, B, E, F, G), C and D still green because they are internal-consistency checks that a
stale-but-coherent fixture satisfies. **So `test_A` is live, it names the exact defect, and it is
green here because the hazard was already paid — not because nothing was checked.**
`node tools/hook-salt-miner/prove-hook-salt-miner.mjs` was also run to completion against the merged
tree (`ARC_RPC_URL=https://rpc.arc-scan.org`, fork pin 19,370,000): `PROVER PASSED`, all 9 diagnose
outcomes distinct, all 3 deliberate breaks caught. It rewrites the fixture with freshly mined salts
per run — the miner searches randomly, so a changed file is **not** evidence of staleness — and since
the `binding` block came back identical, that regeneration was reverted rather than committed.

**THE CENSUS PIN DID NOT MOVE, AND THAT IS CHECKED AT THE ROW LEVEL RATHER THAN THE COUNT.**
`--expect-contracts 14 --expect-libraries 8 --expect-untested 41` passes on the merged tree, exit 0.
Per #34, the count is the wrong instrument, so the full path table was dumped (`--json`) at three
points and diffed row by row on `(contract, fn, sendKind, verdict)`:

| tree | contracts | libraries | paths | untested |
|---|---|---|---|---|
| this branch pre-merge (`123bfac`) | 14 | 8 | 162 | 43 |
| `arc-chain` (`182cb70`) | 14 | 8 | **160** | **41** |
| **merged** | 14 | 8 | **160** | **41** |

- **merged vs `arc-chain`: 0 rows in either direction.** Not "the same count" — the same table.
- **merged vs pre-merge: exactly two rows leave, zero arrive**, and they are exactly the two the
  `Makefile` comment names and attributes: `ArgusV4HookedSplitter._net (via:_pushToken)` (arc-chain's,
  `daaa586`) and `ArgusV4HookedSplitter._allocate (via:_pushQuote)` (ours). Paths and untested fall
  together, one for one, which is the signature that separates a removed send from a blinded one.

🔴 **THIS MERGE HAS NO ROW OF ITS OWN TO NAME, AND THE REASON IS STRUCTURAL RATHER THAN LUCKY:**
`git diff origin/arc-chain -- contracts-ark/src` is **empty**. This branch changes tooling, tests and
documents and not one line of `src/`, so it cannot move a send path. The pin this branch inherits is
`arc-chain`'s (41/160, 8 libraries); the branch's own `Makefile` pinned 43 against 7 libraries and was
red on the library pin before the merge, which is the repo-wide red §9.2 recorded.

**EVERY GATE, RE-RUN ON THE MERGED TREE.** Same machine, same vendored `lib/`, forge 1.7.1.

| gate | merged tree | this branch @ `123bfac` |
|---|---|---|
| `forge test --no-match-path 'test/fork/*'` | **633 / 0**, 50 suites, exit 0 | 611 / 0, 47 suites |
| `node tools/keeper/keeper.test.mjs` | **82 / 0**, 17 suites | 82 / 0 |
| `node tools/keeper/prove-rpc-fakes.mjs` | 42 doubles + missing-artifact, exit 0 | same |
| `node tools/keeper/prove-guards.mjs` | **56 / 56**, tree restored, suite green after | same |
| `node tools/hooked-line/prove-mutant-anchors.mjs` | **243 anchors / 304 test refs / 6 manifests**, 0 rot, all verdicts resolve, exit 0 | 229 / 5 manifests |
| `make census` | **exit 0** at 14 / 8 / 41 | **red** — 8 libraries against its own pin of 7 |
| `node tools/hook-salt-miner/prove-hook-salt-miner.mjs` | `PROVER PASSED` | — |
| `node tools/remediate-live-tooling/width-collision-control.mjs` | both controls hold, refusal fires | — |
| `node tools/remediate-live-tooling/attack-fixture-binding.mjs` | exit 0, tree restored on all 4 files | — |

**AND THE WIDTH TABLE IS PROVEN AGAINST THE CHAIN RATHER THAN ASSERTED.**
`tools/remediate-live-tooling/prove-width-resolution.mjs`, Arc 5042, head **19,983,185**, 62 RPC
calls, 0 rate-limited, 0 transport failures — it runs the merged `padKind`/`padShape` themselves
rather than re-deriving them:

```
0x0F1C7Cb2  v3        declares: revert   probe 10   used 10  probe        tokens  1
0x31198FF0  v3        declares: revert   probe 10   used 10  probe        tokens  0
0xBed9880A  v3        declares: revert   probe 10   used 10  probe        tokens  1
0x056B278e  v4hooked  declares: revert   probe  8   used  8  probe        tokens  0
0xfA6d6aB9  v4hooked  declares: revert   probe  9   used  9  probe        tokens  0
0x7A17Ab01  v4hooked  declares: revert   probe  9   used  9  probe        tokens  1   (JOAN)
0xa36c443A  v4hooked  declares: 10       probe 10   used 10  DECLARATION  tokens 21
```

Four hooked Portals, **three widths**, **one declaration**. So the declaration cannot be required and
the probe cannot be dropped — each pad took its width from the declaration where it exists and the
probe where it does not, every pad answering both sources agreed with itself (the disagreement
refusal is unreachable on this chain, which is why it is the case a fixture has to construct), the
three v3 Portals are never *sent* the selector and all three revert it when asked directly, the bond
milestone is readable on the ten-word revision and on no other, and **7 of 7 live pads resolved to a
shape this keeper can decode.**

⚠️ **The 21 launches on `0xa36c443A` were 17 when `lines.mjs` was written and 19 at `123bfac`.** The
pad is live and being used; any count in this document is the day it was taken, not a constant.
