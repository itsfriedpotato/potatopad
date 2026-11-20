/**
 * G2 follow-through: recomputes the PRD section 4 recovery table from measured pool state, read-only.
 *
 *   ARC_RPC_URL=... npx tsx src/g2-recovery.ts --block N --depositable <raw KAIRO> --fee-bps N [--pool 0x..] [--fixture path.json]
 *
 * --fee-bps (HH2, PRD v2.1) is required: the migration's fee, 0 to 500 (src/fee.ts), typed by hand. KAIRO's is 0. With --plan, a
 * --fee-bps that isn't the plan's feeBps is FEE_BPS_MISMATCH. The first line printed is the MIGRATION FEE line.
 *
 * --depositable is the snapshot tool's included total at the same block: KAIRO that can actually be deposited. "d"
 * in the table is a share of it. --fixture writes what the fork test needs to hold this math against a real pool.swap.
 *
 * Reads, all at --block: slot0, liquidity, fee, tickSpacing, every word of tickBitmap above the current tick, and
 * liquidityNet for every initialized tick found. PRD v1.0's DexScreener figures are printed beside the result, because
 * they are what v1.2 section 4 replaced. For the runbook's minimum-out use sell-floor.ts (ruling W3).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { formatUnits, getAddress, parseAbi, type Address } from "viem";
import { checkFeeBpsFlag, feeBpsFromJson, feeBpsFromText, feeHeadline, feeOf, feePercent } from "./fee.js";
import { clientOrSkip, fail, withRetry } from "./lib.js";
import { POOL_ABI, readPoolState } from "./pool-state.js";
import { Q96, sellToken1, sqrtRatioAtTick } from "./v3-math.js";

const POOL_DEFAULT = "0xe59c7FaDA87C866cfFC9261c4E7Cb19848f0F3Db";
const ERC20 = parseAbi(["function balanceOf(address) view returns (uint256)"]);

const SHARES = [10, 25, 50, 75, 100];
/**
 * PRD v1.0 section 4, DexScreener-based, with v1.0's 2.5% fee. d: [recovered, fee, net]. M1.10 R9-18: v1.0's "above the 8,107 cap" column is gone. That cap
 * was the largest opening buy under a $45k bond (PRD v1.0-v1.3 section 4); the launch has no such cap now (the whole net buys in, Y3),
 * so a figure against it meant nothing.
 */
const PRD: Record<number, [number, number, number]> = {
  10: [27_234, 681, 26_554],
  25: [40_329, 1_008, 39_321],
  50: [48_027, 1_201, 46_826],
  75: [51_290, 1_282, 50_008],
  100: [53_094, 1_327, 51_767],
};
const V1_CIRCULATING = 895_400_000n * 10n ** 18n; // 447.7M at d = 50%

const usd = (raw: bigint) => Number(formatUnits(raw, 6));
const whole = (n: number) => Math.round(n).toLocaleString("en-US");
const signed = (n: number) => `${n >= 0 ? "+" : ""}${whole(n)}`;

