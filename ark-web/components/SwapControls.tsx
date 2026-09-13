"use client";

/* ------------------------------------------------------------------------- *
 * The parts a trade panel is built from.
 *
 * LEAVES, not a shell. There is no shared `<SwapCard>` here and there should
 * not be, because the two panels make OPPOSING claims and a shared shell is
 * exactly the refactor that quietly homogenises them:
 *
 *   app/token/[address]      "Argus launched this token but does not control
 *                            it" - plus a graduation gate and two tax branches.
 *   app/arc-token/[address]  "Argus did not launch this token and has not
 *                            reviewed it" - any token on Arc, no tax known.
 *
 * So each panel keeps its own composition, its own copy and its own `trade()`,
 * and shares only the controls, which carry no claims at all.
 *
 * NO GREEN, and none is available: this palette has no green in it. Buy and
 * sell are told apart by position, by label and by the indicator that slides
 * between them, never by hue. Colour in this system marks an exception, and a
 * side of a trade is not one.
 * ------------------------------------------------------------------------- */

import {useRef, type RefObject} from "react";

export const FOCUS =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi";

/// Dollar presets for a buy. Round numbers a person actually types.
export const USD_PRESETS = [25, 100, 250];
/// Fractions of the balance, for a sell and for a buy once a balance is known.
export const PCT_PRESETS = [25, 50, 100];

export type Side = "buy" | "sell";

/**
 * Buy / Sell.
 *
 * The indicator is ONE absolutely-positioned block that slides, rather than a
 * background swapped between two buttons. A moving object reads as one control
 * with two states; two swapped fills read as two controls, which is what the
 * panel had. `translate-x-full` covers exactly half the track because each half
 * is `w-1/2` inside a two-column grid with `p-1` of inset.
 *
 * `motion-reduce:transition-none` because this app states its reduced-motion
 * behaviour rather than leaving it to a zeroed duration - see the `.argus-lid`
 * block in globals.css. With the transition off the indicator still moves; it
 * just arrives immediately.
 */
export function SideToggle({side, onChange}: {side: Side; onChange: (s: Side) => void}) {
  return (
    <div
      role="group"
      aria-label="Trade side"
      className="relative grid grid-cols-2 rounded-[6px] bg-nav p-1"
    >
      <span
        aria-hidden
        className={`pointer-events-none absolute inset-y-1 left-1 w-[calc(50%-0.25rem)] rounded-[4px] bg-gold transition-transform duration-200 ease-out motion-reduce:transition-none ${
          side === "buy" ? "translate-x-0" : "translate-x-full"
        }`}
      />
      {(["buy", "sell"] as const).map((s) => (
        <button
          key={s}
          type="button"
          onClick={() => onChange(s)}
          aria-pressed={side === s}
          className={`relative z-[1] rounded-[4px] py-2 text-[13px] font-medium capitalize transition-colors ${FOCUS} ${
            side === s ? "text-gold-on" : "text-muted hover:text-bone"
          }`}
        >
          {s}
        </button>
      ))}
    </div>
  );
}

/**
 * THE NUMBER. Everything around it is chrome.
 *
 * A trade is one number. The panel this replaces was a form - two labelled
 * fields stacked with a paragraph under each, which is what a settings screen
 * looks like - so the amount now sits in 44px display type on a phone and 56
 * from `sm`, centred, with no box around it. A box around a figure this size
 * reads as a form field again.
 *
 * `size` plus `w-auto` makes the field hug its digits, so the number stays
 * optically centred as it grows instead of floating inside a wide box. The flex
 * row does the centring, which is why the input itself is `text-left`.
 *
 * NO FOCUS RING, and this is the only control in either panel without one. The
 * ring is drawn tight around the input's box, and a box sized to hug a 56px
 * numeral puts a rectangle around the digit itself, which reads as a validation
 * error rather than as focus. It costs nothing: a text input carries a focus
 * indicator no other control has, the caret, and `caret-gold` makes it
 * unmistakable beside a glyph that size. The reasoning does NOT transfer to the
 * buttons around it - they have no caret and keep their rings.
 */
