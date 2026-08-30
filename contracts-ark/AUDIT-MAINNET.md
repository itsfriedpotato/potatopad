# AUDIT-MAINNET.md

Mainnet-readiness audit of `contracts-ark/src/` and `script/DeployArk.s.sol`.
Reviewed 2026-08-29 against branch `arc-chain`, commit tree as it stood at the time
of writing. `forge test` reproduced 323 passing, 0 failed, 0 skipped (254 unit,
69 fork at `FORK_BLOCK = 18_050_000`).

Nothing was changed. Nothing was broadcast. Two read-only `eth_call`s were made
against Arc mainnet and are labelled where used.

---

## Verdict

**The five contracts are ready with caveats. The deployment surface is not ready.**
`ArkTaxToken`, `ArkTaxProcessor`, `ArkDividendTracker`, `ArkPortal` and
`ArkFeeLocker` are coherent, defensively written, and covered by a test matrix
that exercises both token orderings end to end against real Uniswap v3 on a
pinned Arc fork. I found no way to steal the LP, drain a processor, mint a share,
double-claim a dividend, or reach either swap callback from outside its own swap.
What is not ready is everything between the compiled contracts and a live launch:
there is no script that deploys `ArkPortal` or `ArkFeeLocker` at all, the only
script in the repo builds a materially weaker, locker-less token and grants the
deploying EOA a permanent tax exemption, the README still describes the Portal
and the locker as unbuilt, and none of the four permissionless cranks the
economics depend on has a keeper. A deployer who follows this repo's own written
instructions to mainnet today ships the wrong product. Fix the deploy surface,
then the contracts are launchable.

---

## Findings

Ranked by what a mainnet launch would actually suffer. Severity is about
consequence at launch, not about how hard the bug was to find.

---

### 1. HIGH: there is no deployment path for the product

`script/` contains exactly one file. `DeployArk.s.sol` deploys three
implementations (`:141-143`) and never `ArkFeeLocker`. It never deploys
`ArkPortal`. `ArkPortal`'s constructor (`src/ArkPortal.sol:246-283`) requires four
implementation addresses, a treasury, and three bps parameters
(`arkFeeBps`, `lockerTreasuryBps`, `devBuyMaxBps`), all immutable and unchangeable
after deployment. Nothing in the repository supplies them, chooses them, or
records what they should be.

**Failure scenario.** The user asks "can I deploy this to mainnet", follows
`README.md:201-263`, and runs `forge script script/DeployArk.s.sol --broadcast`.
They get a launch with:

- no `ArkFeeLocker` anywhere, and the LP position minted to their own EOA
  (`:315-343`, `recipient: provider`), fully withdrawable via
  `decreaseLiquidity` at any time;
- `portal: p.deployer` (`:172`), an EOA rather than a contract;
- the deployer permanently tax-exempt (finding 2);
- no `ArkPortal.launches()` record, so nothing on chain associates the token with
  a locker, because there is no locker.

