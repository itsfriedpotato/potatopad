# Theme contract — light/dark for ark-web

This is the single source of truth for the two-theme system. Every agent working
on it reads this file and does not invent values.

## The token set

Thirteen tokens. Names are FIXED and identical in both themes. Tailwind keys stay
exactly as they are today, so the ~260 existing class usages
(`bg-page`, `text-gold-hi`, `border-line`, …) keep working untouched. Only the
VALUES move behind them.

| token | dark (today) | light | note |
|---|---|---|---|
| `page` | `#101318` | `#F5F5F7` | the ground |
| `nav` | `#11141B` | `#FFFFFF` | |
| `card` | `#272A2F` | `#FFFFFF` | |
| `line` | `#0B0E13` | `#E4E4E9` | hairline |
| `gold.DEFAULT` | `#A78BFA` | `#6D28D9` | the accent |
| `gold.hi` | `#DDD6FE` | `#4C1D95` | |
| `gold.lo` | `#7C3AED` | `#7C3AED` | same in both, deliberately |
| `gold.on` | `#2E1065` | `#FFFFFF` | text ON an accent fill |
| `bone` | `#B1B1A9` | `#2B2B31` | body text |
| `cream` | `#EDEBE3` | `#16161A` | display text |
| `muted` | `#9A9994` | `#5B5B63` | secondary text |
| `gain` | `#7FB069` | `#2F7D32` | |
| `loss` | `#E58B72` | `#B3402A` | |

The light values were solved to preserve the CONTRAST RELATIONSHIPS of the dark
set, not picked. Measured against each theme's own `page`:

```
gold    6.81:1 light  vs  6.84:1 dark
muted   6.45:1 light  vs  6.52:1 dark
cream  17.30:1 light  vs 15.59:1 dark
gold.on on the accent fill: 7.10:1 light, 5.60:1 dark
```

Every AA gate passes in light: body 13.49, muted 6.45, accent 6.81, button label
7.10, gain 4.91, loss 5.47.

`card` and `nav` are both `#FFFFFF` in light and sit only 1.04:1 above `page`.
That is intentional and normal for a light UI: separation comes from `line`, not
from luminance. Do NOT "fix" it by darkening the page.

## Mechanism

CSS custom properties on `:root`, overridden under `:root[data-theme="light"]`.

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

Only the `-rgb` twin is restated in the light block. That works because both
declarations sit on `:root`: `--page` is substituted ONCE, there, against
whichever `--page-rgb` won on that element, and descendants inherit the finished
colour. It is NOT a live reference, and the earlier wording here saying it
"re-resolves at computed-value time" was wrong.

The difference only bites if someone scopes a theme to a SUBTREE rather than to
`<html>`. Verified in Chrome by moving the override to a mid-tree element: that
element then reports `--gold-rgb: 109 40 217` and `--gold: rgb(167 139 250)`
simultaneously, and its descendants SPLIT — `var(--gold)` keeps the outer theme
while every Tailwind class switches. A subtree theme would have to drop the
`:root` anchor and restate all thirteen wrappers.

For a partial alpha in hand-written CSS write `rgb(var(--x-rgb) / 0.4)`. Never
`rgba(var(--x), 0.4)` and never a bare `var(--x-rgb)` where a colour is wanted.

- Dark is the DEFAULT and the fallback. An unknown or missing theme is dark.
- `[data-theme="light"]` on `<html>` is the only light selector. Do not use a
  `.light` class, `prefers-color-scheme` alone, or a `[data-theme="dark"]`
  selector — dark must work with no attribute at all so SSR output is correct
  before any script runs.
- `color-scheme` must follow the theme so native form controls, scrollbars and
  the `<select>` on the board match.

## Rules

1. **No new hardcoded colour literals.** Every `#rrggbb` and `rgba(...)` in a
   component is a bug to be replaced with a token or a `var(--token)`.
2. **Never invert with a filter.** No `filter: invert()`, no `mix-blend-mode`
   tricks. Each theme states its own values.
3. **No flash of the wrong theme.** The stored preference must be applied before
   first paint, via a blocking inline script in `<head>`, not in a `useEffect`.
4. **Dark is the default, not a fallback.** `prefers-color-scheme` is not
   consulted anywhere, in CSS or in JS. A visitor who has never touched the
   toggle gets dark on a light desktop, deliberately: dark is the art-directed
   state and light is something you ask for. There are exactly two stored
   values, `light` and `dark`, and only `light` does anything.
5. **Artwork is dark-built.** `hero-argus-wide.png`, `bg-argus.jpg` and the mark
   are made for a dark ground. In light they need reduced opacity or a light
   treatment — never a colour inversion. If a piece cannot be made to work, say
   so rather than shipping it washed out.
6. **Anything unreadable in either theme is a defect**, including chart series,
   the TradingView surface, seals, the graduation stamp and the monogram tints.

## Verification

`npx tsc --noEmit` clean, `npm test` green, and every route 200 in BOTH themes.
The suite count is deliberately NOT written here: it moves every time anyone adds
a test, and a stale number in the file every agent reads first is worse than no
number. Run it and match what is on the branch. Contrast claims must be measured, not asserted.
