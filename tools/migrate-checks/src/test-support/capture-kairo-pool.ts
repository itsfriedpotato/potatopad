/**
 * Writes kairo-pool-29194401.json: the KAIRO pool's state at block 29,194,401, read once through ARC_RPC_URL (read-only). The unit
 * tests replay it, offline, against the outputs that KairoSell.fork.t.sol measured from a real pool.swap at the same block
 * (contracts-migrate/test/fixtures/g2-recovery.json). Not a test: run by hand, `npx tsx src/test-support/capture-kairo-pool.ts`.
 */
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createPublicClient, http, type PublicClient } from "viem";
import { readPoolState } from "../pool-state.js";

async function main() {
  const url = process.env.ARC_RPC_URL;
  if (!url) throw new Error("ARC_RPC_URL is not set");
  const client = createPublicClient({ transport: http(url, { retryCount: 0, timeout: 60_000 }) }) as PublicClient;
  const s = await readPoolState(client, "0xe59c7FaDA87C866cfFC9261c4E7Cb19848f0F3Db", 29_194_401n);
  const out = {
    note: "Written by src/test-support/capture-kairo-pool.ts: the KAIRO pool's slot0, liquidity and every initialized tick above the price, at the block of contracts-migrate/test/fixtures/g2-recovery.json.",
    pool: s.pool, blockNumber: Number(s.blockNumber), factory: s.factory, token0: s.token0, token1: s.token1, feePips: s.feePips, tickSpacing: s.tickSpacing,
    liquidity: s.liquidity.toString(), sqrtPriceX96: s.sqrtPriceX96.toString(), tick: s.tick, feeProtocol: s.feeProtocol, unlocked: s.unlocked,
    initialized: s.initialized.map((t) => ({ tick: t.tick, liquidityNet: t.liquidityNet.toString() })),
  };
  writeFileSync(join(dirname(fileURLToPath(import.meta.url)), "kairo-pool-29194401.json"), `${JSON.stringify(out, null, 1)}\n`);
  console.log(`${s.initialized.length} initialized ticks, tick ${s.tick}, spacing ${s.tickSpacing}, fee ${s.feePips}`);
}
main().catch((e) => {
  console.error(String(e?.shortMessage ?? e?.message ?? e).replace(/https?:\/\/\S+/g, "<url>"));
  process.exit(1);
});
