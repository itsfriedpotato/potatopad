# THE ARK, Design System

**TheArk.fm, a memecoin launchpad on Arc chain.**
Version 1.0, August 2026. Written so a developer can build the three screens without ever seeing the mockup.

---

## 0. The brand in one paragraph

Edward Hicks painted *Noah's Ark* in 1846 in flat, matte, slightly naive oils. The Ark takes that painting and walks memes up the gangplank alongside the animals, in the same handling, at the same dignity. The result should read reverent and irreverent at once: ancient, mythic, salvational, and funny only because of what is being saved. It is inclusive, not a VIP club. Every meme gets a seat.

Two consequences for every design decision:

1. **Nothing glows.** This is oil paint and gold leaf, not neon. No glassmorphism, no box-shadow glow, no colour gradients except gold's own metallic ramp. Depth comes from value, grain, and a hairline rule.
2. **The vocabulary is load-bearing.** A token filling its bonding curve is **BOARDING**. A token that has filled it is **GRADUATED**, and that state is shown as a rotated, distressed rubber-stamp seal. Do not rename these to "progress" and "migrated" in code or copy.

---

## 1. Colour tokens

### 1.1 Core palette (sampled from the approved mockup, use exactly)

| Token | Hex | Role |
|---|---|---|
| `--ark-bg` | `#101318` | Page background |
| `--ark-nav` | `#11141B` | Navigation bar, footer, sticky action bars |
| `--ark-surface` | `#272A2F` | Card and panel surface |
| `--ark-gold` | `#C89848` | Primary gold. Buttons, active states, BOARDING fill, seal ink |
| `--ark-gold-hi` | `#E7CF75` | Gold highlight. Hover, top of the metallic ramp, emphasis text |
| `--ark-gold-lo` | `#7B5A37` | Gold shadow. Borders, bottom of the metallic ramp, deep seal ink |
| `--ark-text` | `#B1B1A9` | Warm bone. Body and primary readouts |
| `--ark-label` | `#8E8D8D` | Muted label grey |

### 1.2 Derived tokens (computed, not sampled)

| Token | Hex | Role |
|---|---|---|
| `--ark-surface-raised` | `#2F3238` | Inputs, slider tracks on cards, table row hover |
| `--ark-hairline` | `#35383E` | 1px dividers and default card borders |
| `--ark-track` | `#453B30` | Progress track behind any gold fill |
| `--ark-label-on-surface` | `#9A9994` | Muted label used **on `--ark-surface`**, see 1.4 |
| `--ark-gain` | `#7FB069` | Positive 24h change. A warm sap green, straight out of the painting's foliage |
| `--ark-loss` | `#E58B72` | Negative 24h change. A terracotta, the painting's clay bank |
| `--ark-alloc-creator` | `#E7CF75` | Donut segment, Creator Funds Wallet |
| `--ark-alloc-burn` | `#B0763C` | Donut segment, Buyback and Burn |
| `--ark-alloc-dividends` | `#7FB069` | Donut segment, Dividends |
| `--ark-danger` | `#E58B72` | Validation errors, shares the loss token deliberately |
| `--ark-on-gold` | `#101318` | Text and icons sitting on a gold fill |

### 1.3 The gold metallic ramp

The only gradient allowed in the system. Use it for the BOARDING fill, the primary button, and the roundel's hull.

```css
--ark-gold-ramp: linear-gradient(180deg, #E7CF75 0%, #C89848 46%, #7B5A37 100%);
```

For a horizontal progress fill, rotate to `90deg` and stop at `#C89848 100%` so the bar does not darken toward its leading edge.

### 1.4 Contrast, measured

The mockup shipped two accessibility defects. Both are fixed here, and the fixes are arithmetic rather than taste, so they are recorded with their measured ratios against `--ark-surface` (`#272A2F`).

**Defect 1, the 24h change values were unreadable.** The mockup used `#78827F` (green) and `#7A5A5E` (red) on `#272A2F`. Measured, those are **3.63:1** and **2.37:1**. Both fail the 4.5:1 AA threshold for normal text, and the red also fails the 3:1 floor that applies to non-text. The red is the worse of the two, and it is the one carrying loss information. Replacements:

| Pair | On `#272A2F` | On `#101318` | Verdict |
|---|---|---|---|
| `--ark-gain` `#7FB069` | **5.70:1** | 7.37:1 | Passes AA for normal text |
| `--ark-loss` `#E58B72` | **5.67:1** | 7.33:1 | Passes AA for normal text |

The two are matched within 0.03 of each other so neither direction visually dominates a grid of cards. Both stay warm: the green is a sap green rather than a screen green, the red is terracotta rather than crimson.

**Never encode direction by colour alone.** Every change value carries an explicit sign (`+` or `-`) and a caret glyph (`▲` / `▼`) at `0.85em`. A red-green colour-blind user reads the sign.

**Defect 2, the Market Cap column showed percentages.** In the mockup, `$DOGE` reads `+11.2%` under a "Market Cap" label while `$PEPEA` reads `+27.1M` under the same label. Market Cap is a dollar value. See 4.4 for the format rule.

Remaining measured ratios:

