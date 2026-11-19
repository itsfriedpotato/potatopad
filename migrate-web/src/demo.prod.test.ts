/**
 * M1.9 (EE2): the demo can never reach a production build. Builds the real production bundle and checks that no demo code is in it,
 * then proves the guard (vite.config.ts, demoGuard) fails a build that reaches src/demo/, one that carries the demo marker, and any
 * `--mode demo` build.
 */
import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { expect, test } from "vitest";
import { isDemoModule, underAnyDir } from "../vite.config";

const root = resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
const configFile = join(root, "vite.config.ts");
// Spelled in two parts so this test file never carries the marker itself.
const MARKER = ["ARGUS-MIGRATE-DEMO-ONLY", "a91f3c"].join("-");

const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : [join(dir, f)]));

test("the production build succeeds and contains no demo code", async () => {
  const outDir = mkdtempSync(join(tmpdir(), "migrate-web-prod-"));
  await build({ root, configFile, mode: "production", logLevel: "silent", build: { outDir, emptyOutDir: true } });
  const out = files(outDir);
  expect(out.some((f) => f.endsWith(".js"))).toBe(true);
  for (const f of out) {
    const text = readFileSync(f, "latin1");
    expect(text, f).not.toContain(MARKER);
    expect(text, f).not.toMatch(/a local copy of Arc|isArgusMigrateDemo|anvil_setBalance|src\/demo\//);
  }
}, 180_000);

test("a build that imports anything from src/demo/ fails", async () => {
  const dir = mkdtempSync(join(tmpdir(), "migrate-web-probe-"));
  const probe = join(dir, "probe.ts");
  writeFileSync(probe, `import { DEMO_MARKER } from ${JSON.stringify(join(root, "src/demo/marker.ts"))};\nconsole.log(DEMO_MARKER);\n`);
  await expect(build({ root, configFile, mode: "production", logLevel: "silent", build: { outDir: join(dir, "out"), emptyOutDir: true, rollupOptions: { input: probe } } })).rejects.toThrow(/demo code reached a production build: .*src\/demo\/marker\.ts/);
}, 180_000);

test("page audit M1.9 round 1, M-1, and M1.10 R9-31: a build that reaches src/demo/ through a path in another letter case fails, on every file system", async () => {
  const dir = mkdtempSync(join(tmpdir(), "migrate-web-probe-"));
  const probe = join(dir, "probe.ts");
  const miscased = join(root, "src/Demo/wallet.ts");
  const real = join(root, "src/demo/wallet.ts");
  // One helper only, so the marker is tree-shaken away and only the path check can catch it. On a case-sensitive file system the
  // miscased file doesn't exist, so this probe's own resolver serves it there (it runs after demoGuard): the guard must refuse it by
  // its path alone, whatever the file system does with case. Nothing is skipped on any platform.
  writeFileSync(probe, `import { loopbackRpc } from ${JSON.stringify(miscased)};\nconsole.log(loopbackRpc("http://127.0.0.1:1"));\n`);
  const serveMiscased = { name: "probe-serve-miscased", resolveId: (id: string) => (id === miscased ? miscased : null), load: (id: string) => (id === miscased ? readFileSync(real, "utf8") : null) };
  await expect(build({ root, configFile, mode: "production", logLevel: "silent", plugins: [serveMiscased], build: { outDir: join(dir, "out"), emptyOutDir: true, rollupOptions: { input: probe } } })).rejects.toThrow(/demo code reached a production build/i);
}, 180_000);

test("M1.10 R9-31: the path comparison folds case always, so it holds on a case-sensitive or case-insensitive file system alike", () => {
  const dirs = ["/w/migrate-web/src/demo", "/w/migrate-web/demo", "/w/migrate-web/e2e"];
  for (const p of ["/w/migrate-web/src/demo/wallet.ts", "/w/migrate-web/src/Demo/wallet.ts", "/W/Migrate-Web/SRC/DEMO/marker.ts", "/w/migrate-web/src/DEMO", "\\w\\migrate-web\\Src\\Demo\\x.ts", "/w/migrate-web/Demo/run.ts", "/w/migrate-web/E2E/helpers.ts", "/w/migrate-web/e2e"]) {
    expect(underAnyDir(p, dirs), p).toBe(true);
  }
  for (const p of ["/w/migrate-web/src/demolition.ts", "/w/migrate-web/src/views/Holder.tsx", "/w/migrate-web/demos/x.ts", "/w/migrate-web/e2e-other/x.ts", "/w/other/src/demo/wallet.ts", ""]) {
    expect(underAnyDir(p, dirs), p).toBe(false);
  }
  // The real guard, with the real folders, in another case: true whatever this machine's file system is.
  expect(isDemoModule(join(root, "SRC/DEMO/wallet.ts"))).toBe(true);
  expect(isDemoModule(join(root, "Demo/run.ts"))).toBe(true);
  expect(isDemoModule(join(root, "E2e/helpers.ts"))).toBe(true);
  expect(isDemoModule(join(root, "src/views/Holder.tsx"))).toBe(false);
  // R9-31 as found: the guard folded case only on darwin and win32. Run as if on Linux (a case-insensitive Linux mount is the bypass).
  const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
  try {
    Object.defineProperty(process, "platform", { value: "linux" });
    expect(isDemoModule(join(root, "src/Demo/not-a-file-r9-31.ts"))).toBe(true);
  } finally {
    Object.defineProperty(process, "platform", platform);
  }
});

test("M1.10 R9-27: a build that reaches the top-level e2e/ folder fails", async () => {
  const dir = mkdtempSync(join(tmpdir(), "migrate-web-probe-"));
  writeFileSync(join(dir, "probe.ts"), `import { buildTree } from ${JSON.stringify(join(root, "e2e/merkle.ts"))};\nconsole.log(buildTree);\n`);
  await expect(probeBuild(dir, join(dir, "probe.ts"))).rejects.toThrow(/demo code reached a production build: .*e2e\/merkle\.ts/);
}, 180_000);

test("M1.10 R9-27: a build that reaches the top-level demo/ folder fails", async () => {
  const dir = mkdtempSync(join(tmpdir(), "migrate-web-probe-"));
  writeFileSync(join(dir, "probe.ts"), `console.log(new URL(${JSON.stringify(join(root, "demo/scenarios.ts"))}, import.meta.url).href);\n`);
  await expect(probeBuild(dir, join(dir, "probe.ts"))).rejects.toThrow(/demo code reached a production build: .*demo\/scenarios\.ts/);
}, 180_000);

test("a build whose output carries the demo marker fails, wherever the code came from", async () => {
  const dir = mkdtempSync(join(tmpdir(), "migrate-web-probe-"));
  const probe = join(dir, "probe.ts");
  writeFileSync(probe, `console.log(${JSON.stringify(MARKER)});\n`);
  await expect(build({ root, configFile, mode: "production", logLevel: "silent", build: { outDir: join(dir, "out"), emptyOutDir: true, rollupOptions: { input: probe } } })).rejects.toThrow(/contains the demo marker/);
}, 180_000);

const probeBuild = (dir: string, input: string) => build({ root, configFile, mode: "production", logLevel: "silent", build: { outDir: join(dir, "out"), emptyOutDir: true, rollupOptions: { input } } });

test("page audit M1.9 round 2, M-1: demo code inside a Web Worker fails the build", async () => {
  const dir = mkdtempSync(join(tmpdir(), "migrate-web-probe-"));
  writeFileSync(join(dir, "wk.ts"), `import { loopbackRpc, chooseAccount } from ${JSON.stringify(join(root, "src/demo/wallet.ts"))};\nself.onmessage = (e) => { if (loopbackRpc(String(e.data))) chooseAccount("x"); };\n`);
  writeFileSync(join(dir, "probe.ts"), `new Worker(new URL("./wk.ts", import.meta.url), { type: "module" });\n`);
  await expect(probeBuild(dir, join(dir, "probe.ts"))).rejects.toThrow(/demo code reached a production build/i);
}, 180_000);

test("page audit M1.9 round 2, M-2: a CSS @import of the demo stylesheet fails the build", async () => {
  const dir = mkdtempSync(join(tmpdir(), "migrate-web-probe-"));
  writeFileSync(join(dir, "x.css"), `@import ${JSON.stringify(join(root, "src/demo/demo.css"))};\nbody { color: red; }\n`);
  writeFileSync(join(dir, "probe.ts"), `import "./x.css";\nconsole.log(1);\n`);
  await expect(probeBuild(dir, join(dir, "probe.ts"))).rejects.toThrow(/demo code reached a production build/i);
}, 180_000);

test("page audit M1.9 round 2, M-2: a demo file emitted as an asset (new URL) fails the build", async () => {
  const dir = mkdtempSync(join(tmpdir(), "migrate-web-probe-"));
  writeFileSync(join(dir, "probe.ts"), `console.log(new URL(${JSON.stringify(join(root, "src/demo/wallet.ts"))}, import.meta.url).href);\n`);
  await expect(probeBuild(dir, join(dir, "probe.ts"))).rejects.toThrow(/demo code reached a production build/i);
}, 180_000);

test("page audit M1.9 round 3, L-1: a demo file small enough to inline as a data: URL fails the build", async () => {
  for (const make of [
    (dir: string) => writeFileSync(join(dir, "probe.ts"), `console.log(new URL(${JSON.stringify(join(root, "src/demo/marker.ts"))}, import.meta.url).href);\n`),
    (dir: string) => {
      writeFileSync(join(dir, "x.css"), `body { background: url(${JSON.stringify(join(root, "src/demo/DemoBanner.tsx"))}); }\n`);
      writeFileSync(join(dir, "probe.ts"), `import "./x.css";\nconsole.log(1);\n`);
    },
  ]) {
    const dir = mkdtempSync(join(tmpdir(), "migrate-web-probe-"));
    make(dir);
    await expect(probeBuild(dir, join(dir, "probe.ts"))).rejects.toThrow(/demo code reached a production build/i);
  }
}, 180_000);

test("a --mode demo build is refused: the demo is only ever served by npm run demo", async () => {
  const dir = mkdtempSync(join(tmpdir(), "migrate-web-probe-"));
  await expect(build({ root, configFile, mode: "demo", logLevel: "silent", build: { outDir: join(dir, "out"), emptyOutDir: true } })).rejects.toThrow(/the demo is never built/);
}, 180_000);
