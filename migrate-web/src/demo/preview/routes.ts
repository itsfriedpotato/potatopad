/**
 * The sample-data preview's own routes and index (preview only: `vite build --mode preview`; a production build refuses this folder).
 *
 *   /                 the walk-through: the app itself on sample data, opening on its start screen
 *   /m/<migration>    the walk-through, on the sample migration's page
 *   /gallery          the index: every state of the gallery, grouped as the design groups its pages
 *   /gallery/<id>     one state as the full page
 *   /phone/<id>       the same state inside a 390 px frame, so a desktop browser shows the phone layout
 *
 * Nothing here says what a screen shows: the states are the gallery's fixtures (../gallery/fixtures.ts), drawn by the real views.
 */
import { DESIGN_IDS, FIXTURES, GALLERY_IDS, MIGRATION, PHONE_IDS, type Fixture, type GalleryId } from "../gallery/fixtures";

/** The words on every page of the preview. */
export const PREVIEW_NOTICE = "Preview: sample data. Nothing here is live.";
export const PHONE_WIDTH = 390;

export interface Group {
  name: string;
  note: string | null;
  phone: boolean;
  ids: GalleryId[];
}

/** The design's sections, by the letter its state ids start with. */
const SECTIONS: readonly (readonly [string, string])[] = [
  ["A", "Start screen"],
  ["B", "Deposits open"],
  ["C", "Migrating"],
  ["D", "Claims open"],
  ["E", "Cancelled"],
  ["F", "Ended"],
];
/** A design page whose id is not its section's letter: the tooltip is drawn on the deposit card. */
const FILED: Partial<Record<GalleryId, string>> = { TIP: "B" };

const sectionOf = (id: GalleryId) => FILED[id] ?? id[0];

export const GROUPS: readonly Group[] = [
  ...SECTIONS.map(([letter, name]) => ({ name, note: null, phone: false, ids: DESIGN_IDS.filter((id) => sectionOf(id) === letter) })),
  { name: "Phone", note: "The design's phone pages, in a 390 px frame.", phone: true, ids: [...PHONE_IDS] },
  { name: "Also built", note: "States the page can reach that the design does not draw.", phone: false, ids: GALLERY_IDS.filter((id) => !DESIGN_IDS.includes(id)) },
];

/** The order Next and Previous walk: the index, top to bottom, without the phone group (its states are already in it). */
export const ORDER: readonly GalleryId[] = GROUPS.filter((g) => !g.phone).flatMap((g) => g.ids);

export type Route = { kind: "flow" } | { kind: "index" } | { kind: "state"; id: GalleryId; embed: boolean } | { kind: "phone"; id: GalleryId } | { kind: "unknown" };

const known = (id: string): id is GalleryId => (GALLERY_IDS as string[]).includes(id);

export function route(pathname: string, search = ""): Route {
  const path = pathname.replace(/\/+$/, "");
  // The site opens on the walk-through: the app itself, with buttons that work. The list of single screens is at /gallery.
  if (path === "") return { kind: "flow" };
  // The sample migration's own page, by its address, as the app routes it: the link in a row opens it directly or in a new tab.
  if (path.toLowerCase() === `/m/${MIGRATION}`.toLowerCase()) return { kind: "flow" };
  if (path === "/gallery" || path === "/phone") return { kind: "index" };
  const m = /^\/(gallery|phone)\/([A-Za-z0-9]+)$/.exec(path);
  if (!m || !known(m[2])) return { kind: "unknown" };
  if (m[1] === "phone") return { kind: "phone", id: m[2] };
  return { kind: "state", id: m[2], embed: new URLSearchParams(search).get("embed") === "1" };
}

export const stateHref = (id: GalleryId, phone = false) => `/${phone ? "phone" : "gallery"}/${id}`;
export const embedHref = (id: GalleryId) => `/gallery/${id}?embed=1`;

/** Where Previous and Next go from a state: round the whole list, so the last state leads back to the first. */
export function neighbours(id: GalleryId): { position: number; total: number; previous: GalleryId; next: GalleryId } {
  const at = ORDER.indexOf(id);
  const total = ORDER.length;
  return { position: at + 1, total, previous: ORDER[(at - 1 + total) % total], next: ORDER[(at + 1) % total] };
}

export const titleOf = (id: GalleryId) => (FIXTURES[id] as Fixture).title;
export const pageOf = (id: GalleryId) => (FIXTURES[id] as Fixture).page;