| Foreground | Background | Ratio | Use |
|---|---|---|---|
| `--ark-text` `#B1B1A9` | `--ark-surface` | 6.67:1 | Body, values |
| `--ark-text` `#B1B1A9` | `--ark-bg` | 8.62:1 | Body on page |
| `--ark-label` `#8E8D8D` | `--ark-bg` | 5.62:1 | Passes, use freely on the page |
| `--ark-label` `#8E8D8D` | `--ark-surface` | **4.35:1** | **Fails AA for normal text.** Do not use on cards |
| `--ark-label-on-surface` `#9A9994` | `--ark-surface` | 5.04:1 | The card-surface substitute |
| `--ark-gold` `#C89848` | `--ark-surface` | 5.51:1 | Passes AA for normal text |
| `--ark-gold` `#C89848` | `--ark-bg` | 7.13:1 | Passes |
| `--ark-gold-hi` `#E7CF75` | `--ark-surface` | 9.31:1 | Passes |
| `--ark-on-gold` `#101318` | `--ark-gold` `#C89848` | 7.13:1 | Primary button, passes |
| `--ark-gold` fill | `--ark-track` `#453B30` | 4.19:1 | Progress fill against its track, passes the 3:1 non-text floor |
| `--ark-track` `#453B30` | `--ark-surface` | 1.32:1 | Deliberately quiet. The track is an extent hint, not information |

`--ark-label` is the brand-supplied muted grey and is kept verbatim as a token, but it is 0.15 short of AA on the card surface. `--ark-label-on-surface` is the same hue nudged up until it passes. Use `--ark-label` on `--ark-bg` and `--ark-nav`, and `--ark-label-on-surface` on `--ark-surface`. This is the one place the design deviates from the sampled palette, and it deviates by four levels of lightness.

Because `--ark-track` is intentionally near-invisible against the card, **every progress bar must display its numeric percentage.** The bar is never the sole carrier of the value.

---

## 2. Typography

Two families. No monospace anywhere, which is deliberately unusual for a crypto product and is part of the brand.

| Family | Use |
|---|---|
| **Playfair Display** (fallback: `Cormorant Garamond, EB Garamond, Georgia, serif`) | Wordmark, hero, section heads, `$TICKER` strings, large numeric readouts |
| **Inter** (fallback: `system-ui, -apple-system, Segoe UI, sans-serif`) | Nav, labels, body copy, form controls, tabular data |

Weights loaded: Playfair Display 400 / 500 / 600, Inter 400 / 500 / 600. Nothing heavier. Playfair at 700+ loses its high-contrast thick-thin modulation at small sizes and starts to read as a generic slab.

### 2.1 Scale

| Token | Family / weight | Size / line-height | Letter-spacing | Use |
|---|---|---|---|---|
| `display-xl` | Playfair 600 | 56 / 1.05 | -0.01em | Hero headline |
| `display-lg` | Playfair 600 | 40 / 1.10 | -0.005em | Page titles |
| `display-md` | Playfair 600 | 28 / 1.15 | 0 | Section heads, token page ticker |
| `display-sm` | Playfair 600 | 20 / 1.20 | 0 | Card `$TICKER` |
| `serif-lede` | Playfair 400 | 20 / 1.40 | 0 | Hero subtitle |
| `serif-num` | Playfair 500 | 32 / 1.00 | 0 | Slider values, donut total |
| `body-lg` | Inter 400 | 16 / 1.50 | 0 | Long-form and notices |
| `body-md` | Inter 400 | 14 / 1.50 | 0 | Default body, helper text |
| `body-sm` | Inter 400 | 13 / 1.45 | 0 | Fine print |
| `label` | Inter 600 | 11 / 1.20 | 0.14em | ALL-CAPS micro labels |
| `label-lg` | Inter 600 | 12 / 1.20 | 0.12em | Nav links, tab labels, buttons |
| `data-lg` | Inter 500 | 18 / 1.20 | 0 | Primary numerics |
| `data-md` | Inter 500 | 14 / 1.20 | 0 | Card values, table cells |
| `data-sm` | Inter 500 | 12 / 1.20 | 0 | Percentages, secondary numerics |

### 2.2 Two non-negotiable type rules

**Every `data-*` token sets `font-variant-numeric: tabular-nums;`.** This is how the system gets column alignment in a price table without monospace. Inter ships proportional figures by default and a column of them wobbles. Set it once on a `.tabular` utility and apply it to every number that sits above or below another number.

**All-caps is always tracked.** `label` at `0.14em`, `label-lg` at `0.12em`, seal text at `0.18em`. Untracked all-caps in Inter looks cramped and instantly reads as a generic dashboard.

### 2.3 Section heads

A section head is `display-md` in `--ark-text`, followed by a 1px `--ark-hairline` rule that fills the remaining width with 16px of clear space on the left. Where a section head needs a kicker, the kicker is a `label` in `--ark-gold` sitting 8px above it.

---

## 3. Space, shape, and texture

### 3.1 Spacing scale

`4, 8, 12, 16, 20, 24, 32, 40, 48, 64, 80`. Nothing between, nothing outside. Card interior padding is 16 at mobile, 20 at desktop. Section rhythm is 48 between sections, 24 between a section head and its first control.

### 3.2 Radii

| Token | Value | Use |
|---|---|---|
| `--r-sm` | 4px | Inputs, pills, small buttons, progress bars |
| `--r-md` | 8px | Cards, panels |
| `--r-lg` | 12px | Hero banner, modal, the immutability notice |
| `--r-full` | 999px | Avatars, the seal, segmented-control thumbs |

