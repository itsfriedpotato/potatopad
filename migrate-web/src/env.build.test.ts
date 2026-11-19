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

test("HH1 page audit round 1, M-1: the build stamps VITE_FEE_BPS into index.html, where check:fee reads it", async () => {
  const had = process.env.VITE_FEE_BPS;
  process.env.VITE_FEE_BPS = "375";
  try {
    const outDir = mkdtempSync(join(tmpdir(), "migrate-web-fee-"));
    await build({ root, configFile: join(root, "vite.config.ts"), mode: "production", logLevel: "silent", build: { outDir, emptyOutDir: true } });
    const { builtFeeBps, checkPageFee } = await import("./lib/fee-check");
    const htmlText = readFileSync(join(outDir, "index.html"), "utf8");
    expect(builtFeeBps(htmlText)).toBe(375n);
    expect(() => checkPageFee(htmlText, JSON.stringify({ feeBps: 250, feeWallet: "0x00000000000000000000000000000000000fee01" }), "250")).toThrow(/PAGE_FEE_NOT_PLAN/);
  } finally {
    if (had === undefined) delete process.env.VITE_FEE_BPS;
    else process.env.VITE_FEE_BPS = had;
  }
}, 180_000);
