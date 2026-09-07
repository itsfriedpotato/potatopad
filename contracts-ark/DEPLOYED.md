# Argus on Arc mainnet (chain 5042)

## Launchpad infrastructure

Deployed 2026-09-02, blocks 18,817,852 to 18,817,867, by
`0x7d613c6316eDe9d257f3BF512777Cb4Ea4A6beE4`. Total cost 0.4132 USDC at 40 gwei.

| what | address |
|---|---|
| **ArgusPortal** | `0x0F1C7Cb26D6cD36BD4189E41947658b39437587A` |
| ArgusTaxToken impl | `0x122c82cfcA7a3A2227285cC21f4522e8f551DB3A` |
| ArgusTaxProcessor impl | `0x300469B1A69903239048880AEe87bB64d51317Bc` |
| ArgusDividendTracker impl | `0xE12D948844dEb5D87A5185d8499224c2592d4AC3` |
| ArgusFeeLocker impl | `0xB4dFD1C046Da363F17Ab00850F4645e398dE0458` |

Read back off chain after deployment, not copied from the script's own output:
`argusFeeBps()` 100, `lockerTreasuryBps()` 1000, `devBuyMaxBps()` 10000,
`treasury()` `0x934DEA9Ab179De155db10519aA89a8C418C50705`, ~~`tokenCount()` 0~~,
16,048 bytes of code at the Portal.

> **CORRECTION 2026-09-04 - `tokenCount()` IS 1, NOT 0, AND HAS BEEN SINCE
> BEFORE THIS FILE SAID OTHERWISE.** Found by an independent adversarial audit
> (`AUDIT_V4_PORTAL.md`) and re-read live here at head block 19,195,292 rather
> than taken from it. The 0 was true at the moment of deployment and was never
> re-read; a number recorded once and captioned "read back off chain" reads as a
> live fact forever.
>
> ```
> ArgusPortal.tokenCount()              1
> ArgusPortal.getTokens(0, 10)          [0xeCe5cA8bf9220718E5727754026757512212cb3c]
> token.name() / symbol()               "Argus" / "ARGUS"
> token.totalSupply()                   1e27
> launches(token).creator               0x7d613c6316eDe9d257f3BF512777Cb4Ea4A6beE4
> launches(token).tickStart / tickBond  403400 / 372200
> launches(token).tokenIsToken0         false
> launches(token).bonded                true      <- ALREADY GRADUATED
> launches(token).pool                  0x6A3bAcAa6493734c1Ac221EBF42CF530A96C1e02
> token.mainPool()                      0x6A3bAcAa6493734c1Ac221EBF42CF530A96C1e02
> token.graduated()                     true
> token.config()                        (buyTax 100, sellTax 100, creator 10000, burn 0, dividend 0)
> token.balanceOf(mainPool)             1.8173e26   (18.17% of supply still in the v3 curve)
> ```
>
> That `mainPool` is a genuine Uniswap **v3** pool and was checked as one rather
> than assumed: `token0()` `0x3600...0000`, `token1()` the ARGUS token, `fee()`
> 10000, and `factory()` `0xf0db7b58379503491d857dB50AC9ece64c653918`, which is
> Arc's v3 factory in `test/utils/Arc.sol`.
>
> **WHAT THIS CHANGES FOR THE v4 TAX-TOKEN SEAM, which `V4_PORTAL_REPORT.md` §6
> leaves open.** §6 discusses `setMainPool(address)` as a design question about a
> token line with no instances. It is not: there is ONE live, graduated
> `ArgusTaxToken` in production whose `mainPool` is a v3 POOL ADDRESS, and whose
> buy/sell tax rules are keyed on that address (`ArgusTaxToken._update` compares
> `from`/`to` against `mainPool`). Three consequences, none of them hypothetical:
>
> 1. **The seam question is now a MIGRATION question, not only a design one.**
>    Whatever `mainPool` becomes under v4 - a `PoolId`, a hook, or nothing - the
>    answer has to be reachable for a token that is already deployed, already
>    graduated, and already taxing against a v3 address. `ArgusTaxToken` is
>    cloned per launch from an implementation at
>    `0x122c82cfcA7a3A2227285cC21f4522e8f551DB3A`; that implementation is not
>    upgradeable, so a new interface means a new implementation and the live
>    token keeps the old one forever.
> 2. **A v4 launch of this token line cannot reuse `mainPool` at all.** Under v4
>    there is no pool address to pass - every pool lives inside the PoolManager
>    singleton - so a tax rule keyed on an address has nothing to key on. That is
>    the constraint C-11 names, and it now has a production instance behind it.
> 3. **The first-order blocker is still the initializer, not `mainPool`.** The
>    v4 seam is `initialize(string,string,string,uint256,address,address,address,address[])`
>    = `0xc4ee371e`; `ArgusTaxToken.initialize` takes one `InitParams` struct.
>    Different selector, so this live token line could not be `tokenImpl` even if
>    `mainPool` were solved. Both have to move together.
>
> Nothing was deployed to establish any of this - every line above is an
> `eth_call` against `rpc.arc-scan.org`.

