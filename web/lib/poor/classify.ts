// Wallet trade-PnL classification for "Give the Poor Mode".
//
// SECRET-SAUCE BOUNDARY: this file runs ONLY on the classifier box (keeper).
// It is never imported by client components, API routes, or anything shipped
// to the browser. Thresholds arrive via env on the box.
//
// Input: normalized transfer legs (native ETH + ERC-20) for one wallet, from
// any source (Alchemy getAssetTransfers or the raw log scan). Output: trading
// PnL (realized + holdings-at-current-price) and a tier decision.
//
// What counts as a TRADE: a transaction where the wallet's native/WETH leg
// moved in one direction AND at least one other token moved the other way.
// Plain transfers and airdrops (no ETH leg) never count as trades — they can
// only add to holdings (0-cost), which makes a wallet look RICHER, never
// poorer. That asymmetry is deliberate: it is the conservative direction.

/** Sentinel token address for the native ETH leg. */
export const NATIVE = "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";

export interface RawTransfer {
  txHash: string;
  blockNumber: number;
  /** lowercase token address, or NATIVE for native ETH */
  token: string;
  from: string;
  to: string;
  /** raw wei units */
  value: bigint;
}

export interface WalletStats {
  address: string;
  /** txs with both an ETH-side leg and a token-side leg */
  trades: number;
  /** ETH+WETH that left the wallet in trades (buys), wei */
  spentWeth: bigint;
  /** ETH+WETH that entered the wallet in trades (sells), wei */
  receivedWeth: bigint;
  /** received - spent */
  realizedWeth: bigint;
  /** current value of remaining token deltas, wei */
  holdingsWeth: bigint;
  /** realized + holdings */
  totalPnlWeth: bigint;
  /** earliest block the wallet moved anything; 0 when no transfers */
  firstSeenBlock: number;
  /** net per-token balances (non-ETH tokens) — the keeper uses these to pick
   *  which tokens to syncTier on a tier change */
  balances: Map<string, bigint>;
}

export interface TierThresholds {
  /** minimum trade count before a wallet can be POOR at all */
  minTrades: number;
  /** total PnL must be ≤ this (wei) to be POOR */
  poorMaxWethWei: bigint;
  /** wallet's firstSeenBlock must be at least this many blocks old */
  minAgeBlocks: number;
}

const WETH = "0x0bd7d308f8e1639fab988df18a8011f41eacad73";

function isEthSide(token: string, weth: string): boolean {
  const t = token.toLowerCase();
  return t === NATIVE || t === weth.toLowerCase();
}

/**
 * Net the wallet's transfers into cashflow stats. `prices` maps token address
 * (lowercase) → WETH per whole token scaled by 1e18 (bigint, exact); tokens
 * without a price count as zero-value holdings (unknown ≠ rich, and unknown ≠
 * poor either — they just don't move the score).
 */
export function computeStats(
  wallet: string,
  transfers: RawTransfer[],
  prices: ReadonlyMap<string, bigint>,
  weth: string = WETH,
): WalletStats {
  const me = wallet.toLowerCase();
  // Per-tx net legs for the wallet: token -> signed amount.
  const perTx = new Map<string, { block: number; legs: Map<string, bigint> }>();
  const balances = new Map<string, bigint>();
  let firstSeenBlock = 0;

  for (const tr of transfers) {
    const from = tr.from.toLowerCase();
    const to = tr.to.toLowerCase();
    if (from !== me && to !== me) continue;
    const sign = to === me ? 1n : -1n;
    const amt = sign * tr.value;
    const token = tr.token.toLowerCase();

    let tx = perTx.get(tr.txHash);
    if (!tx) {
      tx = { block: tr.blockNumber, legs: new Map() };
      perTx.set(tr.txHash, tx);
    }
    tx.legs.set(token, (tx.legs.get(token) ?? 0n) + amt);
    balances.set(token, (balances.get(token) ?? 0n) + amt);
    if (firstSeenBlock === 0 || tr.blockNumber < firstSeenBlock) firstSeenBlock = tr.blockNumber;
  }

  let trades = 0;
  let spent = 0n;
  let received = 0n;
  for (const { legs } of perTx.values()) {
    let ethDelta = 0n;
    let hasTokenLeg = false;
    for (const [token, amt] of legs) {
      if (isEthSide(token, weth)) ethDelta += amt;
      else if (amt !== 0n) hasTokenLeg = true;
    }
    if (ethDelta === 0n || !hasTokenLeg) continue; // not a trade
    trades++;
    if (ethDelta < 0n) spent += -ethDelta;
    else received += ethDelta;
  }

  let holdings = 0n;
  for (const [token, bal] of balances) {
    if (bal <= 0n || isEthSide(token, weth)) continue;
    const priceE18 = prices.get(token);
    if (!priceE18 || priceE18 <= 0n) continue;
    holdings += (bal * priceE18) / 10n ** 18n;
  }

  const realized = received - spent;
  const tokenBalances = new Map<string, bigint>();
  for (const [token, bal] of balances) {
    if (!isEthSide(token, weth)) tokenBalances.set(token, bal);
  }
  return {
    address: me,
    trades,
    spentWeth: spent,
    receivedWeth: received,
    realizedWeth: realized,
    holdingsWeth: holdings,
    totalPnlWeth: realized + holdings,
    firstSeenBlock,
    balances: tokenBalances,
  };
}

export const TIER_NONE = 0 as const;
export const TIER_POOR = 1 as const;
export type Tier = typeof TIER_NONE | typeof TIER_POOR;

/** POOR iff the wallet is an established, actively-trading, weak-PnL wallet. */
export function tierFor(
  stats: WalletStats,
  thresholds: TierThresholds,
  latestBlock: number,
): Tier {
  if (stats.trades < thresholds.minTrades) return TIER_NONE;
  if (stats.totalPnlWeth > thresholds.poorMaxWethWei) return TIER_NONE;
  if (stats.firstSeenBlock === 0) return TIER_NONE;
  if (latestBlock - stats.firstSeenBlock < thresholds.minAgeBlocks) return TIER_NONE;
  return TIER_POOR;
}
