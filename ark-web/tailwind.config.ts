import type {Config} from "tailwindcss";

// Palette sampled from the mockup, not invented. The two accent colours are the
// corrected ones: the mockup's green and red measured 3.63:1 and 2.37:1 on the
// card surface, which is unreadable, so they were replaced with a matched pair
// at ~5.7:1 that still sits inside the warm palette.
export default {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        page:    "#101318",
        nav:     "#11141B",
        card:    "#272A2F",
        line:    "#0B0E13",
        /// STILL CALLED `gold`, and it is violet. The name is a Tailwind KEY:
        /// renaming it means touching 260 class strings across 28 files, which
        /// is a separate change with a separate risk, so the values moved first
        /// and the key follows later.
        ///
        /// Argus is a violet mark - the logo's own #6801FA - and this palette
        /// was inherited from The Ark, a brand this site no longer is. A cold
        /// mark in a warm system reads as two brands sharing a page.
        ///
        /// #6801FA itself is NOT usable here: 2.64:1 on #101318, under the 3:1
        /// floor for even large text. So the raw violet stays on the artwork and
        /// the interface uses a lifted one. Each value below is matched to the
        /// CONTRAST of the gold it replaces, so nothing changes weight:
        ///
        ///   DEFAULT  #C89848  7.13:1  ->  #A78BFA   6.84:1
        ///   hi       #E7CF75 12.03:1  ->  #DDD6FE  13.40:1
        ///   lo       #7B5A37  2.98:1  ->  #7C3AED   3.27:1
        ///   on       #664526  3.29:1  ->  #2E1065   5.60:1   (on the button)
        ///
        /// `on` is the one that changes materially, and it is a fix: text on the
        /// old gold button was 3.29:1, which fails AA for normal text.
        gold:    {DEFAULT: "#A78BFA", hi: "#DDD6FE", lo: "#7C3AED", on: "#2E1065"},
        bone:    "#B1B1A9",
        /// One step brighter than bone. For display type over the hero artwork,
        /// where bone reads as grey against a lit oil painting rather than as
        /// the warm white it is on flat #101318.
        cream:   "#EDEBE3",
        muted:   "#9A9994",
        gain:    "#7FB069",
        loss:    "#E58B72",
      },
      fontFamily: {
        display: ["var(--font-display)", "Georgia", "serif"],
        sans:    ["var(--font-sans)", "system-ui", "sans-serif"],
      },
      borderRadius: {card: "8px"},
    },
  },
  plugins: [],
} satisfies Config;
