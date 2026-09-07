# The Ark: tax-token contracts

Creator-configurable tax tokens on Uniswap v3, for the Arc chain. This document
records what was verified on-chain, which is not always what the original build
spec assumed. That spec lived in `theArk/` and was removed with the rest of the
non-Argus tree; it is in git history if the reasoning behind a decision is ever
wanted.

## Setup

```
make setup     # installs pinned forge-std and OpenZeppelin 5.6.1
make build
make test      # unit tests, no RPC needed
make test-fork # fork tests, needs ARC_RPC_URL (see .env.example)
```

Dependencies are gitignored. OZ is pinned to 5.6.1 to match
`contracts/package.json`, so the Hardhat and Foundry halves of this monorepo
agree on bytecode.

## Arc, verified on-chain 2026-08-29

Everything below was checked against the live chain, not read from docs. Several
items contradict what the repo and the spec assumed, so re-verify before
changing anything that depends on them. `test/fork/ArcFork_Sanity.t.sol` asserts
all of it, so a change on Arc's side fails loudly rather than quietly.

### Uniswap v3 is real, and it is mainnet-only

Arc mainnet is chain **5042**. The repo previously believed it did not exist
(`arcChain` in `web/lib/config.ts` is gated on an unset env var). It does, and it
carries a genuine Uniswap v3 deployment at non-canonical addresses.

It is real Uniswap, not a reimplementation. Recomputing a live pool's address via
CREATE2 from Uniswap's official `POOL_INIT_CODE_HASH` (`0xe34f199b...`)
reproduces the deployed address exactly, so the pool bytecode is byte identical
to upstream. The position manager self-reports "Uniswap V3 Positions NFT-V1".

| contract | address |
|---|---|
| UniswapV3Factory | `0xf0db7b58379503491d857dB50AC9ece64c653918` |
| NonfungiblePositionManager | `0x39654A85A4C05127f5Fd6ED22CAeC077A0fB1377` |
| SwapRouter02 | `0x53BF6B0684Ec7eF91e1387Da3D1a1769bC5A6F77` |
| UniversalRouter | `0x49423aaE94f2daECA4fFc10F68b249160382e596` |
| USDC ERC-20 view (the quote token) | `0x3600000000000000000000000000000000000000` |
| Multicall3, Permit2, CreateX | canonical addresses |

**The same factory address is empty bytecode on Arc testnet (5042002).** There is
no Uniswap on testnet at all, which is why every fork test here pins mainnet.
Starting on testnet is not an option for these milestones.

Fee tiers are canonical (100 to 1, 500 to 10, 3000 to 60, 10000 to 200) and
`slot0()` returns 7 words, the Uniswap shape. None of the Slipstream re-keying
traps recur here.

`factory.owner()` is `0x33f26c5d...`, i.e. **not renounced**. Whoever holds it can
call `setFeeProtocol` and divert up to 25% of swap fees, which are creator and
treasury revenue. This does not block anything but it belongs in user-facing docs.

### The gas token is USDC, at two decimal scales

Arc's native asset IS USDC. It is reachable two ways that are the **same balance**,
not two assets:

* natively at **18 decimals** (`address(x).balance`, `msg.value`)
* through an ERC-20 view at `0x3600...0000` at **6 decimals**

Verified against live addresses: the STEVE/USDC pool held `31622011506000000000000`
natively and `31622011506` through the view, exactly 1e12 apart. In a real swap
every `0x3600` Transfer is mirrored by an EIP-7708 native log at the same ratio.
A contract can `approve` and `transfer` on `0x3600` (proven from a live launchpad
transaction), and receiving `msg.value` credits `balanceOf` with no action taken.

**There is no wrapped native and no wrap step.** That is why SwapRouter02's
`WETH9()` points at `0x8bcEaA40...`, a 53-byte stub that reverts on every call.
Never route through `refundETH`, `unwrapWETH9`, or any `msg.value` path on the
router. The spec's "unwrap WETH to ETH" step simply does not exist here.

