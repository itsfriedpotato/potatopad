/**
 * G2 (PRD runbook step 1): verifies the source pool on-chain, read-only, and says plainly what it could not.
 *
 *   ARC_RPC_URL=... npx tsx src/g2-pool-check.ts --block N [--pool 0x..] [--token 0x..] [--pool-logs dump.jsonl]
 *       [--chunk 5000] [--uniswap-factory 0x..] [--swap-sample 50]
 *
 * Every state read is at --block. --pool-logs reuses a scripts/g2-scan-logs.ts dump of the pool from its creation to
 * --block; without it this script scans the same range itself.
 *
 * PRD G2 assumptions: factory() is Tolly's; the position runs single-sided from the start tick to the max tick;
 * the LP is held by FeeLocker; sells pay 1% in the token, burned.
 */
import { parseArgs } from "node:util";
import { existsSync, readFileSync } from "node:fs";
import { decodeEventLog, formatUnits, getAddress, parseAbi, parseAbiItem, type Address, type Hex, type PublicClient, toEventSelector } from "viem";
import { chunked, clientOrSkip, fail, waitOutRateLimit, withRetry } from "./lib.js";

const POOL_DEFAULT = "0xe59c7FaDA87C866cfFC9261c4E7Cb19848f0F3Db";
const KAIRO_DEFAULT = "0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA";
const ZERO = "0x0000000000000000000000000000000000000000";
const DEAD = "0x000000000000000000000000000000000000dEaD";
/** Arc's shared Uniswap V3 factory: `V3_FACTORY` in ark-web/lib/arc.ts and `uniswapV3Factory` in argus-abi.json. */
const SHARED_V3_FACTORY = "0xf0db7b58379503491d857dB50AC9ece64c653918";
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
const BURN = parseAbiItem("event Burn(address indexed owner, int24 indexed tickLower, int24 indexed tickUpper, uint128 amount, uint256 amount0, uint256 amount1)");
const COLLECT = parseAbiItem("event Collect(address indexed owner, address recipient, int24 indexed tickLower, int24 indexed tickUpper, uint128 amount0, uint128 amount1)");
const INCREASE = parseAbiItem("event IncreaseLiquidity(uint256 indexed tokenId, uint128 liquidity, uint256 amount0, uint256 amount1)");
const TRANSFER = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");
const NFT = parseAbi(["function ownerOf(uint256) view returns (address)", "function name() view returns (string)", "function symbol() view returns (string)"]);
const LINKS = parseAbi(["function locker() view returns (address)", "function name() view returns (string)", "function symbol() view returns (string)"]);
/** Selector KAIRO and the locker both answer with the launcher's address. Its name is not known; the return value is measured. */
const LAUNCHER_GETTER = "0x9361266c";
const POOL_EVENTS = [INITIALIZE, MINT, SWAP, BURN, COLLECT];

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
      block: { type: "string" },
      pool: { type: "string", default: POOL_DEFAULT },
      token: { type: "string", default: KAIRO_DEFAULT },
      "pool-logs": { type: "string" },
      "uniswap-factory": { type: "string", default: SHARED_V3_FACTORY },
      "swap-sample": { type: "string", default: "50" },
      chunk: { type: "string", default: "5000" },
    },
  });
  const pool = getAddress(values.pool!);
  const token = getAddress(values.token!);
  const chunk = BigInt(values.chunk!);
  const chainId = await withRetry(() => client.getChainId());
  const blockNumber = values.block ? BigInt(values.block) : await withRetry(() => client.getBlockNumber({ cacheTime: 0 }));
  console.log(`chain id: ${chainId}${chainId === 5042 ? "" : "  (NOT Arc mainnet 5042: this result is not G2)"}. All state below is at block ${blockNumber}.`);
  if (((await withRetry(() => client.getCode({ address: pool, blockNumber }))) ?? "0x") === "0x") throw new Error(`pool ${pool} has no code on this chain`);

  const read = <T>(functionName: string) => withRetry(() => client.readContract({ address: pool, abi: POOL, functionName: functionName as never, blockNumber }) as Promise<T>);
  const factory = getAddress(await read<Address>("factory"));
  const token0 = getAddress(await read<Address>("token0"));
  const token1 = getAddress(await read<Address>("token1"));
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
  const balanceAt = (asset: Address, who: Address) => withRetry(() => client.readContract({ address: asset, abi: ERC20, functionName: "balanceOf", args: [who], blockNumber }));
  for (const asset of [token, quote]) {
    const [balance, symbol, decimals] = await Promise.all([
      balanceAt(asset, pool),
      withRetry(() => client.readContract({ address: asset, abi: ERC20, functionName: "symbol", blockNumber })),
      withRetry(() => client.readContract({ address: asset, abi: ERC20, functionName: "decimals", blockNumber })),
    ]);
    console.log(`pool balance: ${formatUnits(balance, decimals)} ${symbol} (${asset})`);
  }

  // ---- factory. The address that deployed nothing but this launch would be Tolly's; a shared one is not.
  const shared = getAddress(values["uniswap-factory"]!);
  verdict(
    "factory() is Tolly's",
    factory === shared ? "REFUTED" : "NOT DETERMINABLE",
    factory === shared
      ? `factory() is ${factory}, the shared Arc Uniswap V3 factory this repo also configures (ark-web/lib/arc.ts V3_FACTORY, argus-abi.json). Tolly launches on it; it is not Tolly's own`
      : `measured ${factory}: not the shared Uniswap V3 factory, and no Tolly factory address is on record`,
  );

  // ---- every pool event since creation
  const fromBlock = await creationBlock(client, pool, blockNumber);
  type Raw = { topics: [Hex, ...Hex[]]; data: Hex; blockNumber: Hex; transactionHash: Hex; logIndex: Hex };
  let raw: Raw[];
  if (values["pool-logs"]) {
    if (!existsSync(values["pool-logs"])) throw new Error("--pool-logs file not found");
    const cursor = BigInt(readFileSync(`${values["pool-logs"]}.cursor`, "utf8").trim());
    if (cursor < blockNumber) throw new Error(`log dump stops at ${cursor}, before block ${blockNumber}: it is incomplete`);
    raw = readFileSync(values["pool-logs"], "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Raw);
    console.log(`pool created at block ${fromBlock}. Using a log dump covering ${fromBlock}..${cursor}.`);
  } else {
    console.log(`pool created at block ${fromBlock}. Scanning ${blockNumber - fromBlock + 1n} blocks.`);
    raw = await chunked(fromBlock, blockNumber, chunk, (a, b) =>
      client.request({ method: "eth_getLogs", params: [{ address: pool, fromBlock: `0x${a.toString(16)}`, toBlock: `0x${b.toString(16)}` }] } as never) as Promise<Raw[]>,
    );
  }
  // A dump resumed after an interrupted chunk can repeat logs, so identity is (transaction, log index).
  const seen = new Set<string>();
  const known = new Set(POOL_EVENTS.map((e) => toEventSelector(e)));
  const other = new Map<string, number>();
  const events = raw
    .filter((l) => BigInt(l.blockNumber) <= blockNumber)
    .filter((l) => {
      const id = `${l.transactionHash}:${l.logIndex}`;
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    })
    .filter((l) => {
      if (known.has(l.topics[0])) return true;
      other.set(l.topics[0], (other.get(l.topics[0]) ?? 0) + 1);
      return false;
    })
    .map((l) => ({ block: BigInt(l.blockNumber), tx: l.transactionHash, ...decodeEventLog({ abi: POOL_EVENTS, data: l.data, topics: l.topics, strict: true }) }));
  console.log(`logs: ${raw.length} read, ${seen.size} distinct; other event kinds: ${[...other.entries()].map(([t, n]) => `${t.slice(0, 10)} x${n}`).join(", ") || "none"}`);
  const named = (name: string) => events.filter((e) => e.eventName === name) as unknown as Array<{ block: bigint; tx: Hex; args: Record<string, never> }>;
  const initialized = named("Initialize");
  const mints = named("Mint");
  const swaps = named("Swap");
  const burns = named("Burn");
  const collects = named("Collect");
  console.log(`events: Initialize ${initialized.length}, Mint ${mints.length}, Burn ${burns.length}, Collect ${collects.length}, Swap ${swaps.length}`);

  const startTick = initialized[0]?.args.tick as unknown as number | undefined;
  const maxUsable = Math.floor(MAX_TICK / tickSpacing) * tickSpacing;
  const minUsable = -maxUsable;
  console.log(`start tick ${startTick ?? "unknown"}; usable tick bounds [${minUsable}, ${maxUsable}]`);
  for (const m of mints) {
    const a = m.args as unknown as { sender: Address; owner: Address; tickLower: number; tickUpper: number; amount: bigint; amount0: bigint; amount1: bigint };
    console.log(`  Mint block ${m.block} tx ${m.tx}: sender ${a.sender}, owner ${a.owner}, ticks [${a.tickLower}, ${a.tickUpper}], liquidity ${a.amount}, amount0 ${a.amount0}, amount1 ${a.amount1}`);
  }
  const removed = burns.filter((b) => (b.args as unknown as { amount: bigint }).amount > 0n);
  console.log(`Burn events that removed liquidity: ${removed.length} of ${burns.length}; the rest are amount-0 fee pokes`);

  const first = mints[0] as unknown as { block: bigint; tx: Hex; args: { owner: Address; tickLower: number; tickUpper: number; amount: bigint; amount0: bigint; amount1: bigint } } | undefined;
  let lpOwner: Address | undefined;
  if (!first || startTick === undefined) {
    verdict("position is single-sided, start tick to max tick", "NOT DETERMINABLE", `Initialize ${initialized.length}, Mint ${mints.length}`);
    verdict("LP is held by FeeLocker", "NOT DETERMINABLE", "no Mint event found");
  } else {
    // A single-sided token0 position runs up from the start tick. A single-sided token1 position mirrors it: down from the start tick.
    const { tickLower: lower, tickUpper: upper } = first.args;
    const quoteIn = tokenIs0 ? first.args.amount1 : first.args.amount0;
    const singleSided = quoteIn === 0n;
    const fromStart = (tokenIs0 ? lower : upper) === startTick;
    const bound = tokenIs0 ? maxUsable : minUsable;
    const toBound = (tokenIs0 ? upper : lower) === bound;
    verdict(
      "position is single-sided, start tick to max tick",
      singleSided && fromStart && toBound ? "CONFIRMED" : "REFUTED",
      `first Mint [${lower}, ${upper}], quote side ${quoteIn}; token is token${tokenIs0 ? 0 : 1}. Single-sided: ${singleSided}. Anchored at start tick ${startTick}: ${fromStart}. Reaches the usable bound ${bound}: ${toBound}`,
    );

    // The pool's `owner` is the position manager when one was used; the NFT's holder is the real LP owner.
    const manager = first.args.owner;
    const receipt = await withRetry(() => client.getTransactionReceipt({ hash: first.tx }));
    const incLog = receipt.logs.find((l) => getAddress(l.address) === getAddress(manager) && l.topics[0] === "0x3067048beee31b25b2f1681f88dac838c8bba36af25bfb2b7cf7473a5847e35f");
    if (incLog) {
      const decoded = decodeEventLog({ abi: [INCREASE], data: incLog.data, topics: incLog.topics, strict: true });
      const tokenId = decoded.args.tokenId;
      lpOwner = getAddress(await withRetry(() => client.readContract({ address: manager, abi: NFT, functionName: "ownerOf", args: [tokenId], blockNumber })));
      const [mName, mSymbol] = await Promise.all([
        withRetry(() => client.readContract({ address: manager, abi: NFT, functionName: "name", blockNumber })).catch(() => "unreadable"),
        withRetry(() => client.readContract({ address: manager, abi: NFT, functionName: "symbol", blockNumber })).catch(() => "unreadable"),
      ]);
      console.log(`position NFT: manager ${manager} (${mName} / ${mSymbol}), tokenId ${tokenId}, ownerOf at block ${blockNumber}: ${lpOwner}`);
    } else {
      lpOwner = getAddress(manager);
      console.log(`no IncreaseLiquidity from ${manager} in the Mint transaction: pool-level owner taken as the LP owner`);
    }
    console.log(`creating transaction: ${first.tx}, block ${first.block}`);

    // Evidence for the FeeLocker candidate: its code, any readable name, and whether the launcher that made the token names it.
    // A revert means "not readable". A rate limit must not read as a revert, so it is waited out first.
    const optional = async <T>(fn: () => Promise<T>) => { try { return await waitOutRateLimit(fn); } catch { return undefined; } };
    const owner = lpOwner;
    const lockerCode = (await withRetry(() => client.getCode({ address: owner, blockNumber }))) ?? "0x";
    const lockerName = await optional(() => client.readContract({ address: owner, abi: LINKS, functionName: "name", blockNumber }));
    const lockerSymbol = await optional(() => client.readContract({ address: owner, abi: LINKS, functionName: "symbol", blockNumber }));
    const linkOf = async (address: Address) => {
      const result = await optional(() => client.call({ to: address, data: LAUNCHER_GETTER, blockNumber }));
      return result?.data && result.data.length === 66 ? getAddress(`0x${result.data.slice(26)}`) : undefined;
    };
    const launcher = await linkOf(owner);
    const launcherLocker = launcher ? await optional(() => client.readContract({ address: launcher, abi: LINKS, functionName: "locker", blockNumber })) : undefined;
    const tokenLauncher = await linkOf(token);
    const tokenLocker = await balanceAt(token, owner);
    console.log(`LP owner ${owner}: code ${(lockerCode.length - 2) / 2} bytes, name() ${lockerName ?? "reverts"}, symbol() ${lockerSymbol ?? "reverts"}, ${LAUNCHER_GETTER} ${launcher ?? "reverts"}, holds ${formatUnits(tokenLocker, 18)} KAIRO`);
    console.log(`launcher ${launcher ?? "n/a"}: locker() ${launcherLocker ?? "reverts"}; the token's ${LAUNCHER_GETTER}: ${tokenLauncher ?? "reverts"}`);
    const linked = lockerCode !== "0x" && launcherLocker !== undefined && getAddress(launcherLocker) === owner && tokenLauncher !== undefined && launcher !== undefined && getAddress(tokenLauncher) === getAddress(launcher);
    verdict(
      "LP is held by FeeLocker",
      linked ? "CONFIRMED" : "NOT DETERMINABLE",
      linked
        ? `ownerOf is ${owner}. KAIRO's launcher ${launcher} (getter ${LAUNCHER_GETTER} on both KAIRO and this contract) returns it as locker(). The contract exposes no name(); "FeeLocker" is the PRD's word for this role`
        : `LP owner ${owner}, but the launcher links do not close`,
    );
  }

  // ---- sell fee. A sell is the token going INTO the pool. Did anything reach a burn address in the same transaction?
  const sample = Number(values["swap-sample"]);
  const isSell = (s: { args: Record<string, never> }) => ((tokenIs0 ? s.args.amount0 : s.args.amount1) as unknown as bigint) > 0n;
  const allSells = swaps.filter(isSell);
  const sells = allSells.slice(-sample);
  let burnedInSells = 0;
  for (const sell of sells) {
    const logs = await withRetry(() => client.getTransactionReceipt({ hash: sell.tx })).then((r) => r.logs);
    const burned = logs.filter((l) => getAddress(l.address) === token && l.topics[0] === "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef" && l.topics[2] !== undefined && [ZERO, DEAD].includes(getAddress(`0x${l.topics[2].slice(26)}`)));
    if (burned.length > 0) burnedInSells++;
  }
  const soldTotal = allSells.reduce((n, s) => n + ((tokenIs0 ? s.args.amount0 : s.args.amount1) as unknown as bigint), 0n);
  const collectedTotal = collects.reduce((n, c) => n + ((tokenIs0 ? c.args.amount0 : c.args.amount1) as unknown as bigint), 0n);
  const deadBalance = await balanceAt(token, getAddress(DEAD));
  console.log(`Swap events: ${swaps.length}; sells: ${allSells.length}; KAIRO sold in all: ${formatUnits(soldTotal, 18)}; 1% of that: ${formatUnits(soldTotal / 100n, 18)}`);
  console.log(`KAIRO collected by LPs in all: ${formatUnits(collectedTotal, 18)}; KAIRO at dEaD: ${formatUnits(deadBalance, 18)}`);
  console.log(`last ${sells.length} sells: ${burnedInSells} moved KAIRO to zero or dEaD inside the sell's own transaction`);
  if (allSells.length === 0) {
    verdict("sells pay 1% in the token, burned", "NOT DETERMINABLE", "n=0 sells");
  } else {
    verdict(
      "sells pay 1% in the token, burned",
      burnedInSells === sells.length ? "CONFIRMED" : "REFUTED",
      `n=${sells.length} recent sells, ${burnedInSells} burned in the sell itself. See the fork proof in contracts-migrate/test/fork/KairoSell.fork.t.sol for what the 1% actually is`,
    );
  }

  console.log("\nPRD G2 ASSUMPTIONS:");
  for (const [name, result, why] of verdicts) console.log(`  ${result.padEnd(16)} ${name}\n                   ${why}`);
}

main().catch(fail);
