/**
 * Runbook step 6's minimum-out (ruling W3): the exact V3 output for the actual withdrawn amount, read at the block the
 * Safe signs, minus 1%. Read-only. It prints what the Safe should sign and sends nothing.
 *
 *   ARC_RPC_URL=... npx tsx src/sell-floor.ts --amount <raw KAIRO> --safe 0xSafe [--block N] [--pool 0x..] [--json path]
 *
 * --safe is the seller: it receives the USDC, and its KAIRO balance at the block must equal --amount, since W3 sells the
 * actual withdrawn amount. --recipient instead names a payee without that check, and the output says it was not checked.
 *
 * Exit codes: 0 ok; 1 bad input or RPC failure; 2 refused. With no ARC_RPC_URL this exits 1: a missing floor is not a skip.
 */
import { rmSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { createPublicClient, encodeFunctionData, formatUnits, getAddress, http, isAddress, parseAbi, type Address, type PublicClient } from "viem";
import { safeMessage, withRetry } from "./lib.js";
import { readPoolState } from "./pool-state.js";
import { computeFloor, FloorRefused } from "./sell-floor-lib.js";

const POOL_DEFAULT = "0xe59c7FaDA87C866cfFC9261c4E7Cb19848f0F3Db";
const KAIRO = getAddress("0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA");
const USDC = getAddress("0x3600000000000000000000000000000000000000");
/** Recorded in ark-web/lib/arc.ts and argus-abi.json. Checked below against the pool's factory at the same block. */
const SWAP_ROUTER_02 = getAddress("0x53BF6B0684Ec7eF91e1387Da3D1a1769bC5A6F77");
/** exactInputSingle with seven fields, no deadline: SwapRouter02's shape. The v1 router's eight-field 0x414bf389 is not in this bytecode. */
const EXACT_INPUT_SINGLE_SELECTOR = "04e45aaf";
const ROUTER = parseAbi([
  "function factory() view returns (address)",
  "function getPool(address, address, uint24) view returns (address)",
  "function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params) payable returns (uint256 amountOut)",
]);
const ERC20 = parseAbi(["function approve(address spender, uint256 amount) returns (bool)", "function balanceOf(address) view returns (uint256)"]);
/** The router's alias for "the caller": what msg.sender the Safe call has. Used only when no --recipient is given. */
const RECIPIENT_MSG_SENDER = getAddress("0x0000000000000000000000000000000000000001");

async function main(): Promise<number> {
  // Before parsing, so that a refused flag can't leave an older floor behind either.
  process.argv.forEach((arg, i) => {
    const path = arg === "--json" ? process.argv[i + 1] : arg.startsWith("--json=") ? arg.slice("--json=".length) : undefined;
    if (path) rmSync(path, { force: true });
  });
  const { values } = parseArgs({
    options: {
      amount: { type: "string" },
      block: { type: "string" },
      safe: { type: "string" },
      recipient: { type: "string" },
      pool: { type: "string", default: POOL_DEFAULT },
      json: { type: "string" },
    },
  });
  const url = process.env.ARC_RPC_URL;
  if (!url) throw new Error("ARC_RPC_URL is not set, so no floor was computed");
  if (values.safe !== undefined && !isAddress(values.safe, { strict: false })) throw new Error("--safe must be an address");
  if (values.safe && values.recipient) throw new Error("--safe and --recipient are alternatives");
  if (values.block !== undefined && !/^\d+$/.test(values.block)) throw new Error("--block must be digits only");
  if (!values.amount || !/^\d+$/.test(values.amount)) throw new Error("--amount must be whole KAIRO base units, digits only");
  const amount = BigInt(values.amount);
  const pool = getAddress(values.pool!);
  const named = values.safe ?? values.recipient;
  const recipient = named ? getAddress(named) : RECIPIENT_MSG_SENDER;
  if (recipient === SWAP_ROUTER_02 || BigInt(recipient) === 0n) throw new FloorRefused(`recipient ${recipient} would lose the USDC`);
  const client = createPublicClient({ transport: http(url, { retryCount: 0, timeout: 60_000 }) }) as PublicClient;

  const chainId = await withRetry(() => client.getChainId());
  if (chainId !== 5042) throw new Error(`chain id ${chainId} is not Arc mainnet 5042`);
  const head = await withRetry(() => client.getBlockNumber());
  const blockNumber = values.block !== undefined ? BigInt(values.block) : head;
  if (blockNumber > head) throw new Error(`block ${blockNumber} is beyond the head ${head}`);
  const state = await readPoolState(client, pool, blockNumber);

  // v3-math covers one direction. Selling anything but token1 here would produce a confident wrong number.
  if (getAddress(state.token1) !== KAIRO || getAddress(state.token0) !== USDC) throw new FloorRefused(`pool ${pool} is not token0 USDC / token1 KAIRO`);
  if (!state.unlocked) throw new FloorRefused("slot0.unlocked is false at this block");
  const routerFactory = await withRetry(() => client.readContract({ address: SWAP_ROUTER_02, abi: ROUTER, functionName: "factory", blockNumber }));
  if (getAddress(routerFactory) !== getAddress(state.factory)) throw new FloorRefused(`router factory ${routerFactory} is not the pool's factory ${state.factory}: its callback check would refuse this pool`);
  // The calldata names tokens and a fee, not a pool, so the router picks the pool. A floor read from any other pool is fiction.
  const routed = await withRetry(() => client.readContract({ address: routerFactory, abi: ROUTER, functionName: "getPool", args: [state.token0, state.token1, state.feePips], blockNumber }));
  if (getAddress(routed) !== pool) throw new FloorRefused(`the router would swap in ${routed}, not ${pool}`);
  if (values.safe) {
    const held = await withRetry(() => client.readContract({ address: KAIRO, abi: ERC20, functionName: "balanceOf", args: [recipient], blockNumber }));
    if (held !== amount) throw new FloorRefused(`--amount ${amount} is not what ${recipient} holds at block ${blockNumber}: ${held}. W3 sells the actual withdrawn amount`);
  }
  const routerCode = (await withRetry(() => client.getCode({ address: SWAP_ROUTER_02, blockNumber }))) ?? "0x";
  if (!routerCode.toLowerCase().includes(`63${EXACT_INPUT_SINGLE_SELECTOR}`)) throw new FloorRefused(`router has no exactInputSingle ${EXACT_INPUT_SINGLE_SELECTOR}`);

  const floor = computeFloor(state, amount);
  const params = {
    tokenIn: KAIRO,
    tokenOut: USDC,
    fee: state.feePips,
    recipient: recipient as Address,
    amountIn: amount,
    amountOutMinimum: floor.minOut,
    sqrtPriceLimitX96: 0n,
  };
  const approveData = encodeFunctionData({ abi: ERC20, functionName: "approve", args: [SWAP_ROUTER_02, amount] });
  const swapData = encodeFunctionData({ abi: ROUTER, functionName: "exactInputSingle", args: [params] });

  console.log(`chain ${chainId}, block ${blockNumber}${blockNumber === head ? " (head)" : ` (${head - blockNumber} BLOCKS BEHIND THE HEAD ${head}: only the head is safe to sign from)`}, pool ${pool}`);
  console.log(`slot0: tick ${state.tick}, sqrtPriceX96 ${state.sqrtPriceX96}; liquidity ${state.liquidity}; fee ${state.feePips} pips; ${state.initialized.length} initialized ticks above`);
  console.log(`sell:            ${formatUnits(amount, 18)} KAIRO (${amount} raw). ${values.safe ? `Equals what ${recipient} holds.` : "NOT CHECKED against any holder: pass --safe when this is for signing."}`);
  console.log(`exact V3 output: ${formatUnits(floor.sell.amountOut, 6)} USDC (${floor.sell.amountOut} raw)`);
  console.log(`minOut:          ${formatUnits(floor.minOut, 6)} USDC (${floor.minOut} raw) = floor(output * 0.99)`);
  console.log(`average price:   ${floor.averagePrice.toPrecision(6)} USDC per KAIRO`);
  console.log(`spot:            ${floor.spot.toPrecision(6)} USDC per KAIRO`);
  console.log(`below spot:      ${(floor.discountToSpot * 100).toFixed(2)}% on average. This is the curve, not slippage: a TWAP floor would revert (W3)`);
  console.log(`\nSAFE TRANSACTIONS, in order. Nothing has been sent. Re-run this at the block the Safe signs: the floor only holds at this block's state.`);
  console.log(`1. to ${KAIRO} (KAIRO), value 0`);
  console.log(`   approve(spender ${SWAP_ROUTER_02}, amount ${amount})`);
  console.log(`   data ${approveData}`);
  console.log(`2. to ${SWAP_ROUTER_02} (SwapRouter02), value 0`);
  console.log(`   exactInputSingle((tokenIn ${KAIRO}, tokenOut ${USDC}, fee ${state.feePips}, recipient ${recipient}, amountIn ${amount}, amountOutMinimum ${floor.minOut}, sqrtPriceLimitX96 0))`);
  console.log(`   data ${swapData}`);
  if (!named) console.log(`   recipient ${RECIPIENT_MSG_SENDER} is the router's alias for its caller, here the Safe. Pass --safe to name the Safe and check its balance.`);
  console.log(`\nWHY THE ROUTER, not pool.swap: pool.swap has no minimum-out and collects payment through a callback on its caller, so it would need a contract that implements the callback and enforces the floor. The router has both.`);
  console.log(`WHY sqrtPriceLimitX96 = 0: the router reads it as "no limit". amountOutMinimum is the protection. A real limit would add a way to fail quietly: a swap that stops at the limit takes only part of the input and can still clear the minimum, leaving KAIRO in the Safe and needing a second sale.`);
  console.log(`NO DEADLINE: this router's exactInputSingle has no deadline field, so the floor stays valid until the Safe's transaction lands or is cancelled. Don't leave it signed and unexecuted.`);

  if (values.json) {
    writeFileSync(
      values.json,
      `${JSON.stringify(
        {
          block: Number(blockNumber),
          blocksBehindHead: Number(head - blockNumber),
          amountCheckedAgainstHolder: values.safe !== undefined,
          pool,
          router: SWAP_ROUTER_02,
          amount: amount.toString(),
          expectedUsdcOut: floor.sell.amountOut.toString(),
          minOut: floor.minOut.toString(),
          fee: state.feePips,
          recipient,
          sqrtPriceLimitX96: "0",
          approveData,
          swapData,
        },
        null,
        2,
      )}\n`,
    );
  }
  return 0;
}

main().then(
  (code) => process.exit(code),
  (error) => {
    if (error instanceof FloorRefused) {
      console.error(`REFUSED: ${error.message}`);
      process.exit(2);
    }
    console.error(`ERROR: ${safeMessage(error)}`);
    process.exit(1);
  },
);
