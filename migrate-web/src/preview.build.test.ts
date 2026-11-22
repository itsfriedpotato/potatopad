/**
 * The sample-data preview (`vite build --mode preview`, src/demo/preview/) is a build of its own. It holds the state gallery and the
 * preview strip, and none of the page that sends: no demo wallet, no engine, no wallet connector, no RPC call, no VITE_* value.
 * The production build holds nothing of the preview (also src/gallery.prod.test.ts and src/demo.prod.test.ts, unchanged).
 */
import { spawn } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { afterAll, beforeAll, expect, test } from "vitest";
import { isDemoModule, isPreviewModule } from "../vite.config";

const root = resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
const configFile = join(root, "vite.config.ts");
// Spelled in two parts so this test file never carries the marker itself.
const MARKER = ["ARGUS-MIGRATE-DEMO-ONLY", "a91f3c"].join("-");
const NOTICE = "Preview: sample data. Nothing here is live.";

const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : [join(dir, f)]));
const texts = (dir: string) => files(dir).map((f) => [relative(dir, f).replace(/\\/g, "/"), readFileSync(f, "latin1")] as const);

let out = "";
const SECRETS = { VITE_ARC_RPC_URL: "https://rpc.invalid/v1/preview-leak-key-7f3a", VITE_SNAPSHOT_URL: "https://files.invalid/preview-leak-proofs.json", VITE_USDC_MIGRATED: "424242424242", VITE_UNUSED_SECRET: "preview-leak-unused-91c2" };
const had: Record<string, string | undefined> = {};

beforeAll(async () => {
  // A build environment that holds page settings, one of them an endpoint with a key in it: none may reach the preview.
  for (const [k, v] of Object.entries(SECRETS)) {
    had[k] = process.env[k];
    process.env[k] = v;
  }
  out = mkdtempSync(join(tmpdir(), "migrate-web-preview-"));
  // As the image builds it: NODE_ENV is production there (the test runner sets "test", which would bundle React's development build).
  const nodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  try {
    await build({ root, configFile, mode: "preview", logLevel: "silent", build: { outDir: out, emptyOutDir: true } });
  } finally {
    process.env.NODE_ENV = nodeEnv;
  }
}, 180_000);

afterAll(() => {
  for (const k of Object.keys(SECRETS)) {
    if (had[k] === undefined) delete process.env[k];
    else process.env[k] = had[k];
  }
});

test("the preview build holds the gallery, the notice, the marker and a noindex tag", () => {
  const all = texts(out);
  const html = all.find(([f]) => f === "index.html")![1];
  expect(html).toMatch(/<meta name="robots" content="noindex, nofollow, noarchive"/);
  // The page names an empty icon, so a browser never asks the server for /favicon.ico (a 404 and a red console line otherwise).
  expect(html).toMatch(/<link rel="icon" href="data:,"/);
  expect(html).toMatch(/<title>PREVIEW/);
  expect(html).not.toMatch(/VITE_|argus-migrate-fee-bps/);
  const js = all.filter(([f]) => f.endsWith(".js")).map(([, t]) => t).join("\n");
  expect(js).toContain(NOTICE);
  expect(js).toContain(MARKER);
  expect(js).toContain("preview-bar");
  expect(js).toContain("data-gallery");
});

test("the preview build holds nothing that sends: no demo wallet, no connector, no RPC method, no page setting", () => {
  for (const [f, text] of texts(out)) {
    // The demo wallet and banner (src/demo/wallet.ts, DemoBanner.tsx) and the fork's methods.
    expect(text, f).not.toMatch(/a local copy of Arc|isArgusMigrateDemo|anvil_|impersonat/);
    // The engine and the wallet: no JSON-RPC method name of any kind, no injected provider, no wagmi.
    expect(text, f).not.toMatch(/eth_sendTransaction|eth_sendRawTransaction|eth_call|eth_getLogs|eth_requestAccounts|wallet_switchEthereumChain|personal_sign|eth_signTypedData/);
    expect(text, f).not.toMatch(/window\.ethereum|eip6963|wagmi|XMLHttpRequest|WebSocket\(/i);
    for (const [k, v] of Object.entries(SECRETS)) {
      expect(text.includes(v), `${f} contains the value of ${k}`).toBe(false);
    }
    // The page's own settings are named in its code (src/config.ts buildEnv), each with no value; a variable the page never names is absent.
    expect(text.includes("VITE_UNUSED_SECRET"), `${f} names VITE_UNUSED_SECRET`).toBe(false);
    for (const m of text.matchAll(/VITE_[A-Z_]+:([^,}]{1,40})/g)) expect(m[1], `${f}: ${m[0]}`).toMatch(/^(\w+\(void 0\)|\w+\(undefined\)|void 0|undefined)$/);
  }
});

