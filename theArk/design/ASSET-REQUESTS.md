# THE ARK, Asset Requests

Everything the design system needs that cannot be built in CSS. Each item lists why it is needed, exact dimensions, format, and the acceptance test.

Source files inspected, 29 August 2026:

| File | Dimensions | Pixel format | Alpha |
|---|---|---|---|
| `theArk/logo.png` | 1024 x 559 | `Format24bppRgb` | **None** |
| `theArk/memesgoingtoship.png` | 1024 x 894 | `Format24bppRgb` | **None** |
| `theArk/mockup-site.png` | 1024 x 572 | `Format24bppRgb` | None (reference only) |

---

## 1. The blocker: `logo.png` cannot go in the navbar

This is the one item that stops the header from being built as designed, so it is first.

**Three separate problems, all in the same file.**

1. **No alpha channel.** The file is 24-bit RGB, so the slate `#2E3638` behind the mark is baked into the pixels. Dropped onto the `#11141B` navbar it renders as a visible lighter rectangle around the mark. Keying the slate out after the fact does not work either, because the gold has anti-aliased edges that already carry slate mixed into them, and knocking those out leaves a dark fringe on every curve of the hull.
2. **The lettering does not read.** The three glyphs built into the roof are meant to read "ARK". The first two forms are near-identical and the crossbar geometry makes the mark read as **"AAK"** at full size. At navbar scale the distinction is gone entirely.
3. **It dissolves small.** The roof lettering is fine gold strokes on gold. Below roughly 60px the strokes merge into a solid blob and the mark loses its silhouette. The navbar needs it at 36px.

**The decision.** The navbar carries the mark only, with no "THE ARK" wordmark text beside it, so the mark has to survive at 36px on its own. It cannot do that while it is carrying letters. So the letters come out, and the navbar mark becomes a **compact circular roundel** built from the two shapes that actually are legible at small size: the gold hull and the peaked roof. The mockup already uses a roundel in this position, so this is a refinement of an existing decision rather than a new direction.

`logo.png` stays useful as the large horizontal mark for the footer, documentation covers and social headers, once it is re-exported with transparency. It just cannot be the navbar mark.

---

## 2. Request A, the roundel mark (highest priority)

The primary identity mark. Everything else in this document is downstream of it.

**Construction.** Inside a circular gold rule, the ark's gold hull sitting low, with the peaked roof rising above it. **No letters anywhere in the mark.** Two shapes only, reading as a silhouette. Keep the hull's two horizontal plank lines from the current logo, because they are what makes the shape read as a boat rather than a bowl, but thicken them so they survive at 36px.

| Spec | Value |
|---|---|
| Format | **SVG**, plus PNG raster fallbacks |
| Master SVG | `ark-roundel.svg`, 64 x 64 viewBox, no embedded raster, no filters, no clip paths that need a defs block |
| PNG sizes | 512, 256, 128, 64, all square, transparent |
| Colour | Gold on transparent. Single flat `#C89848` for the small master; the large master may use the metallic ramp `#E7CF75` to `#C89848` to `#7B5A37`, top to bottom |
| Ring | 2px stroke at the 64px viewBox, so it scales proportionally |
| Safe area | The hull and roof occupy no more than 68% of the circle's diameter. The remaining 32% is the ring and its clear space |
| Stroke floor | No stroke thinner than 1.5px at a 36px render. Any detail finer than that gets removed rather than thinned |
| Background | **Fully transparent.** No slate, no white, no rounded-rect plate |

**Acceptance test.** Render `ark-roundel.svg` at 36px, 28px and 24px directly onto `#11141B`. At all three sizes the boat silhouette must still be readable, there must be no visible rectangle or halo around the mark, and no two shapes may have merged. If it fails at 24px, that is acceptable; if it fails at 36px, the mark is not finished.

Also supply a **single-colour flat variant**, `ark-roundel-flat.svg`, with no ramp and no interior detail beyond the hull outline and roof. This is the version that goes into the favicon and the seal glyph, where the ramp becomes mud.

---

## 3. Request B, `logo.png` re-export with transparency

The existing horizontal mark, cleaned up. Not for the navbar, but needed for the footer, the docs cover, and the OG image.

