/**
 * Rules the page's own source keeps, checked over the files themselves:
 *   - no inline SVG carries a namespace attribute, and no file but ui/site.ts holds an http(s) address, so the page's HTML carries no
 *     address outside its links (the e2e screenshots refuse a page that names any non-loopback address);
 *   - nothing in the holder app links to /team, which stays reachable only by its address;
 *   - the lockups are plain outlines: no text, no font, no link, no script;
 *   - the holder app's screens have no amount field and name no fee.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";

const src = fileURLToPath(new URL(".", import.meta.url));
const walk = (dir: string): string[] => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? walk(join(dir, f)) : [join(dir, f)]));
const rel = (f: string) => relative(src, f).replace(/\\/g, "/");
const all = walk(src);
/** The page's own code: not tests, and not the demo (which a production build refuses anyway). */
const code = all.filter((f) => /\.(ts|tsx)$/.test(f) && !/\.test\.ts$/.test(f) && !rel(f).startsWith("demo/"));
const text = (f: string) => readFileSync(f, "utf8");

test("the scan sees the screens", () => {
  const names = code.map(rel);
  for (const f of ["ui/Shell.tsx", "ui/icons.tsx", "ui/parts.tsx", "ui/WalletButton.tsx", "views/WalletCard.tsx", "views/Sections.tsx", "views/MigrationPage.tsx", "views/StartView.tsx", "views/Holder.tsx", "views/Start.tsx", "App.tsx"]) expect(names).toContain(f);
});

test("no inline SVG carries a namespace attribute", () => {
  for (const f of code.filter((x) => x.endsWith(".tsx"))) expect(text(f), rel(f)).not.toMatch(/xmlns/);
});

test("only ui/site.ts holds an http(s) address", () => {
  const literal = /["'`]https?:\/\//;
  for (const f of code.filter((x) => rel(x) !== "ui/site.ts")) expect(literal.test(text(f)), rel(f)).toBe(false);
  for (const f of all.filter((x) => x.endsWith(".css"))) expect(text(f), rel(f)).not.toMatch(/https?:\/\//);
});

test("nothing in the holder app links to /team", () => {
  // The route itself (lib/route.ts), the team view's own links and App's route switch are the only places that name it.
  const allowed = new Set(["lib/route.ts", "views/Team.tsx"]);
  for (const f of code.filter((x) => !allowed.has(rel(x)))) expect(text(f), rel(f)).not.toMatch(/["'`]\/team/);
  expect(text(join(src, "lib/route.ts"))).toContain('"/team"');
});

test("the lockups are outlines only, and the Argus Migrate one is wider than the site's", () => {
  const migrate = text(join(src, "theme/brand/argus-migrate-lockup.svg"));
  const argus = text(join(src, "theme/brand/argus-lockup.svg"));
  for (const svg of [migrate, argus]) {
    expect(svg).not.toMatch(/<text|font-family|href|<script|<style|<image|<use|<foreignObject|\son[a-z]+=/i);
    // The namespace declaration a standalone SVG file needs is the only address in it.
    expect(svg.match(/https?:\/\/[^"]+/g)).toEqual(["http://www.w3.org/2000/svg"]);
    expect(svg.match(/<path /g)!.length).toBeGreaterThanOrEqual(41);
  }
  const box = (svg: string) => /viewBox="([-\d. ]+)"/.exec(svg)![1].split(" ").map(Number);
  expect(box(argus)).toEqual([0, 0, 3504, 1188]);
  expect(box(migrate)[2]).toBeGreaterThan(3504);
  expect(box(migrate)[3]).toBe(1188);
  // One more path than the site's lockup: the script word, in the site's lilac.
  expect(migrate.match(/<path /g)!.length).toBe(argus.match(/<path /g)!.length + 1);
  expect(migrate).toContain('fill="#b68fff"');
  expect(argus).not.toContain("#b68fff");
});

test("the holder's screens have no amount field, and say nothing of a fee", () => {
  const screens = ["views/WalletCard.tsx", "views/Sections.tsx", "views/MigrationPage.tsx", "views/StartView.tsx", "views/Holder.tsx", "views/Start.tsx", "ui/Shell.tsx", "ui/parts.tsx", "ui/WalletButton.tsx"].map((f) => text(join(src, f)));
  for (const s of screens) {
    expect(s).not.toMatch(/parseAmount|deposit-amount|late-amount|type="number"/);
    expect(s).not.toMatch(/feeBps|feeWarning|usdcFlowWarning|\bfee\b/i);
    // Owner ruling of 2026-11-22: the closed row for holders that are contracts is dropped, with its calls panel.
    expect(s).not.toMatch(/smart account|calldata|getCode/i);
  }
  // The one text field is the address check, and the one tick box is the burn's.
  const inputs = screens.join("\n").match(/<input /g) ?? [];
  expect(inputs.length).toBe(2);
});

test("the holder app's styles never restyle a class the team view uses", () => {
  // It keeps v1's markup and v1's rules (src/styles.css, all under .v1). A same-named class in app.css would reach into it.
  const v1 = text(join(src, "views/Team.tsx"));
  const used = new Set([...v1.matchAll(/className=(?:"([^"]+)"|\{`([^`]+)`\})/g)].flatMap((m) => (m[1] ?? m[2]).split(/[\s${}]+/)).filter((c) => /^[a-z][a-z-]*$/.test(c)));
  for (const name of ["bar", "badge", "grid", "muted", "warn", "refused"]) expect(used, name).toContain(name);
  const app = text(join(src, "styles/app.css"));
  // "mono" is the one shared name: it only sets the figures' style, and v1's own rule is the more specific one.
  for (const name of [...used].filter((c) => c !== "mono")) expect(new RegExp(`(^|[^a-z-])[.]${name}(?![a-z-])`, "m").test(app), `.${name} is restyled in app.css`).toBe(false);
});
