import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const here = fileURLToPath(new URL(".", import.meta.url));
const tools = fileURLToPath(new URL("../tools/migrate-checks/src", import.meta.url));
const contracts = fileURLToPath(new URL("../contracts-migrate/out", import.meta.url));
const demoDir = fileURLToPath(new URL("./src/demo/", import.meta.url));
const DEMO_MARKER = /ARGUS-MIGRATE-DEMO-ONLY-a91f3c/;

/**
 * M1.9 (EE2): demo code can never reach a production build.
 * - `vite build --mode demo` is refused outright: the demo is only ever served by the dev server (`npm run demo`).
 * - Any build that loads a module from src/demo/ fails, naming the module.
 * - Any output chunk or asset containing the demo marker (src/demo/marker.ts) fails the build.
 * src/demo.prod.test.ts proves all three.
 */
export function demoGuard(): Plugin {
  let building = false;
  return {
    name: "argus-migrate-demo-guard",
    enforce: "pre",
    config(_config, env) {
      building = env.command === "build";
      if (building && env.mode === "demo") throw new Error("demoGuard: the demo is never built. Run it with npm run demo; build production with npm run build.");
    },
    load(id) {
      if (building && id.replace(/\\/g, "/").startsWith(demoDir.replace(/\\/g, "/"))) this.error(`demoGuard: demo code reached a production build: ${id}`);
      return null;
    },
    generateBundle(_options, bundle) {
      for (const [name, item] of Object.entries(bundle)) {
        const text = item.type === "chunk" ? item.code : typeof item.source === "string" ? item.source : Buffer.from(item.source).toString("latin1");
        if (DEMO_MARKER.test(text)) this.error(`demoGuard: demo code reached a production build: ${name} contains the demo marker`);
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
    },
  };
}

// The page imports the tools' own modules (PRD v1.9 DD5: import them, do not copy them). They live outside this folder and
// import "viem" themselves, so viem is deduped to this package's copy: one viem, one set of types and classes.
export default defineConfig({
  plugins: [demoGuard(), demoServe(), react()],
  resolve: {
    alias: { "@tools": tools, "@contracts-out": contracts },
    dedupe: ["viem"],
  },
  server: { fs: { allow: [here, tools, contracts] }, host: "127.0.0.1" },
  preview: { host: "127.0.0.1" },
  build: { sourcemap: false, target: "es2022" },
});
