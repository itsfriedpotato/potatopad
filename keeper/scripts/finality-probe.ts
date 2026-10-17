/**
 * Read-only Arc finality probe (2026-10-06). For each endpoint: eth_chainId, then SAMPLES rounds
 * spaced SPACING_MS apart of eth_getBlockByNumber for `latest`, `safe` and `finalized` (sent
 * concurrently per round). No key, no signing, no state-changing method. Every request and its
 * response is recorded: status, latency, the raw body's byte length and SHA-256, and the body
 * itself with any `transactions` array replaced by its length.
 *
 *   KEEPER_RPC_URLS=… node scripts/finality-probe.ts OUT.json [--first]
 *
 * AF-26 (K3, standing rule): the endpoints come from KEEPER_RPC_URLS, never argv, and are never printed: each is
 * named `endpoint[i]` with its https://host/… form, and the line and the JSON are scrubbed of every URL. AF-26c: hosts
 * on the keeper's allowlist only; a bare official endpoint prints as itself (https://rpc.mainnet.arc.io).
 */
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { safeUrl, scrub } from "../src/core/log/index.ts";
import { allowedRpcUrls } from "./rpc-env.ts";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { helpRequested } from "./help.ts";

const SAMPLES = Number(process.env.SAMPLES ?? 12), SPACING_MS = Number(process.env.SPACING_MS ?? 5000), TIMEOUT_MS = 10_000;
const TAGS = ["latest", "safe", "finalized"] as const;
let id = 0;

async function call(url: string, method: string, params: unknown[]) {
  const body = JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params });
  const started = Date.now();
  const request = { endpoint: safeUrl(url), method, params, at: new Date(started).toISOString() };
  try {
    const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body, signal: AbortSignal.timeout(TIMEOUT_MS) });
    const text = await r.text();
    let json: unknown;
    try {
      json = JSON.parse(text);
      const result = (json as { result?: { transactions?: unknown[] } }).result;
      if (result && Array.isArray(result.transactions)) (result as Record<string, unknown>).transactions = { count: result.transactions.length };
    } catch { json = undefined; }
    return { request, response: { status: r.status, ms: Date.now() - started, bytes: Buffer.byteLength(text), sha256: createHash("sha256").update(text).digest("hex"),
      body: json ?? text.slice(0, 300) } };
  } catch (error) {
    return { request, response: { error: error instanceof Error ? `${error.name}: ${error.message}` : String(error), ms: Date.now() - started } };
  }
}

const block = (x: { response: { body?: unknown } }) => {
  const r = (x.response.body as { result?: { number?: string; hash?: string; timestamp?: string } } | undefined)?.result;
  return r?.number ? { number: Number(BigInt(r.number)), hash: r.hash, timestamp: Number(BigInt(r.timestamp ?? "0x0")) } : null;
};

async function endpoint(url: string, index: number) {
  const exchanges = [await call(url, "eth_chainId", [])];
  const samples = [];
  for (let i = 0; i < SAMPLES; i++) {
    if (i) await new Promise(r => setTimeout(r, SPACING_MS));
    const round = await Promise.all(TAGS.map(tag => call(url, "eth_getBlockByNumber", [tag, false])));
    exchanges.push(...round);
    const [latest, safe, finalized] = round.map(block);
    samples.push({ i, at: round[0]!.request.at, latest, safe, finalized,
      latestMinusSafe: latest && safe ? latest.number - safe.number : null,
      latestMinusFinalized: latest && finalized ? latest.number - finalized.number : null });
  }
  return { endpoint: `endpoint[${index}] ${safeUrl(url)}`, chainId: (exchanges[0]!.response as { body?: { result?: string } }).body?.result ?? null, samples, exchanges };
}

