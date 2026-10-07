/**
 * Read-only Arc finality probe (2026-10-06). For each endpoint: eth_chainId, then SAMPLES rounds
 * spaced SPACING_MS apart of eth_getBlockByNumber for `latest`, `safe` and `finalized` (sent
 * concurrently per round). No key, no signing, no state-changing method. Every request and its
 * response is recorded: status, latency, the raw body's byte length and SHA-256, and the body
 * itself with any `transactions` array replaced by its length.
 *
 *   node scripts/finality-probe.ts OUT.json URL [URL …]
 */
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { helpRequested } from "./help.ts";

const SAMPLES = Number(process.env.SAMPLES ?? 12), SPACING_MS = Number(process.env.SPACING_MS ?? 5000), TIMEOUT_MS = 10_000;
const TAGS = ["latest", "safe", "finalized"] as const;
let id = 0;

async function call(url: string, method: string, params: unknown[]) {
  const body = JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params });
  const started = Date.now();
  const request = { url, method, params, at: new Date(started).toISOString() };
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

async function endpoint(url: string) {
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
  return { url, chainId: (exchanges[0]!.response as { body?: { result?: string } }).body?.result ?? null, samples, exchanges };
}

export const HELP = `Usage:
  node scripts/finality-probe.ts OUT.json URL [URL …]
  node scripts/finality-probe.ts --help

Read-only finality probe (HANDOFF step 2). For each URL: eth_chainId, then SAMPLES rounds SPACING_MS
apart of eth_getBlockByNumber for latest, safe and finalized. No key, no state-changing method.
Writes OUT.json (every request and response) and prints one line per URL:
  <URL> chain=0x13b2 safe-gaps=[…] finalized-gaps=[…]
BOTH THE LINE AND THE JSON CARRY THE FULL URL, TOKEN INCLUDED: keep the output and the file private.

Environment:
  SAMPLES     rounds per endpoint (default 12)
  SPACING_MS  milliseconds between rounds (default 5000)

Examples:
  node /app/scripts/finality-probe.ts /state/finality-quicknode.json "\${KEEPER_RPC_URLS%%,*}"

Exit codes:
  0  OUT.json written (an endpoint that failed shows its errors inside it)
  1  usage error (missing OUT.json or URL), or OUT.json could not be written
`;

async function main(): Promise<void> {
  const [out, ...urls] = process.argv.slice(2);
  if (!out || !urls.length) throw Error("usage: finality-probe.ts OUT.json URL [URL …]");
  const startedAt = new Date().toISOString();
  const endpoints = await Promise.all(urls.map(endpoint));
  writeFileSync(out, JSON.stringify({ tool: "scripts/finality-probe.ts", startedAt, finishedAt: new Date().toISOString(), samples: SAMPLES, spacingMs: SPACING_MS,
    note: "read-only; transactions arrays replaced by their length; sha256/bytes are of the raw body", endpoints }, null, 1) + "\n");
  for (const e of endpoints) {
    const gaps = (k: "latestMinusSafe" | "latestMinusFinalized") => e.samples.map(s => s[k]).filter((x): x is number => x !== null);
    process.stdout.write(`${e.url} chain=${e.chainId} safe-gaps=${JSON.stringify(gaps("latestMinusSafe"))} finalized-gaps=${JSON.stringify(gaps("latestMinusFinalized"))}\n`);
  }
}

if (!helpRequested(process.argv.slice(2), HELP)) await main();
