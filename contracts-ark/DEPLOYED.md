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

## Argus v4 HOOKLESS - NOT DEPLOYED

⚠️ **This section is about the HOOKLESS v4 line — `ArgusV4Portal`,
`ArgusV4FeeLocker`, `script/DeployArgusV4.s.sol`. It is a different set of
contracts from the four `ArgusV4HookedPortal` deploys recorded further down, all
of which ARE on chain.** The heading used to read "Argus v4 - NOT DEPLOYED",
which four live Portals later reads as a flat contradiction of the rest of the
file. Nothing about the hookless line has changed; only the heading was too
broad for the document it now sits in.

**Nothing of the v4 HOOKLESS line is on chain, on any network** — re-checked
2026-09-09, and the address table below is still empty, which is the check. This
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

## THE HOOKED PORTALS, the map, before the sections that describe them

🔴 **2026-09-11: SIX HOOKED PORTALS, NOT FOUR.** This heading read "THE FOUR
HOOKED PORTALS" and the paragraph under the table below ends "Portal #5, when it
happens, makes three." Portal #5 happened at block 20,081,606 and Portal #6 at
block 20,240,260, so the map is extended here rather than rewritten: the
2026-09-09 table below is left exactly as it was read. Read from chain 5042
through `rpc.arc-scan.org` at head block **20,243,744** (2026-09-11T03:16:43Z):

| # | Portal | runtime | EIP-170 margin | `tokenCount()` | `MAX_TAX_BPS()` | `LAUNCH_STRUCT_WORDS()` | state |
|---|---|---|---|---|---|---|---|
| 3 | `0x7A17Ab0106C46C0be30623F3EB7F299CC0058338` | 24,202 | 374 | 1 | 1000 | reverts | live |
| 4 | `0xa36c443A797771Df82533B8B4A86F0AFfd970862` | 24,324 | 252 | **22** | 1000 | 10 | live |
| 5 | `0x07a688a001f416cC433c68Ff56Aa26bC5131Cc6E` | 20,652 | 3,924 | 1 | 1000 | 10 | live, superseded by #6 |
| 6 | `0xA5628A11c412596E1f63b75a2C0284F843C549d6` | 22,023 | 2,553 | 0 | 1000 | **11** | **LIVE, every new launch goes here** |