The asymmetry that bites: a native transfer can move any wei amount, but the
ERC-20 view cannot represent anything below 1e12. Every value crossing into an
ERC-20 call must be floored to a 1e12 multiple with the remainder retained.
`src/libraries/ArkUnits.sol` is the only place that should know this. Amounts
carry their scale in the name everywhere: `...Native18` or `...Usdc6`.

### USDC's mutating paths are node precompiles, so a plain fork cannot move it

Verified 2026-08-29. `0x3600...0000` is a proxy onto an implementation at
`0xC6AD664ac6679F4Ce74e10E91449C93Ec1ae3cA6` (23,659 bytes) whose mutating paths
call node-level precompiles in the range `0x1800...0000` to `0x1800...0005`. On
chain each of those addresses holds the single byte `0xef`, which is not
executable bytecode: the node implements them natively. revm cannot run `0xef`,
so under `--fork-url` every one of them aborts consuming all gas.

The practical effect is that on a vanilla Arc fork **no USDC transfer works**, so
no Uniswap swap and no NPM mint works either. Two precompiles sit on the hot path
and have to be shimmed in tests (`test/utils/Fixtures.sol` does this):

| address | what it serves |
|---|---|
| `0x1800...0000` | `transfer(address,address,uint256)` `0xbeabacc8` (amount already scaled to 18dp), and `totalSupply()` `0x18160ddd` |
| `0x1800...0001` | `isBlocklisted(address)` `0x8e204c43`, arriving as a STATICCALL |

What still works unshimmed: `approve`, `allowance`, `name`, and `balanceOf`, which
read implementation storage or the native balance. `vm.deal(x, 1000e18)` already
yields `balanceOf(x) == 1000e6`, so the 1e12 identity holds for reads on a fork
with no help.

**Blocklist asymmetry, traced rather than assumed:** `transfer` does NOT consult
the blocklist. `transferFrom` makes exactly ONE `isBlocklisted` call, on the
SPENDER, meaning the `msg.sender` of `transferFrom` and nobody else. Not `from`,
not `to`. So blocking a holder does not stop them moving their own USDC, and in a
router-mediated swap the party checked is the ROUTER.

Both `swapBack()` and the processor's buyback pay pools via `transfer` from
inside `uniswapV3SwapCallback` after a direct `pool.swap()`, never via approve
plus router. Be precise about why, because the tempting stronger claim is false:
approve-plus-router would NOT put our contracts under the check (the router would
be the spender, not us). The real benefit is that the raw-swap design keeps our
contracts off the checked path entirely instead of depending on some third party
router's standing remaining good.

**Do not conflate the two blocklists.** The one above is a contract-level check
inside `0x3600`. Arc separately enforces a blocklist on NATIVE value transfers at
the node level, below the EVM, and a fork emulates neither that nor the shim's
scope. Dividend payouts are native `.call{value:}`, so they are governed by the
node-level one, which means the shim proves nothing about them. Payout failure
handling is tested with a fixture whose `receive()` reverts. The blocklist is the
production reason that path must exist, not the thing the test exercises.

### EVM differences that matter

Arc targets an Osaka baseline. **TSTORE, TLOAD and MCOPY were verified to execute
on mainnet** via an `eth_call` with a state override, so we compile for `cancun`.

That verification was worth doing rather than staying conservative. Under
`shanghai` the UniversalRouter tests **skipped silently**, because UniversalRouter
v2 needs transient storage. The suite was green while never exercising one of the
three router paths section 10 requires. An over-cautious `evm_version` is not a
free safety margin; it quietly removes coverage.

The contracts still use OpenZeppelin's **storage-based** `ReentrancyGuard`. That
is now a portability choice rather than uncertainty: the guarded functions are
keeper entry points rather than the hot path, so the saving would be marginal, and
storage-based bytecode stays runnable on the other chains in this monorepo.

