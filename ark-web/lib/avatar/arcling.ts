/**
 * ARCLING: a memetic profile avatar, drawn from a wallet address.
 *
 * 🔴 WHY THIS REPLACES THE ARC-ANGEL. The first attempt drew a many-eyed disc
 * derived from the Argus mark. The owner's verdict: "the avatar looks like the
 * logo. we want something mematic". Both halves of that are right. A logo is a
 * mark of the product, and an avatar is a face for a PERSON; when they are the
 * same drawing every user wears the company's badge instead of a character.
 *
 * What makes a PFP memetic is not the subject, it is the SHAPE OF THE
 * GENERATOR: a character with a fixed silhouette and swappable parts. That is
 * how every collection people actually use works, pepes included. One drawn
 * creature, then eyes, mouth, headwear, eyewear and background drawn from
 * separate pools. The character is recognisable across ten thousand of them and
 * no two are the same, which is exactly the property "geometric variations of a
 * disc" cannot have: those vary, but they do not have an expression to vary.
 *
 * The critter is an "arcling", a hooded little watcher. Arc-native rather than
 * Argus-native: the chain's token culture is arc- wordplay (ARCASH, BARC, GARC,
 * ARCHITECTS) and the owner's own list ran arc, arch, arcade, archer, arcane,
 * anarchist. The hood and the mask carry the anarchist reading they suggested
 * without committing every user to it.
 *
 * Deterministic and pure: the same address draws the same face forever, on the
 * server, in a test and offline. No API call, no stored image, no per-row
 * request in a table of forty.
 */

function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/// Backgrounds. Deliberately wider than the brand's violet band: the token
/// monograms in `lib/logo.ts` stay on-brand because they represent the PRODUCT,
/// and a person is not the product. Each is dark enough that white eyes read.
const SKIES = [
  "#7C3AED", "#2563EB", "#0891B2", "#059669",
  "#CA8A04", "#DC2626", "#DB2777", "#4F46E5",
  "#0F766E", "#B45309", "#9333EA", "#1D4ED8",
];

/// Body colours. Muted so the accessories and the face carry the character.
const SKINS = ["#F5D0A9", "#C8E6C9", "#B3E5FC", "#E1BEE7", "#FFE0B2", "#CFD8DC", "#D7CCC8", "#F8BBD0"];

const HOODS = ["#111827", "#1F2937", "#7F1D1D", "#14532D", "#1E3A8A", "#3B0764", "#78350F", "#334155"];

export type Arcling = {
  sky: string;
  skin: string;
  hood: string;
  /// none | bandana | cap | halo | horns
  head: number;
  /// none | shades | monocle | visor
  eyewear: number;
  /// smirk | grin | flat | oh | tongue | fang
  mouth: number;
  /// normal | wide | wink | dead | side
  eyes: number;
  /// A small held or worn extra, so a few percent of profiles are notable.
  rare: number;
  gazeX: number;
  gazeY: number;
};

export function arcling(address: string): Arcling {
  const seed = address.toLowerCase().replace(/^0x/, "");
  const h = (t: string) => fnv1a(`${t}:${seed}`);
  return {
    sky: SKIES[h("sky") % SKIES.length],
    skin: SKINS[h("skin") % SKINS.length],
    hood: HOODS[h("hood") % HOODS.length],
    head: h("head") % 5,
    eyewear: h("eyewear") % 8 < 5 ? 0 : h("eyewear") % 4, // most have none
    mouth: h("mouth") % 6,
    eyes: h("eyes") % 5,
    // ~6% carry something rare. Enough that they exist, rare enough to notice.
    rare: h("rare") % 17 === 0 ? 1 + (h("rare2") % 3) : 0,
    gazeX: ((h("gx") % 100) - 50) / 100,
    gazeY: ((h("gy") % 100) - 50) / 100,
  };
}

