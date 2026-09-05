import type { Config } from "tailwindcss";

/**
 * ARGUS theme, built on Arc's own published palette.
 *
 * The site used to be potato.fm: a dark, warm-gold terminal. ARGUS is Arc-native
 * and light. Rather than touch every one of the ~1,300 hardcoded colours in the
 * component tree, the scales the components already lean on are redefined here,
 * and the neutral ramp is INVERTED.
 *
 * Inversion is the whole trick. On a dark site, components reach for light text
 * (`text-neutral-100`) and dark fills (`bg-neutral-900`). Flip the ramp and those
 * exact class names mean the right thing again on white: `text-neutral-100`
 * becomes ink, `bg-neutral-900` becomes the quiet panel. One config change moves
 * the bulk of the surface, and the leftovers are literal hexes handled separately.
 *
 * Every shade the tree actually references is defined, including the ones no
 * component would want. An undefined shade silently falls through to stock
 * Tailwind, and stock `amber-200` is a pale yellow that vanishes on white, which
 * is the kind of bug that ships because it renders without erroring.
 *
 * Colour rules inherited from design/DESIGN.md in the argus repo. They are
 * load-bearing, not decorative:
 *   - blockstream-gold (#E9A13F) is 2.18:1 on white. GOLD IS NEVER TEXT. It is a
 *     2px left rule or a filled dot, and the words beside it are ink or body.
 *   - consensus-mauve (#908290) is 3.63:1. Marks and rules only, never text.
 *   - Arc's palette has no green, so the old neon buy-flash and sage "up" colour
 *     have nowhere to land. Up is validator-blue, down is burnt-block. Both clear
 *     7:1, and blue/brown is friendlier to colour-blind readers than green/red.
 */

/** Up, positive, highlight. validator-blue at 500 (7.34:1 on white). */
const UP = {
  50: "#EEF3F9",
  100: "#DCE7F2",
  200: "#ACC6E9", // sky-sync
  300: "#6E93C4",
  400: "#3D6BA8",
  500: "#2F578C", // validator-blue
  600: "#24456F",
  700: "#1B3158", // protocol-navy
  800: "#162846",
  900: "#111F36",
  950: "#0B1523",
} as const;

/** Down, negative, serious. burnt-block at 500 (10.54:1 on white). */
const DOWN = {
  50: "#FAF1EF",
  100: "#F3DFDA",
  200: "#E3BDB3",
  300: "#C0827A", // miner-clay
  400: "#8A3620",
  500: "#702718", // burnt-block
  600: "#5E2014",
  700: "#4B1A10",
  800: "#38130C",
  900: "#260D08",
  950: "#170805",
} as const;

/** The Argus accent. quantum-plum at 400/500 (7.11:1), the violet in the logo. */
const PLUM = {
  50: "#F3EFF8",
  100: "#E7DFF0",
  200: "#CFBFE1",
  // Every step from 300 down is used as TEXT somewhere in the tree, so every
  // step from 300 down clears 4.5:1 on white. 400 is deliberately a shade
  // lighter than 500 so the many `bg-amber-500 hover:bg-amber-400` buttons
  // actually change on hover instead of silently doing nothing.
  300: "#7A5E9F", // 5.34:1
  400: "#70558F", // 6.20:1
  500: "#664C88", // quantum-plum, 7.11:1
  600: "#4F3A6B",
  700: "#412C5C", // cipher-violet
  800: "#35244B",
  900: "#2A1D3C",
  950: "#1F1530",
} as const;

