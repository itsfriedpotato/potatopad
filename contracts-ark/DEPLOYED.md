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

## The v4 HOOKED line — SUPERSEDED SAME DAY. Read the section below it.

🔴 **`0x056B278e` IS NOT THE LIVE PORTAL.** It was deployed at block
19,663,707 and replaced hours later, at block 19,671,025, by a Portal with
SEPARATE BUY AND SELL TAX LEGS. The first one charged a single rate on both
sides of a trade, which was not what the product wanted; separating them
changes `ArgusV4TaxHook`, and a hook change is a new Portal because the hook's
creation code is frozen into the Portal's own runtime and cannot be replaced.

**Nothing was ever launched on it** — `tokenCount()` reads 0 — so it is
abandoned rather than supported, and no token points at it. The 0.617 USDC it
cost is spent. Everything below describes it and is kept for the record.

### The superseded deploy, 2026-09-07, blocks 19,663,687-19,663,707

**This is live on Arc mainnet.** Deployed by
`0x7d613c6316eDe9d257f3BF512777Cb4Ea4A6beE4`, the deployer of record, in seven
transactions costing 0.617 USDC total at 40 gwei.

Everything below the addresses was written BEFORE the deploy, which is why the
hook creation-code hash could be checked against the chain rather than taken from
it. The deploy printed `0xc1d86d94…` and this file already said `0xc1d86d94…`.

### The addresses

| contract | address | runtime extcodehash |
|---|---|---|
| `ArgusV4DevBuy` (library, CREATE2) | `0x45Ac73afe111526dFE26a9378B26cbbd81918811` | — |
| `ArgusV4LaunchConfig` | `0x3AB90189Ddfc9a431ef79727878A1A9Ede2D793F` | `0x8a54129fd839ee81050e9ee37b3c135dcf3150b22be1eed33d2acb767e51628f` |
| `ArgusV4RewardTracker` (impl) | `0x492e7AC692AE046ecE4B947Cd5eC4D24BD7924b3` | `0x010f60c54e17ed11d3476328cc14a594cc927a5307bde24d236a92cf6e559142` |
| `ArgusV4LaunchToken` (impl) | `0xbADaC165AAc2A21485E456CB27571F2295e0A8eE` | `0xa4f9fd49f62c005516ee80790309b01c3f1b379a835c3cacd5f832deb3fa6f2a` |
| `ArgusV4HookedLocker` (impl) | `0xa6a816FA21BbCa12057317CD8f8DA726D7ae29B5` | `0x1c32d6a206b7fc633a574c8c3dd416ac558082fb633a97a81e0d4b57b7e9476d` |
| `ArgusV4HookedSplitter` (impl) | `0xa5846F00C180c04Ad5f135b67F703a6f3eB318C3` | `0x4314c5124f5cfe28a6503a3be7097a63d1a2c68a8bf7620c2d200c38461ec867` |
| **`ArgusV4HookedPortal`** | **`0x056B278ebB887561249bb05315CEbbb1736CEadF`** | `0xe244343967c1fa0311f8bcfc12b4614a7b704825e28459c6a5d81f60dc0364e4` |

Deploy transactions, in order:
`0xa1d97dd823031f9f7a4b79292dada1bebc17f7bb06bb3b01f731a96da0a7f2be` (library),
`0xc8650bc82789f639f342f7bdbc8938de90e1a043852d8956a53e831bef785a87`,
`0x936988b8f2d8eeb300a9dcd07e62f5ec021ec2477a414cbacccde850f3629abf`,
`0xc87971615965f757737c9d87d31b781a49d111f1b28af3e2d0787db6320b5daa`,
`0x79ccdc3b8ca97c0044b118e088bd06e504fae97b3bf52677be99947a9b884a1a`,
`0x0612bd874a9b7a77bf089a99eb1e521c25ae31a590707b04910b90ba3fd9487e`,
`0x6e8e09c944b9093f31dd88152eed50ff8c0ea0b1c56b389b05625a419edaa01e`.

### The Portal's ten immutables, read back off chain after the deploy

Read with `cast call` against `0x056B278e…`, not copied from the deploy log:

```
1  poolManager      0x8366a39CC670B4001A1121B8F6A443A643e40951
2  positionManager  0x6049c9a0e26405C0985f9E3685C87d0aE917f82B
3  stateView        0xF3334192D15450CdD385c8B70e03f9A6bD9E673b
4  tokenImpl        0xbADaC165AAc2A21485E456CB27571F2295e0A8eE
5  lockerImpl       0xa6a816FA21BbCa12057317CD8f8DA726D7ae29B5
6  splitterImpl     0xa5846F00C180c04Ad5f135b67F703a6f3eB318C3
7  quoteAsset       0x3600000000000000000000000000000000000000
8  treasury         0x934DEA9Ab179De155db10519aA89a8C418C50705
9  treasuryBps      1000
10 devBuyMaxBps     10000
```