Arc enforces a **blocklist at runtime**. A native send to a blocklisted address
reverts inside the EVM. This is why a failed dividend payout must credit back to
pending and must never revert: it is a real production scenario, not a defensive
nicety.

Also: `PREVRANDAO` is always 0 (no on-chain randomness), base fees go to the block
beneficiary rather than being burnt, and blob transactions are rejected.

## Design decisions worth knowing before reading the code

**The sell tax is best-effort; the buy tax is not.** Uniswap v3 requires the pool
receive exactly the stated amount, so the sell tax is taken as a surcharge from
whatever the seller has left afterwards. With a balance `B`, a sale of `A` and a
rate `t`, the total debit is `A + A*t`; if `A == B` then `A + A*t > B`, so either
the surcharge is zero or the transaction reverts. There is no third option at the
token level.

The rule is therefore not "a 100% exit dodges the tax" but the broader **any payer
whose balance equals the amount it sends to the pool pays zero**. A router holding
exactly the tokens it is about to forward is that case, which covers Universal
Router whenever `payerIsUser` is false (multi-hop, router-funded input) and most
aggregator routes. `test_custodyRouterSell_alsoPaysZeroSellTax` pins this.

| path | sell tax |
|---|---|
| Ark UI sell, partial | paid in full |
| Ark UI sell, 100% of balance | zero |
| Direct `pool.swap`, partial | paid in full |
| Universal Router, single-hop | usually paid in full |
| Universal Router, multi-hop | zero |
| Aggregator with custody routing | zero |

Buy tax is paid on every path with no exceptions, because the pool transfers OUT
and skimming there does not touch the pool's input accounting.

Closing the hole was considered and rejected twice, most recently 2026-08-29 with
the wider leak on the table: requiring `balance >= amount + surcharge` would make
a router selling its entire held balance revert, which is exactly the signal
honeypot scanners key on, and spec section 10 independently requires a 100% sell
to succeed. The chosen answer is to disclose it in the creator UI so creators
weight the buy tax accordingly, not to hide it.

**Swap-back is capped against pool liquidity and can go partial.** The spec as
written could deadlock: its section 6 controller raised the threshold whenever
output disappointed, while the fixed 85% slippage floor blocked ever-larger
sells, so a falling market ratcheted the threshold up until every sell tripped
its own guard and the tax pot stranded permanently. Selling
`min(accumulated, safeCap)` instead of all-or-nothing means the pot always
drains, just in more slices. That controller has since been removed outright
(see the trigger section below), so the cap is now the only price-impact control
and carries more weight than the spec assumed.

**`swapBack()` only ever sells the tax accumulator** held at
`balanceOf(address(this))`. It never touches LP. The graduation LP position stays
locked in the locker.

## Deploying

There are two scripts and picking the wrong one is the most expensive mistake
available here.

**`script/DeployArkInfra.s.sol` is the production path.** It deploys the four
implementations and ArkPortal once, and every launch afterwards goes through the
Portal. Use this.

**`script/DeployArk.s.sol` is a test harness.** It deploys the three
implementations, clones all three before initializing any (they have a circular
dependency), creates and prices the pool, registers it, graduates, and seeds a
full-range position, all without a Portal or a locker.

Do not launch anything real with it, for a reason that is permanent rather than
stylistic: it passes the deploying EOA as `extraExempt[0]` AND as `portal`, and
`ArkTaxToken.initialize` exempts both. That wallet then trades the token tax-free
forever, publicly readable, and there is no setter to undo it. ArkPortal exempts
the locker and itself, which are contracts, and nothing else.

### The deployer key

Never paste it into a chat, and prefer not to put it on a command line where it
lands in shell history. Two options, in order of preference.

**Foundry keystore.** Encrypted at rest, and the key never exists in plaintext on
disk or in history:

```
cast wallet import arkDeployer --interactive    # paste once, set a password
cast wallet address --account arkDeployer       # fund THIS address
forge script script/DeployArk.s.sol --rpc-url $ARC_RPC_URL   --broadcast --account arkDeployer --sender <that address>
```

