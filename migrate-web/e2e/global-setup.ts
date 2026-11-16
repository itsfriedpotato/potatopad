/**
 * Starts the fork fixture (e2e/fixture.ts) and one Vite dev server per scenario, each built with that scenario's migration address
 * in its environment, as a deployment would be. Ports are free ones, printed. Teardown stops them all.
 */
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
export const STATE_DIR = join(here, ".state");
export const STATE = join(STATE_DIR, "state.json");
export const SERVERS = join(STATE_DIR, "servers.json");
/** The two modules read on the live owner Safe (M1.8 Step 3). The team view flags anything else. */
export const STATED_MODULES = "0xb4f1f596EBa7014634dE2CD2581175D46f28204b,0x09F375Ce35614bF91cA89541a3FebBDd4209d7Ca";

const freePort = () =>
  new Promise<number>((done, fail) => {
    const s = createServer();
    s.once("error", fail);
    s.listen(0, "127.0.0.1", () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => done(p));
    });
  });

export default async function globalSetup() {
  mkdirSync(STATE_DIR, { recursive: true });
  const fixture = spawn(process.execPath, ["--import", "tsx", join(here, "fixture.ts"), STATE], { cwd: root, stdio: ["pipe", "pipe", "pipe"], env: process.env });
  const pids: number[] = [fixture.pid!];
  await new Promise<void>((done, fail) => {
    let out = "";
    const timer = setTimeout(() => fail(new Error("the fixture didn't get ready in 30 minutes")), 30 * 60_000);
    const onData = (d: Buffer) => {
      const text = d.toString();
      out += text;
      process.stdout.write(text.replace(/https?:\/\/(?!127\.0\.0\.1)\S+/g, "<url>"));
      if (out.includes("READY ")) {
        clearTimeout(timer);
        done();
      }
    };
    fixture.stdout!.on("data", onData);
    fixture.stderr!.on("data", onData);
    fixture.once("exit", (code) => {
      clearTimeout(timer);
      fail(new Error(`the fixture exited ${code} before it was ready`));
    });
  });
  // Keep the fixture's stdin open: it stops when that pipe closes (teardown, or this process dying).
  (globalThis as { __fixture?: unknown }).__fixture = fixture;
  const state = JSON.parse(readFileSync(STATE, "utf8"));
  const servers: Record<string, string> = {};
  for (const sc of state.scenarios) {
    const port = await freePort();
    const env = { ...process.env, VITE_ARC_RPC_URL: state.rpcUrl, VITE_MIGRATION_ADDRESS: sc.migration, VITE_MIGRATION_DEPLOY_TX: sc.deployTx, VITE_SNAPSHOT_URL: "/snapshot/proofs.json", VITE_LATE_RANGE_TEXT: "about 0.4% to 3.9% of the on-time rate per KAIRO (E2E FIXTURE TEXT, not a measurement)", VITE_CARRY_OVER_TEXT: "the USDC that carries over (E2E FIXTURE TEXT, not a measurement)", VITE_ALLOWED_MODULES: sc.name === "open" ? "" : STATED_MODULES };
    const vite = spawn(process.execPath, [join(root, "node_modules/vite/bin/vite.js"), "--port", String(port), "--strictPort", "--host", "127.0.0.1"], { cwd: root, env, stdio: "ignore" });
    pids.push(vite.pid!);
    servers[sc.name] = `http://127.0.0.1:${port}`;
    console.log(`vite for ${sc.name} on 127.0.0.1:${port}`);
  }
  for (const url of Object.values(servers)) {
    for (let i = 0; ; i++) {
      try {
        if ((await fetch(url)).ok) break;
      } catch {
        // not up yet
      }
      if (i > 300) throw new Error(`vite at ${url} didn't start`);
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  writeFileSync(SERVERS, JSON.stringify({ servers, pids }, null, 2));
  return async () => {
    for (const pid of pids.slice(1)) {
      try {
        process.kill(pid, "SIGTERM");
      } catch {
        // gone
      }
    }
    fixture.stdin!.end();
    fixture.kill("SIGTERM");
    await new Promise((r) => fixture.once("exit", r));
  };
}
