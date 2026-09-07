# A-7 — the keeper's JavaScript RPC test doubles, bound to the compiled artifacts

**Branch:** `audit/keeper-rpc-fake-fidelity`, off `origin/arc-chain` (`8cf43c3`).
Deliberately **not** off `instrument/census-library-blindspot` / PR #29, so nothing here
depends on that PR landing.

**Scope held.** `src/` untouched. `keeper.mjs` untouched. `lib/*.mjs` untouched — every
mutation of those files in this round is transient, applied and reverted by a prover, and
the tree is verified byte-identical afterwards. No fix required a keeper change, so the
"stop and tell me" clause never fired.

---

## 0. The headline, with its own condition attached

**Zero divergences were found. Nothing was misled. The refactor is the whole finding, and
the finding it was hunting for does not exist.**

That is the honest headline and the body does not weaken it. What was *measured* is that
every selector a hand-written fake answered exists on the contract that fake stands in for
— checked two independent ways (§2). What was *fixed* is the property that let the last
one through: the fakes could not have failed on a wrong selector, and now fifteen of them
can, each shown to.

**And the finding's count is wrong.** It said fifteen hand-written routers, fourteen
unfixed. Under any definition I can defend there were **six** selector-dispatching routers,
one of them already half-derived, sitting among **twenty-two** fake transports in total.
§1 gives the definition and the count. I would rather hand back the right number.

---

## 1. What a "router" is, and how many there were

`tools/keeper/keeper.test.mjs` at `8cf43c3` is 1,307 lines. One grep for `fakeRpc(`
returns 29 call sites; the finding says 15; a grep for selector dispatch returns 7. Three
numbers, because "router" was never defined. Mine:

> **A router is a script function passed to `fakeRpc` that inspects the request — the
> JSON-RPC method or the calldata selector — and chooses its answer.** It stands in for one
> or more contracts. A *positional array script* is not a router: it answers in call order
> and never looks at what was asked.

Counted that way, at `8cf43c3`:

| | count | note |
|---|---|---|
| Router **definitions** that dispatch on a selector | **6** | one of them (`routeChain`) already artifact-derived on its tracker half |
| Router definitions that are a constant function (no dispatch) | 1 | the rate-limit transport test |
| Positional **array scripts** | 15 | at 15 lexical sites; `fakeRpc([])` twice more |
| **Total fake transports** | **22** | across 29 call sites |

So **five** hand-written dispatching routers, not fourteen. `routeChain` was the sixth and
was half-fixed: its *creator* side read `out/ArgusV4RewardTracker.sol/…json`, its *locker*
side (`creator()`, `claimableNative18()`) was still hand-written against nothing.

**But the finding's substance survives its arithmetic, and in a stronger form than it
claimed.** The 15 positional array scripts have the same defect *worse*: a router at least
looks at the selector before answering the wrong thing; a positional script answers
whatever is asked, in order, and cannot tell `mode()` from `rewardMode()` even in
principle. Restricting this round to the six dispatching routers would have converted the
smaller half of the population. **All 22 were converted.**

Where "15" plausibly came from: 15 is the number of *array scripts*, and it is also — by
coincidence, not by construction — the number of artifact-**bound** doubles the converted
suite now has. They are not the same fifteen. Do not read one for the other.

---

## 2. The divergence measurement, which came before any edit

Instruction 3 outranks the refactor, so this was done first and on the unmodified file.

**Method.** A copy of `keeper.test.mjs` at `8cf43c3` was instrumented inside `fakeRpc.send`
to record every `(script form, method, to, selector, answer kind)` tuple, and the suite was
run. 55/55 green, 42 distinct tuples observed. Each answered `(subject, selector)` pair was
then checked against the compiled ABI of the contract that fake stands in for, using a
selector census over `out/` (10 first-party contracts, 26–37 functions each).

**Result: zero divergences.** Every selector answered by a hand-written fake exists on its
subject:

| subject | selectors answered by the fake | on the artifact? |
|---|---|---|
| pad (`ArgusPortal` / `ArgusV4Portal`) | `tokenCount` `launches` `lockerTreasuryBps` `argusFeeBps` | yes; `poolManager` correctly **reverted** on the v3 case |
| v4 launch token | `symbol` `decimals` `totalSupply` `rewardTracker` `rewardMode` | all 5 on `ArgusV4LaunchToken` |
| v4 fee locker | `quoteIsToken0` `collect` `creator` `claimableNative18` | all 4 on `ArgusV4FeeLocker` |
| v3 fee locker | `pool` | on `ArgusFeeLocker` |
| v4 reward tracker | `mode` `payoutAsset` `syncDeposit` | all 3 on `ArgusV4RewardTracker` (already artifact-gated) |
| a Uniswap v3 pool | `token0` | on `IUniswapV3Pool` |

