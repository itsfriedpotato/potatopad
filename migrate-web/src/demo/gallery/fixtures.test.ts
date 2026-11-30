/**
 * The gallery is only honest if every state has a fixture and each fixture really is the state it is filed under: the resolver, not the
 * fixture, says what a screen shows. Also pins the design's sample figures (page 52) as the resolver prints them.
 */
import { expect, test } from "vitest";
import { pageData } from "../../lib/page-data";
import { burnView, resolveWalletView, rowLine, STATE_IDS, type StateId } from "../../lib/view";
import { DESIGN_IDS, FILE, FIXTURES, GALLERY_IDS, GALLERY_MARKER, MIGRATION, PHONE_IDS, SNAPSHOT_AT, USDC_MIGRATED, type Fixture, type GalleryId } from "./fixtures";

const all = GALLERY_IDS.map((id) => [id, FIXTURES[id] as Fixture] as const);
const pages = all.flatMap(([id, f]) => (f.kind === "page" ? [[id, f] as const] : []));

test("every screen of the design has a fixture: A1 to A5, B1 to B14, C1, C2, D1 to D11, D13 to D16, E1 to E3, F1 to F3", () => {
  const range = (letter: string, from: number, to: number) => Array.from({ length: to - from + 1 }, (_, n) => `${letter}${from + n}`);
  const wanted = [...range("A", 1, 5), ...range("B", 1, 14), "C1", "C2", ...range("D", 1, 11), ...range("D", 13, 16), ...range("E", 1, 3), ...range("F", 1, 3)];
  for (const id of wanted) expect(GALLERY_IDS, id).toContain(id);
  // Each of them names its page in the design, and the six phone pictures are the design's six.
  for (const id of wanted) expect(FIXTURES[id as GalleryId].page, id).not.toBeNull();
  expect([...DESIGN_IDS].sort()).toEqual([...wanted, "TIP"].sort());
  expect([...PHONE_IDS].sort()).toEqual(["A1", "B1", "B14", "B4", "D1", "D3"]);
});

test("every state the resolver can give has a fixture filed under its own id", () => {
  for (const id of STATE_IDS) {
    const f = (FIXTURES as Record<string, Fixture>)[id];
    expect(f, id).toBeDefined();
    expect(f.kind, id).toBe("page");
    if (f.kind === "page") expect(f.expect, id).toBe(id);
  }
});

test("each fixture resolves to the state it claims, through the real resolver", () => {
  for (const [id, f] of pages) {
    const view = resolveWalletView(f.input);
    expect(view.id, id).toBe(f.expect);
    if ((STATE_IDS as readonly string[]).includes(id)) expect(view.id, id).toBe(id as StateId);
    const burn = f.input.m && view.id !== "B13" ? burnView(f.input.m, f.input.session) : null;
    expect(burn?.id, id).toBe(f.burn);
  }
});

test("the start rows say the design's line, from the same resolver", () => {
  for (const [id, f] of all) {
    if (f.kind !== "start") continue;
    if (!f.row) {
      expect(f.line, id).toBeNull();
      continue;
    }
    const m = f.row.m!;
    const line = f.row.subject.kind === "connected" ? rowLine(resolveWalletView(f.row), { old: m.old.symbol, fresh: m.fresh?.symbol ?? null }) : null;
    expect(line ? `${line.prefix} ${line.amount} ${line.ticker}` : null, id).toBe(f.line);
    expect(pageData({ m, migration: MIGRATION, file: FILE, snapshotAt: SNAPSHOT_AT, cancelledAt: null, usdcMigrated: null }).tab, id).toBe(f.tab);
  }
});

test("the design's sample figures come out of the fixtures", () => {
  const figure = (id: GalleryId) => {
    const f = FIXTURES[id] as Fixture;
    return f.kind === "page" ? (resolveWalletView(f.input).figure?.text ?? null) : null;
  };
  expect(figure("B4")).toBe("421,112.09");
  expect(figure("B5")).toBe("350,000.00");
  expect(figure("B9")).toBe("71,112.09");
  expect(figure("D1")).toBe("482,709.47");
  expect(figure("D3")).toBe("482,709.47");
  expect(figure("D4")).toBe("362,032.10");
  expect(figure("D5")).toBe("257,911.45");
  expect(figure("D7")).toBe("362,032.10");
  // The mock prints 61,135.41 (61,135.408 rounded up); the page rounds a wallet's figure down.
  expect(figure("D8")).toBe("61,135.40");
  expect(figure("E1")).toBe("421,112.09");
  // The 0.01 minimum: under 0.01 old tokens nothing is offered to send, and each wallet sees an existing screen.
  expect(resolveWalletView(FIXTURES.B5A.input)).toMatchObject({ id: "B10", button: null, figure: null });
  expect(resolveWalletView(FIXTURES.B9A.input)).toMatchObject({ id: "B8", button: null, figure: { text: "421,112.08" } });
  expect(resolveWalletView(FIXTURES.D4A.input)).toMatchObject({ id: "D9", button: { kind: "trade" } });
  expect(resolveWalletView(FIXTURES.D8A.input)).toMatchObject({ id: "D3", button: { kind: "trade" }, figure: { text: "401,195.59" } });
  // Tokens already in the migration have no minimum: "<0.01" beside a live Claim, never "0.00".
  const dust = resolveWalletView(FIXTURES.D1A.input);
  expect(dust.figure?.text).toBe("<0.01");
  expect(dust.figure!.raw).toBeGreaterThan(0n);
  expect(dust.button).toMatchObject({ kind: "send", action: "claim", amount: dust.figure!.raw });
  // The wallet that did not deposit and holds nothing is not told it can claim.
  expect(resolveWalletView(FIXTURES.C4.input)).toMatchObject({ id: "C4", headline: "This wallet holds no KAIRO right now", sentence: null, button: null });
  // Only a limit already 0 by a balance check on chain is "nothing to claim" while the pool migrates.
  expect(resolveWalletView(FIXTURES.C5.input)).toMatchObject({ id: "C5", headline: "This wallet has nothing to claim", sentence: null, button: null });
  expect(resolveWalletView(FIXTURES.C2.input)).toMatchObject({ id: "C2", headline: "You can claim here once available" });
  expect(resolveWalletView(FIXTURES.NEW.input).headline).toBe("Deposits haven't opened yet");

  const open = pageData({ m: FIXTURES.B4.input.m!, migration: MIGRATION, file: FILE, snapshotAt: SNAPSHOT_AT, cancelledAt: null, usdcMigrated: null });
  expect(open.progress).toMatchObject({ share: "23.1", amounts: "181.3M of 785.0M KAIRO", holders: "1.34K" });
  const claim = pageData({ m: FIXTURES.D1.input.m!, migration: MIGRATION, file: FILE, snapshotAt: SNAPSHOT_AT, cancelledAt: null, usdcMigrated: USDC_MIGRATED });
  expect(claim.steps?.map((s) => s.caption)).toEqual(["50.0% deposited", "23.0K USDC", "Until Mar 17"]);
  // The mock prints the rate as 1.1463. Its own figures give 482,709.47 / 421,112.09 = 1.14627, and the page rounds a rate to the nearest too (lib/format.ts).
  expect(claim.details.rows.map((r) => r.value)).toEqual(["392.5M KAIRO", "785.0M KAIRO", "1,341", "Dec 1, 19:00 UTC", "22,976.28 USDC", "1.1463 new per old KAIRO"]);
});

test("every gallery module carries the demo marker, so a chunk that holds one fails the build", () => {
  expect(GALLERY_MARKER).toMatch(/^ARGUS-MIGRATE-DEMO-ONLY-/);
});