Portals 1 and 2 are as the 2026-09-09 table says: abandoned, no tokens. The two
new rows' runtime extcodehashes are keccak of `eth_getCode`, because
`rpc.arc-scan.org` refuses `eth_getProof` and `cast codehash` needs it:
`0xe36a4c22…` (#5) and `0xe0c3db1c…` (#6). #6 has its own section, **PORTAL
#6** below. #5 has none in this file; see the note at the top of #6's.

🔴 **THERE ARE FOUR HOOKED PORTALS ON ARC MAINNET, NOT THREE, AND TWO OF THEM
ARE LIVE.** The sections below were written one deploy at a time and each one
called itself the current line, so the file ended up asserting a single live
Portal in one place and two in another. Every number in this table was read from
chain 5042 through `rpc.arc-scan.org` at head block **19,980,571**
(2026-09-09T14:16:20Z) with `cast`, and the address each number came from is the
row it is on. Nothing here is transcribed from a deploy log.

| # | `ArgusV4HookedPortal` | runtime | EIP-170 margin | `tokenCount()` | `MAX_TAX_BPS()` | state |
|---|---|---|---|---|---|---|
| 1 | `0x056B278ebB887561249bb05315CEbbb1736CEadF` | 24,126 | 450 | 0 | 900 | abandoned |
| 2 | `0xfA6d6aB94D60e460e977eFD805d4b7912af607e2` | 24,202 | 374 | 0 | 900 | abandoned |
| 3 | `0x7A17Ab0106C46C0be30623F3EB7F299CC0058338` | 24,202 | 374 | **1** | 1000 | **LIVE** |
| 4 | `0xa36c443A797771Df82533B8B4A86F0AFfd970862` | 24,324 | 252 | **21** | 1000 | **LIVE, and the one new work reconciles against** |

Size is `(len(cast code <addr>) - 2) / 2`; the rest are `cast call <addr>
"tokenCount()(uint256)"` and `"MAX_TAX_BPS()(uint256)"`. Runtime extcodehashes, in the same
order: `0xe2443439…`, `0x0ed292b8…`, `0x4e6f7b21…`, `0x3303ff99…`.

**Portals 2 and 3 are the same length and are not the same contract.** Both are
24,202 bytes; their extcodehashes differ, and the difference is exactly six
bytes, all of them the creator tax ceiling: `PUSH2 0x0384` (900) on
`0xfA6d6aB9…` against `PUSH2 0x03e8` (1000) on `0x7A17Ab01…`, at runtime offsets
996, 3504, 3537, 19004, 19020 and 20044. A size table cannot tell these two
apart; only the hash or the ceiling can.

**Their tokens**, read with `getTokens`:

```
0x7A17Ab01…  1 token   0x247D016816e4CCBb2f7C4D510843c6a3B1dD8Ef7
0xa36c443A… 21 tokens  0xA4824D19…, 0xb1020dad…, 0x61bbAcb4…, 0x6B5092e9…,
                       0x7c216797…, 0xdB0F22a5…, 0x5aA5BB5f…, 0x65BFf4F9…,
                       0x1B86283E…, 0xbcc9AB98…, 0x399bb88d…, 0x333a0796…,
                       0xdCEFd155…, 0x2a2DB992…, 0x34f80AbB…, 0xf873A377…,
                       0xb259423e…, 0x240f01C8…, 0x67b7fB9C…, 0xE8580313…,
                       0x62249DD3…
```

Neither live Portal can be retired: there is no owner, no pause and no upgrade
path on any of them, and a token's pool names its hook forever. **Both stay
live. ~~Portal #5, when it happens, makes three.~~** Portal #5 made three and
Portal #6 makes four; see the 2026-09-11 table at the top of this section. #5
and #6 do have an admin, and neither admin can reach a launched token.

## A LINE IS EIGHT CONTRACTS, AND THE DEPLOY SCRIPT PRINTS SIX

🔴 **`_reportAddresses` in `script/DeployArgusV4Hooked.s.sol` prints the string
"-- the six addresses --" and then six of them: `ArgusV4LaunchConfig`,
`ArgusV4RewardTracker`, `ArgusV4LaunchToken`, `ArgusV4HookedLocker`,
`ArgusV4HookedSplitter`, `ArgusV4HookedPortal`. Every address table in this file
below was transcribed from that output, so every one of them inherits the same
omission.** There are two more permanent contracts per line, both delegatecall
libraries that forge deploys and links in the same run.

### The seventh: `ArgusV4DevBuy`

```
address        0x45Ac73afe111526dFE26a9378B26cbbd81918811
runtime        4,604 bytes
extcodehash    0x227b69403bc41d36e1de30a2828342e93d24f4b285636c05a38f14e696737472
deployed       block 19,663,687, in the FIRST hooked deploy, and never redeployed
```

**All four Portals delegatecall into that one address, across eight call sites —
two per Portal.** Counted twice and by two methods that cannot share a mistake:
in the source, `ArgusV4HookedPortal.sol:1070` calls `ArgusV4DevBuy.devBuy` and
`:1634` calls `ArgusV4DevBuy.unlockBody`; on chain, the 20-byte address appears
exactly twice in each of the four Portals' runtime, which is where the linker
wrote it. It is as permanent as the Portals are — a delegatecall target with no
owner and no upgrade path, holding the code that spends a creator's opening buy.

🔴 **AND ITS ADDRESS MOVES WHEN A COMMENT MOVES.** forge deploys it through the
deterministic CREATE2 factory `0x4e59b44847b379578588920cA78FbF26c0B4956C` at
salt zero, so the address is `keccak(0xff ‖ factory ‖ 0 ‖ keccak(initCode))`. The
creating transaction is
`0xa1d97dd823031f9f7a4b79292dada1bebc17f7bb06bb3b01f731a96da0a7f2be`; strip its
32-byte salt prefix and the remaining 4,657 bytes hash to
`0x358fb209b9e1c445c5fc485f8efe30eec08a949393bad9e1d82681260ff98570`, which
CREATE2s to `0x45Ac73AFE111526DfE26A9378B26cBbd81918811` — the live address,
re-derived rather than looked up. Building `ArgusV4DevBuy` from this repository
at `2419510` gives init code that is **also 4,657 bytes**, differs in **exactly
32 bytes** — the IPFS digest inside the CBOR metadata trailer, and nothing else —
and CREATE2s to `0x4250BfEA8fE81b12B4c1740971C8888855bD7B59`. **Identical code,
different address, and the only thing between them is metadata.** So a comment,
a natspec line or a moved file in the compilation unit relocates this library,
and a Portal built against the moved one is a different Portal.

### The eighth: `ArgusV4Curve`

Written down nowhere else in this file, and it is not one address but two,
because its source changed between the lines:

| serving | address | runtime | call sites in that Portal |
|---|---|---|---|
| Portal 1 | — | — | 0 — the library did not exist yet |
| Portals 2 and 3 | `0x4eC616607f1fEaf6641b5589E83d26C219735B0a` | 1,383 | 2 each |
| Portal 4 | `0x307a733ad8816827aBD271ca5aa67C71E64d5C18` | 3,593 | 3 |

Both addresses read back live. The call-site counts are the count of that
20-byte address in the Portal's own runtime on chain, and they agree exactly with
the number of link placeholders in the corresponding local build — 2 + 3 = 5 for
Portal 4, 2 + 2 = 4 for Portals 2 and 3.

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

Portal runtime on chain: **24,126 bytes**, EIP-170 margin 450. Read
2026-09-09 with `cast code 0x056B278ebB887561249bb05315CEbbb1736CEadF` at head
19,980,571, not taken from a build.

⚠️ **This line used to end "which is what `forge build --sizes` measures for this
tree", and that clause was false by the time anyone read it.** This tree measures
`ArgusV4HookedPortal` at **17,594 bytes** today, because the hook creation code
was moved out of the Portal's runtime into a store contract. It measured 24,126
only at `f8c74e3`, one Portal source and two deploys ago. A size caption that
says "on chain" and "this tree" in the same sentence is asserting they are the
same number, and they have not been the same number since 2026-09-07.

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

### 🔴 THE HOOK PROVENANCE — four lines that cannot be recovered, and one that can

```
hook creation code keccak256 (no constructor args)
  0x5de150b92afe572bf40250ac1466b593d94cafaf0bf0274ce0a915685a50ad32
solc              0.8.24
evm_version       cancun
optimizer         true, runs=200
bound to Portal   0xfA6d6aB94D60e460e977eFD805d4b7912af607e2
creation code     5,331 bytes
```

⚠️ **The heading used to say all five cannot be recovered. The hash can** — it is
spliced verbatim into this Portal's runtime and is re-derivable from the chain
alone; the recipe and the four verified values are under **There is no
`verify-hook-provenance.mjs`** below. solc is readable too, from the CBOR
trailer. The optimizer setting, the evm_version and the source are the ones that
are genuinely gone if they are not written down here.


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


## THE 10%-CEILING LINE — DEPLOYED 2026-09-07, block 19,674,154 — LIVE, 1 token

🔴 **THIS HEADING USED TO READ "THE LIVE v4 HOOKED LINE" AND THIS PARAGRAPH USED
TO OPEN "Third and current". It is neither the only live line nor the current
one.** `0x7A17Ab01…` holds exactly **one** token,
`0x247D016816e4CCBb2f7C4D510843c6a3B1dD8Ef7`; the BOND MILESTONE Portal
`0xa36c443A…`, deployed later the same day and described in its own section
below, holds **twenty-one**. Both are live, neither can be retired, and the one
new work reconciles against is `0xa36c443A…`. Read at head 19,980,571,
2026-09-09.

Third of four. Deployed by `0x7d613c6316eDe9d257f3BF512777Cb4Ea4A6beE4` in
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

### 🔴 HOOK PROVENANCE — four lines that cannot be recovered, and one that can

```
hook creation code keccak256 (no constructor args)
  0xbe285d66e7f6235996d54f8a1c9ade2ddaf1864e3da35202f52f53bb9cca7e41
solc              0.8.24
evm_version       cancun
optimizer         true, runs=200
bound to Portal   0x7A17Ab0106C46C0be30623F3EB7F299CC0058338
creation code     5,331 bytes
```

⚠️ **The heading used to say all five cannot be recovered. The hash can** — it is
spliced verbatim into this Portal's runtime and is re-derivable from the chain
alone; the recipe and the four verified values are under **There is no
`verify-hook-provenance.mjs`** below. solc is readable too, from the CBOR
trailer. The optimizer setting, the evm_version and the source are the ones that
are genuinely gone if they are not written down here.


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

### The FOUR deploys of 2026-09-07, and why each needed a new Portal

Every one is a change to `ArgusV4TaxHook`, whose creation code is spliced into
the Portal's own runtime at the Portal's compile time. There is no route to
amend a hook in place, so each is a new set.

| Portal | what changed | `tokenCount()` 2026-09-09 |
|---|---|---|
| `0x056B278e` | first deploy, ONE tax rate on both sides | 0 |
| `0xfA6d6aB9` | separate buy and sell legs, creator ceiling 9% | 0 |
| `0x7A17Ab01` | creator ceiling 10% | **1** |
| **`0xa36c443A`** | **bond milestone latched in the hook** | **21** |

⚠️ **This table used to have three rows and its last cell used to read "live".**
There were four deploys on 2026-09-07, not three: `0xa36c443A…` landed at block
19,690,658, later the same day, and this section's own heading says "The three
deploys of 2026-09-07" while a section below it describes the fourth. "live" was
also the wrong kind of value for a column counting tokens — it is 1, against 21
on the Portal the table omitted.


## THE BOND MILESTONE LINE — DEPLOYED 2026-09-07 — LIVE, 21 tokens, and the line new work reconciles against

🔴 **This was a `###` subsection of the 10%-ceiling line above it, which made the
Portal carrying twenty-one tokens a child of the Portal carrying one. It is a
sibling line with its own six-plus-two contracts, and it is promoted here.**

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
run broadcast, so the recorded pin is the one that matters.

> 🔴 **CORRECTION 2026-09-09 — THIS PARAGRAPH USED TO END "and it was confirmed
> after the fact by hashing `type(ArgusV4TaxHook).creationCode` from the
> committed tree and getting the same value." THAT IS FALSE, AND IT IS FALSE OF
> EVERY ONE OF THE FOUR PORTALS.** Building `ArgusV4TaxHook` from the tree that
> carries this Portal's source (`2419510`) gives creation code of **6,078 bytes**
> — the right length — hashing to
> `0x8a6b1bcc005d232278a44b12758932decc7806332e9b4e887b947f9c3ccf1f86`, not to
> `0x20806181…`. The same build with `--libraries` pointed at both live libraries
> gives a third value, `0x6a631219…`. No committed tree in this repository has
> ever produced `0x20806181…`. See **THE UNRECONCILED FACT** below, which says
> what the difference actually is and how it was measured — it is 32 bytes of
> metadata, not a code difference, and the sentence being retracted here was the
> only thing in the file claiming otherwise.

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
`prove-restore-safety.sh`. Still true at `90c1273`.

🔴 **AND THE HAND METHOD THIS PARAGRAPH USED TO GIVE DOES NOT REPRODUCE ANY
DEPLOYED HASH.** It read: *"Re-derive it by hand until somebody writes it:
`cast keccak $(jq -r .bytecode.object out/ArgusV4TaxHook.sol/ArgusV4TaxHook.json)`."*
Run against the tree that carries this Portal's source it returns
`0x8a6b1bcc…`, not `0x20806181…`, and the equivalent is true of the other three
Portals. **Re-derive it from the CHAIN instead, which works and needs no source
at all**, because the hook's creation code is spliced into the Portal's runtime
verbatim:

```sh
cast keccak 0x$(cast code <portal> --rpc-url $ARC_RPC_URL \
  | cut -c$((2*OFFSET+3))-$((2*(OFFSET+LEN)+2)))
```

The `0x` prefix is load-bearing: `cast keccak` reading bare hex off a pipe
hashes it as a **string**, which returns a plausible 32-byte value that is
simply wrong. That mistake was made while writing this block and caught only
because the answer had to equal a number already on the page.

`offset` and `len` per Portal, and the value each one yields — all four checked
2026-09-09, all four matching the hash this file already recorded for them:

| Portal | offset | len | keccak of that slice |
|---|---|---|---|
| `0x056B278e…` | 19,142 | 4,899 | `0xc1d86d94…` ✓ as recorded |
| `0xfA6d6aB9…` | 18,786 | 5,331 | `0x5de150b9…` ✓ as recorded |
| `0x7A17Ab01…` | 18,786 | 5,331 | `0xbe285d66…` ✓ as recorded |
| `0xa36c443A…` | 18,161 | 6,078 | `0x20806181…` ✓ as recorded |

**So "the five lines that cannot be recovered" is wrong about the line that
matters most.** The hook creation-code hash is not lost when the tree moves and
does not depend on a verification service Arc does not have — it is sitting
inside the Portal, on chain, and the four headings in this file that call it
unrecoverable were written before anybody tried. What genuinely cannot be
recovered from the chain is the rest of the block: solc version is readable from
the CBOR trailer (all four say **0.8.24**), but the optimizer setting, the
evm_version and the source itself are not.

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
> NOT.** The table above describes the Portal at `0xa36c443A…` — the bond
> milestone line this section is about, 24,324 bytes on chain, margin 252. It is
> left exactly as it was. What changed is `src/`:
> `feat/portal-hook-blob-extraction` moves the hook's creation code out of the
> Portal's runtime into a store contract the constructor deploys, measured
> **24,355 → 17,594 bytes, margin 221 → 6,982**. So "only one of them fits" is no
> longer true of the source, and a future Portal could carry the latch and a
> crank together.
>
> ⚠️ **TWO CORRECTIONS TO THIS BLOCK, both 2026-09-09, both about which thing a
> number describes.** (1) It used to say the table describes the Portal at
> `0x7A17Ab01…`. It does not: `0x7A17Ab01…` is **24,202 bytes, margin 374**, a
> different Portal in a different section, and the table's own bottom row reads
> 24,324/252. (2) **`24,355 → 17,594` and `221 → 6,982` are BOTH source-tree
> measurements and NEITHER is on chain.** 24,355/221 is what
> `forge build --sizes` reports at commit `87138d9`, and 17,594/6,982 is what it
> reports at `90c1273`; no address on Arc holds either. The nearest deployed
> thing to 24,355 is this section's own 24,324, and the 31 bytes between them are
> the subject of **THE UNRECONCILED FACT** below.
>
> **THAT DOES NOT MAKE THE CRANK A GOOD IDEA, AND NOTHING HERE SAYS IT DOES.**
> The paragraph above the table gives a SECOND, independent reason: *"a crossing
> that begins and ends inside one block would be missed by every observer."* The
> extraction is silent on that. It restores the option; it does not restore the
> case. Do not read a size measurement as a design decision.

## PORTAL #7, THE USDC-PAYOUT LINE: DEPLOYED 2026-09-11 (UTC), block 20,395,275, LIVE BUT READ-ONLY

Deployed across blocks **20,395,246 to 20,395,275** from freeze SHA `0d15f11`,
costing **0.6436171185 USDC** of gas. Portal #6 is still the launch target and
nothing has launched here: `tokenCount()` is **0**.

⚠️ **NO TRANSACTION HASHES ARE RECORDED IN THIS SECTION.** Portal #6's table
carries a tx per row; this one cannot, because the broadcast receipts were not
kept. Every block below is nevertheless first-hand: each was BISECTED with
`eth_getCode` over 20,394,000-20,396,500, and the runtime size is the length of
the code that bisection found. Nothing here is transcribed from a deploy log.
An empty tx column is an absence; it is not a hash nobody checked.

### The addresses

```
contract                           address                                      block        runtime
ArgusV4LaunchConfig   (NEW)        0x87FE2242b83680F3912829014A5915c9B0A51dD3   20,395,246      820
ArgusV4LaunchToken7   (tokenImpl)  0x1B74922c01DDfD9C77B37D02C0a236611E8Fe500   20,395,251    5,530
ArgusV4RewardTracker6 (NEW inst.)  0x72ee4bf0445D4fC2aCaFf82E6A1B7BB45238FC06   20,395,251    8,686
ArgusQuoteRouteRegistry (NEW)      0xfA4552DD491acC08051725fe522F4cfEaeC8EDc6   20,395,256   10,773
ArgusKeeperForwarder  (NEW)        0x8ec94f4970C87104E0B8B822514F7ff69359176E   20,395,256    4,828
ArgusUsdcConverter    (NEW)        0xfdc4b26a2d84C9f74dD6b77D7789D0D13925807C   20,395,260    8,709
ArgusV4HookedSplitter7 (impl)      0xd9578dd861b2fe59675C2C4B09b026FcB0df37FC   20,395,267   23,620
ArgusV4Portal7                     0xB021Be536808f551b31789422Fd28a6c9c6e97Da   20,395,275   23,845
hook code store                    0xe5815bD5584eb18e8b37157F26C732df1445a944   20,395,275    6,079
ArgusV4HookedLocker   (REUSED)     0xb2eD8112Db1bc11F7e7AB7969C2a9d1f819Cfc6A   Portal #5's implementation, not redeployed
ArgusV4DevBuyERC20    (LINKED)     0x9f47a3546208315F03720fd3c86e1339Aff139DF   on chain since Portal #6, not redeployed
ArgusV4Curve          (LINKED)     0x307a733ad8816827aBD271ca5aa67C71E64d5C18   on chain since Portal #4, not redeployed
```

The three bottom rows were confirmed to hold code BEFORE this deploy window
opened, which is what "not redeployed" means here: the bisection reported code
already present at block 20,394,000 and therefore refused to name a creation
block inside the window.

**The tracker and the hook store are constructor CREATEs, not deploy-script
rows.** `ArgusV4RewardTracker6` shares block 20,395,251 with `ArgusV4LaunchToken7`
because the token's constructor creates it, and the hook code store shares
20,395,275 with the Portal for the same reason. That is the same shape Portal
#6's section records, and it is why nine contracts arrive in eight blocks.

### Bisected, not read off the broadcast

No code at `0xB021Be53…` in block **20,395,274**; 23,845 bytes in block
**20,395,275**. That block is the floor for a log walk over this Portal, and it
is the one field whose wrong value produces a SMALLER number rather than an
error: `ark-web/lib/payouts.ts` walks a creator's lifetime payouts from it, so a
block that is too late silently undercounts somebody's money.

### #6 and #7 cannot be told apart by width, only by `registry()`

Read from chain 5042 through `rpc.arc-scan.org`:

| read | Portal #6 `0xA5628A11…` | Portal #7 `0xB021Be53…` |
|---|---|---|
| `LAUNCH_STRUCT_WORDS()` | 11 | 11 |
| `registry()` | **reverts** | `0xfA4552DD491acC08051725fe522F4cfEaeC8EDc6` |
| `tokenCount()` | - | 0 |

**The record did not change, so the width cannot separate the lines.** Both
answer eleven words and a #7 record decodes perfectly as a #6 one - correctly in
every field it has, and silent about the one thing it does NOT have: what the
launch pays out in. Word 10 is still the pool's PAIRING quote. The payout asset
is read from the splitter (`converts()`) or the tracker (`payoutAsset()`), and
`registry()` is the only discriminator. `tools/abi-bundle.mjs --verify` asks all
three of these, including the control that #6 still reverts, and passed.

### 🔴 WHAT IS NOT WIRED, AND THE ORDER IT MUST HAPPEN IN

**Done by the Safe, and verified as done:**

- The forwarder accepts keeper key `0x94526A5Fb9d18545Ff1767C8A6ffD3eF1c716b6c`
  (`isKeeper` true).
- The ARGUS route is **QUEUED** - routeHash
  `0x7812b7b83bcd46e7d5a501ca6c18d21edca7c14d18f9865ded9b23e94902d3a8`, ceiling
  240,000 ARGUS/hour, executable at unix **1789189292** (2026-09-12 05:01:32 UTC).

**NOT done, and none of it is the repository's to do:**

1. **`executeRoute` has not been called.** The ARGUS route is queued and not
   live.
2. **No quote other than USDC is approved on #7.**
3. **`launchOnPortal7` is false** in `ark-web/lib/portal7.deploy.json`, so every
   new launch still goes to Portal #6. #7 is listed AFTER #6 in
   `DEPLOYED_PORTALS`: it is READ (board, token pages, fee card) and is not the
   launch target. Its `launch()` takes a fourteenth field, `expectConvert`, so
   its selector is not #6's and the two encodings are not interchangeable.

**THE ORDER MATTERS AND IT IS NOT THE ORDER SOMEBODY IN A HURRY WOULD PICK.**
Approving a non-USDC quote is the LAST step, not the first. On a #7 launch whose
quote is not keep-listed the splitter QUEUES the treasury, creator and dividend
shares in that quote and pays nobody until a keeper converts them to USDC
through `ArgusKeeperForwarder.convert(splitter, amountIn, minOut)`. If a quote
is approved before its route is executed and before a conversion keeper is
actually running, then after `STALE_AFTER` (seven days) `releaseStale()` becomes
permissionless and pays the treasury and the creator **in kind** and folds the
holders' share into liquidity principal - which SPEC_PORTAL7 §3.4 says is mostly
parked for good. **No holder ever receives that share.** So: execute the route,
put a keeper on it, prove a conversion, and only then approve the quote.


## PORTAL #6, THE PER-LAUNCH QUOTE LINE: DEPLOYED 2026-09-11 (UTC), block 20,240,260, LIVE, and every new launch goes here

Deployed at block **20,240,260** (2026-09-11T02:47:16Z, the evening of
2026-09-10 in New York), tx
`0xf9eb3ed3928b10d13e413d2471c5dc79bff1d8d6fd8603d57cbe89bf19294dd3`, from
`0x7d613c6316eDe9d257f3BF512777Cb4Ea4A6beE4`, in **five** transactions at 40
gwei costing **0.587 USDC**. Re-added from the five receipts rather than copied:
`gasUsed * effectiveGasPrice` sums to 0.586960360 USDC. Five, not seven:
`ArgusV4HookedLocker` and `ArgusV4Curve` were already on chain and were reused,
not redeployed.

**Bisected, not read off the broadcast:** no code at `0xA5628A11…` in block
20,240,259, 22,023 bytes in block 20,240,260. That block is the floor for a log
walk over this Portal, and `tools/abi-bundle.mjs --verify` bisects it again,
with the other five Portals' blocks, every time the bundle is generated.

⚠️ **Portal #5 has no section in this file, so this one is not modelled on
it.** `0x07a688a0…`, block 20,081,606, tx `0xf4276c97…`, is recorded only in
`ark-web/lib/arc.ts` and `ARGUS_INTEGRATION.md`. This section follows THE BOND
MILESTONE LINE's shape, plus the freeze record that line did not have.

### The addresses

```
contract                           address                                      block        tx
ArgusV4DevBuyERC20    (library)    0x9f47a3546208315F03720fd3c86e1339Aff139DF   20,240,245   0x7256e1c7f3ebe8f9b266239b890c5e03acf1a23bd91fe212ad3fb258ac308fa1
ArgusV4LaunchConfig   (NEW)        0x8Bf56C35faEA89D81E8eEe45c2FfB3994148A840   20,240,247   0x884855624d18a4006c5b456e4865780ed0a644adc0f0bf46a9a92ddb65dee15e
ArgusV4LaunchToken6   (tokenImpl)  0x84d4704d8A62a47c3F0A19Ab4642Bf77ad0e9C1f   20,240,253   0x0b1cc531ec19f92fe054fc4d9a2fed2bbdfae08502a990995bf52b8f7d84d9cc
ArgusV4RewardTracker6              0x3F50eC8966dd9B9C9120A419B6F839f692D83470   20,240,253   created by the token's constructor, same tx
ArgusV4HookedSplitter6 (impl)      0x6c8f50b8895d5a22c97E611B8F9678a09d045B16   20,240,258   0xfd6dd980381c54a67e015d1f5af0cc876406271939c669ecd385c2fec879ddd5
ArgusV4Portal6                     0xA5628A11c412596E1f63b75a2C0284F843C549d6   20,240,260   0xf9eb3ed3928b10d13e413d2471c5dc79bff1d8d6fd8603d57cbe89bf19294dd3
hook code store                    0x562F486C2cdf79c445d84040E25C21d7cD919940   20,240,260   the Portal's constructor, its only CREATE (nonce 1)
ArgusV4HookedLocker   (REUSED)     0xb2eD8112Db1bc11F7e7AB7969C2a9d1f819Cfc6A   Portal #5's implementation, not redeployed
ArgusV4Curve          (REUSED)     0x307a733ad8816827aBD271ca5aa67C71E64d5C18   on chain since Portal #4, not redeployed

admin                              0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB   2-of-3 Safe, the same one as #5
treasury                           0x934DEA9Ab179De155db10519aA89a8C418C50705   @ 1000 bps
```

Every block is the receipt's. `ArgusV4DevBuyERC20`'s receipt has no
`contractAddress` because it went through the deterministic CREATE2 factory
`0x4e59b44847b379578588920cA78FbF26c0B4956C`, the tx's `to`.

### Runtime extcodehashes, and why four of them are not the freeze record's

keccak of `eth_getCode` at head 20,241,281:

| contract | runtime | extcodehash on chain | freeze `runtime_keccak` | same? |
|---|---|---|---|---|
| `ArgusV4Portal6` | 22,023 | `0xe0c3db1cba754430a88582b593b819e40484e778f9121ece798f74b4dcee5863` | `0x503c4f9d…` | no: 43 immutable ranges and 5 library link sites are filled on chain, zeroed in `out/` |
| `ArgusV4LaunchConfig` | 820 | `0x8a54129fd839ee81050e9ee37b3c135dcf3150b22be1eed33d2acb767e51628f` | `0x8a54129f…` | yes |
| `ArgusV4LaunchToken6` | 5,334 | `0x53971212bcd0839be34dc4a4e02e0b054681bacdda9019ff7e8d231f63d0901c` | `0xb7ea322c…` | no: 8 immutable ranges |
| `ArgusV4RewardTracker6` | 8,686 | `0x1c0f6f058b42015819c7f5bae8a8ff7a4ee7816043c3189894fcc73f47b0350c` | `0x1c0f6f05…` | yes |
| `ArgusV4HookedSplitter6` | 16,672 | `0xa5a09e2c1339a6ffe3cacd8e629caa49cbe1fd1f2f27a154c1c563b46471dccb` | `0xa5a09e2c…` | yes |
| `ArgusV4HookedLocker` | 7,745 | `0xab742b1d34605c4f138047ba782e4905bb24b111c079501db915dcfb851d2b13` | `0xab742b1d…` | yes |
| `ArgusV4DevBuyERC20` | 5,090 | `0x71093c8f574a7887f24de1eb57b43ab8981ba69f9d05eca9b82ec79137434622` | `0xf3f281df…` | no: a public library's bytes 1 to 20 are `PUSH20 <its own address>`, written at deploy |
| `ArgusV4Curve` | 3,593 | `0x16515f4aabae5364c65bc04885da41dc0a470c6d52d44064d611fc0609034ffa` | `0xbca25608…` | no: the same `PUSH20` |
| hook code store | 6,079 | `0xd5ac567e5a5998a0f749919ca5e89917ad55fc8910ef6df0fc39bc9c911737ca` | none: its runtime is `0x00` and then the hook's creation code | see the provenance block |

**None of the four "no" rows is a difference.** They are the three
substitutions the freeze record's own `what_this_does_not_prove` names, and
`verify-portal6-bytecode.mjs` applies exactly those and nothing else. The
registry's hash also equals the 10%-ceiling line's registry above,
`0x8a54129f…`: the same 820-byte contract at a different address.

### 🔴 Every deployed byte reproduces from the frozen tree, metadata included

```
node tools/v4-hooked-deploy/verify-portal6-bytecode.mjs --rpc https://rpc.arc-scan.org \
  --portal 0xA5628A11c412596E1f63b75a2C0284F843C549d6
```

Run on `feat/bundle-portal6` (`arc-chain` with `feat/portal6-quote-allowlist`
merged, so `cda1eda`'s contracts tree) after `forge build`, at block 20,241,704:

```
Portal        ArgusV4Portal6          0xA5628A11…  22023 B  IDENTICAL  (43 immutable ranges masked)
library       ArgusV4Curve            0x307a733a…   3593 B  IDENTICAL
library       ArgusV4DevBuyERC20      0x9f47a354…   5090 B  IDENTICAL
tokenImpl     ArgusV4LaunchToken6     0x84d4704d…   5334 B  IDENTICAL  (8 immutable ranges masked)
trackerImpl   ArgusV4RewardTracker6   0x3f50ec89…   8686 B  IDENTICAL
launchConfig  ArgusV4LaunchConfig     0x8bf56c35…    820 B  IDENTICAL
lockerImpl    ArgusV4HookedLocker     0xb2ed8112…   7745 B  IDENTICAL
splitterImpl  ArgusV4HookedSplitter6  0x6c8f50b8…  16672 B  IDENTICAL
hook store    0x00 ++ ArgusV4TaxHook  0x562f486c…   6079 B  IDENTICAL
All 9 identical to this tree: every byte, CBOR metadata included, immutables masked.
```

The CBOR trailer is compared, not masked. That is the part **THE UNRECONCILED
FACT** below says Portals 1 to 4 never reproduce; #6 reproduces it because it
was built and broadcast from a frozen, committed tree.

### 🔴 PROVENANCE, from `freeze-portal6.json` (repo root, committed beside this)

```
schema            argus.freeze/1, frozen 2026-09-11T02:46:11Z, a minute before the first deploy tx
freeze SHA        cda1eda468e28ea0093b953622effa56a0e1b374
                  "Portal #6 gets a deploy script, and it lands byte-identical on an Arc fork"
branch            feat/portal6-quote-allowlist, proven against the remote branch tip
contracts tree    2c5b7a11ec905de90e55b45780bb16cdcc3c47f6 (contracts-ark/)
                  0 commits between freeze and HEAD, nothing dirty outside contracts
solc              0.8.24+commit.e11b9ed9
evm_version       cancun
optimizer         true, runs=200, via_ir false, bytecode_hash ipfs
sources           37 (18 repo, 19 lib), manifest keccak
                  0x235c8cec024f076f522a25096c5234357970efd4abbc02507523d74fdcbd9755
dependencies      openzeppelin-contracts 5.6.1 (compiled in), forge-std 1.16.2 (not);
                  both gitignored, so the manifest keccak pins them and the SHA does not

hook creation code keccak256 (no constructor args)
  0x20806181287d15cdaffed9d21305db8ee98fdcbfe3c8bb252884e912d3db85ae
creation code     6,078 bytes, the same hash and length as Portals #4 and #5
bound to Portal   0xA5628A11c412596E1f63b75a2C0284F843C549d6, in store 0x562F486C…
Portal runtime    22,023 bytes, EIP-170 margin 2,553
```

**The hook hash is re-derived from the chain, not only read from the record.**
The store's runtime is `0x00` followed by the creation code, and keccak of bytes
1 to 6,078 of `eth_getCode(0x562F486C…)` is `0x20806181…`. Unlike Portals 1 to
4 (the offset table above), #6 does not splice the hook's creation code into its
own runtime; it lives in the store the constructor deployed.

The four immutables the freeze record captured (`ARGUS_V4_HOOKED_TREASURY`,
`_TREASURY_BPS`, `_DEV_BUY_MAX_BPS`, `_ADMIN`) all passed its double entry
against the script's constants, and each matches the chain below.

### Read back off chain after the deploy

`cast call` against `rpc.arc-scan.org`, head 20,241,281:

```
admin()                        0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB
treasury()                     0x934DEA9Ab179De155db10519aA89a8C418C50705
treasuryBps()                  1000
devBuyMaxBps()                 10000   <- supply cap DISABLED, as on #4 and #5
timelockDelay()                14400   <- 4 hours, the floor; MAX_TIMELOCK_DELAY() 2592000
LAUNCH_STRUCT_WORDS()          11
MAX_TAX_BPS()                  1000
DEV_BUY_MAX_TICK_MOVE()        13863
defaultQuoteAsset()            0x3600000000000000000000000000000000000000
quoteApproved(0x3600…)         true
tokenImpl()                    0x84d4704d8A62a47c3F0A19Ab4642Bf77ad0e9C1f
lockerImpl()                   0xb2eD8112Db1bc11F7e7AB7969C2a9d1f819Cfc6A   <- #5's, reused
splitterImpl()                 0x6c8f50b8895d5a22c97E611B8F9678a09d045B16
poolManager()                  0x8366a39CC670B4001A1121B8F6A443A643e40951
stateView()                    0xF3334192D15450CdD385c8B70e03f9A6bD9E673b
positionManager()              0x6049c9a0e26405C0985f9E3685C87d0aE917f82B
tokenCount()                   0

tokenImpl.launchConfig()       0x8Bf56C35faEA89D81E8eEe45c2FfB3994148A840   <- the NEW registry
tokenImpl.trackerImpl()        0x3F50eC8966dd9B9C9120A419B6F839f692D83470
tokenImpl.defaultQuoteAsset()  0x3600000000000000000000000000000000000000
tokenImpl.poolManager()        0x8366a39CC670B4001A1121B8F6A443A643e40951
```

**The approved quote set is USDC and nothing else, read from logs rather than
inferred from one getter.** From its deploy block to head 20,242,094 the Portal
emitted exactly one log: `QuoteApproved(0x3600…)` (topic0 `0x6dd4dd80…`) in
block 20,240,260, from the constructor. No `QuoteRevoked`.

**`TokenCreated` is the same event as #5's.** #6 declares the same nine inputs,
its topic0 computed from the signature is
`0x1d8917231579f8ce39407f0d616f36f357b07329b0ce5164d0754ac15145ce0a`, and those
32 bytes are present in both #5's and #6's runtime.

### What changed from Portal #5, for anyone reading the chain

| | Portal #5 | Portal #6 |
|---|---|---|
| quote asset | `0x3600`, fixed | per launch, from `quoteApproved`; only `0x3600` so far |
| `LAUNCH_STRUCT_WORDS()` | 10 | 11: `address quoteAsset` appended at index 10 |
| `launch` | payable, the dev buy is `msg.value` | not payable, the dev buy is pulled by `safeTransferFrom` after an approve |
| quote admin | none | `approveQuote` / `revokeQuote`, INSTANT, no timelock; the default cannot be revoked |
| creator payout | credited; `claim(address)` sends native USDC | credited; `claim(address)` is an ERC-20 transfer of the launch's quote |
| reward registry | `0x71555a06…` | `0x8Bf56C35…`, new |
| locker implementation | `0xb2eD8112…` | the same one |

### 🔴 What the integrator bundle's first `--verify` against #6 caught

It FAILED on `quoteApproved(address)`, "not found on chain", against a Portal
that answers it. The selector is `0x00913ab0`, and solc pushes the shortest
constant, so the dispatcher holds `PUSH3 913ab0` and not the four bytes the
check searched for. A tool false negative, not a chain difference.
`tools/abi-bundle.mjs` now also looks for the shortest PUSH, opcode included,
and passes.

## 🔴 THE UNRECONCILED FACT — every deployed Portal reproduces except its metadata, and nothing reproduces that

**OPEN. Not fixed by this pass, and not fixable by editing prose.** Recorded
here because Portal #5's deploy will be reconciled against this file, and the
reconciliation it should expect is "code identical, metadata different" rather
than "identical".

⚠️ **This section was opened on the premise that no tree in the repository
rebuilds live Portal #4, and that premise is half wrong — the correction is the
useful part, so it is recorded rather than quietly fixed.** The `arc-chain` TIP
genuinely does not: at `90c1273` the Portal builds **17,594 bytes**, because the
hook creation code has since been moved into a store contract. But three trees
reproduce **every executable byte** of `0xa36c443A…` — commit `2419510`, which is
an ancestor of `arc-chain` itself, and the live branch tips
`origin/audit/hooked-portal-unlock-surface` and
`origin/remediate/creator-claim-only`. What none of them reproduces is 64 bytes
of metadata. "Nothing rebuilds it" and "nothing rebuilds it byte for byte" are
different claims, and only the second one is true.

### What was measured

Every hooked Portal on Arc was rebuilt from the commit carrying its source and
compared to the chain byte by byte. Library link addresses were substituted from
the on-chain code and `deployedBytecode.immutableReferences` was masked on both
sides, because forge zeroes immutables in its artifact and the chain does not.

| chain Portal | commit built | runtime, both | differing bytes | where |
|---|---|---|---|---|
| `0x056B278e…` | `f8c74e3` | 24,126 | 64 | two 32-byte runs: 23,998–24,029 and 24,083–24,114 |
| `0xfA6d6aB9…` | `e5ab247` | 24,202 | 63 | 24,074–24,105 and 24,159–24,190 |
| `0x7A17Ab01…` | `6cb6176` | 24,202 | 64 | 24,074–24,105 and 24,159–24,190 |
| `0xa36c443A…` | `2419510` | 24,324 | 64 | 24,196–24,227 and 24,281–24,312 |
| `0xa36c443A…` | `origin/audit/hooked-portal-unlock-surface` (tip) | 24,324 | 62 | same two runs |
| `0xa36c443A…` | `origin/remediate/creator-claim-only` (tip) | 24,324 | 62 | same two runs |

**In every case the two differing runs are 32 bytes each, and both are IPFS
digests inside a CBOR metadata trailer** — the first belongs to the
`ArgusV4TaxHook` creation code spliced into the Portal, the second to the Portal
itself. The counts below 64 are chance collisions inside a digest — one byte for
`0xfA6d6aB9…`, two for each of the branch tips — not smaller differences. **Every executable byte matches. 24,260 of Portal #4's
24,324 bytes are identical to the tree's, and the 64 that are not cannot be
executed.**

### The positive control, which is what makes the above worth believing

The same comparator run across the wrong pairing detects real code differences
and says so: `e5ab247` against `0x7A17Ab01…` reports **six extra differing
bytes** on top of the metadata, at offsets 996 / 3504 / 3537 / 19004 / 19020 /
20044, each of them `PUSH2 0x0384` against `PUSH2 0x03e8` — 900 against 1000,
the creator tax ceiling. An instrument that reports "metadata only" for four
pairings and finds the 9%-vs-10% difference in the fifth is discriminating, not
agreeing with everything put in front of it.

### The 31 bytes, and what they are not

`87138d9` is the commit whose `ArgusV4HookedPortal.sol` blob first carries
`bindBond`, and it builds the Portal at **24,355 / margin 221** — the pair this
file quotes in the blob-extraction note. It is 31 bytes larger than Portal #4 on
chain. Those 31 bytes are entirely the hook: the hook creation code is 6,109
bytes at `87138d9` and 6,078 on chain, and the Portal's own code differs at
**exactly five bytes**, every one of them the low byte of a length or offset
constant that shifts by 31 — `0x5ece`→`0x5eaf` at runtime offsets 2792, 4840,
5417 and 12151, and `0x17dd`→`0x17be` at 14792 (6,109 and 6,078 written out).
The next commit, `2419510`, drops a redundant `BondBound` log and lands on 6,078
and 24,324 exactly. **`87138d9` is not the deployed tree and `2419510` is,
modulo metadata.**

### Which hypothesis it is

The four candidates, each tested rather than reasoned about:

- **Compiler version — RULED OUT.** The CBOR trailer of the deployed hook blob
  ends `64736f6c6343000818 0033`, which is solc **0.8.24**, the same as
  `foundry.toml` pins. Read off the chain, not off the config.
- **Optimizer runs — RULED OUT.** `ArgusV4TaxHook` was rebuilt at runs = 1, 50,
  100, 150, 200, 250, 300, 400, 500, 1,000, 10,000 and 999,999. The lengths run
  6,071 / 6,087 / 6,117 / 6,109 / 6,109 / 6,123 / 6,201 / 6,206 / 6,206 / 6,518
  / 7,678 / 7,678 and **no value produces 6,078 at `87138d9`**. At `2419510`,
  runs = 200 produces code that matches the chain byte for byte, which pins the
  setting from the other direction.
- **Metadata — CONFIRMED, and it is the whole of the residual.** 64 bytes, two
  IPFS digests, no executable byte.
- **A source that no longer exists — CONFIRMED as the cause of that metadata.**
  The digest covers the keccak of every source file in the compilation unit, so
  a comment, a natspec line, a whitespace change or a moved path anywhere in the
  Portal's import graph moves it while leaving codegen untouched. This file
  already records the mechanism two sections up: the operator was editing the
  hook's source in the same worktree between deploy runs, three runs printed
  three different pins, and only the third broadcast. **The tree that broadcast
  was never committed.** `--libraries` was tested as an alternative explanation
  and is not it — building `2419510` with both live library addresses passed on
  the flag yields a third hash, `0x6a631219…`, not the chain's.

`ArgusV4DevBuy` fails the same way and is the cleanest demonstration of it:
4,657 bytes on chain and 4,657 from the tree, **differing in exactly 32 bytes,
all of them one IPFS digest**, and the two CREATE2 to different addresses.

### What this costs, and what it does not

It does **not** mean anything unexpected is deployed. The code was reproduced;
what was not reproduced is a hash of the source text that produced it. Nobody
can point at a commit and say "this is what is running" without also saying
"apart from 64 bytes of metadata", and no verifier that checks metadata — which
is every one of them, including Sourcify, the route `VERIFICATION.md` is waiting
on — will ever match these four contracts against this repository.

**For Portal #5 the fix is procedural and costs nothing: commit the tree, then
build and broadcast from the committed tree, and record the commit SHA in the
provenance block beside the hash.** Had that been done for Portal #4, the SHA
would read `2419510` or one of the two branch tips above and the question would
not be open at all — the code was already right; only the record of which tree
produced it was missing. This file already draws that conclusion —
*"Freeze the tree before broadcasting"* — from an episode where the visible
symptom was a moving hash. The measurement above is what that advice costs when
it is not taken: it has been taken zero times out of four, and the price is that
none of the four is reproducible.

⚠️ **One more thing is missing rather than wrong.** Several sections point at
`broadcast/DeployArgusV4Hooked.s.sol/5042/` for "full values". That directory is
gitignored and is not in the repository or in a clean clone, so the extcodehash
abbreviations it is supposed to expand cannot be expanded from here. The full
values are readable from the chain instead: `cast code <addr> | cast keccak`.

## THE FREEZE, AND THE PROGRAM THAT NOW REFUSES WITHOUT ONE

The section above ends by saying the remedy is one procedural step and that it
has been taken zero times out of four. That advice has been in this file, in
those words, since Portal #2. It is now
`tools/v4-hooked-deploy/freeze-tree.mjs`, because prose has lost this argument
four times and an exit code has not yet had a turn.

```
node tools/v4-hooked-deploy/freeze-tree.mjs --out ../freeze-portal5.json   # exit 1 stops here
forge build
forge script script/DeployArgusV4Hooked.s.sol ... --broadcast --slow
node tools/v4-hooked-deploy/freeze-tree.mjs --format md                    # paste beside the addresses
```

🔴 **THE ORDER IS THE WHOLE POINT AND IT IS THE HALF THAT KEEPS GETTING LOST.**
Portal #4's problem was never that nobody wrote a SHA down afterwards; it was
that the tree which broadcast had never been committed, so by the time anyone
looked there was no SHA to write. Freezing AFTER the broadcast records whatever
the worktree happens to hold, which is the same mistake with an extra step. Run
it first, and let it refuse.

### The ten gates, every one an exit 1, and no flag turns one off

| gate | refuses when |
|---|---|
| G1 | `contracts-ark/` is dirty. Each path is labelled MOVES BYTECODE or record only, and both refuse |
| G2 | the SHA does not resolve to the tree on disk |
| G3 | the SHA is not on the remote |
| G4 | a shipping artifact is missing from `out/` |
| G5 | `out/` was not built from the files on disk |
| G6 | the artifacts disagree with each other, or with `foundry.toml` |
| G7 | one of the three permanent immutables is unset |
| G8 | an immutable has the wrong shape |
| G9 | a shell export disagrees with `.env` |
| G10 | a bps disagrees with the script constant it is double-entered against |

Dirt OUTSIDE `contracts-ark/` is RECORDED AND ALLOWED, not refused. `arc-chain`
carries `ark-web/` too and both are committed to it, so refusing on frontend
dirt would make the tool unrunnable in exactly the case it was written for.

### Which SHA it records, and why that is not `HEAD`

`HEAD` moved three times during one 15 minute audit of this file, all three of
them `ark-web/` work that cannot change a byte of any artifact here. A SHA read
off the tip at broadcast time names a commit chosen by whoever pushed last. The
tool takes **the last commit that touched `contracts-ark/`**, then PROVES that
commit resolves to the same tree object as `HEAD` does. The proof is not
decoration: `git log -- <path>` applies history simplification and can omit a
merge that changed the path, so without the tree comparison the narrowing could
silently skip a real change.

Three fields go into the record, and the second is the load-bearing one:

```
freeze_sha       the last commit touching contracts-ark/
contracts_tree   git rev-parse HEAD:contracts-ark, invariant to frontend commits
head             context only
```

### 🔴 What a commit SHA cannot capture here, which is most of the compilation unit

`contracts-ark/lib/` is GITIGNORED. forge-std and OpenZeppelin are installed
with `--no-git` as plain directories, so **of the 35 source files behind the
nine artifacts this line ships, 19 are in no commit at all.** `remappings.txt`
is gitignored too. A freeze that recorded only a SHA would be pinning about half
of what solc read.

What closes it is solc's own metadata: it records a keccak256 per source,
`lib/` included, and that set of digests is precisely what the CBOR trailer
summarises. So the record carries a **manifest keccak** over the sorted
`path keccak` list, and G5 re-hashes all 35 files off disk and refuses on any
miss. Matching that one field is what makes a rebuild byte-identical rather than
merely functionally identical, which is the exact gap the four deployed Portals
fell through.

⚠️ **19 of those files are CRLF on a Windows checkout and solc recorded the LF
form.** `forge install` clones, and a clone on Windows writes CRLF. Hashing raw
bytes reports 15 of 34 matching and looks exactly like a stale `out/`. The tool
tries raw FIRST and falls back to LF only on a miss, so a file that genuinely
contains a bare CR is never quietly rewritten into a match; neither form
matching is a refusal.

### Nine artifacts, not the six the script prints

*A LINE IS EIGHT CONTRACTS* above counts what a deploy RUN puts on chain. The
freeze counts what the TREE determines, which is nine: those eight plus
`ArgusV4TaxHook`, whose creation code the Portal carries and CREATE2s once per
launch. The hook is never deployed by the script and is the single most
consequential hash on the line, because it is the one number that says which
hook every token from this Portal will ever get.

`ArgusV4Liquidity` is deliberately absent from the nine. It compiles to 85 bytes
of runtime, has no external function, is inlined, and no artifact on this line
carries a link reference to it, so it has no deployed bytecode to freeze. Its
SOURCE is frozen anyway, by the manifest, because it sits in the compilation
unit of the contracts that inline it.

Creation-code hashes are of the **unlinked** object, placeholders and all,
because that is the form the tree determines: passing `--libraries` for ONE
library moves the CREATE2 address of BOTH and of the hook, with no change in
byte length. The link references sit beside the hash so the linked form stays
derivable. Runtime hashes carry their `immutableReferences` offsets, because
forge zeroes immutables in an artifact and the chain does not, so a runtime hash
from `out/` will NEVER equal an `extcodehash` for a contract with immutables
until both sides are masked.

### 🔴 The three immutables, and how a value that may be recorded is told from one that may not

They live in `.env`, which is gitignored, so no SHA captures them and the freeze
has to copy them out. The rule is an **allowlist**, and it is an allowlist
because a denylist cannot be right: a list of secret-looking names is a guess
about names nobody has written yet.

**No value is read unless its name is one of exactly three literals, AND the
value has the shape that name requires.** Both, or nothing.

| variable | shape required | second source |
|---|---|---|
| `ARGUS_V4_HOOKED_TREASURY` | `^0x[0-9a-fA-F]{40}$`, non-zero | **NONE** |
| `ARGUS_V4_HOOKED_TREASURY_BPS` | integer 0 to 3000 | script constant `INTENDED_TREASURY_BPS` |
| `ARGUS_V4_HOOKED_DEV_BUY_MAX_BPS` | integer 1 to 10000 | script constant `INTENDED_DEV_BUY_MAX_BPS` |

Every other name in `.env` reaches the output **by name only**, so drift stays
visible and a value cannot leak. `ARC_RPC_URL` is on that list and is never read
even though it looks harmless: `.env.example` documents an Infura alternate
carrying an API key in its path, and the endpoint cannot move a byte of bytecode
or an immutable, so reading it would be risk with no product.

A shape failure is a **refusal, not a redaction**, and the offending value is
not echoed into the message. A 66 character `0x`-hex in the treasury slot is a
private key somebody pasted into the wrong variable, and the correct response to
finding one is to stop.

🔴 **The treasury ADDRESS is the only permanent constructor argument on this
line with no second source anywhere.** The two bps are double-entered against
reviewed constants in a committed source file, and `_preflight` refuses a
mismatch by name. The address is reviewed by nothing but the operator's eyes, it
has no setter, and it is the one that receives the money.

### What was measured, on this branch, today

**VERIFIED, the gates.** `tools/v4-hooked-deploy/freeze-tree-selftest.mjs`
clones the repository into a temp directory, breaks it one way at a time and
reads the gate name back: **50 of 50 cases behaved** at commit `4942a89`. It
never writes to the checkout it clones from, and `lib/`, `out/` and `.env` are
copied rather than linked, because a link into a live checkout is a directory
that `rm -rf` deletes through. The clone's `origin` is the repository on disk,
so G3 runs a real `ls-remote` and the pass case is a genuine pass rather than a
skipped gate.

⚠️ **G1's labels are asserted, not just its gate, and that is a correction
rather than an addition.** G1 classified each dirty path by its directory and
printed the result as if it were a fact about the compilation unit. It now
consults the 35 files solc named, and when `out/` is absent it falls back to the
prefix test and says in the header that the labels are a path class rather than
a membership test. Two cases a prefix test gets wrong in opposite directions are
both asserted by the suite: `test/` looks like source and solc never reads it,
and `src/ArgusV4Portal.sol` is the HOOKLESS Portal, under `src/` and in no
shipping artifact's source set on this line. `script/` gets a label of its own,
because "solc did not read it" is true of the deploy script and would be read as
harmless about the file that decides which contracts are deployed and with what
permanent constructor arguments.

**VERIFIED, and it is the Makefile's claim confirmed from the other side.** Each
dependency in the record carries `used_in_compilation`, measured against the
manifest, and **two of the three are false**. `forge-std` contributes ZERO of
the 35 sources, which is exactly what the Makefile's pinning note says from the
other direction: it reaches four artifacts under `script/` and none under
`src/`, so it cannot move a shipping byte. `lib/lib` is a stray 16MB directory
with no version that contributes nothing; it is listed rather than filtered,
because filtering would hide that it is sitting there.

**VERIFIED, end to end.** A clone at `951e54e` with `lib/` restored and a full
`forge build` produces a complete record, exit 0. What it says:

```
freeze SHA        951e54ecc7b90999e025264528ce7b31496f07aa
contracts tree    c1731856e3766d2dea4c0944c2c26e0b55a6110a
source manifest   0x78b8d10d809eea9ef76b8a9bbfbd256dc25501e78614c5fb513e84b605712616
                  35 sources, 16 in the repo and 19 in gitignored lib/, 19 CRLF
solc              0.8.24+commit.e11b9ed9, cancun, optimizer true runs=200, ipfs, via_ir false
hook creation     0x20806181287d15cdaffed9d21305db8ee98fdcbfe3c8bb252884e912d3db85ae, 6,078 bytes
Portal runtime    17,594 bytes, EIP-170 margin 6,982
```

⚠️ **That pass is against a LOCAL origin, and it is not a claim that the SHA is
published.** The clone's remote is the working repository on disk, so G3 was
satisfied by `951e54e` being an ancestor of that repository's `arc-chain`.
Against `origin` on GitHub it would still refuse, for the reason in the section
below.

**VERIFIED against the chain, which is the check that says the hashing
convention is right.** Two of the nine runtime hashes the tool computes from
this tree are byte-identical to `extcodehash` values read off Arc mainnet for
the 10%-ceiling line: `ArgusV4LaunchConfig` `0x8a54129f…` and
`ArgusV4RewardTracker` `0x010f60c5…`. Those are exactly the two shipping
contracts on that line with ZERO immutables, so no masking is needed and the
comparison is direct. The other four differ, three of them because their source
has moved since 2026-09-07 and one, `ArgusV4LaunchToken`, because it carries
nine immutables that forge zeroes and the chain does not. An instrument that
reproduces the chain for the two contracts where it should and not for the ones
where it should not is measuring rather than agreeing.

**VERIFIED, and these are true positives rather than demonstrations. Three of
them, all inside one hour, all on this branch.**

1. Four minutes after the first green selftest, a second worker ran
   `forge build` against a dirty tree. Re-measured immediately:

   ```
   sources in the nine artifacts        35
   matching the WORKING TREE            35 of 35
   matching HEAD (ba2e8ec)              32 of 35
     src/ArgusV4Portal.sol              differs
     src/libraries/ArgusV4DevBuy.sol    differs
     src/types/ArgusV4Types.sol         IN NO COMMIT AT ALL
   ```

   **That is Portal #4's failure, reproduced live, inside four minutes.** A
   broadcast from that checkout would have compiled a file that exists in no
   commit, the metadata digest would point at source nobody could recover, and
   Portal #5 would have been the fifth irreproducible Portal for the same reason
   as the first four. G5 caught it.

2. In the clean clone, `6fe6ad5` landed between the build and the checkout and
   moved two sources. `git status` was clean, `out/` was a full build, and G5
   named both files. A SHA and a clean status would both have said yes.

3. G3 refused that same clone twice for a reason that is not a stale SHA: the
   branch moved after the clone was taken, so the remote's current tip was not
   an object this clone held and containment could not be decided. The refusal
   said so and said to fetch. **"I could not check" is not "it is there"**, and
   on a branch this busy the fetch has to be immediately before the freeze.

**VERIFIED.** Run against the live working tree the tool exits 1 on G1 and names
all seven dirty paths, four of them in the compilation unit.

### What this does NOT do, stated plainly

- It has **never been run for a real deploy**, because there has not been one.
  Nothing here is evidence about Portal #5; it is evidence about the instrument.
- It cannot make a deploy reproducible. It can only make an irreproducible one
  refuse to start. Building and broadcasting from the frozen tree, in that
  order, is still a human step and still the step that has failed four times.
- **G3 refuses on this branch right now, correctly.** `arc-chain` is ahead of
  `origin/arc-chain` and was for the whole of this pass: **19 commits ahead at
  `a7873c8`, 2026-09-09**, against 14 an hour earlier, so read that as a
  direction rather than as a value. The SHA the tool would record today is **not
  on the remote** and resolves to nothing for anybody else. `3f2571a` is on
  `origin/arc-chain` and is the last contracts SHA that is. **Push before
  freezing, or the record is private.**
- It says nothing about any address. Every hash in the record comes from
  artifacts; addresses exist only after a broadcast and belong beside those
  hashes in this file.

## Still outstanding

0. 🔴 **None of the four deployed Portals is byte-for-byte reproducible from a
   commit, and Portal #5 will inherit that unless the tree is frozen first.**
   Their executable code all reproduces — Portal #4's from three separate trees,
   one of them an ancestor of `arc-chain` — but the whole of the residual is 64
   bytes of metadata per Portal, which is exactly what a verifier checks. See
   **THE UNRECONCILED FACT** above for the measurement, the positive control and
   the four hypotheses it rules in and out. The
   remedy is one procedural step at deploy time: commit, build from the committed
   tree, broadcast, and write the commit SHA into the provenance block beside the
   hash. Nothing in the code has to change.

   ⚠️ **STILL OPEN, BUT THE REMEDY IS NO LONGER ADVICE.**
   `tools/v4-hooked-deploy/freeze-tree.mjs` refuses the deploy that would repeat
   this, on ten gates, and **THE FREEZE** above records what it does and what it
   does not. Two things keep this item open rather than closed. It has never run
   for a real deploy, so it is an instrument with a green selftest, one green
   end-to-end run against a local origin, and no fieldwork. And its own G3
   refuses on `arc-chain` today, because the branch is ahead of
   `origin/arc-chain` and a SHA that is only local is a SHA a reviewer resolves
   to nothing. **Push, then freeze, then build, then broadcast.**

1. **The treasury holds a balance and is confirmed reachable.**
   `0x934DEA9Ab179De155db10519aA89a8C418C50705` is an EOA (code `0x`, re-read
   2026-09-09) holding **625.254651 USDC at head 19,980,571**, against 360.4 at
   deploy time — it has been paid since, which is a live re-read rather than the
   deploy-time figure this line used to carry alone. It is not on Arc's
   node-level blocklist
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
