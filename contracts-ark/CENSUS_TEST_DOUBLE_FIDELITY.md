# The test-double fidelity census

**Branch** `census/test-double-fidelity`, cut from `remediate/keeper-in-kind-refusal` @ `a7ef5bf`.
**Hooked line** swept separately from a detached worktree at `origin/remediate/v4-portal-treasury-ceiling` @ `850bb8a`.
**Chain readings** Arc mainnet 5042, block 19,566,293. **Nothing was broadcast. Nothing under `src/` changed.**

---

## The headline

**One defect, already fixed, nothing else.**

Two hundred and six test doubles were examined on this branch and two hundred and nineteen on the
hooked line. **Zero of them diverge accidentally from the contract they stand for, so zero tests rest
on a divergence.** The keeper's `rewardMode()` probe — four tests, one mutant and one review all
vouching for a contract that does not exist — remains the only instance in either tree, and it is
closed at `a7ef5bf`.

That is not a comfortable silence. Everything that could carry the defect was measured and named:

| | this branch | hooked line |
|---|---|---|
| production interfaces checked against the real contract | 13 | 21 |
| — diverging | **0** | **0** |
| `vm.etch` substitutions over a **real** address | 6 | 6 |
| — answering what the real address does not | **0** | **0** |
| test doubles examined | 206 | 219 |
| — production-reachable | 89 | 94 |
| — **ACCIDENTAL** | **0** | **0** |
| — needing a human look (weak subject) | 1 | 1 |
| keeper probe sites checked against artifacts | 29 | n/a (no keeper on that line) |
| — with no real contract answering | **0** | — |

**696 of the suite's 994 test functions (70.0%) live in files that declare a production-reachable
double. None of those doubles diverges, so the number of tests measuring a contract that does not
exist is zero.**

The census that produced these numbers was itself put on trial first: four divergences were planted,
one per lane, and it flagged all four. The output is pasted below.

### The load-bearing structural reason, which is more useful than the count

Solidity closed this hole and JavaScript did not. A Solidity double reaches production **only through
a declared interface**, and that same interface constrains the real contract — so a double cannot
answer something the real contract lacks unless the *interface* is wrong first. Lane A1 checks
exactly that, across every production interface on both branches, against compiled artifacts for
first-party contracts and against live deployments for Uniswap v3/v4, Permit2 and Arc's `0x3600`.
The hooked line's 21 contain this branch's 13 plus eight of its own; all 21 distinct interfaces across both branches are faithful.

The keeper is JavaScript. It composes calldata from a selector table with no compiler between the
table and the contract, which is why the defect happened there and nowhere else. **The two remaining
paths with the same freedom are `vm.etch` (a double's code installed at a real address, no type
relating them) and the keeper's own probe table.** Both are now measured on every run, and both are
clean.

---

## Lane A1 — production interfaces against the real contracts

An interface that declares a function the real contract does not have IS the keeper defect with the
compiler's blessing: production sends it, every double implementing the interface answers it, and
only the real deployment refuses. This is the check that matters most in Solidity, and it is the one
that makes the rest of Lane A nearly vacuous — which is stated here rather than left for a reader to
discover.

First-party interfaces are compared against `out/<Name>.sol/<Name>.json`. Third-party interfaces have
no local artifact, so they are compared against the deployment.

| interface | real contract | declared | verdict |
|---|---|---|---|
| `IArgusDividendTracker` | `ArgusDividendTracker` (artifact) | 13 | faithful |
| `IArgusDividendTrackerSync` | `ArgusDividendTracker` (artifact) | 1 | faithful |
| `IArgusTaxProcessor` | `ArgusTaxProcessor` (artifact) | 5 | faithful |
| `IArgusTaxToken` | `ArgusTaxToken` (artifact) | 10 | faithful |
| `IArgusV4LaunchToken` | `ArgusV4LaunchToken` (artifact) | 1 | faithful |
| `IUniswapV3Factory` | `0xf0db7b58…` (live) | 4 | faithful |
| `IUniswapV3Pool` | `0x0AE60c48…` (live) | 11 | faithful |
| `INonfungiblePositionManager` | `0x39654A85…` (live) | 6 | faithful |
| `IV4PositionManager` | `0x6049c9a0…` (live) | 4 | faithful |
| `IV4PositionManagerPad` | `0x6049c9a0…` (live) | 5 | faithful |
| `IV4PoolManager` | `0x8366a39C…` (live) | 1 | faithful |
| `IV4StateView` | `0xF3334192…` (live) | 2 | faithful |
| `IPermit2` | `0x00000000…78BA3` (live) | 1 | faithful |

