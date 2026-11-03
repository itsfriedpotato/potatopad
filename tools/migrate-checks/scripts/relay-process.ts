/**
 * The read-only relay as its own process. The proofs run the tools with spawnSync, which blocks their event loop, so a relay in
 * the proof's own process would deadlock the fork behind it. Prints its loopback URL on stdout. The parent passes the endpoint
 * in the environment and kills this when it stops.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { startRelay } from "../src/rpc-relay.js";

const self = fileURLToPath(import.meta.url);

/** Starts the process and waits for its URL. Never puts the endpoint in argv. */
export function startRelayProcess(upstream: string): Promise<{ url: string; stop: () => void }> {
  return new Promise((ok, no) => {
    const child: ChildProcess = spawn("npx", ["tsx", self, "--serve"], { cwd: resolve(dirname(self), ".."), env: { ...process.env, ARC_RPC_URL: upstream }, stdio: ["ignore", "pipe", "ignore"], detached: false });
    let text = "";
    child.stdout!.on("data", (d) => {
      text += d;
      const line = text.split("\n")[0];
      if (text.includes("\n") && line.startsWith("http://127.0.0.1:")) ok({ url: line, stop: () => child.kill() });
    });
    child.once("error", no);
    child.once("exit", (code) => no(new Error(`the relay exited ${code}`)));
  });
}

if (process.argv.includes("--serve")) {
  const upstream = process.env.ARC_RPC_URL;
  if (!upstream) process.exit(1);
  const { url } = await startRelay(upstream);
  console.log(url);
}