Portal runtime on chain: **24,126 bytes**, which is what `forge build --sizes`
measures for this tree. EIP-170 margin 450.

### 🔴 `devBuyMaxBps` is 10000, and that means the supply cap is OFF

This was a decision, not an inherited default, and it was made in answer to the
question this file's predecessor and the deploy script's own postflight both
asked out loud. The previous 2000 came from the HOOKLESS line's worked `.env`.

At 10000 the guard reads `tokensOut > supply`, which no swap can satisfy, so the
branch is unreachable: **a creator may buy as much of their own token as the
price bound allows, inside `launch()`, before the pool is visible to anybody.**

What still bounds an opening buy is `DEV_BUY_MAX_TICK_MOVE`, 13,863 ticks =
4.00x of price travel, and it is the better-behaved instrument: it stops the swap
and refunds the remainder, where the supply cap reverted the whole launch.

It is immutable. Restoring a cap means deploying a new set.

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
deploy and it is what a future verifier re-derives. The deploy script prints all
five lines together and refuses the run unless the Portal it just built agrees
with them.

🔴 **BOUND TO PORTAL `0x056B278ebB887561249bb05315CEbbb1736CEadF`**, as of the
2026-09-07 deploy. The five lines the broadcast printed:

```
hook creation code keccak256 (no constructor args)
  0xc1d86d94708c4703c70654b7adfda55a51e8dca68d55c51aca8d43a0b63dc46a
solc              0.8.24
evm_version       cancun
optimizer         true, runs=200
bound to Portal   0x056B278ebB887561249bb05315CEbbb1736CEadF
```

That hash is identical to the one recorded in this file before the deploy, and
identical across three separate rehearsals run from two different senders. It was
therefore checked rather than transcribed, which is the whole reason this block
was written in advance.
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

## SUPERSEDED — the 9%-ceiling deploy, block 19,671,025

🔴 **`0xfA6d6aB9` IS NOT THE LIVE PORTAL EITHER.** It capped the creator's tax
at 900 bps, which made the create screen's slider read 9 where the product says
10. Raising the ceiling changes `ArgusV4TaxHook`, and a hook change is a new
Portal. `tokenCount()` is 0; nothing points at it. Kept for the record.

### The superseded 9%-ceiling deploy, block 19,671,025

Deployed by `0x7d613c6316eDe9d257f3BF512777Cb4Ea4A6beE4`, the deployer of
record, in seven transactions costing **0.472 USDC** at 32 gwei.

### The addresses

| contract | address | runtime extcodehash |
|---|---|---|
| `ArgusV4LaunchConfig` | `0xAA3F5048f72ECB6168A396d12cCd702e167deDaB` | `0x8a54129fd839ee81050e9ee37b3c135dcf3150b22be1eed33d2acb767e51628f` |
| `ArgusV4RewardTracker` (impl) | `0xe227FDf6CA090aaCaB653c3742413b5922c6E8ba` | `0x010f60c54e17ed11d3476328cc14a594cc927a5307bde24d236a92cf6e559142` |
| `ArgusV4LaunchToken` (impl) | `0xfb4acd4a56226FdD340E98E8efd7c714F3508a9c` | `0x737f71c47c330afb6cf699dac735315f7ba22e9808952ee8f5842b6e10c14081` |
| `ArgusV4HookedLocker` (impl) | `0xfb61b177f1D753f341Fcb01750E4896eC8275267` | `0x10c51f9f34f301f0cd48793f8a6494078ea01cc95a091d0de953cf839b09a146` |
| `ArgusV4HookedSplitter` (impl) | `0x1bE0734cc27E85D4F0edF59D448B591216f212EE` | `0xa60a4b090d17bfa5350c51f9845767e978f5e6c2fc382cfb8915ccb160c0eb03` |
| **`ArgusV4HookedPortal`** | **`0xfA6d6aB94D60e460e977eFD805d4b7912af607e2`** | `0x0ed292b815b922e3bf3834b2db1decb59bc681aa4bee3b47f6dcf2c524b9b763` |

