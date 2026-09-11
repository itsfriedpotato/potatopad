# THE QUOTE ASSET IS THE GAS TOKEN AT TWO SCALES, AND THE LINE PAYS IN ONE AND ACCOUNTS IN THE OTHER

Measurement round for Portal #6's spec. No contract was changed, nothing was
deployed, nothing was sent. Branch `measure/portal6-quote-asset-surface` off
`origin/arc-chain` at `2a9f2ed` (2026-09-10 11:59 -0400). Arc mainnet 5042 read
live through `https://rpc.arc-scan.org` between head blocks **20,163,861** and
**20,164,735** on 2026-09-10 (15:50–16:17 UTC). Every number below names the
instrument that produced it. Where something could not be measured it says
"not measured", and that is a finding, not a gap.

Four parts, as briefed. The one-paragraph version of each:

1. **The line assumes its quote asset is the native currency at 18 decimals AND
   an ERC-20 at 6 decimals, one balance, 1e12 apart — and it reads one identity
   and pays the other at 7 code sites.** The Portal constructor refuses any
   other quote asset (`:1105`), the token implementation carries the same
   address as an immutable shared by every clone (`ArgusV4LaunchToken.sol:145`),
   and the hook's mined address depends on it (`:2459`). **Portal #5 cannot
   present a non-USDC quote to any of its three settable pointers, so every
   quote-asset guard is Portal code and forces #6.** The keeper carries **0**
   reads of any Portal's `quoteAsset()` and converts quote amounts at a
   hard-coded 6 decimals at 7 sites. It decodes **5 launch-struct shapes across
   3 kinds**; a per-launch quote asset is an eleventh word and a **sixth shape**.

2. **Of ten guard properties, four are checkable on chain at launch, three only
   off chain, and three are not checkable at all** — and every one of the
   checkable four is a check the Portal makes against an address the CALLER
   names, not a property the Portal can discover. Measured with positive and
   negative controls against the live v3 factory, the live v4 `StateView`, both
   position managers and the `0x3600` view itself.

3. **LP compounding on the hooked line has never delivered a single unit of
   principal.** 389 `distribute()` cranks over 23 launches, **0 `PrincipalDelivered`,
   0 `PrincipalAdded`, 288 `PrincipalParked`**. One launch in 23 allocates
   anything to liquidity (MOONG, 5%), and its bucket is structurally stuck: at 7
   ticks below the top of its single-sided range the quote share truncates to
   **0 bps** and `liquidityForAmounts` of `(0, tokens)` is 0, so 36,199 tokens
   have been parked and re-parked on **30 consecutive cranks**. The keeper's
   live plan has 7 `splitter-distribute` actions and **5 of them exist only to
   retry parked principal that cannot land.** A 24th launch (SEND, Portal #5,
   10% to liquidity) landed during the round in the regime where an add IS
   possible and has not been cranked. The keeper fix decoded the launches; it
   did not make compounding work. **NOT CLOSED.**

4. **Nothing migrates when a launch bonds, on either line.** The hooked latch is
   one storage bool and one event inside `afterSwap` (`ArgusV4TaxHook.sol:866-871`);
   the v3 latch is one bool and one event in `bond()` (`ArgusPortal.sol:822-830`),
   and both live v3 tokens were graduated in their launch transaction. **0 of 22
   bond-milestone launches have bonded** (closest is GARC, 7,047 ticks short);
   **both v3 launches have** (blocks 18,888,312 and 19,145,139, one log each,
   ~42k gas). A real migration touches the locker's no-decrease invariant, the
   hook's no-liquidity-permission mask, the token's frozen exemption set and the
   tracker's exclusion set; the last two are behind the immutable `tokenImpl`
   and force a new Portal.

---

## 0. INSTRUMENTS, AND THE CONTROLS THAT MAKE THEM WORTH BELIEVING

| what | how | control |
|---|---|---|
| Every launch on Portals #3, #4, #5 | batched `eth_call` (40 per batch), `launches(address)` decoded by returned width, then 22 reads per launch on hook, splitter, locker, token, `PositionManager`, `StateView` | Portal #3's hook REVERTS `bonded()`/`bondBound()` while answering `launchedAt()`; Portal #4's 22 all answer. Same script, same call, different contracts. |
| The line's whole event history | `eth_getLogs`, OR-array of 33 topic0s, **187 windows of 10,000 blocks from 18,298,472 to 20,164,673**, no address filter, 7,589 logs | the scan returns **2** v3 `Bonded(address,address,uint256)` and **0** hooked `Bonded(bytes32,int24)`. An instrument that finds the v3 latch can find the hooked one. |
| The keeper's own view | `node tools/keeper/keeper.mjs --json` at head 20,164,735, read-only (no `--send`), state file in scratch so the tree stayed clean | 8 pads classified, 25 launches, 76 rows, `problems: []`, exit 0 |
| On-chain guard probes | `cast call` against the live v3 factory, `StateView`, both position managers, and `0x3600` | each probe run once against a real thing and once against a random address; both answers recorded |
| Source enumeration | `grep -nE` over code lines with comment lines stripped, per file; the population the curated tables were drawn from | counts per file are in §1.7 |
| v3 bond receipts | `cast receipt --json` on both `Bonded` transactions | log count and emitter set per receipt |

Nothing here is transcribed from a document. Where a document was checked it is
named and the result is stated.

---

## 1. PART 1 — WHAT THE LINE ASSUMES ABOUT ITS QUOTE ASSET

### 1.0 START HERE: THREE IDENTITIES, AND WHERE THEY ARE ASSUMED TO BE ONE THING

On Arc the gas token is USDC and it is reachable two ways that are the SAME
balance (`src/libraries/ArgusUnits.sol:7-27`, and measured again this round:
the ARGUS v3 pool holds `43,171,171,785` at `balanceOf(0x3600)` and
`43,171,171,785,000,000,000,000` wei natively — exactly 1e12 apart):

* **N — native.** `msg.value`, `address(x).balance`, `to.call{value:}`. 18 decimals.
* **E — ERC-20.** `IERC20(0x3600).balanceOf/transfer/transferFrom/approve`. 6 decimals.
* **C — the coincidence.** A site that READS one identity and PAYS or RECONCILES
  in the other, or converts between them by the constant 1e12. These are the
  sites that are correct today only because N and E are one balance.

Under any quote asset that is not the native currency, **every C site is a
rewrite, every N site pays the wrong asset, and every E site survives.** So the
count that matters is C + N, not the grep count. Enumerated over the eight
hooked-line contracts plus the two libraries they delegatecall, with comment
lines excluded:

| file | line | identity | what it assumes | what happens if the quote is an arbitrary ERC-20 |
|---|---|---|---|---|
| `ArgusV4HookedPortal.sol` | `1597` | N | `launch` is `payable`; the creator's opening buy arrives as `msg.value` | the creator has no way to fund a dev buy in the quote asset at all; `launch` would need a `transferFrom` path |
| | `1636` | N | `quoteFloorNative18 = address(this).balance - msg.value` — the "consumed no quote" floor is a NATIVE balance | the floor measures the wrong asset; a launch that consumed quote passes check 3 of 3 |
| | `1679` | N→C | `if (msg.value != 0) devBuy(...)` — value present means "buy" | dead branch under a non-native quote |
| | `1684` | N | `address(this).balance < quoteFloorNative18` | same as `:1636` |
| | `2091`, `2121`, `2126` | E | `IERC20(quoteAsset).balanceOf` before/after the mint; `NotSingleSided` | survives; the comment at `:2123-2125` records WHY it is E and not N ("on Arc the quote asset IS the native balance, so `balance == 0` is an assertion any stranger can break") |
| `libraries/ArgusV4DevBuy.sol` | `92` | N | `nativeBefore = address(this).balance` | reconciles the wrong asset |
| | `95` | **C** | `offered6 = ArgusUnits.toUsdc6(msg.value)` — native wei ÷ 1e12 is the ERC-20 amount offered to the pool | the number handed to `PoolManager.swap` is `msg.value / 1e12` of an asset that was never received; under a non-native quote this is simply wrong by construction |
| | `101` | **C** | `balance + toNative18(reportedSpend6) == nativeBefore` — the venue's ERC-20 report is checked against a NATIVE delta | the identity that makes this equality hold is the 1e12 relation; otherwise `QuoteConsumed` on every dev buy |
| | `113-116` | **C** | `refund = msg.value - toNative18(reportedSpend6)`, paid by `call{value}` | refunds native for an ERC-20 spend |
| | `149-151` | E | `sync(quoteAsset)`, `safeTransfer(quoteAsset, poolManager, owed6)`, `settle()` with no value | survives — this is the ERC-20 settlement path and it is the one v4 expects |
| | `132-135` | E | the `PoolKey` is rebuilt from `(token, quoteAsset arg, POOL_FEE, TICK_SPACING, hook)` — **there is no launch context in `unlockCallback`; the quote asset is the Portal's immutable passed by value** (`ArgusV4HookedPortal.sol:2263`) | a per-launch quote asset has nowhere to enter this path without changing the `unlock` payload |
| `libraries/ArgusUnits.sol` | `34`, `37`, `42-71` | **C** | the library exists to convert between N and E at exactly 1e12; `USDC = 0x3600…`, `SCALE = 1e12` | every caller of `toUsdc6`/`toNative18` is a C site (5 callers in the hooked line: DevBuy `:95`, `:101`, `:113`; Splitter `:1836`, `:2088`) |
| `ArgusV4HookedSplitter.sol` | `803` | E | `IERC20(quoteAsset).balanceOf(this) - accountedQuote6` — revenue is an ERC-20 read | survives |
| | `1836` | **C** | `_pushQuote`: `to.call{value: ArgusUnits.toNative18(amountUsdc6), gas: 100_000}` — an amount ACCOUNTED in E is PAID in N | the treasury is paid the gas token out of a balance the splitter does not hold as quote: `call{value}` fails, parks to `claimableQuote6`, and `claim()` (below) fails the same way. **The treasury is never paid.** |
| | `1838`, `1842`, `1915`, `2090` | C | `Paid`/`PayFailed`/`Accrued`/`Claimed` name `quoteAsset` as the currency while the movement was native | indexers attribute a native movement to an ERC-20 address |
| | `2088` | **C** | `claim`: `account.call{value: ArgusUnits.toNative18(amountUsdc6)}` — the creator's entire quote payout is a NATIVE send | under a non-native quote the creator can never be paid; `TransferFailed` on every claim |
| | `2177` | N | `receive() external payable {}` — quote arrives natively from the locker's forward and from anybody | a non-native quote never arrives this way; the `receive()` becomes a way to strand the gas token |
| | `1506-1508` | E | `_resolve`: `sync`, `_transfer(currency, poolManager, owed)`, `settle()` | survives |
| | `1436-1450` | E | `_swap` measures balance deltas via `IERC20` | survives |
| | `1738`, `1795`, `1812` | E | approve / balance reads on `quoteAsset` | survives |
| | `503`, `518`, `521`, `547`, `611-612` | naming | `accountedQuote6`, `pendingPrincipalQuote6`, `claimableQuote6`, `Distributed(quoteUsdc6, …)` — every quote quantity is named at 6 decimals | the arithmetic is decimals-agnostic (`ArgusV4Liquidity.sol:28-32`); the NAMES, the ABI and every reader are not |
| `ArgusV4HookedLocker.sol` | `395`, `400`, `440-443` | E | harvest measured and forwarded as `IERC20(quoteAsset)`; the header at `:432-436` says the ERC-20 route was chosen so no recipient code runs | survives for a well-behaved ERC-20; a fee-on-transfer or blacklisting quote turns `Forwarded` into `ForwardFailed` and the fee sits in the locker until a later forward succeeds |
| | `129-135` | E | no `receive()`; relies on C-19 ("a `0x3600` credit does not invoke `receive()`") | survives for any ERC-20 |
| | `565`, `570` | E | `_pull` via `transferFrom`; residue is a balance read | survives; a fee-on-transfer quote makes the residue report exceed the receipt (the splitter's own A-1 note at `Splitter.sol:1714-1720` names exactly this) |
| `ArgusV4TaxHook.sol` | `959-965` | E | `PoolManager.take(unspecCurrency, splitter/treasury, fee)` inside the swap frame. The header at `:244-256` says a failing `take` is ALLOWED to revert the swap, and C-19/C-20 (`:72-79`) say this is safe because `take` of `0x3600` runs no recipient code | for a quote asset that can pause, blacklist the splitter or treasury, or run recipient hooks, **every sell (fee in quote) reverts and the pool is unsellable while buys still clear** — the exact "buyable, unsellable" shape `AUDIT_HOOK_PERMANENCE.md` calls unrecoverable |
| | `707-711` | E | exactly one leg of the bound key must equal `quoteAsset` | survives, per hook — but `quoteAsset` is a constructor arg (`:624`, `:668`), so it is in the init code and the mined address |
| | `900-902` | E | buy vs sell decided by which currency equals `quoteAsset` | survives |
| `ArgusV4LaunchToken.sol` | `145`, `222`, `324` | E | `quoteAsset` is an IMMUTABLE on the implementation; `RewardMode.QUOTE` trackers pay in it | every clone of one implementation pays rewards in the same asset; a per-launch quote needs a per-launch tracker asset, which the frozen `initialize` seam (`0xc4ee371e`) has no slot for |
| `ArgusV4RewardTracker.sol` | `354-359` | E | reads `decimals()` once, records it, **never scales by it** (P-2) | survives — this is the one contract on the line built to be decimals-agnostic |
| | `766-768` | **C** | `receive()` accepts native "ONLY when native is the payout asset", and the guard is `mode != QUOTE`, i.e. it assumes **quote ⇒ native** | under a non-native quote in `QUOTE` mode the tracker accepts native it can never pay out (`syncDeposit` reads `balanceOf(payoutAsset)`, `:511`), which is the stranding the comment says the guard exists to prevent |

**Count.** Sites whose correctness depends on N and E being one balance
(class C): **10** — DevBuy `:95`, `:101`, `:113-116`; Splitter `:1836`, `:2088`
plus the four event sites `:1838`, `:1842`, `:1915`, `:2090`; Tracker `:766`. Sites that treat the quote as native
with no ERC-20 read beside them (class N): **6** — Portal `:1597`, `:1636`,
`:1679`, `:1684`; DevBuy `:92`; Splitter `:2177`. Sites that treat the quote as
an ERC-20 and survive (class E): every other row above. **Under a non-USDC quote
asset there are two payout functions on the line and both pay the wrong asset:
`_pushQuote` and `claim`. There is no ERC-20 payout path for the quote leg
anywhere in the splitter.** The keeper's own doctrine file says the same in one
line: `tools/keeper/lib/lines.mjs:509-512` — "Same money on Arc, different SCALE,
and a 1e12 error in either direction is the one this tool exists to not make."

### 1.1 THE PORTAL: THE QUOTE IS PINNED, PER PORTAL, AND IT IS IN THE HOOK'S ADDRESS

Calibration items from the brief, re-read at HEAD (the brief's line numbers
predate the settable-pointer landing; both moved):

| brief said | at `2a9f2ed` | status |
|---|---|---|
| `quoteAsset` is a Portal constructor immutable (`:354`) | `src/ArgusV4HookedPortal.sol:521` (`address public immutable quoteAsset`), assigned `:1132` | confirmed, moved |
| …and is passed into the hook's constructor arguments (`:1631`) | `:2459`, fifth of nine `abi.encode`d arguments in `_hookInitCode`, which `hookInitCodeHash` (`:2389-2395`) hashes | confirmed, moved. **Consequence measured rather than named: the salt miner's Portal read is `hookInitCodeHash(address,uint16,uint16)` (`tools/hook-salt-miner/portal-reads.mjs:23,33`); a per-launch quote asset changes that signature and every pre-mined salt.** |
| `ArgusV4LaunchToken.quoteAsset` is an immutable on the IMPLEMENTATION | `src/ArgusV4LaunchToken.sol:145`, and the Portal cross-checks it at construction `:1111` | confirmed |
| `poolIdFor`, `predictToken`, `_grindSalt` are public and run before the launch is recorded | `poolIdFor` `:2369-2380` (public view, uses `quoteAsset`), `predictToken` `:2436-2442`, `_grindSalt` `:2502-2512` (calls `poolIdFor(predicted, hook)` at `:2510`); `_record` runs at `:1686` | confirmed. A per-launch quote asset has to reach `poolIdFor` as an argument, which changes a public signature `ark-web` and the keeper both call |
| the dev-buy library's `unlockCallback` has no launch context | `ArgusV4DevBuy.sol:123-135`: `unlockBody(data, poolManager, stateView, quoteAsset)` rebuilds the key from the Portal immutable; the payload is `(token, hook, offered6)` | confirmed |
| `ArgusV4HookedSplitter` scales creator payouts by a hard-coded 1e12 | `:1836` (treasury push) and `:2088` (creator claim), both through `ArgusUnits.toNative18` whose `SCALE` is `1e12` (`ArgusUnits.sol:37`) | confirmed; **two** sites, not one, and the creator's is the one with no fallback |

**And the largest one, which the brief did not list: the constructor refuses
every quote asset but one.** `src/ArgusV4HookedPortal.sol:1105`:

```solidity
if (quoteAsset_ != ArgusUnits.USDC) revert InvalidConfig();
```

F-3's own comment (`:1075-1104`) says why: a Portal constructed against an
18-decimal ERC-20 "DEPLOYS, LAUNCHES, and passes every post-condition this
contract makes of itself", and "a different quote asset does not produce a
different line; it produces a broken one. A genuine non-USDC line is a different
Portal." The deploy script pins the same constant at
`script/DeployArgusV4Hooked.s.sol:228` and asserts it three times
(`:948`, `:1022`, `:1024`). Read back live this round: Portal #3, #4 and #5 all
answer `quoteAsset() == 0x3600…0000`.

**So Portal #5 cannot reach a non-USDC quote asset by any argument, from any
caller, through any pointer.** That single line is what turns every guard in
§2 into a Portal-code question — see §2.3.

### 1.2 WHAT `startFdvUsdc6` AND `bondFdvUsdc6` ASSUME

`V4HookedLaunchParams.startFdvUsdc6` (`:41`) and `bondFdvUsdc6` (`:58`) are
"QUOTE-denominated in the 6-decimal USDC view". The arithmetic that consumes
them — `ArgusV4Curve.sqrtPriceX96FromFdv` (`libraries/ArgusV4Curve.sol:71-88`)
and `tickForFdv` (`:115-123`) — is a ratio of raw units and knows nothing about
decimals, which is why F-3 found the miswired Portal "opens at EXACTLY THE SAME
TICK". The assumption is therefore not in the math; it is in the **contract
between creator and Portal about what unit the number is in**, and in every
tool that builds it: `tools/launch.mjs:200,225` ("dollars … This is
`startFdvUsdc6`"), `tools/wallets.mjs:1224-1290` (five sites converting "USDC
per whole token" through `1e12`). Under an 18-decimal quote a creator typing
`2_500e6` opens at a valuation 1e12 too low, and nothing on chain complains.

### 1.3 THE HOOK: THE FEE IS SETTLED INSIDE THE SWAP, AND THAT IS SAFE FOR ONE ASSET

`ArgusV4TaxHook.sol:244-256` ("WHY A FAILING `take` IS ALLOWED TO BRICK THE
POOL") is a product decision made against a quote asset whose `transfer` runs no
recipient code and cannot be paused (C-19/C-20, `:72-79`). It is the one place
in the line where a hostile quote asset is not a lost fee but a **dead market**:
on an exact-input sell the fee currency is the quote (`:225-236`), so a quote
that reverts on transfer to the splitter reverts every sell while exact-input
buys (fee in the launched token) keep clearing. No guard the Portal could add at
launch changes what the quote asset does in a later block.

### 1.4 THE SPLITTER'S SETTLEMENT IS ERC-20 AND ITS PAYOUT IS NATIVE

The netting swap settles both legs through `sync`/`transfer`/`settle`
(`:1503-1512`) and would do so correctly for any ERC-20 quote. The two payout
paths (`:1832-1844`, `:2069-2099`) are native. `distribute()` therefore works
end to end on a non-native quote up to and including `_allocate`, and then pays
the treasury and creator nothing, forever, while emitting `Paid`/`Accrued`
naming the quote asset. This is the coincidence at its sharpest: the ACCOUNTING
half of the contract is asset-agnostic and the DELIVERY half is not.

### 1.5 THE TOKEN AND TRACKER: ONE IMMUTABLE SHARED BY EVERY CLONE

`ArgusV4LaunchToken.quoteAsset` (`:145`) is per-DEPLOYMENT by design (`:78-92`)
and `_wireRewards` (`:311-340`) makes it the payout asset of every
`RewardMode.QUOTE` tracker. The tracker itself is decimals-agnostic (`:354-359`,
P-2) and measures deposits by balance delta (`:490-499`), so it would pay
correctly in any ERC-20 — except that its `receive()` guard (`:766-768`) equates
`QUOTE` with native. A per-launch quote asset therefore needs the token's
`initialize` to carry it, and that seam is frozen at eight arguments
(`0xc4ee371e`, `:231-238`).

### 1.6 `tools/` — THE KEEPER NEVER ASKS WHAT THE QUOTE ASSET IS

Measured: `grep -c quoteAsset tools/keeper/lib/abi.mjs` → **0**;
`tools/keeper/lib/discover.mjs` → **0**. The keeper has no selector for it and
never reads it. What it does instead:

| file | line | assumes |
|---|---|---|
| `tools/keeper/lib/plan.mjs` | `37` | `const USDC = "0x3600…"` |
| | `104` | v3 orientation: `quoteIsToken0 = pool.token0() === USDC` |
| | `308`, `423`, `460`, `955`, `984` | every quote amount converted with `toNative18(x, 6)` — five hard-coded sixes |
| `tools/keeper/lib/holders.mjs` | `151` | `scale: … (payoutDecimals ?? 6)` — the tracker's `payoutDecimals()` is read when available; the fallback is 6 |
| `tools/keeper/lib/economics.mjs` | `49` | `USDC_SCALE = 1_000_000_000_000n` |
| | `425-433`, `613-620` | `collectDecision` compares `quoteValueNative18` against a gas cost in wei **as the same currency**; `usdc()` formats native18 "this is not a price" | 
| `tools/keeper/lib/broadcast.mjs` | `112`, `142` | `toNative18(quote6, 6)` at the send-time recheck |
| `tools/keeper/lib/lines.mjs` | `400`, `433`, `497` (`owedIsNative18`), `407`, `437`, `513-514` (`parkedSel`/`parkedIsQuote6`) | the scale of every parked and owed quantity is a LINE property, fixed in the table |
| `tools/keeper/keeper.mjs` | `650-691` | every printed value is labelled USDC |

The consequence under any non-USDC quote is not a display bug: the harvest-vs-gas
decision at `economics.mjs:425-433` is a comparison of two quantities in the
same unit, and that unit is "USDC, which is also gas". A quote asset that is not
the gas token needs a price before the keeper can decide anything.

Other tools, counted the same way (code lines only): `tools/launch.mjs` 4 sites
(`:345`, `:412`, `:415`, `:458` — the dev buy is `devBuy6 * USDC_SCALE` sent as
`value`); `tools/abi-bundle.mjs:343` hard-codes `quoteAsset: "0x3600…"` into the
published ABI bundle; `tools/hook-salt-miner/portal-reads.mjs:23,33` pins the
`hookInitCodeHash(address,uint16,uint16)` signature; `tools/arc-pad-census/hook-bytes.mjs:129-138`
READS `quoteAsset()` off the pad and rebuilds the hook init code from it — the
one tool that does it right. The v3-line and indexing tools, counted with the same regex over code
lines (`supply-buy.mjs` 70, `wallets.mjs` 54, `deploy-ark-token.mjs` 50,
`sweep.mjs` 35, `arc-tokens.mjs` 31, `checkup.mjs` 23, `cluster.mjs` 16,
`lp-add/remove/position/fees.mjs` 13/7/5/2, `launch.mjs` 9) are USDC-native
throughout; they are not on Portal #6's path and are counted here
so the population is stated, not so they are fixed. `ark-web/` is out of this
brief's scope (`src/` and `tools/`); for the record, **62** `.ts`/`.tsx` files
there match the same regex.

### 1.7 THE RAW POPULATION THE TABLES WERE DRAWN FROM

`grep -nE 'quoteAsset|ArgusUnits\.|msg\.value|call\{value|\.balance\b|receive\(\)|Usdc6|usdc6|Quote6|Native18|USDC|1e12|SCALE|decimals\(\)|payable'`
over code lines (comment lines stripped):

| file | hits |
|---|---|
| `ArgusV4HookedPortal.sol` | 30 |
| `ArgusV4HookedSplitter.sol` | 81 |
| `ArgusV4HookedLocker.sol` | 19 |
| `ArgusV4TaxHook.sol` | 7 |
| `ArgusV4LaunchToken.sol` | 7 |
| `ArgusV4RewardTracker.sol` | 3 |
| `libraries/ArgusV4DevBuy.sol` | 11 |
| `libraries/ArgusUnits.sol` | 12 |
| `libraries/ArgusV4Curve.sol` | 4 (all four are the `fdvUsdc6` parameter name; the math is unit-free) |
| `libraries/ArgusV4Liquidity.sol` | 0 |

174 hits; the curated tables above are the ones whose behaviour changes.

### 1.8 LAUNCH-STRUCT SHAPES: FIVE TODAY, SIX WITH A PER-LAUNCH QUOTE

`tools/keeper/lib/lines.mjs:228-351` (`SHAPES`), verified against the artifact
by `keeper.test.mjs` and against chain this round:

| kind | width | witnessed on chain | live pads at that width (this round) |
|---|---|---|---|
| `v3` | 10 | yes | `0x0F1C7Cb2` (1 launch), `0x31198FF0` (0), `0xBed9880A` (1) |
| `v4` (hookless) | 5 | **no** — never deployed | none |
| `v4hooked` | 8 | **no** — `0x056B278e` has `tokenCount() == 0` | `0x056B278e` |
| `v4hooked` | 9 | yes (JOAN) | `0x7A17Ab01`, `0xfA6d6aB9` |
| `v4hooked` | 10 | yes | `0xa36c443A` (22 launches), `0x07a688a0` (Portal #5, `LAUNCH_STRUCT_WORDS() == 10`; 0 launches at the first read, **1 by the end of the round** — `0x0a856EBD…` landed at block 20,164,976) |

**Five shapes, three kinds, and two of the five have never been decoded against
a real launch.** A per-launch quote asset is a field on `Launch`
(`ArgusV4HookedPortal.sol:600-616`), appended per the struct's own rule
(`:554-599`): width 11, a **sixth shape**, a new `SHAPE_FIELDS` entry
(`quoteAssetWord`), and — because the keeper currently has **no** per-launch
quote address at all — a change to every one of the seven `toNative18(x, 6)`
sites in §1.6 and to `collectDecision`'s unit. The keeper's `padKind`
discriminator (`discover.mjs:356-417`: `splitterImpl()` answers,
`lockerTreasuryBps()` reverts) does not change; the width does, and `padShape`
already refuses an unknown width rather than guessing (`lines.mjs:639-658`).

---

## 2. PART 2 — WHAT A GUARD WOULD HAVE TO CHECK, AND WHERE EACH CHECK CAN LIVE

### 2.1 THE THREE-WAY SPLIT, WITH THE PROBE THAT ESTABLISHED EACH ROW

Every "on chain" row below was probed against the live chain this round with a
positive and a negative control; every "off chain" row names what an indexer
or simulator could do that a contract cannot; every "not checkable" row says
why no instrument exists.

| property | at launch, on chain | off chain only | not checkable | evidence |
|---|---|---|---|---|
| **decimals** | ✅ `decimals()` — self-reported, may revert, may lie | — | the value's honesty | `0x3600` answers **6**; `ArgusV4RewardTracker.sol:354-359` already does this and treats a revert as `PayoutAssetUnreadable` |
| **the named pool exists** | ✅ v3: `factory.getPool(a, b, fee)`; v4: `StateView.getSlot0(poolId).sqrtPriceX96 != 0` — **given a key the CALLER names** (fee, spacing, and for v4 the hook) | — | which pool the creator MEANT | v3 `getPool(ARGUS, USDC, 10000)` → `0x6A3bAcAa…`; `getPool(0x…dEaD, USDC, 10000)` → `0x0`. v4 `getSlot0(JOAN)` → `133451641167898863492, -404058`; `getSlot0(random)` → `0, 0` |
| **the pool has depth** | ✅ v3 `liquidity()`, `balanceOf(pool)`; v4 `StateView.getLiquidity(poolId)` | depth OVER TIME | depth in the NEXT block | ARGUS v3 pool `liquidity() = 2,025,066,820,696,946,694`, 43,171 USDC; JOAN v4 `getLiquidity` matches the position's `1,575,037,795,897,358,225` exactly; ELIZABAO shows `getLiquidity == 0` with the same position because spot sits exactly on `tickStart` — **in-range liquidity is a function of the current tick, not of what is locked** |
| **the LP is locked, and by whom** | ✅ **half**: `ownerOf(positionId)` is readable; "locked" means "owner is a contract with no decrease path", which is only checkable against an ALLOWLIST of known lockers | bytecode inspection of an unknown owner | a locker that is "locked" until an owner-only function is called | v3 `NPM.ownerOf(6978)` → `0x52AeCd78…` (ARGUS's `ArgusFeeLocker`); v4 `POSM.ownerOf(181)` → `0x0C5A00Ac…` (CURVE's `ArgusV4HookedLocker`). Both are OUR lockers; a third-party locker is a name on a list, not a property of the NFT |
| **transfer returns `false` instead of reverting** | ✅ at RUNTIME — the line already handles it: `_transfer` at `Locker.sol:672-676` and `Splitter.sol:2141-2145` treat empty returndata as success and `false` as failure; `SafeERC20` in the Portal and DevBuy | — | — | but the HOOK's `take` goes through v4's `CurrencyLibrary`, which reverts on `false`; see §1.3 |
| **fee-on-transfer** | ⚠️ only by a PROBE TRANSFER, which needs quote the Portal does not hold (`:2543`: "never holds quote") and would have to be funded by the creator | ✅ simulate a transfer with `eth_call` and a state override | that the fee stays off later | the tracker already measures receipts by balance delta (`:490-499`); the locker's residue report assumes no tax (`Splitter.sol:1714-1720` names this as the A-1 precondition) |
| **rebasing / elastic balances** | ❌ a single-block read cannot see it | ⚠️ observe `totalSupply()`/`balanceOf` across blocks | the next rebase | every `accounted*` counter on the splitter (`:503-504`) is a balance the contract expects to be stable; a negative rebase underflows `distribute()`'s first line and bricks it with no owner |
| **blacklist / pause** | ⚠️ non-standard getters exist on some assets (`0x3600` answers `isBlacklisted(0x…dEaD) = false`, `paused() = false`); no standard | ✅ bytecode heuristics, event history | the FUTURE state, which is the one that matters (hook `:244-256`) | `tools/deploy-ark-token.mjs:697-704` already probes `isBlacklisted` on the deployer and says so when the answer is not a clean bool |
| **upgradeable quote asset** | ⚠️ EIP-1967 slot reads catch the standard proxies | ✅ bytecode analysis catches `DELEGATECALL` | non-standard proxies; and the upgrade itself | **the CURRENT quote asset is one of the non-standard kind: `0x3600` has 1,798 bytes of code, EMPTY EIP-1967 implementation and beacon slots (both read as zero this round), and one `DELEGATECALL` (`MEASURE_DEVBUY_LIBRARY_SHIPS.md:57`, where it was the opcode scanner's positive control).** The line already sits on an upgradeable quote asset the standard check cannot see |
| **honeypot (buy works, sell does not)** | ❌ a sell needs tokens the Portal does not hold; and `AUDIT_HOOK_PERMANENCE.md` measured that a size-gated or direction-gated hook "looks healthy to a probe trade" | ⚠️ simulate a round trip with `eth_call`; catches the crude shape only | the gated shape, by construction | this repo's own hook is the proof that a probe cannot decide it (`ArgusV4HookedLocker.sol:60-64`) |
| **the quote asset is the native currency at 1e12** | ✅ trivially: `quoteAsset == ArgusUnits.USDC` | — | — | this IS the check the Portal makes today (`:1105`) |

**Count: 4 checkable on chain at launch** (decimals, pool exists, pool depth,
owner-of-LP — each against a key or a list the caller supplies), **3 off chain
only** (fee-on-transfer, blacklist/pause heuristics, honeypot simulation),
**3 not checkable at all** (rebasing, future upgrade, gated honeypot). The
"transfer returns false" row is neither a launch check nor a guard; it is a
runtime tolerance the line already has everywhere except inside the hook.

**The finding underneath the table:** every on-chain check is a check of an
address the creator NAMES — a pool key, a position id, a locker on a list — and
none is a property the Portal can discover from the token alone. A guard is
therefore an allowlist or a registry, which is policy, which is an adapter; the
things that are properties of the token (its decimals, its transfer semantics)
are self-reports; and the things that decide whether a pairing is hostile
(what the asset does next block) are not checkable by anything.

### 2.2 WHAT THE LINE ALREADY TOLERATES, AND THE ONE PLACE IT CANNOT

The locker, the splitter and the tracker are written to survive a quote asset
that returns `false`, returns nothing, refuses a recipient, or taxes a transfer:
every push parks (`Splitter.sol:273-290`), every forward retries (`Locker.sol:412-418`),
every deposit is measured (`Tracker.sol:490-499`). **The hook is the exception
and it is the exception on purpose** (`ArgusV4TaxHook.sol:244-256`): a fee that
can be skipped is not non-dilutable, so a failing `take` reverts the swap. Under
an arbitrary quote asset that decision converts "the treasury got blacklisted"
into "nobody can sell". No launch-time guard reaches it; only the hook's code
does, and the hook's code is the blob behind `HOOK_STORE`.

### 2.3 THE ARCHITECTURE QUESTION: SWAPPABLE THROUGH #5'S POINTERS, OR PORTAL CODE

Portal #5's settable surface, read from `ArgusV4HookedPortal.sol:465-469` and
confirmed live on `0x07a688a0…` (`admin()` and `timelockDelay()` answer;
`0xa36c443A` reverts both, so #4 has no pointers at all):

| pointer | what it controls | first code it runs in a launch | can it see the quote asset? |
|---|---|---|---|
| `LOCKER_IMPL` | the locker clone for FUTURE launches | `initialize(posm, hook, splitter, quoteAsset)` at `_deployParts` step 3 (`:1716-1718`) | yes, as an argument |
| `SPLITTER_IMPL` | the splitter clone for FUTURE launches | `initialize(SplitterConfig)` at step 5 (`:1943-1961`) | yes, in the struct |
| `HOOK_STORE` | the hook creation code for FUTURE launches | the hook CONSTRUCTOR at step 2 (`:1974-2008`, `ArgusV4TaxHook.sol:619-673`) | yes, as constructor argument 5 |
| `tokenImpl` | **immutable** (`:494`) | — | carries its own copy as an immutable |

So three pointer-controlled contracts DO run before the launch is recorded and
DO receive the quote address. **A guard in any of them is reachable through
Portal #5 without a new Portal — for the one quote asset Portal #5 will ever
pass them.** `:1105` refuses every other address at construction, so a pointer
that refused a hostile quote asset on Portal #5 would be a guard with n = 0
reachable inputs. This is the whole of the answer:

* **Forces #6 (Portal code, because #5 cannot reach the input):** lifting the
  `ArgusUnits.USDC` pin; accepting a quote address per launch; carrying it in
  `Launch`; passing it to `poolIdFor`/`predictToken`/`_grindSalt`; funding the
  dev buy in an ERC-20 instead of `msg.value`; the two native payouts in the
  splitter (a pointer can swap the splitter, but only a Portal can hand it a
  quote that is not native). Every row in §1.0 marked N or C.
* **Could be an adapter behind a NEW pointer that #6 would have to add:** the
  allowlist/registry checks — is this pool key acceptable, is this LP owner a
  known locker, is this quote asset on the verified-RWA list. Portal #5 has no
  pointer that runs BEFORE `_deployParts`; the earliest pointer code runs after
  the splitter has already been cloned at a deterministic address (`:1710`).
  A policy pointer consulted at the top of `launch` is new Portal code by
  construction, and once it exists the policy behind it is swappable.
* **Could live behind #5's existing pointers today, for future launches, without
  a Portal change:** hook-side tolerance of a hostile quote (a `take` that parks
  instead of reverting — a product reversal, not a fix), locker-side and
  splitter-side handling of fee-on-transfer residues. All three are runtime
  behaviour, not launch-time guards, and all three are for the USDC line only.

---

## 3. PART 3 — LP COMPOUNDING: WHAT IT DOES, WHETHER IT WORKS, WHAT IS STUCK

### 3.1 WHAT IT DOES ON THE HOOKED LINE

The `liquidityBps` bucket (`V4HookedLaunchParams.liquidityBps`, `:74`) is
delivered as PRINCIPAL to the locked position — the client's ruling recorded at
`ArgusV4HookedSplitter.sol:256-270` — through exactly this path, on every
`distribute()`:

1. `_weights` (`:872-909`) splits the bucket between the two currencies by
   `ArgusV4Liquidity.quoteShareBps(spot, sqrtLower, sqrtUpper, quoteIsToken0)`
   and truncates the quote side to a `uint16` of basis points (`:901`).
2. `_allocate` (`:1581-1626`) pays the named buckets and returns the REMAINDER
   of each pot as the liquidity bucket — including all truncation dust
   (`:1563-1569`: "the liquidity bucket takes the remainder").
3. `_deliverPrincipal` (`:1721-1814`) sizes an add with
   `liquidityForAmounts(spot, lower, upper, amount0, amount1)`, which in range
   takes the **minimum** of the two sides (`ArgusV4Liquidity.sol:113-121`). If
   that is 0 it parks (`:1732-1735`); otherwise it approves the locker and calls
   `addLiquidity`.
4. `ArgusV4HookedLocker.addLiquidity` (`:544-576`) harvests first, pulls,
   `INCREASE_LIQUIDITY` + `CLOSE_CURRENCY` ×2, asserts the position did not
   shrink (`:615`), forwards the residue back.
5. The residue is `_park`ed (`:1816-1823`) and retried on the next crank —
   "the only way undelivered principal ever moves" (`:797-798`).

The keeper cranks it as the second stage of the hooked line
(`lines.mjs:515-520`, `plan.mjs:870-1014`), and plans a `principalOnly` crank
when nothing new arrived but principal is parked (`plan.mjs:961-990`).

### 3.2 WHETHER IT WORKS: IT HAS NEVER DELIVERED ANYTHING

Over the whole history of the hooked line, every emitter, every window:

| event | count | emitters |
|---|---|---|
| `Distributed` | **389** | 16 of 23 splitters |
| `Netted` | 136 | 16 |
| `NettingSwapFailed` | 0 | — |
| `PrincipalParked` | **288** | 7 splitters |
| `PrincipalDelivered` | **0** | — |
| `PrincipalAdded` (locker) | **0** | — |
| `PrincipalAddFailed` (locker) | 0 | — |

**Zero principal has ever reached a locked position.** `PrincipalAdded` is
emitted by `_increase` only when the position grew (`Locker.sol:617`), and
`PrincipalDelivered` only inside the `try` that succeeds (`Splitter.sol:1806`).
Neither has fired. Every one of the 23 positions still holds exactly the
liquidity `CurveOpened` recorded at launch — `1,575,037,795,897,358,225` on all
23, read off `PositionManager.getPositionLiquidity` this round and off the 23
`CurveOpened` logs; they agree to the unit.

### 3.3 WHY: n = 1, AND THE ONE INSTANCE IS STRUCTURALLY STUCK

Count the instances before reasoning about the mechanism: of the 23 launches on
the two live hooked Portals at the first read, **one** allocates anything to
liquidity — MOONG (`0xE8580313…`), `liquidityBps = 500`. The other 22 are `0`.
So over the whole history the log scan covers, the compounding feature has had
exactly one chance to run. (A 24th launch, SEND on Portal #5, landed during
the round with `liquidityBps = 1000` and has not been cranked; it is the
counter-instance at the end of this section.)

MOONG, read live at head 20,164,607:

```
tokenIsToken0      false           (quote is currency0; range is (MIN_USABLE, tickStart))
tickLower/Upper    -887200 / 405400
pool tick          405393          (7 ticks below the top of the range; in range)
sqrtP              50286060649320879004543001429038923915
sqrtUpperX96       50302388120867331857465247907496697271
quoteShareBps      3               ((sqrtB - p) * p / sqrtB against p - sqrtA: 324 ppm)
liqQuote           floor(500 * 3 / 10000) = 0
pendingPrincipal   quote6 = 0, token18 = 36,199,116,861,205,003,493,292
```

At 324 ppm quote share, the 5% bucket's quote weight truncates to **0 bps** in
`_weights` (`:901`), so the bucket is paid entirely in tokens; `_deliverPrincipal`
then computes `liquidityForAmounts(p, A, B, amount0 = 0, amount1 = tokens)`, the
in-range branch takes `min(l0(0), l1(tokens)) = 0` (`ArgusV4Liquidity.sol:115-118`),
and the tokens park (`Splitter.sol:1732-1735`). Measured on the log: MOONG's
splitter has cranked **30 times** (blocks 19,936,086 → 20,161,584); crank 1
netted 811,888 quote6 and parked 29,331 tokens; crank 4 netted 189,999 quote6
and the parked figure became 36,199 tokens; cranks 5 through 30 processed
`(0, 0, 0, 0)` and re-parked the same 36,199 tokens each time. **The smallest
`liquidityBps` that yields a non-zero quote weight at this spot is 3,334**, so
at any allocation a creator would actually choose, a launch whose price sits
near its opening tick cannot compound at all. The condition clears only once
the price has moved far enough into the range for `quoteShareBps` to reach
`10000 / liquidityBps`.

**The other 287 `PrincipalParked` events are dust from launches with
`liquidityBps == 0`:** JOAN (58 parks, 1–8 units of 6dp quote), BARC (56, 1 unit),
`5042` (50, 1–3), ROOM (40, 1), LOCK (26, 1–15), ARCADIA (28, 1–4). That is the
remainder rule at `:1563-1569` sending truncation dust to a bucket the creator
set to zero, then `_deliverPrincipal(dust, 0)` computing `min(l0(dust), l1(0)) = 0`
and parking it. Harmless in value — the largest parked quote balance on the
line is 15 units, $0.000015 — and it is retried on every crank forever.

**The counter-instance, read at head 20,166,382 so the mechanism is bounded
from both sides.** SEND (`0x0a856EBD…`, Portal #5, launched at block
20,164,976, `liquidityBps = 1000`, `tokenIsToken0 = true`, range
`(-405400, 887200)`) has already been bought 427 ticks into its range
(`tick = -404,973`). At that spot `quoteShareBps = 207` (20,710 ppm), so
`liqQuote = floor(1000 × 207 / 10000) = 20` bps — **non-zero**, which means the
netting will hold back quote for the bucket and `liquidityForAmounts` gets a
non-zero `amount0`. Its splitter holds 3,805,910 quote6 and 2.98e24 tokens
unaccounted and has never been cranked (`Distributed` count 0,
`pendingPrincipal` 0/0). **Whether `PrincipalDelivered` fires for the first
time on this line is what SEND's first `distribute()` will show; it is not
predicted here.** What the pair establishes is the shape of the condition: the
bucket can land only once `quoteShareBps ≥ 10000 / liquidityBps`, i.e. once the
price has moved far enough off the opening tick, and MOONG at 7 ticks is on the
wrong side of that line while SEND at 427 ticks is on the right side of it.

### 3.4 WHAT THE KEEPER DOES ABOUT IT TODAY

`keeper.mjs --json` at head 20,164,735: 8 pads, 26 launch rows (23 hooked
read directly in §3.2, the Portal #5 launch that landed at block 20,164,976
between the first read and the keeper run, and 2 v3), **76 action rows,
0 problems, 9 would act** — 2 `collect` (GARC at 759× gas, POTATO at 556×) and
7 `splitter-distribute`. Of the 7: GARC and POTATO carry revenue; **5 are
`principalOnly`** — `5042` (3 units), BARC (1), ROOM (1), ARCADIA (4) and MOONG
(0 quote, 36,199 tokens), each with the keeper's own text "parked from a
liquidity add that failed earlier, and re-running `distribute()` is the only
thing that ever moves them." Every one of those five cranks will park the same
amount again for the reason in §3.3.

On the brief's premise — "the keeper fix largely answered it, the planner went
from 0 planned rows to 51": the repo does not carry that figure. What it carries
is `ARC_KEEPER_REMEDIATION.md:34` (51 TESTS passed) and `:38` / `ARC_KEEPER_REPORT.md:629`
(51 RPC CALLS on a warm dry run), and `lines.mjs:121-124`: the width table fix
made the 17 launches then on `0xa36c443A` DECODABLE where "`readLaunch` refused
all 17 … as problems with zero plans". That fix is real and it is why the 76
rows above exist. It made the keeper able to SEE the launches. It did not, and
could not, make a principal add land.

### 3.5 VERDICT: NOT CLOSED. WHAT REMAINS, PRECISELY

1. **The feature has no positive instance yet.** One launch in 23 opted in
   over the scanned history, and it is in the regime where the add is
   arithmetically impossible. There is no evidence on chain that
   `PrincipalDelivered` can fire outside a test. SEND (§3.3) is the first
   launch in the regime where it can, and it has not been cranked.
2. **The truncation is the mechanism, and it is in shipped bytes.** `_weights`
   truncates the liquidity bucket's quote share to whole basis points of the
   allocation (`Splitter.sol:901`), so any bucket under `10000 / quoteShareBps`
   gets zero quote, and a zero-quote in-range add is always zero liquidity.
   Splitters are clones with no upgrade path; every live splitter keeps this.
3. **Dust parking is by design and runs forever.** 22 zero-allocation launches
   still generate parked principal (six of them so far) and a `principalOnly`
   crank each. Value is negligible; gas is not zero.
4. **What closing it would take,** stated so the next round can decide rather
   than re-measure: either (a) a splitter that sizes the principal add from the
   ratio the pool WANTS (`quoteShareBps` at full precision) and nets for it,
   rather than truncating to bps; or (b) accepting that the bucket only lands
   once the price has moved, and saying so on the create page. Both are
   `SPLITTER_IMPL` changes — reachable through Portal #5's pointer for future
   launches, unreachable for the 23 that exist.

---

## 4. PART 4 — BONDING: THE QUESTION IS "DOES ANYTHING MIGRATE", AND THE ANSWER IS NO

### 4.1 WHAT HAPPENS WHEN A HOOKED LAUNCH BONDS

Read from `src/ArgusV4TaxHook.sol` and `src/ArgusV4HookedPortal.sol`, every
site that mentions the milestone:

| step | where | what changes |
|---|---|---|
| launch prices the milestone | `Portal.sol:2033` | `tickBond = tickForFdv(bondFdvUsdc6)`; refused unless strictly beyond `tickStart` in the pool's ordering (`:2048-2049`) |
| launch records it | `Portal.sol:2183` (`Launch.tickBond`, word 9) and `:1665` (`hook.bindBond(tickBond)`) | one storage word on the Portal, one on the hook (`Hook.sol:760-765`: `bondBound = true; bondTick = tick`) |
| a swap crosses it | `Hook.sol:866-872` | `if (bondBound && !bonded)` read the pool tick via `extsload`; if crossed, **`bonded = true; emit Bonded(poolId, nowTick)`** |
| everything after | — | **nothing.** `bonded` is read by no other line of the hook: `afterSwap` continues to the tax at `:874` identically whether the flag is set or not |

**What the hook does differently before and after: nothing.** The tax rate
(`:900-902`), the snipe window (`:905-919`), the `take`s (`:959-966`) and the
return delta (`:981`) are independent of `bonded`. The Portal never reads it
(the Portal's only mention is a comment at `:576`). The locker and splitter do
not know it exists. Within `src/`, the readers of `bonded()`/`bondBound()`/
`bondTick()` outside the hook itself: **0** (grep). Within `tools/`: the keeper's
`readHookBond` (`lines.mjs:341-346`, `hasHookBond`) reads it for the report and
decides nothing on it. The Portal's own header says it in one sentence
(`:276-282`): "It is a SIGNAL, not a graduation — nothing moves, re-ranges or
re-mints, because the position is permanently locked and the pool is already
the venue."

### 4.2 IS THERE A MIGRATION? COUNTED, NOT INFERRED FROM THE WORD

| instrument | result |
|---|---|
| `grep -nE 'migrat|Migrat|graduat|Graduat'` over the hooked line's eight contracts | **0 code lines.** Comment mentions only, all of them saying there is none (`Portal.sol:279-282`, `Hook.sol:143`, `Locker.sol:51-70`) |
| paths that could move the locked position | the locker's ONLY position-changing actions are `DECREASE_LIQUIDITY` with a literal zero (`Locker.sol:456-466`, the harvest) and `INCREASE_LIQUIDITY` (`:581-618`); a decrease REVERTS `LiquidityDecreased` (`:615`). **0** decrease paths |
| paths that could move the pool | the pool's identity is its `PoolKey` and the key names the hook (`Portal.sol:2013-2016`); there is no second key, no `bindPosition` for a second position (`Locker.sol:298`, one-shot), no `beforeInitialize` for a second pool (`Hook.sol:696`, one-shot) |
| paths that could change fee tier or custody | `POOL_FEE` and `TICK_SPACING` are Portal constants (`:318-319`) and hook immutables (`:397-398`); the NFT is minted straight to the locker (`:2103-2104`) which has no transfer path (`Locker.sol:98-113`) |
| events that would announce one | `Bonded(bytes32,int24)` over the full history: **0.** `PositionBound`: 23, one per launch. `PoolBound`: 23, one per launch |

**Zero migrations, zero migration paths, zero readers of the flag.** `bindBond`
at `:760` is a one-shot write of a tick the Portal computed; `Bonded` is a log
that has never been emitted on this line.

### 4.3 THE v3 LINE: A FLAG AND A LAUNCH-TIME GRADUATION, LIVE ON TWO PADS

`src/ArgusPortal.sol` says it before any code (`:108-120`): "Bonding is a flag,
not a migration … the Portal calls `setMainPool` and then `graduate` DURING the
launch, before the position is minted." Checked against the code and the chain:

* `bond(address)` (`:822-830`): permissionless; requires the v3 pool's tick to
  have crossed `tickBond` (`_crossedBond`, `:905-910`); sets `l.bonded = true`
  and emits `Bonded(token, pool, positionId)`. **Moves nothing** — the function
  has no other statement.
* `graduate()` on `ArgusTaxToken` (`:288-293`) flips `graduated` and turns the
  token-level tax on; the Portal calls it inside `_openPool` at `:624`, before
  `_mintCurve`. Measured: for both live v3 launches the `Graduated(address)` log
  is in the SAME transaction as `PartsDeployed` — ARGUS block 18,819,901 tx
  `0x0a1bf781…`, ARCASH block 19,124,882 tx `0xe26d110e…`. There is no
  pre-graduation phase on this lineage, exactly as the header says.

Live, at head 20,164,296, decoded from the 10-word struct (creator, tickStart,
tickBond, tokenIsToken0, **bonded**, pool, processor, tracker, locker, positionId):

| pad | token | tickStart / tickBond | `bonded` | `graduated` | `curveProgressBps` |
|---|---|---|---|---|---|
| `0x0F1C7Cb2` (Argus v3) | ARGUS `0xeCe5cA8b…` | 403,400 / 372,200 | **true** | true | 10000 |
| `0x31198FF0` (Ark, retired) | — | — | `tokenCount() == 0` | — | — |
| `0xBed9880A` (Argus v3) | ARCASH `0x0BFFa97f…` | −403,600 / −372,200 | **true** | true | 10000 |

Both bonded. The two `bond()` transactions, read by receipt:
`0x0d9c9443…` (block 18,888,312, to the Portal, **1 log**, 42,424 gas) and
`0xbcd13bb5…` (block 19,145,139, **1 log**, 42,413 gas). One `Bonded` event
each, no transfer, no mint, no burn — a storage flag and a log, at the gas cost
of a storage flag and a log. What changed for those two tokens at that moment:
`launches(token).bonded` and `curveProgressBps()`'s early return (`:870`).
Nothing else on either contract reads `bonded`.

### 4.4 ON CHAIN: NONE OF PORTAL #4's LAUNCHES HAS BONDED

The brief says 21; the Portal says **22** (`tokenCount()` at head 20,164,296;
the 22nd, `0xb7a363a1…` "COOK", launched at block 20,056,020). All 22 read this
round:

* `bondBound() == true` on all 22 (the launch's `bindBond` landed), `bonded() ==
  false` on all 22, `Bonded` events: 0.
* `tickBond` is `tickStart ∓ 29,000` on every one (405,400 → 376,400, or the
  mirror), an 18× valuation rise. Distance from the milestone today, in ticks:
  GARC **7,047**, POTATO 11,488, ARK 11,581, LOCK 14,253; the other 18 are
  within a few hundred ticks of their opening price or exactly on it (ELIZABAO
  and ROUNDED sit at `tickStart`, never traded).
* Portal #3's JOAN predates the milestone: its hook reverts `bonded()` and
  `bondBound()` while answering `launchedAt()`, and its struct is 9 words. Not
  a launch that "has not bonded"; a launch with no milestone.
* Portal #5: 0 launches at the first read (head 20,164,296); **1 launch by the
  end of the round** — `0x0a856EBD…` at block 20,164,976, read at head
  20,166,382: `bondBound() == true`, `bonded() == false`, `tickBond == -376,400`
  against `tickStart == -405,400`. Same milestone shape, same state.

So the answer to "what changed for them at that moment" is empty because the
moment has not occurred, and when it does, §4.1 says what will change: one
bool, one log.

### 4.5 IF SOMEBODY BUILT A MIGRATION, WHAT IT WOULD TOUCH

Measured from the contracts rather than designed. A migration means the locked
principal moving to a different venue, fee tier or custody. Every one of the
following is in the way, and each is the property some earlier round argued
for on purpose:

| what it touches | where | reachable through Portal #5's pointers? |
|---|---|---|
| the locker's no-decrease invariant | `Locker.sol:615` `LiquidityDecreased` revert; the header's "STILL NO RESCUE … a rescue path and a rug path are THE SAME FUNCTION" (`:51-70`) | `LOCKER_IMPL` — **future launches only.** A locker with a migrate path is exactly the function the current locker's whole argument refuses; installing it is a policy reversal behind a 4-hour timelock, not a bug fix |
| the hook's permission mask | `ArgusV4HookFlags.REQUIRED = 0x2044` (`Hook.sol:100-111`), no liquidity bits by design (`:209-219`); the LOCKER re-asserts the mask at `bindPosition` (`Locker.sol:308-310`) | `HOOK_STORE` for future launches — but a hook with liquidity permissions is refused by the shipped locker's mask check, so it needs `LOCKER_IMPL` to move with it |
| the pool identity | `PoolKey` names the hook (`Portal.sol:2013-2016`); a new venue or tier is a new `PoolId` with no liquidity in it (`Hook.sol:135-141`, twenty-one relocation routes measured dead in `AUDIT_HOOK_PERMANENCE.md`) | no pointer changes an existing pool |
| the token's exemption set | `ArgusV4LaunchToken.isExempt` is written once in `initialize` (`:188-193`, `:274-282`), from the three parts the Portal knew at launch (`Portal.sol:1733-1736`); **no setter** | **NO.** A new position holder — a new locker, a router, a migration contract — enters the reward denominator and earns dividends on the principal. Fixing that is a `tokenImpl` change, and `tokenImpl` is immutable (`:494`) |
| the tracker's exclusion set | `ArgusV4RewardTracker._excluded`, written once in `initialize` (`:362-370`) | same as above; the tracker is cloned by the token |
| the splitter's range | `bindRange` one-shot (`Splitter.sol:733-745`); `sqrtLower/UpperX96` size every netting and every principal add | `SPLITTER_IMPL` — future launches only |
| the keeper | `lines.mjs` has no field for a second position, venue or pool per launch; `readLaunch` decodes one `locker` and one `positionId` | tooling, not a Portal question |

**So: for the 23 launches that exist, a migration is unreachable by any pointer
— every one of the six items above is either immutable on the launched
contracts or behind the immutable `tokenImpl`. For future launches, three of the
six are behind #5's pointers (`LOCKER_IMPL`, `SPLITTER_IMPL`, `HOOK_STORE`), and
those three are the ones whose current shape is a deliberate security property.
The other three — the token's frozen exemption set, the tracker's frozen
exclusion set, and the pool identity — force a new Portal.** Whether Portal #6
should carry a migration is a product question this round does not answer; what
it can say is that #6 would have to introduce a new `tokenImpl` to do it
honestly, and that the "bond" milestone as shipped is unrelated to it.

---

## 5. NOT MEASURED, AND SAID SO

* **What a non-USDC Portal would do end to end.** The constructor refuses it
  (`:1105`), so there is no fork run in this round that launches against another
  asset. The §1 table is read from the code; the one piece of it that is
  measured is the 1e12 relation on the live pool and the live `receive()`
  guards. F-3's audit run (`:1075-1104`) is the only measurement of a miswired
  Portal in the repo and it predates the pin.
* **Gas of any guard.** Nothing was compiled or profiled.
* **Third-party lockers on Arc.** The "by whom" half of the LP-lock check was
  probed only against this repo's own lockers. Whether a list of known Arc
  lockers exists, and how long it is, was not measured.
* **The ark-web surface** (62 files match the quote-asset regex). Out of the
  brief's `src/` + `tools/` scope; counted, not enumerated.
* **MOONG's crank history before block 19,936,086.** The first `Distributed`
  on its splitter is at that block and the position was opened at 19,902,705
  (`CurveOpened`, token topic `0xE8580313…`); nothing before the first crank
  is in the log because nothing happened.
* **Whether `PrincipalDelivered` fires in the fork suites.** Not run this round;
  the on-chain count is 0 and that is the number that matters.

---

## 6. PROVENANCE

* Branch `measure/portal6-quote-asset-surface`, based on `origin/arc-chain`
  `2a9f2ed` fetched 2026-09-10.
* Chain 5042 via `https://rpc.arc-scan.org`; heads 20,163,861 (first read) to
  20,164,735 (keeper run), 2026-09-10 15:50–16:17 UTC.
* Log scan: 187 windows × 10,000 blocks, 18,298,472 → 20,164,673, 33 topic0s
  OR'd, no address filter, 7,589 logs; grouped by emitter against the launch
  table read the same hour.
* Launch table: 1 + 22 + 0 launches on `0x7A17Ab01`, `0xa36c443A`,
  `0x07a688a0` at head 20,164,607; 22 fields each. Portal #5's first launch
  landed at block 20,164,976, after that read and the log scan (head 20,164,673)
  and before the keeper run; it was read separately at head 20,166,382 and is
  reported where it changes a count.
* Keeper: `node tools/keeper/keeper.mjs --json`, no `--send`, state file in
  scratch; 76 rows, 9 act, `problems: []`.
* Source: `grep -nE` over code lines with comment lines excluded; line numbers
  are HEAD's.
* Two scratch scripts (a batched `launches(address)` reader and the log
  scanner) were written outside the tree and are not committed; the numbers
  they produced are in this file with the query that produced them.