The hooked line adds eight more, all faithful, and they are the highest-risk shape in either tree —
hand-declared minimal interfaces onto somebody else's contract, exactly what `test/utils/ArcV4.sol`
warns about in its own header:

`IArgusV4RewardTrackerMin` (2) · `IArgusV4HookedTokenMin` (1) · `IArgusV4HookedLockerMin` (1) ·
`IArgusV4LaunchTokenView` (2) · `IPermit2Approve` (1) · `IV4PoolManagerSwap` (5) ·
`IV4StateViewMin` (2) · `IV4PoolManagerTake` (1).

---

## Lane A2 — `vm.etch`, the one Solidity path with no type in it

Thirty-two etch sites, nineteen distinct target/payload pairs. Thirteen install code at addresses
invented by the test, where there is no real contract to impersonate. **Six install a double over an
address that holds a real contract**, and those are the ones that can lie:

| double | etched over | verdict |
|---|---|---|
| `MockArcUsdc` (4 files) | `0x3600…` real USDC view | every selector it answers is present on the real contract |
| `MockNativeUsdc` (3 files) | `0x3600…` real USDC view | same |
| `ArcNativeUsdcShim` | `0x1800…0000` native precompile | within the real surface; see the shim verdict below |
| `ArcBlocklistShim` | `0x1800…0001` blocklist precompile | within the real surface |
| `EF_MARKER` / `hex"ef"` | `0x1800…0000` | restores the real `0xef` marker byte; not an impersonation |

`MockArcUsdc` answers `balanceOf(address)`, `decimals()` and `transfer(address,uint256)`; all three
are present on the real `0x3600`. It does **not** answer `owner()`, `allowance(address,address)`,
`totalSupply()`, `name()` or `symbol()`, which the real contract does — an incompleteness, not a lie,
and the unit tests it serves never send them.

---

## Lane A3 — the doubles themselves

206 examined. Every one that is production-reachable now has a resolved subject (0 unresolved among
the 89); the 100 unresolved answer nothing production sends and are counterparties — buyers, sellers,
receivers, sinks — not stand-ins for a contract.

| verdict | count | meaning |
|---|---|---|
| **ACCIDENTAL** | **0** | answers a selector, or a type, its real subject does not, where production can reach it |
| REVIEW | 1 | a divergence under a subject attribution too weak to convict on — listed below |
| DELIBERATE | 0 (by surface) | see the note below; the deliberate doubles diverge in behaviour, not surface |
| INCOMPLETE | 72 (27 against an interface slot) | missing a selector the slot has |
| CLEAN | 132 | |
| HARNESS | 1 | inherits the real contract; not a double at all |

### The one REVIEW row, and why it is not a finding

```
? DirectCustody (test/fork/SpikeV4Custody.t.sol) best-guess subject ArgusV4FeeLocker [SLOT-WEAK]
    collect() returns (int128,int128); ArgusV4FeeLocker returns (uint256,uint256)
```

`DirectCustody` is not a stand-in for the fee locker. Its own header calls it *"Q1. Owns a v4
position DIRECTLY in the PoolManager"* — a spike measuring whether that custody model works at all —
and `int128` is v4's `BalanceDelta`, not a mistake. The census matched it to `ArgusV4FeeLocker`
because they share `collect()` and little else, which is why a weak subject yields REVIEW and not a
finding. **Reporting this as a defect would have been a manufactured finding, and the earlier draft
of the census did exactly that until the verdict was capped by the strength of the subject evidence.**

### Deliberate divergence — classified, not skipped

The brief asks that deliberate doubles be recorded as classified rather than silently dropped. They
were, and the honest result is that **a surface census barely touches them**: a lying token, a
reverting tracker, a gas-burning holder, a six-decimal impostor and a wrong-quote pool all diverge in
*what they do*, not in *what they answer*, so they come out CLEAN or INCOMPLETE on surface and their
intent never has to excuse anything. The intent table in `tools/census/lib/subjects.mjs` exists for
the hard case the brief names — a deliberate double diverging on an axis nobody intended — and on
these two branches it never had to fire: no deliberate double produced a surface divergence at all.

