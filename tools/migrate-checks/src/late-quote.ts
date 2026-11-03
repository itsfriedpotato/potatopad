/**
 * What R-7 pays for a given old-token amount, and the two minimums to send with it. Read-only: it reads both live pools at
 * one block and computes, and nothing is sent anywhere. This is what the holder page uses.
 *
 *   ARC_RPC_URL=... npx tsx src/late-quote.ts --migration 0x.. --amount <raw old token> [--block N] [--slippage-bps 100] [--json path]
 *
 * The slippage margin is required in effect and defaulted in the open: AR-11 says a late claimer can be sandwiched within
 * their own minimums, so the margin is printed, and it is the page's job to show it. A number is only right at the block it
 * was read: re-quote right before sending, and send a near deadline.
 *
 * With --block the numbers are for that block, and the output says how far it is behind the head. Without it, a stale head is refused.
 *
 * Exit codes: 0 quoted; 1 bad input or RPC failure; 2 refused (wrong phase, or one of the swaps would revert).
 */
import { rmSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { createPublicClient, encodeAbiParameters, encodeFunctionData, formatUnits, getAddress, http, isAddress, keccak256, parseAbi, type Address, type Hex, type PublicClient } from "viem";
import { safeMessage, withRetry } from "./lib.js";
import { ARC_PORTAL } from "./migration-checks.js";
import { isPinnedMigration, notPinned } from "./migration-code.js";
import { readPoolState } from "./pool-state.js";
import { MAX_TICK, MIN_TICK, sellToken1 } from "./v3-math.js";
import { computeLateQuote, type V4Pool } from "./v4-math.js";

const MIGRATION = parseAbi([
  "function phase() view returns (uint8)",
  "function burnAt() view returns (uint256)",
  "function oldToken() view returns (address)",
  "function quoteToken() view returns (address)",
  "function sourcePool() view returns (address)",
  "function poolManager() view returns (address)",
  "function newToken() view returns (address)",
  "function latePenaltyBps() view returns (uint16)",
  "function newTokenPoolKey() view returns (address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks)",
  "function lateDepositAndClaim(uint256 amount, uint256 snapshotBalance, bytes32[] proof, uint256 minUsdcOut, uint256 minNewOut, uint256 deadline)",
]);
const ERC20 = parseAbi(["function decimals() view returns (uint8)", "function symbol() view returns (string)"]);
const HOOK = parseAbi(["function buyTaxBps() view returns (uint16)", "function currentSurchargeBps(address origin, bool isBuy) view returns (uint256)"]);
const EXTSLOAD = parseAbi(["function extsload(bytes32 slot) view returns (bytes32)"]);
const PHASE_CLAIMING = 3;
const DEFAULT_SLIPPAGE_BPS = 100;
const MAX_HEAD_AGE_SECONDS = 600n;
const MAX_BLOCKS_BEHIND = 5n;
/** PoolManager's `pools` mapping. StateLibrary.POOLS_SLOT. */
const POOLS_SLOT = 6n;
const TICKS_OFFSET = 4n;
const BITMAP_OFFSET = 5n;

class Refused extends Error {}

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
  if (sqrtPriceX96 === 0n) throw new Refused(`the PoolManager has no pool ${poolId}`);
  const tick = asSigned24(slot0 >> 160n);
  // Slot0: price(160) tick(24) protocolFee(24) lpFee(24). v4-math assumes no protocol fee, which is what this pool has unless Arc's controller sets one.
  const protocolFee = Number((slot0 >> 184n) & 0xffffffn);
  const directionalFee = zeroForOne ? protocolFee & 0xfff : protocolFee >> 12;
  if (directionalFee !== 0) throw new Refused(`the pool has a v4 protocol fee of ${directionalFee} pips on this side. These numbers assume none, so they'd be too high`);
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

async function main(): Promise<number> {
  // Before parsing, so that a refused flag can't leave older numbers behind either.
  process.argv.forEach((arg, i) => {
    const path = arg === "--json" ? process.argv[i + 1] : arg.startsWith("--json=") ? arg.slice("--json=".length) : undefined;
    if (path) rmSync(path, { force: true });
  });
  const { values } = parseArgs({ options: { rehearsal: { type: "boolean" }, migration: { type: "string" }, amount: { type: "string" }, block: { type: "string" }, "slippage-bps": { type: "string" }, json: { type: "string" } } });
  const url = process.env.ARC_RPC_URL;
  if (!url) throw new Error("ARC_RPC_URL is not set, so nothing was read");
  if (!values.migration || !isAddress(values.migration, { strict: true })) throw new Error("--migration must be an address, with a valid checksum if it's mixed case");
  if (!values.amount || !/^\d+$/.test(values.amount) || BigInt(values.amount) === 0n) throw new Error("--amount must be a positive whole number of base units, digits only");
  const slippageText = values["slippage-bps"];
  if (slippageText !== undefined && !/^\d+$/.test(slippageText)) throw new Error("--slippage-bps must be digits only");
  const slippageBps = slippageText === undefined ? DEFAULT_SLIPPAGE_BPS : Number(slippageText);
  if (slippageBps >= 10_000) throw new Error("--slippage-bps must be below 10,000");
  if (values.block !== undefined && !/^\d+$/.test(values.block)) throw new Error("--block must be digits only");
  const migration = getAddress(values.migration);
  const amount = BigInt(values.amount);

  const client = createPublicClient({ transport: http(url, { retryCount: 0, timeout: 60_000 }) }) as PublicClient;
  const chainId = await withRetry(() => client.getChainId());
  if (chainId !== 5042 && chainId !== 31337) throw new Error(`chain id ${chainId} is neither Arc mainnet 5042 nor local 31337`);
  const headBlock = await withRetry(() => client.getBlock());
  const blockNumber = values.block === undefined ? headBlock.number : BigInt(values.block);
  if (blockNumber > headBlock.number) throw new Error(`block ${blockNumber} is beyond the head ${headBlock.number}`);
  if (headBlock.number - blockNumber > MAX_BLOCKS_BEHIND && !values.rehearsal) throw new Refused(`block ${blockNumber} is ${headBlock.number - blockNumber} blocks behind the head. Minimums from an old block protect little. --rehearsal gives the numbers, marked not for sending`);
  const headAge = BigInt(Math.floor(Date.now() / 1000)) - headBlock.timestamp;
  if (values.block === undefined && chainId === 5042 && headAge > MAX_HEAD_AGE_SECONDS) throw new Refused(`the endpoint's head is ${headAge} seconds old, so these wouldn't be today's numbers`);
  const block = await withRetry(() => client.getBlock({ blockNumber }));
  if (!isPinnedMigration(await withRetry(() => client.getCode({ address: migration, blockNumber })))) throw new Refused(notPinned(migration));
  const m = <T>(functionName: string) => withRetry(() => client.readContract({ address: migration, abi: MIGRATION, functionName: functionName as never, blockNumber }) as Promise<T>);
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
  if (phase !== PHASE_CLAIMING) throw new Refused(`the migration is in phase ${phase}. Late claims need Claiming (${PHASE_CLAIMING})`);
  if (block.timestamp >= burnAt) throw new Refused(`the claim window closed at ${burnAt}`);

  const [currency0, currency1, fee, tickSpacing, hooks] = key;
  const poolId = keccak256(encodeAbiParameters([{ type: "address" }, { type: "address" }, { type: "uint24" }, { type: "int24" }, { type: "address" }], [currency0, currency1, fee, tickSpacing, hooks]));
  const quoteIsCurrency0 = getAddress(currency0) === getAddress(quoteToken);

  // The sell. v3-math only handles selling token1, which is KAIRO's direction. Say so rather than guess at another pool.
  const v3 = await readPoolState(client, sourcePool, blockNumber);
  if (getAddress(v3.token1) !== getAddress(oldToken)) throw new Refused(`the old token is token0 of ${sourcePool}, and this tool only computes sells of token1`);
  const sell = sellToken1(v3.sqrtPriceX96, v3.tick, v3.tickSpacing, v3.liquidity, BigInt(v3.feePips), v3.initialized, amount);
  if (sell.unsold !== 0n) throw new Refused(`the source pool can't take all of it: ${sell.unsold} would be left, and R-7 refuses a partial sell (PartialSell)`);
  if (sell.amountOut === 0n) throw new Refused("this amount sells for nothing");

  // The buy.
  const [buyTaxBps, surcharge] = await Promise.all([
    withRetry(() => client.readContract({ address: hooks, abi: HOOK, functionName: "buyTaxBps", blockNumber })),
    withRetry(() => client.readContract({ address: hooks, abi: HOOK, functionName: "currentSurchargeBps", args: ["0x0000000000000000000000000000000000000000", true], blockNumber })),
  ]);
  const pool = await readV4Pool(client, poolManager, poolId, tickSpacing, quoteIsCurrency0, blockNumber);
  const quote = computeLateQuote({ usdcOut: sell.amountOut, pool, quoteIsCurrency0, buyTaxBps, surchargeBps: Number(surcharge), latePenaltyBps, slippageBps });
  if (quote.unfilled !== 0n) throw new Refused(`the new token's pool can't take all of it: ${quote.unfilled} of the USDC would be left, and the hook refuses a partial fill (PartialFill)`);
  if (quote.payout === 0n) throw new Refused("this amount pays nothing after the penalty, and R-7 refuses a zero payout");
  if (quote.minNewOut === 0n) throw new Refused("the minimum rounds to zero at this size and margin");

  const [oldDecimals, oldSymbol, newDecimals, newSymbol, quoteDecimals] = await Promise.all([
    withRetry(() => client.readContract({ address: oldToken, abi: ERC20, functionName: "decimals", blockNumber })),
    withRetry(() => client.readContract({ address: oldToken, abi: ERC20, functionName: "symbol", blockNumber })),
    withRetry(() => client.readContract({ address: newToken, abi: ERC20, functionName: "decimals", blockNumber })),
    withRetry(() => client.readContract({ address: newToken, abi: ERC20, functionName: "symbol", blockNumber })),
    withRetry(() => client.readContract({ address: quoteToken, abi: ERC20, functionName: "decimals", blockNumber })),
  ]);
  const old = (v: bigint) => `${formatUnits(v, oldDecimals)} ${oldSymbol}`;
  const usd = (v: bigint) => `${formatUnits(v, quoteDecimals)} USDC`;
  const fresh = (v: bigint) => `${formatUnits(v, newDecimals)} ${newSymbol}`;
  if (values.rehearsal) console.log("REHEARSAL. NOT FOR SENDING.");
  if (chainId === 31337) console.log("CHAIN 31337. NOT FOR SENDING.");
  if (chainId === 5042 && ARC_PORTAL === null) console.log("THE PORTAL IS NOT PINNED (O6). Check the migration's Portal against Portal 9's deployment record.");
  console.log(`block ${blockNumber}${blockNumber === headBlock.number ? " (head)" : ` (${headBlock.number - blockNumber} BLOCKS BEHIND THE HEAD ${headBlock.number}: these numbers are old)`}, migration ${migration}`);
  console.log(`sell      ${old(amount)} on ${sourcePool}: ${usd(quote.usdcOut)} (the pool's own ${v3.feePips / 10_000}% fee is inside this)`);
  console.log(`buy tax   ${usd(quote.tax)} at ${buyTaxBps} bps${quote.surcharge === 0n ? "; the launch's surcharge window is over" : `, plus a ${usd(quote.surcharge)} launch surcharge: the 3-second window is still live`}`);
  console.log(`buy       ${usd(quote.netIn)} into the pool: ${fresh(quote.newGross)}`);
  console.log(`payout    ${fresh(quote.payout)} (${10_000 - latePenaltyBps} of 10,000, floored)`);
  console.log(`penalty   ${fresh(quote.penalty)} stays in the contract and burns at day 90`);
  console.log(`\nWith a ${slippageBps} bps margin on each swap:`);
  console.log(`minUsdcOut ${quote.minUsdcOut}`);
  console.log(`minNewOut  ${quote.minNewOut}`);
  console.log(`\nThese are right at this block. Re-quote right before sending, with a near deadline. A claim can be sandwiched inside these minimums (AR-11), so a wider margin costs more when someone does.`);

  if (values.json) {
    writeFileSync(values.json, `${JSON.stringify({ rehearsal: values.rehearsal === true, chainId, block: blockNumber.toString(), blocksBehindHead: (headBlock.number - blockNumber).toString(), migration, amount: amount.toString(), slippageBps, usdcOut: quote.usdcOut.toString(), tax: quote.tax.toString(), surcharge: quote.surcharge.toString(), netIn: quote.netIn.toString(), newGross: quote.newGross.toString(), payout: quote.payout.toString(), penalty: quote.penalty.toString(), minUsdcOut: quote.minUsdcOut.toString(), minNewOut: quote.minNewOut.toString(), selector: encodeFunctionData({ abi: MIGRATION, functionName: "lateDepositAndClaim", args: [0n, 0n, [], 0n, 0n, 0n] }).slice(0, 10) }, null, 2)}\n`);
  }
  return 0;
}

main()
  .then(
    (code) => code,
    (error) => {
      if (error instanceof Refused) {
        console.error(`REFUSED: ${error.message}`);
        return 2;
      }
      console.error(`ERROR: ${safeMessage(error)}`);
      return 1;
    },
  )
  .then((code) => process.exit(code));
