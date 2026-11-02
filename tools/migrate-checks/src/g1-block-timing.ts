/**
 * G1 (PRD runbook step 9): how often does block N+1 share block N's timestamp on Arc, and how are transactions
 * ordered inside a block? Read-only.
 *
 *   ARC_RPC_URL=... npx tsx src/g1-block-timing.ts [--blocks 2000] [--concurrency 20]
 */
import { parseArgs } from "node:util";
import { clientOrSkip, fail, withRetry } from "./lib.js";

const MINIMUM_BLOCKS = 2000;

async function main() {
  const client = clientOrSkip("g1-block-timing");
  if (!client) return;
  const { values } = parseArgs({ options: { blocks: { type: "string", default: String(MINIMUM_BLOCKS) }, concurrency: { type: "string", default: "20" } } });
  const count = BigInt(values.blocks!);
  const concurrency = Number(values.concurrency);
  if (count < BigInt(MINIMUM_BLOCKS)) throw new Error(`--blocks must be at least ${MINIMUM_BLOCKS}`);

  const chainId = await withRetry(() => client.getChainId());
  const head = await withRetry(() => client.getBlockNumber({ cacheTime: 0 }));
  if (head < count) throw new Error(`chain has only ${head} blocks, fewer than the ${count} required`);
  // One extra block, so the first sampled block has a predecessor to compare with.
  const start = head - count;
  const numbers = Array.from({ length: Number(count) + 1 }, (_, i) => start + BigInt(i));

  const blocks: Array<{ number: bigint; timestamp: bigint; priorities: bigint[] }> = [];
  for (let i = 0; i < numbers.length; i += concurrency) {
    const batch = await Promise.all(
      numbers.slice(i, i + concurrency).map((blockNumber) =>
        withRetry(() => client.getBlock({ blockNumber, includeTransactions: true })),
      ),
    );
    for (const b of batch) {
      blocks.push({
        number: b.number,
        timestamp: b.timestamp,
        // The tip each transaction actually pays over the base fee, so legacy and EIP-1559 transactions compare fairly.
        priorities: b.transactions.map((t) => {
          const base = b.baseFeePerGas ?? 0n;
          const ceiling = t.maxFeePerGas ?? t.gasPrice ?? 0n;
          const room = ceiling > base ? ceiling - base : 0n;
          const asked = t.maxPriorityFeePerGas ?? room;
          return asked < room ? asked : room;
        }),
      });
    }
  }
  blocks.sort((a, b) => (a.number < b.number ? -1 : 1));
  for (let i = 1; i < blocks.length; i++) {
    if (blocks[i].number !== blocks[i - 1].number + 1n) throw new Error(`gap in the sample at block ${blocks[i].number}`);
  }

  const histogram = new Map<bigint, number>();
  let same = 0;
  let longestSameRun = 0;
  let run = 0;
  for (let i = 1; i < blocks.length; i++) {
    const delta = blocks[i].timestamp - blocks[i - 1].timestamp;
    histogram.set(delta, (histogram.get(delta) ?? 0) + 1);
    if (delta === 0n) {
      same++;
      run++;
      longestSameRun = Math.max(longestSameRun, run);
    } else {
      run = 0;
    }
  }
  const intervals = blocks.length - 1;

  // The second-0 question. Launch lands in block N and the buy-in needs block N+1 inside the same second. What matters
  // is where N sits in its second, which the operator does not choose: the block's arrival is the chain's timing.
  let firstInSecond = 0;
  let firstThenSame = 0;
  let laterInSecond = 0;
  let laterThenSame = 0;
  const secondSizes = new Map<number, number>();
  let size = 1;
  for (let i = 1; i < blocks.length - 1; i++) {
    const isFirst = blocks[i].timestamp !== blocks[i - 1].timestamp;
    const nextSame = blocks[i + 1].timestamp === blocks[i].timestamp;
    if (isFirst) {
      firstInSecond++;
      if (nextSame) firstThenSame++;
    } else {
      laterInSecond++;
      if (nextSame) laterThenSame++;
    }
  }
  for (let i = 1; i < blocks.length; i++) {
    if (blocks[i].timestamp === blocks[i - 1].timestamp) size++;
    else {
      secondSizes.set(size, (secondSizes.get(size) ?? 0) + 1);
      size = 1;
    }
  }
  const percent = (n: number, of: number) => (of === 0 ? "n/a" : `${((n / of) * 100).toFixed(3)}%`);

  // Ordering is only observable in blocks with at least two transactions, so that population is printed too.
  const multi = blocks.slice(1).filter((b) => b.priorities.length >= 2);
  const sortedDesc = multi.filter((b) => b.priorities.every((p, i) => i === 0 || b.priorities[i - 1] >= p));
  const allEqual = multi.filter((b) => b.priorities.every((p) => p === b.priorities[0]));
  const totalTx = blocks.slice(1).reduce((n, b) => n + b.priorities.length, 0);

  console.log(`chain id:                ${chainId}${chainId === 5042 ? "" : "  (NOT Arc mainnet 5042: this result is not G1)"}`);
  console.log(`measured block range:    ${blocks[1].number}..${blocks[blocks.length - 1].number} (${intervals} blocks, each compared with its predecessor)`);
  console.log(`span:                    ${blocks[blocks.length - 1].timestamp - blocks[0].timestamp} seconds`);
  console.log(`same timestamp as prev:  ${same} of ${intervals} = ${percent(same, intervals)}`);
  console.log(`longest same-second run: ${longestSameRun} consecutive blocks after the first`);
  console.log("interval distribution (seconds: blocks, share):");
  for (const [delta, n] of [...histogram.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    console.log(`  ${delta}: ${n}, ${percent(n, intervals)}`);
  }
  console.log(`seconds that held n blocks (complete seconds only): ${[...secondSizes.entries()].sort((a, b) => a[0] - b[0]).map(([n, c]) => `${n}: ${c}`).join(", ")}`);
  console.log(`if block N is the first of its second:  N+1 shares it in ${firstThenSame} of ${firstInSecond} = ${percent(firstThenSame, firstInSecond)}`);
  console.log(`if block N is later in its second:      N+1 shares it in ${laterThenSame} of ${laterInSecond} = ${percent(laterThenSame, laterInSecond)}`);
  console.log(`transactions in range:   ${totalTx}`);
  console.log(`blocks with 2+ txs:      ${multi.length} (the only blocks where ordering can be seen)`);
  console.log(`  sorted by tip paid, high to low: ${sortedDesc.length} of ${multi.length} = ${percent(sortedDesc.length, multi.length)}`);
  console.log(`  of those, all tips equal (uninformative): ${allEqual.length}`);
  console.log(`A block whose fees happen to be sorted is consistent with fee ordering, not proof of it.`);
}

main().catch(fail);
