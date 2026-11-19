/**
 * M1.10, R9-12: the production build carries only the VITE_* variables the page names (src/config.ts `buildEnv`), never the whole
 * environment. A dummy VITE_UNUSED_SECRET is put in the build's environment; no file in dist/ may contain it.
 */
import { mkdtempSync, readdirSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { expect, test } from "vitest";

const root = resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : [join(dir, f)]));

test("R9-12: a VITE_ variable the page doesn't name never reaches the built page", async () => {
  const secret = `unused-secret-${Date.now().toString(36)}-c41d`;
  const had = process.env.VITE_UNUSED_SECRET;
  process.env.VITE_UNUSED_SECRET = secret;
  try {
    const outDir = mkdtempSync(join(tmpdir(), "migrate-web-env-"));
    await build({ root, configFile: join(root, "vite.config.ts"), mode: "production", logLevel: "silent", build: { outDir, emptyOutDir: true } });
    const out = files(outDir);
    expect(out.some((f) => f.endsWith(".js"))).toBe(true);
    for (const f of out) {
      const text = readFileSync(f, "latin1");
      expect(text.includes(secret), `${f} contains VITE_UNUSED_SECRET`).toBe(false);
      expect(text.includes("VITE_UNUSED_SECRET"), `${f} names VITE_UNUSED_SECRET`).toBe(false);
    }
  } finally {
    if (had === undefined) delete process.env.VITE_UNUSED_SECRET;
    else process.env.VITE_UNUSED_SECRET = had;
  }
}, 180_000);
