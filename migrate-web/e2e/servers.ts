/**
 * Starting the fork fixture and the Vite dev servers (M1.9: moved here from e2e/global-setup.ts, unchanged, so the e2e suite and
 * `npm run demo` share it). Ports are free ones.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
export const ROOT = resolve(here, "..");

export const freePort = () =>
  new Promise<number>((done, fail) => {
    const s = createServer();
    s.once("error", fail);
    s.listen(0, "127.0.0.1", () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => done(p));
    });
  });

/** Starts e2e/fixture.ts and resolves once it prints READY. Its stdin stays open: it stops when that pipe closes. */
export async function startFixture(statePath: string, args: string[] = [], o: { quiet?: boolean } = {}): Promise<ChildProcess> {
  const fixture = spawn(process.execPath, ["--import", "tsx", join(here, "fixture.ts"), statePath, ...args], { cwd: ROOT, stdio: ["pipe", "pipe", "pipe"], env: process.env });
  await new Promise<void>((done, fail) => {
    let out = "";
    const timer = setTimeout(() => fail(new Error("the fixture didn't get ready in 30 minutes")), 30 * 60_000);
    const onData = (d: Buffer) => {
      const text = d.toString();
      out += text;
      if (!o.quiet) process.stdout.write(text.replace(/https?:\/\/(?!127\.0\.0\.1)\S+/g, "<url>"));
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
  return fixture;
}

/** One Vite dev server on a free port, with `env` as its build-time environment. */
export async function startVite(env: NodeJS.ProcessEnv, o: { mode?: string; port?: number } = {}): Promise<{ url: string; child: ChildProcess }> {
  const port = o.port ?? (await freePort());
  // One dependency cache per server (vite.config.ts reads MIGRATE_WEB_CACHE_DIR): concurrent servers sharing node_modules/.vite can
  // serve a blank page on a cold cache (M1.8b's first e2e run).
  const cacheDir = join(ROOT, "node_modules/.vite-servers", String(port));
  const child = spawn(process.execPath, [join(ROOT, "node_modules/vite/bin/vite.js"), "--port", String(port), "--strictPort", "--host", "127.0.0.1", ...(o.mode ? ["--mode", o.mode] : [])], { cwd: ROOT, env: { ...env, MIGRATE_WEB_CACHE_DIR: cacheDir }, stdio: "ignore" });
  return { url: `http://127.0.0.1:${port}`, child };
}

export async function waitUp(url: string) {
  for (let i = 0; ; i++) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      // not up yet
    }
    if (i > 300) throw new Error(`vite at ${url} didn't start`);
    await new Promise((r) => setTimeout(r, 200));
  }
}