test("every address in the preview build is a public one the design links to, or a standard's namespace", () => {
  // The design's links (the Argus site, the explorer, the footer's two social links), the XML namespaces React draws with, and the
  // manual pages the libraries name inside their error messages. None is ever requested by the page.
  const allowed = new Set(["argus.world", "arc.etherscan.io", "x.com", "t.me", "www.w3.org", "react.dev", "viem.sh", "abitype.dev", "docs.soliditylang.org"]);
  const seen = new Set<string>();
  for (const [f, text] of texts(out)) {
    for (const m of text.matchAll(/\b(?:https?|wss?):\/\/([A-Za-z0-9.-]+)/g)) {
      seen.add(m[1].toLowerCase());
      expect(allowed.has(m[1].toLowerCase()), `${f} names ${m[1]}`).toBe(true);
    }
    // Nothing shaped like a numeric host, in any file.
    expect(text, f).not.toMatch(/\b(?:https?|wss?):\/\/\d+\.\d+\.\d+\.\d+/);
  }
  expect(seen.has("argus.world")).toBe(true);
});

test("the guard still refuses the rest of the demo in a preview build: the demo wallet, the banner, demo/ and e2e/", async () => {
  for (const f of ["src/demo/gallery/Gallery.tsx", "src/demo/gallery/fixtures.ts", "src/demo/preview/main.tsx", "src/demo/marker.ts", "src/Demo/Preview/routes.ts"]) expect(isPreviewModule(join(root, f)), f).toBe(true);
  for (const f of ["src/demo/wallet.ts", "src/demo/DemoBanner.tsx", "src/demo/main.tsx", "src/demo/demo.css", "demo/run.ts", "e2e/helpers.ts", "src/demo/gallery-other/x.ts", "src/demo/marker.ts.bak"]) {
    expect(isPreviewModule(join(root, f)), f).toBe(false);
    expect(isDemoModule(join(root, f)), f).toBe(true);
  }
  for (const [file, name] of [
    ["src/demo/wallet.ts", "installDemoWallet"],
    ["src/demo/DemoBanner.tsx", "DemoBanner"],
    ["e2e/merkle.ts", "buildTree"],
  ]) {
    const dir = mkdtempSync(join(tmpdir(), "migrate-web-preview-probe-"));
    const probe = join(dir, "probe.ts");
    writeFileSync(probe, `import { ${name} } from ${JSON.stringify(join(root, file))};\nconsole.log(${name});\n`);
    await expect(build({ root, configFile, mode: "preview", logLevel: "silent", build: { outDir: join(dir, "out"), emptyOutDir: true, rollupOptions: { input: probe } } }), file).rejects.toThrow(/demo code reached a production build/);
  }
}, 180_000);

test("a preview build that is not the preview (no marker in its output) fails", async () => {
  const dir = mkdtempSync(join(tmpdir(), "migrate-web-preview-probe-"));
  const probe = join(dir, "probe.ts");
  writeFileSync(probe, `console.log("not the preview");\n`);
  await expect(build({ root, configFile, mode: "preview", logLevel: "silent", build: { outDir: join(dir, "out"), emptyOutDir: true, rollupOptions: { input: probe } } })).rejects.toThrow(/must carry the demo marker/);
}, 180_000);

test("the production build holds nothing of the preview, and a production build that reaches it fails", async () => {
  const outDir = mkdtempSync(join(tmpdir(), "migrate-web-prod-"));
  await build({ root, configFile, mode: "production", logLevel: "silent", build: { outDir, emptyOutDir: true } });
  for (const [f, text] of texts(outDir)) {
    expect(text, f).not.toContain(MARKER);
    expect(text, f).not.toMatch(/Preview: sample data|Nothing here is live|preview-bar|preview-index|preview-phone|PREVIEW|noindex|in preview/);
  }
  for (const file of ["src/demo/preview/main.tsx", "src/demo/preview/routes.ts", "src/demo/preview/preview.css"]) {
    const dir = mkdtempSync(join(tmpdir(), "migrate-web-preview-probe-"));
    const probe = join(dir, "probe.ts");
    writeFileSync(probe, `import ${JSON.stringify(join(root, file))};\n`);
    await expect(build({ root, configFile, mode: "production", logLevel: "silent", build: { outDir: join(dir, "out"), emptyOutDir: true, rollupOptions: { input: probe } } }), file).rejects.toThrow(/demo code reached a production build/);
  }
}, 240_000);