`ArgusV4DevBuy` and `ArgusV4Curve` are delegatecall libraries, deployed and
linked by forge in the same run. **`ArgusV4Curve` is new to this deploy** and
exists for EIP-170: separating the tax legs cost the Portal 810 bytes and put
it 360 OVER the 24,576 limit, so the two largest pure functions on the launch
path were moved out. Portal runtime on chain is **24,202 bytes**, margin 374.

### 🔴 THE HOOK PROVENANCE — the five lines that cannot be recovered

```
hook creation code keccak256 (no constructor args)
  0x5de150b92afe572bf40250ac1466b593d94cafaf0bf0274ce0a915685a50ad32
solc              0.8.24
evm_version       cancun
optimizer         true, runs=200
bound to Portal   0xfA6d6aB94D60e460e977eFD805d4b7912af607e2
creation code     5,331 bytes
```

The hash was CHECKED rather than transcribed: `test/HookCreationCodePin.t.sol`
already carried it before the broadcast, and the dry run and the broadcast both
printed it. Arc cannot verify source, so this is the hook line's only identity.

### The Portal's ten immutables, read back off chain after the deploy

```
1  poolManager      0x8366a39CC670B4001A1121B8F6A443A643e40951
2  positionManager  0x6049c9a0e26405C0985f9E3685C87d0aE917f82B
3  stateView        0xF3334192D15450CdD385c8B70e03f9A6bD9E673b
4  tokenImpl        0xfb4acd4a56226FdD340E98E8efd7c714F3508a9c
5  lockerImpl       0xfb61b177f1D753f341Fcb01750E4896eC8275267
6  splitterImpl     0x1bE0734cc27E85D4F0edF59D448B591216f212EE
7  quoteAsset       0x3600000000000000000000000000000000000000
8  treasury         0x934DEA9Ab179De155db10519aA89a8C418C50705
9  treasuryBps      1000
10 devBuyMaxBps     10000
```

The reward registry is reachable without being written down anywhere:
`Portal.tokenImpl().launchConfig()` answers `0xAA3F5048f72ECB6168A396d12cCd702e167deDaB`,
which is how the front end finds it and why it cannot point at the hookless
line's registry by mistake.

### What changed from the superseded line

- **Two tax legs.** `buyTaxBps` and `sellTaxBps` are separate immutables on the
  hook. Direction is read off the pool key against `quoteAsset`, so it is
  correct in both currency orderings.
- **A launch may not tax neither side.** `ZeroTaxNotAllowed`, refused by the
  hook and again by the Portal. ONE leg may be zero; both may not.
- **`launch` and the params moved.** Params gained `sellTaxBps`;
  `hookInitCodeHash` and `predictHook` each take both legs. A miner holding the
  old two-argument shape mines addresses this Portal will not accept.

### The whole state-changing surface, for the record

Portal: `launch`, `unlockCallback`. Hook: `afterSwap`, `beforeInitialize`.
Splitter: `initialize`, `bindRange`, `distribute`, `claim`, `unlockCallback`.
Locker: `initialize`, `bindPosition`, `addLiquidity`, `collect`. There is no
owner, no pause, no upgrade path, and nothing that repoints a fee destination.
`initialize` on the splitter and the locker is one-shot and runs in the same
transaction as the launch.


## 🔴 THE LIVE v4 HOOKED LINE — DEPLOYED 2026-09-07, block 19,674,154

Third and current. Deployed by `0x7d613c6316eDe9d257f3BF512777Cb4Ea4A6beE4` in
six transactions costing **0.309 USDC** at 21.5 gwei. Six, not seven: the two
delegatecall libraries were already on chain at the same CREATE2 addresses from
the previous run, so forge linked rather than redeployed them.

| contract | address |
|---|---|
| `ArgusV4LaunchConfig` | `0x6B661985cEC6eCdEbc226FE40d933AE98e130dCc` |
| `ArgusV4RewardTracker` (impl) | `0xc13eC3f38bEECD328C5ffdFb9cbD2d07690916DF` |
| `ArgusV4LaunchToken` (impl) | `0xF1d91a27caE1df584DE92C3Bf042f5B81AC505f5` |
| `ArgusV4HookedLocker` (impl) | `0xa60D22074F79434EeF340d9D5f40Af7489a5773B` |
| `ArgusV4HookedSplitter` (impl) | `0x0Bf404B3deB3209684227Ed47a2E9333a7b03f1C` |
| **`ArgusV4HookedPortal`** | **`0x7A17Ab0106C46C0be30623F3EB7F299CC0058338`** |

