"use client";

import {useState} from "react";

type Side = "buy" | "sell";

const FOCUS =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi";

/// The shape of the trade, deliberately inert.
///
/// A separate pass owns the swap itself: the wallet connection, the router
/// call, and the quote. Until then this shows what trading will look like
/// without printing a single figure it cannot back.
///
/// That restraint matters more here than on the Ark token page, whose sibling
/// panel prints a "you receive (est.)" line off a placeholder price. There is
/// no Quoter deployed on Arc at all, so an estimate on THIS page would be
/// invented twice over: once for the route and once for the price impact. The
/// side toggle and the amount field stay live because they are pure layout and
/// a frozen screenshot of a panel reads as broken; the action does not, and
/// says so rather than waiting to disappoint on click.
export function SwapPanel({symbol}: {symbol: string}) {
  const [side, setSide] = useState<Side>("buy");
  const [amount, setAmount] = useState("");

  const buying = side === "buy";

  return (
    <div className="rounded-card border border-line bg-card p-6">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="font-display text-[19px] leading-none text-bone">Trade</h2>
        <span className="text-[10px] uppercase tracking-[0.09em] text-gold-lo">Not wired yet</span>
      </div>

      <div role="group" aria-label="Trade side"
           className="mt-5 grid grid-cols-2 gap-1 rounded-[6px] bg-nav p-1">
        {(["buy", "sell"] as const).map((s) => (
          <button key={s} type="button" onClick={() => setSide(s)} aria-pressed={side === s}
                  className={`rounded-[4px] py-2 text-[13px] font-medium capitalize transition-colors ${FOCUS} ${
                    side === s ? "bg-gold text-gold-on" : "text-muted hover:text-bone"
                  }`}>
            {s}
          </button>
        ))}
      </div>

      <label className="mt-6 block">
        <span className="text-[10px] uppercase tracking-[0.09em] text-gold-lo">
          {buying ? "You pay" : "You sell"}
        </span>
        {/* The ring goes on the WRAPPER, not the input, so it surrounds the
            whole field rather than just the text box inside it. has-[:focus-
            visible] rather than focus-within on purpose: focus-within also
            fires on a mouse click, and focus-visible is the whole point of the
            rule. The border tint stays as the mouse-click affordance. */}
        <span className="mt-1.5 flex items-center gap-3 rounded-[6px] border border-line bg-nav px-3.5 py-3
                         focus-within:border-gold-lo has-[:focus-visible]:outline has-[:focus-visible]:outline-2
                         has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-gold-hi">
          <input
            value={amount}
            // Filtered rather than type="number", matching the Ark panel: a
            // number input lets a scroll wheel silently change an amount.
            onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, "").replace(/(\..*)\./g, "$1"))}
            inputMode="decimal" placeholder="0.00"
            // min-w-0 because an <input> carries an intrinsic min-content width
            // of about twenty characters, and a flex item will not shrink below
            // that on its own. Paired with the capped ticker beside it, that is
            // what keeps the field inside the 340px aside.
            className="w-full min-w-0 bg-transparent text-[20px] tabular-nums text-bone outline-none
                       placeholder:text-muted/50"
          />
          {/* The ticker is whatever the deployer typed, and today's index holds
              one twenty characters long. Capped and truncated so a long one
              eats the amount field rather than the width of the panel. The
              full symbol is in the heading above, so nothing is lost here. */}
          <span className="max-w-[45%] shrink-0 truncate font-display text-[15px] text-muted">
            {buying ? "USDC" : symbol}
          </span>
        </span>
      </label>

      <div className="mt-5 border-t border-line pt-4">
        <span className="text-[10px] uppercase tracking-[0.09em] text-gold-lo">You receive</span>
        {/* Where the Ark panel prints an estimate. A dash, not a zero: zero is a
            quote, and this is the absence of one. */}
        <p className="mt-1.5 text-[20px] tabular-nums text-muted">-</p>
        <p className="mt-1 text-[12px] leading-relaxed text-muted">
          No quote. Arc has no on-chain quoter deployed, so a figure here would be guesswork.
        </p>
      </div>

      {/* No focus ring here, deliberately: `disabled` takes the button out of
          the tab order entirely, so focus-visible classes on it would never
          match anything. It still reads out to a screen reader, as unavailable,
          with the reason in the line above. */}
      <button type="button" disabled aria-disabled="true"
              className="mt-5 w-full cursor-not-allowed rounded-[6px] border border-gold-lo bg-nav py-3
                         text-[14px] font-medium text-muted">
        Swapping not live yet
      </button>
    </div>
  );
}