The census does print the near-miss it can see. Eight doubles answer a selector that belongs to a
*different* first-party contract — the literal shape of the keeper defect — and every one is
unreachable at that double's own slot, so no test can rest on it:

| double | answers | which really lives on | reachable at its slot? |
|---|---|---|---|
| `PreGraduationBlockToken`, `TaxShapedToken` | `graduated()` | `ArgusTaxToken` | no — their own `bool public graduated` |
| `RebaseToken` | `shareOf(address)` | the trackers | no |
| `GasBurningTracker` | `initialize(address,address,address,uint8,uint96,address[])` | `ArgusV4RewardTracker` | no |
| `MinimalTaxToken` | `mode()` | `ArgusV4RewardTracker` | no |
| `SwapBackStub` | `pool()` | `ArgusFeeLocker` | no |
| `LaunchSniper` | `uniswapV3SwapCallback(int256,int256,bytes)` | Portal / processor / token | no |
| `CreatorRoutingHarness` | `launch(…)` | `ArgusV4Portal` | no |

### INCOMPLETE, honestly scoped

72 rows, but only **27 are measured against an interface slot** and therefore mean anything. The other
45 compare a two- or three-function stub against a whole concrete contract — nobody expects
`ShareCaller` to reimplement 34 functions of `ArgusTaxToken`, and that row is noise from the census's
own subject resolution, not a property of the test suite. Of the 27 meaningful rows, the largest are
`RevertingTracker` and `GasBurningTracker` missing 12 of `IArgusDividendTracker` (deliberate: they
exist to fail), and the v3-pool doubles missing 3–9 of `IUniswapV3Pool`. None makes a test pass for
the wrong reason on either branch, because in each case the missing selector is never sent on the
path under test.

---

## Lane B — the keeper's probe surface, where the defect lived

Every `rpc.call(<role>, SEL.<x>)` and every selector the keeper puts in `calldata` for broadcast, read
out of the production keeper, and checked against the compiled artifact of every contract that role
can be. **29 probes, 0 with no real contract answering.**

The two rows worth naming:

- **`creator` → `mode()` / `payoutAsset()`.** This is the fixed line. The census confirms
  `ArgusV4RewardTracker` answers both and that `rewardMode()` is not among the selectors the keeper
  sends to a creator.
- **`address` → `arkFeeBps()`.** No contract in `src/` answers it, and the census flagged it on the
  first run. It is not a defect: `ArkPortal` is a **retired, deployed, first-party pad whose source
  is in no file of this repository**, and the live contract at `0x31198FF0…` answers `arkFeeBps()`
  while the two Argus pads revert on it — which is precisely the branding discriminator
  `padBranding` uses it for. Cleared against the deployment, and the census now records that path
  explicitly rather than reporting an absence it could not have detected a presence for.

### What the JS side still looks like, which is the reason the defect survived

> ⚠️ **CORRECTED 2026-09-07 by `AUDIT_KEEPER_RPC_FAKE_FIDELITY.md`, which also LANDED this item.**
> The count below is wrong. Under a stated definition — a script function that dispatches on the
> method or the selector — there were **six** routers, not fifteen, one of them already half-derived;
> "15" is the number of positional ARRAY scripts, which have the same defect in a stronger form
> because they never look at the selector at all. 22 fake transports in total, all now bound. The
> substance of the paragraph stands and the arithmetic does not; the count drifted because nothing in
> the tree could reproduce it, which is why the converted suite now carries a self-asserting roster.

`keeper.test.mjs` builds **15 hand-written RPC routers. Exactly one is derived from a compiled
artifact** — the IN_KIND block fixed at `a7ef5bf`, which reverts on any selector
`ArgusV4RewardTracker` does not have. The other fourteen answer whatever they are asked, several of
them terminating in `return {result: ret(ZEROW)}` — a zero word for *any* selector. `tools.test.mjs`
has no RPC fakes at all and no artifact-derived checks.

