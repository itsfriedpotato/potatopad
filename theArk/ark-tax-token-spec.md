# THE ARK — Creator-Configurable Tax Tokens on Uniswap v3
**Build spec for Claude Code. Version 1.1 — Aug 2026. From-scratch build on Uniswap v3. No third-party launch-protocol dependencies.**

---

## 0. Goal

Add a launch mode to The Ark launchpad where the token creator configures, at launch time only:

- **Buy tax rate**: 0–10% (0–1000 bps), slider
- **Sell tax rate**: 0–10% (0–1000 bps), slider
- **Tax allocation** (must sum to exactly 100%):
  - **Creator Funds Wallet** (`creatorBps`) — ETH sent to a wallet the creator sets (dev/marketing)
  - **Buyback & Burn** (`burnBps`) — ETH used to buy the token and burn it
  - **Dividends** (`dividendBps`) — ETH distributed pro-rata to holders, delivered automatically

Everything is immutable after launch. Taxes can only ever go DOWN or expire, never up. The Ark's pools are **Uniswap v3** (full-range position minted at graduation, same as the existing Ark/potatopad flow). All contracts are ours; the only external protocol we touch is Uniswap v3 itself.

Read section 2 carefully before writing any code — v3 dictates three non-obvious design decisions.

---

## 1. Reference architecture: the two-phase tax pipeline

Two phases, one pipeline. All money ends in the same place regardless of phase.

### Phase A — bonding curve (pre-graduation)
- Tax is charged **in ETH** at trade time by the Ark Portal itself. No token-level tax logic runs yet.
- The Portal forwards the ETH tax immediately to the **ArkTaxProcessor**: `processBondingCurveTax()`.
- No liquidation is ever needed in this phase — the money is already ETH.
- **Pre-graduation pool block:** while on the curve, ALL transfers to or from any pool are reverted. Only wallet-to-wallet transfers are allowed. This prevents anyone from seeding a rogue pool before graduation.

### Phase B — after graduation (Uniswap v3)
- The token contract taxes trades **in the token itself**. Taxed amounts accumulate in the token contract's own balance.
- When the accumulated balance crosses a **dynamic liquidation threshold**, the accumulated tokens are liquidated: swapped → ETH through the main pool, and the ETH is sent to the ArkTaxProcessor. (On v3 this is its own transaction — see 2.2.)
- The threshold is **bidirectional and self-adjusting**: after each liquidation, compare actual swap output against a reference expected output. Output worse than expected (weak market) → raise the threshold 1% (bigger, rarer sells, less frequent pressure). Output better than expected (strong market) → lower it 1% (smaller, gentler, more frequent sells). Clamp between `MIN_LIQ_THRESHOLD` and `START_LIQ_THRESHOLD`. One-directional thresholds drift to the floor in bad markets and never recover — the bidirectional rule is the fix.

### ArkTaxProcessor (the splitter)
- Holds ETH in buckets: protocol fee, creator (`creatorBps`), burn (`burnBps`), dividends (`dividendBps`).
- `dispatch()` is **permissionless**: anyone can call it; it pushes each bucket to its destination (creator wallet, burn routine, dividend tracker, treasury). The Ark Trigger Bot calls it whenever balances make it worth the gas.
- Burn bucket behavior: if the token is still on the curve, buy back through the curve and burn; if graduated, swap ETH → token through the main pool and send to the dead address.

### ArkDividendTracker (the automatic rewards)
- **Share tracking:** on every transfer, the token calls `setShare(user, newBalance)` for both sides. Share = current balance, unless excluded.
- **Excluded always:** the pool(s), the token contract, the dividend tracker, the tax processor, dead address, zero address, and anyone below `minimumShareBalance`.
- **Accounting:** accumulated-rewards-per-share. On each ETH deposit: `accPerShare += deposit / totalShares`. Claimable = `share × accPerShare − rewardDebt + pending`. You only earn for deposits that happen while you hold — no retroactive rewards, no staking or opt-in; holding is enough.
- **Claiming is permissionless on behalf of others:** `withdrawDividendsFor(user)` — the caller pays gas, the ETH goes to the holder. This is what makes rewards *automatic*: the Ark Trigger Bot watches every holder's pending balance and claims for them once it crosses a threshold (~$4 USD-equivalent default). Small holders get paid without ever signing anything.
- Dividend asset for v1 is **ETH only**. Alternate dividend assets (the token itself, or an arbitrary ERC-20 via a swap route) are a v2 feature; leave the tracker's deposit interface generic enough to add them later.

---

## 2. The Uniswap v3 constraints (this section governs the whole design)

