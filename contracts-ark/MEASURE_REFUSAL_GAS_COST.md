# What the 2,123,843 is, where it goes, and whether the bound it fails means anything

**Branch:** `measure/refusal-gas-cost`, off `arc-chain` `5e340aa`.
**Scope:** measurement only. **No contract changed, no test changed, no bound moved.**
`git status` on `src/` and `test/` is clean; the only file this branch adds is this one.

**Instrument.** `forge 1.7.1` (commit `4072e48`), `solc 0.8.24`, optimizer on at 200
runs, `evm_version = cancun` — the repo's own `foundry.toml`. Fork pinned at
`HookedLineBase.PIN = 19_370_000` against `ARC_RPC_URL`. Every figure below was
produced by running the shipped test; nothing is computed from source reading
except where a line says so in its own words.

> ⚠️ **The forge version is named because this repo's own natspec requires it**
> (`ArgusV4HookedPortal.sol`: *"ANY FIGURE ADDED HERE LATER MUST NAME THE FORGE
> VERSION THAT PRODUCED IT"*). The surcharge figures that rule was written for are
> `vm.cool`-sensitive; the ones here are not, but the rule is not conditional.

**Two readings, and the difference between them is the point.** Everything below is
given twice, because the number the test prints is not the number a launch pays:

| | `forge test` (as the suite runs) | `forge test --isolate` |
|---|---:|---:|
| what the test's `gasleft()` bracket prints | **2,123,843** | **2,167,051** |
| the `launch()` call frame inside it | 2,119,211 | 2,159,919 |

`--isolate` runs each top-level call as its own transaction, so the EIP-2929 access
list is empty when `launch` starts — the state a real standalone transaction is in.
The suite's own number is **43,208 gas low**, because `setUp` has already touched
every implementation, the registry and the store. **§4 and §5 use the isolated
figure. It is the one a creator pays.**

---

## 1. What `test_V3` actually drives

`AuditHookedPortalStrandedCostTest.test_V3_whatTheRefusalCostsAndWhichSelectorComesBack`,
`test/fork/AuditV4HookedPortal.t.sol:2242`.

It does three things:

1. `_setMode(RewardMode.QUOTE, 0)` — one prior transaction from `creator` to
   `ArgusV4LaunchConfig`, writing `configOf[creator].mode = QUOTE`.
2. `portal.launch(...)` with allocation `[creator 4000, burn 2000, **dividend 0**,
   liquidity 4000]`, wrapped in a `try/catch` and bracketed by `gasleft()`.
3. On the catch: asserts the revert data is **exactly four bytes**, asserts those
   four bytes are `RewardTrackerWithoutDividend.selector`, and asserts the burned
   gas lands in the band `(1_500_000, 2_000_000)`.

**The refusal it measures is F-11**, `ArgusV4HookedPortal.sol:1322-1325`:

```solidity
if (
    p.dividendBps == 0
        && IArgusV4LaunchTokenView(b.token).rewardTracker() != address(0)
) revert RewardTrackerWithoutDividend();
```

That is the **last statement of `_deployParts`**, which is the **first** of the eight
steps of `launch()`. The launch is refused because the creator's registry entry says
`QUOTE`, so `ArgusV4LaunchToken._wireRewards` cloned a reward tracker, while the
allocation gives the dividend bucket nothing — a token that advertises a holder
reward stream its own splitter will never fund.

**The test is not measuring the guard. It is measuring everything upstream of the
guard.** The guard itself is one `staticcall` and a comparison.

---

## 2. Where 2.1 million gas goes

Call frames from `-vvvv`, non-isolated so the sub-frames are directly comparable to
every previously quoted figure. They sum to the parent exactly.

| frame | gas | share |
|---|---:|---:|
| `new ArgusV4TaxHook` — CREATE2, 5,175 bytes of runtime | **1,037,981** | **48.98 %** |
| token clone `initialize` | **745,976** | **35.20 %** |
| ├ reward-tracker clone (`Clones.clone`) | 9,031 | 0.43 % |
| ├ reward-tracker `initialize` | 307,767 | 14.52 % |
| ├ `setShare(portal, 1e27)` | 3,182 | 0.15 % |
| └ the token's own mint / strings / exemptions | 425,996 | 20.10 % |
| locker clone `initialize` | 138,367 | 6.53 % |
| the Portal's **own** frame — calldata decode, salt grind, hook-store `EXTCODECOPY`, memory | 165,779 | 7.82 % |
| three minimal-proxy clones (splitter, locker, token) at 9,031 each | 27,093 | 1.28 % |
| `StateView.getSlot0` during the salt grind | 3,446 | 0.16 % |
| **`token.rewardTracker()` — the read the guard is made of** | **569** | **0.03 %** |
| **total (`launch` frame)** | **2,119,211** | 100 % |

The 4,632 gas between this and the test's printed 2,123,843 is the `try` call's own
overhead in the test frame: argument encoding into memory, the `CALL` opcode's
accounting, and the four-byte returndata copy.

### 2.1 Half of the refusal is one `CREATE2`, and 99.71 % of that is code deposit

The hook's runtime is **5,175 bytes**. EIP-170 code deposit is 200 gas/byte:

```
5,175 x 200 = 1,035,000
hook CREATE2 frame        1,037,981
constructor + CREATE2 hashing = 2,981   (0.29 %)
```

**48.84 % of the entire refusal is the flat cost of writing the tax hook's bytecode
to the chain.** Nothing about the hook is executed. Nothing about it is read. It is
deployed, and then the transaction is unwound and it is not deployed after all.

### 2.2 The refusal spends 320 k building the exact thing it refuses

Tracker clone + tracker `initialize` + the opening `setShare` = **319,980 gas,
15.10 %**. The condition the guard tests is *"did a reward tracker get cloned"* — and
the launch pays 320,000 gas cloning and fully initialising that tracker (including a
`decimals()` staticcall into the `0x3600` USDC facade and a four-address exempt-list
write) before asking whether it should have existed.

### 2.3 How late is late

Of the 2,119,211, everything except the closing **569-gas** `rewardTracker()`
staticcall and the comparison is spent *before* the guard evaluates:

> **2,118,642 of 2,119,211 — 99.97 % — is spent before the refusal is decided.**

**So the answer to "real work before refusing, or refusing very late" is: both, and
the same fact produces both.** The work is real — four contracts are genuinely
deployed and two are genuinely initialised — and the guard is genuinely last. It is
last for a stated reason (`ArgusV4HookedPortal.sol:1166-1167`): the Portal *"holds
no reference to the registry … and it does not need one — it asks the token."*

**That reasoning is sound and the price of it had never been printed. It is
2,159,919 gas.** See §6.

---

## 3. The +770 between `daaa586` and the tip

**It is PR #33, commit `90c1273`, and nothing else in the range moved it by a single
gas.** Measured by checking out each commit in `daaa586..5e340aa` that touches
`contracts-ark/src` and running the one test:

| commit | PR | refusal (warm) | delta |
|---|---|---:|---:|
| `daaa586` | — | 2,123,073 | — |
| `c107393` | #34 | 2,123,073 | **0** |
| `90c1273` | #33 | 2,123,843 | **+770** |
| `9c5142d` | #38 | 2,123,843 | 0 |
| `3f2571a` | #39 | 2,123,843 | 0 |
| `5e340aa` | tip | 2,123,843 | 0 |

`EXTRACTION_REPORT.md:640` attributed the move to *"PRs #32/#34/#33"*. #32 (`7a0cf93`)
never touched `src/`; #34 touched only `ArgusV4HookedSplitter.sol`, which the refusal
path reaches only as a 45-byte clone whose cost is code-size-independent. **It is #33
alone.**

### What #33 added to this path

`90c1273` moved `type(ArgusV4TaxHook).creationCode` out of the Portal's runtime into
an SSTORE2-style store contract deployed in the Portal's constructor, and made
`_hookInitCode` read it back with `EXTCODECOPY` from offset 1. The Portal went
24,355 → 17,594 runtime bytes.

**Every child frame is byte-identical across `daaa586` and the tip** — hook 1,037,981,
token 745,976, locker 138,367, clones 9,031 each. The entire +770 is in the Portal's
own frame: `CODECOPY` from its own code (3 + 3 x 190 = 573) became a call to
`_readHookCode` doing `EXTCODECOPY` against a separate account.

**The PR disclosed this, and its arithmetic reproduces.** `90c1273`'s body states
*"+3,273 per launch with the store cold, which is what a launch pays on chain; +773
warm, which is what a fixture that created the store in setUp measures."* Measured
here on `arc-chain`:

| | `daaa586` | `90c1273` | delta | PR #33 said |
|---|---:|---:|---:|---:|
| warm | 2,123,073 | 2,123,843 | **+770** | +773 |
| cold (`--isolate`) | 2,163,781 | 2,167,051 | **+3,270** | +3,273 |

Both reproduce, both three gas below the PR's own figure, and the 2,500 between them
is exactly the EIP-2929 cold-account premium (2,600 − 100) that
`EXTRACTION_REPORT.md:455` names. **The uniform 3-gas offset is because #33 measured
its pair on `87138d9`** (refusal 2,129,366 → 2,130,139, which is where
`EXTRACTION_REPORT.md:470` and `REMEDIATE_HOOK_BLOB_EXTRACTION.md:516` got their
numbers) **rather than on `daaa586`, its stated merge-base.** Same change, different
tree, three gas apart.

⚠️ Two small corrections to that report, both harmless to its conclusion:
`EXTRACTION_REPORT.md:639` says the suite is *"pinned at `ArcPoolFixture.FORK_BLOCK`
18,050,000"*. This suite pins at `HookedLineBase.PIN = 19,370,000`; `ArcPoolFixture`
is a different fixture. The point it was making — that the move is not chain drift —
holds either way, because both are fixed pins. And its **`+773` is the warm reading**,
which its own §5.2 says is not what a launch pays; the on-chain number for #33 is
**+3,270**.

---

## 4. Where the 2,000,000 came from, and what crossed it

**It is a round number, picked on 2026-09-06, to bracket a measurement that was
1,748,791 at the time. It is not a requirement from anywhere.**

The band was introduced whole in `5b784c0` — *"Every number under the guard now comes
from a test that ships with it…"* — the same commit that split `InvalidConfig` into
the two named errors. That commit's own body says the creator *"had paid 1,748,791
gas, 71.3% of a launch, to find out"*. Re-run at `5b784c0` on this machine: **1,748,791
warm**, to the gas.

So `(1_500_000, 2_000_000)` is 1,748,791 with ~14 % of headroom each way, rounded to
the nearest half-million. The test's own comment is candid that this is what it is:

> *"The band, not a pin: this is a whole launch's execution up to the guard and it
> moves with any change to the path above it. What must stay true is that it is
> EXPENSIVE — most of a launch, not a cheap early input check."*

**There is no external ceiling anywhere near 2,000,000.** Measured live on Arc
(chain `0x13b2` = 5042) at block 19,994,590: block gas limit **30,000,000**, base fee
20 gwei, `eth_gasPrice` 25 gwei. The refusal is **7.2 %** of one block. EIP-170 does
not apply to a transaction. Nothing on this chain says 2,000,000.

### What crossed it: the hook grew, not the guard

The guard has not been touched since `5b784c0`. The tax hook has grown 55 %:

| commit | date | hook runtime | hook `CREATE2` | refusal (warm) |
|---|---|---:|---:|---:|
| `5b784c0` bound written | 09-06 | 3,346 | 671,269 | 1,748,791 |
| `f8c74e3` snipe tax taken not lent | 09-07 | 4,142 | 830,871 | 1,911,464 |
| `9d7a746` | 09-07 | 4,142 | 830,871 | 1,911,464 |
| `e5ab247` two tax legs | 09-07 | 4,442 | 891,199 | 1,974,080 |
| `6cb6176` tax ceiling to 10 % | 09-07 | 4,442 | 891,199 | 1,974,080 |
| `3807cd8` bond milestone | 09-07 | 4,442 | 891,199 | 1,974,294 |
| **`87138d9` the milestone latches in the hook** | 09-07 | **5,206** | **1,044,187** | **2,129,366 ← crosses** |
| `2419510` the latch cannot take the pool down | 09-07 | 5,175 | 1,037,981 | 2,123,073 |
| `daaa586` | 09-08 | 5,175 | 1,037,981 | 2,123,073 |
| `90c1273` #33 | 09-09 | 5,175 | 1,037,981 | 2,123,843 |
| `5e340aa` tip | 09-09 | 5,175 | 1,037,981 | 2,123,843 |

**`87138d9` — "The milestone latches in the hook, because the hook is the only thing
that runs on a trade" — is the commit that turned this test red.** It added 764 bytes
of hook runtime; 764 x 200 = 152,800, and the measured jump in the hook's `CREATE2`
frame is 152,988.

Across the whole drift `5b784c0` → tip:

```
total drift          2,123,843 - 1,748,791 = 375,052
hook CREATE2 frame   1,037,981 -   671,269 = 366,712   (97.78 % of the drift)
pure code deposit    (5,175 - 3,346) x 200 = 365,800   (97.53 % of the drift)
```

**The bound was crossed by the tax hook getting features, at 200 gas per byte. The
guard, the Portal's structure and the refusal path are unchanged since the bound was
written.** `2419510` handing 31 bytes back gave 6,206 gas back; the whole of #33's
much-discussed +770 is 0.2 % of the drift and 0.5 % of what `87138d9` alone added.

---

## 5. Who pays

**A creator, on their own launch, and nobody else — and only if they override a
failing gas estimate.**

* `launch()` is the creator's own transaction. The refusal is unreachable by anyone
  else, because the condition is keyed on `msg.sender` at both ends:
  `ArgusV4LaunchConfig.setConfig` writes `configOf[msg.sender]`
  (`ArgusV4LaunchConfig.sol:87`), the Portal passes `msg.sender` as the token's
  `owner_` (`ArgusV4HookedPortal.sol:1141` into `ArgusV4LaunchToken.sol:254`), and
  `_wireRewards` reads `configFor(owner_)` and nothing else. **No third party can
  flip a creator into this state.** There is no griefing vector and no DoS: 2.17 M is
  7.2 % of one 30 M block.
* The two populations are the ones `ArgusV4HookedPortal.sol:1241-1250` already names:
  a creator with a **stale** `QUOTE`/`IN_KIND` config launching again at
  `dividendBps == 0`, and a creator whose **first** launch follows a
  `setConfig(QUOTE)`. Neither is exotic; `dividendBps` never reaches the token, so
  the slider a creator moves and the registry entry that decides the tracker are two
  different controls with no visible link.
* **It is fully deterministic and fully predictable off-chain.** Both operands are
  stable state: `eth_estimateGas` or any `simulateContract` reverts with the four
  bytes before a transaction is signed. There is no race, because only the creator
  can change their own registry entry. **A wallet that estimates will not let this
  transaction be sent.**
* In money: **2,167,051 x 25 gwei = 0.0542 native**. Arc's native unit is USDC, so
  **about 5.4 cents.** At the 20 gwei base fee alone, 4.3 cents.
* There is no launch UI in this repo to check — `ark-web` reads tokens and swaps; it
  has no `launch` write path. **So the front end that would do the estimating does
  not exist yet, which is precisely why the "front-end note" this test guards is
  worth keeping accurate.**

---

## 6. Is it benign?

**As a safety, liveness or economic matter: yes, plainly.** Self-inflicted,
unreachable by a third party, deterministic, caught by any gas estimate, 7.2 % of a
block, ~5 cents. It is not a finding. Nothing here belongs in front of Portal #5 as a
vulnerability.

**Two things are worth Portal #5 anyway, and neither is the number the test failed on.**

### 6.1 The guard's information is available at the top of the call for ~5,600 gas

The condition is `p.dividendBps == 0 && token.rewardTracker() != address(0)`.
`rewardTracker` has **exactly one writer** in the whole contract
(`ArgusV4LaunchToken.sol:330`, verified by grep — `:180` is the declaration and
`:390` a read), and that writer's only input is
`launchConfig.configFor(owner_).mode != NONE`, wrapped in a `try/catch`. The Portal
holds `tokenImpl`; `ArgusV4LaunchToken.launchConfig` is a **`public immutable`**
(`:153`) and is in the compiled ABI. The Portal already reads an immutable off
`tokenImpl` this way — `IArgusV4LaunchTokenView(tokenImpl_).quoteAsset()` at
`ArgusV4HookedPortal.sol:804`.

Measured cost of the read that would decide it, cold, from the `--isolate` trace of
this very test: **`ArgusV4LaunchConfig.configFor` = 2,940 gas.** Add one cold
`launchConfig()` getter on `tokenImpl` (~2,700 by the EIP-2929 schedule — that half
is arithmetic, not a measurement).

> **~5,640 gas, against 2,159,919. A creator who guesses wrong pays 383x what the
> answer costs to look up.**

**This is a trade with a stated rationale on the other side, and the rationale is
good:** `:1166` says the Portal *asks the token* rather than holding a registry
reference, and the token is the authority on its own tracker. A hoisted read is a
*prediction* of what `_wireRewards` will do and could drift from it. **So the shape
worth considering is a cheap advisory pre-check at the top of `launch()` with the
existing guard left exactly where it is as the authority** — the pre-check costs
every successful launch ~5,600 (0.2 % of 2.86 M) and saves every wrong guess
2.15 M. It is not free and it is not obviously right; it has simply never been
priced. `REMEDIATE_CREATOR_CLAIM_ONLY.md:552` said it out loud — *"nobody has looked
at why the refusal costs 2,123,073"* — and this document is the answer to that
sentence, not a recommendation to act on it.

### 6.2 The hook's bytecode is 49 % of every launch, and nothing tracks it

Not the refusal — **every** launch. 5,175 bytes x 200 = 1,035,000 gas of pure code
deposit, paid by the creator on every single launch, growing at 200 gas per byte
with every feature added to `ArgusV4TaxHook`. It has grown 366,712 gas in three days
and the only reason anyone noticed is that an unrelated assertion in an audit test
happened to sit 2 % above it. `PortalHookStoreGuards` watches the hook's *creation
code* against EIP-170; nothing watches its *cost*. That is the number the line should
have a tripwire on, and it does not.

---

## 7. What the bound should be

**Not raised. Replaced — and by something that measures the claim the assertion says
it is making.**

The assertion's own comment states the invariant it wants: *"What must stay true is
that it is EXPENSIVE — most of a launch, not a cheap early input check."* **That is a
ratio, and an absolute band is the wrong instrument for it.** The evidence, measured
in the same fixture family:

| | at `5b784c0` (bound written) | at `5e340aa` (tip) | move |
|---|---:|---:|---:|
| refusal, absolute | 1,748,791 | 2,123,843 | **+21.4 %** |
| successful launch (remedy A, `setConfig(NONE)`) | 2,452,831 | 2,858,681 | +16.5 % |
| **refusal as a fraction of it** | **71.3 %** | **74.1 %** | **+2.8 pts** |

The ratio is the stable quantity, and **the contract's own natspec already says so**
(`ArgusV4HookedPortal.sol:622-628`): *"a refused launch burns MOST OF A LAUNCH, about 72%
of what a successful one costs … **the absolute moves with everything upstream of the
guard while the RATIO does not**."* Still true — 74.1 % today. The source names which of
the two quantities is the invariant; the test asserts the other one, and it went red
without the guard, the Portal or the refusal path changing at all.

Concretely, three changes, none of them applied here:

1. **Assert the ratio, not the absolute.** Meter a refusal and a successful launch in
   the same test and assert the refusal is between, say, 55 % and 90 % of it. That
   goes red when the guard actually moves, and stays green through hook growth — which
   is the behaviour the comment asks for. For reference, both remedies today:
   remedy A (`setConfig(NONE)`) **2,858,681**, remedy B (`dividendBps = 1`, tracker
   kept) **3,263,337**; the refusal is 74.1 % and 64.9 % of them.
2. **If an absolute ceiling is kept at all, make it a runaway detector, not a
   tripwire.** There is no requirement at 2,000,000. The only real ceiling on this
   chain is the 30,000,000 block limit. Something like 4,000,000 — 13 % of a block,
   ~88 % above today — catches a genuine regression and does not fire every time the
   hook gains a feature. **Anything tighter is a staleness alarm for the documents,
   and it should say so in its message if that is what it is for.**
3. **Quote the cold number.** Every figure in the report chain — 1,748,791,
   2,129,366, 2,130,139, 2,123,073, 2,123,843 — is the **warm** reading of a fixture
   whose `setUp` pre-warmed the world. The number a creator pays is **2,167,051**.
   The gap is 43,208 gas, ~2 %; it does not change any conclusion, but the front-end
   note this test exists to protect should carry the number that is true on chain.

**And the honest summary of the five values:** they never disagreed. Each is a
correct measurement of a different tree, and the whole spread is the tax hook getting
bigger — 97.5 % of it at 200 gas per byte. The one that is *not* explained by hook
growth is the +770, which is #33's `CODECOPY` → `EXTCODECOPY`, warm; on chain that
same change is +3,270.

---

## 8. Reproduce

```sh
cd contracts-ark && set -a && source .env && set +a

# the failing assertion, as the suite runs it
forge test --match-path test/fork/AuditV4HookedPortal.t.sol \
  --match-test test_V3_whatTheRefusalCostsAndWhichSelectorComesBack -vv
# -> gas burned by the refused launch : 2123843

# the number a creator pays
forge test --isolate --match-path test/fork/AuditV4HookedPortal.t.sol \
  --match-test test_V3_whatTheRefusalCostsAndWhichSelectorComesBack -vv
# -> gas burned by the refused launch : 2167051

# the frame breakdown in section 2
forge test --match-path test/fork/AuditV4HookedPortal.t.sol \
  --match-test test_V3_whatTheRefusalCostsAndWhichSelectorComesBack -vvvv

# the ladder in sections 3 and 4: a detached worktree per commit.
# `lib/` and `remappings.txt` are untracked, so a worktree needs both.
git worktree add /tmp/wt --detach <commit>
ln -s "$PWD/lib" /tmp/wt/contracts-ark/lib
cp remappings.txt /tmp/wt/contracts-ark/remappings.txt
```

**Not re-verified here:** that `test_V3` is the only red in the fork suite. That is
`EXTRACTION_REPORT.md:628`'s reading (`915 pass / 1 fail` of 916 at `90c1273`) and it
is taken on its word — this branch ran one test, in fourteen trees, and nothing else.