### 3.3 Borders and elevation

There is no shadow in this system. Elevation is expressed as border and surface value only.

- Resting card: `background: --ark-surface; border: 1px solid --ark-hairline;`
- Hover card: `border-color: #4A4136;` plus a 120ms `background` lift to `#2C2F35`. No transform, no shadow, no scale.
- Featured / graduated card: `border: 1px solid --ark-gold;` and nothing else changes. The gold border plus the seal is the entire treatment.
- Focus ring, everywhere: `outline: 2px solid --ark-gold-hi; outline-offset: 2px;`. Never removed, never replaced with a colour change alone.

### 3.4 Grain

A single global grain overlay sells the matte-oil feel and costs one element.

```css
.grain::after {
  content: ""; position: fixed; inset: 0; pointer-events: none;
  background-image: url("/assets/grain-128.png");   /* 128x128 tiling monochrome noise */
  background-repeat: repeat; opacity: 0.035; mix-blend-mode: overlay; z-index: 9999;
}
```

Opacity stays between 0.03 and 0.05. Above that it reads as compression artefacts rather than canvas. Suppress it entirely under `prefers-reduced-transparency` and inside the chart canvas, where it interferes with thin candle wicks.

### 3.5 Icons

The system needs very few icons, and it must not pull in a third font family to get them. **Use Lucide, inline as SVG**, with `stroke-width: 1.5`, `stroke: currentColor`, and a 20px box (16px inside a `label`-sized row). Do not load Material Symbols; it is a webfont, it ships a fourth typeface, and its default weight is heavier than this system's line work.

The full icon inventory is: chevron (disclosure and select), copy, check (copy confirmation), external link, search, and the caret glyphs. The **carets on 24h change values are text**, `▲` and `▼` at `0.85em`, not icons, so they inherit the value's colour and sit on the text baseline. The **seal glyph** is not from an icon set at all; it is the bespoke `ark-seal-glyph.svg` described in the asset requests.

---

## 4. Components

### 4.1 Navigation bar

Height 64px, `background: --ark-nav`, `border-bottom: 1px solid --ark-hairline`, sticky at `top: 0`.

**The navbar carries the roundel mark only. There is no "THE ARK" wordmark text in the navbar.** This is a hard requirement. The mark is a 36px circular roundel inside a 44px hit target, linking to `/`. Give it `aria-label="The Ark, home"`, because with the wordmark gone the mark is the only accessible name available.

