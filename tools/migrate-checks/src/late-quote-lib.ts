/**
 * R-7's numbers for one old-token amount at one block: the source pool's exact sell (`v3-math`), the buy tax and any live surcharge,
 * the new token's exact buy (`v4-math`, read through PoolManager.extsload), the payout, the penalty, and the two minimums with a stated
 * slippage margin. Read-only. Shared by `late-quote` (the CLI) and the holder page (`migrate-web`, PRD v1.9 DD5), which imports this
 * file rather than a copy, so the page's quote is this tool's to the raw unit.
 */
import { encodeAbiParameters, getAddress, keccak256, parseAbi, type Address, type Hex, type PublicClient } from "viem";
import { withRetry } from "./lib.js";
import { isHeadStale, MAX_HEAD_AGE_SECONDS } from "./head-age.js";
import { ARC_PINS, ARC_PORTAL, portalPinProblem } from "./migration-checks.js";
import { isPinnedMigration, notPinned } from "./migration-code.js";
import { readPoolState } from "./pool-state.js";
import { MAX_TICK, MIN_TICK, sellToken1 } from "./v3-math.js";
import { computeLateQuote, type LateQuote, type V4Pool } from "./v4-math.js";

export const LATE_MIGRATION_ABI = parseAbi([
  "function phase() view returns (uint8)",
  "function burnAt() view returns (uint256)",
  "function oldToken() view returns (address)",
  "function quoteToken() view returns (address)",
  "function sourcePool() view returns (address)",
  "function poolManager() view returns (address)",
  "function portal() view returns (address)",
  "function newToken() view returns (address)",
  "function latePenaltyBps() view returns (uint16)",
  "function newTokenPoolKey() view returns (address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks)",
  "function lateDepositAndClaim(uint256 amount, uint256 snapshotBalance, bytes32[] proof, (uint256 amount, bytes32[] proof)[] eligibility, uint256 minUsdcOut, uint256 minNewOut, uint256 deadline)",
]);
const HOOK = parseAbi(["function buyTaxBps() view returns (uint16)", "function currentSurchargeBps(address origin, bool isBuy) view returns (uint256)"]);
const EXTSLOAD = parseAbi(["function extsload(bytes32 slot) view returns (bytes32)"]);
export const PHASE_CLAIMING = 3;
export const DEFAULT_SLIPPAGE_BPS = 100;
/** PoolManager's `pools` mapping. StateLibrary.POOLS_SLOT. */
const POOLS_SLOT = 6n;
const TICKS_OFFSET = 4n;
const BITMAP_OFFSET = 5n;

export class LateQuoteRefused extends Error {}

export { MAX_HEAD_AGE_SECONDS }; // R10-09: the one rule, src/head-age.ts. Re-exported for the page (migrate-web/src/lib/late.ts).
/**
 * Tools audit round 2, L-4: on Arc a quote for sending needs a fresh head, whatever --block says. It used to be checked only without
 * --block, so `--block <head>` on an hour-stale endpoint printed minimums from old state, labelled "(head)". --rehearsal output is
 * marked NOT FOR SENDING, and a local chain's is too.
 */
export function staleHeadProblem(a: { chainId: number; headAge: bigint; rehearsal: boolean }): string | null {
  if (a.chainId !== 5042 || a.rehearsal || !isHeadStale(a.headAge)) return null;
  return `the endpoint's head is ${a.headAge} seconds old, so these wouldn't be today's numbers`;
}

const wordHex = (n: bigint) => `0x${n.toString(16).padStart(64, "0")}` as Hex;
const asSigned24 = (raw: bigint) => {
  const v = Number(raw & 0xffffffn);
  return v >= 0x800000 ? v - 0x1000000 : v;
};
const asSigned128 = (raw: bigint) => {
  const v = raw & ((1n << 128n) - 1n);
  return v >= 1n << 127n ? v - (1n << 128n) : v;
};

