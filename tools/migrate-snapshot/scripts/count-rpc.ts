/**
 * R9-25: counts what a snapshot run asks the endpoint. A loopback relay in front of ARC_RPC_URL forwards each request unchanged
 * (no pacing and no retry of its own, so the tool's own behaviour is what is counted), refuses anything but reads, and records
 * the HTTP requests, the JSON-RPC calls per method and every rate-limited answer. The tool runs as a child with ARC_RPC_URL set
 * to the relay, so the real URL is in no argv and in no output.
 *
 *   ARC_RPC_URL=... npx tsx scripts/count-rpc.ts --counts counts.json [--cwd <a migrate-snapshot folder>] -- <snapshot.ts args>
 *
 * --cwd runs another copy of the tool (an earlier commit's, for a before-and-after comparison). Exits with the tool's exit code.
 */
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const READS = new Set(["eth_chainId", "eth_blockNumber", "eth_call", "eth_getCode", "eth_getLogs", "eth_getTransactionReceipt", "eth_getBalance", "eth_getStorageAt", "eth_getBlockByNumber", "net_version"]);

const argv = process.argv.slice(2);
const dash = argv.indexOf("--");
if (dash < 0) throw new Error("usage: count-rpc.ts --counts file [--cwd dir] -- <snapshot args>");
const own = argv.slice(0, dash);
const toolArgs = argv.slice(dash + 1);
const opt = (name: string) => {
  const i = own.indexOf(name);
  return i >= 0 ? own[i + 1] : undefined;
};
const countsPath = opt("--counts");
if (!countsPath) throw new Error("--counts is required");
const cwd = resolve(opt("--cwd") ?? process.cwd());
const upstream = process.env.ARC_RPC_URL;
if (!upstream) throw new Error("ARC_RPC_URL is not set");

const counts = { httpRequests: 0, jsonRpcCalls: 0, batchedHttpRequests: 0, largestBatch: 0, byMethod: {} as Record<string, number>, rateLimitedAnswers: 0, errorAnswers: 0, refused: 0, startedAt: new Date().toISOString(), seconds: 0 };
const path = `/${randomUUID()}`;
const server = createServer((req, res) => {
  if (req.method !== "POST" || req.url !== path) {
    res.writeHead(403).end();
    return;
  }
  const chunks: Buffer[] = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", async () => {
    try {
      const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      const calls = (Array.isArray(parsed) ? parsed : [parsed]) as Array<{ method?: unknown }>;
      if (!calls.every((c) => typeof c?.method === "string" && READS.has(c.method))) {
        counts.refused++;
        res.writeHead(403).end();
        return;
      }
      counts.httpRequests++;
      counts.jsonRpcCalls += calls.length;
      if (Array.isArray(parsed)) counts.batchedHttpRequests++;
      counts.largestBatch = Math.max(counts.largestBatch, calls.length);
      for (const c of calls) counts.byMethod[c.method as string] = (counts.byMethod[c.method as string] ?? 0) + 1;
      const answer = await fetch(upstream, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(parsed) });
      const text = await answer.text();
      if (answer.status === 429 || /"code"\s*:\s*-32005/.test(text)) counts.rateLimitedAnswers++;
      if (answer.status !== 200 || /"error"\s*:/.test(text)) counts.errorAnswers++;
      res.writeHead(answer.status, { "content-type": "application/json" }).end(text);
    } catch {
      if (!res.headersSent) res.writeHead(502);
      res.end();
    }
  });
});
await new Promise<void>((ok) => server.listen(0, "127.0.0.1", () => ok()));
const relay = `http://127.0.0.1:${(server.address() as { port: number }).port}${path}`;
const started = Date.now();
const tsx = pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href;
const child = spawn(process.execPath, ["--import", tsx, "src/snapshot.ts", ...toolArgs], { cwd, env: { ...process.env, ARC_RPC_URL: relay }, stdio: "inherit" });
const code: number = await new Promise((ok) => child.on("exit", (c) => ok(c ?? 1)));
counts.seconds = Math.round((Date.now() - started) / 1000);
server.close();
writeFileSync(countsPath, JSON.stringify(counts, null, 2) + "\n");
console.log(`count-rpc: ${counts.httpRequests} HTTP requests, ${counts.jsonRpcCalls} JSON-RPC calls, ${counts.rateLimitedAnswers} rate-limited answers, ${counts.seconds} s (${countsPath})`);
process.exit(code);
