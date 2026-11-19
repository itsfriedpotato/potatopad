/**
 * Round 8 T13: the relay to the paid node must not outlive its proof, and every fork proof must exit. Everything here runs against
 * a loopback stand-in for the endpoint. No real RPC is used, and no fork starts: ARC_ANVIL is node itself, which refuses anvil's
 * flags at once, so each proof fails fast and must still stop its relay and exit.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { isRunning, TSX_NODE } from "./children.js";
import { startRelayProcess } from "./relay-process.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const ARTIFACT = resolve(root, "../../contracts-migrate/out/ArgusMigration.sol/ArgusMigration.json");

/** The stand-in for the paid endpoint. Answers two reads, and records every method that reached it. */
function standIn(): Promise<{ url: string; seen: string[]; close: () => void }> {
  const seen: string[] = [];
  const server: Server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      const call = JSON.parse(body) as { id: number; method: string };
      seen.push(call.method);
      const result = call.method === "eth_chainId" ? "0x13b2" : call.method === "eth_blockNumber" ? "0x1" : null;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: call.id, result }));
    });
  });
  return new Promise((ok) =>
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      ok({ url: `http://127.0.0.1:${port}/standin-${process.pid}`, seen, close: () => (server.close(), server.closeAllConnections()) });
    }),
  );
}

const rpc = (url: string, method: string) => fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: [] }) });

async function goneWithin(pid: number, ms: number): Promise<boolean> {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (!isRunning(pid)) return true;
  return !isRunning(pid);
}

test("T13: the relay forwards reads only, and after stop() its process is gone and its port refuses", async () => {
  const up = await standIn();
  const relay = await startRelayProcess(up.url);
  try {
    try {
      assert.ok(isRunning(relay.pid), "the relay isn't running");
      const read = await rpc(relay.url, "eth_chainId");
      assert.equal(((await read.json()) as { result: string }).result, "0x13b2", "the endpoint, passed on stdin, didn't reach the relay");
      assert.equal((await rpc(relay.url, "eth_sendRawTransaction")).status, 403, "a write passed the relay");
      assert.deepEqual(up.seen, ["eth_chainId"]);
    } finally {
      await relay.stop();
    }
    assert.equal(isRunning(relay.pid), false, "the relay's process outlived stop()");
    // The pid is the one the parent knows. Under npx that was the wrapper, so the port is the check that sees the relay itself.
    await assert.rejects(rpc(relay.url, "eth_chainId"), "the relay's port still answers after stop()");
    await relay.stop(); // twice is fine
  } finally {
    up.close();
  }
});

test("T13: the relay exits by itself when its parent dies without stopping it", async () => {
  const up = await standIn();
  const parent = spawn(process.execPath, [...TSX_NODE, join(here, "relay-parent.fixture.ts")], { cwd: root, env: { ...process.env, ARC_RPC_URL: up.url }, stdio: ["ignore", "pipe", "ignore"] });
  const pid = await new Promise<number>((ok, no) => {
    let text = "";
    parent.stdout!.on("data", (d) => {
      text += d;
      const m = /relay pid (\d+)/.exec(text);
      if (m) ok(Number(m[1]));
    });
    parent.once("exit", (code) => no(new Error(`the parent exited ${code} before its relay started`)));
  });
  try {
    assert.ok(isRunning(pid), "the relay isn't running");
    parent.kill("SIGKILL");
    // On POSIX only the lifeline does this. On Windows libuv's job object also ends a child with its parent, so there it holds either way.
    assert.ok(await goneWithin(pid, 15_000), "the relay outlived a parent that was killed outright");
  } finally {
    up.close();
  }
});

/** Every script that starts the relay. measure-z3 is a measurement, not a proof, and starts it the same way. */
/** HH1: measure-z3 takes a required --fee-bps (no default); without one it refuses before it forks. */
const SCRIPT_ARGS: Record<string, string[]> = { "measure-z3": ["--fee-bps", "250"] };
const FORK_SCRIPTS = ["prove-own-launch", "prove-sell-floor", "prove-late-quote", "measure-z3", "prove-fee", "prove-check-launch", "prove-bundle-sell", "prove-audit-fixes"];

test("T13: every fork proof exits, with no relay left, when its fork can't start", { skip: !existsSync(ARTIFACT) && "needs `forge build` in contracts-migrate, as the proofs do", timeout: 240_000 }, async () => {
  const up = await standIn();
  const runs = FORK_SCRIPTS.map(
    (script) =>
      new Promise<{ script: string; code: number | null; out: string }>((ok) => {
        const child = spawn(process.execPath, [...TSX_NODE, join(here, `${script}.ts`), ...(SCRIPT_ARGS[script] ?? [])], { cwd: root, env: { ...process.env, ARC_RPC_URL: up.url, ARC_ANVIL: process.execPath }, stdio: ["ignore", "pipe", "pipe"] });
        let out = "";
        child.stdout!.on("data", (d) => (out += d));
        child.stderr!.on("data", (d) => (out += d));
        const timer = setTimeout(() => child.kill("SIGKILL"), 120_000);
        child.once("exit", (code) => {
          clearTimeout(timer);
          ok({ script, code, out });
        });
      }),
  );
  try {
    for (const { script, code, out } of await Promise.all(runs)) {
      assert.equal(code, 1, `${script} didn't exit by itself with 1 (got ${code}):\n${out}`);
      const m = /read-only relay: process (\d+)/.exec(out);
      assert.ok(m, `${script} never started its relay, so this proves nothing about it:\n${out}`);
      assert.equal(isRunning(Number(m[1])), false, `${script} exited and left its relay running`);
      assert.ok(/arc-anvil exited/.test(out), `${script} failed for another reason:\n${out}`);
      assert.ok(!out.includes(up.url), `${script} printed the endpoint`);
    }
  } finally {
    up.close();
  }
});
