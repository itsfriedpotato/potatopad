/**
 * Which KAIRO transfers into the KAIRO/USDC V3 pool are not paid for by the pool's own Mint, Swap or Flash, so that the
 * snapshot's POOL_UNEXPLAINED (tools/migrate-snapshot, lib.ts accountPool) can be named instead of acknowledged blind.
 *
 * For every transaction that sends KAIRO to the pool, it compares what arrived with what that transaction's pool events
 * required: Mint's amount, a Swap's positive amount (the pool is paid), and a Flash's loan plus its fee. Whatever arrived
 * beyond that stays in the pool and belongs to no position. A transaction with no pool event at all is a plain transfer.
 * Read-only: getLogs and getBlock only.
 *
 * What it can't see (tools audit round 2, I-1): every Mint counts as required, so a position the snapshot scan missed never shows up
 * here as excess. A missed position shows up instead as a POOL_UNEXPLAINED figure that changes from run to run: re-run the snapshot.
 * Only a total here equal to the snapshot's figure says the figure is direct transfers.
 *
 * R10-07, the path: the snapshot's POOL_UNEXPLAINED figure is direct transfers PLUS the KAIRO of every unvaluable position (a manager
 * position whose own exit reverted, which the refusal names by token id and proofs.json lists under "unvaluable"). This script totals
 * only the first part. So when the refusal names any unvaluable position, a total here equal to the figure is not to be expected, and
 * the figure is not acknowledged on this script's word: an owner ruling on those positions comes first. Until the owner rules
 * otherwise, an unvaluable position's LP is credited 0 (its KAIRO stays out with the pool). Only after that ruling may the figure be
 * stated with --ack-pool-unexplained-raw.
 *
 *   ARC_RPC_URL=... npx tsx scripts/explain-pool-inflow.ts --block 31500310 [--from 19609920] [--chunk 100000]
 */
import { parseArgs } from "node:util";
import { getAddress, parseAbiItem, type Hex } from "viem";
import { chunked, clientOrSkip, fail, withRetry } from "../src/lib.js";

const KAIRO = getAddress("0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA");
const POOL = getAddress("0xe59c7FaDA87C866cfFC9261c4E7Cb19848f0F3Db");
const TRANSFER = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");
const MINT = parseAbiItem("event Mint(address sender, address indexed owner, int24 indexed tickLower, int24 indexed tickUpper, uint128 amount, uint256 amount0, uint256 amount1)");
const SWAP = parseAbiItem("event Swap(address indexed sender, address indexed recipient, int256 amount0, int256 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick)");
const FLASH = parseAbiItem("event Flash(address indexed sender, address indexed recipient, uint256 amount0, uint256 amount1, uint256 paid0, uint256 paid1)");
const POOL_ABI = [parseAbiItem("function token0() view returns (address)"), parseAbiItem("function token1() view returns (address)")] as const;

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { block: { type: "string" }, from: { type: "string", default: "19609920" }, chunk: { type: "string", default: "100000" } } });
  const client = clientOrSkip("explain-pool-inflow", 2);
  if (!values.block || !/^\d+$/.test(values.block)) throw new Error("--block N is required");
  const to = BigInt(values.block);
  const from = BigInt(values.from!);
  const chunk = BigInt(values.chunk!);
  const at = { blockNumber: to };
  const token0 = getAddress(await withRetry(() => client.readContract({ address: POOL, abi: POOL_ABI, functionName: "token0", ...at })));
  const token1 = getAddress(await withRetry(() => client.readContract({ address: POOL, abi: POOL_ABI, functionName: "token1", ...at })));
  const side = token0 === KAIRO ? 0 : token1 === KAIRO ? 1 : -1;
  if (side < 0) throw new Error(`${POOL} doesn't trade KAIRO`);
  console.log(`pool ${POOL}: KAIRO is token${side}. Blocks ${from}..${to}, chunks of up to ${chunk}.`);

  let calls = 0;
  const transfers = await chunked(from, to, chunk, async (a, b) => {
    calls++;
    const logs = await client.getLogs({ address: KAIRO, event: TRANSFER, args: { to: POOL }, fromBlock: a, toBlock: b, strict: true });
    return logs.map((l) => ({ tx: l.transactionHash as Hex, block: l.blockNumber, logIndex: l.logIndex, from: getAddress(l.args.from), value: l.args.value }));
  });
  const poolLogs = await chunked(from, to, chunk, async (a, b) => {
    calls++;
    const logs = await client.getLogs({ address: POOL, events: [MINT, SWAP, FLASH], fromBlock: a, toBlock: b, strict: true });
    return logs.map((l) => {
      let need = 0n;
      if (l.eventName === "Mint") need = side === 0 ? l.args.amount0 : l.args.amount1;
      else if (l.eventName === "Swap") {
        const amt = side === 0 ? l.args.amount0 : l.args.amount1;
        need = amt > 0n ? amt : 0n;
      } else if (l.eventName === "Flash") need = side === 0 ? l.args.amount0 + l.args.paid0 : l.args.amount1 + l.args.paid1;
      return { tx: l.transactionHash as Hex, logIndex: l.logIndex, event: l.eventName as string, need };
    });
  });
  // A log twice (a chunk boundary served twice) would count twice: refuse it, as the snapshot's checkLogSet does.
  for (const [what, list] of [["Transfer", transfers], ["pool", poolLogs]] as const) {
    const keys = new Set(list.map((l) => `${l.tx}:${l.logIndex}`));
    if (keys.size !== list.length) throw new Error(`the endpoint returned ${list.length - keys.size} ${what} logs twice: re-run`);
  }
  console.log(`getLogs calls: ${calls}. KAIRO transfers into the pool: ${transfers.length}. Pool Mint/Swap/Flash events: ${poolLogs.length}.`);

  const byTx = new Map<Hex, { block: bigint; in: bigint; need: bigint; events: string[]; senders: Set<string> }>();
  for (const t of transfers) {
    const e = byTx.get(t.tx) ?? { block: t.block, in: 0n, need: 0n, events: [], senders: new Set<string>() };
    e.in += t.value;
    e.senders.add(t.from);
    byTx.set(t.tx, e);
  }
  for (const p of poolLogs) {
    const e = byTx.get(p.tx);
    if (!e) continue; // a pool event that took no KAIRO in (a sell of USDC for KAIRO pays out, not in)
    e.need += p.need;
    e.events.push(p.event);
  }
  const excess = [...byTx.entries()].filter(([, e]) => e.in !== e.need);
  let total = 0n;
  let short = 0n;
  for (const [tx, e] of excess.sort((x, y) => (x[1].block < y[1].block ? -1 : 1))) {
    const d = e.in - e.need;
    if (d > 0n) total += d;
    else short += -d;
    console.log(`  block ${e.block} tx ${tx}: in ${e.in}, required ${e.need}, difference ${d} raw. Pool events in the tx: ${e.events.length === 0 ? "none (a plain transfer)" : e.events.join(",")}. Sender(s): ${[...e.senders].join(", ")}`);
  }
  console.log(`transactions sending KAIRO to the pool: ${byTx.size}; where arrivals differ from what the pool's events required: ${excess.length}`);
  console.log(`KAIRO sent to the pool beyond what its events required: ${total} raw. Required but not seen arriving: ${short} raw.`);
}

main().catch(fail);
