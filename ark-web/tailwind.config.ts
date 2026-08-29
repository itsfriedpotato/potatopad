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
        gold:    {DEFAULT: "#C89848", hi: "#E7CF75", lo: "#7B5A37", on: "#664526"},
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