Every guarantee `ArkFeeLocker.sol:15-26` is written to make ("no `withdraw`, no
`rescue`, no `sweep`, no owner at all... the principal cannot leave") is absent
from the launch, and the token looks identical to a locked one from the outside.

**Evidence this is the live plan, not a hypothetical.** `broadcast/DeployArk.s.sol/5042/`
holds three completed mainnet broadcasts (chain 5042), each creating an
`ArkTaxToken` clone, creating and pricing a pool, calling `setMainPool` and
`graduate`, and ending at the two deferred approvals. Reading those pools live
today: `0xec04445c...` has liquidity `63245553203367586`, `0x3dbbaf5e...` and
`0xd747f1f5...` have liquidity `0`. So at least one graduated, tradeable Ark
token already exists on Arc mainnet with no locker, and two more exist as
graduated tokens on empty pools. (The LP for the funded one is presumed to sit in
the deployer's EOA because the script mints with `recipient: provider`; that was
not verified against `ownerOf`, since the mint was a deferred `cast send` and its
tokenId is not in the broadcast record.)

`tools/deploy-ark-token.mjs`, added while this audit was in progress, states the
same gap independently and more bluntly than the README does: "`ArkPortal`, which
has never been deployed" (`:234`) and "no locker on this path: `ArkFeeLocker`
exists in `src/` but only `ArkPortal` mints into it, and `ArkPortal` has never
been deployed" (`:931-932`). It also affirms that `script/DeployArk.s.sol` "is the
launcher and stays the launcher" (`:14-15`). So the gap is known to whoever is
writing that tool; it is not closed by it.

**What a deployer must do by hand:** see the pre-flight checklist below. There is
no shortcut; a `DeployArkPortal.s.sol` has to be written, and its fork test has
to assert the position lands in the locker.

---

### 2. HIGH: `DeployArk` grants the deploying EOA a permanent, unremovable tax exemption

`script/DeployArk.s.sol:160-162` puts `p.deployer` into `extraExempt`, and `:172`
sets `portal: p.deployer`, which `ArkTaxToken.initialize` also exempts
(`src/ArkTaxToken.sol:208`). Two independent routes to the same flag. `InitParams.extraExempt`
is documented as "Fixed forever here: there is deliberately no setter, so an
exemption can never be handed out, or revoked, after launch"
(`src/ArkTaxToken.sol:44-48`), and that is accurate: `isExempt` has no writer
outside `initialize`.

The stated justification is real. Without the exemption, the NPM seeding call is
`transferFrom(deployer -> pool)`, `to == mainPool`, so `_update` takes the SELL
branch (`src/ArkTaxToken.sol:326-354`) and the seed pays the sell surcharge. But
the exemption is permanent and it is attached to a *trading-capable EOA*, not to
a contract that cannot trade afterwards. `ArkPortal` gets this right: it exempts
itself, a contract with no path to a discretionary swap after `launch()` returns.

**Failure scenario.** The Ark's own token launches. The deployer address buys and
sells against the pool for the life of the token at 0% buy tax and 0% sell
surcharge, while every other holder pays the advertised 5/5. It is publicly
readable (`isExempt(deployer)`), permanent, and there is no owner function that
can revoke it. On a token being marketed as fair, this is the finding that gets
screenshotted.

---

### 3. HIGH: the repo's own documentation describes a system state that no longer exists

Four places assert that the Portal and the locker are unbuilt:

- `script/DeployArk.s.sol:25-29`: "This stands in for ArkPortal, which is
  milestone 3 and does not exist yet."
- `script/DeployArk.s.sol:374-375`, printed by `_report` on every run: "The LP
  position is held by the deployer. There is no locker yet; that arrives with the
  Portal in milestone 3."
- `README.md:261-263`: "**There is no locker yet.** The LP position is minted to
  the deployer, because the locker arrives with the Portal in milestone 3."
- `README.md:477-483` (§Scope): "Milestones 1 and 2 only... Portal and
  bonding-curve integration (3), the trigger bot (4), deployment (5) and the live
  frontend (6) are not here yet."

`src/ArkPortal.sol` is 929 lines with 8 fork tests and a 1,259-line unit suite.
`src/ArkFeeLocker.sol` is 498 lines with a 999-line unit suite including a
three-way ABI-enumeration lock on its external surface. Both are built, both pass.

This is the exact failure class the README itself names at `:318-392` ("a
confident explanation attached to something nobody has re-verified since the
explanation was written"), applied to the deployment story rather than to a
revert guard.

**Failure scenario.** The next reader, human or agent, opens §Scope, concludes
the locked-LP product does not exist, and either (a) uses the unlocked path
because it is the only one documented, which is finding 1, or (b) rebuilds
`ArkPortal` from the spec. `_report`'s line is the worse of the four, because it
prints at the end of a successful mainnet broadcast, exactly when a deployer is
looking for confirmation that the launch is what they wanted.

---

### 4. MEDIUM: nothing cranks the protocol

The entire economic pipeline is permissionless-crank by design:
`ArkTaxToken.swapBack()`, `ArkTaxProcessor.dispatch()`,
`ArkFeeLocker.collect()`, `ArkDividendTracker.distributeDividend()`. Nothing in
`src/`, `script/` or `tools/` calls any of them, including the two tools added
during this audit (see the method note): `tools/deploy-ark-token.mjs` is a
pre-flight and hand-off in front of `DeployArk`, and `tools/supply-buy.mjs` prices
a multi-wallet buy campaign. `tools/watch.mjs` reads `swapBackThreshold()`
(`:168`) and raises an alert when a token has been over threshold for
`swapBackOverdueSec` (`:43`); it never transacts. `README.md:405` and `:480`
assign the trigger bot to milestone 4.

Incentives do not cover the gap. The 0.5% swap-back bounty is worth about $0.05
at the $10 trigger (`src/types/ArkTypes.sol:43`, `:128`), which is profitable but
only for `swapBack`. `dispatch()`, `collect()` and `distributeDividend()` pay the
caller nothing at all, and `swapBack` already calls `dispatch()` itself
(`src/ArkTaxToken.sol:502`), so the only unpaid-and-uncalled functions are the two
that move LP fees and dividends to their owners.

**Failure scenario.** A launch goes live. Buy tax accrues as tokens inside the
token contract and is never sold. LP fees accrue inside the pool position and are
never collected, so neither creator nor treasury is ever paid the quote side and
the token side is never burned. Holders accrue nothing because
`ArkTaxProcessor.dispatch()` never deposits into the tracker. Everything is
recoverable the moment someone cranks, but until then the token behaves like a
plain token with an invisible tax sink, which is the failure mode already
recorded for the poor-mode keeper elsewhere in this monorepo.

---

### 5. MEDIUM: the `liquidity()` blind spot is structural to this protocol, not a third-party edge case, and the documented escape hatch does not cover its worst point

Three places name the same limitation and attribute it to the same cause:

- `src/ArkTaxToken.sol:541-547`: "A third-party concentrated position sitting on
  the current tick can make the cap look generous relative to what is available
  just past the tick boundary."
- `src/ArkTaxProcessor.sol:520-523`: same wording, opposite leg.
- `README.md:398-405`: "a third-party concentrated position sitting on the
  current tick... `swapBack(uint256 maxTokens)` closes the deadlock, because a
  caller can always pick a smaller slice."

On an Ark launch the dominant cause is not a third party. The curve is ONE
position with a hard boundary at `tickStart`: `[tickStart, MAX_USABLE_TICK]` when
the token is token0 and `[MIN_USABLE_TICK, tickStart]` when it is token1
(`src/ArkPortal.sol:502-503`). Every launch has that geometry by construction.
`_safeSellCap` (`src/ArkTaxToken.sol:631-640`) reads in-range `L` and knows
nothing about where the range ends. A cap-sized slice at the 5% impact budget
moves `sqrtP` by a factor of 1/1.05, roughly 975 ticks.

**Failure scenario (reachable).** After a large unwind the tick sits within ~975
ticks of `tickStart` and the tax pot is large relative to the pool. The
cap-sized slice crosses the boundary, liquidity goes to zero below it, the pool
partial-fills at the price limit, and `soldTokens != sellTokens` reverts
`SlippageFloorBreached` (`src/ArkTaxToken.sol:573-574`). The permissionless no-arg
`swapBack()` fails and keeps failing at that price. This is exactly the situation
the sized overload exists for, and per finding 4 nothing is watching for it.

**Three different reverts, which matters for the keeper.** Near the boundary the
call can fail three ways depending on pot size and price, and a keeper keyed on
only one of them silently does nothing in the other two:

| Revert | Where | When |
|---|---|---|
| `SlippageFloorBreached` | `:574` | the cap-sized slice crosses the boundary and partial-fills |
| `NothingToSwapBack` | `:551` | in-range liquidity is zero, so the cap is zero |
| `BelowSwapBackThreshold` | `:526-527` | `tickStart` is the lowest price the pool reaches, so the $10 trigger in tokens is at its highest there |

The third is the easy one to miss: it is not an error state at all in most
conditions, and near the floor it is the most likely of the three to fire, because
the same pot is worth the least there.

**Failure scenario (the guarantee that is false).** If in-range liquidity is
actually zero, `_safeSellCap` returns 0 at `:636`, `sellTokens` becomes 0 at
`:549-550`, and `_swapBack` reverts `NothingToSwapBack` at `:551` regardless of
`maxTokens`. So `README.md:402-403`'s "a caller can always pick a smaller slice"
is not true at that point, and neither is
`src/ArkTaxToken.sol:416`'s "A caller who can see the book picks a slice that
clears the floor." The mirror case on the burn side already admits this honestly:
`_clampAndQuote` reverts `PoolTooThinToBurn` (`src/ArkTaxProcessor.sol:502`), and
`burnSlice` cannot rescue it either.

**Honest bound on reachability.** I could not construct a trading-only path to
exactly zero in-range liquidity on a clean Ark launch. Every token in circulation
left the pool through a fee-charging swap, and the buy skim and sell surcharge
both retain tokens outside the pool, so a full unwind cannot return the tick to
`tickStart`. The near-boundary case is ordinary; the exact-boundary case needs
unusual third-party liquidity geometry. Value is never lost either way: it
recovers on the next buy.

**Why the green suite is not evidence here.** The fork suite deliberately steers
around this region. `test/fork/ArkPortalLifecycle.t.sol:93-100` states the
constraint ("Sell more than the buys brought in and the tick returns to
`tickStart`... `pool.liquidity()` reads zero, and `swapBack()` then fails with
`NothingToSwapBack`... Every sell below is a fraction of what was bought, and it
must stay that way"), and `:538-544` enforces it at the one sell site. The sized
overload is exercised only against `MockV3Pool` in
`test/unit/ArkTaxToken.t.sol:1209-1223`, using `setSwapLiquidity` to model a
*third-party* concentrated position, which is the case the boundary problem is
not. The burn-side thin-pool tests
(`test_Burn_ThinPoolIsSpentInSlicesInsteadOfDeadlocking`) prove nothing about it
either, because buying runs into the open end of the range and is genuinely safe.

---

### 6. MEDIUM: `DeployArk` exempts the position manager on a premise that `ArkPortal` correctly rejects

`script/DeployArk.s.sol:157-162`: "The deployer is the LP executor and the NPM
moves tokens on its behalf, so both must be untaxed or seeding the pool pays the
sell surcharge." `extraExempt[1] = NPM`.

`src/ArkPortal.sol:443-448` says the opposite, and is right: "The position manager
is deliberately NOT here: it is only ever the SPENDER of a `transferFrom`, never
the `from` or the `to`, so exempting it would change nothing while permanently
widening a list that has no setter."

`ArkTaxToken._update` (`:300-359`) branches on `from` and `to` only. It never
reads `msg.sender`. Uniswap's `PeripheryPayments.pay` calls
`safeTransferFrom(token, payer, recipient, value)` with `payer = deployer` and
`recipient = pool`, so the NPM is the spender and nothing else. The exemption
changes no behaviour and cannot be revoked.

Two comments in one repository make contradictory claims about the same
mechanism, and only one can be true. The inert one shipped into three mainnet
broadcasts.

**Failure scenario.** A maintainer reads DeployArk's justification, concludes
that `_update` consults the spender, and adds a router or aggregator to a future
`extraExempt` list "for the same reason". That one *would* be a real, permanent
exemption for a real trading party, and like this one it would have no setter.

---

### 7. MEDIUM: the sized `swapBack` overload is justified entirely by a controller that no longer exists

`src/ArkTaxToken.sol:418-429` gives two reasons for the overload not feeding back
into anything: "A caller-sized swap-back deliberately does NOT move the dynamic
threshold or the output-per-token EMA... Without it, anyone could churn the
controller for the price of gas: dust-sized calls return zero proceeds, read as a
weak market, and walk the threshold wherever the griefer wants inside its clamp."
`:570-572` repeats it: "A partial fill would otherwise feed a wrong
output-per-token observation into the EMA and move the threshold on bad data."
`test/utils/Fixtures.sol:395-396` repeats it a third time: "the tax accumulator,
the swap-back threshold and the EMA reference must be exactly as they were."

There is no dynamic threshold, no EMA, and no controller. `_thresholdTokens`
(`:686-698`) is a pure function of price, and the same file (`:670-685`) and
`README.md:415-422` both explain at length why the controller was removed.

**Failure scenario.** A maintainer reads the rationale for why the sized form
exists, goes looking for the controller it protects, finds nothing, and either
deletes the overload as vestigial, which removes the only mitigation finding 5
depends on, or re-adds the controller that the README spent a section explaining
why it removed. `test_trigger_hasNoHysteresis`
(`test/unit/ArkTaxToken.t.sol:1231-1243`) would catch the second and nothing
would catch the first.

---

### 8. MEDIUM: the Arc v3 factory owner is not renounced, and nothing in the system reads it

`src/interfaces/IUniswapV3.sol:15-19` declares `owner()` with the instruction:
"NOT renounced on Arc mainnet (owner `0x33f26c5d...`). Whoever holds it can call
`setFeeProtocol` and divert up to 25% of swap fees, which are creator and
treasury revenue. Read it, surface it, do not assume it is the zero address."

Grepping `src/`, `script/` and `test/`, `owner()` on the factory is never called
and `slot0().feeProtocol` is never read. Every `slot0()` destructure in the
codebase discards it (`src/ArkTaxToken.sol:520`, `:706`;
`src/ArkTaxProcessor.sol:500`; `src/ArkPortal.sol:509`, `:526`, `:764`, `:797`).
The instruction in the NatSpec is not carried out anywhere.

Verified live today by read-only `eth_call` against Arc mainnet:

- `IUniswapV3Factory(0xf0db...3918).owner()` returns
  `0x33f26c5d69E2c40956F22C6195B6A499cf4151E8`. Not renounced, as documented.
- `slot0()` on the reference 1% pool `0x0AE6...2Eea` returns `feeProtocol = 0`.
  No protocol fee is set today.

**Failure scenario.** The factory owner calls `setFeeProtocol(4, 4)` on an Ark
pool. From that block on, 25% of every swap fee is skimmed to the factory owner
before it reaches the locked position. `ArkFeeLocker.collect()` keeps working and
keeps splitting whatever it receives by `treasuryBps`, so nothing errors and
nothing logs; creator and treasury LP revenue simply drops a quarter and the only
way to notice is to compare volume against collections by hand.

This is not fixable in the contracts. It is a disclosure and monitoring item, and
the pre-flight below carries it.

---

### 9. LOW: `dispatch()` is documented as never reverting "for any reason" and is `nonReentrant`

`src/interfaces/IArkTaxProcessor.sol:96-97`: "NEVER REVERTS, for any reason. Safe
to call blind, on a loop, by a keeper that has not read `buckets()` first." The
implementation carries `nonReentrant` (`src/ArkTaxProcessor.sol:205`).

The docstring was strengthened to its absolute form precisely because the narrow
form invited a wrong inference (see the note at `:99-105` and README item 6 at
`:359-364`). The absolute form now overshoots in the other direction.

**Failure scenario.** A `creatorWallet` or `treasury` whose `receive()` tries to
be helpful by calling `dispatch()` gets `ReentrancyGuardReentrantCall` inside the
30k stipend; `_push` reads that as a failed push and parks the amount in
`claimable` (`:274-283`). The money is safe and recoverable, but a wallet that
thought it was cranking has silently converted every one of its own payouts into
a parked balance needing a second transaction. Same for a keeper contract that
calls `dispatch()` from inside one of its own callbacks.

---

### 10. LOW: a dev buy can land exactly on the bond tick, so `bond()` is callable in the launch block

`src/ArkPortal.sol:617-618`: "Bounded by the bond tick, so a dev buy can never
carry a launch past its own milestone in the transaction that created it." The
swap uses `limit = TickMath.getSqrtRatioAtTick(b.tickBond)` (`:619`).

Uniswap's swap loop, on reaching the price limit exactly, sets
`state.tick = getTickAtSqrtRatio(sqrtPriceLimitX96)`, which for a limit derived
from `getSqrtRatioAtTick(tickBond)` is `tickBond` itself. `_crossedBond`
(`:796-801`) tests `tick >= tickBond` for token0 and `tick <= tickBond` for
token1. Both are satisfied at equality. The word "past" is literally true, and
the guarantee a reader takes from it is not.

Reachable only with a tight bond target: the fraction of supply consumed moving
from `startFdv` to `bondFdv` is `1 - sqrt(startFdv/bondFdv)`, so a bond FDV about
2% above the start (the minimum a 200-tick spacing allows) needs about 1% of
supply, which fits under a `devBuyMaxBps` of 200. The lifecycle fork test uses
$2,500 -> $69,000 and 2%, where the fraction needed is 81% and the cap binds
first, so the suite never sees it.

**Failure scenario.** A creator sets `bondFdv = 1.03 * startFdv`, sends a dev buy
with the launch, and their token reports `curveProgressBps == 10000` and is
`bondable` in the same block it was created. `bond()` moves no funds
(`:705-721`), so the harm is entirely presentational: a UI shows a milestone that
was bought, not reached.

---

### 11. LOW: the `SeedFailed` tolerance is 0.1% of supply and its comment says "a few wei"

`src/ArkPortal.sol:578-585`:

```
if (b.liquidity == 0 || tokenUsed < supply - supply / 1000) revert SeedFailed();
uint256 residue = supply - tokenUsed;
if (residue != 0) IERC20(b.token).safeTransfer(ArkConstants.DEAD, residue);
```

The comment underneath explains the burn as "Rounding in the liquidity maths
leaves a few wei behind." The guard admits a thousand times more than that: on a
1e27 supply it accepts up to 1e24 wei, 900,000 tokens, silently burned to DEAD.
No test asserts the residue is small; grepping `test/unit/ArkPortal.t.sol` and
`test/fork/ArkPortalLaunch.t.sol` for `residue` or `SeedFailed` returns nothing.

**Failure scenario.** A future change to `_tickForFdv`, `_alignToSpacing`, or the
tick bounds leaves 0.09% of supply unconverted to liquidity. `SeedFailed` does
not fire, the launch succeeds, and the shortfall is burned with no event naming
it and no assertion catching it. Small in dollars at a $2,500 opening FDV, but
the guard is not measuring what its comment says it measures, so it will not warn
when the number grows.

---

### 12. LOW: three more stale claims

Grouped because each is one line and the failure mode is the same as findings 3
and 7: a confident sentence that outlived what it described.

- **`src/ArkTaxProcessor.sol:369-373`**: "Pre-graduation the buyback has to run
  through the Portal's curve (`buybackAndBurn`), which is milestone 3." There is
  no `buybackAndBurn` in `ArkPortal`, and there will not be: the Portal graduates
  the token inside `launch()` (`src/ArkPortal.sol:537`), so `mainPool` is always
  set by the time any processor exists and this branch is unreachable on the
  Portal path. A maintainer reading it will look for a function to call.

- **`test/utils/ArcPoolFixture.sol:190-197`**: "The project pins
  `evm_version = "shanghai"` on the stated grounds that TSTORE was unconfirmed on
  Arc; that premise no longer holds, and moving to `cancun` restores this path."
  `foundry.toml:19` is already `cancun`, with its own long comment explaining the
  move. The fixture describes a change as pending that has been made. Harmless
  today; it becomes wrong advice the moment someone acts on it.

- **`src/types/ArkTypes.sol:86-88`**: `PPM` is "Retained for callers that
  denominate in supply; the swap-back trigger no longer does." No caller in
  `src/` uses it. A retained constant with no user is a small thing, but it is
  the same shape.

---

### 13. LOW: the processor pays treasury and creator on a 30k stipend, the locker pays the same two roles on 100k

`src/ArkTaxProcessor.sol:275` pushes with `gas: ArkConstants.PAYOUT_GAS_STIPEND`
(30,000). `src/ArkFeeLocker.sol:76-92` deliberately uses its own
`PUSH_GAS_STIPEND` of 100,000 for the same two recipients, with a comment
explaining exactly why 30k is the wrong number here: "That constant is 30k
because the dividend tracker pays a BATCH of holders in a loop... Here there are
exactly two recipients, both named at launch, so generosity costs nothing per
call."

The reasoning in the locker applies verbatim to the processor: `dispatch()` also
pushes to exactly two named-at-launch addresses (`creatorWallet` and `treasury`),
not to a batch. The tracker's own batch loop is the only place the 30k figure is
actually load-bearing.

**Failure scenario.** The treasury is a splitter, a fallback-handler Safe, or a
4337 account whose `receive()` costs more than 30k. Every protocol-fee payout
from every processor clone parks in `claimable[treasury]` instead of arriving,
and someone must call `claim(treasury)` on each clone forever. Recoverable, and
`claimTo` exists (`:302-315`), but it is an operational tax nobody is watching for
and the `PayoutParked` event is the only signal.

---

### 14. LOW: `_grindSalt` liveness griefing is cheap on Arc

`src/ArkPortal.sol:814-829` tries up to `MAX_SALT_TRIES = 64` salts, rejecting any
predicted address that already has a 1% pool, then reverts `LaunchGriefed`. The
comment correctly frames this as liveness only, with the `slot0` read-back at
`:526-527` as the safety net.

Arc pricing makes the griefing side cheap, and the numbers here are measured
rather than assumed: the three completed mainnet broadcasts in
`broadcast/DeployArk.s.sol/5042/` each record `createPool` at 4,558,740 gas
(4,558,742 in one) with an effective gas price of 40 gwei. At $1 per 1e18 wei
that is $0.182 per pool creation, so squatting all 64 predicted addresses for one
`(creator, salt)` pair costs about $11.67.

**Failure scenario.** A griefer watches the mempool, sees `launch(p, meta, salt)`
from creator C, front-runs 64 pool creations at the predicted sequence, and C's
launch reverts `LaunchGriefed`. C changes `salt` and retries, and the griefer must
spend another $7.40. It is a nuisance rather than a block, because the salt is
mixed with `msg.sender` (`:819`) so no third party can pre-commit against a
creator they have not seen, but a UI should retry with a fresh salt automatically
rather than surfacing `LaunchGriefed` to the user.

---

### 15. INFORMATIONAL: `DeployArk._sqrtPriceX96For` keeps the Q192 form that `ArkPortal` moved away from

`script/DeployArk.s.sol:297-313` uses `Math.sqrt(Math.mulDiv(amount1, 1 << 192, amount0))`.
`src/ArkPortal.sol:880-896` uses the Q128 form and names the difference at
`:850-856`: "`mulDiv` REVERTS (an OZ panic, not our error) once the ratio passes
2**64."

The default seed (200M tokens against $100) computes to about 1.26e76, inside
uint256 with roughly a 10% margin. A legal env override crosses it: 1e27 seed
tokens (`ARK_SEED_TOKENS`) against $10 (`ARK_SEED_USDC`) gives a ratio of 1e20 and
`mulDiv` panics. `_preflight` (`:251-277`) checks the chain, the allocation, the
seed bounds, 1e12-cleanness and the deployer balance, but not this. The failure is
a bare `Panic(0x11)` from inside OpenZeppelin rather than one of the script's own
named `require`s, before broadcast, so nothing is lost. Noted because the
mismatch is documented in the Portal and not fixed or guarded here.

---

## What fork tests cannot prove

The fork harness is unusually honest about its own limits
(`test/utils/ArcPoolFixture.sol:56-124`), and this section is a mainnet-facing
restatement of that plus what I found on top.

**1. USDC cannot move on a fork, so it is emulated.** Arc's USDC mutating paths
are node precompiles at `0x1800...0000-0005` whose on-chain code is the single
byte `0xef`. revm cannot execute them. `ArcNativeUsdcShim`
(`test/utils/Fixtures.sol:53-86`) stands in for the balance precompile and
`ArcBlocklistShim` for the contract-level blocklist. Every swap, every LP mint and
every quote payout in all 69 fork tests runs through that shim. The pool bytecode,
the factory, the NPM, both routers and Permit2 are real; the asset movement under
them is not. A production defect in how `0x3600.transfer` behaves at a boundary
the shim does not model would not show up.

**2. Arc's node-level blocklist on native transfers is not emulated at all**, and
cannot be. Every payout in this system is a native `.call{value:}`:
`ArkDividendTracker._withdrawFor` (`:506`), `claim` (`:422`), `claimTo` (`:455`);
`ArkTaxProcessor._push` (`:275`), `claim` (`:328`), `claimTo` (`:311`);
`ArkFeeLocker._push` (`:369`), `claim` (`:447`); the swap-back bounty
(`src/ArkTaxToken.sol:473`); and the dev-buy refund (`src/ArkPortal.sol:677`). All
of them are governed by the node-level list. `NativeRejector` proves the
park-do-not-revert branch executes; it proves nothing about the blocklist itself.
The one consequence with no mitigation is already recorded honestly at
`README.md:457-473`: a blocklisted *processor* address seals the tax pot
permanently, because `_swapBack` pushes to it unconditionally
(`src/ArkTaxToken.sol:480`) and there is no sweep.

**3. `vm.deal` is not journaled, so a reverted frame does not undo a USDC move.**
`ArcPoolFixture:111-124` documents this and routes failing swaps through
`callAndRollBack`. It is a real hazard for anyone adding tests: a swap expected to
fail leaves the pool's USDC balance moved and its token balance rolled back, and
every later assertion in that function is measuring an inconsistent pool.

**4. Gas is not the chain's gas.** The 200k `SHARE_SYNC_GAS` cap
(`src/ArkTaxToken.sol:85`), the 30k `PAYOUT_GAS_STIPEND`, the 100k
`PUSH_GAS_STIPEND` and the `MAX_BATCH = 200` sizing
(`src/ArkDividendTracker.sol:41-47`) are all measured under revm at `cancun`. Arc's
real node may price the precompile-backed USDC paths differently, and every one of
these caps fails *silently* when undersized: the `setShare` try/catch swallows the
out-of-gas (`:390-395`), the pushes park, the batch skips. A first mainnet launch
should measure a real `swapBack` + `dispatch` + `distributeDividend` cycle before
sizing a keeper's batches at 200.

**5. The near-boundary and zero-liquidity swapBack states are excluded by
construction.** See finding 5. `test/fork/ArkPortalLifecycle.t.sol:93-100` states
the exclusion in writing. Nothing on a fork or on mainnet has ever executed a
`swapBack` with the tick close to `tickStart`.

**6. Factory-owner behaviour.** The fork is pinned at block 18,050,000 where
`feeProtocol` is 0. A future `setFeeProtocol` on an Ark pool (finding 8) is
outside anything the suite can observe.

**7. `ArkPortal`'s launch transaction size against a real block limit.** The fork
tests in `test/fork/ArkPortalLaunch.t.sol` report 6.47M to 6.68M gas for a whole
test body, most of which is one `launch()` call: four clone deployments, a pool
creation, an NPM mint and optionally a dev-buy swap. That is a single transaction
and nothing in the repo asserts it fits Arc's block gas limit under real
conditions, or that Arc does not require a large-block flag for a transaction of
that size the way other chains in this monorepo do. Measure the real figure and
confirm it lands before promising launches to third parties.

**8. Third-party liquidity.** Every fork test is the only LP in its pool. The
protocol's price-impact caps, its slippage floor, and the `bond()` tick check all
behave differently once outside positions exist around the curve, and none of that
is exercised.

---

## What is solid, and why it is worth saying

So the pre-flight below is read as targeted rather than as blanket doubt.

- **The pool read-back is a genuine independent oracle.**
  `src/ArkPortal.sol:526-527` asserts `got == sqrtStart && gotTick == tickStart`
  after initialization. The tick on the right side is computed by real Uniswap
  `TickMath` inside the deployed pool from a price the repo's own vendored
  `TickMath` produced. It is the one check in the system that is not
  self-consistent-only, and it is what makes the single-sided claim
  (`NotSingleSided`, `:577`) mean something. Do not remove it.
- **Both token orderings are exercised end to end**, not just in a unit branch:
  `test_lifecycle_tokenIsToken0` / `_tokenIsToken1`,
  `test_launchCostsTheCreatorZeroQuote_*`,
  `test_thePositionCannotBeMovedOutOfTheLocker_*`, plus the
  `deployMockTokenBelowUsdc` nonce grind. Given that roughly one token in five
  sorts below `0x3600`, this is the right thing to have paid for.
- **The locker's external surface is frozen three independent ways**
  (`test/unit/ArkFeeLocker.t.sol:874-987`): exact signature set equality, a
  forbidden-substring net including `isValidSignature`, and an ABI walk asserting
  15 functions, 1 `receive`, 0 `fallback`. Adding an escape hatch fails a test
  rather than depending on a reviewer.
- **Both swap callbacks are correctly authorised.** The token's and the Portal's
  use a set-and-clear expected-pool flag; the processor's relies on the pool only
  ever calling back the address that called `swap`, which holds, plus the
  one-shot `mainPool` invariant it names at `src/ArkTaxProcessor.sol:462-465`.
  I found no route to either from outside its own swap.
- **The sell-tax leak, the max-sell hole and the absence of anti-snipe are
  documented at the point of enforcement and tested**
  (`src/ArkTaxToken.sol:326-354`, `:361-365`;
  `test/unit/ArkTaxToken.t.sol:617`, `:653`, `:668`). They are accepted design
  positions, not defects, and they are recorded below as things a deployer must
  understand rather than as findings.
- **No `msg.value` reaches a router anywhere.** Every quote payment to a pool is
  an `IERC20(0x3600).safeTransfer` from inside a callback
  (`src/ArkPortal.sol:700`, `src/ArkTaxProcessor.sol:483`) or a plain internal
  balance move (`src/ArkTaxToken.sol:619`). `refundETH`, `unwrapWETH9` and
  `WETH9()` are never touched. The Arc trap that kills most ports of this code is
  not present.

---

## Pre-flight checklist for the deployer

Ordered. Items 1 to 6 are blockers for launching the product; 7 onward are things
to decide, disclose or watch.

**1. Decide which artifact you are launching.** "The Ark's own token via
`DeployArk`" and "the Ark launchpad via `ArkPortal`" are two different products
with two different guarantee sets. The repo currently documents only the first and
implements both. Pick one before writing any script.

**2. If you are launching the Portal: write `script/DeployArkPortal.s.sol`.** It
must deploy four implementations (`ArkTaxToken`, `ArkTaxProcessor`,
`ArkDividendTracker`, `ArkFeeLocker`), then `ArkPortal` with all ten constructor
arguments. Choose and record, because none can ever be changed:

| Parameter | What it fixes forever |
|---|---|
| `treasury_` | receives the tax protocol fee AND the locker's share of LP fees |
| `arkFeeBps_` | protocol cut of the tax stream, max 1000 |
| `lockerTreasuryBps_` | protocol cut of the LP fee quote side, 0 to 10000 |
| `devBuyMaxBps_` | ceiling on a launch's dev buy, `10000` disables |

The constructor already checks `feeAmountTickSpacing(10000) == 200` on the live
factory (`:271`), so a wrong factory fails at deployment rather than at the first
launch. Add a fork test that runs the script and asserts the position NFT is owned
by an `ArkFeeLocker` clone. Nothing in the current suite covers the deploy script
for the Portal, because there is no deploy script for the Portal.

**3. Confirm the treasury can receive on a 30,000 gas stipend.** Send it a value
transfer with `gas: 30000` on a testnet or measure its `receive()` first. If it
cannot, every processor payout parks (finding 13) and you own a permanent
`claim()` chore. `ArkFeeLocker` will pay it on 100k, so the two revenue streams
can behave differently for the same address.

**4. Confirm the treasury and every `creatorWallet` are not blocklisted, and
understand that the processor address itself must never be.** A blocklisted
processor seals the tax pot permanently with no recovery (`README.md:457-473`).
Parked payouts to treasury or creator are recoverable through `claimTo`; a
blocklisted processor is not.

**5. Build or commission the keeper before launch, not after** (finding 4). At
minimum: `swapBack()` when `accumulatedTax() >= swapBackThreshold()`, with a
fallback to `swapBack(maxTokens, minOut)` on `SlippageFloorBreached`, and an
alert rather than a retry on `NothingToSwapBack` and on a `BelowSwapBackThreshold`
that persists while the pot is materially large, since near the curve floor all
three fire and only the first is fixable by resizing (finding 5); `collect()` on
the locker on a schedule; `distributeDividend()` in batches sized from measured
mainnet gas, not from `MAX_BATCH`. `tools/watch.mjs` already computes the first
trigger and only needs a sender.

**6. Correct the four stale documentation sites before anyone else reads them**
(finding 3): `README.md` §Scope, `README.md:261-263`, `DeployArk`'s header, and
`_report`'s printed line. This is the cheapest item on the list and the one most
likely to cause the expensive mistake.

**7. If you launch via `DeployArk` anyway, disclose three things up front:** the
LP is held by an EOA and is withdrawable at any time; the deploying address is
permanently exempt from both taxes (finding 2); and `portal` is that same EOA.
All three are readable on chain, so they will be found. Consider whether the
deployer exemption can be narrowed by seeding from a throwaway address that then
holds nothing.

**8. Audit the three existing mainnet artifacts before reusing any of them.**
`broadcast/DeployArk.s.sol/5042/` records three completed launches. Two of the
three pools currently hold zero liquidity while their tokens are graduated,
priced and tax-live, which means `swapBack()` on those tokens will revert and
their pools will accept a trade at a price nobody is defending. For the funded
one, read `ownerOf` on the position to confirm where the LP actually sits before
relying on any assumption about it. Then decide whether to seed, abandon, or
publicly mark all three as test instruments.

Two measured figures from those same broadcasts, useful for budgeting and both
higher than the README's estimate at `:257-259` ("a ~5M gas deploy at 25 gwei is
about 12 cents"): the full `DeployArk` sequence cost 11,000,175 gas across 15
transactions at an effective 40 gwei, about $0.44, and `createPool` alone was
4,558,740 gas, about $0.18. An `ArkPortal.launch()` bundles the clone deploys,
the pool creation, the pool initialize and the NPM mint into ONE transaction,
which is why item 7 in "what fork tests cannot prove" asks you to measure it.

**9. Record the factory-owner exposure and monitor it** (finding 8). Verified
today: owner `0x33f26c5d69E2c40956F22C6195B6A499cf4151E8`, `feeProtocol = 0` on
the reference pool. Add `slot0().feeProtocol != 0` to whatever alerting the
keeper grows, because there is no in-contract mitigation and no event on your side
if it changes.

**10. Understand what the sell tax actually collects.** It is a surcharge on the
seller's remaining balance, so a max-sell pays zero and any custody-routing
payer pays zero (`src/ArkTaxToken.sol:326-354`,
`test/unit/ArkTaxToken.t.sol:617`, `:653`). Splitting a position across addresses
and max-selling each is a one-transfer bypass costing a fraction of a cent on Arc.
Market the sell tax as leaky or do not market a number. The buy tax has no
equivalent hole: it is skimmed from the pool's output and collects on every path.

**11. Understand that there is no anti-snipe** (`src/ArkTaxToken.sol:361-365`,
`README.md:424-429`). At a $2,500 opening FDV, 30% of supply costs roughly $970 to
whoever lands first. `devBuyMaxBps` bounds only the creator's own in-transaction
buy and restricts nobody afterwards.

**12. Do not rehearse on anvil.** It is revm and cannot execute the `0xef`
precompiles, so it dies on the LP mint for reasons unrelated to your code
(`README.md:265-273`). `test/fork/DeployArkScript.t.sol` driving the script's own
code against real Arc state is the only rehearsal available, and it needs its
Portal equivalent written (item 2).

**13. Keep `ARC_RPC_URL` on `https://arc-mainnet-rpc.baracat.meme`.** It answered
every read made during this audit; one call returned an HTML body rather than JSON
and succeeded on retry, so any tooling must treat a response starting with `<` as
a failure and never as data. `https://rpc.arc-scan.org` rate-limits hard.

---

## Method note

**Scope boundary, stated rather than implied.** The tree moved under this audit.
`tools/deploy-ark-token.mjs` (51KB) and `tools/supply-buy.mjs` (57KB) did not
exist when the review started and were written by another agent during it. Both
were grepped for crank calls (`swapBack`, `dispatch`, `collect`,
`distributeDividend`) and for Portal or locker deployment, and neither contains
any; `deploy-ark-token.mjs` was additionally read in part, `supply-buy.mjs` only
at its header. Neither was audited, and neither is in scope. Findings 1 and 4 were
re-checked against both after they appeared. Everything else in this document
describes `src/`, `script/DeployArk.s.sol`, `test/`, `foundry.toml`, `Makefile`,
`README.md` and `broadcast/` as they stood at the end of the review.

I re-derived rather than re-ran the previous audit's checklist, per the brief.
The sweeps that produced findings 3, 6, 7 and 12 were: every guarantee-shaped
sentence in `src/` and `script/` checked against the body under it; every
`@dev`-declared error and revert checked for a matching `revert`; every named
sibling contract or function referenced in a comment checked for existence; and
every test assertion that could hold with the feature deleted read for its
subject. That last sweep found the suite clean apart from what is recorded in
finding 5 and 11: `assertTrue(true)` at `test/fork/ArcPool.t.sol:579` is a
deliberate marker on a console-logging test, the single `vm.skip` at `:303` is
gated on a runtime probe rather than a stale flag and does not fire under the
current `cancun` setting, and the `--skip` filters the README warns about are not
present in `Makefile` or `foundry.toml`. The seven bare `vm.expectRevert()` calls
in `ArkPortalLifecycle` (`:392` to `:474`) look weak and are not: each sits on an
external Uniswap NPM call whose revert string is not ours to pin, and each is
immediately followed by `_assertPositionStillLocked`, which asserts the positive
property rather than trusting the revert. That is the pattern the README's
"assert the positive" rule asks for, applied correctly. A sweep that finds
nothing is a result, and this one mostly did.
