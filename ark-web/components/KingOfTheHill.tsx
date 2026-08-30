import Link from "next/link";

import {formatCompactUsd} from "@/lib/arc";
import {TokenAvatar} from "@/components/TokenAvatar";

/// The token nearest to graduating, shown over the hero.
///
/// Pump.fun's "king of the hill" picks on a market-cap threshold. This picks on
/// CURVE PROGRESS instead, and the difference is the whole point of the slot: a
/// dollar threshold makes the crown a lagging badge that the largest token holds
/// until something larger exists, where progress makes it a race with a finish
/// line, and the token holding it is by definition the one about to do the
/// interesting thing. It also cannot be bought outright by one large wallet on a
/// token nobody else is trading.
///
/// Graduated tokens are excluded for the same reason. Once a token has left the
/// curve it has already crossed the line, and leaving it parked here would pin
/// the crown permanently on whatever graduated most recently.
export type KingToken = {
  address: string;
  name: string;
  ticker: string;
  imageUrl?: string | null;
  /// 6dp USDC, as a decimal string: bigint cannot cross into a client component,
  /// and this card is server-rendered but sits inside one.
  marketCapUsdc6: string;
  /// Curve fill, 0 to 10_000.
  boardingBps: number;
};

export function KingOfTheHill({token}: {token: KingToken | null}) {
  // No card at all rather than an empty frame. A "king of the hill" panel with
  // nothing in it advertises that nothing is happening, which is the one message
  // the slot must never carry.
  if (!token) return null;

  const pct = Math.min(100, Math.round(token.boardingBps / 100));

  return (
    <Link
      href={`/token/${token.address}`}
      aria-label={`King of the hill: ${token.name}, ${pct}% boarded`}
      className="group block w-[212px] rounded-[10px] border border-gold-lo/70 bg-page/80 p-3.5 backdrop-blur-[2px]
        transition-colors hover:border-gold
        focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi"
    >
      <div className="flex items-center gap-1.5">
        {/* A crown would be the obvious mark and is the wrong one here: this
            board's whole vocabulary is boarding and passage, not monarchy. */}
        <svg width="13" height="13" viewBox="0 0 14 14" fill="none" aria-hidden="true" className="text-gold">
          <path d="M7 1.5l1.7 3.5 3.8.5-2.8 2.6.7 3.8L7 10.1 3.6 11.9l.7-3.8L1.5 5.5l3.8-.5L7 1.5z"
                fill="currentColor" />
        </svg>
        <span className="text-[10px] uppercase tracking-[0.14em] text-gold">King of the hill</span>
      </div>

      <div className="mt-2.5 flex items-center gap-2.5">
        <TokenAvatar src={token.imageUrl ?? null} symbol={token.ticker} address={token.address} size={30} />
        <div className="min-w-0">
          <p className="truncate font-display text-[17px] leading-none text-bone group-hover:text-gold-hi">
            ${token.ticker}
          </p>
          <p className="mt-1 truncate text-[11px] leading-none text-muted">{token.name}</p>
        </div>
      </div>

      <div className="mt-3 flex items-baseline justify-between">
        <span className="text-[10px] uppercase tracking-[0.1em] text-muted/70">Market cap</span>
        <span className="text-[13px] tabular-nums text-bone">
          {formatCompactUsd(BigInt(token.marketCapUsdc6))}
        </span>
      </div>

      <div className="mt-2.5">
        <div className="flex items-baseline justify-between text-[10px]">
          <span className="uppercase tracking-[0.1em] text-gold/80">Boarding</span>
          <span className="tabular-nums text-muted">{pct}%</span>
        </div>
        {/* The bar is decoration over a number that is already written beside
            it, so it carries no role of its own to announce twice. */}
        <div aria-hidden="true" className="mt-1.5 h-[3px] overflow-hidden rounded-[2px] bg-gold-lo/25">
          <div className="h-full rounded-[2px] bg-gold" style={{width: `${pct}%`}} />
        </div>
      </div>
    </Link>
  );
}
