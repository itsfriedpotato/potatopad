import Image from "next/image";
import Link from "next/link";

export const metadata = {
  title: "Nothing here to watch",
};

/// 404.
///
/// The art is the painting's own crying emoji. It was chosen when this page
/// said "you missed the boat" and read as somebody left on the shore; the copy
/// is no longer the ark's, but a face that has not found what it came for still
/// fits a 404, so the image stays rather than being swapped for its own sake.
///
/// Aiming for funny rather than apologetic: a 404 is a dead end either way, and
/// the brand's whole line is that everyone gets aboard, so the joke writes
/// itself when a page does not. The escape routes stay obvious regardless -
/// nobody should have to enjoy the joke to find their way out.
export default function NotFound() {
  return (
    <main className="mx-auto max-w-[1180px] px-4 sm:px-10 py-10">
      <div className="relative overflow-hidden rounded-[12px] border border-line">
        <Image
          src="/brand/ark-404.jpg"
          alt="The meme procession boarding the ark, with a crying emoji left behind on the shore"
          width={1440}
          height={831}
          priority
          className="h-[380px] w-full object-cover object-[62%_46%] sm:h-[440px]"
        />

        {/* This shadow is the whole scrim - unlike the home hero there is no
            gradient under it, so the halo is the only thing holding the type off
            a lit painting. `--page` rather than a fixed near-black so it flips:
            a dark halo behind light type in dark, a light halo behind dark type
            in light. The painting itself does not move in either theme, which is
            exactly why the halo has to. */}
        <div
          className="absolute inset-0 flex flex-col justify-end px-6 pb-8 sm:justify-center sm:px-12 sm:pb-0"
          style={{textShadow: "0 2px 18px rgb(var(--page-rgb) / 0.95), 0 1px 3px rgb(var(--page-rgb) / 0.9)"}}
        >
          <p className="mb-3 text-[11px] uppercase tracking-[0.14em] text-gold">Error 404</p>

          {/* Was "You missed the boat", with a body about forty days of water.
              Both were the ark's, and neither told a lost reader anything they
              could act on. The eye is the brand and the replacement uses it, but
              the body now spends its second sentence on the ONE thing that
              actually recovers a mistyped token URL. */}
          <h1 className="max-w-[16ch] font-display text-[34px] leading-[1.03] tracking-[-0.01em] text-cream sm:text-[46px] lg:text-[54px]">
            Nothing here to watch.
          </h1>

          <p className="mt-4 max-w-[46ch] font-display text-[16px] leading-relaxed text-bone sm:text-[19px]">
            This page does not exist. If you were after a token, every launch lives at
            its own contract address &mdash; check the one you followed.
          </p>

          <div className="mt-7 flex flex-wrap gap-3">
            <Link
              href="/"
              className="rounded-[6px] bg-gold px-[22px] py-[11px] text-[14px] font-medium text-gold-on transition-colors hover:bg-gold-hi"
            >
              Back to the board
            </Link>
            {/* "See what did board" pointed at /launches, which served
                invented market caps and percentage changes - so a reader who
                had just hit a dead end was offered a button to fabricated
                figures. The page is deleted; this button had nowhere honest to
                go, and "Back to the board" above it already says the same
                thing about a page that reads the Portal. */}
          </div>
        </div>
      </div>
    </main>
  );
}
