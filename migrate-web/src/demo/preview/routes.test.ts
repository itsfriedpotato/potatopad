/** The preview's index lists every state of the gallery once, under the design's own sections, and Next walks all of them. */
import { expect, test } from "vitest";
import { GALLERY_IDS, PHONE_IDS } from "../gallery/fixtures";
import { embedHref, GROUPS, neighbours, ORDER, PREVIEW_NOTICE, route, stateHref } from "./routes";

test("the index has the design's sections, in its order, then the phone pages, then the states it does not draw", () => {
  expect(GROUPS.map((g) => g.name)).toEqual(["Start screen", "Deposits open", "Migrating", "Claims open", "Cancelled", "Ended", "Phone", "Also built"]);
  for (const g of GROUPS) expect(g.ids.length, g.name).toBeGreaterThan(0);
});

test("every state of the gallery is listed exactly once outside the phone group, and the phone group is the design's six", () => {
  expect([...ORDER].sort()).toEqual([...GALLERY_IDS].sort());
  expect(new Set(ORDER).size).toBe(ORDER.length);
  expect(GROUPS.find((g) => g.phone)!.ids).toEqual(PHONE_IDS);
  expect(GROUPS.filter((g) => g.phone).length).toBe(1);
});

test("each section holds its own letter's screens; the tooltip is filed with the deposit screens", () => {
  const by = (name: string) => GROUPS.find((g) => g.name === name)!.ids as string[];
  expect(by("Start screen")).toEqual(["A1", "A2", "A3", "A4", "A5"]);
  expect(by("Deposits open")).toContain("TIP");
  expect(by("Deposits open").filter((id) => id !== "TIP").every((id) => id.startsWith("B"))).toBe(true);
  expect(by("Migrating")).toEqual(["C1", "C2"]);
  expect(by("Claims open").every((id) => id.startsWith("D"))).toBe(true);
  expect(by("Cancelled")).toEqual(["E1", "E2", "E3"]);
  expect(by("Ended")).toEqual(["F1", "F2", "F3"]);
});

test("Next from any state reaches every other state and comes back round", () => {
  let id = ORDER[0];
  const seen = new Set<string>();
  for (let n = 0; n < ORDER.length; n++) {
    seen.add(id);
    expect(neighbours(neighbours(id).next).previous).toBe(id);
    id = neighbours(id).next;
  }
  expect(seen.size).toBe(ORDER.length);
  expect(id).toBe(ORDER[0]);
  expect(neighbours(ORDER[0])).toMatchObject({ position: 1, total: ORDER.length });
});

test("routes: the index, a state, a state in the phone frame, and anything else", () => {
  expect(route("/")).toEqual({ kind: "flow" });
  expect(route("")).toEqual({ kind: "flow" });
  expect(route("/gallery")).toEqual({ kind: "index" });
  expect(route("/gallery/B4")).toEqual({ kind: "state", id: "B4", embed: false });
  expect(route("/gallery/B4/", "?embed=1")).toEqual({ kind: "state", id: "B4", embed: true });
  expect(route("/phone/D1")).toEqual({ kind: "phone", id: "D1" });
  for (const p of ["/gallery/ZZ9", "/m/0x0000000000000000000000000000000000000000", "/team", "/gallery/B4/x", "/phone/b4"]) expect(route(p), p).toEqual({ kind: "unknown" });
  expect(stateHref("B4")).toBe("/gallery/B4");
  expect(stateHref("B4", true)).toBe("/phone/B4");
  expect(embedHref("B4")).toBe("/gallery/B4?embed=1");
});

test("the notice is the one sentence, with no dash in it", () => {
  expect(PREVIEW_NOTICE).toBe("Preview: sample data. Nothing here is live.");
});

test("L9: the sample migration's own address opens the walk-through on its page; another migration's is not a screen", () => {
  expect(route("/m/0xe7043B8095D51285734643E7a7811aDE60eF5F1D")).toEqual({ kind: "flow" });
  expect(route("/m/0xe7043b8095d51285734643e7a7811ade60ef5f1d/")).toEqual({ kind: "flow" });
  expect(route("/m/0x1111111111111111111111111111111111111111")).toEqual({ kind: "unknown" });
});
