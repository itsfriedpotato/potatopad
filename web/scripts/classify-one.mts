// One-shot: classify a single wallet with the KEEPER'S exact logic.
//   WALLET=0x… npx tsx scripts/classify-one.mts
import { createPublicClient, http, parseAbi, type Address } from "viem";
import { computeStats, tierFor, type TierThresholds } from "../lib/poor/classify";
import { fetchWalletTransfers } from "../lib/poor/sources/logScan";

const WALLET = (process.env.WALLET ?? process.argv[2] ?? "").toLowerCase();
const RPC = process.env.RPC_URL ?? "https://rpc.mainnet.chain.robinhood.com";
const WETH = "0x0bd7d308f8e1639fab988df18a8011f41eacad73";
const CURVE_PAD = "0xbE2aCD9044516399aa4C697c299571664fBe9d4B" as Address;
const ERA_FLOOR = 14_984_902n;
const THRESHOLDS: TierThresholds = {
  minTrades: Number(process.env.MIN_TRADES ?? 3),
  poorMaxWethWei: BigInt(Math.round(Number(process.env.POOR_MAX_ETH ?? 1) * 1e18)),
  minAgeBlocks: Number(process.env.MIN_AGE_BLOCKS ?? 43_000),
};

const client = createPublicClient({ transport: http(RPC, { timeout: 30_000 }) });
const CURVES = parseAbi([
  "function curves(address) view returns (address creator, address pool, uint256 positionId, bool bonded)",
]);
const SLOT0 = parseAbi([
  "function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16, uint16, uint16, uint8, bool)",
  "function token0() view returns (address)",
]);
const Q192 = 2n ** 192n;
const E18 = 10n ** 18n;
const ZERO = "0x0000000000000000000000000000000000000000";

async function poolOf(token: string): Promise<Address | null> {
  try {
    const c = (await client.readContract({
      address: CURVE_PAD, abi: CURVES, functionName: "curves", args: [token as Address],
    })) as readonly [string, string, bigint, boolean];
    if (c[1] !== ZERO) return c[1] as Address;
  } catch { /* not on this pad */ }
  return null;
}
async function priceE18(token: string, pool: Address): Promise<bigint> {
  const [slot0, t0] = await Promise.all([
    client.readContract({ address: pool, abi: SLOT0, functionName: "slot0" }) as Promise<readonly bigint[]>,
    client.readContract({ address: pool, abi: SLOT0, functionName: "token0" }) as Promise<string>,
  ]);
  const sqrt = slot0[0];
  if (sqrt === 0n) return 0n;
  return t0.toLowerCase() === token ? (sqrt * sqrt * E18) / Q192 : (E18 * Q192) / (sqrt * sqrt);
}

async function main() {
  if (!/^0x[0-9a-f]{40}$/.test(WALLET)) throw new Error("set WALLET=0x…");
  const latest = Number(await client.getBlockNumber());
  process.stderr.write(`scanning ${WALLET} from block ${ERA_FLOOR} to ${latest} …\n`);
  const legs = await fetchWalletTransfers(WALLET, { rpcUrl: RPC, weth: WETH, fromBlock: ERA_FLOOR });
  const pass1 = computeStats(WALLET, legs, new Map());
  const prices = new Map<string, bigint>();
  for (const [token, bal] of pass1.balances) {
    if (bal <= 0n) continue;
    const pool = await poolOf(token);
    if (pool) prices.set(token, await priceE18(token, pool));
  }
  const s = computeStats(WALLET, legs, prices);
  const tier = tierFor(s, THRESHOLDS, latest);
  const age = s.firstSeenBlock ? latest - s.firstSeenBlock : 0;
  const eth = (w: bigint) => (Number(w) / 1e18).toFixed(4);
  const chk = (ok: boolean) => (ok ? "PASS" : "FAIL");

  console.log(`\nwallet ${WALLET}`);
  console.log(`  trades        : ${s.trades}          ${chk(s.trades >= THRESHOLDS.minTrades)} (need ≥ ${THRESHOLDS.minTrades})`);
  console.log(`  realized PnL  : ${eth(s.realizedWeth)} ETH`);
  console.log(`  holdings@now  : ${eth(s.holdingsWeth)} ETH`);
  console.log(`  total PnL     : ${eth(s.totalPnlWeth)} ETH   ${chk(s.totalPnlWeth <= THRESHOLDS.poorMaxWethWei)} (need ≤ ${Number(THRESHOLDS.poorMaxWethWei) / 1e18})`);
  console.log(`  first block   : ${s.firstSeenBlock}, age ${age} blocks   ${chk(s.firstSeenBlock > 0 && age >= THRESHOLDS.minAgeBlocks)} (need ≥ ${THRESHOLDS.minAgeBlocks})`);
  console.log(`\n  => TIER ${tier}  ${tier === 1 ? "POOR ✅ (would get 2.5% cap + 9x rewards)" : "NOT poor ❌ (stays 1% cap / 1x)"}\n`);
}
main().catch((e) => { console.error("ERR", e.message); process.exit(1); });
