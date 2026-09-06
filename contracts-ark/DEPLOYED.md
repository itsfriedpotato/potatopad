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

**The Portal's seven**, read back off chain:

| immutable | value |
|---|---|
| `poolManager` | `0x` |
| `positionManager` | `0x` |
| `stateView` | `0x` |
| `tokenImpl` | `0x` |
| `feeLockerImpl` | `0x` |
| `treasury` | `0x` |
| `lockerTreasuryBps` | |

**The rehearsal launch** (`DEPLOY_V4.md` §7), which is the only evidence that
covers all three silent failures at once:

```
throwaway token                     0x
its reward tracker                  0x
isExcluded(portal.poolManager())         <- must be true
payoutAsset()                            <- must be 0x3600000000000000000000000000000000000000
payoutDecimals()                         <- must be 6
```

🔴 **There is no setter for any of the eleven immutables above.** Correcting one
means deploying a new set of five and abandoning every token launched from the
old Portal.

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
