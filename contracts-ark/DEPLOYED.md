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
`treasury()` `0x934DEA9Ab179De155db10519aA89a8C418C50705`, `tokenCount()` 0,
16,048 bytes of code at the Portal.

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