| Spec | Value |
|---|---|
| File | `ark-logotype.png` and `ark-logotype.svg` |
| Dimensions | 2048 wide, height proportional, roughly 1118 |
| Format | **32-bit PNG with a real alpha channel**, `Format32bppArgb`. The slate `#2E3638` must be gone, not painted over in `#11141B` |
| Edges | Re-render from the source artwork rather than keying the flattened PNG, so the anti-aliased edges carry gold-to-transparent instead of gold-to-slate |
| Lettering | Either fix the glyphs so they unambiguously read **ARK**, or remove them and set "THE ARK" in Playfair Display 600 beside the mark. Either is fine; leaving them reading "AAK" is not |

**Acceptance test.** Composite it onto `#101318`, `#11141B`, and a mid-grey. No rectangle, no dark fringe on the hull curve, at any of the three.

---

## 4. Request C, favicon and app icon set

Derived from `ark-roundel-flat.svg`, not from `logo.png`.

| File | Size | Format | Notes |
|---|---|---|---|
| `favicon.svg` | scalable | SVG | The flat roundel. Include a `prefers-color-scheme: dark` rule inside the SVG if the mark needs to lighten on dark browser chrome |
| `favicon-32.png` | 32 x 32 | PNG-32 | Transparent |
| `favicon-16.png` | 16 x 16 | PNG-32 | **Hand-tuned, not auto-downscaled.** At 16px the roof and the hull will merge if scaled mechanically. Redraw as roof-triangle over hull-arc with a clear 1px gap |
| `apple-touch-icon.png` | 180 x 180 | PNG-24 | **Opaque**, on `#11141B`. iOS does not honour transparency here and will fill it white |
| `icon-192.png` | 192 x 192 | PNG-32 | Web manifest |
| `icon-512.png` | 512 x 512 | PNG-32 | Web manifest |
| `icon-maskable-512.png` | 512 x 512 | PNG-32 | Android maskable. The mark must sit inside the central 409px safe circle, which is 80% of the width, with `#11141B` filling the rest |

**Acceptance test.** Open the site in a browser tab beside ten other tabs and pick it out at a glance. If the 16px icon reads as an indistinct gold smudge, it needs the hand-tuned redraw.

---

## 5. Request D, the hero painting at usable resolution

**This is the second real blocker.** `memesgoingtoship.png` is 1024 x 894. The hero banner is 1440 x 320 at the `xl` breakpoint, which needs **2880 x 640** for a 2x display. Cropping a 4.5:1 banner out of a 1024-wide source yields about 1024 x 227, which then has to be upscaled 2.8x to fill the slot. It will look soft and slightly mushy exactly where the brand's whole argument lives, in the paint handling.

| Spec | Value |
|---|---|
| File | `hero-ark.jpg` |
| Minimum width | **3200px**, 3840px preferred |
| Aspect | Deliver the **full uncropped composition** at that width, not a pre-cropped banner. The design crops in CSS with `object-position: center 42%`, and the mobile crop is different from the desktop crop |
| Format | JPEG at quality 82 for the raster, plus an AVIF or WebP sibling. Target under 400KB for the desktop variant |
| Colour | sRGB, embedded profile |

Two acceptable ways to get there:

1. **Re-generate the composite at higher resolution** from whatever produced `memesgoingtoship.png`. Preferred, because the meme figures get redrawn at full resolution rather than interpolated.
2. **Recomposite over the museum plate.** Hicks painted *Noah's Ark* in 1846 and the work is long out of copyright, so a high-resolution museum scan can be used as the base plate, with the meme figures repainted onto the procession at that scale. This gives the best paint texture, and it is the version worth having if the painting ever goes on a physical print. **Verify the holding institution and the specific scan's licence before commissioning this**, since reproduction terms are set per image by whoever holds the plate, not by the age of the painting.

A plain 4x AI upscale of the existing 1024px file is the fallback, not the plan. It will smooth out the brushwork, which is the one thing this image is carrying.

### Do not substitute a generated painting