It lives encrypted at `~/.foundry/keystores/arkDeployer`.

**A gitignored `.env`.** Simpler, plaintext, and `contracts-ark/.gitignore`
already covers `.env`:

```
ARK_DEPLOYER_KEY=0x...
```

then pass `--private-key $ARK_DEPLOYER_KEY`. Acceptable for a throwaway test
wallet, not for one holding anything.

### Token name and ticker

Both default to **random uppercase letters** (8 for the name, 5 for the ticker),
so a test launch cannot squat a real ticker or be mistaken for a product token.
Set `ARK_TOKEN_NAME` / `ARK_TOKEN_SYMBOL` to override for a real launch.

The seed is timestamp, deployer, block number and chain id, deliberately NOT
`block.prevrandao`: on Arc that is always 0, so the reflexive choice would have
produced the same label on every run while looking random.

```
export ARC_RPC_URL=https://rpc.arc-scan.org
export ARK_TOKEN_NAME="Ark Test"   ARK_TOKEN_SYMBOL="ARKT"
export ARK_SEED_TOKENS=200000000000000000000000000   # 200M, 18dp
export ARK_SEED_USDC=100000000                       # 100 USDC, 6dp
forge script script/DeployArk.s.sol --rpc-url $ARC_RPC_URL   --broadcast --private-key $ARK_DEPLOYER_KEY
```

Everything else defaults: 500/500 bps tax, 3000/2000/5000 creator/burn/dividend,
100 bps (1%) protocol fee, permanent duration, 1B supply. All overridable by env, and
`_preflight` refuses to broadcast on the wrong chain, a broken allocation, an
underfunded deployer, a seed larger than supply, or a seed that is not 1e12-clean.

Cost is easy to misjudge in both directions. Gas is trivial, because the native
asset IS USDC at 18 decimals: 1e18 wei is one dollar, so a ~5M gas deploy at 25
gwei is about **12 cents**. The seed liquidity is the only real money.

**This script mints the LP position to the deployer and creates no locker.**
That is the harness behaving as designed, not a missing feature: ArkFeeLocker
exists and is tested, and ArkPortal clones one per launch. A token launched by
this script is a test instrument, not something to point people at.

### Do not try to rehearse this on anvil

The obvious move is `anvil --fork-url` plus a broadcast, and it does not work.
Anvil is revm, so it cannot execute Arc's `0xef` precompiles any more than a
`forge test` fork can, and the run dies on the LP mint's USDC `transferFrom` for
reasons that have nothing to do with the script. The shims that make USDC move
are Foundry cheatcodes, so the only place the full sequence runs before mainnet
is `test/fork/DeployArkScript.t.sol`, which drives the script's own code against
real Arc state.

That rehearsal is not ceremony. It caught a bug a plain deploy would not have:
`amount1 << 192` overflows uint256 at a 200M-token seed, and Solidity truncates
shifts silently rather than reverting, so the pool initialized at 1.5e7 times the
intended price. On mainnet that is a permanent mispricing, unwound by arbitrage
draining the position rather than by a redeploy.

## Watching a launch: tools/holders.mjs

```
node tools/holders.mjs <token> [--rpc URL] [--from BLOCK] [--snipe N] [--json]
```

Who holds the token, how much of the supply, how much we hold, and whether it
got sniped. No dependencies, no indexer, no API key.

There is no holder list on-chain and Arc has no holder API, so this replays every
Transfer log and derives the balances. Three Arc-specific things shape it:
`eth_getLogs` is capped at a 10,000 block span so scans are paged (exceed it and
the node refuses the whole request rather than truncating); native USDC transfers
also emit Transfer logs from the EIP-7708 pseudo-address `0xffff...fffe`, so the
filter must stay pinned to the token's own address; and the deploy block is found
by bisecting on `eth_getCode`, which is about 25 requests instead of the 1,800+ a
scan from genesis would need.

