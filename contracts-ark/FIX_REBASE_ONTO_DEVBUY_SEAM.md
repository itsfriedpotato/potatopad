# The union was already merged upstream, and the Portal it was merged onto is exempt from a tax it can now swap through

*The seam round for the Argus v4 hooked line — a delta against the audited Portal, and a
union that was already built upstream.*

**Branch** `fix/rebase-onto-devbuy-seam` · **tip** `7230213` · **base** `origin/arc-chain` at `8cf43c3`
**Audited reference** `origin/remediate/v4-portal-ceiling-evidence` at `5b784c0`
**Chain** Arc mainnet 5042 · **fork pin** 19,370,000 · **nothing broadcast on any network**
**Not pushed.** Measured 2026-09-07.

---

## 0. The two things this round found, before anything else

| | |
|---|---|
| 🔴 **A** | **`ArgusV4HookedPortal` grew a `unlockCallback`, and the hook grew two privileged senders.** The audited hook's `afterSwap` did not name its `sender` argument at all — every swapper paid the same rate. arc-chain's exempts `portal` and `splitter` from an opening tax that reaches **9,900 bps**. The audited Portal had **zero** occurrences of `unlock` or `.swap(`. It now reaches `PoolManager.swap` as itself. C-7's literal pin still holds and **no instrument of that shape is aimed at the Portal.** §A.6. |
| 🟢 **B** | **The union the brief asks me to build already exists.** PR #23 is **0 commits ahead of `arc-chain`**; PR #21's branch pointer carries one merge commit whose tree is byte-identical to #23's. The seam adaptation, the `devBuyMaxBps` assertion with three mutants, the `VerifyA1Sweep` fix and the `prove-q2-numerator.sh` exit code were all done upstream between the close round and this one. §B.1. |

**Nothing in `src/` was changed. Nothing in `test/`, `script/` or `tools/` was changed.**
This round measures and reports; the only file it adds is this one.

---

## PART A — THE DELTA

The audited artefact is `ArgusV4HookedPortal` at `5b784c0`
(`origin/remediate/v4-portal-ceiling-evidence`), 1,374 source lines, nine constructor
arguments, no dev buy. That commit is an **ancestor of `arc-chain`**, so the comparison below
is a straight line of descent and not two divergent trees.

⚠️ **One correction to the brief's own numbers, and it is in the direction that matters.**
The brief describes `arc-chain`'s Portal as **1,455 lines**. That was true at `b9fa759`, the
close round's base. `arc-chain` has advanced **51 commits** since, and at `8cf43c3` the file is
**1,574 lines**. Every measurement below is against `8cf43c3`, not against the tip the brief
was written from.

### A.1 The four contracts that moved, and the one that is new

Runtime bytecode, **executable prefix only** — the solc CBOR metadata trailer is stripped
before comparison, because it digests source text and a comment-only edit moves it. Both
sides built from the repository's own `foundry.toml` (solc 0.8.24, optimizer 200, cancun).

| contract | audited `5b784c0` | arc-chain `8cf43c3` | delta | executable code |
|---|---|---|---|---|
| **`ArgusV4HookedPortal`** | 21,757 | **24,126** | **+2,369** | 🔴 MOVED |
| **`ArgusV4Portal`** (frozen set) | 13,120 | **16,449** | **+3,329** | 🔴 MOVED |
| **`ArgusV4HookedSplitter`** | 15,947 | **17,436** | **+1,489** | 🔴 MOVED |
| **`ArgusV4TaxHook`** | 3,346 | **4,142** | **+796** | 🔴 MOVED |
| **`ArgusV4DevBuy`** | — | **4,604** | — | 🔴 **NEW** |
| `ArgusV4HookedLocker` | 7,745 | 7,745 | 0 | IDENTICAL |
| `ArgusV4LaunchToken` · `ArgusV4RewardTracker` · `ArgusV4LaunchConfig` · `ArgusV4FeeLocker` · `ArgusPortal` · `ArgusTaxToken` · `ArgusTaxProcessor` · `ArgusDividendTracker` · `ArgusFeeLocker` | — | — | 0 | IDENTICAL |

`ArgusV4HookedLocker` is the one hooked contract the whole dev-buy and anti-snipe line left
alone. Every non-v4-hooked contract in `src/` is byte-identical in executable code.

### A.2 Every new external and public entry point

Enumerated from the compiled artifacts' `methodIdentifiers` on both sides — not from reading
the source, so an inherited or auto-generated function cannot be missed.

**`ArgusV4HookedPortal` — 28 → 31 methods.**

| selector | signature | |
|---|---|---|
| `054accd8` | `devBuyMaxBps()` | ADDED — the tenth constructor immutable's auto-getter |
| `1e3cb403` | `DEV_BUY_MAX_TICK_MOVE()` | ADDED — `int24 public constant = 13_863` |
| `91dd7346` | **`unlockCallback(bytes)`** | 🔴 ADDED — see §A.6 |
| `4adb2cbd` | `launch((string,string,uint256,uint256,uint16,uint16,uint16,uint16,uint16),(string,string,string,string,string),bytes32,bytes32)` | ADDED |
| `46565a55` | `launch(…,(string,string,string,string),…)` | 🔴 **REMOVED** |

The `launch` selector **changed**, because `V4TokenMeta` went from four `string` fields to
five (`description`). That is a breaking ABI change — anything built against `46565a55` calls
a function that no longer exists.

⚠️ **Measured, so the cost is not overstated: nothing off chain consumes it yet.**
`argus-abi.json` carries six ABIs — `ArgusPortal`, `ArgusTaxToken`, `ArgusFeeLocker`,
`ArgusTaxProcessor`, `ArgusDividendTracker` and `UniswapV3PoolMinimal` — and every Argus one
is the **v3** line; the file contains no occurrence of `ArgusV4` or `V4TokenMeta` at all. `ark-web/app/create/page.tsx`'s four-field
`TokenMeta` is the **v3** struct on the v3 `ArgusPortal` (`LaunchParams`/`TaxConfig`/
`lockerTreasuryBps`), pointed at a live v3 deployment. **There is no v4 integration in this
repository to break.** The selector change is therefore free today and the whole of its cost
lands on whoever writes the first v4 front end — which is also why it has to be written down
before they do.

