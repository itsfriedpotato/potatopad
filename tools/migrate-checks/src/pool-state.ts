/**
 * Reads what exact V3 sell math needs from a pool at one block: slot0, liquidity, fee, tickSpacing, and every
 * initialized tick above the price, from the pool's own bitmap so that no Mint can be missed. Read-only.
 */
import { getAddress, parseAbi, type Address, type PublicClient } from "viem";
import { withRetry } from "./lib.js";
import { MAX_TICK } from "./v3-math.js";

export const POOL_ABI = parseAbi([
  "function factory() view returns (address)",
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

export interface PoolState {
  pool: Address;
  blockNumber: bigint;
  factory: Address;
  token0: Address;
  token1: Address;
  feePips: number;
  tickSpacing: number;
  liquidity: bigint;
  sqrtPriceX96: bigint;
  tick: number;
  feeProtocol: number;
  /** False while a swap is mid-flight, which a read between blocks never sees. A false here means a broken read. */
  unlocked: boolean;
  initialized: Array<{ tick: number; liquidityNet: bigint }>;
}

export async function readPoolState(client: PublicClient, poolAddress: Address, blockNumber: bigint): Promise<PoolState> {
  const pool = getAddress(poolAddress);
  const read = <T>(functionName: string, args?: readonly unknown[]) =>
    withRetry(() => client.readContract({ address: pool, abi: POOL_ABI, functionName: functionName as never, args: args as never, blockNumber }) as Promise<T>);
  const [factory, token0, token1, feePips, tickSpacing, liquidity, slot0] = await Promise.all([
    read<Address>("factory"),
    read<Address>("token0"),
    read<Address>("token1"),
    read<number>("fee"),
    read<number>("tickSpacing"),
    read<bigint>("liquidity"),
    read<readonly [bigint, number, number, number, number, number, boolean]>("slot0"),
  ]);
  const [sqrtPriceX96, tick] = slot0;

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
  return { pool, blockNumber, factory, token0, token1, feePips, tickSpacing, liquidity, sqrtPriceX96, tick, feeProtocol: slot0[5], unlocked: slot0[6], initialized };
}
