"use client";

import {useCallback, useEffect, useRef, useState} from "react";
import {TokenAvatar} from "@/components/TokenAvatar";
import {hasRenderableLogo} from "@/lib/logo";

/// The token's logo on the token page, enlargeable.
///
/// A WRAPPER RATHER THAN A CHANGE TO TokenAvatar, and that is the whole shape
/// of this file. Six call sites render that component - the board card, the
/// list row, the featured strip, the crown, the Arc index table and this page -
/// and it is `aria-hidden="true"` on purpose, because every one of them prints
/// the ticker in text beside it and a screen reader gains nothing from a
/// duplicate. Making it clickable would turn a decoration into a control on all
/// six, five of which have no business being one, and would leave those five
/// announcing a nameless button.
///
/// So the decoration stays a decoration and this adds a control around it,
/// which is also what forces the accessibility work below to live here: a
/// control needs a name, keyboard reach, a way out, and somewhere for focus to
/// land afterwards.
///
/// NOT CLICKABLE WHEN THERE IS NOTHING TO ENLARGE, which is the common case
/// rather than an edge one. About a third of the tokens this site indexes expose
/// neither logo() nor tokenURI() and never will, so their avatar IS the monogram
/// disc. Offering to enlarge a two-letter monogram is a promise the modal cannot
/// keep, and it would be offered on hundreds of pages. The gate uses the same
/// predicate the renderer uses - not a truthiness check on the string - because
/// `usableSrc` rejects plenty of non-null values: http, data:, IP literals,
/// dotless hosts, and the one token in the index whose logo() returns
/// "0.0.0.0:8080", which is not a URL at all.
///
/// A URL that passes that gate can still be DEAD, and that case is left to
/// degrade rather than be prevented. The enlarged view is another TokenAvatar,
/// so a 404 inside the modal paints the same monogram it would have painted in
/// the plate. Knowing in advance would mean fetching every logo server-side to
/// decide whether a button should exist, which is a lot of machinery to avoid
/// one anticlimax.
export function TokenLogoZoom({
  src,
  symbol,
  address,
  size,
}: {
  src?: string | null;
  symbol: string;
  address?: string;
  /// The size of the avatar IN THE PAGE. The enlarged one is fixed; see below.
  size: number;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const close = useRef<HTMLButtonElement | null>(null);

  const dismiss = useCallback(() => {
    setOpen(false);
    // Focus goes back where it came from. Without this it falls to <body> and a
    // keyboard reader is dropped at the top of the document, having lost the
    // place they were reading.
    trigger.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    close.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") dismiss();
    };
    // On window, not on the dialog: Escape has to work wherever focus sits.
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, dismiss]);

  const avatar = <TokenAvatar src={src} symbol={symbol} size={size} address={address} />;

  if (!hasRenderableLogo(src)) return avatar;

  return (
    <>
      <button
        ref={trigger}
        type="button"
        onClick={() => setOpen(true)}
        // The avatar inside is aria-hidden, so without this the button has no
        // accessible name at all. "$" is dropped: a screen reader reads it as
        // "dollar" and the ticker is not a currency.
        aria-label={`View the ${symbol} logo at full size`}
        // The modal is rendered as a sibling below rather than inside the
        // button, so aria-expanded would describe a relationship that is not in
        // the markup. aria-haspopup="dialog" says the right thing instead.
        aria-haspopup="dialog"
        className="rounded-full outline-none transition-opacity duration-150 hover:opacity-80 focus-visible:ring-2 focus-visible:ring-gold focus-visible:ring-offset-2 focus-visible:ring-offset-card"
      >
        {avatar}
      </button>

      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`${symbol} logo`}
          onClick={dismiss}
          className="fixed inset-0 z-50 grid place-items-center bg-ink/80 p-4 backdrop-blur-sm"
        >
          {/* stopPropagation so a click that lands ON the art does not dismiss
              through the backdrop underneath it. */}
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative rounded-card border border-line bg-card p-6"
          >
            {/* 240, FIXED, and the number is a floor rather than a preference.
                TokenAvatar writes width and height as inline pixels, so this
                cannot be a CSS-responsive size without reaching inside it. 240
                is 3.75x the 64px plate - a real enlargement - and still leaves
                40px of air on each side of a 320px phone, which is the
                narrowest screen this site is checked against. A larger fixed
                number would look better on a desktop and overflow a phone. */}
            <TokenAvatar src={src} symbol={symbol} size={240} address={address} />
            <button
              ref={close}
              type="button"
              onClick={dismiss}
              aria-label="Close"
              className="absolute -right-3 -top-3 grid h-9 w-9 place-items-center rounded-full border border-line bg-card text-[18px] leading-none text-muted transition-colors duration-150 hover:text-bone focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold"
            >
              {/* MULTIPLICATION SIGN, not the letter x, which reads as "x". */}
              &#215;
            </button>
          </div>
        </div>
      )}
    </>
  );
}
