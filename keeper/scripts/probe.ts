/**
 * Read-only mainnet probe. Runs the pool's startup probe against the free public
 * Arc endpoints, then one windowed eth_getLogs over native USDC to exercise
 * windowing and failover on real data. Prints one JSON document.
 *
 *   node scripts/probe.ts [--blocks N] > docs/probe-<date>.json
 *
 * KEEPER_RPC_URLS overrides the endpoint list. Only READ_METHODS can be sent;
 * the pool refuses anything else before a request is made.
 */
import { RpcPool } from "../src/core/rpc/pool.ts";
import { createLogger } from "../src/core/log/index.ts";
import { ARC_MAINNET_CHAIN_ID } from "../src/core/config/index.ts";
import { helpRequested } from "./help.ts";

const DEFAULT = [
  "https://rpc.mainnet.arc.io",
  "https://rpc.arc-scan.org",
  "https://rpc.drpc.mainnet.arc.io",
  "https://5042.rpc.thirdweb.com",
  "https://arc.drpc.org",
];
const USDC = "0x3600000000000000000000000000000000000000";
const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

export const HELP = `Usage:
  node scripts/probe.ts [--blocks N] > probe.json
  node scripts/probe.ts --help

Read-only RPC capability probe (HANDOFF step 2). Runs the keeper's startup probe against every endpoint
(20 s timeout, no KEEPER_RPC_CAPS), then one windowed eth_getLogs over native USDC Transfer for the last
N blocks (default 2000). Only read methods can be sent; no key is opened. Prints one JSON document on
stdout; endpoints appear as https://host/… only, never with their token. Writes no file itself.

Environment:
  KEEPER_RPC_URLS  optional, comma or space separated; default: the public Arc endpoints. On Railway it is
                   already set (QuickNode first), so probes[0] is QuickNode and no token is typed.

Read probes[0]: outcome "active", chainId 5042, caps.simulate "supported" (HANDOFF step 2 table).

Examples:
  node /app/scripts/probe.ts --blocks 100 > /state/probe-quicknode.json

Exit codes:
  0  probe and getLogs completed (the JSON may still show an endpoint benched or disabled)
  1  failed; the JSON carries error.name and error.message (e.g. AllEndpointsFailed: no endpoint is
     active on chain 5042: the URL did not answer or is not Arc mainnet)
`;

async function main(): Promise<void> {
  const i = process.argv.indexOf("--blocks");
  const blocks = i > 0 ? Number(process.argv[i + 1]) : 2_000;
  const urls = (process.env["KEEPER_RPC_URLS"] ?? DEFAULT.join(",")).split(/[\s,]+/).filter(Boolean);
  const events: unknown[] = [];
  const log = createLogger({ level: "debug", sink: (l) => events.push(JSON.parse(l)) });

  const pool = new RpcPool({
    chainId: ARC_MAINNET_CHAIN_ID,
    endpoints: urls.map((url, priority) => ({ url, priority, canSend: false })),
    timeoutMs: 20_000,
    logger: log,
  });

  const out: Record<string, unknown> = { tool: "keeper/scripts/probe.ts", startedAt: new Date().toISOString(), chainId: ARC_MAINNET_CHAIN_ID };
  try {
    const t0 = Date.now();
    out["probes"] = await pool.start();
    out["probeMs"] = Date.now() - t0;
    const head = await pool.blockNumber();
    const to = head - 10;
    const from = to - blocks + 1;
    const t1 = Date.now();
    const logs = await pool.getLogs({ address: USDC, topics: [TRANSFER], fromBlock: from, toBlock: to });
    out["getLogs"] = {
      address: USDC,
      topic0: TRANSFER,
      fromBlock: from,
      toBlock: to,
      logs: logs.length,
      ms: Date.now() - t1,
      windows: pool.stats.logWindows,
      splits: pool.stats.logSplits,
      failovers: pool.stats.failovers,
    };
  } catch (e) {
    out["error"] = { name: (e as Error).name, message: (e as Error).message };
    process.exitCode = 1;
  }
  out["snapshot"] = pool.snapshot();
  out["stats"] = pool.stats;
  out["events"] = events.filter((e) => (e as { msg: string }).msg !== "rpc probe");
  out["finishedAt"] = new Date().toISOString();
  process.stdout.write(JSON.stringify(out, null, 2) + "\n");
}

if (!helpRequested(process.argv.slice(2), HELP)) await main();