### The retired Ark Portal

The pad below was deployed 2026-08-30 at block 18,298,472 and REPLACED by the
one above on 2026-09-02, when the contracts were rebranded Ark to Argus. It is
not upgradeable and has no owner, so it was not migrated: it is simply a second
launchpad that nothing new points at. Anything it launched keeps pointing at it
forever, which is why `tools/checkup.mjs` still names it rather than dropping it.

| what | address |
|---|---|
| ArkPortal (retired) | `0x31198FF00ADE358Ce533e8eA728e25E4810d5756` |
| ArkTaxToken impl | `0xfad4E87b07A0e012e21cB48AdDac252A499a1Efa` |
| ArkTaxProcessor impl | `0xF362f1724c6bC57179F951655852dc2963b7d178` |
| ArkDividendTracker impl | `0xa40F772BD63668EFC938c46d6989a91b01F5D672` |
| ArkFeeLocker impl | `0x1baE1CA2ffb09b7A86e62e0a16E0a12d763E6cEf` |

Its public getter is `arkFeeBps()`, not `argusFeeBps()`. That difference is what
makes the two pads distinguishable on chain with a single call.

Every launch goes through the Portal. The four implementations are cloned per
launch as EIP-1167 minimal proxies, so a token's own bytecode is 45 bytes and
its logic lives at the implementation above. That is why grepping a token's code
for a selector finds nothing: it is a clone.

## The Portal's immutables, read back off chain

Verified against the deployed contract rather than taken from the script's own
output, because a script printing its inputs proves nothing about what landed.

| immutable | value | meaning |
|---|---|---|
| `treasury` | `0x934DEA9Ab179De155db10519aA89a8C418C50705` | receives the tax protocol fee and the locker's LP-fee share |
| `argusFeeBps` | 100 (1%) | protocol cut of the TAX stream |
| `lockerTreasuryBps` | 1000 (10%) | protocol cut of LP fees; the creator takes the other 90% |
| `devBuyMaxBps` | 10000 (no cap) | a creator may buy up to 100% of their own supply inside `launch()` |

**There is no setter for any of them.** The Portal has no owner, no pause and no
upgrade path. Correcting one means deploying a second Portal, and tokens
launched by this one keep pointing at this one.

## Argus v4 - NOT DEPLOYED

**Nothing of the v4 line is on chain, on any network, as of 2026-09-06.** This
section exists so the absence is recorded rather than inferred from a missing
table, and so whoever deploys has the shape to fill in.

The v4 line is a DIFFERENT PRODUCT from the tax line above, not a newer version
of it: no transfer tax, a Uniswap **v4** pool inside the PoolManager singleton
rather than a pool contract of its own, no bonding milestone, and holder rewards
funded from outside the token instead of by a tax. The two pads share no
contract, no ABI and no environment variable.

The deploy path is `script/DeployArgusV4.s.sol` and the runbook is
`DEPLOY_V4.md`. Do not deploy from anything else, and do not deploy without
running the fork rehearsal and the live rehearsal launch that runbook requires -
**three of the launch token's four permanent immutables are SILENT when
miswired, and none of the four is repairable.**

Fill this in AFTER the deploy, by reading each value back off chain per
`DEPLOY_V4.md` §6. A value copied from the broadcast log is a value nobody
read.

| what | address | runtime extcodehash |
|---|---|---|
| **ArgusV4Portal** | `0x` | `0x` |
| ArgusV4LaunchToken impl | `0x` | `0x` |
| ArgusV4RewardTracker impl | `0x` | `0x` |
| ArgusV4FeeLocker impl | `0x` | `0x` |
| ArgusV4LaunchConfig | `0x` | `0x` |

