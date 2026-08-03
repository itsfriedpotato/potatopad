# PotatoPad Integration Notes

Technical reference for exchange / analytics integrations (GMGN and similar).

- Site: https://potato.fm
- Chain: Robinhood Chain (Arbitrum Orbit L2), chainId **4663**
- RPC: https://rpc.mainnet.chain.robinhood.com
- Explorer (Blockscout): https://robinhoodchain.blockscout.com
- ABI file: `potatopad-abi.json` (ships alongside this doc: addresses, all contract ABIs, plus a minimal Uniswap V3 Pool ABI)

There is no separate GitBook or whitepaper. This document is the technical reference.

---

## 1. Fork or custom

Fully custom. The launchpad is not a fork of pump.fun or any other launchpad. All PotatoPad contracts are original (MIT licensed): `PotatoCurvePad`, `PotatoToken`, `PotatoRewardToken`, `PotatoPoorToken`, `PotatoFeeLocker`, `PotatoTokenFactory`, `PotatoPoorTokenFactory`, `PoorRegistry`.

The important difference from pump.fun-style launchpads: **the bonding curve IS a single-sided Uniswap V3 position, not a custom xy=k curve.** At launch the pad mints the entire supply into one concentrated-liquidity Uniswap V3 position. There is no custom pricing math; price is simply the V3 pool's `slot0` tick. Standard dependencies are OpenZeppelin (ERC20, ReentrancyGuard, SafeERC20) and a verbatim port of Uniswap v3-core `TickMath`.

Practical consequence: every PotatoPad token is a normal Uniswap V3 pool from block one. You can price and chart it exactly like any other Uniswap V3 token.

---

## 2. Factory contract and the creation event

**Watch the pad, not the factories.** New-token creation is emitted by the pad contract.