Uniswap's own docs are explicit: **fee-on-transfer tokens will not function with the v3 router contracts**, and no FOT-supporting router will ever ship; their suggested workarounds are a token wrapper or a custom router. This is why incumbent tax-token launchpads route their tax tokens to v2-style pools. The Ark stays on v3, so we design a v3-native tax pattern with three non-negotiable consequences:

### 2.1 Why sells break naively
v3 pools verify payment with a balance check inside the swap callback: the pool must receive **exactly** the specified input amount. If the token skims tax on transfers INTO the pool, the check fails and **every sell reverts** (instant honeypot). Buys are different: the pool transfers tokens OUT, and skimming on the way out doesn't touch the pool's input-side check.

**Therefore:**
- **BUY (from == mainPool):** skim normally. Recipient gets `amount − buyTax`, tax credits to the token contract. Fully compatible with SwapRouter / Universal Router / aggregators.
- **SELL (to == mainPool):** deliver the FULL `amount` to the pool (never skim it), and debit the sell tax as a **surcharge from the seller's remaining balance**: `extraDebit = amount × sellTaxBps / 10000`, capped at the seller's remaining balance so a max-sell can never revert. Net effect: selling X costs the seller `X + tax` from their balance; the pool's accounting is untouched.
- **Frontend duty:** Ark's own UI caps the sell input at `balance / (1 + sellTax)` and displays the effective amount. External terminals will see pre-tax simulations; document the surcharge pattern in token metadata and the Docs page. Honeypot scanners must be tested against it (section 10).

### 2.2 No liquidation inside transfers — ever
On a v2-style pool, a tax token can liquidate during the transfer that precedes the pair's swap. On v3 that is impossible: the taxed transfer executes **inside** `pool.swap()` (buys: pool→user mid-swap; sells: user→pool inside the payment callback) while the pool's reentrancy lock is held. Any attempt to swap through the same pool from inside `_transfer` reverts.

**Therefore:** liquidation is its own transaction. `liquidate()` is a public, permissionless function, gated only by `accumulated ≥ liquidationThreshold`, that swaps the contract's accumulated tokens → WETH directly against the main pool (the token implements `uniswapV3SwapCallback` and pays from its own balance; the contract is tax-exempt so the pool's balance check passes). Add a caller incentive: 0.5% of liquidation proceeds to `msg.sender`, so liquidation stays alive even without our bot. The Ark Trigger Bot calls it in practice.

### 2.3 Quotes and LP adds
- **QuoterV2 / terminal quotes go through pool math only** — they cannot see token-level tax. Ark's UI must apply buy tax to displayed output and the sell surcharge to displayed cost. External terminals showing pre-tax quotes is normal for tax tokens.
- **LP adds** (NonfungiblePositionManager mint) transfer user→pool, which the sell-surcharge path will also tax. Do NOT special-case this (unsafe to detect); document that third-party LPing during the tax period pays the sell tax. The Ark's own graduation LP mint executes from a tax-exempt address, so the protocol position is unaffected.

---

## 3. Contract architecture

```
ArkPortal (exists — bonding curve + graduation)
   │  launches, collects ETH tax pre-graduation, mints v3 full-range LP at graduation
   ▼
ArkTaxToken (new, ERC-20, one clone per launch — EIP-1167 clones off one implementation)
   │  buy skim / sell surcharge, accumulates tax, permissionless liquidate()
   ▼
ArkTaxProcessor (new, one clone per launch)
   │  ETH buckets: creator / burn / dividend (+ protocol fee), permissionless dispatch()
   ▼
ArkDividendTracker (new, one clone per launch)
      accPerShare accounting, setShare hooks, withdrawDividendsFor()

ArkTriggerBot (off-chain, Node + cron/keeper) — calls liquidate(), dispatch(), batch claims
```

Use OpenZeppelin (Clones, ReentrancyGuard, SafeERC20). Solidity ^0.8.x. No upgradeability on token/processor/tracker — immutability is the honeypot-proofing story. Uniswap v3 interfaces vendored from v3-core / v3-periphery.

---

## 4. Launch parameters & on-chain validation

```solidity
struct TaxConfig {
    uint16 buyTaxBps;        // 0..1000  (max 10%) — REVERT above 1000
    uint16 sellTaxBps;       // 0..1000  (max 10%) — REVERT above 1000
    uint16 creatorBps;       // allocation of collected tax
    uint16 burnBps;          //
    uint16 dividendBps;      //
    address creatorWallet;   // required nonzero if creatorBps > 0
    uint32 taxDuration;      // seconds; 0 = permanent; after expiry all taxes read as 0
    uint96 minimumShareBalance; // dust filter for dividends (default 0)
}
// REQUIRE: creatorBps + burnBps + dividendBps == 10000
// REQUIRE: buyTaxBps + sellTaxBps > 0 for this launch mode (else it's a normal Ark token)
// All fields immutable after initialize(). Provide ONLY two owner functions on the token:
//   reduceTaxes(newBuyBps, newSellBps)  — must be <= current values (down-only)
//   renounce() — sets owner to zero
```