**The replayed balances are checked against a live `balanceOf` for the top
holders,** and a mismatch is reported loudly. A ledger that silently drifts is
worse than no tool, and the usual cause is an over-narrow scan window, so the
message tells you to re-run with `--from <deploy block>`.

It labels what it can work out for itself: the pool, the tax processor, the
dividend tracker, the burn address, the routers, and the deployer (identified as
whoever received the mint). Concentration is reported against **circulating**,
excluding the addresses that cannot sell into the market.

`--snipe N` treats any non-deployer wallet that acquired within N blocks of the
mint as a sniper and reports what share they took. Default 3.

Worth knowing before the next launch: `ArkTaxToken` currently has **no anti-snipe
cap**. potato.fm's token caps wallets at 2% of supply for the first 60 blocks;
The Ark has no equivalent, and on a single-sided launch at a $2,500 start FDV
about $970 buys 30% of supply in the opening block. That belongs in the Portal
work.

## A note on tests that stop checking

**Six** separate times in this project a check, filter or comment kept reporting
success after it had stopped checking anything. None failed. None was caught by
the compiler or by CI. Every one was found by a person reading past a green
checkmark, and every one had a plausible written rationale attached.

That last part is the finding. The comment explaining why a check was right is
exactly what stops the next person asking whether it still is. The most dangerous
artifact here is not a wrong line of code, which tests catch, but a confident
explanation attached to something nobody has re-verified since the explanation
was written.

1. **`test_Withdraw_GasHungryRecipientFailsSoftly`** asserted that a holder's
   balance was *preserved* after a failed payout. It passed. The dividends were
   permanently unreachable by anyone including the holder, which is the thing the
   test existed to rule out. Preserved was never the property worth asserting;
   payable was. It is now
   `test_Withdraw_GasHungryRecipientIsUnreachableByEveryCappedPath`.

2. **A `--skip 'script/*'` flag** was added while a file genuinely did not
   compile, and then carried for several rounds after it was fixed. Every run
   after that reported green while silently not building the deploy script at
   all. A skip flag is a claim about the world that quietly stops being true.

3. **A rename touched string literals inside an absence-test.**
   `"liquidationCeiling()"` became `"swap-backCeiling()"`. That compiles, and the
   test still passes, because it asserts those selectors are *absent* and a
   mangled name is trivially absent. Its sibling corruption put a hyphen inside
   an identifier and failed loudly at compile; this one was invisible precisely
   because it was only in a string.

4. **UniversalRouter tests skipped silently** under `evm_version = "shanghai"`,
   because UniversalRouter v2 needs transient storage. The suite was green while
   never exercising one of the three router paths section 10 requires. An
   over-cautious `evm_version` is not free safety; it quietly removes coverage.

5. **`--skip 'ArkPortalLifecycle*'` matches nothing and reports no error.** It
   needs the full path. Anyone reaching for the short glob concludes `--skip` is
   broken rather than that their pattern is.

6. **A NatSpec `@dev` contradicted its own function body seven lines below it.**
   `dispatch()` was documented as reverting when there was nothing to do, after
   that case had been made a no-op. This one is the worst placed of the six: a
   stale comment beside a guard costs the one reader who opens the file, while a
   stale `@dev` ships through generated documentation to everyone who never
   will, with no way to notice it disagrees with the code.

The shared shape is an assertion whose *subject* can disappear while its form
stays valid. A few habits that would have caught these:

- **Assert the positive.** Check that a skip actually excluded something, that an
  absence-test fails when the symbol is present, that a router path ran, that a
  log recorder can see an event before trusting it not to. "Green" is not
  evidence the instrument was armed.
