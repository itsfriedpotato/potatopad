/**
 * The ARGUS mark.
 *
 * The full logo is a sphere tiled with eyes (public/argus/logo.png). At 24px that
 * detail turns to mush, so the header mark is the sphere's central motif on its
 * own: one eye, the almond, the violet iris, the pupil and the highlight. It is
 * the same shape a reader has already seen large, which is what makes a small
 * mark legible rather than merely present.
 *
 * The almond is `currentColor`, so the mark takes the ink of whatever it sits in.
 * The iris keeps quantum-plum, because that violet is the brand and it is the one
 * colour that should not drift with context.
 */
export function ArgusLogo({ className = "h-6 w-6" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden>
      {/* The almond. Two arcs meeting at the corners. */}
      <path
        d="M1.5 12C1.5 12 6 5.5 12 5.5C18 5.5 22.5 12 22.5 12C22.5 12 18 18.5 12 18.5C6 18.5 1.5 12 1.5 12Z"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <circle cx="12" cy="12" r="4.5" fill="#664C88" />
      <circle cx="12" cy="12" r="2.1" fill="#1B3158" />
      <circle cx="13.5" cy="10.4" r="1.15" fill="#FFFFFF" />
    </svg>
  );
}
