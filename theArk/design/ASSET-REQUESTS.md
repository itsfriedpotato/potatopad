# THE ARK, Asset Requests

Status of every non-CSS asset the design system needs. Rewritten 29 August 2026 against the
files actually on disk, not against what was planned.

**The headline change.** The original version of this document opened with a blocker: `logo.png`
had no alpha channel, so the mark could not sit on the navbar, and a transparent logo needed
commissioning. **The user has supplied that transparent file.** That request is closed. A full set
of logo, roundel, favicon and hero assets has been derived from it and now lives in
`ark-web/public/brand/`, served at `/brand/<file>`.

What remains open is smaller and more specific than what came before, and it is listed in section 5.

---

## 1. What exists right now

Everything in `ark-web/public/brand/`, measured with Pillow on 29 August 2026.

| File | Pixels | Mode | Real alpha | Size | Derived from |
|---|---|---|---|---|---|
| `ark-logo.png` | 118 x 92 | RGBA | **Yes** | 17KB | `logo-removebg-preview.png` |
| `ark-roundel.png` | 512 x 512 | RGBA | **Yes** | 111KB | `logo-removebg-preview.png` |
| `ark-favicon-32.png` | 32 x 32 | RGBA | **Yes** | 2.4KB | `ark-roundel.png` |
| `ark-favicon-180.png` | 180 x 180 | RGBA | **Yes** | 26KB | `ark-roundel.png` |
| `hero-ark.png` | 1600 x 520 | RGB | No | 1.14MB | `memesgoingtoship.png` |
| `hero-ark-mobile.png` | 800 x 520 | RGB | No | 690KB | `memesgoingtoship.png` |
| `hero-ark-full.png` | 1024 x 894 | RGB | No | 1.31MB | `memesgoingtoship.png` |
| `ark-logo-original.png` | 1024 x 559 | RGB | No | 173KB | byte-identical copy of `logo.png` |

"Real alpha" means RGBA mode **and** an alpha band that is actually not fully opaque. All four
logo assets were confirmed to have alpha ranging the full 0 to 255, not a fake RGBA wrapper.

### The source files these come from

| File | Pixels | Mode | Notes |
|---|---|---|---|
| `theArk/logo-removebg-preview.png` | 676 x 369 | RGBA | User supplied. The good one. Gold mark occupies only 242 x 188 of the canvas |
| `theArk/logo.png` | 1024 x 559 | RGB | The original, slate `#2E3638` baked in. Gold mark occupies 365 x 282 |
| `theArk/memesgoingtoship.png` | 1024 x 894 | RGB | The hero painting. No frame, no wall, memes present |

---

## 2. Dark ground verification

Every asset claiming transparency was composited with Pillow onto all four grounds the site
actually uses, then inspected at full size and at 4x. Page `#101318`, navbar `#11141B`,
card `#272A2F`, plus mid grey `#808080` as a control.

**Result: all four logo assets pass on all three dark grounds.** No rectangular halo, no light
fringe, no leftover slate.

The specific failure that was expected here, a 1 to 2px light fringe left by background removal on
gold against slate, **was looked for and is not present.** The numbers, for the record:

- Alpha on the outer 1px frame of `logo-removebg-preview.png` is **0** on all four edges, so there
  is no leftover background rectangle.
- Of 6,739 partially transparent pixels, **29** are within tolerance of slate `#2E3638`, and only
  **5** have blue greater than or equal to red, which is the signature of slate contamination. Gold
  has red well above blue.
- **Zero** fully opaque pixels are slate coloured.

The key is clean. No alpha erosion was applied, and none is needed. Eroding it would have eaten
real gold edge to fix a problem that does not exist.

**One real artefact, below threshold.** The original artwork had a soft drop shadow, and that
shadow survived into the alpha as a band of very low alpha pixels roughly 3 to 4px outside the
opaque silhouette, wider than the 1 to 1.5px that antialiasing alone would produce. On the mid grey
control it is faintly visible as a darker ring. On page, navbar and card it is invisible, mean
channel deviation from the ground colour under 10 out of 255. Since the site is dark everywhere,
this is recorded and left alone. It would need attention only if the mark is ever placed on a
light background.

### Legibility at the sizes actually used

Rendered directly onto `#11141B` at real pixel sizes and inspected.

| Asset | 46px | 36px | 32px | 24px | 16px |
|---|---|---|---|---|---|
| `ark-logo.png` | Passes | Hull reads, roof letters merging | n/a | Silhouette only | n/a |
| `ark-roundel.png` | Passes | Ring and hull read, interior merged | Passes | Marginal | **Fails** |

`Nav.tsx` renders `ark-logo.png` at 46px tall, which is its best case, and it holds there. At 16px
the roundel is a gold ring around an indistinct smudge.

---

## 3. Closed. Do not re-commission these

**Request B, the transparent logo re-export.** Closed by the user's `logo-removebg-preview.png`.
The alpha is genuine and the key is clean.