Runtime extcodehashes, in that order:
`0x8a54129f…`, `0x010f60c5…`, `0x068639bb…`, `0x600118df…`, `0x1cb177e4…`,
`0x4e6f7b21…` (full values in `broadcast/DeployArgusV4Hooked.s.sol/5042/`).

### 🔴 HOOK PROVENANCE — the five lines that cannot be recovered

```
hook creation code keccak256 (no constructor args)
  0xbe285d66e7f6235996d54f8a1c9ade2ddaf1864e3da35202f52f53bb9cca7e41
solc              0.8.24
evm_version       cancun
optimizer         true, runs=200
bound to Portal   0x7A17Ab0106C46C0be30623F3EB7F299CC0058338
creation code     5,331 bytes
```

Checked, not transcribed: `test/HookCreationCodePin.t.sol` carried this hash
before the broadcast, and the dry run and the broadcast both printed it.

### Read back off chain after the deploy

```
treasury      0x934DEA9Ab179De155db10519aA89a8C418C50705
treasuryBps   1000
MAX_TAX_BPS   1000     <- the CREATOR's ceiling, 10%
devBuyMaxBps  10000    <- supply cap disabled, deliberately
registry      0x6B661985cEC6eCdEbc226FE40d933AE98e130dCc
              (Portal.tokenImpl().launchConfig(), never hardcoded)
```

**A trader pays at most 11%:** the creator's 10% plus the pool's own 1% LP fee,
which is charged on every trade and is not the creator's. `totalFeeBpsOf` tops
out at 1100 and publishes both legs separately.

### The three deploys of 2026-09-07, and why each needed a new Portal

Every one is a change to `ArgusV4TaxHook`, whose creation code is spliced into
the Portal's own runtime at the Portal's compile time. There is no route to
amend a hook in place, so each is a new set.

| Portal | what changed | tokenCount |
|---|---|---|
| `0x056B278e` | first deploy, ONE tax rate on both sides | 0 |
| `0xfA6d6aB9` | separate buy and sell legs, creator ceiling 9% | 0 |
| **`0x7A17Ab01`** | **creator ceiling 10%** | **live** |


### The BOND MILESTONE line — DEPLOYED 2026-09-07

Deployed at block **19,690,658**, tx `0x1cedd8c2278869819d4ccccf1253cd491043246185618f7522c1e72be04b245a`,
from `0x7d613c6316eDe9d257f3BF512777Cb4Ea4A6beE4`, 0.488 USDC of gas across
seven transactions. The block above describes the OLDER line and is not to be
overwritten; both are live and both have tokens on them.

```
ArgusV4HookedPortal     0xa36c443A797771Df82533B8B4A86F0AFfd970862
ArgusV4LaunchConfig     0x9b7045a47a2884AFDC214B98828093D9611f744b
ArgusV4RewardTracker    0x9691c9a7f56F0A453BA26a8C6a75A306e6f581d9
ArgusV4LaunchToken      0x0d8b98C33C80d7f376e503d5801fBf9717b682Da
ArgusV4HookedLocker     0x602A6bb75C26d6f8B17d83e9A0a4F66D7AA0a13D
ArgusV4HookedSplitter   0x8557DF2c0aa88218e581cD455421D2F52a572854

treasury                0x934DEA9Ab179De155db10519aA89a8C418C50705 @ 1000 bps
devBuyMaxBps            10000  (the supply cap is DISABLED on this line)
Portal runtime          24,324 bytes, margin 252
Portal extcodehash      0x3303ff997109223149c08fbbca6b34cba95dc860699be835d83fd76e5a302acb

hook creation code keccak256 (no constructor args)
  0x20806181287d15cdaffed9d21305db8ee98fdcbfe3c8bb252884e912d3db85ae
solc              0.8.24
evm_version       cancun
optimizer         true, runs=200
bound to Portal   0xa36c443A797771Df82533B8B4A86F0AFfd970862
creation code     6,078 bytes   (was 5,331; +747)
```

**🔴 THE HOOK PIN MOVED THREE TIMES ACROSS THE DEPLOY RUNS, AND THAT WAS NOT
NON-DETERMINISM.** Three consecutive runs of the same script printed
`0x9c0e9a3e…`, then `0xf9ced1b5…`, then `0x20806181…`. The hook links no
library and has no constructor args in this hash, so the obvious readings —
a metadata drift, an unlinked placeholder — were both wrong. The cause was
mundane and worth recording because it is invisible from the output: the hook's
SOURCE was being edited between runs, in the same worktree, while the operator
was re-running the deploy. Each run compiled a different tree. Only the third
run broadcast, so the recorded pin is the one that matters, and it was
confirmed after the fact by hashing `type(ArgusV4TaxHook).creationCode` from
the committed tree and getting the same value.

