# Theme contract — light/dark for ark-web

This file records the RULES. **It does not record the values.**

🔴 **`app/globals.css` IS THE AUTHORITY FOR EVERY VALUE**, and this file used to
claim otherwise. It carried a thirteen-row table calling itself "the single
source of truth" that any agent should read "and not invent values" from, and by
2026-09-09 it disagreed with the code on **nine of thirteen colours and on the
mechanism itself**. Its quoted contrast ratios measured a palette that no longer
existed. Anyone who trusted it planned against the wrong theme.

A value table in a second file is a table that goes stale, silently, while
sounding authoritative. So there is not one here any more. The values live beside
the reasoning and the measurements that produced them, in `globals.css`, in one
place, and this file points at them.

## Mechanism

**LIGHT is the bare `:root`. DARK is `:root[data-theme="dark"]`.**

That is the opposite of what this file said until 2026-09-09, and the opposite of
what it said for the whole life of commit `7b13369`, which made light the default
by SWAPPING which block carried the bare selector.

TWO PROPERTIES PER TOKEN, and this correction came from implementation rather
than design. This file originally said "Tailwind maps its existing colour keys
to `var(--token)`". Done literally that silently breaks ~51 usages: Tailwind v3
builds its slash-opacity utilities by PARSING the colour string in the config,
an opaque `var(--page)` is unparseable, and it emits nothing at all without
warning. `text-muted/60` (18 uses), `text-muted/70` (15), the `from-page/95`
gradient stops and the `border-gold-lo/*` family would all have vanished.

So each token has:

- `--page-rgb: 16 19 24` — bare channels. What Tailwind consumes, via
  `rgb(var(--page-rgb) / <alpha-value>)`. NOT a valid colour on its own.
- `--page: rgb(var(--page-rgb))` — the colour form, for hand-written CSS, inline
  styles, SVG fill/stroke and keyframes.

🔴 **The fourteen wrappers and the six tint discs are declared ONCE, in their own
`:root` rule that belongs to no theme.** Only the `-rgb` twins are restated per
theme. That works because every declaration sits on `:root`: `--page` is
substituted once, there, against whichever `--page-rgb` won on that element, and
descendants inherit the finished colour. It is NOT a live reference.

They live in their own rule because of what happened when they did not. The
`7b13369` selector swap left them inside the dark block, so on the DEFAULT theme
all twenty resolved empty, and an invalid `var()` invalidates its whole
declaration. Tailwind never noticed, because it compiles to
`rgb(var(--x-rgb) / a)` and the channels existed in both blocks. Hand-written CSS
and inline SVG did: the backdrop art and both scrims never painted, `.ark-bar > i`
drew a transparent fill in a visible groove, the monogram discs went transparent
on roughly a third of all tokens, and the chart lost its axis ticks, baseline and
crosshair. Nobody saw it for a day.

One exception, and it is deliberate: **`--tint-ink` stays per theme.** It is
`gold-on` in light and `gold-hi` in dark, because gold-hi swings `#DDD6FE` to
`#4C1D95` and dark violet letters on a violet disc measure 1.89:1. Hoisting it
with the hues cost dark its ink for one render during this very fix.

The difference only bites if someone scopes a theme to a SUBTREE rather than to
`<html>`. Verified in Chrome by moving the override to a mid-tree element: that
element then reports `--gold-rgb: 109 40 217` and `--gold: rgb(167 139 250)`
simultaneously, and its descendants SPLIT — `var(--gold)` keeps the outer theme
while every Tailwind class switches. A subtree theme would have to drop the
`:root` anchor and restate all fourteen wrappers.

For a partial alpha in hand-written CSS write `rgb(var(--x-rgb) / 0.4)`. Never
`rgba(var(--x), 0.4)` and never a bare `var(--x-rgb)` where a colour is wanted.

- **LIGHT is the DEFAULT and the fallback.** An unknown or missing theme is light.
- `[data-theme="dark"]` on `<html>` is the only dark selector. Light must work
  with no attribute at all, so the SSR output is correct before any script runs.
- `color-scheme` must follow the theme so native form controls, scrollbars and
  the `<select>` on the board match.

