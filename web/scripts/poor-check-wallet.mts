// Check any wallet through the poor-wallet classifier, end to end.
// Usage:  npx tsx scripts/poor-check-wallet.mts <address> [fromBlock]
// Env:    RPC_URL (default: public RH endpoint), MIN_TRADES, POOR_MAX_ETH,
//         MIN_AGE_BLOCKS — same knobs the keeper uses.
//
// Box-side diagnostic — never shipped to the client.

import { computeStats, tierFor, NATIVE, type TierThresholds } from "../lib/poor/classify";
import { fetchWalletTransfers } from "../lib/poor/sources/logScan";
import { allPadDeployments } from "../lib/config";

const RPC_URL = process.env.RPC_URL ?? "https://rpc.mainnet.chain.robinhood.com";
const WETH = "0x0bd7d308f8e1639fab988df18a8011f41eacad73";
const FROM_BLOCK = BigInt(process.argv[3] ?? "14984902");

const wallet = (process.argv[2] ?? "").toLowerCase();
if (!/^0x[0-9a-f]{40}$/.test(wallet)) {
  console.error("usage: npx tsx scripts/poor-check-wallet.mts <address> [fromBlock]");
  process.exit(1);
}

let id = 0;
async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  const res = await fetch(RPC_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
  });
  const j = (await res.json()) as { result?: T; error?: { message: string } };
  if (j.error) throw new Error(`${method}: ${j.error.message}`);
  return j.result as T;
}

const Q192 = 2n ** 192n;
const E18 = 10n ** 18n;
const fmt = (wei: bigint) => (Number(wei) / 1e18).toFixed(5);

// Every pad that ever launched a token (from config — curve pads use curves(),
// direct pads use tokens(); both return the pool as word 1, so we just try both
// selectors on every pad).
const PAD_READS = allPadDeployments(4663).flatMap((p) => [
  [p.address, "0x2cc3dc6e"], // curves(address)
  [p.address, "0xe4860339"], // tokens(address)
] as const);

async function padPoolOf(token: string): Promise<string | null> {
  for (const [pad, selector] of PAD_READS) {
    try {
      const res = await rpc<string>("eth_call", [
        { to: pad, data: selector + token.slice(2).padStart(64, "0") },
        "latest",
      ]);
      const pool = "0x" + res.slice(66, 130).slice(24);
      if (pool !== "0x0000000000000000000000000000000000000000") return pool;
    } catch {
      // wrong selector for this pad / token — try the next read
    }
  }
  return null;
}

async function priceE18(token: string, pool: string): Promise<bigint> {
  const [slot0, t0] = await Promise.all([
    rpc<string>("eth_call", [{ to: pool, data: "0x3850c7bd" }, "latest"]),
    rpc<string>("eth_call", [{ to: pool, data: "0x0dfe1681" }, "latest"]),
  ]);
  const sqrt = BigInt("0x" + slot0.slice(2, 66));
  if (sqrt === 0n) return 0n;
  const tokenIs0 = "0x" + t0.slice(26) === token;
  // WETH per token, scaled 1e18: token1/token0 price when WETH is token1…
  return tokenIs0 ? (sqrt * sqrt * E18) / Q192 : (E18 * Q192) / (sqrt * sqrt);
}

const t0 = Date.now();
const legs = await fetchWalletTransfers(wallet, { rpcUrl: RPC_URL, weth: WETH, fromBlock: FROM_BLOCK });
console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${legs.length} transfer legs`);

// Balances from legs, then price the held ones via their pad pools.
const balances = new Map<string, bigint>();
for (const l of legs) {
  if (l.token === NATIVE) continue;
  const sign = l.to.toLowerCase() === wallet ? 1n : -1n;
  balances.set(l.token, (balances.get(l.token) ?? 0n) + sign * l.value);
}

const prices = new Map<string, bigint>();
for (const [token, bal] of balances) {
  if (bal <= 0n) continue;
  try {
    const pool = await padPoolOf(token);
    if (!pool) {
      console.log(`  (no pad pool for ${token} — priced at 0)`);
      continue;
    }
    prices.set(token, await priceE18(token, pool));
  } catch {
    console.log(`  (price failed for ${token})`);
  }
}

const latest = Number(BigInt((await rpc<string>("eth_blockNumber", [])) as string));
const thresholds: TierThresholds = {
  minTrades: Number(process.env.MIN_TRADES ?? 3),
  poorMaxWethWei: BigInt(Math.round(Number(process.env.POOR_MAX_ETH ?? "1") * 1e18)),
  minAgeBlocks: Number(process.env.MIN_AGE_BLOCKS ?? 43000),
};

const stats = computeStats(wallet, legs, prices);
const tier = tierFor(stats, thresholds, latest);

console.log(`\n=== ${wallet} ===`);
console.log(`trades         : ${stats.trades}`);
console.log(`spent          : ${fmt(stats.spentWeth)} ETH`);
console.log(`received       : ${fmt(stats.receivedWeth)} ETH`);
console.log(`realized PnL   : ${fmt(stats.realizedWeth)} ETH`);
console.log(`holdings value : ${fmt(stats.holdingsWeth)} ETH`);
console.log(`total PnL      : ${fmt(stats.totalPnlWeth)} ETH`);
console.log(`first seen     : block ${stats.firstSeenBlock} (${latest - stats.firstSeenBlock} blocks ago)`);
console.log(`tier           : ${tier === 1 ? "POOR (1) — 2.5% cap + rewards" : "NONE (0) — 1% cap"}`);
console.log(`thresholds     : trades≥${thresholds.minTrades}, pnl≤${fmt(thresholds.poorMaxWethWei)}, age≥${thresholds.minAgeBlocks}`);
console.log(`done in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