**`ArgusV4Portal` (the hookless, frozen-set Portal) — 22 → 25 methods.** The same three
additions (`devBuyMaxBps()`, `DEV_BUY_MAX_TICK_MOVE()`, `unlockCallback(bytes)`) and the same
`launch` selector move, `38af7507` → `aeabc808`.

**`ArgusV4TaxHook` — 16 → 19 methods.** `treasury()` `61d027b3`, `currentSnipeTaxBps()`
`a6645ee6`, `launchedAt()` `bf56b371`. **All three are reads.** None of `unlock`, `swap`,
`modifyLiquidity` or `donate` appears — §A.6.

**`ArgusV4HookedSplitter` — 38 → 39 methods.** `swapWindow()` `1a9a2909`, a read.

**`ArgusV4HookedLocker` — 13 → 13.** Unchanged, byte-identical.

### A.3 Every new immutable, and every new storage slot

**Immutables: 9 → 10**, measured from the artifact's `immutableReferences` (9 distinct ids /
41 sites → 10 / 49) and confirmed against the source.

```
  poolManager  positionManager  stateView  tokenImpl  lockerImpl
  splitterImpl  quoteAsset  treasury  treasuryBps          ← the audited nine
+ devBuyMaxBps                                             ← uint16, the tenth
```

The constructor went from nine parameters to ten; the tenth is `uint16 devBuyMaxBps_`, and it
is validated by exactly one line:

```solidity
if (devBuyMaxBps_ == 0 || devBuyMaxBps_ > ArgusConstants.BPS) revert InvalidConfig();
```

