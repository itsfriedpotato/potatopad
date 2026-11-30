import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { resolveWalletView } from "../../lib/view";
import { WalletCard } from "../../views/WalletCard";
import { claims, input, MIGRATION, S, wallet, type GalleryId } from "./fixtures";
import { Gallery } from "./Gallery";

/**
 * The preview audit of 2026-11-29, held as what each screen now draws. The screens are the gallery's: fixtures through the real resolver
 * and the real views.
 */
const page = (id: GalleryId) => renderToStaticMarkup(h(Gallery, { path: `/gallery/${id}` }));
const STATUS = /<span class="sr-only" role="status"[^>]*>([^<]*)<\/span>/g;
const seen = (markup: string) => markup.replace(STATUS, "").replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();
const has = (markup: string, testid: string) => markup.includes(`data-testid="${testid}"`);

test("M2 and L6: the line under a waiting button names the old tokens approved, then the deposit or the claim", () => {
  expect(seen(page("B6"))).toContain("Confirm in wallet… Step 1 of 2: approve 421,112.09 KAIRO.");
  const b6b = seen(page("B6B"));
  expect(b6b).toContain("Confirm in wallet… Step 2 of 2: deposit 421,112.09 KAIRO.");
  expect(b6b).not.toContain("Deposits are final.");
  // The card's figure is the 362,032.10 new tokens paid out; the wallet is asked to approve the 421,112.09 old tokens.
  const d4b = seen(page("D4B"));
  expect(d4b).toContain("You can claim 362,032.10");
  expect(d4b).toContain("Step 1 of 2: approve 421,112.09 KAIRO.");
  expect(d4b).not.toContain("approve 362,032.10");
  expect(seen(page("D4C"))).toContain("Confirm in wallet… Step 2 of 2: claim.");
});

test("L5: D15's red line is the error alone, starting where the headline starts; under a button a red line stays centred", () => {
  const card = (over: Parameters<typeof input>[0]) => renderToStaticMarkup(h(WalletCard, { view: resolveWalletView(input(over)), old: null, fresh: null, tradeHref: null, txHref: null }));
  const d15 = card({ m: claims(), w: wallet({ oldBalance: S }), late: { kind: "error" } });
  expect(d15).toContain('data-state="D15"');
  expect(d15).toMatch(/<p class="red-line left"[^>]*>The balance check couldn&#x27;t be loaded\.<\/p>/);
  expect(d15).not.toContain("tries again");
  const d13 = page("D13");
  expect(d13).toMatch(/<p class="red-line" data-testid="red-line"/);
});

test("L7: the Stop card inside a migration is drawn like B13: the red badge, and nothing of the normal page around the warning", () => {
  for (const id of ["STOP", "B13"] as const) {
    const out = page(id);
    expect(out, id).toMatch(/data-testid="stage-badge" data-dot="red"/);
    expect(seen(out), id).toContain("Can't verify");
    expect(seen(out), id).toContain("This page can't verify the migration contract Don't deposit or sign anything here.");
    for (const part of ["countdown", "steps", "progress", "details", "questions"]) expect(has(out, part), `${id} ${part}`).toBe(false);
  }
  // A page that is not stopped keeps all of them.
  for (const part of ["countdown", "steps", "progress", "details", "questions"]) expect(has(page("B4"), part), part).toBe(true);
});

test("L8: with no ticker to show, the title is the migration's address in full, with a copy button", () => {
  const out = page("B13A");
  expect(out).toMatch(new RegExp(`<h1 class="mono"[^>]*>${MIGRATION}</h1>`));
  expect(out).toContain('aria-label="Copy the migration contract address"');
  expect(seen(out)).not.toContain("0xe704...5F1D");
});

test("L10: every collapsed section names a panel that is on the page, and a screen reader is told a waiting send's step", () => {
  for (const id of ["B4", "C1", "D1", "F1", "B14"] as const) {
    const out = page(id);
    const controls = [...out.matchAll(/aria-controls="([^"]*)"/g)].map((match) => match[1]);
    expect(controls.length, id).toBeGreaterThan(1);
    for (const panel of controls) expect(out, `${id} ${panel}`).toContain(`id="${panel}"`);
  }
  expect([...page("B6").matchAll(STATUS)].map((match) => match[1])).toContain("Step 1 of 2: approve 421,112.09 KAIRO.");
  expect([...page("D2").matchAll(STATUS)].map((match) => match[1])).toContain("Waiting for your wallet.");
  expect([...page("B8").matchAll(STATUS)].map((match) => match[1])).toContain("Deposited 421,112.09 KAIRO");
  // A waiting button is not disabled, so the keyboard's focus stays on it.
  expect(page("B6")).toMatch(/data-testid="action"[^>]*data-busy="true"[^>]*aria-disabled="true"/);
  expect(page("B6")).not.toMatch(/data-testid="action"[^>]* disabled=""/);
});

test("L10: the skip link is the first stop, the tabs name their panel, and the tooltip can be dismissed", () => {
  const start = page("A2");
  expect(start.indexOf('data-testid="skip"')).toBeGreaterThan(-1);
  expect(start.indexOf('data-testid="skip"')).toBeLessThan(start.indexOf('data-testid="argus-home"'));
  expect(start).toContain('href="#content"');
  expect(start).toMatch(/<div class="site-body" id="content" tabindex="-1">/);
  const panel = /role="tabpanel" id="([^"]*)" aria-labelledby="([^"]*)"/.exec(start);
  expect(panel).not.toBeNull();
  expect(start).toMatch(new RegExp(`role="tab"[^>]*id="${panel![2]}"[^>]*aria-selected="true"[^>]*aria-controls="${panel![1]}"[^>]*tabindex="0"`));
  expect((start.match(/role="tab"[^>]*tabindex="-1"/g) ?? []).length).toBe(2);
  expect(page("TIP")).toContain('data-dismissed="false"');
});