**The navbar blocker.** `ark-logo.png` is trimmed flush to the mark, so the mark fills the height
it is given. This matters more than it sounds: the untrimmed source wastes 49% of its canvas
height on transparent padding, and had it shipped untrimmed, the ark would have rendered about
30 x 23px inside its 46px navbar slot instead of filling it.

**Request D, the hero, partially.** Three crops now exist, all taken from the meme painting, and all
three were composited onto `#11141B` and inspected. All are painting surface only: no frame, no
wall, no drop shadow, no letterboxing, and the memes are present in the procession.
`hero-ark-full.png` is the uncropped composition at native resolution and is pixel for pixel as
sharp as the source. `hero-ark.png` at 1600 x 520 holds the whole procession, the gangplank, the
ark hull and the CryptoPunk in the doorway, with no sky and no storm cloud mass pulled into frame.
`hero-ark-mobile.png` is framed tight on the gangplank and the animals, as asked for, and is
slightly downsampled from native rather than enlarged.

**The stock photo mistake.** `design/assets/hero-ark-draft.png` has been **deleted**. It was a
photograph of a framed canvas of a different, meme free Noah's Ark, hung on a pale studio wall,
complete with an ornate dark frame. Dropped into a full bleed hero the pale wall read as a
rendering bug. It was never usable and it is gone. Do not regenerate it, and do not ask an image
model for "Edward Hicks' Noah's Ark" expecting anything better, because that prompt is what
produced it.

---

## 4. Fix these before launch. No human needed

Cheap corrections to assets that already exist.

1. **`ark-logo-original.png` should not be in `public/`.** It is a byte-identical copy of
   `logo.png`, which is reference only, and `public/brand/` is served, so it is currently
   downloadable at `/brand/ark-logo-original.png`. It is the slate backed version with no alpha,
   so anyone who finds it gets the wrong logo. Delete it, or move it to `theArk/` where the other
   references live.

2. **The hero files are PNG and total about 3.1MB.** The budget in this document has always been
   JPEG quality 82, under 400KB per variant, with an AVIF or WebP sibling. `hero-ark.png` alone is
   1.14MB for a decorative background, which is roughly three times its budget on its own.
   Re-encode all three as JPEG, keep PNG only if something genuinely needs lossless. This is the
   single largest page weight item in the project.

3. **`ark-favicon-180.png` has transparent corners.** It is intended as the apple touch icon, and
   iOS does not honour transparency there, it composites onto white. The dark disc would sit in a
   white square. Flatten it onto `#11141B` so it is fully opaque.

4. **`Nav.tsx` declares `width={132} height={72}`** but the asset is 118 x 92. The aspect ratios do
   not match, 1.83 against 1.28, so `object-contain` letterboxes the mark inside a box wider than
   it needs. Harmless visually, but the declared numbers should match the file. Left unedited here
   because this pass does not touch TypeScript.

5. **`design/index.html` line 111 links to `assets/hero-ark-draft.png`**, which is now deleted, so
   that link is dead. The same file's footer still says a transparent roundel "needs
   commissioning", which is no longer true.

---

## 5. Still genuinely needs a human

Three things, and the first one is the reason the other two cannot be fixed by resampling.

### 5.1 The resolution ceiling on the mark

Everything gold on the site descends from one small bitmap. The transparent file the user supplied
is 676 x 369, and the gold mark inside it is only **242 x 188 pixels of real detail**. That is the
entire budget. `ark-roundel.png` at 512 x 512 and every favicon below it are enlargements of those
242 pixels.

Worth knowing: the **original `logo.png` holds more detail than the transparent version does**. Its
gold mark measures 365 x 282, about 1.5x more linear resolution, because the background removal was
run on a downscaled copy. So there is a free improvement available. Re-run the background removal
on the full 1024 x 559 `logo.png` rather than on the 676px copy, and every derived asset gets
sharper at no design cost.

Beyond that, a genuinely crisp mark at any size means **a redrawn vector**. There is no SVG in the
set at present, and Requests A, B and F all asked for one.

### 5.2 The mark still reads "AAK"

Unchanged, and confirmed again by eye at 4x. The three glyphs built into the roof are meant to read
**ARK**. The first two forms are near identical and the middle one does not resolve as an R, so at
full size it reads **AAK**, and below roughly 36px the strokes merge into a solid mass and it reads
as nothing at all.

The original recommendation stands and has not been carried out: either fix the glyphs so they
unambiguously read ARK, or take the letters out entirely and set "THE ARK" in Playfair Display 600
beside the mark.

Note that `ark-roundel.png` **kept the lettering**, which the roundel specification explicitly
asked it not to do. The reasoning behind "no letters anywhere in the mark" was that letters are the
first thing to dissolve at small sizes, and that is exactly what the size table in section 2 shows
happening. The roundel is fine at 32px and above. It fails at 16px. A letterless silhouette, hull
and roof only, would survive there.

This is a drawing decision, not a processing one, which is why it needs a person.