Deployed at block `______` on chain **5042** by `0x______`.

**The token implementation's four permanent immutables**, read back off chain:

| immutable | value | must equal |
|---|---|---|
| `trackerImpl` | `0x` | the ArgusV4RewardTracker above |
| `poolManager` | `0x` | `0x8366a39CC670B4001A1121B8F6A443A643e40951` |
| `quoteAsset` | `0x` | `0x3600000000000000000000000000000000000000` |
| `launchConfig` | `0x` | the ArgusV4LaunchConfig above |

**The Portal's eight**, read back off chain. It was seven until the dev buy
landed; `devBuyMaxBps` is the eighth, it is permanent like the rest, and
`DEPLOY_V4.md` §6 item 6 already asks for it:

| immutable | value |
|---|---|
| `poolManager` | `0x` |
| `positionManager` | `0x` |
| `stateView` | `0x` |
| `tokenImpl` | `0x` |
| `feeLockerImpl` | `0x` |
| `treasury` | `0x` |
| `lockerTreasuryBps` | |
| `devBuyMaxBps` | |

**The rehearsal launch** (`DEPLOY_V4.md` §7), which is the only evidence that
covers all three silent failures at once:

```
throwaway token                     0x
its reward tracker                  0x
isExcluded(portal.poolManager())         <- must be true
payoutAsset()                            <- must be 0x3600000000000000000000000000000000000000
payoutDecimals()                         <- must be 6
```

🔴 **There is no setter for any of the twelve immutables above.** Correcting one
means deploying a new set of five and abandoning every token launched from the
old Portal.

## The v4 HOOKED line — NOT DEPLOYED, and its provenance recorded in advance

**Nothing below is on chain.** `script/DeployArgusV4Hooked.s.sol` exists and has
been rehearsed on a fork at pin 19,370,000; no transaction has been broadcast on
any network. This section is here **before** the deploy rather than after it,
because one of its five lines cannot be recovered afterwards.

### 🔴 The hook creation-code hash, and why it is written down now

`ArgusV4HookedPortal` CREATE2s an `ArgusV4TaxHook` **per launch**, from a copy of
the hook's creation code frozen into the Portal's own runtime at the Portal's
compile time. A pool's `PoolKey` names its hook forever and no relocation route
exists (`AUDIT_HOOK_PERMANENCE.md`: twenty-one driven, none works), so the hook
address a set of inputs produces is part of the deployment's identity.

**Verification is impossible on this chain** (item 3 below), so if the compiler
settings are not recorded at deploy time, a later recompilation that produces
different creation code — and therefore different hook addresses — cannot be
told apart from a wrong deployment.

Measured from this tree after the opening tax was routed to the treasury rather
than into the splitter's four buckets (`AUDIT_TAX_HOOK_ANTISNIPE.md` F-1):

```
hook creation code keccak256 (no constructor args)
  0xc1d86d94708c4703c70654b7adfda55a51e8dca68d55c51aca8d43a0b63dc46a
solc              0.8.24+commit.e11b9ed9
evm_version       cancun
optimizer         enabled, runs = 200
creation code     4,899 bytes
```

🔴 **THIS BLOCK HAS ALREADY GONE STALE ONCE, AND THAT IS THE POINT OF IT
RATHER THAN AN ARGUMENT AGAINST IT.** It was first written on
`build/v4-hooked-deploy-script` as
`0xeae11c89800d11e11ae23609267f4a401b82f1784c342cbe70566603bc2633af`, over
4,019 bytes of creation code. The anti-snipe window added 398 bytes and moved the
hash to `0xb2af446399b157bafbd52085f73de82a8aba91a41966fb0a2a134d29c0d17125` over
4,417 bytes. Routing the opening tax to the treasury, and exempting the splitter's
own crank from it, then added 482 more and moved it to
`0x4674f401cfd202a09d82f7a8670b8f92cef1810e1cf41d5c689e6cd1a4cbc99d`. Recording
the Pons distinction and the window's block-time decision in the natspec then
moved it again, to the value above, at an IDENTICAL 4,899 bytes: comment-only
edits change the CBOR metadata trailer and therefore the address, which is why
the hash rather than the length is the load-bearing half of the pin. Each of those moved every hook address that every set of
launch inputs produces. Nothing failed to compile and no test in `src/` noticed,
because the hook's bytecode is not a signature. What noticed was
`test/fork/HookSaltMinerCrossCheck.t.sol`, whose fixture each change invalidated
in exactly the way it was built to, and `test/HookCreationCodePin.t.sol`, which
exists so the failure arrives without an RPC.