A static pass over every branch of every router — including branches the tests never take —
returns the same set, so there is no divergence hiding in unexercised code either.

**The conversion is a second, independent check of the same claim, and it is the stronger
one.** The converted fakes refuse, by construction, to answer anything absent from the
artifact. If any test had been passing *because* a fake over-answered, that test would now
be red. **All 56 pass.** The finding's "no test is misled today" is no longer taken on
trust; it is a consequence of the suite being green under strict binding.

### 2.1 Two things the census found that are not router divergences

Both are reported because they were measured on the way past, not because they are in scope.

- **`arkFeeBps()` is on no contract in `src/`.** Already cleared by
  `CENSUS_TEST_DOUBLE_FIDELITY.md`: `ArkPortal` is a retired, deployed, first-party pad
  whose source is in no file of this repository, and the live contract answers it. Nothing
  new. No fake answers it.
- **`argusFeeBps()` is declared on `ArgusPortal` only.** Neither `ArgusV4Portal` nor
  `ArgusV4HookedPortal` declares it, and neither declares `arkFeeBps()`. Driven against
  each artifact's real selector set, `padBranding()` returns:

  ```
  ArgusPortal          {"brand":"argus","feeBps":100}
  ArgusV4Portal        {"brand":"unknown","feeBps":null}
  ArgusV4HookedPortal  {"brand":"unknown","feeBps":null}
  ```

  **n = 0 today.** `DEPLOYED.md:141` records `ArgusV4Portal` at address `0x` — not
  deployed — and all three pads in `tools/keeper/pads.json` are v3-line. So this is latent,
  not live, and it is a *reporting* field, not a money path. It is also uncovered: the only
  pad-branding double in the suite is bound to `ArgusPortal`. Worth a line in the v4 deploy
  checklist; not worth a change now.

---

## 3. What changed

### 3.1 The facility

A single artifact-binding facility at the top of `keeper.test.mjs`, replacing the
block-local `trackerAbi` / `answerableByRealTracker` helpers the IN_KIND block owned:

- `surfaceOf(ref)` — every selector the compiled contract declares, from
  `out/<File>.sol/<Name>.json`. Supports `"Name"` and `"File.sol:Name"`.
- `contractFake(id, ref, address, {answers, reverts, code})` — a double bound to one
  contract at one address.
- `unboundFake(id, address, why, answer)` — a double that *cannot* be bound, with the
  reason required in one sentence and at least 20 characters of it.
- `noCodeAt(id, address)` — an address holding no contract.
- `chainOf(fakes, {nonce, logs, noCodeDefault})` — a chain assembled from those.

**Both directions are checked, because the original defect was both at once.**

*At construction.* Every selector in `answers` must exist on the artifact — an author can no
longer write `rewardMode()` into a tracker fake. Every selector in `reverts` must **not**
exist on it, so a refusal the real contract would not make is refused too. That second
direction is doing real work: `padkind-v3` declares `reverts: [SEL.poolManager]`, which is
now the *compiled* statement of "a v3 pad has no `poolManager()`" rather than a hand-typed
revert step, and it breaks the day `ArgusPortal` grows one.

*At answer time.* A selector that is neither answered nor declared-refused is a **named
failure** carrying the contract, the address and the selector — never a bare revert. This is
the distinction the brief asked for and the one the defect turned on: the keeper read a
revert as "no such mode" rather than as "I could not ask".

**There is no catch-all.** Every hand-written router this replaced ended in one —
`return {result: ret(ZEROW)}`, a zero word for any selector at all. An `otherwise:` escape
hatch was written into the facility, then **removed** when all fifteen bound doubles turned
out not to need it. A real-but-undeclared selector is a named failure too, so the keeper
cannot start sending a new probe and have a double quietly agree with it.

**A deliberate capability probe is not a defect**, and the design says so explicitly rather
than sweeping it up: `padKind` sends `poolManager()` to a v3 pad on purpose and reads the
revert as the answer. Those live in `reverts:`.

### 3.2 The ledger, and why a throw was not enough

`walkDeployer` wraps every probe in `.catch((e) => ({thrown: e}))` and files it as an
unreadable nonce. A named failure raised inside that walk is **swallowed into a data
structure** and the test goes green on the strength of a caught exception. So every named
failure is:

1. recorded in a module-level ledger, which an `afterEach` drains and fails the test on,
   whatever the caller did with the exception; **and**
2. **printed to stderr the moment it happens.**

(2) was added after measurement, not by design: `node --test` reports only a test's *first*
error, so when the walk swallowed the exception and the test then failed on its own
assertion — *"run 1 did not find the pad"* — the `afterEach` message was dropped and the
reader was told the effect and never the cause. That is the same shape as the defect the
facility exists for. The fidelity failure is a **cause**; the assertion it breaks is a
**symptom**; both are now printed.