Protocol fee: skim `ARK_FEE_BPS` (e.g. 500 = 5%) off every tax inflow into the processor before the bucket split, to the Ark treasury. Constant, set at factory deploy.

UI contract (matches the settings screen): two sliders 0–10% for buy/sell; allocation section with three sliders + live donut + "Total allocation must be 100%" error state; Reset button. Creator Funds Wallet defaults to the connected wallet.

---

## 5. ArkTaxToken — transfer logic (normative pseudocode)

```
_state: mainPool (v3 pool, set at graduation by Portal), taxProcessor, dividendTracker,
        accumulatedTax (implicit: balanceOf(address(this))), liquidationThreshold,
        graduated (bool), taxExpiry (0 or timestamp), exempt mapping

_isExempt(a): a in {address(this), taxProcessor, dividendTracker, ArkPortal,
              graduation LP executor, dead, zero}

_transfer(from, to, amount):
    if !graduated:
        require(from and to are not registered pools)     // pre-graduation pool block
        super._transfer(from, to, amount)
    else if _isExempt(from) or _isExempt(to) or taxExpired():
        super._transfer(from, to, amount)
    else if from == mainPool:                             // BUY
        tax = amount * buyTaxBps / 10000
        super._transfer(from, address(this), tax)         // implement as split credit
        super._transfer(from, to, amount - tax)
    else if to == mainPool:                               // SELL (or LP add) — surcharge
        super._transfer(from, to, amount)                 // pool gets FULL amount
        surcharge = min(amount * sellTaxBps / 10000, balanceOf(from))
        if surcharge > 0: super._transfer(from, address(this), surcharge)
    else:                                                 // wallet-to-wallet: untaxed
        super._transfer(from, to, amount)

    dividendTracker.setShare(from, balanceOf(from))       // skip for exempt/pool addrs
    dividendTracker.setShare(to, balanceOf(to))
    // NO liquidation here. Ever. See 2.2.
```

`liquidate()` (public, nonReentrant):
```
require(graduated && balanceOf(this) >= liquidationThreshold)
sold   = balanceOf(this)
ethOut = mainPool.swap(...)            // direct pool.swap; this contract implements
                                       // uniswapV3SwapCallback and pays `sold` from itself
bounty = ethOut * 50 / 10000           // 0.5% caller incentive
send bounty -> msg.sender
send (ethOut - bounty) -> taxProcessor.processTax{value:...}()
_adjustThreshold(sold, ethOut)         // section 6
emit Liquidated(sold, ethOut, msg.sender)
```

Swap details: WETH-token pool, sqrtPriceLimitX96 = min/max bound, unwrap WETH→ETH before forwarding. Slippage guard: revert if `ethOut < expectedOut * 85%` where expectedOut derives from the pool's current price pre-swap (prevents a sandwich from draining the tax pot; the bot retries later).

---

## 6. Dynamic liquidation threshold

- Constants on the implementation: `START_LIQ_THRESHOLD` (also the recovery ceiling; use 0.04% of supply = 400k tokens on 1B) and `MIN_LIQ_THRESHOLD` (hard floor; 0.005% = 50k on 1B).
- Store `liqExpectedOutputPerToken` at first liquidation (or derive from graduation price).
- After each liquidation: actual output per token **below** reference → threshold `+1%` (weak market, sell bigger and rarer); **above** reference → threshold `−1%` (strong market, sell smaller and gentler); clamp to [MIN, START]. Update the reference with an EMA (e.g. 20% weight) so it tracks price regimes instead of the launch price forever.

---

## 7. ArkTaxProcessor

```
receive ETH via: processBondingCurveTax() [Portal, pre-grad] and processTax() [token, post-grad]
on receipt: fee = amount * ARK_FEE_BPS / 10000  -> treasuryBalance
            rest split by creatorBps / burnBps / dividendBps -> three bucket balances

dispatch() (public, nonReentrant, anyone):
    1. creatorBucket  -> creatorWallet (plain ETH send; on failure, hold, never revert others)
    2. dividendBucket -> dividendTracker.deposit{value}()
    3. burnBucket:
         if !graduated: ArkPortal.buybackAndBurn{value}(token)   // buy on the curve, burn
         else:          swap ETH->token via mainPool (exact input, slippage-guarded),
                        send tokens to 0x...dEaD
    4. treasuryBalance -> ARK treasury
    emit Dispatched(...)
```

The buyback swap uses the same direct-pool pattern as `liquidate()` but in reverse (ETH in). Note the symmetry: liquidation sells tax tokens, the burn bucket buys them back — net sell pressure from the tax system is only `creatorBps + dividendBps` of collected tax.