`[1, 10000]`. Nothing narrower. **There is no setter**, so whatever is deployed is charged for
the life of the Portal — the same permanence `treasuryBps` has, on a bound more than three
times wider (`10,000` against `treasuryBps`'s `[1, 3000]`) and with no floor above one.

**Storage slots: unchanged.** `forge inspect … storage` returns the identical two-slot layout
on both sides — `launches` (mapping) at slot 0, `allTokens` (address[]) at slot 1 — and the
`Launch` struct diffs clean. **The dev buy added no storage to the Portal at all.**
(`ReentrancyGuard`'s slot is absent from both layouts because OpenZeppelin namespaces it under
ERC-7201; it is unchanged, and under delegatecall it is still the Portal's.)

New declarations on the Portal, complete:

```
+ uint160 private constant MIN_SQRT_LIMIT        (see the note below)
+ uint160 private constant MAX_SQRT_LIMIT        (see the note below)
+ int24   public  constant DEV_BUY_MAX_TICK_MOVE = 13_863
+ uint16  public  immutable devBuyMaxBps
+ event   DevBuy(address indexed token, address indexed creator, uint256 quoteIn6, uint256 tokensOut)
+ error   DevBuyExceedsCap()  UnexpectedCallback()  QuoteConsumed()  RefundFailed()
+ function unlockCallback(bytes calldata) external returns (bytes memory)
```

⚠️ `MIN_SQRT_LIMIT` and `MAX_SQRT_LIMIT` are declared on the Portal and **referenced nowhere
else in it** — they were left behind when `_priceLimit` moved into the library, which declares
its own copies. Constants cost no runtime bytes, so this is dead source and not dead code. It
is worth one line in a cleanup, not a gate.

### A.4 `ArgusV4DevBuy.sol` — what it is, how it is reached, and whose storage it touches

**It is a DELEGATECALL, and that is measured from the artifact rather than inferred from the
`external` keyword.** `ArgusV4HookedPortal`'s compiled runtime carries **two unresolved
library placeholders** and a `linkReferences` entry naming `src/libraries/ArgusV4DevBuy.sol`:

```
deployedBytecode.linkReferences:
  src/libraries/ArgusV4DevBuy.sol → ArgusV4DevBuy: [ {start: 3390, length: 20},
                                                     {start: 3917, length: 20} ]
unresolved __$…$__ placeholders in the runtime: 2
```

The audited Portal's `linkReferences` is `{}` and it carries **zero** placeholders. So this is
a genuinely new class of dependency on the shipping line, and it is unique to the hooked
Portal: **`ArgusV4Portal` (hookless) has zero placeholders — it kept `_devBuy` inline**, which
is why it grew +3,329 bytes where the hooked one grew +2,369.

**Two entry points, both `external`, both reached by delegatecall from exactly one site each:**

| library function | reached from | when |
|---|---|---|
| `devBuy(address,address,uint256,IV4PoolManager,uint16)` | `ArgusV4HookedPortal.sol:737` | inside `launch()`, `if (msg.value != 0)` |
| `unlockBody(bytes,IV4PoolManager,IV4StateView,address)` | `ArgusV4HookedPortal.sol:1262` | inside `unlockCallback`, behind both its guards |

**Whose storage it touches: the Portal's.** Delegatecall keeps the frame, so `address(this)`,
`msg.sender`, `msg.value`, the balances read and the reentrancy slot are all the Portal's. The
library declares no state of its own. What does **not** carry over is the Portal's immutables —
they are baked into the *Portal's* runtime and a delegatecall executes the *library's* — which
is why `poolManager`, `stateView`, `quoteAsset` and `devBuyMaxBps` arrive as arguments on
every call. **The Portal is therefore the only thing asserting they are the right ones**, and
the library's own header says so.

**What it does.** `devBuy` snapshots the Portal's native and token balances, converts
`msg.value` to usdc6, calls `poolManager.unlock`, and then reconciles the venue's claim
against the chain rather than trusting it: the quote actually lost must equal the reported
spend, the reported spend may not exceed what was offered, and the tokens delivered are
counted from a **balance delta** rather than read off a delta struct. It then caps the output
at `supply * devBuyMaxBps / BPS`, emits `DevBuy`, transfers the tokens to `msg.sender` and
refunds the remainder. `unlockBody` builds the `PoolKey` from the Portal's own `POOL_FEE` and
`TICK_SPACING` constants — a payload cannot name a pool of a different shape — swaps under a
price limit derived live from the pool's own tick, and settles.

🔴 **The file's own header says it is not for shipping, and it is shipping.**

```solidity
/// @dev MEASUREMENT ARTEFACT. This exists to price the lever, not to ship.
```

It landed with `897df6a` *"Measurement: the opening buy behind a delegatecall, and what that
is worth"* — a measurement commit — and the Portal now imports it and dispatches through it on
the money path. **That docstring is the single most misleading line in the delta**: a reviewer
who reads it will not audit the file. Either the line goes or the dependency does.

🔴 **Nothing in the deploy documentation knows the library exists.** `ArgusV4DevBuy` does not
appear in `DEPLOY_V4.md`, in `DEPLOYED.md`, or anywhere in
`script/DeployArgusV4Hooked.s.sol`. The script's `Deployed` struct has six members and its own
docstring says *"All six are deployed fresh"*. But the Portal's runtime carries unresolved
placeholders and `foundry.toml` declares no `libraries` key, so **the Portal cannot be deployed
until `ArgusV4DevBuy` is on chain and its address is linked in** — a **seventh** contract, one
that is not in `Deployed`, not asserted by the preflight, not read back by the postflight, and
not logged for `DEPLOYED.md`. (Foundry places and links it by itself, which is why the script's
own fork tests pass without anybody configuring it. **I did not drive a broadcast** — this is
read off the artifact and the config, not off a transcript.)

**Set against what the script does for everything else it deploys:** `trackerImpl`,
`launchConfig`, `lockerImpl` and `splitterImpl` each get a `code.length > 0` check *and* an
`extcodehash == keccak256(type(X).runtimeCode)` identity check; `tokenImpl` gets what the
script's own docstring calls a `HALF` — code plus a `quoteAsset()` self-report — and the
Portal's own codehash is logged for `DEPLOYED.md` rather than asserted, which is the right
choice for the contract being deployed. 🔴 **The library gets none of it: no code check, no
identity check, no read-back, no log. The Portal's delegatecall target is the only address the
deployment produces that nothing in the script looks at.**

### A.5 Runtime size and EIP-170 headroom, both sides

| | audited `5b784c0` | arc-chain `8cf43c3` |
|---|---|---|
| `ArgusV4HookedPortal` runtime | **21,757 B** | **24,126 B** |
| EIP-170 limit | 24,576 | 24,576 |
| **headroom** | **2,819 B (11.5%)** | 🔴 **450 B (1.8%)** |
| creation bytecode | 23,400 B | 25,922 B |

Cross-checked two ways that agree to the byte: read off the compiled artifact, and printed by
`test_MEASURE_1a_codeSizes` at fork pin 19,370,000 (`portal runtime 24126`).

For the trend — the close round measured **973 B** of headroom on its union at `b9fa759`.
`arc-chain` has since spent another **523 B**. 🔴 **450 bytes is 1.8% of the limit, and the
dev-buy logic has already been moved out to a library to buy 4,604 bytes of it back.** The
next feature that touches this contract has to be sized before it is written; there is no
longer room to find out afterwards.

Launch gas, same run: hooked `launch()` **2,616,406** against a 30,000,000 Arc block gas limit
(unhooked, frozen Portal, same run: 1,161,176). The close round measured 2,535,053 on its
union and the brief's baseline was 2,452,831.

### A.6 🔴 `unlockCallback`, and whether the audited C-7 argument still stands

**The audited argument, quoted from `ARGUS_V4_HOOKED_LINE_REPORT.md` §3.2:**

> C-7's violation list for a **hook** is exactly `unlock`, `swap`, `modifyLiquidity` and
> `donate` — because `Hooks.beforeSwap`, `afterSwap` and `afterModifyLiquidity` each open with
> `if (msg.sender == address(self)) return (…, ZERO_DELTA)`, so a hook that can reach the
> PoolManager on its own behalf is one obliging code path away from a **permanent, public fee
> exemption**. […] Splitting them means the hook's entire PoolManager surface is one `take` —
> which C-7's own text classifies as legitimate settlement — and the unlock lives on a contract
> that is not a hook, **to which C-7 does not apply at all**.

**The literal pin holds, and it is still enforced.** The hook's ABI, read off the artifact,
gained only three view functions. `test_C1_theHooksExternalSurfaceIsExactlyThis` reads
`out/ArgusV4TaxHook.sol/ArgusV4TaxHook.json`, pins the count at 19, and asserts the absence of
`unlockCallback`, `swap(`, `swapFor`, `modifyLiquidit`, `donate`, `rescue`, `withdraw` and
`Owner`, with a control that finds all of them on a deliberately self-swapping hook.
`test_C2` records every account access from the hook — including inside reverted frames — and
requires zero PoolManager calls, with `test_C3` proving the probe fires on the bad hook. **All
four are green in the 885-test fork run.** And `unlockCallback` is on the Portal, which is not
a hook, which is the case the argument explicitly excludes.

🔴 **But the two halves of the thing C-7 names now both exist in this codebase, and neither
existed in the audited build.**

**Half one — a privileged sender.** The audited hook did not name `afterSwap`'s first
argument:

```solidity
// 5b784c0 — src/ArgusV4TaxHook.sol
function afterSwap(address, /* sender */ …) external returns (bytes4, int128) {
    if (msg.sender != poolManager) revert NotPoolManager();
    …
    if (taxBps == 0) return (this.afterSwap.selector, 0);
```

There was **no sender-based branch of any kind**. arc-chain's has one:

```solidity
// 8cf43c3 — src/ArgusV4TaxHook.sol:703
uint256 rate = taxBps;
uint256 snipeBps;
if (sender != portal && sender != splitter) {
    snipeBps = _snipeTaxBps();
    rate += snipeBps;
    …
}
```

Two named addresses pay a lower rate than everybody else. The gap is not small:
`currentSnipeTaxBps()` is **9,900 bps** at the moment the window opens, and the suite measures
the consequence — `test_D1_theCreatorKeepsRoughlyAHundredTimesWhatASniperWould` asserts
`creatorGot > sniperGot * 50` on one launch, in one block, same size buy.

**Half two — a code path that makes a privileged sender `msg.sender` to the PoolManager on a
swap.** Measured on the audited Portal:

```
$ git show 5b784c0:…/ArgusV4HookedPortal.sol | grep -n 'unlock\|\.swap('
  (no output)
```

Zero. arc-chain's Portal has `unlockCallback`, which delegatecalls `unlockBody`, which calls
`poolManager.swap(…)` — and under delegatecall `address(this)` is still the Portal, so the
`sender` the hook's `afterSwap` sees **is the Portal**. The exempt address and the swap path
are now the same address.

**What bounds it, stated as measurement rather than as reassurance:**

1. **The exemption is partial.** It sits *below* `rate = taxBps`, so an opening buy on a taxed
   launch still pays the creator's own tax — `test_D1_theOpeningBuyStillPaysTheCreatorsOwnTax`
   measures 400–600 bps taken on a 500 bps launch, and its docstring names exactly the change
   that would break it.
2. **The path is reachable only from `launch()`.** `unlockCallback` requires
   `msg.sender == address(poolManager)` **and** `_reentrancyGuardEntered()`. `nonReentrant`
   appears on exactly **one** function in the Portal — `launch()` — and the only
   `poolManager.unlock` the Portal can reach is the one inside `ArgusV4DevBuy.devBuy`, called
   at `:737` inside that launch, guarded by `msg.value != 0`. One exempt swap per launch, in
   the launch's own transaction, by the account paying for it.
3. **It is not a public exemption.** There is no entry point a third party can use to route a
   swap through the Portal.

**So: the audited C-7 argument still stands as written.** It is a claim about the hook; the
hook's surface has not changed in the way it forbids; the tests that enforce it are green with
their controls firing.

🔴 **What does not exist is a C-7-shaped instrument aimed at the Portal.** `test_C1` reads the
hook's artifact and only the hook's; `test_C2` measures `_poolManagerCallsFrom(L.hook)` and
only the hook's. There is **no ABI pin on `ArgusV4HookedPortal`**, and **no probe asserting
that the Portal reaches the PoolManager only from `launch()`**. The property in bound (2) above
is true today because two guards and a modifier line up, and nothing in the suite would go red
if a future change added a second `nonReentrant` function that could reach `unlock`. The
audited absence was structural — the Portal had no such surface — and it is now a conjunction
of three conditions with no test naming it.

**The guard itself is tested and the exemption has a mutant; the guard does not.** Precisely:

| | test | mutant |
|---|---|---|
| the hooked Portal's `unlockCallback` guard | ✅ `test_D2_aStrangerCannotCallUnlockCallback` + `test_D2_control_evenThePoolManagerIsRefusedOutsideALaunch`, which exercises the second condition on its own | 🔴 **none, in any of the four manifests** |
| the *hookless* Portal's identical guard | ✅ | ✅ `M30-callback-sender-check-removed`, KILLED |
| the *splitter's* `unlockCallback` guard | ✅ `test_X1`/`test_X2` | ✅ `MS1`, `MS2`, both KILLED |
| the hook's snipe exemption | ✅ `test_D1` ×4 | ✅ `M30h-snipe-exemption-inverted`, KILLED |

I searched all four manifests for the guard by its own strings (`UnexpectedCallback`,
`_reentrancyGuardEntered`, `unlockCallback`): `tools/hooked-line/mutants.json` returns two hits
and both are the splitter's; `tools/v4-portal/mutate-hooked-devbuy.mjs` has six cases and none
of them is the guard. **The one entry point on the shipping Portal that a stranger can call
directly is the one whose refusal has never been shown to fail.**

🔴 **The other exempt sender is the splitter, and its half of this WAS exploitable — found,
measured at 90x, and closed, by the same commits that created the exemption.**
`ArgusV4HookedSplitter` has had an `unlock` + `swap` path since before the audit (it is
`test_X1`/`test_X2`'s subject) and `sender != splitter` now exempts it. `AUDIT_TAX_HOOK_ANTISNIPE.md`
F-6 is what that cost: the splitter has a `receive()`, `distribute()` counts
`balanceOf(quote) - accountedQuote6` as revenue, `distribute()` is `external nonReentrant`
with **no access control**, and on a token-weighted allocation the crank BUYS token with
donated quote — as `sender == splitter`, exempt.

```
test_A8   IN  window: quote 2,000,000 → tokens 717,817,238,572,306,171,938,894
          OUT window: quote 2,000,000 → tokens 717,817,238,572,306,171,938,894
          in-window acquisition as bps of out-of-window: 10,000   ← the window priced it at nothing
test_A9   tokens delivered to the payer            706,498,509,551,800,658,857,568
          what the same quote buys an ordinary buyer  7,838,191,095,793,450,026,740   ← 90x
```

It is also a way past `devBuyMaxBps`, because the tokens arrive through the dividend bucket
rather than through `launch()`. **It is closed**: the splitter refuses a netting *buy* while
`currentSnipeTaxBps() != 0` and carries the arrivals whole to the next crank
(`NettingBuyDeferred`); the in-window arm now reads 0 and the out-of-window control still reads
the full amount, so the path is deferred rather than broken. Mutant `MW9` deletes the deferral
and turns `test_A8` red — **it is in the 70/71 that passed this round** (§B.5).

**I record this because it is the strongest available evidence for the paragraph above it.**
The pattern C-7 names is not hypothetical on this line: it was live, on the splitter, for the
value of one launch block, and it took a dedicated audit round with a paired in/out-of-window
control to see it — the audit's own words are that nothing reverted and no accounting was
wrong, *"which is why only a paired in/out-of-window measurement can see it"*. **The Portal is
the same shape and has had no such round.**

---

## PART B — THE UNION

### B.1 🟢 The premise is stale: #21 and #23 are already on `arc-chain`

The brief asks me to adapt PR #21 and PR #23 to the current seam. **They were adapted
upstream, by the client, in the hours between the close round and this one — the close round
is stamped 2026-09-07 00:57 −0500 and `8560ffa` landed at 02:27 −0400, about thirty minutes
later.** Measured
by ancestry rather than read off the PR pages, because PR base fields on this repository have
been stale before:

```
$ git rev-list --count origin/arc-chain..origin/feat/hook-salt-miner          # PR #23
0
$ git rev-list --count origin/arc-chain..origin/build/v4-hooked-deploy-script # PR #21
1
$ git log --oneline origin/arc-chain..origin/build/v4-hooked-deploy-script
2a2a461 Merge pull request #23 from iRedFox/feat/hook-salt-miner
$ git diff e45f0d2 2a2a461            # #23's tip vs #21's tip
(no output — the trees are identical)
```

**PR #23 is a strict ancestor of `arc-chain`.** PR #21's branch pointer carries exactly one
commit `arc-chain` lacks, and that commit is a GitHub merge of #23 into #21 whose tree is
byte-identical to #23's — so it contributes nothing. Both parents of it are already in
`arc-chain`. The work landed through `8560ffa` *"Merge branch 'integrate/hooked-deploy' … into
arc-chain"* (2026-09-07 02:27 −0400) and `2a2a461`'s own lineage.

**The leaves were merged explicitly anyway, so the record shows they were asked for:**

| # | merged onto `fix/rebase-onto-devbuy-seam` | result |
|---|---|---|
| 1 | `origin/build/v4-hooked-deploy-script` (#21) | **Merge made by the 'ort' strategy** — a merge commit, and `git diff --stat origin/arc-chain HEAD` is **empty**: it contributed no content |
| 2 | `origin/feat/hook-salt-miner` (#23) | **Already up to date** |

**And the union compiles.**

```
$ forge build ; echo $?
0
```

That is the direct refutation of B-1. The six errors the close round recorded —
`Wrong argument count: 9 arguments given but expected 10` at
`script/DeployArgusV4Hooked.s.sol:541` and `test/fork/DeployArgusV4HookedScript.t.sol:375`,
and `Wrong argument count for struct constructor: 4 given but expected 5` at `:407` — are all
gone, because `arc-chain`'s copies of both files were written against the ten-argument
constructor and the five-field `V4TokenMeta`.

🔴 **The seam adaptation constraint the brief set — "no changes to `src/` except what the
adaptation forces, and if it forces any, STOP AND REPORT" — was never tested, because the
adaptation forced nothing. `src/` is untouched by this branch.**

### B.2 🔴 `devBuyMaxBps`: what the script does, and the number the client still owes

The brief requires the deploy script to assert an exact intended value against a separately
reviewed constant, with its own mutant, to `DEPLOY_V4.md` §2.1's standard. **`arc-chain`
already does all three, and to a higher standard than the brief asked for.**

**The value the script will deploy is `INTENDED_DEV_BUY_MAX_BPS = 2_000`** — 20% of supply.
Four assertions stand behind it, two before broadcast and two after:

| where | assertion |
|---|---|
| `:483` | `_checkBps("ARGUS_V4_HOOKED_DEV_BUY_MAX_BPS", …, DEV_BUY_MAX_BPS_CEILING)` — bounds it at 10,000, **not** at `TREASURY_BPS_CEILING`; the source says reusing 3,000 here would refuse a legal deploy |
| `:568` | `require(c.devBuyMaxBps == INTENDED_DEV_BUY_MAX_BPS, "devBuyMaxBps is not the value this deploy was reviewed for")` — §2.1's exact-value half |
| `:734` | `require(p.devBuyMaxBps() == c.devBuyMaxBps, …)` — read back off the deployed Portal |
| `:737` | `require(p.devBuyMaxBps() == INTENDED_DEV_BUY_MAX_BPS, …)` — what still stands if the preflight is bypassed with `--skip-simulation` or `--resume` |

**Three dedicated mutants, one per assertion beyond the first, plus a transposition control.**
`tools/v4-hooked-deploy/mutants.json` carries `MP10b` (deletes the preflight exact-value check
⇒ `test_B13a` must go red), `MQ10b` (deletes the configured read-back ⇒ `test_C9a` red, and it
is where the transposed-`uint16`-pair control lands from the other side), and `MQ10c` (deletes
the reviewed read-back ⇒ `test_C9b` red). `treasuryBps` has `MP10` and `MQ10`. **All 37 cases
printed `ok` — see §B.5.**

🔴 **The number itself is still unconfirmed, and the script says so in its own source rather
than leaving me to say it:**

> `🔴 THIS NUMBER HAS NOT BEEN REVIEWED FOR THE HOOKED LINE, AND SAYING SO IS THE POINT OF
> THIS COMMENT. […] the only 2000 written down anywhere in this repository is §3's worked
> `.env` for the HOOKLESS line, and a value carried across from a sibling product is not a
> decision somebody made about this one. […] BEFORE THE FIRST BROADCAST, EITHER CONFIRM 2000
> OR CHANGE IT, IN A COMMIT SOMEBODY READS, AND RE-RUN THE REHEARSAL.`

**I re-verified that as still true and it is: `2000` appears in `DEPLOY_V4.md` §3 as
`ARGUS_V4_DEV_BUY_MAX_BPS=2000` for the hookless line, and nowhere else as a decision about
the hooked one.** It is a constructor immutable with no setter, so whatever is broadcast is
charged forever, on a quantity whose only on-chain bound is `[1, 10000]` — a creator taking
20% of supply before the pool is visible to anybody. **The client must confirm 2000 or name a
different number.** The script refuses to proceed if `.env` disagrees with the constant, which
is the review being requested rather than a bug.

### B.3 The hook init-code hash moved — twice — and the seam is not why

The brief asks whether the seam change moved the hook's init code, and warns that if it did,
every mined salt is stale.

**It moved, and not from the seam.** The hook's init code is
`type(ArgusV4TaxHook).creationCode ++ abi.encode(constructor args)`, and **both halves
changed**, neither of them because of `V4TokenMeta` or the Portal's constructor:

| | audited `5b784c0` | arc-chain `8cf43c3` |
|---|---|---|
| `ArgusV4TaxHook` constructor arity | 7 | **8** — `address treasury_` inserted fourth |
| creation code length | **4,019 B** | **4,899 B** — via 4,417 |
| creation code hash | `0xeae11c89…` | **`0xc1d86d94708c4703c70654b7adfda55a51e8dca68d55c51aca8d43a0b63dc46a`** — via `0xb2af4463…` |

The intermediate values are `HookCreationCodePin.t.sol`'s own record of the two moves; the
**endpoints are mine**, measured off the two `out/` trees: the audited hook's creation code is
**4,019 bytes to the byte**, so the chain that pin describes starts exactly at the build this
program audited.

The two moves are the anti-snipe window (`a60bf78`) and F-1's routing of the opening tax to
the treasury (`f8c74e3`), which is what added the constructor argument. **The Portal's
`hookInitCodeHash(address,uint16)` signature did not change** — `treasury` comes off the
Portal's own immutable — so the miner's API is stable and only the answer moved.

**No mined salt is hardcoded anywhere.** Measured: a sweep for 40-plus-character hex literals
across `test/`, `script/` and `tools/` returns no mined hook salt outside
`test/fixtures/hook-salt-miner.json` — the only other hits are the canonical CREATE2 deployer
address and the miner selftest's published keccak vectors. Every test mines at runtime against
the live Portal
(`_mineHook`, `harness.mineHookSalt`), and the front-end reference miner asks the contract via
`hookInitCodeHash` rather than rebuilding it. **So the class of breakage the brief warns about
is structurally absent from the tests**, and the only stored artefacts that could go stale are
`DEPLOYED.md`'s provenance block and `test/fixtures/hook-salt-miner.json`.

**Both are current, and `arc-chain` grew a gate for exactly this while the brief was being
written.** `test/HookCreationCodePin.t.sol` pins the creation-code hash **and** its length as a
plain unit test — deliberately not a fork test, because `make verify` does not run fork tests
and "someone who edits the hook and runs `make verify` gets green". It is **green**. Its
header records the incident that earned it: the anti-snipe change moved the hash, nothing
failed to compile, no test noticed, and both written-down artefacts were left describing a hook
that no longer existed.

**I ran the cross-check the brief asked for, and it passes end to end:**

```
$ node tools/hook-salt-miner/prove-hook-salt-miner.mjs        # exit 0
4.  CROSS-CHECK - every salt above, put to the Portal on a fork
    ok    the Portal agrees with the JavaScript on every input (9 tests)
4b. diagnose() - each of nine failure shapes named correctly, all distinct codes
    ok    INIT_CODE_HASH_CHANGED   the Portal's init code hash moved under a salt
                                   whose four inputs all match
5.  DELIBERATE BREAKS - three defects a real front end could ship
    ok    a 12-bit mask instead of ALL_MASK's 14        → caught, 6 tests red
    ok    the caller not mixed into the salt            → caught, 6 tests red
    ok    an init code hash wrong in one byte           → caught, 6 tests red
6.  RESTORE the good fixture and re-run                 → green again
PROVER PASSED
```

⚠️ **One operational trap, and it cost me a gate reading.** That prover **rewrites**
`test/fixtures/hook-salt-miner.json` every run — mining is a random search, so the salts and
`generatedAt` differ while `portal`, `splitter` and `initCodeHash` stay identical. Running it
before `tools/v4-hooked-deploy/prove-deploy-mutants.mjs` leaves a modified tracked file, and
that harness's final `git status` check deducts a case for it: **37 cases printed `ok` and the
score printed `36/37`.** This is the dirty-tree trap the brief names, arriving from an
unexpected direction — not my edits, but another prover's output. §B.5.

### B.4 The three known items on the union

**`VerifyA1Sweep` (PR #22) — 🟢 already fixed upstream, and fixed the way the brief prefers.**
`7a90892` *"Delete the four claims the verification round refuted, and wire the tracker the
sweep's dividend row now needs"*. The fix is one line at `test/fork/VerifyA1Sweep.t.sol:136`:

```solidity
_setMode(alloc[2] == 0 ? RewardMode.NONE : RewardMode.QUOTE, 0);
```

with a comment naming the F-1 guard it is answering and stating why **setting the mode was
chosen over dropping the dividend** — a row with the dividend zeroed would duplicate another
row and the sweep would lose an allocation. **It weakens nothing about the allocations it can
still reach**, which is exactly the constraint the brief set. `VerifyA1SweepTest` is green in
the 885-test fork run.

**`prove-q2-numerator.sh` — the same staleness, and it is no longer silent.** Run on this
branch it exits **2**, not 1:

```
== rework 3's test_Q2, against the REWORK-2 contract ==
INCONCLUSIVE: the $PRE tree did not COMPILE, so nothing was measured.
              This is NOT a red test and must not be read as one.
Error (6160): Wrong argument count for function call: 10 arguments given but expected 9.
Error (9755): Wrong argument count for struct constructor: 5 arguments given but expected 4.
Error (9582): Member "RewardTrackerWithoutDividend" not found …
```

**Same two seam changes, plus a third: the guard rename.** The script copies the *current*
`ArgusV4HookedLine.t.sol` into a worktree of `f3969f8` and that tree predates all three. It is
not repairable — the claim it proves needs a `$PRE` tree carrying the current Portal, and no
such commit exists. `arc-chain` responded by giving the compile failure its own exit code and
its own paragraph, which is the right answer: **the instrument now refuses to be read as a red
test.** The measurement it made before the drift stands in
`VERIFY_V4_HOOKED_SPLITTER_REWORK_3.md` §5.

⚠️ **And that third error corrects the close round's own record.** §2.3 of
`CLOSE_V4_HOOKED_LINE.md` resolved the two-branch guard-naming collision in favour of the
mainline's `TrackerStranded`. **`arc-chain` went the other way**: it merged
`integrate/ceiling-evidence` (`58b44ea`) and took PR #24's names for *both* guards.
`TrackerStranded` has **zero occurrences in `src/`** on `arc-chain` — the only mention left in
the tree is a docstring at `test/fork/DeployArgusV4HookedScript.t.sol:1963` recording that
PR #15 once named it that. The close round's resolution rule was superseded on the mainline
itself.

**`make verify` — 🔴 confirmed red on `arc-chain` alone, and it is not the merge.**

```
$ make verify ; echo $?
   157 anchors  TOTAL, across 4 manifests
   all 157 anchors occur exactly once.
   152  paths total
   UNTESTED: 42 of 152 paths were NOT compared against a failure
   TOTAL VIOLATIONS: 0
   INSTRUMENT REACHED 152 PATHS AND COULD NOT EXAMINE 42 OF THEM, EXPECTED 41.
2
```

The substantive verdict is clean — **zero violations**. The exit code is the pin: the Makefile
passes `--expect-untested 41` and the census finds 42. The 42nd is still
`launch  via:_devBuy  UNTESTED (low-level send whose success is never read)`, added by the
dev-buy work, whose landing never raised the pin. `make verify` runs `anchors census test` in
order, so **it aborts at census and the test step never runs** — which is worth knowing,
because a green `make verify` is what most people mean by "the suite passed" and this one has
not executed a test since the dev buy landed.

⚠️ **One number moved since the close round: 151 paths → 152.** Untested is still 42. The pin
is still 41.

🟢 **One thing that improved:** `make anchors` reports **all 157 anchors occur exactly once**.
The close round's `MH7` — whose anchor stopped matching when `arc-chain` renamed a local from
`taxBps` to `rate`, leaving the hook's rounding guard with no live mutant — is repaired.

### B.5 Every gate on this branch

Run from a committed tree, with `ARC_RPC_URL=https://rpc.arc-scan.org`. The `arc-chain` column
is the one that matters for "did the merge lose anything" — and since the merge added nothing,
it is also the same tree.

⚠️ **Stated precisely, because it is the kind of thing that gets assumed:** `forge build`, the
unit suite, the fork suite, `make verify`, `prove-q2-numerator.sh`,
`audit-frozen-bytecode.sh` and `prove-hook-salt-miner.mjs` were run at `8cf43c3`, **before**
the merge commit; the four mutation harnesses were run at `7230213`, **after** it.
`git diff --stat origin/arc-chain HEAD` is empty, so the two are the same bytes and the split
is bookkeeping rather than a caveat.

| gate | result | moved from `arc-chain` alone? |
|---|---|---|
| `forge build` | **exit 0** | no — the union compiles |
| unit `forge test --no-match-path 'test/fork/*'` | **579 pass, 0 fail / 41 suites**, 10.95 s | no |
| fork `forge test --match-path 'test/fork/*' -j 4` | **885 pass, 0 fail, 0 skipped / 176 suites**, 233.23 s | no — 🟢 **`VerifyA1Sweep` is green** |
| `make anchors` | **157 anchors, all occur exactly once** | no — 🟢 `MH7` repaired |
| `make census` | 152 paths, **0 violations**, 42 unexamined vs a pin of 41, **exit 2** | no — 🔴 already red on the mainline |
| `make verify` | **exit 2**, aborts at census before the test step | no — inherited |
| `tools/hooked-line/prove-hooked-mutants.mjs` | **70/71**, `FINAL: git reports no tracked file modified` | no — the miss is pre-existing, below |
| `tools/v4-hooked-deploy/prove-deploy-mutants.mjs` | **37/37**, `FINAL: git reports no tracked file modified` — see the trap in §B.3 | no |
| `tools/v4-portal/mutate.mjs` | **33 cases, 33 as designed** (28 KILLED, 4 SURVIVED-as-expected, 1 `NOT_APPLIED`-as-expected), canary green pre and post, exit 0 | no |
| `tools/v4-portal/mutate-hooked-devbuy.mjs` | **6/6 KILLED**, exit 0 — including `M30h-snipe-exemption-inverted` | no |
| `tools/hook-salt-miner/prove-hook-salt-miner.mjs` | **PROVER PASSED**, exit 0 — 9 cross-checks, 9 distinct diagnoses, 3 deliberate breaks all caught | no |
| `tools/hooked-splitter/audit-frozen-bytecode.sh` | **10/10 identical at its own pin**, both controls fire, exit 1 on the hook | see §B.6 |
| `tools/hooked-splitter/prove-q2-numerator.sh` | **exit 2, INCONCLUSIVE** — `$PRE` did not compile | no — §B.4 |
| `test/HookCreationCodePin.t.sol` | **green** — creation code 4,899 B, hash `0xc1d86d94…` | no |

**The fork run was not throttled, and that was checked rather than assumed:**
`edge_rate_limited` **0** · `cf-ray` **0** · `gas: 0)` **0** · `database error` **0**. A grep
for `429` returns **4** hits and all four are digits inside gas values
(`gas: 14429475`, `142926`, `142957`, `42961086`) — the same false positive the close round
corrected, re-confirmed rather than inherited.

🔴 **The one mutation miss, and it is the close round's `MS5`, unchanged.**

```
[MS5] distribute splits the BALANCE instead of the balance minus what is already owed
      - a second crank re-pays parked money
  WEAK: test_W6_aSecondCrankDoesNotRepaySomebodyElsesParkedMoney did not fail
```

The close round measured this against `arc-chain` alone and got the same answer: the test's
body is unchanged, its **fixture** moved under it, and the test named for the defect no longer
reaches it. **It is not caused by this branch and it is not repaired here.** It is the only
guard on this line whose mutant is alive and not killed, and it guards the parked-payout
accounting — `test_W5` and `test_W6` are the two tests standing between a second crank and
re-paying somebody else's money.

⚠️ **`MH7`, the close round's other miss, is gone** — `make anchors` reports all 157 anchors
matching exactly once, so the hook's rounding-direction guard has a live mutant again.

### B.6 The frozen set, and a pin that moved to meet the contract

`tools/hooked-splitter/audit-frozen-bytecode.sh` reports **10/10 identical** on this branch,
with both positive controls firing. That is a real comparison — and it is a different question
from the one the close round asked, because **the pin moved**:

| pin | `ArgusV4Portal` | verdict |
|---|---|---|
| `637207a` — the close round's | `baad92d6…` → `3e1c5ab8…` | 🔴 ***MOVED*** — 9/10 |
| `469ce62` — this script's current default | `3e1c5ab8…` | IDENTICAL — 10/10 |

`469ce62` is dated 2026-09-07 and sits **after** the four dev-buy commits that moved
`ArgusV4Portal` by 400 lines. So the gate did not stop reporting a frozen-set violation
because the contract came back; **it stopped because the baseline advanced across the change.**
Re-run with `FROZEN_BASE_REF=637207a` and the finding is still there, with the controls still
firing.

⚠️ **And the script's stated reason for its pin is now false.** It prints *"the merge-base of
this branch and arc-chain"*, but the value is a hardcoded SHA (`:134`), and on this branch
`arc-chain` is **39 commits ahead of it** — it is the merge-base of nothing here. That is the
`FROZEN_BASE_REF` mechanism working exactly as PR #26 designed it (the pin is fixed and
overridable) with a comment that describes how it was *derived once* rather than what it *is*.
Reported, not changed.

`ArgusV4TaxHook` is reported **MOVED** against both its audited build (`df5ddbb`) and
pre-rework (`7dbed1b`), which is correct and is §A.1's `+796` bytes.

---

## WHAT THIS PROGRAM HAS AUDITED, AND WHAT IT HAS NOT

Drawn from Part A. The line is `5b784c0` — everything below it in the "audited" column went
through this program's gate; everything in the other column arrived on `arc-chain` afterwards.

### Audited, and still byte-identical in executable code

`ArgusV4HookedLocker` (7,745 B) · `ArgusV4LaunchToken` · `ArgusV4RewardTracker` ·
`ArgusV4LaunchConfig` · `ArgusV4FeeLocker` · `ArgusPortal` · `ArgusTaxToken` ·
`ArgusTaxProcessor` · `ArgusDividendTracker` · `ArgusFeeLocker` · `ArgusUnits` · `TickMath`.
**Twelve contracts. The audit of these transfers intact.**

### Audited, but the artefact has moved and the audit is of the older bytes

| contract | audited | now | what moved |
|---|---|---|---|
| `ArgusV4HookedPortal` | 21,757 B | 24,126 B | the dev buy, `unlockCallback`, the tenth immutable, a changed `launch` selector, and a **linked external library** |
| `ArgusV4HookedSplitter` | 15,947 B | 17,436 B | the F-6 netting-buy deferral and `swapWindow()` |
| `ArgusV4TaxHook` | 3,346 B | 4,142 B | the opening tax, an eighth constructor argument, **two privileged senders**, and a moved init-code hash |
| `ArgusV4Portal` | 13,120 B | 16,449 B | the dev buy inline, `unlockCallback`, the same `launch` selector move |

### Never audited by this program

- **`src/libraries/ArgusV4DevBuy.sol`** — 4,604 B, new, on the money path, reached by
  **delegatecall from the shipping Portal**, executing in the Portal's frame with the Portal's
  balances. **Its own header says it is a measurement artefact not meant to ship.** No round of
  this program has looked at it as a shipping contract.
- **The two privileged senders in `ArgusV4TaxHook.afterSwap`.** The audited hook had no
  sender-based branch at all. There is now a rate discount of up to 9,900 bps for two named
  addresses, one of which has since been shown exploitable through the other
  (`AUDIT_TAX_HOOK_ANTISNIPE.md` F-6, 90x, closed) — by the client's own audit round, not by
  this program's.
- **`ArgusV4HookedPortal.unlockCallback` as a PoolManager-facing surface.** §A.6. C-7 was
  argued and instrumented for the hook. Nothing of that shape exists for the Portal: no ABI
  pin, no probe that the Portal reaches the PoolManager only from `launch()`.
- **The library as a deploy-time dependency.** A seventh on-chain contract the runbook does not
  name, whose address forge chooses at broadcast time, and the only address the deployment
  produces that the script does not check, assert, read back or log.
- **`INTENDED_DEV_BUY_MAX_BPS = 2_000`** — the deploy script says in its own source that this
  number has not been reviewed for the hooked line.
- **The anti-snipe schedule itself.** `a60bf78` and `f8c74e3` were audited by
  `AUDIT_TAX_HOOK_ANTISNIPE.md`, which is the client's round, not ours. F-5 is recorded there
  as informational-and-kept.

### The three things that bound how much any of that can cost

1. **450 bytes of EIP-170 headroom** on `ArgusV4HookedPortal`. Anything added to it now has to
   fit in 1.8% of the limit, after the dev-buy logic has already been moved out to a library.
2. **`make verify` has not run a test since the dev buy landed.** It aborts at census on a pin
   of 41 against 42, and the 42nd path is the dev buy's own.
3. **`MS5` is the one live-and-unkilled mutant on this line**, and it guards the parked-payout
   accounting.

---

## REPRODUCE

```bash
git checkout fix/rebase-onto-devbuy-seam        # 7230213
export ARC_RPC_URL=https://rpc.arc-scan.org
cd contracts-ark

forge build                                                   # exit 0 — the union compiles
forge test --no-match-path 'test/fork/*'                      # 579 / 0
forge test --match-path 'test/fork/*' -j 4                    # 885 / 0
make verify                                                   # exit 2 at census (§B.4)
node tools/hooked-line/prove-hooked-mutants.mjs               # 70/71 (§B.5)
node tools/hook-salt-miner/prove-hook-salt-miner.mjs          # PROVER PASSED (§B.3)
bash tools/hooked-splitter/audit-frozen-bytecode.sh           # 10/10 at its pin
FROZEN_BASE_REF=637207a bash tools/hooked-splitter/audit-frozen-bytecode.sh   # 9/10 (§B.6)
bash tools/hooked-splitter/prove-q2-numerator.sh              # exit 2, INCONCLUSIVE (§B.4)
forge test --match-path 'test/fork/ArgusV4HookedMeasure.t.sol' \
           --match-test 'test_MEASURE_1a|test_MEASURE_2' -vv  # sizes + launch gas (§A.5)

# Part A's audited side:
git worktree add --detach /tmp/wt-audited 5b784c0
ln -s "$PWD/lib" /tmp/wt-audited/contracts-ark/lib
(cd /tmp/wt-audited/contracts-ark && forge build --skip test --skip script)
# then diff methodIdentifiers and deployedBytecode between the two out/ trees,
# stripping the CBOR trailer before comparing executable code (§A.1).
```

**Verify any failure twice before believing it.** Check for `gas: 0`, `cf-ray` and
`edge_rate_limited` first, and re-run a denied suite at `--threads 2`. And **commit before
reading a mutation harness's final score** — `prove-hook-salt-miner.mjs` rewrites a tracked
fixture on every run, and `prove-deploy-mutants.mjs` counts that as a failed case (§B.3).