async function main() {
  const client = clientOrSkip("g2-recovery");
  const { values } = parseArgs({
    options: {
      block: { type: "string" },
      depositable: { type: "string" },
      pool: { type: "string", default: POOL_DEFAULT },
      fixture: { type: "string" },
      "fee-bps": { type: "string" },
      plan: { type: "string" },
    },
  });
  const feeBps = values.plan === undefined ? feeBpsFromText(values["fee-bps"]) : checkFeeBpsFlag(feeBpsFromJson((JSON.parse(readFileSync(values.plan, "utf8")) as { feeBps?: unknown }).feeBps), values["fee-bps"]);
  console.log(feeHeadline(feeBps)); // HH2: the first line
  if (!values.block || !values.depositable) throw new Error("--block and --depositable are required");
  const blockNumber = BigInt(values.block);
  const depositable = BigInt(values.depositable);
  const pool = getAddress(values.pool!);
  const chainId = await withRetry(() => client.getChainId());
  if (chainId !== 5042) throw new Error(`chain id ${chainId} is not Arc mainnet 5042`);
  const { token0, token1, feePips, tickSpacing, liquidity, sqrtPriceX96, tick, feeProtocol, initialized } = await readPoolState(client, pool, blockNumber);
  const [protocolUsdc, protocolKairo] = await withRetry(() => client.readContract({ address: pool, abi: POOL_ABI, functionName: "protocolFees", blockNumber }));
  const balance = (asset: Address) => withRetry(() => client.readContract({ address: asset, abi: ERC20, functionName: "balanceOf", args: [pool], blockNumber }));
  const [usdcBalance, kairoBalance] = await Promise.all([balance(token0), balance(token1)]);

  // What the liquidity in range can actually pay. Pool balances also hold uncollected fees, which a swap cannot reach.
  let reachableUsdc = 0n;
  let reachablePrice = sqrtPriceX96;
  let L = liquidity;
  for (const t of initialized) {
    const target = sqrtRatioAtTick(t.tick);
    if (L > 0n) reachableUsdc += ((L << 96n) * (target - reachablePrice)) / target / reachablePrice;
    reachablePrice = target;
    L += t.liquidityNet;
  }
  const virtualKairo = (liquidity * sqrtPriceX96) / Q96;

  console.log(`chain ${chainId}, block ${blockNumber}, pool ${pool}`);
  console.log(`token0 ${token0}, token1 ${token1}, fee ${feePips} pips`);
  console.log(`slot0: tick ${tick}, sqrtPriceX96 ${sqrtPriceX96}; liquidity ${liquidity}`);
  console.log(`pool balances: ${formatUnits(usdcBalance, 6)} USDC, ${formatUnits(kairoBalance, 18)} KAIRO`);
  console.log(`initialized ticks above current: ${initialized.length}: ${initialized.map((t) => `${t.tick} (net ${t.liquidityNet})`).join(", ")}`);
  console.log(`USDC a sell can reach: ${formatUnits(reachableUsdc, 6)} (pool balance less uncollected fees and rounding)`);
  console.log(`KAIRO on the active curve: ${formatUnits(virtualKairo, 18)} virtual, against ${formatUnits(kairoBalance, 18)} in the pool`);
  console.log(`feeProtocol ${feeProtocol}: token0 1/${feeProtocol & 15}, token1 1/${feeProtocol >> 4} of the swap fee goes to the protocol. Accrued: ${formatUnits(protocolUsdc, 6)} USDC, ${formatUnits(protocolKairo, 18)} KAIRO`);
  // Spot in USDC per KAIRO: token0 per token1 is (Q96 / sqrtP)^2, then 1e18 / 1e6 decimals.
  const spot = (Number(Q96) / Number(sqrtPriceX96)) ** 2 * 1e12;
  console.log(`spot: ${spot.toPrecision(6)} USDC per KAIRO. Runbook step 6's minimum-out comes from sell-floor.ts, not from a TWAP (W3)`);
  console.log(`depositable KAIRO (d = 100%): ${formatUnits(depositable, 18)}; PRD v1.0 used 895.4M`);

  type Row = { d: number; sold: bigint; amountOut: bigint; fee: bigint; unsold: bigint; endTick: number };
  const belowSpot = (r: Row) => 100 * (1 - usd(r.amountOut) / (Number(formatUnits(r.sold, 18)) * spot));
  const table = (base: bigint): Row[] =>
    SHARES.map((d) => {
      const sold = (base * BigInt(d)) / 100n;
      const r = sellToken1(sqrtPriceX96, tick, tickSpacing, liquidity, BigInt(feePips), initialized, sold);
      return { d, sold, amountOut: r.amountOut, fee: r.fee, unsold: r.unsold, endTick: r.endTick };
    });

  const print = (title: string, rows: Row[]) => {
    console.log(`\n${title}`);
    console.log(`d    | KAIRO sold   | recovered | fee ${feePercent(feeBps).padEnd(5)}| net    | v1.0 recov.   | diff    | v1.0 net (2.5%) | diff    | avg below spot | KAIRO unsold`);
    for (const r of rows) {
      const recovered = usd(r.amountOut);
      const fee = usd(feeOf(r.amountOut, feeBps));
      const net = recovered - fee;
      const prd = PRD[r.d];
      console.log(
        `${String(r.d).padStart(3)}% | ${whole(Number(formatUnits(r.sold, 18))).padStart(12)} | ${whole(recovered).padStart(9)} | ${whole(fee).padStart(8)} | ${whole(net).padStart(6)} | ${whole(prd[0]).padStart(13)} | ${signed(recovered - prd[0]).padStart(7)} | ${whole(prd[2]).padStart(15)} | ${signed(net - prd[2]).padStart(7)} | ${`${belowSpot(r).toFixed(1)}%`.padStart(14)} | ${whole(Number(formatUnits(r.unsold, 18)))}`,
      );
    }
  };
  const measured = table(depositable);
  const prdSized = table(V1_CIRCULATING);
  print("MEASURED: d is a share of the depositable supply at this block", measured);
  print("SENSITIVITY: same pool state, d is a share of PRD v1.0's 895.4M", prdSized);

  if (values.fixture) {
    writeFileSync(
      values.fixture,
      `${JSON.stringify(
        {
          note: "Written by tools/migrate-checks/src/g2-recovery.ts. The KairoSell fork test holds this math against a real pool.swap at this block.",
          block: Number(blockNumber),
          depositable: depositable.toString(),
          sells: measured.map((r) => r.sold.toString()),
          expectedUsdcOut: measured.map((r) => r.amountOut.toString()),
          expectedUnsold: measured.map((r) => r.unsold.toString()),
        },
        null,
        2,
      )}\n`,
    );
    console.log(`\nfixture written`);
  }
}

main().catch(fail);