The lesson is not about hashing. **A deploy script's output is a statement about
the tree at the instant it compiled**, so a shared worktree with an agent editing
in it can produce a provenance block that describes no commit. Freeze the tree
before broadcasting.

**Verified on chain after deployment**, not taken from the script's own output:
`LAUNCH_STRUCT_WORDS()` answers **10**, `treasury()` is `0x934DEA9A…`,
`treasuryBps()` is **1000**, and the first launch on it records
`tickBond 376400` against `tickStart 405400` with its hook reporting
`bondBound true`, `bonded false`.

**There is no `verify-hook-provenance.mjs`.** The deploy script's natspec says
`tools/v4-hooked-deploy/verify-hook-provenance.mjs` re-derives this hash from the
recorded settings and the committed source. That file does not exist; the
directory holds `mutants.json`, `prove-deploy-mutants.mjs` and
`prove-restore-safety.sh`. Re-derive it by hand until somebody writes it:
`cast keccak $(jq -r .bytecode.object out/ArgusV4TaxHook.sol/ArgusV4TaxHook.json)`.

**Every salt mined against `0xbe285d66…` is dead for this Portal.** The +747
bytes are `bindBond`, the `afterSwap` latch and the try/catch'd `extsload` tick
reader.
`hookInitCodeHash`'s SIGNATURE is unchanged — it is still
`(splitter, buyTaxBps, sellTaxBps)` — so the miner's inputs and
`tools/hook-salt-miner/` do not change, only the hash they produce.

**Why the milestone needed the hook at all.** Nothing else in this system runs
on a trade. The Portal has three non-view entry points and none is reachable
from a swap; the splitter and locker are never called during one, because the
tax is a `take` and a transfer rather than a call. A permissionless `bond()`
crank could therefore only observe the price when somebody chose to look, and a
crossing that begins and ends inside one block would be missed by every
observer. The measured alternative is recorded here so it is not re-proposed:
the hook latch AND a Portal-side crank together put the Portal 468 bytes OVER
EIP-170, because the hook's creation code is spliced into the Portal's runtime
one byte for one. Only one of them fits, and the crank is the one the hook makes
unnecessary.

| Portal shape | Portal runtime | EIP-170 margin |
|---|---|---|
| crank only, `bonded` in the Portal's struct | 24,180 | 396 |
| hook latch **and** the Portal keeps `bond()` | 25,044 | **-468, does not build** |
| **hook latch, no crank** (this one) | **24,324** | **252** |

The 252 is after a `try`/`catch` around the `extsload` (23 bytes) and after
dropping a redundant `BondBound` log (54 bytes back). `afterSwap` runs inside
`PoolManager.swap`, where a revert makes the pool permanently untradeable, so
the read degrades to "not bonded on this swap" rather than importing another
contract's failure into that frame. The latch is retryable, so the cost of the
degraded path is a delay and the cost of the alternative is the pool.

> 🔴 **2026-09-08 — THE SIZE HALF OF THAT ARGUMENT IS RETIRED. THE OTHER HALF IS
> NOT.** The table above describes the Portal at `0x7A17Ab01…`, which is on chain
> and does not change; it is left exactly as it was. What changed is `src/`:
> `feat/portal-hook-blob-extraction` moves the hook's creation code out of the
> Portal's runtime into a store contract the constructor deploys, measured
> **24,355 → 17,594 bytes, margin 221 → 6,982**. So "only one of them fits" is no
> longer true of the source, and a future Portal could carry the latch and a
> crank together.
>
> **THAT DOES NOT MAKE THE CRANK A GOOD IDEA, AND NOTHING HERE SAYS IT DOES.**
> The paragraph above the table gives a SECOND, independent reason: *"a crossing
> that begins and ends inside one block would be missed by every observer."* The
> extraction is silent on that. It restores the option; it does not restore the
> case. Do not read a size measurement as a design decision.

## Still outstanding

1. **The treasury holds a balance and is confirmed reachable.**
   `0x934DEA9Ab179De155db10519aA89a8C418C50705` is an EOA (code `0x`) holding
   360.4 USDC at deploy time and is not on Arc's node-level blocklist
   (`isBlocklisted` → false on `0x1800…0001`). Holding a balance it received is
   empirical proof it can receive, which is a stronger check than the blocklist
   read on its own, since a known-good address also reads `false`. Confirm the
   KEY is held; the address is immutable.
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