- **Hunt the class, not the instance.** This is the habit worth taking from the
  six, and it is why the last two were found at all. The first four were tripped
  over. Once the shape was named, someone grepped EVERY revert-related sentence
  in two contracts rather than fixing the one that had been reported, which is
  how the interface docstring surfaced. The rest of that prose held, which is
  also worth knowing: a sweep that finds nothing is a result. Fixing a reported
  instance leaves its siblings in place, and its siblings are by construction the
  ones nobody has tripped over yet.

- Assert the property you actually care about, not the one that is easy to
  observe. "Balance unchanged" and "holder can be paid" are not the same claim.
- Mutation-test anything load-bearing. Every fix in this project is verified by
  breaking the fix and watching the specific test fail; that is the only evidence
  a test checks what its name says.
- Treat a skip, an exclude or a filter as having an expiry. Re-check its premise
  rather than inheriting it.
- On any rename, **grep string literals separately from identifiers.**
  Compilation protects the second and not the first, and absence-tests are where
  the difference hurts.

## Known open risks

Carried forward deliberately. None is a blocker for milestones 1 and 2, but each
is a real thing someone should know before this goes anywhere near mainnet.

**The tax pot can sit, though it can no longer strand permanently.**
`pool.liquidity()` reports in-range liquidity only, so a third-party concentrated
position sitting on the current tick can make the liquidity-aware cap look
generous relative to what is actually available past the tick boundary, and the
85% slippage floor can still trip. `swapBack(uint256 maxTokens)` closes the
deadlock, because a caller can always pick a smaller slice. What remains is that
nothing on-chain surfaces the right slice: a keeper has to notice the no-arg form
is failing and choose a size. That is a trigger-bot responsibility (milestone 4).

**The swap-back trigger is denominated in dollars, not in supply.** It fires once
the accumulated tax is worth `MIN_SWAPBACK_VALUE_USDC6` (ten dollars), derived
from the pool price rather than stored, so the wait is FDV-independent:
`$10 / taxRate` of taxed volume, which is $1,000 at the 1% default and $200 at
5%. The previous rule was a fraction of supply, so its dollar value drifted from
$1 at a $2,500 FDV to $20,000 at $50M, and at the top end it withheld $400,000 of
dividends between sells to amortise about one cent of gas.

The section 6 EMA controller is gone with it, and the reason is worth keeping:
its input was output-per-token, which is dominated by price level rather than by
depth, so a token whose price doubled produced "better output" and the controller
read that as a strong market. It was integrating price drift and reporting it as
market health. `ArkConstants` records the durable form next to the two constants
concerned: the trigger answers "is this worth selling yet" in dollars, the cap
answers "how much can the pool absorb" in reserve fractions, and one number
cannot track two independent things without conflating them.

**Anti-snipe was considered and declined.** There is no max-wallet cap and no
post-graduation window. Nothing prevents a single wallet taking a large share of
supply in the opening blocks; on a single-sided launch at a $2,500 start FDV that
is roughly $970 for 30%. `tools/holders.mjs --snipe N` surfaces it afterwards
rather than preventing it. The absence is a decision, recorded here and in a
comment at the point of enforcement, so it is not re-added as an oversight.

**`MAX_PRICE_IMPACT_BPS = 500` assumes a fee tier of at most 1%.** The constant was
derived against that assumption and holds with roughly 3x margin over the 85%
floor, but the contract never reads `pool.fee()`. Arc's canonical tiers top out at
1% so it is safe today. If the Portal is ever pointed at a different tier, this
needs re-deriving, and nothing will tell you.

**The pre-graduation pool block covers the canonical pool only.** A rogue pool at a
different fee tier is not detectable on-chain, because a pool is just an address.
The canonical one is what graduation seeds and what aggregators route to, so this
is the case that matters, but the guarantee is narrower than "no market can exist
before graduation".

**The dividend tracker runs on a 200k gas budget per transfer leg, and undersizing
it fails silently.** Measured worst case is about 182k, and `syncPool()` at launch
retires the expensive branch, so there is headroom today. But if a future
`setShare` grows past the cap, the failure mode is a swallowed out-of-gas: the
trade still succeeds, the holder's share is never recorded, and `totalShares` is
wrong from that point on. Any change to the tracker must re-check this constant.