export function arclingSvg(address: string, size = 64): string {
  const a = arcling(address);
  const p: string[] = [];
  const gx = a.gazeX * 2.2;
  const gy = a.gazeY * 1.6;

  p.push(`<rect width="100" height="100" fill="${a.sky}"/>`);

  // A soft ground so the character sits in the frame rather than floating.
  p.push(`<ellipse cx="50" cy="104" rx="46" ry="26" fill="#000000" opacity="0.14"/>`);

  // Shoulders, in the hood colour, so the head reads as attached to something.
  p.push(`<path d="M 16 100 Q 24 74 50 74 Q 76 74 84 100 Z" fill="${a.hood}"/>`);

  // Head.
  p.push(`<ellipse cx="50" cy="52" rx="27" ry="26" fill="${a.skin}"/>`);

  // Hood over the crown and down the sides. This is the silhouette that makes
  // every arcling the same creature.
  p.push(
    `<path d="M 23 54 A 27 27 0 0 1 77 54 L 77 46 A 27 30 0 0 0 23 46 Z" fill="${a.hood}"/>`
  );
  p.push(`<path d="M 23 46 A 27 27 0 0 1 77 46 L 77 40 A 27 27 0 0 0 23 40 Z" fill="${a.hood}"/>`);
  p.push(`<ellipse cx="50" cy="40" rx="27" ry="17" fill="${a.hood}"/>`);

  // Ears.
  p.push(`<circle cx="23" cy="55" r="4.4" fill="${a.skin}"/>`);
  p.push(`<circle cx="77" cy="55" r="4.4" fill="${a.skin}"/>`);

  // Eyes.
  const eye = (cx: number) => {
    switch (a.eyes) {
      case 1: // wide
        return (
          `<ellipse cx="${cx}" cy="55" rx="7" ry="7.4" fill="#FFFFFF"/>` +
          `<circle cx="${cx + gx}" cy="${55 + gy}" r="3.3" fill="#111827"/>` +
          `<circle cx="${cx + gx - 1.2}" cy="${53.6 + gy}" r="1.2" fill="#FFFFFF"/>`
        );
      case 2: // wink on the left only
        return cx < 50
          ? `<path d="M ${cx - 6} 55 Q ${cx} 60 ${cx + 6} 55" stroke="#111827" stroke-width="2.4" fill="none" stroke-linecap="round"/>`
          : `<ellipse cx="${cx}" cy="55" rx="6" ry="6.4" fill="#FFFFFF"/>` +
              `<circle cx="${cx + gx}" cy="${55 + gy}" r="3" fill="#111827"/>` +
              `<circle cx="${cx + gx - 1.1}" cy="${53.7 + gy}" r="1.1" fill="#FFFFFF"/>`;
      case 3: // dead / x eyes
        return (
          `<path d="M ${cx - 4} 51 L ${cx + 4} 59 M ${cx + 4} 51 L ${cx - 4} 59" stroke="#111827" stroke-width="2.6" stroke-linecap="round"/>`
        );
      case 4: // side eye
        return (
          `<ellipse cx="${cx}" cy="55" rx="6.4" ry="5.4" fill="#FFFFFF"/>` +
          `<circle cx="${cx + 2.6}" cy="55" r="2.9" fill="#111827"/>` +
          `<circle cx="${cx + 1.6}" cy="53.9" r="1.05" fill="#FFFFFF"/>`
        );
      default:
        return (
          `<ellipse cx="${cx}" cy="55" rx="6.2" ry="6.6" fill="#FFFFFF"/>` +
          `<circle cx="${cx + gx}" cy="${55 + gy}" r="3" fill="#111827"/>` +
          `<circle cx="${cx + gx - 1.1}" cy="${53.7 + gy}" r="1.1" fill="#FFFFFF"/>`
        );
    }
  };
  p.push(eye(39), eye(61));

  // Mouth.
  const M = [
    `<path d="M 43 67 Q 50 72 57 66" stroke="#111827" stroke-width="2.2" fill="none" stroke-linecap="round"/>`, // smirk
    `<path d="M 41 65 Q 50 75 59 65 Z" fill="#111827"/><path d="M 43 66 Q 50 70 57 66 Z" fill="#FFFFFF"/>`, // grin
    `<path d="M 44 68 L 56 68" stroke="#111827" stroke-width="2.2" stroke-linecap="round"/>`, // flat
    `<ellipse cx="50" cy="68" rx="4" ry="5" fill="#111827"/>`, // oh
    `<path d="M 42 65 Q 50 73 58 65 Z" fill="#111827"/><path d="M 47 70 Q 50 77 53 70 Z" fill="#FB7185"/>`, // tongue
    `<path d="M 43 66 Q 50 71 57 66 Z" fill="#111827"/><path d="M 46 68 L 47.6 72 L 49 68 Z" fill="#FFFFFF"/>`, // fang
  ];
  p.push(M[a.mouth]);

  // Eyewear, drawn over the eyes.
  if (a.eyewear === 1) {
    p.push(
      `<rect x="30" y="49" width="18" height="11" rx="2.5" fill="#111827"/>` +
        `<rect x="52" y="49" width="18" height="11" rx="2.5" fill="#111827"/>` +
        `<path d="M 48 54 L 52 54" stroke="#111827" stroke-width="2.4"/>`
    );
  } else if (a.eyewear === 2) {
    p.push(
      `<circle cx="61" cy="55" r="8.6" fill="none" stroke="#F2B705" stroke-width="2.2"/>` +
        `<path d="M 61 64 L 63 74" stroke="#F2B705" stroke-width="1.6"/>`
    );
  } else if (a.eyewear === 3) {
    p.push(`<rect x="28" y="48" width="44" height="9" rx="4.5" fill="#22D3EE" opacity="0.82"/>`);
  }

  // Headwear, drawn over the hood.
  if (a.head === 1) {
    // bandana, the anarchist read
    p.push(
      `<path d="M 23 40 Q 50 26 77 40 L 77 45 Q 50 33 23 45 Z" fill="#DC2626"/>` +
        `<path d="M 77 42 L 88 48 L 79 50 Z" fill="#DC2626"/>`
    );
  } else if (a.head === 2) {
    p.push(
      `<path d="M 24 40 A 26 26 0 0 1 76 40 Z" fill="#111827"/>` +
        `<rect x="46" y="36" width="26" height="5" rx="2.5" fill="#111827"/>`
    );
  } else if (a.head === 3) {
    p.push(`<ellipse cx="50" cy="21" rx="15" ry="4.4" fill="none" stroke="#FDE68A" stroke-width="3"/>`);
  } else if (a.head === 4) {
    p.push(
      `<path d="M 29 34 Q 24 20 34 22 Q 36 29 34 35 Z" fill="#F8FAFC"/>` +
        `<path d="M 71 34 Q 76 20 66 22 Q 64 29 66 35 Z" fill="#F8FAFC"/>`
    );
  }

  // Rare extras.
  if (a.rare === 1) {
    p.push(`<circle cx="79" cy="76" r="7" fill="#F2B705"/><text x="79" y="80" font-size="9" text-anchor="middle" fill="#111827" font-family="monospace">$</text>`);
  } else if (a.rare === 2) {
    p.push(`<path d="M 18 30 L 21 22 L 24 30 L 32 33 L 24 36 L 21 44 L 18 36 L 10 33 Z" fill="#FDE68A"/>`);
  } else if (a.rare === 3) {
    p.push(`<path d="M 74 24 q 6 -8 12 0 q 6 8 -6 14 q -12 -6 -6 -14 Z" fill="#FB7185"/>`);
  }

  return (
    `<svg viewBox="0 0 100 100" width="${size}" height="${size}" role="img" ` +
    `aria-label="Generated avatar" xmlns="http://www.w3.org/2000/svg">${p.join("")}</svg>`
  );
}