**No test is misled today**, because Lane B proves the keeper currently sends only selectors the real
contracts answer. But the property that let `rewardMode()` survive four tests, a mutant and a review
is still present in fourteen of fifteen routers: **they cannot fail on a wrong selector.** Lane B
covers this from the production side, which is the side that matters and the cheaper place to check
it. Extending the artifact-derived pattern to the other routers is a real improvement and a separate
round; it is described here and not done, per the brief.

---

## The positive control

The census reports zero. That is worth nothing unless it can report one, so four divergences were
planted — one per lane, including the original defect restored verbatim — and the census had to flag
every one, then stop flagging them when they were removed.

`node tools/census/self-test.mjs`, complete:

```
================================================================================================
CENSUS SELF-TEST - the census must find what is planted, and stop finding it when it is removed
================================================================================================

[0] BASELINE - the committed tree
  ok  baseline findings = 0 (expected 0)
  ok  P1 not already flagged before planting
  ok  P2 not already flagged before planting
  ok  P3 not already flagged before planting
  ok  P4 not already flagged before planting

[1] PLANTING
      P1 [lane B] THE ORIGINAL DEFECT - the keeper probes the creator with rewardMode(), which no tracker answers
      P2 [lane A1] a production interface declares a getter the real ArgusDividendTracker does not have
      P3 [lane A2] a double etched over the real 0x3600 answers token0(), which live USDC does not have
      P4 [lane A3] a launch-token double returns address from rewardMode(); the real token returns uint8
      forge build ...

[2] THE CENSUS, WITH THE PLANTS IN
      findings = 4
  ok  P1 [lane B] FLAGGED - THE ORIGINAL DEFECT - the keeper probes the creator with rewardMode(), which no tracker answers
  ok  P2 [lane A1] FLAGGED - a production interface declares a getter the real ArgusDividendTracker does not have
  ok  P3 [lane A2] FLAGGED - a double etched over the real 0x3600 answers token0(), which live USDC does not have
  ok  P4 [lane A3] FLAGGED - a launch-token double returns address from rewardMode(); the real token returns uint8

      --- what the census printed with the plants in ---
      A1  IArgusDividendTrackerSync vs ArgusDividendTracker: NOT ON REAL: censusPlantedGetter()
      A2  MockArcUsdc etched over USDC_3600: answers token0()
      A3  ArgusV4LaunchTokenMock (test/utils/ArgusV4LaunchTokenMock.sol) stands for IArgusV4LaunchToken: rewardMode() returns (address), ArgusV4LaunchToken returns (uint8)
      B   creator rewardMode(): 🔴 NO REAL CONTRACT ANSWERS IT

[3] REMOVING THE PLANTS
      forge build ...

[4] THE CLEAN RUN, AFTER REMOVAL
  ok  findings back to 0 (expected 0)
  ok  P1 no longer flagged
  ok  P2 no longer flagged
  ok  P3 no longer flagged
  ok  P4 no longer flagged
  ok  the working tree is exactly as the self-test found it

================================================================================================
SELF-TEST PASSED - the census can find what it is looking for
================================================================================================
```

Note step [4]: a plant that stays flagged after removal proves a detector stuck on, which is its own
kind of dead, so removal is asserted as hard as detection. The self-test mutates `src/` transiently —
the house style of `make prove` — restores in a `finally`, rebuilds, and asserts `git status` matches
what it found. It does; the tree was clean afterwards.

**The instrument's negative controls also fire.** `refresh-onchain.mjs` probes every contract for
`thisFunctionCannotExist(uint256)` and `censusNegativeControl()` and fails the run if either appears
to be present. Across 16 contracts and 78 selectors: clean on every contract.

---

## The shim's surface verdict

**First, a correction to the premise.** `ArcNativeUsdcShim` does **not** stand in for the USDC
precompile at `0x3600`. `Fixtures.sol:install()` etches it at
`ArcPrecompiles.NATIVE = 0x1800000000000000000000000000000000000000` — the node-level precompile that
`0x3600`'s implementation forwards to. The doubles etched over `0x3600` are `MockArcUsdc` and
`MockNativeUsdc`, and both are covered above. The distinction matters because it changes what the
shim's fidelity can even be compared to.