Worth recording, because it was tried. Asking an image model for "Edward Hicks' Noah's Ark" returns **a photograph of a framed canvas hanging on a white studio wall**, complete with an ornate dark frame and a pale backdrop to the right of it. Dropped into a full-bleed hero, that backdrop reads as a rendering bug: a large pale rectangle covering the right of the banner. It also comes back as a plain Noah's Ark with no memes in the procession, which discards the entire brand conceit.

So the hero image has to come from `memesgoingtoship.png` or its higher-resolution successor. Whatever is delivered must be **the painting surface only**: no frame, no wall, no drop shadow, no perspective, cropped to the canvas edge, and with the memes present in the animal procession.

**Also needed from the same source:** a `hero-ark-mobile.jpg` crop, 1200 x 900, framed tighter on the gangplank and the animals at the ark's door, since the wide landscape reads as an empty grey field at 375px.

---

## 6. Request E, the two texture masks

Small, cheap, and both are load-bearing for the matte-oil feel.

**`grain-128.png`**

| Spec | Value |
|---|---|
| Size | 128 x 128, seamlessly tiling |
| Format | PNG-8 greyscale, under 8KB |
| Content | Fine monochrome film grain, roughly mid-grey mean, no visible directional structure and no repeating cluster that becomes obvious when tiled across 1440px |
| Use | Global overlay at `opacity: 0.035`, `mix-blend-mode: overlay` |

**`seal-distress.png`**

| Spec | Value |
|---|---|
| Size | 800 x 800 |
| Format | PNG-8 greyscale, under 40KB |
| Content | An irregular speckle and scuff pattern that knocks out roughly **12% of the ink area** when used as a `mask-image`. Uneven, with a few larger scuffs and many fine specks, like a rubber stamp pressed on textured card. White is ink kept, black is ink removed |
| Use | The GRADUATED seal, at `mask-size: cover` |

The same mask is used on every seal on the page, deliberately. A per-card random mask reads as a rendering bug rather than as a stamp.

---

## 7. Request F, the seal glyph

A tiny mark used inside the tax badge kicker and the immutability notice, at 16px and 40px respectively.

| Spec | Value |
|---|---|
| File | `ark-seal-glyph.svg`, 24 x 24 viewBox |
| Content | A double-ring circle with the flat roundel silhouette inside it, no text |
| Colour | `currentColor`, so it inherits `--ark-gold` or `--ark-gold-lo` from context |
| Stroke | 1.5px at the 24px viewBox, non-scaling stroke off |

---

## 8. Request G, social and share images

| File | Size | Format | Content |
|---|---|---|---|
| `og-default.jpg` | 1200 x 630 | JPEG q82 | The hero crop with the scrim, the tagline in Playfair, and `ark-logotype` bottom-left |
| `og-token.jpg` | 1200 x 630 | JPEG q82 | Template for a per-token card. Leave a 400 x 400 transparent-safe region at the left for the token avatar and a clear band at the bottom-right for the GRADUATED seal |
| `twitter-card.jpg` | 1200 x 600 | JPEG q82 | Same as `og-default`, re-cropped |

---

## 9. Fonts

No commission needed, both are open licence and available from Google Fonts. Self-host rather than hotlinking, and subset.

| Family | Weights | Subset |
|---|---|---|
| Playfair Display | 400, 500, 600 | Latin, plus `$`, `%`, digits, and the caret glyphs `▲` `▼` if they are set in the serif anywhere |
| Inter | 400, 500, 600 | Latin, plus `$`, `%`, `×`, `…` |

Ship `woff2` only, `font-display: swap`, and preload the two faces used above the fold, which are Playfair 600 and Inter 500.

Do not add a monospace family. The absence of one is intentional, and `font-variant-numeric: tabular-nums` on Inter covers the column alignment that monospace usually handles.

---

## 10. Priority order

1. **Request A**, the roundel. Blocks the navbar, which blocks every screen.
2. **Request D**, the hero at resolution. Blocks the home page looking finished.
3. **Request C**, favicons. Blocks launch, trivial once A exists.
4. **Request E**, the two masks. Blocks the GRADUATED seal, which is the most characterful component in the product.
5. **Request B**, the logotype re-export. Needed for the footer and share images, not for the navbar.
6. **Requests F and G.** Polish, and both are quick once A is done.
