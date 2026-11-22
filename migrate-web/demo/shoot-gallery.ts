/**
 * npm run gallery:shots. Still pictures of every state in the gallery (src/demo/gallery/), and a check that none scrolls sideways.
 *
 *   MIGRATE_WEB_SHOTS_DIR=<folder> npm run gallery:shots [-- B4 D1 ...]
 *
 * It serves the gallery with Vite's dev server in demo mode on a free loopback port (never a build: a production build refuses the
 * gallery), opens each state in the installed Chrome at 1180 and at 390 px wide, and writes <state>-1180.png and <state>-390.png.
 * The widths are real viewport overrides, not window sizes. Each page is checked in the page itself, not by eye: the tab is visible
 * (a hidden tab stops animation frames), the card is the state the fixture claims, the page is dark, nothing is wider than the
 * viewport, and the console is clean. No chain, no wallet, no key: the gallery is fixtures only. Dev only, like everything in demo/.
 */
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium, type Page } from "@playwright/test";
import { startVite, waitUp } from "../e2e/servers";

const WIDTHS = [1180, 390] as const;

interface Check {
  id: string;
  width: number;
  problems: string[];
}

async function check(page: Page, id: string, width: number): Promise<string[]> {
  const m = await page.evaluate(() => {
    const doc = document.documentElement;
    const root = document.querySelector("[data-gallery]");
    const card = document.querySelector('[data-testid="card"]');
    const wide = [...document.querySelectorAll("body *")].filter((e) => {
      const r = e.getBoundingClientRect();
      return r.width > 0 && r.right > doc.clientWidth + 0.5;
    });
    const bg = getComputedStyle(document.body).backgroundColor.match(/\d+(\.\d+)?/g)?.map(Number) ?? [255, 255, 255];
    return {
      visible: document.visibilityState,
      scrollWidth: Math.max(doc.scrollWidth, document.body.scrollWidth),
      clientWidth: doc.clientWidth,
      innerWidth: window.innerWidth,
      state: root?.getAttribute("data-gallery-state") ?? null,
      expect: root?.getAttribute("data-expect") ?? null,
      card: card?.getAttribute("data-state") ?? null,
      start: document.querySelector('[data-testid="start"]') !== null,
      wide: wide.slice(0, 3).map((e) => `${e.tagName.toLowerCase()}.${String(e.className).split(" ")[0]}`),
      luma: 0.2126 * bg[0] + 0.7152 * bg[1] + 0.0722 * bg[2],
      images: [...document.images].filter((i) => !i.complete || i.naturalWidth === 0).length,
    };
  });
  const problems: string[] = [];
  if (m.visible !== "visible") problems.push(`the tab is ${m.visible}`);
  if (m.innerWidth !== width) problems.push(`the viewport is ${m.innerWidth} px, not ${width}`);
  if (m.state !== id) problems.push(`the page shows ${m.state}`);
  if (m.expect === "start" ? !m.start : m.card !== m.expect) problems.push(`the card is ${m.card}, the fixture says ${m.expect}`);
  if (m.scrollWidth > m.clientWidth) problems.push(`it scrolls sideways: ${m.scrollWidth} px in ${m.clientWidth}`);
  if (m.wide.length > 0) problems.push(`wider than the viewport: ${m.wide.join(", ")}`);
  if (m.luma > 40) problems.push("the page is not dark");
  if (m.images > 0) problems.push(`${m.images} image(s) did not load`);
  return problems;
}

async function main() {
  const out = process.env.MIGRATE_WEB_SHOTS_DIR ? resolve(process.env.MIGRATE_WEB_SHOTS_DIR) : null;
  if (!out) throw new Error("MIGRATE_WEB_SHOTS_DIR is not set: say where the pictures go.");
  mkdirSync(out, { recursive: true });
  const only = process.argv.slice(2).filter((a) => !a.startsWith("-"));

  // The gallery needs no setting at all; the demo entry is only served in demo mode.
  const { url, child } = await startVite({ ...process.env, VITE_FEE_BPS: "0" }, { mode: "demo" });
  const results: Check[] = [];
  let failed = false;
  try {
    await waitUp(url);
    const browser = await chromium.launch({ channel: "chrome", headless: true });
    try {
      let ids: string[] = [];
      for (const width of WIDTHS) {
        const context = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 1, colorScheme: "dark", reducedMotion: "reduce" });
        const page = await context.newPage();
        const errors: string[] = [];
        page.on("pageerror", (e) => errors.push(String(e)));
        page.on("console", (msg) => {
          if (msg.type() === "error") errors.push(msg.text());
        });
        if (ids.length === 0) {
          await page.goto(`${url}/gallery`, { waitUntil: "networkidle" });
          await page.waitForSelector('[data-testid="gallery-index"]');
          ids = await page.$$eval('[data-testid="gallery-link"]', (links) => links.map((a) => a.getAttribute("data-id") ?? ""));
          if (only.length > 0) ids = ids.filter((id) => only.includes(id));
        }
        for (const id of ids) {
          errors.length = 0;
          await page.goto(`${url}/gallery/${id}`, { waitUntil: "networkidle" });
          await page.waitForSelector(".site-footer");
          await page.evaluate(() => document.fonts.ready.then(() => undefined));
          const problems = await check(page, id, width);
          if (errors.length > 0) problems.push(`console: ${errors[0]}`);
          await page.screenshot({ path: join(out, `${id}-${width}.png`), fullPage: true });
          results.push({ id, width, problems });
        }
        await context.close();
      }
    } finally {
      await browser.close();
    }
  } finally {
    child.kill("SIGKILL");
  }
  for (const r of results) {
    if (r.problems.length > 0) {
      failed = true;
      console.log(`FAIL ${r.id} at ${r.width}: ${r.problems.join("; ")}`);
    }
  }
  const states = new Set(results.map((r) => r.id)).size;
  console.log(`${failed ? "FAILED" : "OK"}: ${states} states, ${results.length} pictures in ${out}; ${results.filter((r) => r.problems.length === 0).length} pass every check (visible tab, right state, dark, no sideways scroll, clean console)`);
  process.exitCode = failed ? 1 : 0;
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