export const HELP = `Usage:
  node scripts/finality-probe.ts OUT.json [--first]
  node scripts/finality-probe.ts --help

Read-only finality probe (HANDOFF step 2). For each endpoint in KEEPER_RPC_URLS (only the first with
--first): eth_chainId, then SAMPLES rounds SPACING_MS apart of eth_getBlockByNumber for latest, safe and
finalized. No key, no state-changing method. Writes OUT.json (every request and response) and prints one
line per endpoint:
  endpoint[0] https://host/… chain=0x13b2 safe-gaps=[…] finalized-gaps=[…]
Endpoint URLs are read from KEEPER_RPC_URLS only (a URL on the command line is refused) and are never
printed: the line and the JSON name each endpoint by its index and https://host/… form, and both are
scrubbed of every URL and its token-bearing parts (AF-26); a bare official endpoint is named as itself,
e.g. endpoint[1] https://rpc.mainnet.arc.io (AF-26c).

Environment:
  KEEPER_RPC_URLS  required: the paid node first, then the official Arc endpoints (https://rpc.mainnet.arc.io,
                   https://rpc.drpc.mainnet.arc.io; spec v2.30 §0.21 item 2c). On Railway it is already set.
  KEEPER_OPERATIONS_FILE  optional; its rpc.paidNodeHosts are the paid-node hosts allowed (AF-26b). Every
                   KEEPER_RPC_URLS host must be rpc.mainnet.arc.io, rpc.drpc.mainnet.arc.io, one of those, or a
                   loopback IP literal, or the script refuses before any request (AF-26c).
  SAMPLES          rounds per endpoint (default 12)
  SPACING_MS       milliseconds between rounds (default 5000)

Examples:
  node /app/scripts/finality-probe.ts /state/finality-quicknode.json --first

Exit codes:
  0  OUT.json written (an endpoint that failed shows its errors inside it)
  1  usage error (missing OUT.json, no KEEPER_RPC_URLS, a host off the allowlist, or a URL or other argument on
     the command line), or
     OUT.json could not be written
`;

/** AF-26: OUT.json and an optional --first; the endpoints come from KEEPER_RPC_URLS, never from argv. */
export function finalityArgs(argv: readonly string[], env: NodeJS.ProcessEnv): { out: string; urls: string[] } {
  const [out, ...rest] = argv;
  if (!out || out.startsWith("-") || /^[a-z]+:\/\//i.test(out)) throw Error("usage: finality-probe.ts OUT.json [--first]");
  if (rest.some(a => a !== "--first")) throw Error("only OUT.json and --first are accepted: endpoint URLs are read from KEEPER_RPC_URLS, never from the command line");
  // AF-26c (a): the keeper's host allowlist (official Arc hosts, operations.json rpc.paidNodeHosts, loopback IPs).
  const all = allowedRpcUrls(env);
  return { out, urls: rest.includes("--first") ? all.slice(0, 1) : all };
}

async function main(): Promise<void> {
  let args: ReturnType<typeof finalityArgs>;
  try { args = finalityArgs(process.argv.slice(2), process.env); }
  catch (e) { process.stderr.write(`finality-probe failed: ${(e as Error).message}\n`); process.exitCode = 1; return; }
  const { out, urls } = args;
  const startedAt = new Date().toISOString();
  const endpoints = await Promise.all(urls.map((url, i) => endpoint(url, i)));
  writeFileSync(out, scrub(JSON.stringify({ tool: "scripts/finality-probe.ts", startedAt, finishedAt: new Date().toISOString(), samples: SAMPLES, spacingMs: SPACING_MS,
    note: "read-only; transactions arrays replaced by their length; sha256/bytes are of the raw body; endpoints by index and host only", endpoints }, null, 1)) + "\n");
  for (const e of endpoints) {
    const gaps = (k: "latestMinusSafe" | "latestMinusFinalized") => e.samples.map(s => s[k]).filter((x): x is number => x !== null);
    process.stdout.write(scrub(`${e.endpoint} chain=${e.chainId} safe-gaps=${JSON.stringify(gaps("latestMinusSafe"))} finalized-gaps=${JSON.stringify(gaps("latestMinusFinalized"))}`) + "\n");
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url) && !helpRequested(process.argv.slice(2), HELP)) await main();