---

## 8. ArkDividendTracker (ETH dividends, v1)

Standard magnified `accPerShare` implementation:

```
setShare(user, balance)   // token-only. Settles pending at old share, records new share.
                          // Excluded or below minimumShareBalance => share = 0
deposit() payable         // accPerShare += msg.value * 1e36 / totalShares; if totalShares==0, hold
withdrawableDividendOf(user) view
withdrawDividends()                    // self-claim
withdrawDividendsFor(user)             // ANYONE pays gas, ETH goes to user — the automation hook
distributeDividend(address[] users)    // batch withdrawFor, bounded loop (<=200), skip zeros
```

Exclusions per section 1. ETH send with .call, 30k gas cap; failed sends credit back to pending (never brick the loop). Events for every settle/claim so the bot and the UI can index.

---

## 9. ArkTriggerBot (this is "how the rewards are automatic")

Node service, one process per chain, wallet funded with gas ETH. Three jobs on a loop (30–60s):

1. **Liquidation watcher** — for every live tax token: read `balanceOf(token)` vs `liquidationThreshold`; if over AND estimated proceeds > gas × 3, call `liquidate()`. (The 0.5% bounty usually makes this self-funding.)
2. **Dispatcher** — read processor bucket balances; call `dispatch()` when total ≥ a configurable floor (e.g. 0.02 ETH) or age > 24h.
3. **Auto-claimer** — index `setShare`/deposit events into a holder set per token; poll `withdrawableDividendOf`; when a holder's pending ≥ the $4-equivalent default, push into a batch; call `distributeDividend(batch)` of ≤200 addresses. Holders receive ETH without ever signing. Persist cursor state; idempotent restarts.

Everything the bot does is permissionless by design, so if the bot is down, any community member or third-party keeper can trigger the same functions — funds are never stuck. Permissionless core, bot as convenience: that is the trust model.

---

## 10. Security checklist (block merge until all green)

- [ ] Tax caps enforced on-chain at initialize AND in reduceTaxes (≤1000 bps each, down-only)
- [ ] Allocation sum == 10000 enforced on-chain
- [ ] No owner function can: raise taxes, change wallets, pause trading, blacklist, mint
- [ ] Sell path NEVER reduces the amount delivered to the pool (v3 invariant — test with SwapRouter, UniversalRouter, and a raw pool.swap)
- [ ] Max-sell (100% of balance) succeeds via standard router (surcharge caps at remaining balance)
- [ ] liquidate() and dispatch() nonReentrant; liquidate() reverts cleanly mid-pool-lock (call it from inside a swap callback in tests — must revert, not corrupt)
- [ ] Slippage guards on liquidation and buyback swaps (sandwich test in fork sim)
- [ ] Dividend send failure cannot block other holders' claims
- [ ] Run GoPlus / DeBot / honeypot-scanner simulations against a deployed testnet token; document the surcharge pattern in token metadata so terminals label it a tax token, not a honeypot
- [ ] Fuzz: invariant `sum(balances) == totalSupply` under buy/sell/surcharge paths
- [ ] Fork tests against the real chain's v3 factory/router addresses

## 11. Test plan (Foundry)

- Unit: transfer matrix {buy, sell, wallet, exempt, pre-grad pool-block, expired tax} × {0%, 5%, 10%}
- Unit: threshold adjustment up/down/clamped; EMA reference drift
- Integration (fork): full lifecycle — launch → curve trades w/ ETH tax → graduation + v3 full-range mint → DEX buys/sells → liquidate → dispatch → dividends land via withdrawDividendsFor
- Integration: buyback&burn both phases; creator wallet receives; treasury receives
- Adversarial: sandwich liquidation, dust-holder gas grief (minimumShareBalance), reentrancy on ETH receives, sell-all via 3 different routers
- Bot: dry-run mode against fork, restart-with-state test

## 12. Milestones

1. Contracts scaffold + ArkTaxToken transfer matrix green (unit)
2. Liquidation + processor + dividends green (unit + fork)
3. Portal integration: curve-phase ETH tax + graduation wiring + pre-grad pool block
4. Trigger bot MVP (all three jobs, dry-run)
5. Testnet deploy + scanner/terminal compatibility pass
6. Frontend: creator settings UI (sliders + allocation donut + validation) + token-page tax badge (buy/sell %, "rewards paid automatically in ETH", next-liquidation progress bar)

## 13. Sources

- Uniswap v3: developers.uniswap.org — Protocol Overview; Token Integration Issues (fee-on-transfer unsupported by v3 routers); v3-core / v3-periphery repos for pool swap + callback interfaces
- Tax pipeline, dynamic liquidation threshold, and permissionless-claim dividend patterns validated against public documentation of existing EVM tax-token launch protocols (researched Aug 2026)