**`mainPool` immutability is a cross-contract security assumption.** Both the
tracker and the processor authorise their swap callbacks on
`msg.sender == IArkTaxToken(token).mainPool()`. The token side holds it (portal
only, one-shot, `PoolAlreadySet`, no other writer, tested), but that means any
future change to how the pool is registered is a drain vector in *those* contracts
rather than a config change in this one.

**A blocklisted processor would seal the tax pot, and try/catch does not fix
it.** `_swapBack` pushes its whole native balance to `processTax{value:}` at a
fixed address set at launch. Arc enforces a blocklist at runtime, so if that
processor address were ever blocklisted, every swap-back reverts and the tax
stays as tokens in the token contract, permanently. There is no sweep and
nothing is upgradeable.

Wrapping the push in `try/catch` looks like the fix and is not: it changes only
WHICH asset is stranded, not whether. Revert leaves the tax as tokens forever;
swallow leaves the native proceeds in the token forever. Reverting is marginally
the better of the two, because it fails loudly and stops selling tax into the
market for proceeds that can never leave.

The tracker's and processor's parked payouts have a real fix, `claimTo`, because
that money is already parked with an identified owner to hand it to. The swap-back
push has no equivalent recipient, so this is recorded as accepted rather than
solved. Low probability, permanent if it happens. **`ArgusFeeLocker` has no
`claimTo` and is the exception to that sentence** - see the next entry, which is
the same shape without the escape hatch.

**A creator funds wallet that cannot be paid natively loses the LP fee stream
permanently.** Audit finding A-6, disclosed rather than fixed.

`ArgusPortal` initializes the locker with `p.tax.creatorWallet`, so the address a
creator types on the launch form IS `ArgusFeeLocker.creator`, written once with no
setter. `_push` sends it native with a gas stipend and **never reverts**: a failed
push parks the amount in `claimableNative18` and the harvest carries on, so the
treasury is paid normally and nothing reports a problem. `claim()` then sends to
`msg.sender` at full gas and reverts `NativeTransferFailed()` **on the same
absence**, and this contract has no `claimTo`, so the redirect that rescues the
processor's parked payouts does not exist here. Measured on an Arc fork on the v4
locker, which has the identical shape: **1,172,286 usdc6 lost**, against an
identical amount paid in full in the control where the creator could receive.

The tax leg is not the same. `ArgusTaxProcessor` parks the creator's slice by
design and `claimTo(destination)` redirects it, so a contract that can **call** but
not **receive** recovers that half. The LP fee half has no equivalent and is gone.

Self-selected, and no contract change is proposed: the creator chose the address.
What was missing is that nothing said so, and it is invisible until the money is
gone. `ark-web`'s launch form now probes the address before the launch is signed -
`getCode`, then an `eth_call` carrying empty calldata, which reverts on a contract
with neither `receive()` nor `fallback()` - and refuses the launch on a revert.
**That is a front-end check and not a Portal-side one**, which is the distinction
`DEPLOY_V4.md` §8.8 draws: a launch has no value to send, so the contract cannot
test this, but a read against the deployed address before signing can. It proves an
address cannot be entered; it cannot prove one will accept value later. A
non-payable `fallback()` with no `receive()` passes it and still rejects value, an
address with no code today can hold code tomorrow, and Arc's node-level blocklist
reaches an ordinary EOA the same way.

**The sell tax leaks on custody-routed sells.** Covered in full above.

## Scope

The five contracts and their test matrix, ArkPortal and ArkFeeLocker included,
plus the infra deploy script and the keeper. What is NOT here: a live frontend
wired to these contracts, and third-party contract verification, which is blocked
upstream rather than unbuilt (see VERIFICATION.md: Sourcify does not list chain
5042).

Note that the spec's pre-graduation pool block conflicts with the potatopad
lineage, where the pool is live from block one.