## Rules

1. **No new hardcoded colour literals.** Every `#rrggbb` and `rgba(...)` in a
   component is a bug to be replaced with a token or a `var(--token)`.
2. **Never invert with a filter.** No `filter: invert()`, no `mix-blend-mode`
   tricks. Each theme states its own values.
3. **No flash of the wrong theme.** The stored preference must be applied before
   first paint, via a blocking inline script in `<head>`, not in a `useEffect`.
4. **Light is the default.** `prefers-color-scheme` is not consulted anywhere,
   in CSS or in JS. There are exactly two stored values, `light` and `dark`, and
   only `dark` does anything.

   🔴 **And most readers are in dark anyway.** Every contrast defect this
   codebase has found was found in the theme nobody was checking. Check both,
   every time, and measure rather than look.
5. **Artwork is dark-built.** `hero-argus-wide.png`, `bg-argus.jpg` and the mark
   are made for a dark ground. In light they need reduced opacity or a light
   treatment — never a colour inversion. If a piece cannot be made to work, say
   so rather than shipping it washed out.
6. **Anything unreadable in either theme is a defect**, including chart series,
   the TradingView surface, seals, the graduation stamp and the monogram tints.

## Verification

## Type

Colour was never the only contract. There was no type contract at all: 470
`text-[NNpx]` call sites, twelve sizes between 9 and 42, no ratio between any two
of them, and not one Tailwind size class. 89% of all type was 15px or smaller. A
page whose whole vocabulary is 10-13px has no hierarchy, because everything is a
caption and so nothing is a headline, and readers report that as "low contrast"
and "looks old" while every colour pair in the file measures fine.

🔴 **`tailwind.config.ts` IS THE AUTHORITY FOR THE VALUES**, for exactly the
reason `globals.css` is the authority for the colours: a second copy of seven
numbers is seven numbers that go stale silently while sounding official. What is
recorded here is only the part that must not drift.

**Seven keys, anchored at `body` and derived by √2**, with one 2^¼ half-step at
`small` because a data UI needs a size between caption and body and √2 offers
none:

`text-caption` · `text-small` · `text-body` · `text-title` · `text-head` ·
`text-display` · `text-hero`

### Rules

1. **New type takes a key, not `text-[NNpx]`.** The 470 arbitrary values are
   being converted file by file and are not a precedent. An arbitrary value is
   also a size with NO line-height, which is how the whole site came to inherit
   1.5 at every size including display ones.
2. **The scale's line-heights are unitless and must stay unitless.** Tailwind
   accepts `"24px"` in that slot quite happily and it INHERITS: one `text-body`
   on a container then pins every descendant to a 24px line box whatever its own
   size. This is what lets `<body>` carry `text-body` at all.
3. **`leading-*` and `tracking-*` still override the scale**, because Tailwind
   emits fontSize before both. That is load-bearing rather than incidental: the
   addresses set in `leading-relaxed` and every `tracking-[0.09em]` micro label
   depend on it. Verified in the built stylesheet, not assumed.
4. **Never a `2xl:` variant, and no `screens` key.** Unrelated to type on its
   face and not at all in practice, because a display step invites a responsive
   one: `.app-scale` breaks the moment the largest breakpoint in use passes 1280.
   The invariant and its arithmetic are in `app/globals.css`.
5. **`font-mono` is for numbers, tickers and addresses.** Not for the labels
   beside them and not for names. It is Geist Mono, the display face's own
   companion; the argument for it is beside the `mono` key in
   `tailwind.config.ts`.
6. 🔴 **Leave `tabular-nums` alone.** It is on ~479 elements and it is already
   right. "No tabular figures is a tell" is false, and DexScreener sets `normal`.
   Tabular figures matter when digits change IN PLACE, which is this site's live
   price case exactly, and that is the whole reason they are here.

## Verification

`npx tsc --noEmit` clean, `npm test` green, and every route 200 in BOTH themes.
The suite count is deliberately NOT written here: it moves every time anyone adds
a test, and a stale number in the file every agent reads first is worse than no
number. Run it and match what is on the branch. Contrast claims must be measured, not asserted.