const config: Config = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}", "./lib/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        // Inverted neutral ramp. Low numbers are dark (text), high numbers are
        // light (surfaces), the reverse of Tailwind's convention, which is what
        // makes the dark-site class names come out correct on a light page.
        neutral: {
          50: "#1B3158", // protocol-navy. Ink.
          100: "#1B3158", // ink
          200: "#253C63",
          300: "#41464C", // gray-700. Body.
          400: "#41464C", // body
          500: "#41464C", // body. Was the muted-text step; size and tracking
          600: "#908290", //   carry hierarchy now, not a washed-out grey.
          700: "#D5E0E7", // static-ether. Every 1px rule.
          800: "#E8EDF1",
          900: "#F4F6F8", // panel
          950: "#FFFFFF", // page
        },
        // `amber` was the old warm-gold brand accent, and it is the single most
        // used colour in the tree (~200 references). It cannot stay gold: gold is
        // 2.18:1 on white and this codebase uses it for text, links and active
        // nav. It becomes the Argus violet, which is text-safe and is the logo.
        amber: PLUM,
        green: UP,
        red: DOWN,
        // Stray stock palettes the tree reaches for. Left undefined they would
        // render as saturated Tailwind defaults against Arc's muted palette.
        teal: UP,
        emerald: UP,
        sky: UP,
        rose: DOWN,
        // Warnings. Mapped to the serious ramp rather than to gold, because gold
        // cannot carry the words. Where a warning wants gold it takes a
        // `.rule-attention` left rule and keeps its text in ink.
        orange: DOWN,
        violet: PLUM,
        fuchsia: PLUM,
        // Semantic tokens for the states in design/DESIGN.md 1.4. `attention`
        // exists because mapping amber onto plum left NO Tailwind token that
        // produces Arc's gold, and the design calls for gold as a 2px left rule.
        // It is a BORDER AND FILL COLOUR ONLY: at 2.18:1 on white it cannot
        // carry text, so `text-attention` is always a bug. Reach for the
        // `.rule-attention` component class in globals.css first.
        attention: "#E9A13F", // blockstream-gold
        notable: "#702718", // burnt-block, 10.54:1, safe as text
        unchecked: "#908290", // consensus-mauve, 3.63:1, marks and rules only
        // The four surface and text roles, so `text-ink` and `bg-panel` work the
        // way `text-notable` already does. They mirror the CSS vars in
        // globals.css rather than replacing them: the vars are what the
        // component classes are built from, these are for one-off utilities.
        //
        // The tree is still full of the literal hexes the mechanical pass wrote,
        // and they are all correct. Converting them is a separate, deliberate
        // pass, not a find-and-replace: these values also appear inside JS option
        // objects, SVG fill attributes and Tailwind arbitrary values, where a
        // class name is not a legal substitution. New code should reach for the
        // token; old code is not wrong, only verbose.
        page: "#FFFFFF",
        panel: "#F4F6F8",
        rule: "#D5E0E7", // static-ether
        ink: "#1B3158", // protocol-navy, 12.91:1
        body: "#41464C", // gray-700, 9.52:1
        link: "#2F578C", // validator-blue, 7.34:1
        argus: "#664C88", // quantum-plum, 7.11:1
      },
      fontFamily: {
        // Arc's own stack. Space Grotesk sets headlines light, large and tight;
        // DM Sans carries body and tables; Space Mono is for addresses, block
        // numbers and hashes, and nothing else.
        // The wordmark alone. Carved capitals for a name out of Greek myth; the
        // note in app/layout.tsx says why it goes no further than the name.
        wordmark: ["var(--font-wordmark)", "Cinzel", "Georgia", "serif"],
        display: ["var(--font-space-grotesk)", "ui-sans-serif", "system-ui", "sans-serif"],
        sans: [
          "var(--font-dm-sans)",
          "ui-sans-serif",
          "system-ui",
          "-apple-system",
          "BlinkMacSystemFont",
          "Segoe UI",
          "Roboto",
          "Helvetica Neue",
          "Arial",
          "sans-serif",
        ],
        mono: [
          "var(--font-space-mono)",
          "ui-monospace",
          "SFMono-Regular",
          "Menlo",
          "Monaco",
          "Consolas",
          "Liberation Mono",
          "Courier New",
          "monospace",
        ],
      },
      fontSize: {
        // design/DESIGN.md §2. A report is not a landing page, so Arc's 89px
        // headline proportion is kept but scaled down.
        display: ["3.5rem", { lineHeight: "1.05", letterSpacing: "-0.03em" }],
        question: ["1.75rem", { lineHeight: "1.15", letterSpacing: "-0.01em" }],
        answer: ["1.1875rem", { lineHeight: "1.55" }],
        figure: ["2rem", { lineHeight: "1.1", letterSpacing: "-0.01em" }],
        micro: ["0.6875rem", { lineHeight: "1.2", letterSpacing: "0.12em" }],
      },
    },
  },
  plugins: [],
};

export default config;