/** StateLibrary's reads, through PoolManager.extsload: slot0, liquidity and every initialized tick the swap could reach. */
export async function readV4Pool(client: PublicClient, manager: Address, poolId: Hex, tickSpacing: number, zeroForOne: boolean, blockNumber: bigint): Promise<V4Pool> {
  const load = async (slot: bigint) => BigInt(await withRetry(() => client.readContract({ address: manager, abi: EXTSLOAD, functionName: "extsload", args: [wordHex(slot)], blockNumber })));
  const state = BigInt(keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "uint256" }], [poolId, POOLS_SLOT])));
  const mapped = (key: bigint, keyType: "int16" | "int24", base: bigint) => BigInt(keccak256(encodeAbiParameters([{ type: keyType }, { type: "uint256" }], [Number(key), base])));
  const slot0 = await load(state);
  const sqrtPriceX96 = slot0 & ((1n << 160n) - 1n);
  if (sqrtPriceX96 === 0n) throw new LateQuoteRefused(`the PoolManager has no pool ${poolId}`);
  const tick = asSigned24(slot0 >> 160n);
  // Slot0: price(160) tick(24) protocolFee(24) lpFee(24). v4-math assumes no protocol fee, which is what this pool has unless Arc's controller sets one.
  const protocolFee = Number((slot0 >> 184n) & 0xffffffn);
  const directionalFee = zeroForOne ? protocolFee & 0xfff : protocolFee >> 12;
  if (directionalFee !== 0) throw new LateQuoteRefused(`the pool has a v4 protocol fee of ${directionalFee} pips on this side. These numbers assume none, so they'd be too high`);
  const liquidity = (await load(state + 3n)) & ((1n << 128n) - 1n);

  const compressed = Math.floor(tick / tickSpacing);
  const ticks: Array<{ tick: number; liquidityNet: bigint }> = [];
  const lastWord = Math.floor((zeroForOne ? MIN_TICK : MAX_TICK) / tickSpacing) >> 8;
  const step = zeroForOne ? -1 : 1;
  for (let word = compressed >> 8; zeroForOne ? word >= lastWord : word <= lastWord; word += step) {
    const bits = await load(mapped(BigInt(word), "int16", state + BITMAP_OFFSET));
    if (bits === 0n) continue;
    for (let bit = 0; bit < 256; bit++) {
      if (!((bits >> BigInt(bit)) & 1n)) continue;
      const c = word * 256 + bit;
      if (zeroForOne ? c > compressed : c <= compressed) continue;
      const t = c * tickSpacing;
      const info = await load(mapped(BigInt(t), "int24", state + TICKS_OFFSET));
      ticks.push({ tick: t, liquidityNet: asSigned128(info >> 128n) });
    }
  }
  return { sqrtPriceX96, tick, tickSpacing, liquidity, ticks };
}

export interface LateClaimQuote extends LateQuote {
  migration: Address;
  amount: bigint;
  blockNumber: bigint;
  slippageBps: number;
  latePenaltyBps: number;
  buyTaxBps: number;
  oldToken: Address;
  newToken: Address;
  quoteToken: Address;
  sourcePool: Address;
  feePips: number;
}

/**
 * The quote. Refuses (LateQuoteRefused) runtime code that isn't the pin, a phase other than Claiming, on Arc a Portal that isn't the
 * pinned one, a closed claim window, an old token that is token0, and any amount either swap can't fully take or that pays nothing.
 */
