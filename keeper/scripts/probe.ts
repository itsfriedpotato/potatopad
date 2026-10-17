/**
 * Read-only mainnet probe. Runs the pool's startup probe against the endpoints in KEEPER_RPC_URLS, then one
 * windowed eth_getLogs over native USDC to exercise windowing and failover on real data. Prints one JSON document.
 *
 *   KEEPER_RPC_URLS=… node scripts/probe.ts [--blocks N] > docs/probe-<date>.json
 *
 * AF-26 (K3, standing rule): official Arc endpoints only, URLs from the environment, never argv, never printed.
 * There is no built-in endpoint list; an endpoint is shown as https://host/… only, and the whole document passes
 * through scrub() with every URL and its token-bearing parts registered. AF-26c: hosts on the keeper's allowlist only;
 * a bare official endpoint prints as itself (https://rpc.mainnet.arc.io). Only READ_METHODS can be sent; the pool
 * refuses anything else before a request is made.
 */
import { RpcPool } from "../src/core/rpc/pool.ts";
import { createLogger, scrub } from "../src/core/log/index.ts";
import { ARC_MAINNET_CHAIN_ID } from "../src/core/config/index.ts";
import { allowedRpcUrls } from "./rpc-env.ts";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { helpRequested } from "./help.ts";

const USDC = "0x3600000000000000000000000000000000000000";
const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

/**
 * AF-26: endpoints come from KEEPER_RPC_URLS only; argv takes `--blocks N` and nothing else (never a URL). AF-26c (a):
 * each host on the keeper's allowlist (official Arc hosts, operations.json rpc.paidNodeHosts, loopback IP literals).
 */
export function probeArgs(argv: readonly string[], env: NodeJS.ProcessEnv): { urls: string[]; blocks: number } {
  let blocks = 2_000;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--blocks" && /^[1-9][0-9]*$/.test(argv[i + 1] ?? "")) blocks = Number(argv[++i]);
    else throw Error("only --blocks N is accepted: endpoint URLs are read from KEEPER_RPC_URLS, never from the command line");
  }
  return { urls: allowedRpcUrls(env), blocks };
}

export const HELP = `Usage:
  node scripts/probe.ts [--blocks N] > probe.json
  node scripts/probe.ts --help

Read-only RPC capability probe (HANDOFF step 2). Runs the keeper's startup probe against every endpoint
in KEEPER_RPC_URLS (20 s timeout, no KEEPER_RPC_CAPS), then one windowed eth_getLogs over native USDC
Transfer for the last N blocks (default 2000). Only read methods can be sent; no key is opened. Prints one
JSON document on stdout; endpoints appear as https://host/… only, never with their path or token, and
the document is scrubbed of every URL; a bare official endpoint appears as itself, e.g.
https://rpc.mainnet.arc.io (AF-26c). Writes no file itself. A URL on the command line is refused.

Environment:
  KEEPER_RPC_URLS  required, comma or space separated: the paid node first, then the official Arc endpoints
                   (https://rpc.mainnet.arc.io, https://rpc.drpc.mainnet.arc.io; spec v2.30 §0.21 item 2c).
                   On Railway it is already set (QuickNode first), so probes[0] is QuickNode and no token
                   is typed.
  KEEPER_OPERATIONS_FILE  optional; its rpc.paidNodeHosts are the paid-node hosts allowed (AF-26b). Every
                   KEEPER_RPC_URLS host must be rpc.mainnet.arc.io, rpc.drpc.mainnet.arc.io, one of those, or a
                   loopback IP literal, or the script refuses before any request (AF-26c).

Read probes[0]: outcome "active", chainId 5042, caps.simulate "supported" (HANDOFF step 2 table).

Examples:
  node /app/scripts/probe.ts --blocks 100 > /state/probe-quicknode.json

Exit codes:
  0  probe and getLogs completed (the JSON may still show an endpoint benched or disabled)
  1  failed; the JSON carries error.name and error.message (e.g. AllEndpointsFailed: no endpoint is
     active on chain 5042: the URL did not answer or is not Arc mainnet); or a usage error on stderr
     (no KEEPER_RPC_URLS, a host off the allowlist, or anything on the command line but --blocks N)
`;

async function main(): Promise<void> {
  let args: ReturnType<typeof probeArgs>;
  try { args = probeArgs(process.argv.slice(2), process.env); }
  catch (e) { process.stderr.write(`probe failed: ${(e as Error).message}\n`); process.exitCode = 1; return; }
  const { urls, blocks } = args;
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
  process.stdout.write(scrub(JSON.stringify(out, null, 2)) + "\n");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url) && !helpRequested(process.argv.slice(2), HELP)) await main();
