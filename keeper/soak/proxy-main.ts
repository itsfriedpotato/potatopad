/**
 * SOAK HARNESS ONLY. Runs the fault-injecting proxy (lib/proxy.ts) as its own process, so its CPU is
 * not charged to the keeper and the Docker runtime can run it next to anvil in the chain container.
 *
 *   node soak/proxy-main.ts --upstream http://127.0.0.1:A --port P --control-port C
 *
 * Control API on 127.0.0.1:C: GET /stats, POST /faults (JSON, merged), POST /release (held sends).
 */
import { createServer } from "node:http";
import { parseArgs } from "node:util";
import { RpcProxy } from "./lib/proxy.ts";
import type { Faults } from "./lib/proxy.ts";

const { values } = parseArgs({ options: { upstream: { type: "string" }, port: { type: "string" }, "control-port": { type: "string" }, host: { type: "string" } } });
const proxy = new RpcProxy(values.upstream ?? "");
await proxy.start(Number(values.port ?? 0));
const control = createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  if (req.method === "GET" && req.url === "/stats") {
    const hours = Object.fromEntries([...proxy.calls].map(([h, m]) => [h, Object.fromEntries(m)]));
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ started: proxy.started, faults: proxy.faults, hours, totals: proxy.totals(), injected: proxy.injected, bySelector: Object.fromEntries(proxy.bySelector), sends: proxy.sends.length, lastSendAt: proxy.sends.at(-1)?.at ?? null, held: proxy.injected.held }));
  } else if (req.method === "POST" && req.url === "/faults") {
    proxy.faults = { ...proxy.faults, ...(JSON.parse(Buffer.concat(chunks).toString() || "{}") as Partial<Faults>) };
    res.writeHead(200).end(JSON.stringify(proxy.faults));
  } else if (req.method === "POST" && req.url === "/release") {
    proxy.releaseHeld();
    res.writeHead(200).end("{}");
  } else res.writeHead(404).end();
});
// The control port binds loopback by default; the Docker chain container publishes it to the host's loopback only.
await new Promise<void>(r => control.listen(Number(values["control-port"] ?? 0), values.host ?? "127.0.0.1", r));
const a = control.address();
process.stdout.write(JSON.stringify({ proxy: proxy.port, control: typeof a === "object" && a ? a.port : 0 }) + "\n");
const stop = async () => { await proxy.stop(); control.close(); process.exit(0); };
process.once("SIGTERM", stop);
process.once("SIGINT", stop);