export function AmountField({
  amount,
  onChange,
  side,
  symbol,
  spendSymbol,
  inputRef,
}: {
  amount: string;
  onChange: (next: string) => void;
  side: Side;
  symbol: string;
  /// WHAT A BUY IS DENOMINATED IN, when it is not dollars.
  ///
  /// 🔴 OPTIONAL, AND THE DEFAULT IS THE `$` THIS FIELD HAS ALWAYS DRAWN.
  /// Both panels that use this control spend Arc USDC on the buy side, where a
  /// currency sign is the right glyph and "25" plainly means twenty-five
  /// dollars. One launch does not: BABYARGUS is bought with ARGUS, and a `$`
  /// in front of that number is a claim about its value that is wrong by
  /// whatever an ARGUS is worth. Passing a ticker here swaps the sign for the
  /// same trailing ticker the SELL side already draws, so the two sides read
  /// as one control in two denominations.
  ///
  /// Omitted, nothing about this component changes - which is what keeps
  /// app/arc-token/[address]/SwapPanel.tsx rendering exactly as it did.
  spendSymbol?: string | null;
  inputRef?: RefObject<HTMLInputElement | null>;
}) {
  const fallback = useRef<HTMLInputElement>(null);
  const buying = side === "buy";
  /// The ticker shown beside the figure, on whichever side needs one. A buy in
  /// dollars needs none, because the `$` in front is the denomination.
  const unit = buying ? (spendSymbol ?? null) : symbol;
  /*
   * The display size steps DOWN as the number grows.
   *
   * The panel this was modelled on is a 440px sheet; both of ours are a sidebar
   * column, and at 56px a serif digit is about 30px wide. Seven digits - which
   * is an ordinary token amount, not an edge case - filled the row and left the
   * ticker beside it to truncate to "A...". Measured at 338px of card.
   *
   * Three steps rather than a continuous scale, so the type still lands on a
   * size somebody chose. Each is a whole class string because Tailwind scans
   * source text and never sees a composed one.
   */
  const n = amount.length;
  const digits =
    n <= 6 ? "text-[44px] sm:text-[56px]" : n <= 9 ? "text-[34px] sm:text-[42px]" : "text-[26px] sm:text-[32px]";
  const sign =
    n <= 6 ? "text-[30px] sm:text-[38px]" : n <= 9 ? "text-[24px] sm:text-[29px]" : "text-[18px] sm:text-[22px]";
  const ticker =
    n <= 6 ? "text-[20px] sm:text-[24px]" : n <= 9 ? "text-[16px] sm:text-[19px]" : "text-[13px] sm:text-[15px]";
  return (
    <label className="block">
      <span className="sr-only">Amount of {buying ? (spendSymbol ?? "USDC") : symbol} to trade</span>
      <span className="flex items-baseline justify-center gap-0.5">
        {buying && unit === null && (
          <span
            aria-hidden
            // Baseline-aligned and a step down from the figures, the way a
            // currency sign is set in type rather than centred against it as a
            // second glyph of equal weight.
            className={`font-display leading-none transition-colors ${sign} ${
              amount ? "text-cream" : "text-muted/40"
            }`}
          >
            $
          </span>
        )}
        {/* THE INPUT IS SIZED BY A COPY OF ITS OWN TEXT, not by the `size`
            attribute. `size` counts AVERAGE CHARACTER WIDTHS, which is a
            fiction in a proportional serif: the box came out far wider than
            the digits it held, `text-left` pinned them to its left edge, and
            the ticker was pushed to the far right. The row was centred the
            whole time - its contents were not, which is why "11111" sat hard
            left with "BEAN..." hard right and a hole between them.

            A one-cell grid with an invisible sizer solves it exactly and with
            no measuring code: the cell takes the width of the widest child,
            the sizer is the same string in the same font, and the input
            stretches to it. Both carry `tabular-nums` and the same size class,
            so the two can never disagree about how wide a digit is.

            `whitespace-pre` on the sizer, because a trailing "1." is a real
            intermediate state while typing and collapsing its space would make
            the field jump by a character. `|| "0"` matches the placeholder, so
            an empty field is exactly as wide as the zero it shows. */}
        <span className="grid max-w-full">
          <span
            aria-hidden
            className={`invisible col-start-1 row-start-1 whitespace-pre font-display leading-none tabular-nums ${digits}`}
          >
            {amount || "0"}
          </span>
          <input
            ref={inputRef ?? fallback}
            value={amount}
            // Filtered rather than type="number": a number input lets a scroll
            // wheel silently change an amount, which is unforgivable here. The
            // second replace drops every dot after the first, so "1.2.3" cannot
            // reach parseUnits and become a silent 0.
            onChange={(e) => onChange(e.target.value.replace(/[^\d.]/g, "").replace(/(\..*)\./g, "$1"))}
            inputMode="decimal"
            placeholder="0"
            // size={1}, and it is doing the opposite of what `size` usually
            // does. An input with no `size` defaults to TWENTY characters of
            // intrinsic width, and a grid track sized to its contents takes the
            // widest of them - so the sizer beside it was ignored and the field
            // stayed 268px whatever was typed. One character makes the input's
            // own contribution negligible and hands the width to the sizer,
            // which is the only thing here that knows how wide the text really
            // is. `w-full` then stretches it back across whatever the sizer won.
            size={1}
            className={`col-start-1 row-start-1 w-full min-w-0 border-none bg-transparent p-0 text-center font-display leading-none tabular-nums text-cream caret-gold outline-none placeholder:text-muted/30 focus:outline-none focus-visible:outline-none ${digits}`}
          />
        </span>
        {unit !== null && (
          <span
            aria-hidden
            className={`max-w-[38%] truncate font-display leading-none text-muted ${ticker}`}
          >
            {unit}
          </span>
        )}
      </span>
    </label>
  );
}

/// A preset. One tap to a size a person actually meant.
export function Chip({
  label,
  onClick,
  disabled,
  subtle,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  subtle?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={[
        "rounded-[6px] py-2 text-[13px] tabular-nums transition-colors",
        "disabled:cursor-not-allowed disabled:opacity-40",
        subtle
          ? "border border-transparent bg-nav/60 text-muted hover:text-bone"
          : "border border-line bg-nav text-bone hover:border-gold-lo",
        FOCUS,
      ].join(" ")}
    >
      {label}
    </button>
  );
}
