/**
 * Authoring tool, run by hand, never by the page or its build: draws the "Argus Migrate" lockup as one SVG.
 *
 *   node scripts/make-lockup.mjs --paths <argus-lockup-paths.ts> --font <satisfy-latin-400-normal.woff> --opentype <dir of opentype.js>
 *
 * --paths     the Argus site's own lockup geometry (its src/components/common/argus-lockup-paths.ts), read through git.
 * --font      the Satisfy latin 400 file from the @fontsource/satisfy package (Apache 2.0, see SATISFY-LICENSE.txt).
 * --opentype  a folder where opentype.js is installed (a scratch folder outside this repo; it is not a dependency of the page).
 *
 * The word "Migrate" is outlined to paths, so the page loads no font for it and the lockup scales as one. Numbers (src/theme/SOURCE.md):
 * the wordmark's capital is 509.60 units high on the baseline y = 852.30 and ends at x = 3257.32; the script word starts one word space
 * (198 units) after it, on the same baseline, with its capital M 1.18 times the wordmark's capital. The M is measured from the font.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const arg = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  if (i < 0 || !process.argv[i + 1]) throw new Error(`--${name} is required`);
  return resolve(process.argv[i + 1]);
};
const here = fileURLToPath(new URL(".", import.meta.url));
const out = join(here, "../src/theme/brand");

const source = readFileSync(arg("paths"), "utf8");
const [eyesText, wordText] = source.split("ARGUS_LOCKUP_WORDMARK");
if (!wordText) throw new Error("the paths file has no ARGUS_LOCKUP_WORDMARK");
const strings = (text) => [...text.matchAll(/"(M[^"]+)"/g)].map((m) => m[1]);
const eyes = strings(eyesText);
const wordmark = strings(wordText);
if (eyes.length !== 36 || wordmark.length !== 5) throw new Error(`expected 36 eye paths and 5 wordmark paths, found ${eyes.length} and ${wordmark.length}`);

const fontFile = arg("font");
const fontBytes = readFileSync(fontFile);
const opentype = createRequire(join(arg("opentype"), "x.js"))("opentype.js");
const font = opentype.parse(fontBytes.buffer.slice(fontBytes.byteOffset, fontBytes.byteOffset + fontBytes.byteLength));

const WORDMARK_CAP = 509.6;
const BASELINE = 852.3;
const WORDMARK_RIGHT = 3257.32;
const WORD_SPACE = 198;
const CAP_RATIO = 1.18;
const RIGHT_MARGIN = 120;
const INK = "#f5f4f8"; // the site's --foreground: the page is dark only
const LILAC = "#b68fff"; // the site's --trend
const EYE_FILLS = ["#FAF9FE", "#5D13FB", "#000000", "#FFFFFF"];

// The capital M's own height in font units, from its outline: the whole drawn letter, with the stroke that swings under the baseline.
// Measured that way the word comes out the size the approved mock draws it (1.13 times as wide as the wordmark); measured from the
// baseline up it would be a quarter larger than the mock.
const m = font.charToGlyph("M").getBoundingBox();
const capUnits = m.y2 - m.y1;
const fontSize = (CAP_RATIO * WORDMARK_CAP * font.unitsPerEm) / capUnits;
const startX = WORDMARK_RIGHT + WORD_SPACE;
// The M has a swash to the left of its origin: the word is placed so its ink, not its origin, starts one word space after the wordmark.
const probe = font.getPath("Migrate", 0, BASELINE, fontSize).getBoundingBox();
const word = font.getPath("Migrate", startX - probe.x1, BASELINE, fontSize);
const box = word.getBoundingBox();
const width = Math.ceil(box.x2 + RIGHT_MARGIN);
// The script g descends below the site lockup's 1188 box. The box grows by the same amount above and below, so the mark stays centred.
const grow = Math.max(0, Math.ceil(box.y2 - 1188 + 12));

const mark = [`<ellipse cx="704.469" cy="594.484" rx="466" ry="465" fill="#000000"/>`, ...eyes.map((d, i) => `<path d="${d}" fill="${EYE_FILLS[i % 4]}"/>`), ...wordmark.map((d) => `<path d="${d}" fill="${INK}"/>`)].join("\n  ");
const svg = (w, g, extra) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 ${-g} ${w} ${1188 + 2 * g}" fill="none">\n  ${mark}${extra}\n</svg>\n`;

writeFileSync(join(out, "argus-migrate-lockup.svg"), svg(width, grow, `\n  <path d="${word.toPathData(2)}" fill="${LILAC}"/>`));
writeFileSync(join(out, "argus-lockup.svg"), svg(3504, 0, ""));

console.log(JSON.stringify({ fontSha256: createHash("sha256").update(fontBytes).digest("hex"), unitsPerEm: font.unitsPerEm, capUnits, fontSize: Number(fontSize.toFixed(2)), startX, wordBox: { x1: box.x1, y1: box.y1, x2: box.x2, y2: box.y2 }, viewBox: [0, -grow, width, 1188 + 2 * grow] }, null, 1));