**Measured at head, chain 5042:** `0x1800…0000` holds the single byte `0xef` (1 byte). There is no
ABI to diff against — the marker is recognised by the Arc client, not by a dispatcher — so the
shim's surface can only be judged on whether the selectors it models are the right ones and on what
it does with everything else.

- **Both modelled selectors are correct, recomputed from their signatures rather than trusted from
  the comment:** `transfer(address,address,uint256)` = `0xbeabacc8` and `totalSupply()` = `0x18160ddd`,
  both matching the values hardcoded in the shim's `fallback`.
- **The real precompile answers `totalSupply()` on the live node** (`eth_call` returns
  `0x…039ae6fa5ec1cac4715000`). It is unreachable under `forge test` for the reason the fixture
  documents — revm cannot execute `0xef` — which is why the shim exists at all.
- **Its catch-all is a named revert, not an answer.** `UnmodelledPrecompileCall(bytes4)` on any
  selector it does not model. **This is the opposite shape from the defect that caused this round**:
  the shim refuses where the keeper's fake invented. It is the second artifact-shaped double in the
  tree, arrived at independently.
- **Two selectors it answers that the real address does not** — `setTotalSupply(uint256)` and
  `totalSupplyNative18()` — are test-only configuration handles, reachable only from the test, and
  sent by no production code. Classified as scaffolding, on the same production-scoped rule that
  keeps `MockV4Posm.lastCaller()` out of the findings.

**One disclosed coverage limit, and the fixture already names it.** `ArcPrecompiles.FIRST_UNMODELLED
= 0x1800…0002` is described as the first unmodelled precompile — and it exists on chain, holding the
same `0xef` marker as the two that are modelled. The shim covers 2 of at least 3 Arc precompiles.
That is a known scope boundary, not a divergence, but it is a real address with real behaviour that
no fixture emulates.

**Verdict: the shim does not over-answer.** Its value fidelity was already proven (eight paths
identical against the real contract, byte-identical revert data) and its gas is known to diverge
2.67×. Its answerable surface is now measured too: two selectors, both correct, and a loud refusal
for everything else.

---

## What could not be covered, and why

1. **Behaviour and values are out of scope.** This is a surface census. A double that answers exactly
   the right selectors and returns the wrong *number* is invisible to it. That is the larger space
   and it is not measured here — including for every deliberate double, whose whole divergence is
   behavioural.
2. **The `0x3600` bytecode channel is blind.** The real USDC view is a proxy whose EIP-1967
   implementation slot is empty, so no PUSH4 dispatcher is scannable and every verdict there rests on
   `eth_call` plus a revert-data discriminator. Three mutating ERC-20 functions
   (`transfer`, `transferFrom`, `approve`) come back **inconclusive** rather than present, because a
   zero-value transfer to `address(0)` reverts legitimately. The census reports them as inconclusive
   and never as absent. *An earlier build of this instrument reported `balanceOf(address)` as ABSENT
   from USDC because it was sending bare selectors with no arguments; that is fixed
   (`tools/census/lib/encode.mjs`) and is why every probe is now a well-formed call.*
3. **PUSH4 presence is weak evidence.** `test/utils/ArcV4.sol` documents the case that proves it —
   `isValidSignature(bytes32,bytes)` is in the PositionManager's bytecode as an ERC-1271 magic return
   value and calling it still reverts. The census uses bytecode only to establish presence, never
   absence, and never lets a blind channel vote.
4. **`ArkPortal` has no local artifact.** Its source is in no file of this repo, so `arkFeeBps()` is
   cleared against the live deployment alone. If that contract is ever redeployed or its brand getter
   renamed, this census learns about it from the chain and not from the tree.
5. **100 doubles have no resolved subject.** All 100 answer nothing production sends — counterparties
   and receivers, not stand-ins — so there is no real contract for them to diverge from. They are
   counted and named in `--json`, not silently dropped.
6. **Subject attribution is the census's only judgement**, and 35 of 206 rows rest on the weak
   `SLOT-WEAK` signal. Those rows can produce a REVIEW note but never a finding. **The order of the
   signals was found by being wrong:** a first cut put name-matching above inheritance, paired every
   `*Tracker` with `ArgusV4RewardTracker`, and reported six ACCIDENTAL divergences that were the v3
   dividend surface measured against the v4 reward contract. `InertTracker` declares
   `is IArgusDividendTracker`; with the subject right, all six are clean.
