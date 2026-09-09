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
        /// 🔴 THIS KEY DID NOT EXIST, so `font-mono` was stock Tailwind's stack
        /// - which is to say whatever monospace the reader's machine happens to
        /// ship. Menlo on a Mac, Consolas on Windows, Liberation Mono on a Linux
        /// box, and Courier New on anything old enough. Eight call sites, every
        /// one of them a hex address or a figure, each rendering in a different
        /// face per visitor and none of them the face anyone chose.
        ///
        /// Geist Mono rather than JetBrains Mono or IBM Plex Mono, and the
        /// reason is NOT tabular figures. Every monospace has those by
        /// construction: a fixed advance width is the definition, so "it has
        /// true tabular figures" does not separate any two candidates here. The
        /// two things that do differ:
        ///
        /// It is Geist's OWN companion. Same skeleton, same x-height, same cap
        /// height as the display face already loaded above, so a figure in mono
        /// beside its label in Geist reads as one voice at one size. JetBrains
        /// Mono next to Geist reads as two vendors sharing a row - it is drawn
        /// with a taller x-height and rounder counters, and at the 11-13px this
        /// site sets addresses in, that mismatch is the whole impression.
        ///
        /// And its zero is slashed. This site prints 42-character hex addresses
        /// to readers who are about to paste one into a wallet. 0 against O is
        /// the one confusion in that string that costs money, and a face that
        /// draws them alike is the wrong face for the job regardless of how it
        /// looks anywhere else.
        mono: ["var(--font-mono)", "ui-monospace", "SFMono-Regular", "Menlo", "monospace"],
      },

      /// THE TYPE SCALE. There was none.
      ///
      /// 470 `text-[NNpx]` call sites spelled out twelve sizes between 9 and 42
      /// with no ratio between any two of them, and not one Tailwind size class
      /// anywhere. 89% of all type on the site was 15px or smaller; 321 of the
      /// 470 sat between 10 and 13. That is an accumulation rather than a scale,
      /// and it has one visible symptom: when the whole vocabulary is 10-13px
      /// every line is a caption, so nothing reads as a headline, and readers
      /// report that as "low contrast" and "looks old" even where the colour
      /// measures fine. It is a hierarchy failure being described as a colour
      /// one.
      ///
      /// Seven steps, anchored at `body` 16 and derived outward by √2:
      ///
      ///   caption  11    16 / √2       = 11.31
      ///   small    13    11.31 × 2^¼   = 13.45    <- the one half-step
      ///   body     16    the anchor
      ///   title    23    16 × √2       = 22.63
      ///   head     32    22.63 × √2    = 32
      ///   display  45    32 × √2       = 45.25
      ///   hero     64    45.25 × √2    = 64
      ///
      /// √2 rather than the usual 1.25 major third, because 1.25 cannot span
      /// this range: seven steps from an 11 base tops out at 42, which is
      /// exactly the ceiling the site already had and the one thing the brief
      /// asked to break. √2 also buys what was actually missing - adjacent steps
      /// differ by 41%, so a caption cannot be mistaken for body text at a
      /// glance, and a title cannot be mistaken for a subhead.
      ///
      /// `small` is the ONE half-step (2^¼ = 1.189) and it is there because this
      /// is a data UI, not a magazine. 209 of the existing call sites are 11 or
      /// 12px table cells, chips and menu rows; √2 offers nothing at all between
      /// 11 and 16, and 16 in a dense row is a different layout rather than a
      /// bigger label. One half-step in the crowded zone, none anywhere else, so
      /// the ratio still governs everything above body.
      ///
      /// 🔴 LINE-HEIGHTS ARE UNITLESS ON PURPOSE. Tailwind takes `"24px"` in
      /// this slot quite happily and it INHERITS: `text-body` on a wrapper then
      /// pins every descendant to a 24px line box whatever its own size, which
      /// is a whole-subtree defect from one class on one container. A ratio
      /// inherits as a ratio and cannot do it, so the same key is safe on <body>
      /// and on a leaf, and that is why <body> can carry `text-body` at all.
      ///
      /// The ratio tightens as the size grows, which is the only reason to bind
      /// leading to size in the first place: 1.5 is right for a paragraph and
      /// absurd at 64px, where it opens 32px of air between two words nobody
      /// then reads as one headline. Everything on the site currently inherits
      /// 1.5 from preflight, so the small end barely moves - 13px goes 19.5 to
      /// 18.85 - and the display end is where this earns its keep.
      ///
      /// 🔴 `leading-*` AND `tracking-*` STILL WIN over these, and a good deal
      /// depends on it. Tailwind emits utilities in corePlugins order, where
      /// fontSize sits at index 118 against lineHeight at 123 and letterSpacing
      /// at 124, so an explicit later rule of equal specificity overrides the
      /// tuple. That is what keeps the two `leading-relaxed` addresses in
      /// components/Nav.tsx and every `tracking-[0.09em]` micro label on the
      /// site reading as they did. Verified in the built stylesheet rather than
      /// reasoned about, because the order is a property of Tailwind's internals
      /// and not of anything written in this file.
      ///
      /// Negative tracking from `title` up. Geist's sidebearings are drawn for
      /// text sizes and they scale with the glyphs, so at 45 and 64 a word comes
      /// apart into letters. The em values put the display pair at -1.80px and
      /// -2.88px of real tracking, which is the band Geist is set in at display
      /// sizes.
      ///
      /// 🔴 EXTENDED, NOT REPLACED, and that is a concurrency decision rather
      /// than an aesthetic one. Replacing `theme.fontSize` would delete
      /// Tailwind's own `text-xs`/`text-sm`/`text-base` ladder, which nothing
      /// uses today - and a teammate who writes `text-sm` in a file this scale
      /// has not reached yet would get a class that emits NOTHING, silently, in
      /// the exact way the note at the top of this file describes. Two ladders
      /// is the smaller problem. Note the near-collision that leaves: `text-sm`
      /// is Tailwind's 14px and `text-small` is this scale's 13px.
      fontSize: {
        caption: ["11px", {lineHeight: "1.45"}],
        small:   ["13px", {lineHeight: "1.45"}],
        body:    ["16px", {lineHeight: "1.5"}],
        title:   ["23px", {lineHeight: "1.3",  letterSpacing: "-0.011em"}],
        head:    ["32px", {lineHeight: "1.2",  letterSpacing: "-0.022em"}],
        display: ["45px", {lineHeight: "1.1",  letterSpacing: "-0.04em"}],
        /// 1.05 rather than a flat 1.0. At 1.0 the line box is exactly one em
        /// and Geist's ascender-to-descender runs slightly over that, so a
        /// headline with a descender in it clips against whatever sits below.
        hero:    ["64px", {lineHeight: "1.05", letterSpacing: "-0.045em"}],
      },

      borderRadius: {card: "8px"},
    },
  },
  plugins: [],
} satisfies Config;
