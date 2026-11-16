import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const here = fileURLToPath(new URL(".", import.meta.url));
const tools = fileURLToPath(new URL("../tools/migrate-checks/src", import.meta.url));
const contracts = fileURLToPath(new URL("../contracts-migrate/out", import.meta.url));

// The page imports the tools' own modules (PRD v1.9 DD5: import them, do not copy them). They live outside this folder and
// import "viem" themselves, so viem is deduped to this package's copy: one viem, one set of types and classes.
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { "@tools": tools, "@contracts-out": contracts },
    dedupe: ["viem"],
  },
  server: { fs: { allow: [here, tools, contracts] }, host: "127.0.0.1" },
  preview: { host: "127.0.0.1" },
  build: { sourcemap: false, target: "es2022" },
});