7. **No fork tests were run.** This census reads artifacts and the chain; it does not execute the
   suite. The unit baseline below was run; the 446-test fork suite was not.
8. **The hooked branch has moved.** The brief names `1d4f25e`; `origin/remediate/v4-portal-treasury-ceiling`
   is now `850bb8a`, four commits ahead, adding `test/fork/MeasureInKindStranding.t.sol` (899 lines).
   The sweep was run at `850bb8a`, the current tip. `ArgusV4HookedSplitter.sol` and
   `ArgusV4HookedLine.t.sol` were read and not written.

---

## Baselines, measured on this branch

| gate | result |
|---|---|
| `forge test --no-match-path 'test/fork/*'` | **548 passed, 0 failed, 0 skipped** across 37 suites |
| `node --test tools/keeper/keeper.test.mjs` | **55 passed**, 14 suites |
| `node --test tools/tools.test.mjs` | **193 passed**, 43 suites |
| `node tools/keeper/prove-guards.mjs` | **27/27 guards proven**, tree restored, suite green after |
| `node tools/census/double-fidelity.mjs` | exit 0, 0 findings |
| `node tools/census/self-test.mjs` | exit 0, 4/4 plants detected and cleared |

These match arc-chain's 548 / 55 / 27 rather than the feature branches' 576/522; the 193 tools tests
are not in that citation and are reported here because the census reads that tree too.

---

## What was landed, and what was not

**Landed:** `tools/census/` — the census, its four lanes, the on-chain cache with the block every
reading was taken at, and the self-test. Nothing else. No contract changed, no test changed, nothing
broadcast.

**Not landed, described only, per the brief:**

1. ✅ **DONE 2026-09-07 — `AUDIT_KEEPER_RPC_FAKE_FIDELITY.md`.** All 22 fake transports are bound
   (15 to an artifact, 6 unbound with a stated reason, and the count is wrong here — see the
   correction above). `tools/keeper/prove-rpc-fakes.mjs` plants one wrong selector per double, 25
   cases plus the missing-artifact case, all green; `prove-guards.mjs` still 27/27. **No divergence
   was found: nothing in the suite was being misled, which this round verified rather than assumed.**
   ~~**The fourteen hand-written RPC routers in `keeper.test.mjs`.** Extend the artifact-derived
   pattern from the IN_KIND block to the rest: read the subject's ABI from `out/`, answer only what it
   answers, revert on everything else, and fail loudly rather than skip when the artifact is missing.
   The IN_KIND block is the worked example. This removes the property that let the defect survive
   review, rather than only detecting it from the production side as Lane B does now.~~
2. **`MockArcUsdc`'s missing ERC-20 surface.** It answers 3 of the 8 functions real `0x3600` has. Add
   `totalSupply()`, `name()`, `symbol()`, `allowance(address,address)` and `owner()`, or add an
   explicit reverting fallback so an unmodelled call stops a test instead of returning empty success —
   the shape `ArcNativeUsdcShim` already uses.
3. **A third Arc precompile shim.** `0x1800…0002` exists on chain and nothing emulates it.
4. **Wire `tools/census/double-fidelity.mjs` into `make verify`.** It exits non-zero on a finding and
   runs in about a second offline. `refresh-onchain.mjs` needs the network and should stay a separate,
   deliberate step so a transport denial can never present as a census result.

---

## Running it

```
forge build                                    # the census reads out/, and refuses to run without it
node tools/census/double-fidelity.mjs          # the census; exit 1 on any finding
node tools/census/double-fidelity.mjs --json   # machine-readable, every row
node tools/census/self-test.mjs                # THE POSITIVE CONTROL - run this before believing a zero
ARC_RPC_URL=... node tools/census/refresh-onchain.mjs   # re-read the deployments; needs the network
```

`onchain-cache.json` is committed as data so the census is reproducible offline and a reviewer can see
the block behind every third-party verdict rather than trusting a number in prose. Re-run
`refresh-onchain.mjs` after adding a production interface: a selector the cache never probed is
reported `UNVERIFIED`, never `faithful`.
