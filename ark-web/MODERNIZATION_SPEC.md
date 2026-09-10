# Argus modernization spec

Measured against `f0f76ade9b7bd2e373dbaddbd0322852cb5798c8` on branch `arc-chain`, working tree clean,
dev server at `http://localhost:3100`. Every number below is either read out of the source, computed
from stated CSS, or computed with a WCAG formula. Provenance is marked per section. Nothing here was
measured in a live browser: `claude-in-chrome` requires a user to pick a browser, which an agent
cannot do, so no `getBoundingClientRect` was taken. Where a number could not be derived without a
browser, it says so instead of guessing.

---

## 0. The verdict in one paragraph

The redesign landed. The owner is not looking at it. `app/page.tsx:52-54` ships

```
html:not([data-board-view="cards"]) .ark-board-cards{display:none}
.ark-board-list{display:none}
html:not([data-board-view="cards"]) .ark-board-list{display:block}
```

The default is the absence of the attribute, so **on a fresh load the redesigned cards are
`display:none` and the board renders as a nine-column table**. `git log -S` puts that flip in
`d577008 "The board stops being a gallery, and the palette comes off the brand art"`, which is inside
the very pass the owner says did nothing. What is actually on screen is a `min-w-[980px]` table with
`text-[13px]` cells and `text-[11px] uppercase tracking-[0.08em]` headers inside a `rounded-[8px]`
box. That is what "the UI looks old" describes, and it is why "where's the actual cards changes"
has no answer: the card work is in the DOM with `display:none` over it.

Caveat, stated because it cannot be resolved from HTML: `ark:board-view` persists in
`localStorage`, so an owner who once clicked "Cards" is seeing cards. There is no way to tell which
from the served markup. Both branches lead to the same fix.

The second reason, independent of the first: **a type scale exists and the page uses none of it.**
`tailwind.config.ts:191-201` defines `caption 11 / small 13 / body 16 / title 23 / head 32 /
display 45 / hero 64`, a clean sqrt-2 ramp from `body` up, landed in commit `46a4482 "A type scale, a
mono for the numbers"`. Call sites today: `text-title` 0, `text-head` 0, `text-display` 0,
`text-hero` 0. The four sizes that create hierarchy have never been used once. Everything is written
as `text-[Npx]` instead, 482 times, in 32 unrelated sizes.

---

## 1. Type, measured

### 1a. Source level (the count of design decisions)

`grep -rhoE 'text-\[[0-9]+px\]' app components lib`, 482 instances, 32 distinct sizes:

| px | n | | px | n | | px | n | | px | n |
|---|---|---|---|---|---|---|---|---|---|---|
| 7 | 1 | | 15 | 16 | | 24 | 2 | | 36 | 4 |
| 9 | 5 | | 16 | 6 | | 26 | 8 | | 38 | 1 |
| 10 | 62 | | 17 | 2 | | 27 | 4 | | 40 | 1 |
| 11 | 64 | | 18 | 3 | | 28 | 1 | | 42 | 2 |
| 12 | 114 | | 19 | 18 | | 29 | 1 | | 44 | 4 |
| 13 | 92 | | 20 | 8 | | 30 | 5 | | 46 | 1 |
| 14 | 35 | | 21 | 2 | | 32 | 3 | | 48 | 3 |
| | | | 22 | 3 | | 34 | 9 | | 54 | 1 |
| | | | | | | | | | 56 | 1 |

Tailwind named size classes (`text-xs`, `text-sm`, `text-base`, `text-lg`, `text-xl`, ...): **0**.
Custom scale classes: `text-caption` 5, `text-small` 8, `text-body` 10 (one of which is a comment
and one of which is the `<body>` anchor in `app/layout.tsx:123`). Total scale adoption: 23 call
sites against 482 arbitrary ones, 4.6%.

**A previous diagnosis in this repo is out of date, in the worse direction.** The brief cites "470
instances, 12 distinct sizes (9,10,11,12,13,14,15,16,18,20,22,42)". It is now 482 instances and 32
distinct sizes. The pass that added the larger type added it as arbitrary values, so the vocabulary
grew from 12 unrelated sizes to 32 unrelated sizes. More sizes, still no ratio.

### 1b. Rendered `/` (what is served)

`text-[Npx]` occurrences in the 568KB of HTML the dev server returns for `/`. Both boards are in the
markup, so this double-counts the board rows, and a Next dev build injects overlay markup that this
count does not strip. Both caveats push the number up, not the shape.

| px | n | share |
|---|---|---|
| 9 | 90 | 6.8% |
| **10** | **487** | **37.1%** |
| 11 | 176 | 13.4% |
| 12 | 134 | 10.2% |
| 13 | 227 | 17.3% |
| 14 | 91 | 6.9% |
| 15 | 45 | 3.4% |
| 16 | 1 | 0.1% |
| 19 | 1 | 0.1% |
| 20 | 53 | 4.0% |
| 22 | 2 | 0.2% |
| 26 | 2 | 0.2% |
| 32 | 2 | 0.2% |
| 34, 46, 54 | 1 each | 0.2% |
| **total** | **1314** | |

- 13px and below: **84.8%**.
- 15px and below: **95.1%**.
- 24px and above: **0.5%** (7 instances out of 1314).
- The single most-used size on the page is **10px, at 37.1% of all type**.

