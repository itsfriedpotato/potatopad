/**
 * A local relay that forwards reads to ARC_RPC_URL, so a child anvil only ever sees a loopback address. Provider URLs carry
 * API keys, and anything in argv is visible to `ps`. Only reads pass. The path is random, which stops a web page borrowing the
 * endpoint during a run. It doesn't stop a local process: the path is in anvil's argv, and it only forwards reads.
 */
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import { createServer as createNetServer } from "node:net";

/** Reads a fork needs. Nothing that writes reaches the real endpoint, whoever asks. */
export const relayAllows = (method: unknown) =>
  typeof method === "string" && (method.startsWith("eth_get") || ["eth_chainId", "eth_blockNumber", "eth_call", "eth_gasPrice", "eth_feeHistory", "eth_maxPriorityFeePerGas", "net_version", "web3_clientVersion"].includes(method));

export const freePort = () =>
  new Promise<number>((ok, no) => {
    const s = createNetServer();
    s.once("error", no);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number };
      s.close(() => ok(port));
    });
  });

export async function startRelay(url: string): Promise<{ url: string; server: Server }> {
  const port = await freePort();
  const path = `/${randomUUID()}`;
  const server = createServer((req, res) => {
    const refuse = (status: number) => {
      if (!res.headersSent) res.writeHead(status);
      res.end();
    };
    if (req.method !== "POST" || req.url !== path) return refuse(403);
    const chunks: Buffer[] = [];
    req.on("error", () => refuse(400));
    req.on("data", (c) => chunks.push(c));
    req.on("end", async () => {
      try {
        const body = Buffer.concat(chunks);
        const parsed: unknown = JSON.parse(body.toString("utf8"));
        const calls = (Array.isArray(parsed) ? parsed : [parsed]) as Array<{ method?: unknown }>;
        if (!calls.every((c) => relayAllows(c?.method))) return refuse(403);
        // Re-serialized: forwarding the raw body would let a duplicate or differently cased key hide a write from the check above.
        const upstream = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(parsed) });
        const answer = Buffer.from(await upstream.arrayBuffer());
        if (!res.headersSent) res.writeHead(upstream.status, { "content-type": "application/json" });
        res.end(answer);
      } catch {
        refuse(502);
      }
    });
  });
  server.listen(port, "127.0.0.1");
  return { url: `http://127.0.0.1:${port}${path}`, server };
}

/** The environment for a child that has no business knowing the endpoint. */
export function scrubbedEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  delete env.ARC_RPC_URL;
  return env;
}
