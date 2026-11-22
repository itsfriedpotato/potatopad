/**
 * Owner ruling of 2026-11-22: "Can't verify" shows the token's logo and ticker like every other phase. They come from the build, never
 * from the contract the page could not verify.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { ARC_PINS } from "@tools/migration-checks.js";
import { monogram } from "./logo";
import { pinnedToken, PINNED_OLD_TOKEN } from "./pinned";

const here = dirname(fileURLToPath(import.meta.url));
const text = (file: string) => readFileSync(join(here, file), "utf8");

test("no ticker pinned: nothing to show, so the page keeps the migration's short address", () => {
  expect(pinnedToken({ ticker: null })).toBeNull();
});

test("the pinned ticker, with the logo of the old token the tools pin for Arc: a bundled file or the monogram, never a chain read", () => {
  expect(PINNED_OLD_TOKEN).toBe(ARC_PINS.oldToken);
  const t = pinnedToken({ ticker: "KAIRO" })!;
  expect(t.ticker).toBe("KAIRO");
  expect(t.logo).toEqual({ token: ARC_PINS.oldToken, src: null, source: "monogram", monogram: monogram("KAIRO", ARC_PINS.oldToken) });
  expect(t.logo.monogram.letters).toBe("KA");
  // Once the owner's file is bundled for that address, the unverified page draws it too. Still no read.
  const bundled = pinnedToken({ ticker: "KAIRO" }, { [ARC_PINS.oldToken.toLowerCase()]: "/assets/kairo.png" })!;
  expect(bundled.logo).toMatchObject({ src: "/assets/kairo.png", source: "bundled" });
});

test("the module takes nothing from the chain: no client, no read, no migration state", () => {
  const source = text("pinned.ts").replace(/\/\*[\s\S]*?\*\//g, "");
  expect(source).not.toMatch(/PublicClient|readContract|multicall|getLogs|MigrationState|reads"/);
  // Its one input is the build's entry, and of that only the ticker.
  expect(source).toMatch(/entry: Pick<MigrationEntry, "ticker">/);
});

test("the screens name an unverified migration only through this module", () => {
  const holder = text("../views/Holder.tsx");
  const start = text("../views/Start.tsx");
  expect(holder).toContain("title={m && tokens ? { ticker: m.old.symbol, logo: tokens.old.logo } : pinnedToken(entry)}");
  // `tokens` exists only for a migration that is read and not refused, so a refused one can't reach the first branch.
  expect(holder).toContain("const tokens = m && !hard ? tokensOf(m, extras, links) : null;");
  expect(start).toContain("if (hard || !pd || !m) return <Row link={null} token={pinnedToken(entry)} fallback={shortAddress(entry.address)} badge={CANT_VERIFY_BADGE} line={null} share={null} countdown={null} closed={null} button={null} />;");
});