The homepage's own file contains exactly two sizes at or above 24px: `text-[26px]` and
`text-[32px]`, both on the same `<h1>` (`app/page.tsx:1006`). Everything else the visitor sees on
this page is 20px or smaller.

That is the mechanical reason it reads as undesigned. A page whose entire vocabulary is 9 to 13px
has no hierarchy, because hierarchy is a ratio and 10 to 13 is a ratio of 1.3. Nothing is a
headline, so everything is a caption, so nothing is scannable and the eye has no entry point. The
`text-[32px]` h1 is not a hierarchy, it is a title sitting on top of an undifferentiated field.

### 1c. Line height, so the height arithmetic below is reproducible

`app/globals.css` sets no `line-height`. `<body>` carries `text-body`, whose tuple is
`["16px", {lineHeight: "1.5"}]`, unitless, so it inherits as a factor. **Any `text-[Npx]` element
with no `leading-*` class has a line box of 1.5N.** A 10px label occupies 15px. All card and fold
heights below use that.

---

## 2. Layout, measured

### 2a. Grid math (exact, and independently cross-validated)

`<main className="mx-auto max-w-[1180px] px-4 sm:px-10">` (`app/page.tsx:919`).
`<ul className="ark-board-cards mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3 xl:grid-cols-4">`
(`components/BoardControls.tsx:481`).

Content width = min(vw, 1180) minus 2 gutters, gutter 16 below `sm`, 40 at and above.

| viewport | main | content | cols | gap | **column** | card padding | **card content box** |
|---|---|---|---|---|---|---|---|
| 375 | 375 | 343 | 1 | 12 | **343.0** | p-4 (32) | 309.0 |
| 640 | 640 | 560 | 2 | 16 | **272.0** | p-4 (32) | 238.0 |
| 768 | 768 | 688 | 2 | 16 | **336.0** | p-4 (32) | 302.0 |
| 1024 | 1024 | 944 | 3 | 16 | **304.0** | lg:p-5 (40) | 262.0 |
| 1280 | 1180 | 1100 | 4 | 16 | **263.0** | lg:p-5 (40) | 221.0 |
| 1440 | 1180 | 1100 | 4 | 16 | **263.0** | lg:p-5 (40) | 221.0 |

This arithmetic reproduces, to the decimal, three numbers the repo recorded independently in
`components/BoardControls.tsx`: a 5-column column of 207px `((1100-64)/5 = 207.2)`, a 4-column money
track of 105px `((263-53)/2 = 105)`, and a 3-column track of 151px `((356-53)/2 = 151.5)`. The
container model is therefore confirmed, not assumed.

### 2b. Card height (computed from stated CSS)

At 1440, column 263, `lg:p-5`, art `aspect-[4/3]` on a 261px content width:

| part | source | px |
|---|---|---|
| border top | `border` | 1 |
| art tile | `aspect-[4/3]` on 261 | 195.75 |
| padding top | `lg:p-5` | 20 |
| ticker row | `text-[20px] leading-none` h3 vs tax pill (`text-[11px]` lh 16.5 + `py-[3px]` 6 + border 2) | 24.5 |
| name | `mt-1.5` 6 + `text-[11px] leading-none` | 17 |
| money row | `mt-4` 16 + label 10x1.5 = 15 + `mt-1` 4 + value 14x1.5 = 21 | 56 |
| figures row | `mt-3` 12 + 15 + `mt-1` 4 + 13x1.5 = 19.5 | 50.5 |
| spark | `mt-2` 8 + `h-4` 16 | 24 |
| age | `mt-3` 12 + `text-[10px] leading-none` | 22 |
| padding bottom | `lg:p-5` | 20 |
| border bottom | | 1 |
| **total** | | **431.75** |

**The board card is 263 x 431.75 at 4-up on a 1440 screen.** Art is 45.3% of its height.

At 375, 1-up, `p-4`, art on a 341px width: art 255.75, total **483.75px**. One card is 484px tall on
a phone.

(The `316x421, 56% artwork` figure in the `app/page.tsx` comment block is the repo's own record from
an earlier build. It is not reproduced by this measurement and is not adopted here.)

### 2c. A live defect: cards in the same row have different heights

`<li key={row.address}>` (`components/BoardControls.tsx:483`) carries no class, and the `<Link>`
inside it is `block rounded-card ...` with no `h-full`. Grid items stretch, the `<Link>` does not.
Meanwhile the figures block and the spark are both conditional:

```
{figures ? (<div className="mt-3 flex items-end gap-x-2"> ... </div>) : null}
{figures?.spark24h && figures.change24hPct != null ? <Spark ... /> : null}
```

A token the fills index has nothing for renders a card **74.5px shorter** (50.5 figures + 24 spark)
than its neighbour, and because the `<Link>` will not stretch, its border and fill stop 74.5px above
the bottom of its own grid cell. The page's own comment about the age line
(`app/page.tsx`, "one card in three lost its last line and the grid stopped lining up") diagnosed
exactly this failure and fixed it for the age row only. Not verified in a browser; read from the
markup and from CSS grid's default `align-items: stretch` on the item plus `height: auto` on the
block inside it.

### 2d. Pixels before the first board row

Component heights, all read from source:

- `components/Nav.tsx:563-564`: `<header className="bg-nav border-b border-line">` around
  `h-[76px] ... sm:h-[92px]`. **77 / 93**.
