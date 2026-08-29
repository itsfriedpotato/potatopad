"use client";

import {useState} from "react";

type Props = {
  ticker: string;
  /// A plain float, not the 18dp bigint the rest of the page carries. bigint
  /// across the server/client boundary is avoidable risk for a number that is
  /// only ever fed to a display estimate.
  priceUsd: number;
  buyTaxBps: number;
  sellTaxBps: number;
};

type Side = "buy" | "sell";

/// UI only. No wiring: the real figure comes from a router quote once the
/// contracts exist, and this estimate deliberately ignores price impact.
export function TradePanel({ticker, priceUsd, buyTaxBps, sellTaxBps}: Props) {
  const [side, setSide] = useState<Side>("buy");
  const [amount, setAmount] = useState("");

  const buying = side === "buy";
  const taxBps = buying ? buyTaxBps : sellTaxBps;
  const parsed = Number(amount);
  const value = Number.isFinite(parsed) && parsed > 0 ? parsed : 0;

  const afterTax = value * (1 - taxBps / 10_000);
  const out = buying ? afterTax / priceUsd : afterTax * priceUsd;

  const estimate = buying
    ? `${out.toLocaleString("en-US", {maximumFractionDigits: 0})} ${ticker}`
    : `$${out.toLocaleString("en-US", {minimumFractionDigits: 2, maximumFractionDigits: 2})}`;

  return (
    <div className="rounded-card border border-line bg-card p-6">
      <h2 className="font-display text-[19px] leading-none text-bone">Trade</h2>

      <div role="group" aria-label="Trade side" className="mt-5 grid grid-cols-2 gap-1 rounded-[6px] bg-nav p-1">
        {(["buy", "sell"] as const).map((s) => (
          <button key={s} type="button" onClick={() => setSide(s)} aria-pressed={side === s}
                  className={`rounded-[4px] py-2 text-[13px] font-medium capitalize transition-colors ${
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
        <span className="mt-1.5 flex items-center gap-3 rounded-[6px] border border-line bg-nav px-3.5 py-3
                         focus-within:border-gold-lo">
          <input
            value={amount}
            // Filtered rather than type="number": number inputs let a scroll
            // wheel silently change an amount, which is unforgivable here.
            onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, "").replace(/(\..*)\./g, "$1"))}
            inputMode="decimal" placeholder="0.00"
            className="w-full bg-transparent text-[20px] tabular-nums text-bone outline-none
                       placeholder:text-muted/50"
          />
          <span className="shrink-0 font-display text-[15px] text-muted">{buying ? "USDC" : ticker}</span>
        </span>
      </label>

      <div className="mt-5 border-t border-line pt-4">
        <span className="text-[10px] uppercase tracking-[0.09em] text-gold-lo">You receive (est.)</span>
        <p className="mt-1.5 text-[20px] tabular-nums text-bone">{estimate}</p>
        <p className="mt-1 text-[12px] text-muted">
          After the {(taxBps / 100).toFixed(0)}% {side} tax. Excludes price impact.
        </p>
      </div>

      <button type="button"
              className="mt-5 w-full rounded-[6px] bg-gold py-3 text-[14px] font-medium text-gold-on
                         transition-colors hover:bg-gold-hi">
        {buying ? "Buy" : "Sell"} {ticker}
      </button>
    </div>
  );
}
