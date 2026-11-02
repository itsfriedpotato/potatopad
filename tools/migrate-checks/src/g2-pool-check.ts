/**
 * G2 (PRD runbook step 1): verifies the source pool on-chain, read-only, and says plainly what it could not.
 *
 *   ARC_RPC_URL=... npx tsx src/g2-pool-check.ts [--pool 0x..] [--token 0x..] \
 *       [--tolly-factory 0x..] [--fee-locker 0x..] [--swap-window 200000] [--swap-sample 50] [--chunk 10000]
 *
 * PRD G2 assumptions: factory() is Tolly's; the position runs single-sided from the start tick to the max tick;
 * the LP is held by FeeLocker; sells pay 1% in the token, burned.
 */
import { parseArgs } from "node:util";
import { formatUnits, getAddress, parseAbi, parseAbiItem, type Address, type PublicClient } from "viem";
import { chunked, clientOrSkip, fail, withRetry } from "./lib.js";

const POOL_DEFAULT = "0xe59c7FaDA87C866cfFC9261c4E7Cb19848f0F3Db";
const KAIRO_DEFAULT = "0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA";
const ZERO = "0x0000000000000000000000000000000000000000";
const DEAD = "0x000000000000000000000000000000000000dEaD";
const MAX_TICK = 887272;

const POOL = parseAbi([
  "function factory() view returns (address)",
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function fee() view returns (uint24)",
  "function tickSpacing() view returns (int24)",
  "function liquidity() view returns (uint128)",
  "function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint8 feeProtocol, bool unlocked)",
]);
const ERC20 = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
]);
const INITIALIZE = parseAbiItem("event Initialize(uint160 sqrtPriceX96, int24 tick)");
const MINT = parseAbiItem("event Mint(address sender, address indexed owner, int24 indexed tickLower, int24 indexed tickUpper, uint128 amount, uint256 amount0, uint256 amount1)");
const SWAP = parseAbiItem("event Swap(address indexed sender, address indexed recipient, int256 amount0, int256 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick)");
const INCREASE = parseAbiItem("event IncreaseLiquidity(uint256 indexed tokenId, uint128 liquidity, uint256 amount0, uint256 amount1)");
const TRANSFER = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");
const OWNER_OF = parseAbi(["function ownerOf(uint256) view returns (address)"]);

type Verdict = "CONFIRMED" | "REFUTED" | "NOT DETERMINABLE";
const verdicts: Array<[string, Verdict, string]> = [];
const verdict = (name: string, result: Verdict, why: string) => verdicts.push([name, result, why]);

async function creationBlock(client: PublicClient, address: Address, head: bigint): Promise<bigint> {
  const hasCode = async (blockNumber: bigint) => ((await withRetry(() => client.getCode({ address, blockNumber }))) ?? "0x") !== "0x";
  let low = 0n;
  let high = head;
  while (low < high) {
    const mid = (low + high) / 2n;
    if (await hasCode(mid)) high = mid;
    else low = mid + 1n;
  }
  return low;
}

