/**
 * The read-only relay as its own process. The proofs run the tools with spawnSync, which blocks their event loop, so a relay in
 * the proof's own process would deadlock the fork behind it. Prints its loopback URL on stdout.
 *
 * Round 8 T13. It used to start through `npx tsx` with the endpoint in its environment, and stop() killed npx only: the relay
 * outlived the proof, unowned, and the proof never exited. Now:
 *  - the child is node itself with the tsx loader (children.ts), so a signal reaches the relay's own pid;
 *  - the endpoint goes to it on stdin, never in its argv or its environment;
 *  - stdin stays open as a lifeline. However the parent ends, even SIGKILL, the pipe closes, and the relay exits by itself;
 *  - stop() resolves only once the relay has exited, and kills it outright if it lingers.
 */
import { spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { scrubbedEnv, startRelay } from "../src/rpc-relay.js";
import { stopChild, TSX_NODE } from "./children.js";

const self = fileURLToPath(import.meta.url);

export interface RelayProcess {
  url: string;
  pid: number;
  /** Resolves once the relay process has exited. Safe to call twice. */
  stop: () => Promise<void>;
}

/** Starts the process and waits for its URL. */
export function startRelayProcess(upstream: string): Promise<RelayProcess> {
  return new Promise((ok, no) => {
    const child = spawn(process.execPath, [...TSX_NODE, self, "--serve"], { cwd: resolve(dirname(self), ".."), env: scrubbedEnv(), stdio: ["pipe", "pipe", "ignore"] });
    const stop = async () => {
      child.stdin?.destroy();
      await stopChild(child);
      child.stdout?.destroy();
    };
    let text = "";
    child.stdout!.setEncoding("utf8");
    child.stdout!.on("data", (d: string) => {
      text += d;
      const line = text.split("\n")[0].trim();
      if (text.includes("\n") && line.startsWith("http://127.0.0.1:")) ok({ url: line, pid: child.pid!, stop });
    });
    child.once("error", no);
    child.once("exit", (code, signal) => no(new Error(`the relay exited ${code ?? signal} before it served`)));
    child.stdin!.on("error", () => undefined); // the relay already gone: its exit says so
    child.stdin!.write(`${upstream}\n`);
  });
}

if (process.argv.includes("--serve")) {
  // The lifeline. The parent holds the other end of stdin; whenever that closes, for any reason, this process ends.
  const leave = () => process.exit(0);
  process.stdin.on("end", leave);
  process.stdin.on("close", leave);
  process.stdin.on("error", leave);
  process.stdin.setEncoding("utf8");
  let first = "";
  let started = false;
  process.stdin.on("data", (d: string) => {
    if (started) return;
    first += d;
    const newline = first.indexOf("\n");
    if (newline < 0) return;
    started = true;
    const upstream = first.slice(0, newline).trim();
    first = "";
    if (!upstream) process.exit(1);
    startRelay(upstream).then(
      ({ url }) => process.stdout.write(`${url}\n`),
      () => process.exit(1),
    );
  });
}