The second move also added a CONSTRUCTOR ARGUMENT, the treasury address, which
the first did not. So it moved `hookInitCodeHash(splitter, taxBps)` for every
pair as well as the bare creation code, and a miner holding either number from
before is holding a dead one.

So: **any edit to `ArgusV4TaxHook`, however small, moves this hash.** Re-measure
this block and regenerate the miner fixture in the same commit.

🔴 **AND SO DOES A BUILD FLAG THAT TOUCHES NO SOURCE AT ALL.** `--libraries`
moves it. Measured on this tree: the same sources built with and without
`--libraries src/libraries/ArgusV4DevBuy.sol:ArgusV4DevBuy:<any address>` give
4,899 bytes both times — **identical to the byte** — and different creation code.
The whole difference sits inside the CBOR trailer, because solc records the link
map in `settings.libraries` and the trailer hashes the settings. `ArgusV4TaxHook`
neither uses that library nor imports it; the flag alone is enough. So the three
settings listed above are not the whole of what this hash depends on, and the
byte count beside it is silent on this one, which is the second time the length
has turned out to be the weaker half of the pin. `DEPLOY_V4.md` §2.1.2 says not
to pass the flag; `test/HookCreationCodePin.t.sol` and `test_F3` in
`test/fork/DeployArgusV4HookedScript.t.sol` are what go red when somebody does,
and a `forge script` run does neither, so on a deploy the eye check is the hash
the script prints against the one above.

The hash is a property of this tree, **not of a chain** — it is valid before any
deploy and it is what a future verifier re-derives. When the line is deployed,
add the Portal address it is bound to; the deploy script prints all five lines
together and refuses the run unless the Portal it just built agrees with them.
`test_F1`/`test_F2`/`test_F3` in `test/fork/DeployArgusV4HookedScript.t.sol`
re-derive it from three independent sources.

### The registry decision, recorded because nothing recorded it

**The hooked line gets its OWN `ArgusV4LaunchConfig`.** It does not share the
hookless line's. Consequence: day-one reward population is zero, so a launch at
`dividendBps = 0` works and a launch at `dividendBps != 0` reverts
`InvalidConfig` until that creator calls `setConfig`. Sharing the hookless
registry would instead have made every creator who *ever* set a reward mode there
unable to launch here at `dividendBps = 0`. Full argument and the measurement:
`ARGUS_V4_HOOKED_DEPLOY_SCRIPT.md` §4.

### `treasuryBps` is 1000 and the script asserts the exact value

`ArgusV4HookedPortal`'s constructor bounds it to `[1, 3000]`; the deploy script
refuses anything but `INTENDED_TREASURY_BPS = 1000`. The bound was widened from
`[1, 1000]` deliberately and that cost typo coverage — `3000` is one keystroke
from `1000`. **The script is the typo defence, not the contract.**

## Still outstanding

1. **The treasury has never been used** (nonce 0, zero balance at deploy time).
   Confirm the key is held before revenue accrues to it. It is immutable.
2. **Nothing is cranking.** `swapBack()`, `dispatch()`, `collect()` and
   `distributeDividend()` are permissionless and only happen because something
   sends them. `tools/sweep.mjs` does this and has never run for real. Until it
   does, tax accrues as tokens inside each token and LP fees accrue inside the
   position: nothing is lost, nothing is paid, and from outside it looks like a
   plain token.
3. **Verification is impossible on this chain today.** arc-scan verifies through
   Sourcify, and Sourcify lists Arc TESTNET (5042002) but not mainnet (5042).
   See VERIFICATION.md.
4. **The USDC shim gap.** All 69 fork tests move USDC through a stand-in,
   because Arc's USDC mutating paths are node precompiles revm cannot execute.
   Arc's node-level blocklist on native sends cannot be emulated at all, and
   every payout in this system is a native call. The first real launch is what
   closes that, which is why it should be a cheap one.