### 3.3 The roster

Every double registers itself under a kebab-case id, and a final suite asserts the exact
inventory — 15 bound, 6 unbound, spelled out rather than counted, because *a number tells
you something changed and a set tells you what*. Adding a double without listing it fails.

The finding's count drifted because nothing in the tree could reproduce it. That is now
fixed at the root, not argued about.

**The measured roster:**

| id | bound to | answers | reverts |
|---|---|---|---|
| `padkind-v4` | `ArgusV4Portal` | `tokenCount` `poolManager` | |
| `padkind-v3` | `ArgusPortal` | `tokenCount` `lockerTreasuryBps` | `poolManager` |
| `launch-v3-pad` | `ArgusPortal` | `launches` | |
| `launch-v4-pad` | `ArgusV4Portal` | `launches` | |
| `launch-v3-tenwords` | `ArgusPortal` | `launches` | |
| `quoteside-v4-locker` | `ArgusV4FeeLocker` | `quoteIsToken0` | |
| `quoteside-v3-locker` | `ArgusFeeLocker` | `pool` | |
| `quoteside-v3-pool` | `IUniswapV3Pool` | `token0` | |
| `token-tracker-unreadable` | `ArgusV4LaunchToken` | `symbol` `decimals` `totalSupply` `rewardTracker` `rewardMode` | |
| `token-tracker-zero` | `ArgusV4LaunchToken` | same five | |
| `sync-tracker` | `ArgusV4RewardTracker` | `syncDeposit` | |
| `walk-v3-pad` | `ArgusPortal` | `tokenCount` `lockerTreasuryBps` `argusFeeBps` | `poolManager` |
| `route-locker` | `ArgusV4FeeLocker` | `creator` `claimableNative18` | |
| `route-tracker` | `ArgusV4RewardTracker` | `mode` `payoutAsset` | |
| `collect-locker` | `ArgusV4FeeLocker` | `quoteIsToken0` `collect` | |

**Six doubles are deliberately unbound**, each with its reason in the source, because in
every one of them binding to an artifact would assert the **opposite** of the premise:

| id | why it cannot be bound |
|---|---|
| `rpc-rate-limited`, `rpc-reverting` | the transport classifier under test never reads the address or the selector |
| `padkind-not-a-pad` | stands in for a contract that answers `tokenCount()` and is **not** a pad — that is the case under test |
| `route-plain` | an arbitrary contract creator (a multisig, a treasury, a splitter) that is not a tracker |
| `route-half` | a contract answering `mode()` and nothing else; no contract in `src/` has that shape, which is the point |
| `route-eoa` | an address with no code |

`route-locker` closes the half-fix: the locker side of `routeChain` is now bound too. Before
this round only its creator side was, so `creator()` and `claimableNative18()` were still
hand-written against nothing while wearing the whole fix's comment.

`quoteside-v3-pool` binds to `IUniswapV3Pool`, an **interface** this repository declares
rather than an implementation it compiles. That is weaker than the other fourteen — it is
the same constraint the Solidity side gets from a declared interface, no more — and the
source says so rather than leaving it to be assumed.

---

## 4. The positive control, per double, not a sample

`tools/keeper/prove-rpc-fakes.mjs` (new, 357 lines) plants one wrong selector per double,
requires the named failure, removes it, and requires the failure to clear. It prints a line
per double so the count is visible rather than asserted. Both directions:

- **Declaration (15 cases, one per bound double).** Rebind that double to a real contract
  that does not declare what it answers. `padkind-v3` is rebound the *other* way on purpose
  — to `ArgusV4Portal`, which **has** a `poolManager()` — so the reverts-side check fires.
- **Transmission (10 cases, one per keeper code path a bound double sits on).** Mutate
  `lib/*.mjs` so the keeper sends a selector its subject does not have.
  - `route-tracker`'s case is **the original defect verbatim** — the same line `M26` in
    `prove-guards.mjs` restores. It must now produce a named failure, not a revert.
  - `walk-v3-pad`'s case runs through the caller that **swallows the exception**, which is
    the case the ledger exists for.
- **Plus the missing-artifact case** (§5).

Each case requires all three of: the named test red, a named control test green, and the
`RPC FAKE FIDELITY` text present in the output. The tree is fingerprinted before and
verified byte-identical after, and the unmutated suite must be green both first and last.