- `components/TradeTape.tsx:299` inner `h-[34px]` inside a `border-y border-line` section. **36**.
- `components/KingOfTheHill.tsx:218`: `w-[260px] rounded-[12px] border p-4`, content 2+32 border and
  padding, 15 label row, `mt-3` 12, 40 avatar row, `mt-4` 16, `text-[22px] leading-none` 22, `mt-3`
  12, 15 boarding label, `mt-1.5` 6, `.ark-bar` 3 (`app/globals.css:908`), `mt-3` 12,
  `text-[11px] leading-none` 11. **198**.
- Hero left column: `text-[11px]` 16.5 + `mt-2` 8 + h1 `leading-[1.05]` (33.6 at `sm:text-[32px]`,
  27.3 at `text-[26px]`) + `mt-5` 20 + dl (15 + 4 + 20). **117.1 desktop / 110.8 at 375**.
- Board controls: `mt-8` 32 + a row of `h-9` buttons in a `p-1` group = **44** on one line.
- Board: `mt-6` **24**.

**At 1440:** 93 nav + 12 `pt-3` + 198 hero row (`lg:flex-row`, so the crown sets the height, not the
text) + 36 tape + 32 + 44 controls + 24 = **439px before the first board row.**

That is not a bad number, and it contradicts the assumption that the fold is the problem here. On a
900px viewport the first row starts at 439 with 461px left, and the 432px card row fits. **The fold
is not why this reads as old at desktop width.** What is above the fold is the problem, not how much
of it there is.

