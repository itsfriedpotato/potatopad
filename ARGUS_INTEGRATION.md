# Argus Integration Notes

Technical reference for exchange / analytics / bot integrations (GMGN and similar).

- Site: https://arguspad.io
- Chain: **Arc mainnet, chainId 5042**
- RPC: `https://rpc.arc-scan.org` (alternate: `https://arc-mainnet-rpc.baracat.meme`)
- Explorer: https://arc-scan.org

**Take the machine-readable bundle rather than this page:**

| | |
|---|---|
| **https://arguspad.io/argus-v4.json** | ABIs, every live address, the older Portals, and the decoding rules. **Generated** from the compiled artifacts by `contracts-ark/tools/abi-bundle.mjs`. |
| **https://arguspad.io/argus-v4-example.mjs** | A runnable, read-only worked example: read a launch, price it, detect bonding. `npm i viem` and go. |
| `argus-abi.json` | The **legacy v3** bundle, still shipped for the tokens those Portals launched. |

`argus-v4.json` carries `portalDeployBlock`, which doubles as its version: compare it
against the Portal you are talking to and you know whether you hold the right file. The
generator's `--verify` pass re-reads every address **from the Portal** and compares each
artifact's bytecode against `eth_getCode`, allowing differences only at byte ranges the
compiler itself declares as immutables or library links. The ABIs in that file are therefore
provably the deployed build, not a transcription that has since drifted.

There is no separate GitBook or whitepaper. This document is the technical reference.

**There are two product lines and four live Portals.** New launches go to the
**hooked line** on Uniswap **v4**, where the tax is taken by a hook bound to the pool. Three
older Portals still serve their own live tokens on Uniswap **v3**, where the tax lives in the
token as a transfer tax. They are different products, not different builds of one: the read
surface differs, the tax applies to different events, and the `launches` record has a
different shape and a different arity.

**Read section 1 before you decode anything.** A nine-word decode of the hooked line's
ten-word `launches` return **succeeds** and silently drops the last field. That exact bug
shipped to our own front end. There is a discriminator; ask it first.

---

## 1. Which line is a token on

Every Portal exposes `launches(address)`, and three different structs answer to that name.
The safe order is: ask the discriminator, then pick a decoder.

```solidity
function LAUNCH_STRUCT_WORDS() external pure returns (uint8);   // selector 0x0729d77d
```

| answer | line | `launches` shape |
|---|---|---|
| `10` | **hooked (v4), current** | the ten words in section 2 |
| reverts / empty return | hooked (v4), older | nine words: the same, without `tickBond` |
| reverts / empty return | legacy (v3) | ten words of **different types** in a different order |

The two failing cases are told apart by the Portal address, which is a fixed list. On Arc a
call to an absent selector comes back as `0x` with `trace[0].error == "Reverted"` rather
than as a clean revert reason (section 10), so treat "no usable answer" as "not the current
line" rather than looking for an error string.

**Why this matters more than it looks.** The legacy struct is also ten words, so
word-count alone does not separate it from the current one. Both decoders succeed against
either record and hand back plausible garbage: a `locker` address read out of `tickBond`'s
slot, a bool read as an address. Nothing throws. It renders.

Worked example, current line, verified on chain:

```
$ cast call 0x07a688a001f416cC433c68Ff56Aa26bC5131Cc6E \
    "launches(address)" 0xA4824D1927ccC6B562a2d3BD5f7FBeC4ca045629 --rpc-url https://rpc.arc-scan.org
0x000000000000000000000000ec57c01609cd12813f473e8cbef0e704b2a9fa62   creator
  0000000000000000000000000000000000000000000000000000000000062f98   tickStart      405400
  0000000000000000000000000000000000000000000000000000000000000000   tokenIsToken0  false
  0000000000000000000000000c5a00ac8a885579d3b8ff89fd79e804a55d3f0e   locker
  000000000000000000000000e6d9817363fc91cd15eb0e9ceeba038913e12044   hook
  000000000000000000000000fe1373cdb71c8a34ea83d0f01c6fbd6d1bd131eb   splitter
  000000000000000000000000000000000000000000000000000000000000012c   buyTaxBps      300
  000000000000000000000000000000000000000000000000000000000000012c   sellTaxBps     300
  00000000000000000000000000000000000000000000000000000000000000b5   positionId     181
  000000000000000000000000000000000000000000000000000000000005be50   tickBond       376400
```

320 bytes, ten words. The nine-output decode returns the first nine of those and reports
success.

### The safe sequence, end to end