export async function quoteLateClaim(client: PublicClient, a: { chainId: number; migration: Address; amount: bigint; blockNumber: bigint; slippageBps?: number }): Promise<LateClaimQuote> {
  const { chainId, migration, amount, blockNumber } = a;
  const slippageBps = a.slippageBps ?? DEFAULT_SLIPPAGE_BPS;
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps >= 10_000) throw new LateQuoteRefused("the slippage margin must be a whole number of bps below 10,000");
  if (amount <= 0n) throw new LateQuoteRefused("the amount must be positive");
  const block = await withRetry(() => client.getBlock({ blockNumber }));
  if (!isPinnedMigration(await withRetry(() => client.getCode({ address: migration, blockNumber })))) throw new LateQuoteRefused(notPinned(migration));
  const m = <T>(functionName: string) => withRetry(() => client.readContract({ address: migration, abi: LATE_MIGRATION_ABI, functionName: functionName as never, blockNumber }) as Promise<T>);
  const [phase, burnAt, oldToken, quoteToken, sourcePool, poolManager, newToken, latePenaltyBps, key] = await Promise.all([
    m<number>("phase"),
    m<bigint>("burnAt"),
    m<Address>("oldToken"),
    m<Address>("quoteToken"),
    m<Address>("sourcePool"),
    m<Address>("poolManager"),
    m<Address>("newToken"),
    m<number>("latePenaltyBps"),
    m<readonly [Address, Address, number, number, Address]>("newTokenPoolKey"),
  ]);
  if (phase !== PHASE_CLAIMING) throw new LateQuoteRefused(`the migration is in phase ${phase}. Late claims need Claiming (${PHASE_CLAIMING})`);
  // DD2: on Arc the stored pool came from the pinned Portal, or this isn't the migration being quoted.
  const pinProblem = chainId === 5042 ? portalPinProblem(await m<Address>("portal"), ARC_PORTAL) : null;
  if (pinProblem) throw new LateQuoteRefused(pinProblem);
  // Page audit round 1, M-1: the runtime pin masks immutables, so on Arc each one this quote trusts is held to R-13's pins. A forged
  // sourcePool would otherwise quote, and take, a late claimer's KAIRO through a pool someone else chose.
  if (chainId === 5042) {
    const wrong = [getAddress(oldToken) !== ARC_PINS.oldToken && `oldToken ${oldToken}`, getAddress(quoteToken) !== ARC_PINS.quoteToken && `quoteToken ${quoteToken}`, getAddress(sourcePool) !== ARC_PINS.sourcePool && `sourcePool ${sourcePool}`, getAddress(poolManager) !== ARC_PINS.poolManager && `poolManager ${poolManager}`, latePenaltyBps !== ARC_PINS.latePenaltyBps && `latePenaltyBps ${latePenaltyBps}`].filter(Boolean);
    if (wrong.length > 0) throw new LateQuoteRefused(`MIGRATION_IMMUTABLES: not what R-13 and Y6 pin on Arc: ${wrong.join(", ")}`);
  }
  if (block.timestamp >= burnAt) throw new LateQuoteRefused(`the claim window closed at ${burnAt}`);

  const [currency0, currency1, fee, tickSpacing, hooks] = key;
  const poolId = keccak256(encodeAbiParameters([{ type: "address" }, { type: "address" }, { type: "uint24" }, { type: "int24" }, { type: "address" }], [currency0, currency1, fee, tickSpacing, hooks]));
  const quoteIsCurrency0 = getAddress(currency0) === getAddress(quoteToken);

  // The sell. v3-math only handles selling token1, which is KAIRO's direction. Say so rather than guess at another pool.
  const v3 = await readPoolState(client, sourcePool, blockNumber);
  if (getAddress(v3.token1) !== getAddress(oldToken)) throw new LateQuoteRefused(`the old token is token0 of ${sourcePool}, and this tool only computes sells of token1`);
  const sell = sellToken1(v3.sqrtPriceX96, v3.tick, v3.tickSpacing, v3.liquidity, BigInt(v3.feePips), v3.initialized, amount);
  if (sell.unsold !== 0n) throw new LateQuoteRefused(`the source pool can't take all of it: ${sell.unsold} would be left, and R-7 refuses a partial sell (PartialSell)`);
  if (sell.amountOut === 0n) throw new LateQuoteRefused("this amount sells for nothing");

  // The buy.
  const [buyTaxBps, surcharge] = await Promise.all([
    withRetry(() => client.readContract({ address: hooks, abi: HOOK, functionName: "buyTaxBps", blockNumber })),
    withRetry(() => client.readContract({ address: hooks, abi: HOOK, functionName: "currentSurchargeBps", args: ["0x0000000000000000000000000000000000000000", true], blockNumber })),
  ]);
  const pool = await readV4Pool(client, poolManager, poolId, tickSpacing, quoteIsCurrency0, blockNumber);
  const quote = computeLateQuote({ usdcOut: sell.amountOut, pool, quoteIsCurrency0, buyTaxBps, surchargeBps: Number(surcharge), latePenaltyBps, slippageBps });
  if (quote.unfilled !== 0n) throw new LateQuoteRefused(`the new token's pool can't take all of it: ${quote.unfilled} of the USDC would be left, and the hook refuses a partial fill (PartialFill)`);
  if (quote.payout === 0n) throw new LateQuoteRefused("this amount pays nothing after the penalty, and R-7 refuses a zero payout");
  if (quote.minNewOut === 0n) throw new LateQuoteRefused("the minimum rounds to zero at this size and margin");
  return { ...quote, migration, amount, blockNumber, slippageBps, latePenaltyBps, buyTaxBps: Number(buyTaxBps), oldToken: getAddress(oldToken), newToken: getAddress(newToken), quoteToken: getAddress(quoteToken), sourcePool: getAddress(sourcePool), feePips: v3.feePips };
}