**At 375:** 77 nav + 12 + (110.8 + `gap-4` 16 + 198 crown, stacked) + 36 tape + 32 + `C` + 24, where
`C` is the controls block. `C` cannot be computed from CSS: the sort group is
`inline-flex gap-1 ... p-1` with **no `flex-wrap`**, five buttons whose widths depend on text
metrics, so whether it overflows, shrinks, or wraps its button labels is a text-shaping question.
**505.8px + C.** With `C` at its one-line 44 that is 550px; if both chip groups wrap to two rows it
is closer to 640px. On a 667px phone the board begins at or below the fold either way, and the
484px first card is entirely below it. The single largest contributor is the King of the Hill card
at 198px, which the redesign moved onto every width (`app/page.tsx:983`, "It is the only alive thing
here, so it now leads on every width").

### 2e. A nested-container defect

`TradeTape`'s inner div is `mx-auto flex h-[34px] max-w-[1180px] items-stretch px-4 sm:px-10`, and
it renders **inside** `<main className="mx-auto max-w-[1180px] px-4 sm:px-10">`. The tape's content
is therefore inset a second 40px, so at 1440 the first trade in the tape starts 40px to the right of
where the first card starts. Read from markup; not browser-verified.

### 2f. Radii

Source: `rounded-[6px]` 48, `rounded-[4px]` 20, `rounded-full` 15, `rounded-[8px]` 15,
`rounded-[5px]` 9, `rounded-[3px]` 4, `rounded-[2px]` 2, `rounded-[12px]` 2, `rounded-none` 1.
Served homepage: `rounded-full` 87, `rounded-[4px]` 55, `rounded-[5px]` 45, `rounded-[6px]` 7,
`rounded-[12px]` 3, `rounded-[8px]` 1.

**100 of 198 source radii are 4, 5 or 6px, and 100 of 198 rendered non-pill radii are 4 or 5px.**
`tailwind.config.ts:204` defines `borderRadius: {card: "8px"}` and the card uses it. A 4px radius on
a 263px card is the corner of an admin table, not of a 2026 product. This is the cheapest single
signal on the list.

---

## 3. Colour, measured

All ratios below are WCAG 2.x relative-luminance contrast, computed, not eyeballed.

### 3a. What the tokens actually are

`--gold-*` holds **violet** (light `138 36 178`, dark `206 132 235`) and `--laurel-*` holds the
actual gold (light `124 87 14`, dark `236 200 101`). The brief's split is therefore already in the
tokens: violet for interactive, gold for achieved. Only the name is wrong. Do not rename it in this
pass; 20 files reference `text-gold` / `border-gold-lo` / `bg-gold` and a rename during concurrent
edits is pure risk. Note it and move on.

### 3b. The light-mode flatness, in numbers

| pair | light | dark |
|---|---|---|
| `--card` vs `--page` | **1.08** | 1.52 |
| `--line` vs `--page` | **1.46** | 3.18 |
| `--line` vs `--card` | **1.59** | **2.09** |

In light mode a card is `255 255 255` on a `247 245 247` page: **the fill delta is 1.08, which is
functionally invisible**, and the hairline meant to carry the edge is 1.46 against the page and 1.59
against the card, both far under the 3:1 non-text floor. The card's entire separation from the page
is a shadow. That is the measurement behind "everything looks flat" in the theme that is the
default. In dark the fill delta is a usable 1.52 but the border against the card's own fill is 2.09,
also under 3:1.

Existing ink is fine and needs no change: light `bone` 12.94 / `muted` 7.12 / `hint` 4.67 on page;
dark `bone` 12.35 / `muted` 9.12 on page, `bone` 8.12 / `muted` 5.99 on card. `hint` on the dark
card is **3.01**, which passes only as large text; it is used for em-dash placeholders, so it is
acceptable, but do not put body copy in `hint` on a card.

### 3c. Every wash must be opaque

`app/globals.css:882-903` paints a fixed full-viewport background image (`--bg-art-url`) at
`opacity: var(--bg-art)`, 0.3 in light and **1.0 in dark**, scrimmed by
`rgb(var(--page-rgb) / 0.94)` in the centre falling to `0.55` at the edges. So the real ground under
page-level text is not `--page`, it is `--page` at 94% over artwork in the middle 75% x 55% and
thinner outside it. Two consequences, both binding:

1. **Section washes must be opaque hex values, never `bg-gold/5`-style alpha.** An alpha wash
   composites over the brand art, and its contrast is then a function of a JPEG.
2. The "on page" ratios in 3b are upper bounds for text sitting directly on the page. Text on cards
   and inside opaque panels is exact.

---

## 4. Pons, property by property

| Pons does | Argus does now | Target |
|---|---|---|
| No hero, search then content | Already no hero. `pt-3`, a tagline, a 32px h1, a 3-stat `dl`, and a 198px crown card | Keep. Move the crown out of the top block at `<lg` (2d: it is 198 of the 550px before the board on a phone) |
| Labelled bounded sections: rounded container, thin border, tinted wash, title, count pill, one-line description, grid inside, pagination inside | **Nothing.** The board is a bare `<ul>` on the page ground. There is no section container, no section title, no count pill, no description anywhere on the page. Pagination is a bare row after the `<ul>` | Build it. Section 5, change 2 |
| Compact art-forward cards, ~5 across, near-square art tile, tight text block, muted footer with truncated address and age | 263 x 431.75 at 4 across, `aspect-[4/3]` art at 45.3% of height, **six** stacked text rows at 10 to 20px | 207 x ~335 at 5 across, 1:1 art at ~61% of height, three text rows. Section 5, change 5 |
| Money as one figure, `$X MC`, sometimes `/ $Y FDV` | Market cap **and** a 12 to 15 character unit price, side by side in a split row | Market cap only, with an `MC` suffix. This is the change that deletes the width constraint. Section 5, change 5a |
| Small overlay pills on the art ("Graduated", "V2", "OG") | Only a progress pill at `bottom-[10px] left-2` | Add graduated/state pill top-left, tax pill top-right, both on the art |
| Segmented chip filter groups | Already segmented chip groups (`inline-flex ... rounded-[6px] bg-[var(--surface-2)] p-1`, `h-9` buttons) | Keep. Add `flex-wrap` (2d) |
| Very dark near-black ground, cards a clear step lighter, generous radii | Dark ground correct (`24 16 22`, h330 s20 L7.8). Card/page 1.52 dark and **1.08 light**. Radii 4 to 6px | Section 5, changes 4 and 6 |

---

## 5. The spec

Ranked by perceived change per unit of risk. Each change names the file, the exact values and the
reason. Four agents are editing this tree concurrently, so each change is written to land
independently.

---

### 1. Make the cards visible again. `app/page.tsx:52-54`

**Change** `VIEW_STYLE` so the default is cards, and invert the script accordingly:

```js
const VIEW_STYLE = `html[data-board-view="list"] .ark-board-cards{display:none}` +
  `.ark-board-list{display:none}` +
  `html[data-board-view="list"] .ark-board-list{display:block}`;

const VIEW_SCRIPT = `(function(){try{if(localStorage.getItem("ark:board-view")==="list")` +
  `document.documentElement.setAttribute("data-board-view","list")}catch(e){}})()`;
```

Also update the comment block at `app/page.tsx:44-51`, which currently argues for the list default
using the `316x421 / 56% artwork` figure. The measured card is `263 x 431.75` and 45.3% artwork
(2b), and that argument is about to be answered by change 5 rather than by hiding the cards.

**The client half must invert with it, and it is three more places, not one.** Read
`components/BoardControls.tsx:110-147`. `writeView` does store the literal `"list"`
(`setItem(VIEW_KEY, v)`), so no stored preference is lost, but the reader and the DOM applier both
hard-code cards as the exception:

```js
// line 112, currently
return window.localStorage.getItem(VIEW_KEY) === "cards" ? "cards" : "list";
// must become
return window.localStorage.getItem(VIEW_KEY) === "list" ? "list" : "cards";

// line 114, the catch, currently returns "list"; must return "cards"

// lines 146-147, currently
if (v === "cards") document.documentElement.setAttribute(VIEW_ATTR, "cards");
else document.documentElement.removeAttribute(VIEW_ATTR);
// must become
if (v === "list") document.documentElement.setAttribute(VIEW_ATTR, "list");
else document.documentElement.removeAttribute(VIEW_ATTR);
```

Change only the CSS and a visitor who chose the list gets no attribute set, which under the new rule
means cards. That is a silent regression on the change ranked first, so all four edits land together.

While there: the comment at `BoardControls.tsx:101-105` already says "An unreadable store reads as
'cards', which is what a first-time visitor gets", and line 114 returns `"list"`. The comment
describes the behaviour from before `d577008` and is wrong today. It becomes correct again after
this change.

**Why first:** every card change already shipped becomes visible, and it is four small edits in two
files. The "no wrong first frame" property the comments defend is preserved exactly: the branch with
no attribute is still the one the server renders, it is just the other branch now.

**Risk:** low, and entirely in the coupling above rather than in the layout.

---

### 2. Bounded, labelled sections. `components/BoardControls.tsx`, `app/globals.css`

This is the largest single structural gap against the reference and it is purely additive markup.
Wrap the board in a panel, and split it into two panels if a graduated set exists.

**Prerequisite, and it is not optional.** The markup below uses `rounded-panel`, which does not
exist until change 6 adds it. Tailwind emits **nothing at all** for a class it cannot resolve, with
no warning, which `ark-web/THEME-CONTRACT.md` records as this codebase's characteristic silent
failure. So either land the `borderRadius` block from change 6 first:

```ts
// tailwind.config.ts, inside extend
borderRadius: {chip: "8px", card: "14px", panel: "18px"},
```

or write this section with `rounded-[18px]` and sweep it to `rounded-panel` at change 6. The same
applies to `rounded-chip` in change 5c. Adding the three keys is a two-line diff with no sweep
attached and no visual effect until something uses them, so landing it here is the cheaper of the
two.

**Tokens.** Add to both theme blocks in `app/globals.css`. Opaque, per 3c.

```css
/* :root (light) */
--panel:          #F2EFF3;
--panel-line:     #938292;
--panel-won:      #F8F3E7;
--panel-won-line: #AA8842;
--pill:           #E9E5EA;
--pill-won:       #F0E7CD;

/* :root[data-theme="dark"] */
--panel:          #211820;
--panel-line:     #7A6A79;
--panel-won:      #261E14;
--panel-won-line: #886F38;
--pill:           #30262F;
--pill-won:       #382D1B;
```

Computed contrast, both themes:

| pair | light | dark | floor |
|---|---|---|---|
| `--panel-line` on `--panel` | 3.15 | 3.42 | 3.0 |
| `--panel-line` on `--page` | 3.31 | 3.70 | 3.0 |
| `--panel-won-line` on `--panel-won` | 3.01 | 3.42 | 3.0 |
| `--panel-won-line` on `--page` | 3.07 | 3.89 | 3.0 |
| `bone` (title) on `--panel` | 12.31 | 11.42 | 4.5 |
| `muted` (description) on `--panel` | 6.77 | 8.44 | 4.5 |
| `bone` on `--panel-won` | 12.68 | 10.87 | 4.5 |
| `muted` on `--panel-won` | 6.97 | 8.03 | 4.5 |
| `laurel` (pill ink) on `--pill-won` | 5.27 | 8.35 | 4.5 |
| `muted` (pill ink) on `--pill` | 6.20 | 7.10 | 4.5 |
| `--card` on `--panel` | 1.14 | 1.41 | n/a |

The wash sits 1.05 (light) and 1.08 (dark) off the page, which is the reference's own subtlety: the
panel is read from its border and its heading, not from the fill. The last row is the reason
change 4 exists.

**Markup.** Replace the bare `<ul>` / pagination pair with:

```jsx
<section className="mt-8 rounded-panel border border-[var(--panel-line)] bg-[var(--panel)] p-4 sm:p-6">
  <div className="flex items-baseline gap-3">
    <h2 className="font-display text-title text-cream">Explore</h2>
    <span className="rounded-full bg-[var(--pill)] px-2.5 py-0.5 text-caption tabular-nums text-muted">
      {visible.length.toLocaleString("en-US")}
    </span>
  </div>
  <p className="mt-1 text-small text-muted">Every token launched through the Portal.</p>
  {/* filters, grid, pagination all inside */}
</section>
```

and the same shape with `--panel-won` / `--panel-won-line` / `--pill-won` / `text-laurel` for a
`Graduated` panel above it, titled `Graduated`, described `Tokens that cleared the graduation
threshold.` Pagination moves **inside** the `</section>`.

**Why:** four things the page does not have today arrive at once, and they are the four the
reference leans on: a boundary, a name, a count, and a sentence saying what the set is. It also
gives the gold token a job that is not a border on a card, which is the "ACHIEVED" semantic the
brand asks for.

**Risk:** low, additive. Two things to watch.

The panel's `sm:p-6` narrows the grid's container by 48px, so **every column figure in 2a shifts**
and this change ranks above change 5. Inside the panel at 1440: content 1100 − 48 = 1052, so 4-up is
`(1052 − 48) / 4` = **251.0** (card content 209.0) rather than 263.0/221.0, and 3-up at `lg` is
`(1052 − 32) / 3` = **340.0**. On the current card that lowers the money row's ceiling from 17
characters to 15 (16 characters needs 210.4 against 209.0), which still clears the 12-character
day-one price by 33.1px. No spill either way: the row wraps (5a).

And the graduated panel must not render at all when the graduated count is 0, or the page ships an
empty labelled box.

---

### 3. Adopt the type scale that already exists. All of `app/`, `components/`

`tailwind.config.ts:191-201` already ships the ramp. Do not add sizes. Map the 32 arbitrary sizes
onto the 7 that exist:

| current | becomes | px change |
|---|---|---|
| `text-[7px]` `text-[9px]` `text-[10px]` `text-[11px]` | `text-caption` | to 11 |
| `text-[12px]` `text-[13px]` | `text-small` | to 13 |
| `text-[14px]` `text-[15px]` `text-[16px]` `text-[17px]` | `text-body` | to 16 |
| `text-[18px]` .. `text-[22px]` | `text-title` | to 23 |
| `text-[24px]` .. `text-[32px]` | `text-head` | to 32 |
| `text-[34px]` .. `text-[48px]` | `text-display` | to 45 |
| `text-[54px]` `text-[56px]` | `text-hero` | to 64 |

That collapses 32 sizes to 7 and turns the steps into sqrt-2 jumps. Concretely on the board page:
the h1 becomes `text-head` (32, one value, no `sm:` step needed since 32 is the scale's step), a
card ticker goes 20 to 23 as `text-title`, money values go 14 to 16 as `text-body`, all 487
instances of 10px become 11px `text-caption`.

Three rules the sweep must respect, all from the config's own notes:

- **Leave every `leading-*` and `tracking-*` class alone.** Tailwind emits `fontSize` at core-plugin
  index 118 and `lineHeight` at 123, so an explicit `leading-none` still wins over the tuple. 58
  `leading-none` and 90 `leading-relaxed` call sites depend on that.
- **Do not touch `theme.fontSize` in the config.** It is inside `extend` on purpose so Tailwind's own
  `text-sm` ladder survives; replacing it makes any teammate's `text-sm` emit nothing, silently.
- Watch the near-collision the config already names: `text-sm` is Tailwind's 14px and `text-small`
  is this scale's 13px.

**Then use the top of the ramp,** which is the half that actually creates hierarchy: `text-head` for
the page h1, `text-title` for every section heading added in change 2 and for the card ticker,
`text-body` as the floor for any number a person is meant to compare across cards.

**Why:** highest perceived change on the list. A page with 11 / 13 / 16 / 23 / 32 in it has a shape;
a page with 9 / 10 / 11 / 12 / 13 / 14 / 15 does not, whatever the colours are.

**Risk:** medium, and it is breadth rather than depth. It touches most files in the app while four
agents are editing. Do it as one mechanical sweep in one commit, file by file, with the table above,
and re-read every card and row afterwards: 10 to 11 and 14 to 16 both make blocks taller, which is
why change 5 (which shortens the card) should land in the same pass or immediately after.

---

### 4. Give surfaces an edge. `app/globals.css`

```css
/* :root (light) */
--line-rgb: 158 140 157;   /* was 213 202 212 */

/* :root[data-theme="dark"] */
--line-rgb: 145 129 144;   /* was 111 96 110 */
```

| pair | before | after | floor |
|---|---|---|---|
| light `--line` on `--card` | 1.59 | **3.14** | 3.0 |
| light `--line` on `--page` | 1.46 | 2.89 | 3.0 |
| dark `--line` on `--card` | 2.09 | **3.36** | 3.0 |
| dark `--line` on `--page` | 3.18 | 5.11 | 3.0 |

Light against the page lands at 2.89 and not 3.0. Reaching 3.0 there needs roughly
`rgb(153 134 152)`, which is 3.38 against the card and starts reading as a drawn rule rather than an
edge. The value above clears 3:1 against the card, which is the surface the border is delineating,
and is stated here as the deliberate trade rather than rounded up.

**Also:** the panel bodies in change 2 wash the ground under the cards, at which point card-on-panel
is 1.14 light / 1.41 dark. The card's edge is entirely the border. Without this change the light
theme puts a 1.59 hairline around a 1.14 fill delta, which is a card nobody can see.

**Risk:** low but wide. `border-line` appears throughout. Check the dark table header
(`bg-[var(--surface-2)]` with a `border-b border-line`) and the nav's `border-b`, which will both
get noticeably firmer. That is the intent; confirm it does not read as heavy in dark.

---

### 5. The card, as one bundle

These five parts are one change. Taken separately, 5b alone makes the card 65px **taller** and 5e
alone reintroduces a width problem 5a solves. Land them together or not at all.

#### 5a. The card stops printing a unit price. `app/page.tsx`, the money row

Replace the two-column money row with a single figure:

```jsx
<div className="mt-3 flex items-baseline gap-1.5">
  <span className="font-display text-title tabular-nums text-bone">
    {formatCompactUsd(BigInt(token.marketCapUsdc6))}
  </span>
  <span className="text-caption uppercase tracking-[0.08em] text-muted">MC</span>
</div>
```

**This is the change that unlocks everything else,** so the reasoning is set out in full.

The constraint recorded at `components/BoardControls.tsx:390-470` is that the money row is a
`grid-cols-2` of `minmax(0,1fr)` tracks holding `whitespace-nowrap` values, giving the price a track
of about `(column - 53) / 2`, safe to a 13-character price and not to 14, with the floors at the
narrow tiers. That is a correct record of a production defect, and it is now **stale in two ways**,
both of which must be said plainly because the brief quotes it as binding:

1. **The grid is gone.** The row is now
   `<div className="mt-4 flex flex-wrap gap-x-3 gap-y-2">` with `grow` children
   (`app/page.tsx:531`). A flex item's `min-width` resolves to `auto`, so a child with
   `whitespace-nowrap` sets the item's min-content to the full string. With `flex-wrap`, the second
   item **wraps to a new line instead of overflowing**. The failure the note records, a price hanging
   39px past the card's edge and two figures painting as `$130.4K$0.0001303`, is structurally
   impossible in the current markup. The note was never updated, and the fix it asks for ("letting
   that row wrap BETWEEN its two columns") is the fix that shipped.
2. **The ceiling moved.** With `grow` rather than fixed 1fr tracks, the price gets its content width
   plus a share of the slack, not half the card. Using the note's own measured 8.625px per character
   at 14px tabular, and a `Market Cap` label at about 60.4px: today's 4-up card (content 221) holds
   the pair to **17 characters** (219.0 needed), not 13. At 2-up/640 (content 238) it holds 17 as
   well. The `-8.7 at 640` floor no longer exists.

   That 17 is measured **at the value's current 14px** and is contingent on change 3 not having
   landed first. Change 3 maps `text-[14px]` to `text-body` at 16px, roughly 9.86px per tabular
   character, which drops the same card to about 14 characters and the change-2 panel's 4-up card
   (content 209) to about 13. Still no spill in any of those cases: `flex-wrap` guarantees a wrap
   rather than an overflow, which is the point. It narrows the margin, it does not reintroduce the
   defect.

`xl:grid-cols-4` is also live in the code today (`BoardControls.tsx:481`) while the comment four
lines above it says "THERE IS NO xl STEP". `git log -S` shows the sequence:
`a415514 "Five across the board was never reachable"`, then
`22e13ea "Three across, because four was riding on half a pixel"`, then
`97730dd "Board cards: no badge, shorter art, four to a row"` put xl back. The comment was true when
written and was invalidated by two later commits. **Rewrite that block as part of this change.** It
is load-bearing documentation that now misleads, and the brief itself is quoting it.

None of that makes a unit price a good thing to put on a card. A 12-character
`$0.000002500` at 10 to 14px inside a 165 to 221px card is not a figure anyone compares across a
grid; it is a string that eats the row. The reference shows market cap and an optional FDV and no
per-token price, and it is right. **Removing it deletes the constraint at the root rather than
budgeting around it**: the market cap figure is 7 characters at worst, about 87px at `text-title`,
against 165.2px of content at the narrowest proposed tier.

The price is not lost. `TokenListRow` keeps its own `Price` column with a dedicated track, and the
token page keeps it. Say so in the commit message, because this removes information from a surface
and that should be a stated trade, not a quiet one.

#### 5b. Square art

`app/page.tsx`, `CardArt`: `aspect-[4/3]` becomes `aspect-square`. At a 207px column that is 205px
of art, which is the reference's proportion. **Only correct at 5-up.** At today's 263px column it is
261px of art and the card grows to about 497px, which is the wrong direction.

#### 5c. Overlay pills, and the tax leaves the ticker row

Move `TaxWithSplit` off the `<h3>` and onto the art as a top-right overlay pill; add a top-left
`Graduated` pill on graduated tokens, matching the existing progress pill's construction
(`absolute ... rounded-[4px] bg-black/60 px-1.5 py-0.5 text-[10px] leading-none text-white`, which
already carries the measured reason for `text-white` over `text-bone` on a fixed scrim: 9.78 and
20.01 on real token art, against 1.44 and 1.42 for `bone`). Use `rounded-chip` and `text-caption`
after changes 3 and 6. This buys back 4.5px on the ticker row and puts the two state flags where the
reference puts them.

#### 5d. Three text rows, not six

Ticker row, name, money row, then one muted footer carrying the 24h change, the age and a truncated
address. Volume, traders and the sparkline come off the card: the `<Spark>` becomes a full-width
overlay along the art's bottom edge above the curve strip, where it costs zero height, and volume
and traders stay in the list view, which has nine columns and exists for exactly that.

This reverses part of `b98618e "The cards never got the figures the rows did"`, so state the reason:
a 207px card cannot hold six figures at a size anyone can read, and the pass that added them is the
pass the owner said changed nothing. The one figure a trader scans, 24h, stays.

#### 5e. Five across

`components/BoardControls.tsx:481`:

```
grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3 xl:grid-cols-5
```

Two column figures, because change 2 ranks above this one and changes the container:

| at 1440 | content | column | card content box |
|---|---|---|---|
| no panel | 1100 | `(1100 − 64) / 5` = **207.2** | 165.2 |
| inside the change-2 panel (`sm:p-6`) | 1052 | `(1052 − 64) / 5` = **197.6** | 163.6 |

Resulting card, computed the same way as 2b, with `p-4`, `aspect-square` art, `text-title` ticker
with the tax pill removed (5c), one money line and one footer line:

```
1 + 195.6 + 16 + 23 + 17 + 12+23 + 12+16.5 + 16 + 1  =  ~333px   (197.6 column, in the panel)
1 + 205.2 + 16 + 23 + 17 + 12+23 + 12+16.5 + 16 + 1  =  ~343px   (207.2 column, no panel)
```

**About 198 x 333 inside the panel, art 59% of height,** against today's 263 x 431.75 at 45.3%. Two
rows of five stand 682px tall and show ten tokens; two rows of four today stand 880px and show
eight.

**What happens to the price, stated as the brief requires:** there is no price on the card any more
(5a), so the money row is a single 7-character figure, about 87px at `text-title`, with 163.6px of
content to sit in, and the `(column − 53) / 2` track that drove the whole ladder no longer exists.
If 5a is **not** taken, do not take 5e: the pair at 5-up needs 175.9px against 163.6px available
inside the panel and wraps to two lines by **12.3px** on `$0.000002500`, which is day one of every
launch (10.7px without the panel), and `text-right` on the price item then right-aligns a
full-width second line under a left-aligned label.

**No `2xl:`.** The last step stays `xl` at 1280. `app/globals.css:634-654` scales the shell with
`zoom` at 1600 / 1900 / 2400, and the invariant it states is that `stepStart / zoom` must exceed the
largest breakpoint in use: 1600/1.1 = 1454, 1900/1.2 = 1583, 2400/1.3 = 1846, all clear of 1280.
A `2xl:` anywhere raises that floor to 1536 and the first step stops clearing it. Verified: `2xl:`
appears **0 times** in `app/` and `components/` today.

#### 5f. Stop the ragged bottoms

`components/BoardControls.tsx:483` and the `<Link>` in `TokenCard`:

```jsx
<li key={row.address} className="h-full">{cards[row.address]}</li>
```
```jsx
<Link href={...} className="block h-full rounded-card ...">
```
and `flex h-full flex-col` on the `<article>` with the text block taking `flex-1`.

Fixes 2c, which is live today and gets worse under any change that makes a row's contents vary.

**Bundle risk:** medium. It is the largest diff and it changes the shape of the product surface the
owner is judging. Every number in it is computed from stated CSS and none of it is browser-verified.
Land 5a first on its own if a smaller step is wanted: it is a deletion, it fixes the width
constraint, and it makes 5b/5e safe afterwards.

---

### 6. Radii. `tailwind.config.ts`, then a sweep

```ts
borderRadius: {
  chip:  "8px",    // pills, chips, inputs, buttons, small overlays
  card:  "14px",   // was 8px. Cards and anything card-shaped
  panel: "18px",   // the bounded sections from change 2
},
```

Names chosen not to collide with Tailwind's own `sm` / `md` / `lg`, per the config's existing
`extend`-not-replace note. Then map: `rounded-[2px]` `[3px]` `[4px]` `[5px]` `[6px]` to
`rounded-chip`; `rounded-[8px]` and `rounded-[12px]` to `rounded-card`; leave `rounded-full` alone.
That is 100 of 198 source call sites moving from 4 to 6px up to 8px, and the card from 8 to 14.

**Why here and not first:** it is the single cheapest "this is a 2026 product" signal on the list,
and 45 of the 87 non-pill rendered radii are 5px today. It is ranked sixth only because it changes
nothing structural, so it reads as polish on top of changes 1 to 5 rather than as the modernization
by itself. If only one change ships this week, ship change 1. If two, ship 1 and 6.

**Risk:** low. One thing to check: a 14px radius on the `overflow-hidden` card clips the full-bleed
art at the corners more aggressively; confirm the monogram tint discs and the 6px curve strip along
the art's bottom edge still read at the corners.

---

### 7. Two defects worth fixing while nearby

- **The tape's double gutter** (2e). `components/TradeTape.tsx:299`: drop `max-w-[1180px] px-4
  sm:px-10` from the inner div, since the parent `<main>` already applies both. The tape's first item
  then lines up with the first card. If the tape is ever moved outside `<main>`, the classes go back.
- **The filter groups do not wrap** (2d). `components/BoardControls.tsx`, both
  `inline-flex gap-1 rounded-[6px] bg-[var(--surface-2)] p-1` groups: add `flex-wrap`. Five sort
  chips at `h-9 px-4 text-[12px] uppercase tracking-[0.08em]` cannot fit 343px of content at 375, and
  what they do instead is a text-shaping question rather than a layout one, which is precisely why
  it should not be left to chance.
- **On a phone, move the crown below the tape.** It is 198px of the roughly 550px that precede the
  board at 375 (2d), and it was moved onto every width in the same pass the owner is judging. Keep
  it on every width as asked, but order it after `TradeTape` at `<lg` so the board starts higher.

---

## 6. What was not measured

- **No live browser.** Every height in section 2 is arithmetic over stated CSS, not
  `getBoundingClientRect`. Widths in 2a are exact and independently cross-validated against three
  numbers this repo recorded separately; heights are computed and should be confirmed once in a real
  browser, in both themes.
- **The controls block at 375** cannot be derived from CSS: it depends on text shaping in a
  non-wrapping flex row. The fold number at 375 is given as `505.8 + C`.
- **Character widths** use the repo's own measured 8.625px per character at 14px tabular
  (`BoardControls.tsx`, "103.5, 112.6, 121.7 and 130.7px" for 12, 13, 14 and 15 characters). Label
  widths in proportional Geist are estimated from that and are the softest numbers in this document;
  they are used only to say whether a row wraps, and the margins quoted are 9 to 33px, not fractions
  of a pixel.
- **`316 x 421`** is the repo's own recorded figure and is not adopted. This document measures
  `263 x 431.75` at 4-up on 1440.
- **Whether the owner sees cards or the list** cannot be determined from HTML, because
  `ark:board-view` persists per browser.
- **The rendered histogram in 1b** includes both boards and any Next dev-overlay markup. The
  source-level count in 1a is the clean number.

## 7. Corrections to documentation in this repo

1. `components/BoardControls.tsx:390-470` describes a `grid-cols-2` money row that no longer exists.
   The row is `flex flex-wrap` with `grow` children, so it wraps rather than overflows, and the
   13-character ceiling is now 17 at 4-up and at 2-up/640. Rewrite with change 5.
2. The same block states "THERE IS NO xl STEP". Line 481 four lines below reads
   `xl:grid-cols-4`. It was reinstated by `97730dd`.
3. `app/page.tsx:44-51` argues the list default from `316x421 / 56% artwork`. Measured:
   `263 x 431.75 / 45.3%`.
4. `tailwind.config.ts:160-201` documents a type scale in detail. `text-title`, `text-head`,
   `text-display` and `text-hero` have zero call sites in the entire app.