Ask, decode, then follow the hook. The runnable version of this, with the price read and
the log filter attached, is
[argus-v4-example.mjs](https://arguspad.io/argus-v4-example.mjs).

```js
// 1. Ask the discriminator. A revert here means "an older line", not "broken node":
//    on Arc a missing selector answers 0x rather than a revert string.
const words = await portal.read.LAUNCH_STRUCT_WORDS();   // 10 on the current Portal
if (words !== 10) throw new Error(`decode ${words} words, not 10`);

// 2. Only now is the decode safe.
const [creator, tickStart, tokenIsToken0, locker, hook, splitter,
       buyTaxBps, sellTaxBps, positionId, tickBond] = await portal.read.launches([token]);
if (creator === ZERO) throw new Error("not launched by this Portal; ask the other three");

// 3. `bonded` is NOT in the record. It is on the hook, which you just read as word 4.
const [isBonded, bondBound] = await Promise.all([hook.read.bonded(), hook.read.bondBound()]);

// 4. A v4 pool is not a contract. THE HOOK IS PART OF THE KEY.
const [c0, c1] = BigInt(QUOTE) < BigInt(token) ? [QUOTE, token] : [token, QUOTE];
const poolId = keccak256(encodeAbiParameters(
  [{type:"address"},{type:"address"},{type:"uint24"},{type:"int24"},{type:"address"}],
  [c0, c1, 10_000, 200, hook],
));                                          // or just read hook.poolId()

// 5. Price comes from StateView, by pool id.
const [sqrtPriceX96, tick] = await stateView.read.getSlot0([poolId]);

// 6. Progress. The SIGN of the span is the direction: when the token is currency1 a
//    rising valuation is a FALLING tick, and that is ~2 Arc pools in 5.
const progress = Number(tick - tickStart) / Number(tickBond - tickStart);
```

---

## 2. Portal contracts and the creation event

**Watch the Portal, not the implementations.** Token creation is emitted by the Portal.

A new deployment cannot replace an old one: tokens keep pointing at the Portal
that launched them, forever. Index all five.

🔴 **"EVERY PORTAL IS IMMUTABLE WITH NO OWNER" WAS TRUE UNTIL 2026-09-10 AND THIS
LINE USED TO SAY IT.** The four below the top row have no privileged role of any
kind. Portal #5 has an `admin()`. What it can and cannot do is the section under
this table, and the short version is that it reaches FUTURE launches only.

| Portal | Line | `LAUNCH_STRUCT_WORDS()` | Deployed |
|---|---|---|---|
| `0x07a688a001f416cC433c68Ff56Aa26bC5131Cc6E` | **hooked v4, current, watch this** | `10` | block 20,081,606 |
| `0xa36c443A797771Df82533B8B4A86F0AFfd970862` | hooked v4, superseded | `10` | block 19,690,658 |
| `0x7A17Ab0106C46C0be30623F3EB7F299CC0058338` | hooked v4, older | reverts | |
| `0xBed9880A0ba12722ba4b8791c0B6F8c74338246C` | legacy v3 | reverts | block 19,056,397 |
| `0x0F1C7Cb26D6cD36BD4189E41947658b39437587A` | legacy v3, first | reverts | |

### 🔴 Portal #5 is the first one with a privileged role, and it is bounded

Every Portal before it has no owner and no setter of any kind. Portal #5 has an
`admin()`, a 2-of-3 Safe, and it can change exactly three addresses: `hookStore`,
`splitterImpl` and `lockerImpl`. `tokenImpl` is immutable, so the settable set is
three and not four.

**A change is announced on chain and cannot be rushed.** It emits
`PointerQueued(kind, value, eta)` when queued, cannot execute before `eta`, which
is at least four hours out, and emits `PointerChanged(kind, previous, value)`
when it lands. The delay is a one-way ratchet: `raiseTimelockDelay` refuses
anything not strictly greater and no lowering function exists, so four hours is
the floor for the life of the Portal.

**It cannot reach a token that has already launched, and this is the part that
decides your integration's shape.** All three pointers are read ONCE, inside
`launch()`. A launched token holds deployed addresses from then on: its hook is a
CREATE2 contract and its splitter and locker are EIP-1167 clones with the
implementation baked into their own runtime.

So: **read a token's hook, splitter and locker off its own launch record, never
by re-deriving them from the Portal's current pointers.** The wrong version works
perfectly until the first pointer change and then silently returns the wrong
address for every token launched before it. If you cache which implementation a
FUTURE launch will get, watch `PointerQueued` and `PointerChanged`; if you only
read what a token already has, you can ignore both events entirely.

`0xeCe5cA8bf9220718E5727754026757512212cb3c` is **the ARGUS token**, launched by the
Portal on the last row. It is a 45-byte EIP-1167 clone, not a Portal, and it is
occasionally miscatalogued as one.

Chain addresses the current Portal uses, all readable from it as immutables:

| Role | Address |
|---|---|
| Uniswap V4 PoolManager (the singleton) | `0x8366a39CC670B4001A1121B8F6A443A643e40951` |
| Uniswap V4 StateView (prices, liquidity) | `0xF3334192D15450CdD385c8B70e03f9A6bD9E673b` |
| Uniswap V4 PositionManager | `0x6049c9a0e26405C0985f9E3685C87d0aE917f82B` |
| Uniswap V4 UniversalRouter | `0x4fca4a51ab4f23a7447b3284fbd7d73289a89fb1` |
| **USDC, the quote asset** (see section 4) | `0x3600000000000000000000000000000000000000` |
| Treasury (protocol fee recipient) | `0x934DEA9Ab179De155db10519aA89a8C418C50705` |
| Reward registry (see section 7) | `0x71555a0674529A2BF7288193047Aa1E06D267157` |

The canonical Uniswap v4 mainnet addresses (`0x000000000004444c…`, `0x66a9893cC0…`) are
**empty on Arc**. Probing those and concluding v4 is not deployed is a documented waste of
a round.

Implementation contracts, if you need to verify a clone's target:

| | |
|---|---|
| tokenImpl | `0xf55478e0f8ba603c79F5aA36E74Ed4829F0C18C1` |
| lockerImpl | `0xb2eD8112Db1bc11F7e7AB7969C2a9d1f819Cfc6A` |
| splitterImpl | `0x05e9a405657D5Ec4EAE423170cdf7f07aD7844df` |

The token, locker and splitter are EIP-1167 minimal proxy clones, so the bytecode at those
addresses is 45 bytes of proxy. **The hook is not.** It is deployed with CREATE2 at an
address mined for Uniswap's permission bits, one per launch, and it has real code.

### The creation event

All fire in the same launch transaction, emitted by the Portal:

```solidity
event TokenCreated(
    address indexed token,
    address indexed creator,
    string name,
    string symbol,
    bytes32 poolId,      // NOT a pool address; v4 has no per-pool contract
    string imageURI,
    string website,
    string twitter,
    string telegram
);

event CurveOpened(
    address indexed token,
    bytes32 indexed poolId,
    address locker,      // holds the LP position, permanently
    uint256 positionId,
    uint128 liquidity,
    int24 tickLower,
    int24 tickUpper
);

event PartsDeployed(address indexed token, address locker, address hook, address splitter);

event DevBuy(address indexed token, address indexed creator, uint256 quoteIn6, uint256 tokensOut);

event FeeConfigured(...);   // the permanent split; see section 6
```

`TokenCreated` topic0 on this line is

```
0x1d8917231579f8ce39407f0d616f36f357b07329b0ce5164d0754ac15145ce0a
```

`token` and `creator` are indexed; everything else, `poolId` included, is in the data.

**The legacy line's `TokenCreated` is a different event**, because the fifth field is
`address pool` rather than `bytes32 poolId`:

```
hooked  TokenCreated(address,address,string,string,bytes32,string,string,string,string)
        0x1d8917231579f8ce39407f0d616f36f357b07329b0ce5164d0754ac15145ce0a
legacy  TokenCreated(address,address,string,string,address,string,string,string,string)
        0x875522b092d9e19a1de359e4bd218090d582fa521c9733889acf1a5ff1941255
```

Two ways this bites, in opposite directions. A filter carried over from the v3 integration
matches nothing here and reports **zero launches** rather than failing. And feeding a legacy
log's data to the hooked parameter list **does not throw**: the leading `name` and `symbol`
line up, the fifth word decodes an address as a `bytes32`, and the trailing socials come
back shifted. You get a record that looks real. **Match on topic0**, never on the emitting
Portal alone.

`DevBuy` fires when the creator bought inside the launch transaction. It is a normal pool
swap and will also appear in the PoolManager's `Swap` logs, with the Portal as `sender`.
**Do not count it twice** if you compute volume from both sources.

### Enumerating every token

The Portal exposes the full list without any log scanning:

```solidity
function tokenCount() external view returns (uint256);
function allTokens(uint256 index) external view returns (address);
function launches(address token) external view returns (
    address creator,
    int24   tickStart,
    bool    tokenIsToken0,
    address locker,
    address hook,
    address splitter,
    uint16  buyTaxBps,
    uint16  sellTaxBps,
    uint256 positionId,
    int24   tickBond
);
```

`allTokens` is an append-only array, so **its index is launch order**. The newest launch is
the highest index. `launches(token).creator == address(0)` is the Portal's way of saying it
never launched that address; use it to tell an Argus token from any other token on the
chain. **Ask all four Portals before concluding a token is not ours.**

`bonded` is **not in this struct**. See section 5.

---

## 3. The quote asset is also the gas token

This is Arc's biggest surprise and it will break assumptions carried from any other chain.

**There is no wrapped native.** USDC is the gas token *and* the quote asset. The native
18-decimal balance and the `0x3600…0000` ERC-20 view are **the same balance at exactly
1e12 scale** — verified against live addresses. A contract can `approve` and `transfer` on
`0x3600…`, and receiving native `{value:}` credits the ERC-20 balance with no action.

Consequences for an integration:

- **SwapRouter02's `WETH9()` points at a 53-byte stub that reverts on every call.** Never
  call `refundETH()`, `unwrapWETH9()`, or any `msg.value` path on the router.
- **Decimals are asymmetric.** Tokens are 18dp, the quote is 6dp. Any figure crossing that
  boundary needs a 1e12 factor. Getting it backwards is nine orders of magnitude, which
  will look like a price of `$2,515.01` on a `$0.0025` token rather than like an error.
- A USDC movement can emit `Transfer` from **two** addresses: `0x3600…0000` (6dp) and
  `0xffff…fffe`, the EIP-7708 pseudo-address for native value transfers (18dp). The
  pseudo-address is a strict superset — scanning only `0x3600…` missed about 60% of
  funding events in one measured window. If you index USDC transfers, pass both as an
  `address` array and dedupe on `(txHash, from, to, value6)`.

---

## 4. Tax

### 4.1 The hooked line: a v4 hook, and it charges trades only

Every launch carries a **buy tax and a sell tax**, independent, each at most **10%**
(`MAX_TAX_BPS = 1000`). Either may be zero; both zero reverts `ZeroTaxNotAllowed`. Our
launch form narrows this to 1 to 10 percent per leg, so a zero leg is reachable through the
contract and not through the site.

**The tax is taken inside the swap by a hook, not by the token.** `ArgusV4LaunchToken` has
no tax code at all: its `_update` calls `super._update` and syncs the reward tracker, and
nothing else. So:

- **Wallet-to-wallet transfers are untaxed.** Only swaps through the hooked pool are
  charged. If you model this token as fee-on-transfer you will over-charge every transfer
  and under-charge every trade.
- **There is no approval surcharge and no balance-delta surprise.** The v3 line's
  `value * (1 + sellTaxBps/10000)` rule (section 4.2) **does not apply here**. Approve
  `value`.
- **`currentTaxes()`, `accumulatedTax()` and `graduated()` do not exist and revert.** They
  were the v3 token's read surface. Read the rates from `launches` words 6 and 7, or from
  the hook.

This is structural rather than stylistic. Uniswap v4 settles balances as ERC-6909 claims
inside the PoolManager rather than as ERC-20 transfers, so a swap can complete without the
token's transfer code running at all. A transfer tax on v4 does not fire on the trades it
exists to charge. The fee has to be a hook to be charged.

The hook is reachable at word 4 of `launches`, and it publishes:

```solidity
function totalFeeBps() external view returns (uint256 onBuy, uint256 onSell);
function currentSnipeTaxBps() external view returns (uint256);
function buyTaxBps() external view returns (uint16);
function sellTaxBps() external view returns (uint16);
function bonded() external view returns (bool);
function bondTick() external view returns (int24);
function bondBound() external view returns (bool);
function poolId() external view returns (bytes32);
function token() external view returns (address);
function splitter() external view returns (address);
function quoteIsToken0() external view returns (bool);
function launchedAt() external view returns (uint64);
function hookFlags() external view returns (uint160);   // 0x2044
```

**`totalFeeBps()` is the number to display.** It is the creator's tax plus the pool's own
1% LP fee, which the hook reads off the pool key rather than assuming. On a 300/300 launch
it returns `(400, 400)`. It does **not** include the opening tax below, nor any router fee
(section 10).

### The opening tax, first three seconds

For `block.timestamp - launchedAt < 3` there is an extra rate on top, right-shifted evenly
across the window:

| elapsed | extra bps |
|---|---|
| 0 s | 9,900 (99%) |
| 1 s | 618 (6.18%) |
| 2 s | 19 (0.19%) |
| 3 s and after | 0 |

Arc's measured block time is **0.50625 s**, so the window is about **5.9 blocks**: a hard
wall for roughly two blocks and a formality after that. `currentSnipeTaxBps()` returns the
live value.

Three properties an integrator will care about. The opening tax is **paid to the treasury**,
not to the creator's split, so it is not revenue for the launch. The Portal and the
splitter are **exempt** as senders, so the creator's in-launch dev buy is never charged it
and a crank landing in the window does not misroute. And the combined rate is capped, so a
launch's own tax is never crowded out by it.

### 4.2 The legacy line: a transfer tax, and one ERC-20 violation

**This subsection is about tokens from the two v3 Portals only.** Those tokens are live and
still trading, so this stays.

They carry a buy and sell tax, each 0 to 10%, lowerable by the creator through
`reduceTaxes` and never raisable. Read them with `currentTaxes()`.

The buy side is ordinary: the pool transfers out and the token skims on the way, so the
trader receives `amountOut * (1 - buyTax)`.

**The sell side debits MORE than the amount you pass.** A v3 pool verifies payment by
re-reading its own balance inside the swap callback and reverts if it is short by a single
wei, so the tax cannot be skimmed on the way in. That would make every sell revert, which
is a literal honeypot. Instead the token takes the tax as a **surcharge from what the
seller has left afterwards**:

```
transferFrom(from, pool, value)  moves  value * (1 + sellTaxBps/10000)  out of `from`,
                                 while spending allowance for `value` only.
```

- **Approve `value * (1 + sellTaxBps/10000)`**, not `value`. An exact-`value` approval does
  not revert; it succeeds and takes more than you approved.
- **Do not infer the transferred amount from a balance delta.** `balanceBefore -
  balanceAfter` is larger than `value` by the tax.

**A max sell pays zero sell tax.** With balance `B` and amount `A`, the pool must receive
exactly `A`, so the debit is `A + A·t`. If `A == B` then `A + A·t > B` for any `t > 0`, so
the surcharge clamps to zero rather than reverting. The same clamp fires for any payer
whose balance equals the amount being sold, notably a router taking custody of the input
before paying the pool. If you build a sell UI against these tokens, cap the input at
`balance / (1 + t)` to charge the intended tax.

---

## 5. Bonding: latched in `afterSwap`, and there is no crank

**Nothing migrates.** No second pool, no liquidity move, no rate change. The pool is
created, priced and tradeable in the launch transaction, and the position is minted
straight into a locker in that same transaction. Bonding is a milestone flag and nothing
else.

Each launch records `tickBond` (word 9) at launch. **The hook latches the flag inside
`afterSwap`, in the same transaction as the swap that crosses it**, and emits:

```solidity
event Bonded(bytes32 indexed poolId, int24 tick);
```

Consequences that differ from the legacy line, and from every pad-shaped model:

- **There is no `bond()` and no `bondable()` on this Portal or on the hook.** Both were
  dropped: keeping them alongside the latch measured 25,044 bytes against EIP-170's 24,576
  limit, because the hook's creation code is spliced into the Portal's runtime byte for
  byte. Calling either reverts. Do not build a crank, do not offer a button, do not report
  an unbonded token as one that needs poking.
- **It cannot be missed**, including by a crossing that opens and closes inside one block,
  because the price cannot move without the check running immediately after.
- **It cannot un-bond.** One write, no clear anywhere in the code, no owner, no upgrade
  path.
- **The event's `tick` is the crossing tick, not `tickBond`.** It is at or beyond the
  milestone, and generally past it. Deriving a bond price from the event gives a slightly
  high figure; use `tickBond` for the milestone and the event for *when*.

Read the flag from the **hook**, not from `launches`:

```solidity
hook.bonded()      // bool
hook.bondTick()    // int24, same value as launches word 9
hook.bondBound()   // bool: has the Portal written the milestone yet
```

Word 4 of `launches` is the hook, so a reader that already fetched the launch record holds
the address and can put `bonded()` in the same multicall.

If you display a bonding progress bar, it is the price's position between
`tickStart` (word 1) and `tickBond` (word 9). **Direction depends on ordering.** When the
token is `currency1` a rising valuation is a *falling* tick, and roughly two Arc pools in
five sort that way. `tokenIsToken0` (word 2) is the flag; the hook's `quoteIsToken0()` is
its complement. Hardcoding a direction bonds three-fifths of launches at block one and the
rest never.

**If you display a "migrated to Uniswap" badge, it is wrong.** It was on Uniswap from
block one.

### The LP is locked, verifiably

The locker holds the position and has **no owner, no `withdraw`, no `rescue`, no `sweep`,
no `transferPosition`, no `setOwner`**, and no path that withdraws principal. Fees can
leave: `collect()` is permissionless and harvests only what the position has earned, then
forwards it to the splitter (section 6). The one function that can move the position at all
is `addLiquidity`, which is add-only and callable by the splitter alone.

A codehash is **not** proof a launch's LP is locked, because anyone can clone an
implementation and self-initialize it. `launches(token).locker` is the only authoritative
answer.

---

## 6. Where the money goes

**One stream, not two.** On the legacy line the tax and the pool's LP fees were separate
revenues with separate destinations and separate mechanics. On the hooked line both arrive
at the same per-launch splitter and are divided by the same allocation:

- the **hook** `take`s the trading tax **straight to the splitter inside the swap frame**;
- the **locker** harvests the pool's own 1% LP fees and forwards **both legs to the same
  splitter**. Its `collect()` is permissionless, and unlike the v3 locker it holds no
  `treasury`, no `treasuryBps` and no `creator`: it does not split anything, it forwards.

There is no custody between transactions and no sweep to forget: on the v3 line an unsent
`swapBack()` withheld creator fees in production, and that failure mode does not exist
here.

Getting it from the splitter to the destinations is a separate transaction, because paying
out means swapping one side for the other and the PoolManager will not allow that inside a
swap it is already running.

```solidity
function distribute() external returns (uint256 quoteUsdc6, uint256 tokenAmount18);
```

**Permissionless.** It runs a netting swap through the launch's own pool, then allocates
whatever has arrived since the last run, from either source. It has **no caller bounty** on
this line, unlike v3's `swapBack()`, which paid 0.5%.

The split is fixed at launch, **four ways, summing to exactly 10000 bps** or the launch
reverts `InvalidAllocation`. The splitter publishes each share:

```solidity
creatorBps()  burnBps()  dividendBps()  liquidityBps()   // the creator's four, sum 10000
treasuryBps()                                            // 1000, taken before the split
creator()  treasury()  poolId()  poolKey()
swapBudgetRemainingPpm()  swapWindow()
```

**Treasury is 1000 bps (10%)**, a constructor immutable on the Portal with no setter, taken
off the top of that whole stream before the creator's four shares. It is **ten times the
legacy line's 1%**, and it now applies to the LP fees as well. Scope any figure you cache to
the Portal it came from.

`liquidityBps` is real and enforced by the contract. Our launch form currently pins it at
zero and offers three sliders, so tokens launched through the site split three ways; a
launch built against the contract directly must still send four shares that total 10000.

**These are shares OF THE COLLECTED STREAM, not of a trade**, and displaying them the other
way is misleading in a way that survives being arithmetically correct. A token with a 1%
tax and `creatorBps = 10000` sends its creator the whole of that 1%. Rendering it as
"Creator 1%" beside a "1%/1%" tax badge invites the reading that the creator gets one
percent *of the tax*. Worse, a 1% tax split evenly between dividends and burn renders as
"0.50%" twice, which reads as two small independent fees rather than as two halves. Show
the proportion: **Creator 100%**, or **Dividends 50%, Burn 50%**. The rate belongs beside
the split, not multiplied into it.

### Payouts are pushed, and park on failure

This is a **third** shape, and it is neither of the two the v3 line has:

| line | creator's slice | how to read it |
|---|---|---|
| **hooked (v4)** | **pushed** by `distribute()`; parks on a failed send | watch `Distributed`, then `Claimed`; parked balances at `claimableQuote6` / `claimableToken18` |
| legacy, newer | credited to `claimable(creatorWallet)` on the processor | read `claimable(creatorWallet)` |
| legacy, older | sent straight to the wallet during `dispatch()` | watch `PayoutSent` |

On the hooked line the recovery call is **`claim(address account)`** — permissionless, and it
pays the account it names rather than its caller. It is park recovery, not the normal path.
**Anybody can deliver a hooked-line creator's payout for them**, and the money can only reach
`account`: a caller cannot take a wei of it, and a failed transfer reverts and moves nothing.

⚠️ **THIS IS AN ABI BREAK AGAINST THE SPLITTER ALREADY ON CHAIN, AND IT FAILS LOUD IN BOTH
DIRECTIONS.** Measured on Arc (chain 5042) against `0x05e9a405657D5Ec4EAE423170cdf7f07aD7844df`,
the address the live launch Portal's `splitterImpl()` returns:

| call | selector | result |
|---|---|---|
| `claim()` | `0x4e71d92d` | reverts `0x969bf728` = `NothingToClaim()` — **the function is there** |
| `claim(address)` | `0x1e83409a` | reverts with **empty data** — unknown function, and there is no `fallback()` |

The new build is the mirror image: `claim(address)` is present and `claim()` is **gone** from
the ABI entirely. Neither contract has a `fallback()`, so calling the wrong one reverts rather
than silently doing nothing — but it *does* revert. **Read `splitterImpl()` on the Portal that
launched the token and dispatch on which implementation it is; do not assume either selector
from the line alone.**

*Superseded text, kept so an integrator who read it can find the correction: this section
previously said `claim()` "takes no arguments and pays `msg.sender` only … you cannot deliver
a hooked-line creator's payout for them." That was true of the claim-only build and is false of
this one. An integrator does not get a revert from a wrong sentence — they make a product
decision on it — which is why the old wording is quoted here rather than deleted.*

"Burn" means **sent to `0x000000000000000000000000000000000000dEaD`**. It does **not** call
`burn()` and `totalSupply` does not change. Those tokens are out of circulation and still
inside the supply, so a fully diluted market cap still prices every one of them. Do not
subtract a burn figure from a market cap computed on `totalSupply`.

---

## 7. Rewards, and the gate that reverts a launch

Holder rewards are configured **before** the launch, in a registry keyed by the creator's
own address:

```solidity
// ArgusV4LaunchConfig at 0x71555a0674529A2BF7288193047Aa1E06D267157
enum RewardMode { NONE, QUOTE, IN_KIND }
function setConfig(RewardConfig calldata cfg) external;              // caller writes their own
function configFor(address creator) external view
    returns (RewardMode mode, uint96 minimumShareBalance);
```

Three things will bite an integrator or a launch bot:

1. **`dividendBps > 0` with no configured tracker reverts the launch** with
   `DividendWithoutRewardTracker`. The Portal refuses rather than folding the share into
   liquidity, so a launch advertising "30% to holders" that could reach nobody never gets
   created. The remedy is one prior transaction to the registry.
2. **The registry is not on the Portal.** The Portal holds no reference to it; the *token*
   does. Reach it as `tokenImpl.launchConfig()`, or use the address above. Looking for a
   getter on the Portal and not finding one is the expected outcome, not a missing feature.
3. **This registry is not the older line's**, and the config **persists**. A creator
   configured for an earlier launch is genuinely unconfigured here; a creator who launched
   once with rewards and relaunches without them still has the old mode written.

The token exposes `rewardMode()` and `rewardTracker()` once launched.

---

## 8. Prices and trades: v4 has no per-pool contract

**A v4 pool is not a contract.** No address, no `slot0()`, no per-pool log source. It is a
`bytes32` derived from the `PoolKey`, and all state lives in the PoolManager singleton.

### PoolId

```
poolId = keccak256(abi.encode(currency0, currency1, fee, tickSpacing, hooks))
```

**The hook is part of the key.** Omitting it produces a different, empty pool id. Every
Argus v4 launch uses `fee = 10000` (1%) and `tickSpacing = 200`, with the token and
`0x3600…0000` as the two currencies in address order. Verified end to end:

```
currency0 0x3600000000000000000000000000000000000000
currency1 0xA4824D1927ccC6B562a2d3BD5f7FBeC4ca045629
fee       10000
spacing   200
hooks     0xe6D9817363fc91cD15Eb0e9CeeBa038913e12044
->        0xf4cfc8be6d7840d5006c8b194991ac54f2824c41a944f2dedfc58d5cc228cbe4
```

which is exactly what `TokenCreated.poolId` and `hook.poolId()` return. Prefer reading
either over rebuilding the key.

### Price

StateView `0xF3334192D15450CdD385c8B70e03f9A6bD9E673b`, by pool id:

```solidity
function getSlot0(bytes32 poolId) external view
    returns (uint160 sqrtPriceX96, int24 tick, uint24 protocolFee, uint24 lpFee);
function getLiquidity(bytes32 poolId) external view returns (uint128);
```

Its `poolManager()` returns the singleton, which is the check worth making once before you
trust an address for this role.

### Trades

`Swap` is emitted by the **PoolManager singleton**, so the pool id in topic 1 is the only
thing separating your token's trades from every other v4 trade on Arc. **Filtering by
address alone returns the whole chain.**

```solidity
event Swap(
    PoolId indexed id,
    address indexed sender,
    int128 amount0,
    int128 amount1,
    uint160 sqrtPriceX96,
    uint128 liquidity,
    int24 tick,
    uint24 fee            // v3 does not have this word
);
```

topic0 `0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f`.

The data is **six words**: v3's five, plus `fee`. The amounts are declared `int128` but are
**sign-extended across the full 32-byte word**, so a v3 decoder reads them correctly after
truncating the data to five words. Confirmed against a real log, where `amount0` arrives as
`0xffff…fe363c80` and the sixth word is `0x2710` (10000, the 1% tier).

`sender` in topic 2 is the caller of the PoolManager, which is a router or the Portal, not
a person. The v3 line's warning carries over unchanged: resolve `tx.from` per swap if you
want real traders.

---

## 9. Token page URL

```
https://<site>/token/<tokenAddress>
```

Checksummed or lowercase both work. Any Arc token that is *not* an Argus launch has a page
at `/arc-token/<tokenAddress>`.

---

## 10. ABIs and key events

`argus-abi.json` carries the full ABIs. The events worth subscribing to on the hooked line:

| Event | Emitted by | Use |
|---|---|---|
| `TokenCreated` | Portal | new launch; carries name, symbol, **poolId**, socials |
| `CurveOpened` | Portal | the locked position: locker, positionId, tick range |
| `PartsDeployed` | Portal | locker / hook / splitter addresses |
| `FeeConfigured` | Portal | the permanent four-way split and treasury share |
| `DevBuy` | Portal | creator's in-launch buy (also a PoolManager `Swap`) |
| `Bonded` | **hook** | the milestone latching; `tick` is the crossing tick |
| `TaxTaken` | hook | one fee taken, with currency and direction |
| `SnipeTaxApplied` | hook | the opening tax charged on a trade |
| `Swap` | **PoolManager singleton** | **all trading**; filter by pool id in topic 1 |
| `Distributed` | splitter | one payout run |
| `Claimed` | splitter | a parked balance withdrawn |
| `Forwarded` | locker | harvested LP fees handed to the splitter |

The token's read surface on this line: `logo()`, `rewardMode()`, `rewardTracker()`, plus
standard ERC-20. `logo()` returns a bare `ipfs://CID`; resolve it through a gateway
yourself, since the contract deliberately does not bake one in. **`currentTaxes()`,
`accumulatedTax()`, `mainPool()`, `graduated()` and `taxExpiry()` are v3-only and revert
here.**

### Launching programmatically

```solidity
function launch(
    V4HookedLaunchParams calldata p,
    V4TokenMeta calldata meta,
    bytes32 salt,
    bytes32 hookSalt
) external payable returns (address token);
```

Four arguments, not three, and `p` is **flat** with a four-way allocation rather than a
nested `TaxConfig`. `hookSalt` has to be **mined** so the hook's address carries Uniswap's
permission bits (`hookFlags()` is `0x2044`); `hookInitCodeHash(splitter, buyTaxBps,
sellTaxBps)` on the Portal gives you the hash to grind against. A screen that sends the old
shape here does not misprice a launch, it fails to encode one.

`launch` is **payable**, and any value sent performs the creator's opening buy **inside the
launch transaction**, which is what makes it unfront-runnable. On this Portal
`devBuyMaxBps` is `10000`, which disables the supply cap entirely. What bounds the buy is
`DEV_BUY_MAX_TICK_MOVE = 13863` ticks, **4.00x** of price travel. A creator who sends more
than that allows is **partially filled and refunded**, not reverted.

---

## 11. Arc-specific pitfalls, all measured

These cost real debugging time. They are properties of the chain, not of Argus.

**`eth_call` is metered separately from every other method.** Providers bill them
differently, so one budget running dry says nothing about the other. Measured 2026-09-02:
every endpoint refused `eth_call` at once while `trace_call` on the *same* endpoint
answered fine and returned byte-identical results. If your reads start failing while logs
still work, this is why. `trace_call` with `["trace"]` is a working fallback: real call →
`output` is the data; EOA → `0x`; contract with a bad selector → `0x` **and**
`trace[0].error == "Reverted"`, which is how you tell a revert from an empty return.

**`eth_getLogs` has two caps**: 10,000 blocks on the request and 20,000 results on the
response. It refuses the whole query either way rather than truncating. Arc mines about
**170,000 blocks a day**, so a lifetime scan costs a request per 9,000 blocks and grows
daily — budget for it or use a rolling window.

**Every log carries `blockTimestamp`.** You do not need a `getBlockByNumber` per block.

**JSON-RPC batching is refused** by at least one major provider on this chain
(`-32600 batch disabled for this project`). Anything needing one call per item costs
exactly that many round trips.

**The address on a `Swap` log is usually a router, not a person.** Measured over one day on
one pool: **436 swaps carried four distinct `sender` addresses**, three of which were the
Portal and the two Uniswap routers. `recipient` is contaminated the same way. If you want
real traders you must resolve `tx.from` per swap — which, with batching refused, is one
request each. Anything else is a count of contracts.

**Routers charge on top of the pool fee.** Most Arc routers take about **1%** as a plain
ERC-20 transfer to a non-pool address, before the pool on buys and after it on sells. A
trader on the dominant route pays roughly **2% all-in** — 1% router plus 1% pool — before
any token tax. The pool's own fee never appears as a `Transfer`; it stays in the pool. So
any `Transfer` to a non-pool address during a swap is a router fee.

**Lifetime volume cannot be derived from `feeGrowthGlobal`.** The accumulator is exact —
it agreed with a log walk to eight significant figures — but it only ever sees the **buy**
leg, because a v3 pool takes its fee from the *input* token, and it assumes constant
liquidity, which third-party mints break silently. Walk the logs.

**A tax is not measurable from the swap amounts on either line.** On v3 the pool always
receives exactly the stated amount, so comparing sent against received reports 0 bps at any
rate. On v4 the hook's cut is a delta settled inside the swap, so the `Swap` log's amounts
are already net of it and there is nothing to difference. Read the rates: `totalFeeBps()`
on the hook, or `currentTaxes()` on a legacy token.

---

## Quick reference

| | |
|---|---|
| **Bundle** | **`https://arguspad.io/argus-v4.json`** (ABIs + addresses, generated) |
| **Example** | **`https://arguspad.io/argus-v4-example.mjs`** (runnable, read-only) |
| Chain | Arc mainnet, **5042** |
| RPC | `https://rpc.arc-scan.org` |
| Explorer | `https://arc-scan.org` |
| Portal (hooked v4, current) | `0x07a688a001f416cC433c68Ff56Aa26bC5131Cc6E` |
| Portal (hooked v4, older) | `0x7A17Ab0106C46C0be30623F3EB7F299CC0058338` |
| Portal (legacy v3) | `0xBed9880A0ba12722ba4b8791c0B6F8c74338246C`, `0x0F1C7Cb26D6cD36BD4189E41947658b39437587A` |
| Which line? | `LAUNCH_STRUCT_WORDS()` = `10` here, reverts on the rest |
| Quote asset | USDC `0x3600000000000000000000000000000000000000` (6dp, also the gas token) |
| Token decimals | 18 |
| Supply | 1,000,000,000 per launch |
| Pool fee tier | 10000 (1%), tick spacing 200 |
| Tax | buy and sell independent, each ≤ 10%, not both zero, **never changeable** |
| Taxed events | **trades only**; wallet-to-wallet transfers are free |
| Protocol share | **1000 bps (10%)**, immutable, off tax **and** LP fees |
| Revenue streams | one: tax and LP fees both land at the launch's splitter |
| Allocation | four shares totalling exactly 10000 bps |
| Creation event | `TokenCreated` on the Portal, topic0 `0x1d891723…` |
| Trading event | `Swap` on PoolManager `0x8366a39C…`, **filter by pool id in topic 1** |
| Price | StateView `0xF3334192…` `getSlot0(poolId)` |
| PoolId | `keccak256(abi.encode(c0, c1, fee, spacing, hooks))`, hook included |
| Enumerate tokens | `tokenCount()` / `allTokens(i)` on each Portal |
| Is it ours? | `launches(token).creator != address(0)` on any of the four |
| Bonded? | `hook.bonded()`, hook at `launches` word 4. **No `bond()` exists** |
| Sell approval | **`value`.** The surcharge is v3-only, see section 4.2 |
| Token page | `/token/<address>` |

Questions: open an issue, or ask whoever handed you this document.