| Role | Address |
|---|---|
| **PotatoCurvePad (THE launchpad, watch this)** | `0xbE2aCD9044516399aa4C697c299571664fBe9d4B` |
| PotatoFeeLocker (fee custody + split) | `0x47eC8916647007c66985aa316f70C44Dd41D75EB` |
| PotatoTokenFactory (CREATE2 deployer, no events) | `0x713fA9c01E9605F45a46284AbE848A32Ae7917fc` |
| PotatoPoorTokenFactory (CREATE2 deployer, no events) | `0x477782AD8EA1bBD93d833D627cb42b892CE1E8A6` |
| Uniswap V3 Factory (Uniswap's, not ours) | `0x1f7d7550b1b028f7571e69a784071f0205fd2efa` |
| Uniswap V3 NonfungiblePositionManager | `0x73991a25c818bf1f1128deaab1492d45638de0d3` |
| WETH (quote asset) | `0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73` |
| Pad deploy block | `20461687` |

The `*Factory` contracts are only CREATE2 deployers and emit no events. The token-creation log is emitted by the pad, so its emitting `address` is the pad.

**Creation event (emitted by the pad):**
```solidity
event TokenCreated(
    address indexed token,
    address indexed creator,
    string name,
    string symbol,
    address pool,        // the token's Uniswap V3 pool
    string imageURI,
    string website,
    string twitter,
    string telegram
);
event CurveOpened(address indexed token, address indexed pool, uint256 positionId, uint128 liquidity);
```
Both fire on the same launch transaction. `TokenCreated.pool` is the Uniswap V3 pool to index for trades.

**Will the factory CA change?** Yes. The pad is versioned. `0xbE2aCD...9d4B` is the current curve pad and supersedes earlier ones. Older tokens still live on their original pad. Recommended approach: index the current pad for new launches, and keep the legacy pad list for historical token resolution.

### Full historical pad list (for indexing all tokens ever launched)

Old tokens do show up: they were launched on earlier pad versions and still trade on their own standard Uniswap V3 1% pools. To index every PotatoPad token ever created, scan the `TokenCreated` event on each pad below in addition to the current pad. All pads emit the **same `TokenCreated` signature** (one ABI parses them all), and a token belongs to exactly one pad, so dedup by token address.

| Pad address | Type | Indexed from block | Notes |
|---|---|---|---|
| `0xbE2aCD9044516399aa4C697c299571664fBe9d4B` | curve | 20461687 | **Current — watch for new launches** |
| `0x1651056D39141717179581fF5305b0EF45C68241` | curve | 19264637 | prior curve pad |
| `0x00623884A6F2F2D07F805264D39b1c19e0F3194a` | curve | 17543173 | prior curve pad |
| `0x94085E08B91dA3cB974c14FE6d51B20a014b6069` | curve | 14984902 | earliest curve pad |
| `0x88bb90A984B4f61d971d71b25c81b187AEE4Ca07` | direct | 14984800 | newest direct pad |
| `0x88eB8F4aC925C0a6b5501da0eb7E202a036EA338` | direct | 14072000 | direct (to ~block 14984900) |
| `0xe26e17B552A3f0361b0546443FFe58F7cF509001` | direct | 13221549 | direct |
| `0x67225AC6ba037aA220F68e5aAA2b49Be4B0863E8` | direct | 12757281 | direct (to ~block 13230000) |
| `0x12A075A946c790F05a23d2DcEa70B207DB23D91F` | direct | 11555000 | direct (to ~block 12757281) |
| `0xc12723c251dABcBe10c4F44060A6AE6b5E96a79d` | direct | 11481181 | oldest direct pad (holds CHIP) |

**Type notes:**
- **curve** pads use the bonding-curve model (single-sided V3 position, graduation via `tickCeil`, section 4). Only curve-pad tokens have graduation/bond.
- **direct** pads are the older launcher that seeded liquidity directly. Same `TokenCreated` event and standard Uniswap V3 1% pools, but no bonding-curve or graduation concept for those tokens.

The "from block" values are practical indexing starts; ranges overlap slightly across successor handoffs, which is why deduping by token address is required. Every token trades on a normal Uniswap V3 pool, so pricing/charting is identical regardless of which pad launched it.

---

## 3. Tax and trading fees

**Effective trading fee: 1% on buys and 1% on sells.** Every swap through the token's Uniswap V3 pool pays the standard 1% pool fee (fee tier `10000`, tick spacing `200`) on the input amount. It is symmetric, so if you model a buy/sell tax, record it as **1% / 1%**.

**It is a pool swap fee, not an ERC20 transfer tax.** The 1% is charged by the Uniswap V3 pool, not skimmed inside the token contract. Launched tokens are plain ERC20s on all three token types: their transfer functions take no cut, so wallet-to-wallet transfers, approvals, and any non-swap movement are untaxed. For honeypot / tax detection: these are normal ERC20s trading on a 1% pool, not tax tokens. There is no separate transfer tax and no dynamic or decaying tax.

**Where the 1% goes** (the pool fee is harvested by PotatoFeeLocker and split):
- The launched-token side of collected fees is **burned** (sent to `0x000000000000000000000000000000000000dEaD`) in full. Deflationary. Neither creator, treasury, nor holders receive it.
- The WETH side is split **50% creator / 50% treasury** by default (`CREATOR_FEE_SHARE_BPS = 5000`). Treasury share is auto-forwarded; creator share is pull-claimed.
- On "holder rewards" launches, the creator's 50% can be further split between creator and holders. On "Give-the-Poor" launches the creator cut is forced to 0, so holders take the entire creator half.

**Anti-snipe is a time-boxed max-wallet limit, not a tax.** There is no dynamic, decaying, or time-based tax window anywhere.
- Max wallet during the window: **2% of supply** (`TOTAL_SUPPLY / 50`; total supply is 1,000,000,000 tokens).
- Enforced only while `block.number <= antiSnipeDeadlineBlock`, on the recipient's post-transfer balance. Over-cap transfers revert with `MaxWalletExceeded()`.
- Window length: `antiSnipeBlocks = 1200` blocks after launch (roughly 2 minutes at Robinhood's ~0.1s block time; treat 1200 blocks as the authoritative figure).
- After the deadline block the token is a vanilla ERC20 forever. Complete no-op, no residual cap.

**One routing caveat for "Give-the-Poor" tokens (`PotatoPoorToken`).** These have PERMANENT per-wallet caps (not time-boxed): default wallets cap at 1% and "poor-tier" wallets at 2.5% of supply, enforced on every transfer forever (reverts `PoorCapExceeded`). Detect them with `isPoorToken() == true` on the token. This can make large buys/sells revert on those tokens indefinitely. It is separate from the 2% anti-snipe cap.

---

## 4. Graduation ("bond") logic

**No liquidity migration. The token is on Uniswap V3 the entire time.** Because the curve is a single-sided V3 position from launch, graduation does not move funds, does not re-pool, and does not migrate to a different DEX or Uniswap version. There is no V2/V4 step.

- **Threshold:** opening FDV target `startFdv = 1.3 ETH`, bond FDV target `bondFdv = 23 ETH` (FDV = price x 1,000,000,000 supply, denominated in the quote asset, ETH/WETH on Robinhood).
  - Caveat: those are launch targets. The pad aligns the derived ticks to tick spacing 200, so the exact enforced values differ slightly. For precise numbers read the on-chain getters on the pad: **`actualStartFdv()`, `actualTopFdv()`, `tickFloor()`, `tickCeil()`**.
- **Trigger:** price crossing the bond tick, i.e. the pool `slot0` tick reaches `tickCeil` (accounting for token0/token1 ordering).
- **What changes at bond:** essentially nothing mechanical. The LP was already permanently locked in the fee locker at launch (there is no withdraw or decrease-liquidity path), so it is not "unlocked" at bond. The single position already spans from the opening tick up to max tick, with `tickCeil` sitting inside that range as a marker. The fee tier stays 1%. Bond only sets `bonded = true` and emits a marker event.

**Graduation event:**
```solidity
event Bonded(address indexed token, address indexed pool, uint256 positionId);
```

**Important: `Bonded` is a best-effort signal, not a reliable graduation oracle.** `bond()` only latches if it is called while price is above `tickCeil`, and the chain keeps no memory of past crossings, so a token can effectively graduate without `Bonded` ever firing. **Recommended:** derive graduation status from the live pool tick vs `tickCeil()`, or use the pad view functions `bondable(token)` and `curveProgressBps(token)` (0 to 10000). Treat `Bonded` as a convenience marker only.

- **Pool swap fee / tier for graduated and pre-graduation pools alike: 1% (`10000`).** It does not change at bond.

---

## 5. Token page URL

```
https://potato.fm/token/<tokenAddress>
```
Robinhood (chainId 4663) is the default chain and needs no query param. Example:
`https://potato.fm/token/0x1d0a632CF332256ff26537B4d9583C74b4266896`

---

## 6. ABIs and key events

The full ABIs are in `potatopad-abi.json` (this package): `PotatoCurvePad`, `PotatoToken`, `PotatoRewardToken`, `PotatoPoorToken`, `PotatoFeeLocker`, and a minimal `UniswapV3Pool`.

For most integrations you need three ABIs: the pad (`PotatoCurvePad`, for creation/bond events and view getters), the token (`PotatoToken` / `PotatoRewardToken` / `PotatoPoorToken`), and the Uniswap V3 pool (for `Swap`).

**Events an indexer needs:**

On the pad `0xbE2aCD...9d4B`:
```solidity
event TokenCreated(address indexed token, address indexed creator, string name, string symbol,
                   address pool, string imageURI, string website, string twitter, string telegram);
event CurveOpened(address indexed token, address indexed pool, uint256 positionId, uint128 liquidity);
event Bonded(address indexed token, address indexed pool, uint256 positionId);   // best-effort, see section 4
// Optional badges:
event RewardTokenLaunched(address indexed token, address indexed creator, uint16 creatorFeeBps, uint16 holderFeeBps);
event PoorTokenLaunched(address indexed token, address indexed creator, uint16 creatorFeeBps);
```

On each token's Uniswap V3 pool (standard Uniswap V3):
```solidity
event Swap(address indexed sender, address indexed recipient, int256 amount0, int256 amount1,
           uint160 sqrtPriceX96, uint128 liquidity, int24 tick);
```
Buy vs sell: compare which side is WETH by token address ordering. WETH flowing into the pool is a buy of the launched token.

**Useful token getters:** `isPoorToken()` (bool), `isRewardToken()` where present, `maxWallet()`, `antiSnipeDeadlineBlock()`.
**Useful pad getters:** `actualStartFdv()`, `actualTopFdv()`, `tickFloor()`, `tickCeil()`, `bondable(token)`, `curveProgressBps(token)`.

---

## Quick reference

- Custom launchpad on native Uniswap V3. Every token is a V3 pool from launch.
- Pad to watch: `0xbE2aCD9044516399aa4C697c299571664fBe9d4B` (versioned; keep legacy list for old tokens).
- Trading fee: 1% on buys and 1% on sells (Uniswap V3 pool fee, symmetric). Not an ERC20 transfer tax, so non-swap transfers are free. Token-side of the fee is burned, WETH-side splits 50/50 creator/treasury.
- Anti-snipe: 2% max wallet for 1200 blocks, then no-op. Not a tax.
- Graduation: no migration (V3 throughout). Derive from tick vs `tickCeil()`, not the `Bonded` event.
- Token URL: `https://potato.fm/token/<address>`.
- Give-the-Poor tokens (`isPoorToken()==true`) have permanent 1% / 2.5% wallet caps.
