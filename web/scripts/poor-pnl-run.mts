// Ad-hoc PnL for a few wallets using the keyless log-scan classifier.
// Bounded to the potato era (curve pad launched ~14.9M) so it's tractable.
// Realized PnL only (no holdings pricing).
//   RPC_URL=<a direct node> npx tsx scripts/poor-pnl-run.mts
//
// RPC MUST come from env — never hardcode a keyed endpoint in a committed file.
// Use a direct node (a keyed Chainstack/Alchemy URL from .env.local, or your own);
// the public /api/rpc proxy rate-limits these historical scans.
import { fetchWalletTransfers } from "../lib/poor/sources/logScan";
import { computeStats } from "../lib/poor/classify";

const RPC = process.env.RPC_URL;
if (!RPC) {
  console.error("Set RPC_URL to a direct node, e.g. RPC_URL=https://…  npx tsx scripts/poor-pnl-run.mts");
  process.exit(1);
}
const WETH = "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73";
const FROM = 14_900_000n; // curve-pad era onward

const WALLETS = [
  "0xb6b1f6f8f6fd72eef126884cafe0798162404b3d",
  "0x5d35c69ccf384416e2c4263c19fa17c12ce7b500",
  "0xbb59f4c10e3ebaa13e55c06888951db320ca9f4f",
  "0xd3358b1f39a6a71911c6e33717d185f99d43e80d", // treasury
];

const f = (wei: bigint) => (Number(wei) / 1e18).toFixed(5);

for (const w of WALLETS) {
  const t0 = Date.now();
  try {
    const transfers = await fetchWalletTransfers(w, {
      rpcUrl: RPC,
      weth: WETH,
      fromBlock: FROM,
      concurrency: 8,
      maxReceipts: 5000,
    });
    const s = computeStats(w, transfers, new Map(), WETH);
    console.log(
      `${w}\n  trades=${s.trades}  spent=${f(s.spentWeth)} ETH  received=${f(s.receivedWeth)} ETH  ` +
        `realized=${f(s.realizedWeth)} ETH  firstBlock=${s.firstSeenBlock}  (${((Date.now() - t0) / 1000).toFixed(0)}s, ${transfers.length} legs)`,
    );
  } catch (e) {
    console.log(`${w}\n  ERROR: ${(e as Error).message}`);
  }
}