async function main() {
  const client = clientOrSkip("g2-pool-check");
  if (!client) return;
  const { values } = parseArgs({
    options: {
      pool: { type: "string", default: POOL_DEFAULT },
      token: { type: "string", default: KAIRO_DEFAULT },
      "tolly-factory": { type: "string" },
      "fee-locker": { type: "string" },
      "swap-window": { type: "string", default: "200000" },
      "swap-sample": { type: "string", default: "50" },
      chunk: { type: "string", default: "10000" },
    },
  });
  const pool = getAddress(values.pool!);
  const token = getAddress(values.token!);
  const chunk = BigInt(values.chunk!);

  const chainId = await withRetry(() => client.getChainId());
  const head = await withRetry(() => client.getBlockNumber({ cacheTime: 0 }));
  console.log(`chain id: ${chainId}${chainId === 5042 ? "" : "  (NOT Arc mainnet 5042: this result is not G2)"}, head ${head}`);
  if (((await withRetry(() => client.getCode({ address: pool }))) ?? "0x") === "0x") throw new Error(`pool ${pool} has no code on this chain`);

  const read = <T>(functionName: string) => withRetry(() => client.readContract({ address: pool, abi: POOL, functionName: functionName as never }) as Promise<T>);
  const factory = await read<Address>("factory");
  const token0 = await read<Address>("token0");
  const token1 = await read<Address>("token1");
  const fee = await read<number>("fee");
  const tickSpacing = await read<number>("tickSpacing");
  const liquidity = await read<bigint>("liquidity");
  const slot0 = await read<readonly [bigint, number, number, number, number, number, boolean]>("slot0");
  console.log(`factory():   ${factory}`);
  console.log(`token0:      ${token0}`);
  console.log(`token1:      ${token1}`);
  console.log(`fee:         ${fee}`);
  console.log(`tickSpacing: ${tickSpacing}`);
  console.log(`slot0:       sqrtPriceX96 ${slot0[0]}, tick ${slot0[1]}, unlocked ${slot0[6]}`);
  console.log(`liquidity:   ${liquidity}`);

  if (token0 !== token && token1 !== token) throw new Error(`pool does not contain token ${token}`);
  const tokenIs0 = token0 === token;
  const quote = tokenIs0 ? token1 : token0;
  for (const asset of [token, quote]) {
    const [balance, symbol, decimals] = await Promise.all([
      withRetry(() => client.readContract({ address: asset, abi: ERC20, functionName: "balanceOf", args: [pool] })),
      withRetry(() => client.readContract({ address: asset, abi: ERC20, functionName: "symbol" })),
      withRetry(() => client.readContract({ address: asset, abi: ERC20, functionName: "decimals" })),
    ]);
    console.log(`pool balance: ${formatUnits(balance, decimals)} ${symbol} (${asset})`);
  }
  console.log(`PRD section 4 read DexScreener at 53,150 USDC + 104.6M KAIRO on 2026-11-01. Compare by eye; it moves.`);

  // ---- factory
  if (values["tolly-factory"]) {
    const expected = getAddress(values["tolly-factory"]);
    verdict("factory() is Tolly's", factory === expected ? "CONFIRMED" : "REFUTED", `measured ${factory}, expected ${expected}`);
  } else {
    verdict("factory() is Tolly's", "NOT DETERMINABLE", `measured ${factory}, but Tolly's factory address is in neither the PRD nor the repo. Pass --tolly-factory`);
  }

  // ---- position
  const fromBlock = await creationBlock(client, pool, head);
  console.log(`pool created at block ${fromBlock}. Scanning ${head - fromBlock + 1n} blocks for Initialize and Mint.`);
  const initialized = await chunked(fromBlock, head, chunk, (a, b) => client.getLogs({ address: pool, event: INITIALIZE, fromBlock: a, toBlock: b, strict: true }));
  const mints = await chunked(fromBlock, head, chunk, (a, b) => client.getLogs({ address: pool, event: MINT, fromBlock: a, toBlock: b, strict: true }));
  const startTick = initialized[0]?.args.tick;
  const maxUsable = Math.floor(MAX_TICK / tickSpacing) * tickSpacing;
  const minUsable = -maxUsable;
  console.log(`Initialize events: ${initialized.length}; start tick ${startTick ?? "unknown"}`);
  console.log(`Mint events: ${mints.length}`);
  for (const m of mints.slice(0, 10)) {
    console.log(`  block ${m.blockNumber}: owner ${m.args.owner} ticks [${m.args.tickLower}, ${m.args.tickUpper}] amount ${m.args.amount} amount0 ${m.args.amount0} amount1 ${m.args.amount1}`);
  }
  if (mints.length > 10) console.log(`  ... and ${mints.length - 10} more`);

  const first = mints[0];
  if (!first || startTick === undefined) {
    verdict("position is single-sided, start tick to max tick", "NOT DETERMINABLE", `Initialize ${initialized.length}, Mint ${mints.length}`);
    verdict("LP is held by FeeLocker", "NOT DETERMINABLE", "no Mint event found");
  } else {
    // A single-sided position of token0 sits above the price: [start, max]. If the token is token1 it mirrors to [min, start].
    const lower = first.args.tickLower;
    const upper = first.args.tickUpper;
    const aligned = (t: number) => Math.floor(t / tickSpacing) * tickSpacing;
    const near = (t: number) => Math.abs(t - startTick) <= tickSpacing || t === aligned(startTick);
    const shaped = tokenIs0 ? near(lower) && upper === maxUsable : near(upper) && lower === minUsable;
    const others = new Set(mints.map((m) => `${m.args.owner}:${m.args.tickLower}:${m.args.tickUpper}`)).size - 1;
    verdict(
      "position is single-sided, start tick to max tick",
      shaped ? "CONFIRMED" : "REFUTED",
      `first Mint [${lower}, ${upper}]; start tick ${startTick}; usable bound ${tokenIs0 ? maxUsable : minUsable}; token is token${tokenIs0 ? 0 : 1}; ${others} other distinct position(s) minted`,
    );

    // The pool's `owner` is the position manager when one was used; the NFT's holder is the real LP owner.
    let lpOwner: Address = first.args.owner;
    const receipt = await withRetry(() => client.getTransactionReceipt({ hash: first.transactionHash }));
    const incLogs = await withRetry(() =>
      client.getLogs({ address: first.args.owner, event: INCREASE, fromBlock: first.blockNumber, toBlock: first.blockNumber, strict: true }),
    );
    const inc = incLogs.find((l) => l.transactionHash === receipt.transactionHash);
    if (inc) {
      const tokenId = inc.args.tokenId;
      lpOwner = await withRetry(() => client.readContract({ address: first.args.owner, abi: OWNER_OF, functionName: "ownerOf", args: [tokenId] }));
      console.log(`position NFT: manager ${first.args.owner}, tokenId ${tokenId}, ownerOf ${lpOwner}`);
    } else {
      console.log(`no IncreaseLiquidity from ${first.args.owner} in the Mint transaction: pool-level owner taken as the LP owner`);
    }
    if (values["fee-locker"]) {
      const expected = getAddress(values["fee-locker"]);
      verdict("LP is held by FeeLocker", lpOwner === expected ? "CONFIRMED" : "REFUTED", `measured ${lpOwner}, expected ${expected}`);
    } else {
      const code = (await withRetry(() => client.getCode({ address: lpOwner }))) ?? "0x";
      verdict("LP is held by FeeLocker", "NOT DETERMINABLE", `LP owner measured as ${lpOwner} (${code === "0x" ? "no code" : `contract, ${(code.length - 2) / 2} bytes`}), but FeeLocker's address is in neither the PRD nor the repo. Pass --fee-locker, and add it to the snapshot exclusions`);
    }
  }

  // ---- sell fee: a sell is the token going INTO the pool. Burn share = burned / (received by pool + burned).
  const window = BigInt(values["swap-window"]!);
  const sample = Number(values["swap-sample"]);
  const from = head > window ? head - window : 0n;
  const swaps = await chunked(from > fromBlock ? from : fromBlock, head, chunk, (a, b) => client.getLogs({ address: pool, event: SWAP, fromBlock: a, toBlock: b, strict: true }));
  const sells = swaps.filter((s) => (tokenIs0 ? s.args.amount0 : s.args.amount1) > 0n).slice(-sample);
  const shares: number[] = [];
  let burnedInSells = 0;
  for (const sell of sells) {
    const burns = await withRetry(() =>
      client.getLogs({ address: token, event: TRANSFER, fromBlock: sell.blockNumber, toBlock: sell.blockNumber, strict: true }),
    );
    const burned = burns
      .filter((l) => l.transactionHash === sell.transactionHash && (l.args.to === ZERO || getAddress(l.args.to) === DEAD))
      .reduce((n, l) => n + l.args.value, 0n);
    if (burned > 0n) burnedInSells++;
    const received = tokenIs0 ? sell.args.amount0 : sell.args.amount1;
    shares.push(Number((burned * 1_000_000n) / (received + burned)) / 10_000);
  }
  console.log(`Swap events in the last ${window} blocks: ${swaps.length}, sells sampled: ${sells.length}, sells with a burn: ${burnedInSells}`);
  if (sells.length === 0) {
    verdict("sells pay 1% in the token, burned", "NOT DETERMINABLE", "n=0 sells in the window. Widen --swap-window");
  } else {
    const sorted = [...shares].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    const ok = burnedInSells === sells.length && Math.abs(median - 1) <= 0.05;
    verdict("sells pay 1% in the token, burned", ok ? "CONFIRMED" : "REFUTED", `n=${sells.length} sells; burned share median ${median}%, min ${sorted[0]}%, max ${sorted[sorted.length - 1]}%; ${burnedInSells} had a burn`);
  }

  console.log("\nPRD G2 ASSUMPTIONS:");
  for (const [name, result, why] of verdicts) console.log(`  ${result.padEnd(16)} ${name}\n                   ${why}`);
}

main().catch(fail);
