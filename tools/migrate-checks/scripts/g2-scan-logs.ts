/**
 * Dumps every log one address emitted in a block range to a JSONL file, for G2 and the recovery recompute. Read-only.
 * Resumable: rerun with the same --out and it continues after the last completed chunk (<out>.cursor).
 *
 *   ARC_RPC_URL=... npx tsx scripts/g2-scan-logs.ts --address 0x.. --from N --to N --out path.jsonl [--chunk 5000]
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { getAddress } from "viem";
import { chunked, clientOrSkip, fail } from "../src/lib.js";

async function main() {
  const client = clientOrSkip("g2-scan-logs");
  if (!client) return;
  const { values } = parseArgs({
    options: {
      address: { type: "string" },
      from: { type: "string" },
      to: { type: "string" },
      out: { type: "string" },
      chunk: { type: "string", default: "5000" },
    },
  });
  const address = getAddress(values.address!);
  const out = values.out!;
  const cursorFile = `${out}.cursor`;
  const to = BigInt(values.to!);
  let from = BigInt(values.from!);
  if (existsSync(cursorFile)) from = BigInt(readFileSync(cursorFile, "utf8").trim()) + 1n;

  let chunks = 0;
  let logs = 0;
  await chunked(from, to, BigInt(values.chunk!), async (a, b) => {
    const batch = (await client.request({
      method: "eth_getLogs",
      params: [{ address, fromBlock: `0x${a.toString(16)}`, toBlock: `0x${b.toString(16)}` }],
    } as never)) as unknown[];
    for (const log of batch) appendFileSync(out, `${JSON.stringify(log)}\n`);
    writeFileSync(cursorFile, b.toString());
    chunks++;
    logs += batch.length;
    if (chunks % 200 === 0) console.log(`chunks ${chunks}, logs ${logs}, at block ${b} of ${to}`);
    return [] as never[];
  });
  console.log(`DONE ${address} ${from}..${to}: ${chunks} chunks, ${logs} logs`);
}

main().catch(fail);