test("nothing outside src/demo/ names the preview's entry or its routes", () => {
  const own = files(join(root, "src")).filter((f) => /\.(ts|tsx|css|html)$/.test(f) && !isDemoModule(f) && !f.endsWith(".test.ts"));
  expect(own.length).toBeGreaterThan(40);
  for (const f of [...own, join(root, "index.html")]) expect(readFileSync(f, "utf8"), f).not.toMatch(/demo\/preview|PREVIEW_NOTICE|preview-bar|noindex/);
});

const freePort = () =>
  new Promise<number>((done, fail) => {
    const s = createServer();
    s.once("error", fail);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number };
      s.close(() => done(port));
    });
  });

test("the preview's server: client routes fall back to the page, missing files are 404, nothing outside the folder, noindex and no-connect on every answer", async () => {
  const port = await freePort();
  const child = spawn(process.execPath, [join(root, "preview/server.mjs"), out], { env: { ...process.env, PORT: String(port) }, stdio: ["ignore", "pipe", "pipe"] });
  try {
    await new Promise<void>((done, fail) => {
      child.stdout.on("data", (d) => String(d).includes("serving") && done());
      child.once("exit", (code) => fail(new Error(`the server stopped with ${code}`)));
      setTimeout(() => fail(new Error("the server did not start")), 15_000);
    });
    const base = `http://127.0.0.1:${port}`;
    const get = (p: string, method = "GET") => fetch(base + p, { method, redirect: "manual" });
    const home = await get("/");
    const page = await home.text();
    expect(home.status).toBe(200);
    expect(page).toMatch(/<title>PREVIEW/);
    for (const p of ["/gallery/B4", "/phone/D1", "/gallery/B4?embed=1", "/gallery", "/m/0x0000000000000000000000000000000000000000", "/team"]) {
      const r = await get(p);
      expect(r.status, p).toBe(200);
      expect(await r.text(), p).toBe(page);
      expect(r.headers.get("x-robots-tag"), p).toMatch(/noindex/);
      expect(r.headers.get("content-security-policy"), p).toMatch(/connect-src 'none'/);
      expect(r.headers.get("content-security-policy"), p).toMatch(/default-src 'none'/);
    }
    const asset = /src="(\/assets\/[^"]+\.js)"/.exec(page)![1];
    const js = await get(asset);
    expect(js.status).toBe(200);
    expect(js.headers.get("content-type")).toMatch(/javascript/);
    expect(js.headers.get("cache-control")).toMatch(/immutable/);
    expect(js.headers.get("x-robots-tag")).toMatch(/noindex/);
    expect((await get("/assets/missing-file.js")).status).toBe(404);
    expect((await get("/favicon.ico")).status).toBe(404);
    for (const p of ["/..%2f..%2fpackage.json", "/%2e%2e/%2e%2e/package.json", "/assets/..%2f..%2f..%2fpackage.json", "/.env"]) {
      const r = await get(p);
      const body = await r.text();
      expect(body.includes('"name"'), p).toBe(false);
      expect([200, 400, 404], p).toContain(r.status);
      if (r.status === 200) expect(body, p).toBe(page);
    }
    const robots = await get("/robots.txt");
    expect(await robots.text()).toBe("User-agent: *\nDisallow: /\n");
    expect((await get("/", "POST")).status).toBe(405);
    const head = await get("/gallery/B4", "HEAD");
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
  } finally {
    child.kill();
  }
}, 60_000);

test("the preview's server refuses a folder that is not the preview build", async () => {
  const dir = mkdtempSync(join(tmpdir(), "migrate-web-not-preview-"));
  writeFileSync(join(dir, "index.html"), "<!doctype html><title>Argus Migrate</title>");
  const child = spawn(process.execPath, [join(root, "preview/server.mjs"), dir], { env: { ...process.env, PORT: String(await freePort()) }, stdio: ["ignore", "ignore", "pipe"] });
  let err = "";
  child.stderr.on("data", (d) => (err += String(d)));
  const code = await new Promise<number | null>((done) => child.once("exit", done));
  expect(code).not.toBe(0);
  expect(err).toMatch(/does not hold the preview build/);
}, 30_000);