Layout: roundel at the left gutter; nav links centred at `label-lg` in `--ark-label` with `--ark-text` on hover and `--ark-gold` when active (plus a 2px `--ark-gold` underline sitting on the navbar's bottom border); primary CTA at the right gutter. Link order: **Board / Launches / Docs**. Gap between links, 32px.

### 4.2 Buttons

| Variant | Fill | Text | Border |
|---|---|---|---|
| Primary | `--ark-gold-ramp` | `--ark-on-gold`, `label-lg` | none |
| Primary hover | flat `--ark-gold-hi` | `--ark-on-gold` | none |
| Primary disabled | flat `#4A4136` | `#7C776E` | none |
| Secondary | transparent | `--ark-gold` | 1px `--ark-gold-lo` |
| Ghost | transparent | `--ark-label` | none, underline on hover |
| Destructive-ish (Reset) | transparent | `--ark-label` | 1px `--ark-hairline` |

Height 40px, horizontal padding 20px, radius `--r-sm`. Label is `label-lg`, so all-caps and tracked. The nav CTA reads **LAUNCH A TOKEN**.

Disabled buttons must never be the only signal that a form is invalid. Pair every disabled submit with a visible reason string next to it.

### 4.3 Token avatar

Circular, `--r-full`, `border: 1px solid --ark-hairline`. Sizes: 32px on a card, 24px in a table row, 56px on the token detail header. Always `object-fit: cover`. Fallback when the image fails: the flat `--ark-gold-lo` disc with the first two ticker letters in `display-sm` `--ark-gold-hi`.

### 4.4 Token card

The grid's atom. Fixed anatomy, top to bottom:

```
┌─────────────────────────────────┐
│ (32px avatar)  $TICKER          │   avatar + display-sm, 12px gap
│                                 │   20px gap
│ Market Cap        24h Change    │   label row, --ark-label-on-surface
│ $27.1M            ▲ +11.2%      │   value row, data-md
│                                 │   16px gap
│ BOARDING              79%       │   label + data-sm
│ ▓▓▓▓▓▓▓▓▓▓▓░░░░░░░░░░░░░░░░░░░ │   progress bar, 4px
└─────────────────────────────────┘
```

Surface `--ark-surface`, radius `--r-md`, padding 20px, border per 3.3. The label row and the value row are a two-column grid, left column left-aligned, right column right-aligned. Both value cells are `data-md` with `tabular-nums`.

**Market Cap format rule.** Always a dollar value, never a percentage. Compact notation with one decimal place and no space before the suffix: `$412.0K`, `$27.1M`, `$1.4B`. Below `$1,000`, print in full with a thousands separator and no decimals: `$864`. Under `$1`, print `<$1`. Never show a market cap and a percentage in the same cell.

**24h Change format rule.** Signed percentage, one decimal place, with the caret glyph: `▲ +11.2%` in `--ark-gain`, `▼ -4.3%` in `--ark-loss`. Exactly zero renders as `0.0%` in `--ark-label-on-surface` with no caret. Cap the display at `+999.9%`, showing `>+999%` beyond that, so a fresh launch cannot break the column.

Whole card is one link. Hover per 3.3. Focus ring per 3.3.

### 4.5 The BOARDING bar

One component, used in three places, and it must be literally the same component in code:

1. Bonding-curve progress on a token card
2. Bonding-curve progress on the token detail header
3. **Next-liquidation progress on the token detail page**

Anatomy:

```
LABEL                                    79%
▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓░░░░░░░░░░░░░░░░░░░░░░░░░░░
```

- Label: `label` token, `--ark-gold`, all-caps, tracked `0.14em`. Text is `BOARDING` in cases 1 and 2, `NEXT LIQUIDATION` in case 3.
- Value: `data-sm`, `--ark-text`, right-aligned, `tabular-nums`, integer percent with a `%` suffix.
- Bar: 4px tall, full width, radius `--r-sm`, 8px below the label row.
- Track: `--ark-track`. Fill: the gold ramp rotated to `90deg`, terminating at `#C89848`.
- Fill transition: `width 400ms cubic-bezier(0.2, 0, 0, 1)`. Respect `prefers-reduced-motion` by dropping to `0ms`.
- Minimum rendered fill: 2% of track width whenever the true value is above 0, so a 0.3% curve still shows a visible seat taken.

Accessibility: `role="progressbar"` with `aria-valuenow`, `aria-valuemin="0"`, `aria-valuemax="100"`, and `aria-label` carrying a full sentence, for example `"Boarding, 79 percent of the bonding curve filled"` or `"Next liquidation, 78 percent of the threshold reached"`.

At 100% on the curve, the card swaps to the graduated variant and the bar is replaced by the seal. Never show a full BOARDING bar and a GRADUATED seal at the same time.

### 4.6 The GRADUATED seal

The most characterful component in the product. It is a rotated, distressed, circular rubber stamp that overlaps the card's top-right corner, as though someone in a customs house pressed it onto the card. Build it, do not source it as a flat image, because it must scale and must carry live text.

| Property | Value |
|---|---|
| Diameter | 74px on a card, 96px on the token detail header, 56px in a dense table row |
| Position | `position: absolute; top: -14px; right: -14px;` so roughly a fifth of the seal hangs outside the card |
| Rotation | `transform: rotate(-12deg);` Fixed, never randomised. A different angle per card reads as a bug |
| Outer ring | 2px solid `--ark-gold` |
| Inner ring | 1px solid `--ark-gold`, inset 5px from the outer |
| Interior | transparent. The card surface shows through. The seal is ink, not a badge |
| Ink colour | `--ark-gold` at `opacity: 0.92` |
| Centre text | `GRADUATED`, Inter 600, 9px on the 74px size, tracked `0.18em`, two lines are not permitted, shrink the size before wrapping |
| Upper arc text | `THE ARK`, 6px, tracked `0.24em`, set on a path along the inner ring, baseline outward |
| Lower arc text | `SEAL OF PASSAGE`, 6px, tracked `0.24em`, set on a path along the inner ring, baseline inward so it reads left to right |
| Divider | Two 1px `--ark-gold` rules, 18px wide, centred, 5px above and below the centre text |
| Distress | An 800x800 monochrome speckle mask applied as `mask-image` at `mask-size: cover`, knocking out roughly 12% of the ink in irregular patches. The same mask on every seal |
| Stacking | `z-index: 2` above the card body |

At the 56px size, drop the two arc texts and keep the rings plus `GRADUATED` at 7px. Below 48px, do not render the seal at all; use a `label`-sized gold `GRADUATED` chip instead.

Accessibility: the seal is decorative once the card already announces its state. Mark the SVG `aria-hidden="true"` and put the real information in a visually hidden span inside the card: `"Graduated, this token has left the bonding curve."`

Motion: on card entry, the seal may animate once, `scale(1.14) rotate(-12deg)` to `scale(1) rotate(-12deg)` over 180ms with `opacity 0 to 0.92`, like a stamp coming down. Never loop it. Disabled entirely under `prefers-reduced-motion`.

### 4.7 Slider with linked numeric input

Used for both tax rates and all three allocations.

```
Buy tax                                    [ 5.0 ] %
────────────●──────────────────────────────────────
0%                                              10%
```

- Row 1: label at `body-md` `--ark-text` on the left; on the right a numeric input, 72px wide, 36px tall, `--ark-surface-raised` fill, 1px `--ark-hairline` border, radius `--r-sm`, text `data-lg` right-aligned with `tabular-nums`, followed by a static `%` in `--ark-label-on-surface`.
- Row 2: the track, 4px tall, radius `--r-sm`, `--ark-track`, with the portion left of the thumb filled by the gold ramp.
- Thumb: 16px circle, flat `--ark-gold`, 2px `--ark-bg` ring so it separates from the fill. On focus, the standard gold-hi focus ring.
- Row 3: min and max captions at `body-sm` `--ark-label-on-surface`.

Tax sliders: range 0 to 10, step 0.1, displayed with one decimal. The underlying value is basis points, so 5.0% is 500 bps and the maximum is 1000 bps. Reject typed values above 10 by clamping on blur rather than blocking keystrokes.

Allocation sliders: range 0 to 100, step 1, displayed as whole percent. Underlying value is basis points out of 10000.

The numeric input and the slider are one controlled value. Typing commits on blur or Enter. Dragging updates continuously. Arrow keys move one step, Shift+Arrow moves ten steps, Home and End jump to the bounds.

### 4.8 Allocation donut

- 180px outer diameter, 28px ring thickness, so a 124px hole.
- Starts at 12 o'clock, runs clockwise, segments in fixed order: Creator Funds Wallet, Buyback and Burn, Dividends.
- 2px `--ark-surface` gap between segments so adjacent colours never touch.
- Segment colours per 1.2. **Colour is never the only channel:** each segment also carries a fill pattern, solid for Creator, 45-degree 3px hatch for Buyback and Burn, 2px dot grid for Dividends, and the legend repeats the pattern in its swatch.
- Centre: the running total in `serif-num`. `--ark-gold` when the total is exactly 100, `--ark-danger` otherwise. Under it, the word `TOTAL` in `label` `--ark-label-on-surface`.
- Any allocation at 0% contributes no arc and its legend row drops to `opacity: 0.45`.
- When the total is not 100, the donut renders the segments proportionally to their raw values against a 100 baseline, leaving a `--ark-track` remainder arc when under and clipping at the full circle when over. Do not normalise the segments to sum to a full circle, because that hides the error the user needs to see.
- Legend sits to the right at desktop, below at mobile. Each row: 12px pattern swatch, label at `body-md` `--ark-text`, ark sublabel at `label` `--ark-label-on-surface`, value at `data-md` right-aligned.

Accessibility: the donut SVG is `aria-hidden`; the legend is the accessible representation and is a real list.

**One deliberate collision to be aware of.** `--ark-alloc-dividends` and `--ark-gain` are the same value, `#7FB069`. The logic is that both mean money coming back to a holder, and the warm palette has room for only one credible green. The cost is that on the token detail page a green `▲ +11.2%` in the stat strip and a green Dividends swatch in the tax panel appear on the same screen meaning different things. The pattern fill on the donut segment and the swatch (a 2px dot grid) is what separates them, so do not drop the patterns and leave the colours to do the work alone. If this proves confusing in testing, move Dividends to `#8FA65C`, a more olive green, rather than moving the gain colour, which is load-bearing across every card on the Board.

### 4.9 Segmented control

Used for tax duration and chart timeframes. Track `--ark-surface-raised`, radius `--r-sm`, 4px inner padding. Each option 36px tall, `label-lg`. Resting text `--ark-label-on-surface`. Selected option gets a flat `--ark-gold` thumb with `--ark-on-gold` text; the thumb slides over 160ms. Implement as a real radio group so arrow keys work.

### 4.10 Placards

The create-token flow has two panels that carry consequences a creator cannot undo: the **immutability notice** (4.10a) and the **collection notice** (4.13). They share one treatment, called a placard, and they are the only two components that use it. The shared shell:

- Full width of the form column, `--r-lg`, background `#1B1D22` (a value between page and surface), padding 20px.
- 1px `--ark-gold-lo` border. Never `--ark-danger`. A placard is information a creator must weigh, not a validation failure, and red would make a permanent fact look like a fixable mistake.
- A 40px gold seal glyph in the top-left gutter, text set beside it.
- Heading is a `label` in `--ark-gold`. Body is `body-lg` in `--ark-text`.
- Museum placard, not an alert. No icon badge, no coloured fill, no shake, no dismiss control.

#### 4.10a The immutability notice

Full width of the form column, `--r-lg`, 1px `--ark-gold-lo` border, background `#1B1D22`, padding 20px, with a 40px seal glyph in the top-left gutter and the text set beside it.

- Heading: `label` in `--ark-gold`, reading `LOCKED AT LAUNCH`.
- Body, `body-lg` `--ark-text`, exact copy:
  > Everything on this page is written into your token when it launches, and it can never be edited. The wallet, the allocation and the duration are permanent. Taxes can only ever be lowered or allowed to expire, never raised.

Place it directly above the submit row, so it is the last thing read before launching.

### 4.11 Form validation

Field-level errors sit under the field at `body-sm` in `--ark-danger`, with the field border switching to `--ark-danger` and `aria-invalid="true"`. Form-level blocking errors appear in the submit row next to the disabled button.

Exact strings, do not paraphrase:

| Condition | String |
|---|---|
| Allocation total is not exactly 100 | `Total allocation must be 100%` |
| Both taxes are 0 | `This launch mode needs a buy or sell tax above 0%.` |
| Creator share above 0 with an empty or invalid wallet | `Enter a valid Creator Funds Wallet address.` |
| Custom duration is empty or 0 | `Enter a duration, or choose Permanent.` |

`Total allocation must be 100%` renders in two places at once: under the allocation sliders, and in the submit row. It is the primary blocker on this screen.

### 4.12 Data table rows

Used for holders and trades on the token detail page. 44px rows, 1px `--ark-hairline` bottom border, hover fill `--ark-surface-raised`. Numeric columns are right-aligned with `tabular-nums`. Address columns are truncated as `0x7a70…c41d` in `data-md`, and the truncation is middle-ellipsis so both ends stay checkable. No monospace, so the truncation and `tabular-nums` are doing the work a mono font usually does.

### 4.13 The collection notice (who pays the sell tax)

A placard per 4.10, sitting **directly beneath the sell-tax slider** inside the Tax rates section. Not in a tooltip, not in the Advanced disclosure, not below the fold. A creator dragging the sell tax to 10% must be able to read this while their hand is still on the slider.

**Why it exists.** The sell tax is evadable and the buy tax is not. Uniswap v3 requires the pool to receive exactly the amount it was sent, so the sell tax cannot be skimmed on the way in; it is charged as a surcharge against whatever the seller still holds afterwards. When a payer's balance is exactly what it just sent, there is nothing left to take. That covers a holder selling their whole bag, and it covers any router that takes custody of exactly the tokens it forwards, which includes Universal Router multi-hop and most aggregator routes. The product keeps this behaviour deliberately, because closing it would make 100% sells revert and honeypot scanners flag exactly that. So it gets disclosed instead.

**Anatomy**

```
┌────────────────────────────────────────────────────────┐
│ (seal)  WHO PAYS THE SELL TAX                          │
│                                                         │
│         Buy tax is collected on every path, with no    │
│         exceptions. Sell tax is best effort.           │
│                                                         │
│         PATH                        SELL TAX           │
│         ─────────────────────────────────────────      │
│         Ark sell, part of a bag     ● Pays in full     │
│         Ark sell, the whole bag     ○ Pays nothing     │
│         Direct pool swap, partial   ● Pays in full     │
│         Universal Router, 1 hop     ◐ Usually pays     │
│         Universal Router, multi-hop ○ Pays nothing     │
│         Aggregator route            ○ Pays nothing     │
│         ─────────────────────────────────────────      │
│                                                         │
│         Set the buy tax as the number you count on.    │
└────────────────────────────────────────────────────────┘
```

- Heading, `label` in `--ark-gold`: `WHO PAYS THE SELL TAX`
- Lede, `body-lg` `--ark-text`, exact copy:
  > Buy tax is collected on every path, with no exceptions. Sell tax is best effort. Uniswap v3 requires the pool to receive exactly the amount it was sent, so the sell tax is charged against whatever the seller still holds afterwards. When the seller has nothing left, there is nothing to take.
- Table, a real `<table>` with a visually hidden caption reading `Sell tax collection by trading path`. Column heads are `label` in `--ark-label-on-surface`: `PATH` and `SELL TAX`. Six rows at 32px, 1px `--ark-hairline` between them, path cell left in `body-md` `--ark-text`, outcome cell right in `data-md`, `white-space: nowrap`.
- Closing line, `body-md` `--ark-label-on-surface`:
  > Set the buy tax as the number you count on, and treat whatever the sell tax collects as a bonus.

**The outcome encoding.** Three states, each carrying a glyph and a colour, so colour is never the only channel:

| State | Glyph | Colour | Rows |
|---|---|---|---|
| Collected | `●` | `--ark-gold` `#C89848` | Ark partial sell, direct pool swap |
| Usually collected | `◐` | `--ark-gold` `#C89848` | Universal Router single-hop |
| Not collected | `○` | `--ark-label-on-surface` `#9A9994` | Whole-bag sell, UR multi-hop, aggregator |

Gold means tax reaches the buckets, muted grey means none does. Read down the column, the split is visible in about a second, which is the whole point. **Do not use `--ark-loss` or any red for the "pays nothing" rows.** They are not errors and not losses; they are how the mechanism works, and red would frame an honest disclosure as a fault. The glyphs are text characters at `0.85em`, like the 24h-change carets, not icons, and each is `aria-hidden` with the meaning carried by the adjacent text.

**Behaviour**

- Hidden entirely while sell tax is `0.0%`, since there is nothing to disclose. It expands over 200ms `ease-out` the moment sell tax goes above zero, and collapses again if it returns to zero.
- It is never collapsible by the user. There is no dismiss, no "got it", and no expand toggle.
- It does not repeat in the sticky summary rail. The rail carries numbers; the placard carries the consequence.

**Responsive.** The table keeps its two columns at every width. Below `md` the path cell may wrap to two lines while the outcome cell stays on one line, right-aligned. Do not stack the outcome under the path, because the at-a-glance gold/grey column is the component's entire function.

**Scope.** This placard is creator-facing. The trader-facing counterpart already exists on the token detail page as the Sell tab note in 5.3 (`Selling adds a 5.0% surcharge from your balance. MAX is capped at your balance divided by 1.05.`). Do not duplicate this table onto the token page.

---

## 5. Screen specifications

### 5.1 Board (home)

Stacked, top to bottom: navigation bar, hero banner, filter row, token grid, footer.

**Hero banner.** Full content width, 320px tall at desktop, `--r-lg`, `overflow: hidden`. The Hicks painting is the background, `object-fit: cover`, `object-position: center 42%` so the ark itself and the gangplank procession stay in frame while the sky crops off the top.

Scrim, so the serif headline holds over the painting's mid-tones:

```css
background-image:
  linear-gradient(90deg, rgba(16,19,24,0.94) 0%, rgba(16,19,24,0.82) 34%, rgba(16,19,24,0.28) 62%, rgba(16,19,24,0.10) 100%),
  url("/assets/hero-ark.jpg");
```

Headline `display-xl` in `#E8E6DE` (brighter than `--ark-text` because it sits on imagery, and measured at 12.1:1 against the scrim's darkest stop). Subtitle `serif-lede` in `--ark-text`, 12px below. Copy is fixed:

- Headline: **Every meme gets a seat.**
- Subtitle: **The launchpad that carries them through the flood.**

Text block sits at 48px from the left edge, vertically centred. At mobile the scrim rotates to a vertical `180deg` ramp and the text moves to the bottom.

**Filter row.** 48px tall, between hero and grid. Left: segmented control with `ALL / BOARDING / GRADUATED`. Right: a sort select styled as a ghost button, options `Newest / Market cap / 24h change / Closest to graduating`.

**Token grid.** Cards per 4.4. Include at least one graduated card carrying the gold border and the seal.

**Footer.** `--ark-nav`, 1px top hairline, 64px tall, with a small `body-sm` `--ark-label` line on the left and the same three nav links on the right. Footer left copy: `The Ark. Every meme gets a seat.`

### 5.2 Create token, tax configuration

Single centred column, `max-width: 720px`, plus a sticky summary rail at `min-width: 1200px`. Page title `display-lg`, **Configure the tax**, with a `serif-lede` subtitle, **Set it once. It locks when the token launches.**

Section order:

1. **Tax rates.** Kicker `RATES`. Two sliders per 4.7, Buy tax then Sell tax, **both 0 to 10%**. The sell range deliberately matches the buy range: creators are informed about the asymmetry, not constrained by it. A one-line helper sits under the buy slider, `body-md` `--ark-label-on-surface`:
   > Buy tax is taken out of the tokens you receive.

   Then, **directly beneath the sell-tax slider, the collection notice per 4.13.** This is the second-most important element on the screen after the allocation error, and it must be visible while the creator is still setting the sell number. The old combined helper sentence about the surcharge is gone; its content now lives inside the placard, so it is stated once rather than twice.

2. **Allocation.** Kicker `ALLOCATION`. Helper above the controls, `body-md`:
   > A 5% protocol fee is taken from every tax inflow before this split. The three shares below divide what is left.

   Then a two-column layout: three sliders on the left, the donut and its legend on the right. The three buckets, with their ark sublabels:

   | Field | Ark sublabel | Meaning |
   |---|---|---|
   | Creator Funds Wallet | `THE CAPTAIN'S SHARE` | Paid to a wallet the creator sets |
   | Buyback and Burn | `BALLAST` | Buys the token back and burns it |
   | Dividends | `RATIONS` | Paid out to every holder, automatically |

   The functional name stays primary at `body-md`; the ark sublabel is a `label`-sized line beneath it. This is a screen where someone commits money permanently, so the plain meaning must always be legible first and the flavour second.

   Running total and the `Total allocation must be 100%` error per 4.8 and 4.11.

3. **Creator Funds Wallet.** Kicker `WALLET`. A full-width address input prefilled with the connected wallet, with a `body-sm` helper, `Prefilled from your connected wallet.`, and a ghost `Use connected wallet` action on the right that restores it. When the creator share is 0%, the field disables and the helper becomes `Not needed while the captain's share is 0%.`

4. **Tax duration.** Kicker `DURATION`. Segmented control per 4.9: `Permanent / 24 hours / 7 days / 30 days / Custom`. Choosing Custom reveals a number input plus a unit select (`hours / days`). Helper:
   > When the duration ends, both taxes read 0% forever and the token trades untaxed. Permanent means they never expire, though you can still lower them.

5. **Advanced.** A collapsed disclosure, closed by default, labelled `Advanced` with a chevron. Contains one field, `Minimum balance to earn rations` (`minimumShareBalance`), numeric, default 0, with the helper:
   > Holders below this balance are skipped by the dividend tracker. Leaving it at 0 pays everyone. Raising it keeps distribution gas down on a token with many dust wallets.

6. **Immutability notice** per 4.10.

7. **Submit row.** `Reset` as a bordered ghost on the left, restoring every field on this screen to its default and re-prefilling the wallet. On the right, `Back` as a ghost and **LAUNCH TOKEN** as the primary. The primary is disabled until the form is valid, and the blocking reason renders beside it.

The sticky summary rail, when the viewport allows it, mirrors the live config as a read-only stack: buy and sell percentages, the three allocation values, the duration, and a one-line effective example, `On a $1,000 buy, $50 is taken as tax. $2.50 is the protocol fee, and the rest splits 60 / 20 / 20.` Recompute the example from the live values.

### 5.3 Token detail

Two columns at desktop: a wide left column for identity, chart and tables, and a 360px right rail for trading and tax.

**Header.** 56px avatar, `$TICKER` at `display-md`, token name at `body-lg` `--ark-label`, contract address truncated with a copy button. On the right of the header, either the 96px GRADUATED seal or the BOARDING bar, never both.

**Stat strip.** Four cells across a single `--ark-surface` panel, divided by vertical hairlines: Price, 24h Change, Market Cap, Liquidity. Labels `label` `--ark-label-on-surface`, values `data-lg`. Formats per 4.4.

**Chart.** `--ark-surface` panel, 380px tall, candles in `--ark-gain` and `--ark-loss`, grid lines `--ark-hairline` at 12% opacity, axis labels `data-sm` `--ark-label-on-surface`. Timeframe segmented control top-right: `5M / 1H / 4H / 1D / ALL`. The grain overlay is suppressed inside this panel.

**Tax badge panel** (right rail, directly under the trade box, and the reason this screen exists). One `--ark-surface` panel, 1px `--ark-gold-lo` border, containing in order:

1. Kicker `TAX` in `--ark-gold`, with a small seal glyph.
2. Two large paired readouts side by side: `BUY 5.0%` and `SELL 5.0%`. Percentages at `serif-num`, the words at `label`. If the tax has expired, both read `0.0%` and a `label` chip beside the kicker reads `EXPIRED`.
3. A one-line statement at `body-md` `--ark-text`: **Rewards paid automatically.**
4. Under it, at `body-sm` `--ark-label-on-surface`: `Dividends are paid in USDC. You do not need to claim, stake or opt in. Holding is enough.`
5. A compact allocation legend, the same three rows and colours as 4.8 but with no donut, showing the token's locked split.
6. **The next-liquidation bar**, which is the BOARDING component from 4.5 with its label set to `NEXT LIQUIDATION`. Under the bar, at `body-sm`: `312.4K of 400K $PEPEA collected. When the bar fills, the collected tax is sold and paid out.`
7. If a duration is set, a final `body-sm` line: `Tax expires in 4 days, 6 hours.`

**Trade box** (top of the right rail). Buy and Sell tabs, an amount field, a percentage quick-row (`25% / 50% / 75% / MAX`), and the primary action. On the Sell tab, a persistent `body-sm` note in `--ark-label-on-surface`:
> Selling adds a 5.0% surcharge from your balance. MAX is capped at your balance divided by 1.05.

**Your rations panel.** Claimable balance at `data-lg` in `--ark-gold`, denominated in USDC, with `body-sm` copy `Paid to you automatically. You can also claim it yourself at any time.` and a secondary `CLAIM NOW` button. When the balance is zero, the panel stays visible and reads `Nothing to claim yet.`

**Tables.** Tabs for `Trades / Holders`, rows per 4.12.

**Currency copy rule.** Dividends and gas on Arc are denominated in **USDC**. The string "ETH" must not appear anywhere in the interface. Where an underlying spec document says ETH, the interface says USDC.

---

## 6. Responsive rules

| Breakpoint | Width | Grid | Behaviour |
|---|---|---|---|
| `xs` | < 480 | 1 column | Nav links collapse to a drawer behind a 24px gold hamburger; the roundel and the CTA stay in the bar. Hero drops to 240px with a vertical scrim and bottom-anchored text at `display-lg`. Seal drops to 56px |
| `sm` | 480 to 767 | 2 columns | Hero 260px. Token detail stacks to one column, right rail moves below the chart |
| `md` | 768 to 1023 | 3 columns | Hero 300px. Full nav returns |
| `lg` | 1024 to 1439 | 4 columns | Hero 320px. Token detail becomes two columns |
| `xl` | >= 1440 | 5 columns | Content capped at 1440px and centred |

Gutters: 16px at `xs` and `sm`, 24px at `md`, 32px at `lg` and above. Card grid gap matches the gutter.

Additional rules:

- The tax-configuration form is always a single column at or below `md`. The donut moves below its three sliders and centres, and the sticky summary rail is not rendered.
- The submit row becomes a sticky bottom bar on `--ark-nav` with a top hairline at or below `sm`, so the primary action is always reachable in a long form.
- Touch targets are never below 44px. The slider thumb keeps its 16px visual size but carries a 44px invisible hit area.
- The stat strip on the token page wraps to a 2x2 grid below `md`, keeping its dividers.
- Tables scroll horizontally inside their own container below `md`. The page body never scrolls horizontally at any width.

---

## 7. Motion

Short, weighted, and rare. Nothing in this system bounces.

| What | Duration | Easing |
|---|---|---|
| Hover and focus states | 120ms | `ease-out` |
| Progress fill | 400ms | `cubic-bezier(0.2, 0, 0, 1)` |
| Segmented thumb | 160ms | `cubic-bezier(0.2, 0, 0, 1)` |
| Donut segment change | 240ms | `ease-out` |
| Seal stamp-down, once on entry | 180ms | `cubic-bezier(0.3, 1.2, 0.6, 1)` |
| Disclosure expand | 200ms | `ease-out` |

Under `prefers-reduced-motion: reduce`, every duration above becomes 0ms and the seal renders in its final state.

---

## 8. Vocabulary, fixed strings

Use these exactly. They are the brand.

| Concept | The Ark's word |
|---|---|
| Bonding-curve progress | **BOARDING** |
| Left the curve, live on Uniswap v3 | **GRADUATED** |
| The token grid / home | **Board** |
| Creator share of tax | Creator Funds Wallet, **THE CAPTAIN'S SHARE** |
| Buyback and burn share | Buyback and Burn, **BALLAST** |
| Dividend share | Dividends, **RATIONS** |
| A holder's unclaimed dividends | **Your rations** |
| Tagline | Every meme gets a seat. |
| Sub-tagline | The launchpad that carries them through the flood. |

Words to avoid: "migrated", "bonded", "progress", "APY", "yield", "staking", "ETH", "pump", "moon". The last two undercut the register; the middle three are wrong about the mechanism, since holding is enough and nothing is staked.
