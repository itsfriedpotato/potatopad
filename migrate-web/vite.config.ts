import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const here = fileURLToPath(new URL(".", import.meta.url));
const tools = fileURLToPath(new URL("../tools/migrate-checks/src", import.meta.url));
const contracts = fileURLToPath(new URL("../contracts-migrate/out", import.meta.url));
// M1.10, R9-27: everything demo or test-only: src/demo/ (the demo wallet and entry), demo/ (the demo launcher and scenarios) and e2e/
// (the fork kit, the fixture, the test wallet). None of it may reach a production build.
const demoDirs = ["./src/demo/", "./demo/", "./e2e/"].map((d) => fileURLToPath(new URL(d, import.meta.url)));
const DEMO_MARKER = /ARGUS-MIGRATE-DEMO-ONLY-a91f3c/;

/**
 * M1.9 (EE2): demo code can never reach a production build.
 * - `vite build --mode demo` is refused outright: the demo is only ever served by the dev server (`npm run demo`).
 * - Any build that loads a module from src/demo/, demo/ or e2e/ fails, naming the module (M1.10, R9-27: demo/ and e2e/ added).
 * - Any output chunk or asset containing the demo marker (src/demo/marker.ts) fails the build.
 * src/demo.prod.test.ts proves all three.
 */
/**
 * M1.10, R9-31: is `path` one of `dirs` or inside one? Separators are normalised and both sides are always lower-cased, on every
 * platform: a case-insensitive file system (macOS, Windows, or a case-insensitive Linux mount) would otherwise let `src/Demo/x.ts`
 * load the demo while missing the check. Folding on a case-sensitive file system too only ever refuses more.
 */
export function underAnyDir(path: string, dirs: readonly string[]): boolean {
  const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  const p = norm(path);
  if (p === "") return false;
  return dirs.some((d) => {
    const dir = norm(d);
    return p === dir || p.startsWith(`${dir}/`);
  });
}

/**
 * Page audit M1.9 round 1, M-1: is this module id inside a demo or test folder (src/demo/, demo/, e2e/)? Compared by real path
 * (symlinks resolved), with any ?query dropped, and always case-folded (R9-31), so `src/Demo/wallet.ts` can't slip past anywhere.
 */
export function isDemoModule(id: string): boolean {
  const real = (p: string) => {
    try {
      return realpathSync.native(p);
    } catch {
      return p; // not a file (a virtual id): compare the path as given
    }
  };
  const path = id.replace(/^\0/, "").split("?")[0];
  return underAnyDir(real(path), demoDirs.map((d) => real(d.replace(/\/$/, ""))));
}

/**
 * `worker`: the instance Vite runs inside a Web Worker's own sub-build (page audit M1.9 round 2, M-1). Worker plugins only run when a
 * build bundles a worker, so that instance always guards.
 */
export function demoGuard(o: { worker?: boolean } = {}): Plugin {
  let building = o.worker === true;
  const refuse = (ctx: { error: (m: string) => never }, what: string): never => ctx.error(`demoGuard: demo code reached a production build: ${what}`);
  return {
    name: "argus-migrate-demo-guard",
    enforce: "pre",
    config(_config, env) {
      building = o.worker === true || env.command === "build";
      if (env.command === "build" && env.mode.toLowerCase() === "demo") throw new Error("demoGuard: the demo is never built. Run it with npm run demo; build production with npm run build.");
    },
    async resolveId(source, importer, options) {
      if (!building) return null;
      const r = await this.resolve(source, importer, { ...options, skipSelf: true });
      if (r && isDemoModule(r.id)) refuse(this, r.id);
      return null;
    },
    load(id) {
      if (building && isDemoModule(id)) refuse(this, id);
      return null;
    },
    generateBundle(_options, bundle) {
      for (const [name, item] of Object.entries(bundle)) {
        const text = item.type === "chunk" ? item.code : typeof item.source === "string" ? item.source : Buffer.from(item.source).toString("latin1");
        if (DEMO_MARKER.test(text)) refuse(this, `${name} contains the demo marker`);
        // Page audit M1.9 round 2: whatever path brought it in (a worker, a CSS @import or url(), new URL(…, import.meta.url)), a chunk
        // built from a demo module, or an asset copied from one, refuses the build.
        const sources = item.type === "chunk" ? item.moduleIds : [...((item as { originalFileNames?: string[] }).originalFileNames ?? [])];
        const demo = sources.find((m) => isDemoModule(m.startsWith("/") ? m : join(here, m)));
        if (demo) refuse(this, `${name} was built from ${demo}`);
      }
    },
  };
}

/** `npm run demo` only (vite --mode demo, dev server): the demo entry instead of the production one, and the scenario's proofs.json. */
function demoServe(): Plugin {
  return {
    name: "argus-migrate-demo-serve",
    apply: (_config, env) => env.command === "serve" && env.mode === "demo",
    transformIndexHtml(html) {
      return html.replace('src="/src/main.tsx"', 'src="/src/demo/main.tsx"').replace("<title>Argus Migrate</title>", "<title>DEMO · Argus Migrate</title>");
    },
    configureServer(server) {
      server.middlewares.use("/snapshot/proofs.json", (_req, res) => {
        const file = process.env.DEMO_SNAPSHOT_FILE;
        if (!file) {
          res.statusCode = 404;
          res.end();
          return;
        }
        res.setHeader("content-type", "application/json");
        res.end(readFileSync(file));
      });
      // HH3: the scenario's checkpoint files, beside proofs.json (DEMO_CHECKPOINT_FILES is a JSON list of paths, by root index).
      server.middlewares.use((req, res, next) => {
        const m = /^\/snapshot\/checkpoint-(\d+)\.json$/.exec(req.url ?? "");
        if (!m) return next();
        const files = JSON.parse(process.env.DEMO_CHECKPOINT_FILES || "[]") as string[];
        const file = files[Number(m[1])];
        if (!file) {
          res.statusCode = 404;
          res.end();
          return;
        }
        res.setHeader("content-type", "application/json");
        res.end(readFileSync(file));
      });
    },
  };
}

// The page imports the tools' own modules (PRD v1.9 DD5: import them, do not copy them). They live outside this folder and
// import "viem" themselves, so viem is deduped to this package's copy: one viem, one set of types and classes.
export default defineConfig({
  plugins: [demoGuard(), demoServe(), react()],
  // Page audit M1.9 round 2, M-1: a Web Worker is bundled in its own sub-build, which runs only these plugins.
  worker: { plugins: () => [demoGuard({ worker: true })] },
  resolve: {
    alias: { "@tools": tools, "@contracts-out": contracts },
    dedupe: ["viem"],
  },
  server: { fs: { allow: [here, tools, contracts] }, host: "127.0.0.1" },
  preview: { host: "127.0.0.1" },
  // Page audit M1.9 round 3, L-1: a demo file is never inlined as a data: URL, so it is emitted as an asset and demoGuard sees it.
  build: { sourcemap: false, target: "es2022", assetsInlineLimit: (file: string) => (isDemoModule(file) ? false : undefined) },
  // M1.9: e2e and the demo start one dev server per scenario at once. Each gets its own dependency cache (MIGRATE_WEB_CACHE_DIR,
  // set by e2e/servers.ts; no VITE_ prefix, so it never reaches the page), so they don't race on one node_modules/.vite.
  ...(process.env.MIGRATE_WEB_CACHE_DIR ? { cacheDir: process.env.MIGRATE_WEB_CACHE_DIR } : {}),
});
