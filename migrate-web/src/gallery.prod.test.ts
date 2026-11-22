/**
 * The state gallery (src/demo/gallery/) is dev only, guarded like the demo (vite.config.ts, demoGuard; src/demo.prod.test.ts): a
 * production build that reaches it fails, the page's own code has no way to it, and the built page holds none of it.
 */
import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { expect, test } from "vitest";
import { isDemoModule } from "../vite.config";

const root = resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
const configFile = join(root, "vite.config.ts");
// Spelled in two parts so this test file never carries the marker itself.
const MARKER = ["ARGUS-MIGRATE-DEMO-ONLY", "a91f3c"].join("-");

const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : [join(dir, f)]));
const probeBuild = (dir: string, input: string) => build({ root, configFile, mode: "production", logLevel: "silent", build: { outDir: join(dir, "out"), emptyOutDir: true, rollupOptions: { input } } });

test("the gallery's modules are demo modules, in any letter case", () => {
  for (const f of ["src/demo/gallery/Gallery.tsx", "src/demo/gallery/fixtures.ts", "src/Demo/Gallery/fixtures.ts", "demo/shoot-gallery.ts"]) expect(isDemoModule(join(root, f)), f).toBe(true);
});

test("a build that reaches the gallery fails, by the page or by its fixtures alone", async () => {
  for (const [file, name] of [
    ["src/demo/gallery/Gallery.tsx", "mountGallery"],
    ["src/demo/gallery/fixtures.ts", "GALLERY_IDS"],
  ]) {
    const dir = mkdtempSync(join(tmpdir(), "migrate-web-gallery-"));
    const probe = join(dir, "probe.ts");
    writeFileSync(probe, `import { ${name} } from ${JSON.stringify(join(root, file))};\nconsole.log(${name});\n`);
    await expect(probeBuild(dir, probe), file).rejects.toThrow(/demo code reached a production build: .*src\/demo\/gallery\//);
  }
}, 180_000);

test("a build that reaches the gallery through a dynamic import fails too (how the demo entry loads it)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "migrate-web-gallery-"));
  const probe = join(dir, "probe.ts");
  writeFileSync(probe, `if (location.pathname.startsWith("/gallery")) void import(${JSON.stringify(join(root, "src/demo/gallery/Gallery.tsx"))}).then((g) => g.mountGallery(document.body, "/gallery"));\n`);
  await expect(probeBuild(dir, probe)).rejects.toThrow(/demo code reached a production build/);
}, 180_000);

test("nothing outside src/demo/ imports the gallery or names its route", () => {
  const own = files(join(root, "src")).filter((f) => /\.(ts|tsx|css|html)$/.test(f) && !isDemoModule(f) && !f.endsWith(".test.ts"));
  expect(own.length).toBeGreaterThan(40);
  for (const f of [...own, join(root, "index.html")]) {
    const text = readFileSync(f, "utf8");
    expect(text, f).not.toMatch(/demo\/gallery|\/gallery|mountGallery|fixtureOf/);
  }
});

test("the production build holds nothing of the gallery", async () => {
  const outDir = mkdtempSync(join(tmpdir(), "migrate-web-prod-"));
  await build({ root, configFile, mode: "production", logLevel: "silent", build: { outDir, emptyOutDir: true } });
  const out = files(outDir);
  expect(out.some((f) => f.endsWith(".js"))).toBe(true);
  for (const f of out) {
    const text = readFileSync(f, "latin1");
    expect(text, f).not.toContain(MARKER);
    expect(text, f).not.toMatch(/State gallery|data-gallery|gallery-list|gallery-index|Fixtures only|GALLERY|\/gallery|not drawn/i);
  }
}, 180_000);
