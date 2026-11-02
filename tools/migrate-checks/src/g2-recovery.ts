/**
 * G2 follow-through: recomputes PRD section 4.3's recovery table from measured pool state, read-only.
 *
 *   ARC_RPC_URL=... npx tsx src/g2-recovery.ts --block N --depositable <raw KAIRO> [--pool 0x..] [--fixture path.json]
 *
 * --depositable is the snapshot tool's included total at the same block: KAIRO that can actually be deposited. "d"
 * in the table is a share of it. --fixture writes what the fork test needs to hold this math against a real pool.swap.
 *
 * Reads, all at --block: slot0, liquidity, fee, tickSpacing, every word of tickBitmap above the current tick, and
 * liquidityNet for every initialized tick found. The DexScreener figures in the PRD are printed beside the result.
 */
import { writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { formatUnits, getAddress, parseAbi, type Address } from "viem";
import { clientOrSkip, fail, withRetry } from "./lib.js";
import { MAX_TICK, Q96, sellToken1, sqrtRatioAtTick } from "./v3-math.js";

const POOL_DEFAULT = "0xe59c7FaDA87C866cfFC9261c4E7Cb19848f0F3Db";
const POOL = parseAbi([
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function fee() view returns (uint24)",
  "function tickSpacing() view returns (int24)",
  "function liquidity() view returns (uint128)",
  "function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint8 feeProtocol, bool unlocked)",
  "function protocolFees() view returns (uint128 token0, uint128 token1)",
  "function tickBitmap(int16) view returns (uint256)",
  "function ticks(int24) view returns (uint128 liquidityGross, int128 liquidityNet, uint256 feeGrowthOutside0X128, uint256 feeGrowthOutside1X128, int56 tickCumulativeOutside, uint160 secondsPerLiquidityOutsideX128, uint32 secondsOutside, bool initialized)",
]);
const ERC20 = parseAbi(["function balanceOf(address) view returns (uint256)"]);

const CAP_NET_USDC = 8_107;
const FEE_BPS = 250n;
const SHARES = [10, 25, 50, 75, 100];
/** PRD section 4.3, DexScreener-based. d: [recovered, fee, net, above cap]. */
const PRD: Record<number, [number, number, number, number]> = {
  10: [27_234, 681, 26_554, 18_365],
  25: [40_329, 1_008, 39_321, 31_133],
  50: [48_027, 1_201, 46_826, 38_638],
  75: [51_290, 1_282, 50_008, 41_819],
  100: [53_094, 1_327, 51_767, 43_578],
};
const PRD_CIRCULATING = 895_400_000n * 10n ** 18n; // 447.7M at d = 50%

const usd = (raw: bigint) => Number(formatUnits(raw, 6));
const whole = (n: number) => Math.round(n).toLocaleString("en-US");
const signed = (n: number) => `${n >= 0 ? "+" : ""}${whole(n)}`;

async function main() {
  const client = clientOrSkip("g2-recovery");
  if (!client) return;
  const { values } = parseArgs({
    options: {
      block: { type: "string" },
      depositable: { type: "string" },
      pool: { type: "string", default: POOL_DEFAULT },
      fixture: { type: "string" },
    },
  });
  if (!values.block || !values.depositable) throw new Error("--block and --depositable are required");
  const blockNumber = BigInt(values.block);
  const depositable = BigInt(values.depositable);
  const pool = getAddress(values.pool!);
  const read = <T>(functionName: string, args?: readonly unknown[]) =>
    withRetry(() => client.readContract({ address: pool, abi: POOL, functionName: functionName as never, args: args as never, blockNumber }) as Promise<T>);

  const chainId = await withRetry(() => client.getChainId());
  if (chainId !== 5042) throw new Error(`chain id ${chainId} is not Arc mainnet 5042`);
  const [token0, token1, feePips, tickSpacing, liquidity, slot0] = await Promise.all([
    read<Address>("token0"),
    read<Address>("token1"),
    read<number>("fee"),
    read<number>("tickSpacing"),
    read<bigint>("liquidity"),
    read<readonly [bigint, number, number, number, number, number, boolean]>("slot0"),
  ]);
  const [sqrtPriceX96, tick] = slot0;
  const feeProtocol = slot0[5];
  const [protocolUsdc, protocolKairo] = await read<readonly [bigint, bigint]>("protocolFees");
  const balance = (asset: Address) => withRetry(() => client.readContract({ address: asset, abi: ERC20, functionName: "balanceOf", args: [pool], blockNumber }));
  const [usdcBalance, kairoBalance] = await Promise.all([balance(token0), balance(token1)]);

  // Every initialized tick above the current one, from the pool's own bitmap, so no Mint can be missed.
  const compressed = Math.floor(tick / tickSpacing);
  const initialized: Array<{ tick: number; liquidityNet: bigint }> = [];
  for (let word = compressed >> 8; word <= Math.floor(MAX_TICK / tickSpacing) >> 8; word++) {
    const bits = await read<bigint>("tickBitmap", [word]);
    for (let bit = 0; bit < 256; bit++) {
      if ((bits >> BigInt(bit)) & 1n) {
        const c = word * 256 + bit;
        if (c <= compressed) continue;
        const t = c * tickSpacing;
        const info = await read<readonly [bigint, bigint, bigint, bigint, bigint, bigint, number, boolean]>("ticks", [t]);
        initialized.push({ tick: t, liquidityNet: info[1] });
      }
    }
  }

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
  console.log(`spot: ${spot.toPrecision(6)} USDC per KAIRO. Runbook step 6 asks for a minimum-out at the TWAP minus 3%`);
  console.log(`depositable KAIRO (d = 100%): ${formatUnits(depositable, 18)}; PRD used 895.4M`);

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
    console.log(`d    | KAIRO sold   | recovered | 2.5% fee | net    | above cap | PRD recovered | diff    | PRD net | diff    | avg below spot | KAIRO unsold`);
    for (const r of rows) {
      const recovered = usd(r.amountOut);
      const fee = usd((r.amountOut * FEE_BPS) / 10_000n);
      const net = recovered - fee;
      const prd = PRD[r.d];
      console.log(
        `${String(r.d).padStart(3)}% | ${whole(Number(formatUnits(r.sold, 18))).padStart(12)} | ${whole(recovered).padStart(9)} | ${whole(fee).padStart(8)} | ${whole(net).padStart(6)} | ${whole(net - CAP_NET_USDC).padStart(9)} | ${whole(prd[0]).padStart(13)} | ${signed(recovered - prd[0]).padStart(7)} | ${whole(prd[2]).padStart(7)} | ${signed(net - prd[2]).padStart(7)} | ${`${belowSpot(r).toFixed(1)}%`.padStart(14)} | ${whole(Number(formatUnits(r.unsold, 18)))}`,
      );
    }
  };
  const measured = table(depositable);
  const prdSized = table(PRD_CIRCULATING);
  print("MEASURED: d is a share of the depositable supply at this block", measured);
  print("SENSITIVITY: same pool state, d is a share of the PRD's 895.4M", prdSized);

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