```
PROVING 25 RPC TEST DOUBLES IN tools/keeper/keeper.test.mjs
  baseline: 71 tests green
  ✓ declaration  padkind-v4 … collect-locker                         (15/15)
  ✓ transmission padkind-v4 / padkind-v3 / walk-v3-pad               named failure, control green
  ✓ transmission walk-v3-pad (through a caller that SWALLOWS …)      named failure, control green
  ✓ transmission route-tracker                                       named failure, control green
  …                                                                  (10/10)
  ✓ missing-artifact  out/ArgusV4RewardTracker.sol/… removed         suite refuses and says to build
ALL 25 DOUBLES PROVED, PLUS THE MISSING-ARTIFACT CASE.
```

---

## 5. The missing-artifact case, measured on both trees

`out/` is gitignored, so a fresh clone has no artifacts until `make build` runs. The
question is what the suite does then, because *"could not check" printing green is the same
dead instrument in a new costume*.

`out/` was renamed away and both suites run:

| | tests | pass | fail |
|---|---|---|---|
| `8cf43c3` baseline, no artifacts | 55 | 51 | **4** |
| this branch, no artifacts | 55 | 39 | **16** |

**The answer is not "they pass", so this is not a finding — it is a widening.** The
baseline already refused, but only in the four IN_KIND tests that read the tracker
artifact; every other test passed against hand-written fakes and would have kept passing
forever. On this branch every test that binds a double refuses, by name, and points at
`make build`. `assert.fail`, never `skip`.

The prover runs this as its 26th case, removing only the tracker artifact.

---

## 6. Proof no test changed meaning

Instruction 7 said verify, not trust. Four independent statements:

1. **Suite green before and after.** `8cf43c3`: 55/55. This branch: **56/56** — the one
   added test is the roster. No existing test was renamed, deleted, or had an assertion
   removed; `git diff` shows assertions only added.
2. **All 27 existing guard mutants still fire on the same named tests.**
   `node tools/keeper/prove-guards.mjs` → **27/27 proven, tree restored, suite after
   green.** `prove-guards.mjs` addresses tests by name, so a test that had quietly changed
   meaning would show up here as a mutant that no longer kills. None did. This is the
   strongest single piece of evidence in the round and it required no new instrument.
3. **No test was passing on an over-answer.** The converted fakes refuse every selector
   absent from the artifact. A test depending on one would now be red. None is. This is
   §2's claim re-derived from the other side.
4. **The tree is restorable.** Both provers fingerprint every file they touch and verify it
   byte-identical afterwards; `git status` is clean apart from the two intended files.

---

## 7. What this does **not** do

- **It does not make the keeper safer.** Not one line of `keeper.mjs`, `lib/*.mjs` or
  `src/` changed. This is instrument work: the guards were already right, and now the
  things that measure them cannot vouch for a probe that cannot be made.
- **It does not check argument encoding, return shape, or state.** A double still returns
  whatever word its author typed. Only the *selector surface* is bound. A fake that answers
  `decimals()` with `18` when the real token uses `9` is still a lie this facility cannot
  see. Naming that limit is worth more than pretending the fakes are now faithful.
- **It does not cover `tools.test.mjs`**, which has no RPC fakes at all, or the other ~40
  `tools/*.mjs` scripts, which have no suites.
- **It cannot bind six doubles**, and §3.3 says which and why. Five are correct as unbound;
  the sixth (`quoteside-v3-pool`) binds to an interface, which is weaker than the rest.

## 8. One thing for you to rule on, unrelated to the fix

**Neither prover, and not the keeper suite itself, is wired into `make verify`.**
`make verify = anchors census test`, and `test` is `forge test` only. `make prove` runs the
three `src/`-facing provers and not `prove-guards.mjs`. So the keeper's 56 tests, its 27
guard mutants and its 25 new double proofs run **only when someone types them** — and the
Makefile's own comment already says this repo has no CI runner, so "it runs in CI" was never
available as a fallback.

Wiring them in is three lines and I have not written them: it changes what `make verify`
means and costs it a few seconds, which is your call and not a test-double fidelity change.

---

## 9. Commands

```
cd contracts-ark
make build                                   # writes out/, which every double now reads
node --test tools/keeper/keeper.test.mjs     # 56 passed, 15 suites, 0 failed
node tools/keeper/prove-rpc-fakes.mjs        # 25 doubles + the missing-artifact case
node tools/keeper/prove-guards.mjs           # 27/27 guards, unchanged by this round
```

## 10. Files

| file | change |
|---|---|
| `tools/keeper/keeper.test.mjs` | +587 / −165. The facility, 21 doubles converted, the roster test. |
| `tools/keeper/prove-rpc-fakes.mjs` | new, 357 lines. |
| `CENSUS_TEST_DOUBLE_FIDELITY.md` | two pointer lines: the count corrected, item 1 marked done. |
| `AUDIT_KEEPER_RPC_FAKE_FIDELITY.md` | this file. |

Nothing under `src/`, `test/`, `script/` or `tools/keeper/lib/` is modified.
