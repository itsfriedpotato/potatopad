import type {Config} from "tailwindcss";

// The palette no longer lives here. Every value moved into app/globals.css as a
// custom property so the same Tailwind key can resolve to two different colours
// depending on `data-theme` on <html>; see THEME-CONTRACT.md for the table and
// the measured contrast behind it. The KEYS below are load-bearing and frozen -
// roughly 260 class strings across the app spell them out - so only the values
// moved.
//
// The `rgb(var(--x) / <alpha-value>)` form is not decoration and must not be
// simplified back to a plain `var(--x)`. Tailwind v3 parses the colour string to
// build the slash-opacity utilities; with an opaque `var()` it cannot, and it
// does not warn - it silently emits nothing at all for `text-muted/60`,
// `bg-page/90`, `from-page/95` and the fifty-odd other modified usages, so the
// classes just stop existing. Hence the split in globals.css: `--muted-rgb`
// holds bare channels for Tailwind, `--muted` wraps them for hand-written CSS.
export default {
// `lib` IS SCANNED, and leaving it out was a silent bug rather than a tidy
// omission. lib/wallet.tsx is the first file outside these two directories to
// render JSX, and every class in it that no other file happened to also use was
// never emitted - Tailwind does not warn, it just does not generate them. What
// that looked like: the wallet picker's `max-w-[320px]` did not exist, so
// `w-full` inside a centred grid stretched the dialog edge to edge across a
// 2528px screen. Any future component here fails the same way, so the glob is
// the fix rather than moving the one file.
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}", "./lib/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        page:    "rgb(var(--page-rgb) / <alpha-value>)",
        nav:     "rgb(var(--nav-rgb) / <alpha-value>)",
        card:    "rgb(var(--card-rgb) / <alpha-value>)",
        line:    "rgb(var(--line-rgb) / <alpha-value>)",
        /// STILL CALLED `gold`, and it is violet. The name is a Tailwind KEY:
        /// renaming it means touching 260 class strings across 28 files, which
        /// is a separate change with a separate risk, so the values moved first
        /// and the key follows later.
        ///
        /// Argus is a violet mark - the logo's own #6801FA - and this palette
        /// was inherited from The Argus, a brand this site no longer is. A cold
        /// mark in a warm system reads as two brands sharing a page.
        ///
        /// #6801FA itself is NOT usable here: 2.64:1 on the dark page, under the
        /// 3:1 floor for even large text. So the raw violet stays on the artwork
        /// and the interface uses a lifted one. Each dark value was matched to
        /// the CONTRAST of the gold it replaced, so nothing changed weight:
        ///
        ///   DEFAULT  #C89848  7.13:1  ->  #A78BFA   6.84:1
        ///   hi       #E7CF75 12.03:1  ->  #DDD6FE  13.40:1
        ///   lo       #7B5A37  2.98:1  ->  #7C3AED   3.27:1
        ///   on       #664526  3.29:1  ->  #2E1065   5.60:1   (on the button)
        ///
        /// `on` is the one that changed materially, and it is a fix: text on the
        /// old gold button was 3.29:1, which fails AA for normal text. The light
        /// theme repeats that exercise against its own ground; the numbers are
        /// in THEME-CONTRACT.md.
        gold: {
          DEFAULT: "rgb(var(--gold-rgb) / <alpha-value>)",
          hi:      "rgb(var(--gold-hi-rgb) / <alpha-value>)",
          lo:      "rgb(var(--gold-lo-rgb) / <alpha-value>)",
          on:      "rgb(var(--gold-on-rgb) / <alpha-value>)",
        },
        bone:    "rgb(var(--bone-rgb) / <alpha-value>)",
        /// One step brighter than bone. For display type over the hero artwork,
        /// where bone reads as grey against a lit oil painting rather than as
        /// the warm white it is on flat page. In light it inverts the role and
        /// goes one step DARKER than bone, for the same reason.
        cream:   "rgb(var(--cream-rgb) / <alpha-value>)",
        muted:   "rgb(var(--muted-rgb) / <alpha-value>)",
        /// Below muted, for placeholders only. See the note in globals.css: a
        /// placeholder that matches body text makes an empty form look filled.
        hint:    "rgb(var(--hint-rgb) / <alpha-value>)",
        /// 🔴 THE SECOND ACCENT, AND IT IS NOT DECORATION. Sampled from the
        /// brand art (h35-49: the wreath, the crown, the lit temple, the
        /// torch), against violet's h280-286 for the eye and the energy.
        /// Violet marks what you can DO; laurel marks what has been ACHIEVED,
        /// which today is King of the Hill and Graduated and nothing else.
        /// Widen that list and the palette becomes two hues instead of a
        /// system. See the long note in globals.css for why not lime.
        laurel:  "rgb(var(--laurel-rgb) / <alpha-value>)",
        "laurel-on": "rgb(var(--laurel-on-rgb) / <alpha-value>)",

        gain:    "rgb(var(--gain-rgb) / <alpha-value>)",
        loss:    "rgb(var(--loss-rgb) / <alpha-value>)",
      },
      fontFamily: {
        display: ["var(--font-display)", "ui-sans-serif", "system-ui", "sans-serif"],
        sans:    ["var(--font-sans)", "system-ui", "sans-serif"],
      },
      borderRadius: {card: "8px"},
    },
  },
  plugins: [],
} satisfies Config;