### 5.2b The roundel has no clear space, and that blocks the maskable icon

Measured: the ink in `ark-roundel.png` fills the full 512 x 512, and alpha on the outer 1px frame
peaks at 173, so **the gold ring is clipped flush against the canvas edge on all four sides.** The
roundel specification asked for the opposite, the hull and roof inside 68% of the diameter with the
remaining 32% given to the ring and its clear space.

On the dark grounds this looks fine today, because the ring simply runs to the edge of the image
box. It has two consequences worth knowing before someone tries to fix them by resampling:

- `icon-maskable-512.png` needs the mark inside the central 409px safe circle, which is 80% of the
  width. A full bleed roundel cannot produce that by scaling, because there is no margin to scale
  into. It has to be re-rendered at a smaller inscribed diameter on a 512 canvas.
- Any container with a `border-radius`, or any platform that rounds icon corners, will shave the
  ring rather than leave it intact.

Re-rendering the roundel with the mark inscribed at roughly 84% of the canvas fixes both, and can
be done at the same time as the letterless redraw above.

### 5.3 The hero at real resolution

`memesgoingtoship.png` at 1024 x 894 is all that exists, and the desktop banner needs more.
`hero-ark.png` is 1600 x 520, which means it was **upscaled about 1.56x** past the source. Measured
high frequency energy confirms it: mean absolute gradient 5.16 against the source's 5.75, so it is
measurably softer. `hero-ark-full.png` matches the source exactly at 5.75, and
`hero-ark-mobile.png` reads higher at 7.05 because it is a native crop that was downsampled
slightly rather than enlarged. So the softness is confined to the wide desktop banner, which is
also the one asset where it is most visible.

At the `xl` breakpoint the banner is 1440 x 320, so a 2x display wants 2880 x 640. To get there,
either regenerate the composite at 3200px or wider from whatever produced the original, or
recomposite the memes onto a high resolution museum scan of the 1846 Hicks painting. If the museum
route is taken, **verify the holding institution and that specific scan's licence first**, because
reproduction terms are set per image by whoever holds the plate, not by the age of the painting.

A 4x AI upscale of the existing file is the fallback, not the plan. It smooths out brushwork, and
the brushwork is the whole argument the image is making.

---

## 6. Not started

None of these were begun in this pass.

**Texture masks.** `grain-128.png`, 128 x 128 seamlessly tiling greyscale film grain, under 8KB,
used as a global overlay at `opacity: 0.035` with `mix-blend-mode: overlay`. And
`seal-distress.png`, 800 x 800 greyscale, under 40KB, an irregular speckle that knocks out roughly
12% of the ink area as a `mask-image` at `mask-size: cover`. White is ink kept, black is ink
removed. The same mask goes on every seal deliberately, because a per card random mask reads as a
rendering bug rather than as a stamp.

**Seal glyph.** `ark-seal-glyph.svg`, 24 x 24 viewBox, a double ring circle with the flat roundel
silhouette inside, no text, drawn in `currentColor` so it inherits the gold from context, 1.5px
stroke.

**The rest of the icon set.** `favicon.svg`, `favicon-16.png` hand tuned rather than
auto-downscaled, `icon-192.png`, `icon-512.png`, and `icon-maskable-512.png` with the mark inside
the central 409px safe circle. The 16px one needs the hand redraw for the reason section 2
measured: mechanical downscaling merges the roof into the hull. The maskable one cannot be derived
from the current `ark-roundel.png` at all, for the reason given in section 5.2b.

**Share images.** `og-default.jpg` and `twitter-card.jpg` at 1200 x 630 and 1200 x 600, the hero
crop with the scrim, tagline in Playfair, logotype bottom left. Plus `og-token.jpg` as a per token
template, leaving a 400 x 400 region clear at the left for the token avatar and a clear band bottom
right for the GRADUATED seal.

**Fonts.** No commission needed. Playfair Display 400, 500, 600 and Inter 400, 500, 600, both from
Google Fonts, self hosted and subset to Latin plus `$`, `%`, digits and the caret glyphs. Ship
woff2 only, `font-display: swap`, preload Playfair 600 and Inter 500. Do not add a monospace
family, the absence is intentional and `font-variant-numeric: tabular-nums` covers column
alignment.

---

## 7. Priority order

1. **Re-run background removal on the full resolution `logo.png`.** Cheapest real improvement
   available, and everything else downstream inherits it.
2. **Fix or remove the "AAK" lettering, and produce a letterless roundel.** Blocks the 16px
   favicon and any small use of the mark.
3. **Re-encode the heroes as JPEG and delete `ark-logo-original.png` from `public/`.** Both are
   minutes of work.
4. **Flatten `ark-favicon-180.png`.** One line, prevents a white square on iOS.
5. **Hero at 3200px.** Blocks the home page looking finished at desktop.
6. **The two texture masks.** Block the GRADUATED seal, the most characterful component in the set.
7. **Remaining icons, seal glyph, share images.** Polish, and quick once the vector exists.
