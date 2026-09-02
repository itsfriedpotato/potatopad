"use client";

import {useEffect, useState} from "react";

/// One row of the feed. Mirrors the `Trade` the route publishes.
type Trade = {
  side: "buy" | "sell";
  tMs: number | null;
  block: number;
  usd: number;
  tokens: number;
  price: number;
  trader: string;
  txHash: string;
};

type State =
  | {kind: "loading"}
  | {kind: "error"; reason: string}
  | {kind: "ok"; trades: Trade[]; reachedBackToBlock: number; headBlock: number};

const FOCUS =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi";

const short = (a: string) => (a.length > 10 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a);

/// Compact age. A feed is read by how recent the top row is, and "3m" answers
/// that faster than a timestamp does.
function ago(tMs: number | null): string {
  if (tMs === null) return "-";
  const s = Math.max(0, Math.round((Date.now() - tMs) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  return `${Math.round(s / 86400)}d`;
}

const usd = (v: number) =>
  v >= 1000
    ? `$${Math.round(v).toLocaleString("en-US")}`
    : `$${v.toLocaleString("en-US", {maximumFractionDigits: 2})}`;

const tokens = (v: number) =>
  v >= 1_000_000
    ? `${(v / 1_000_000).toFixed(2)}M`
    : v >= 1000
      ? `${(v / 1000).toFixed(1)}K`
      : v.toLocaleString("en-US", {maximumFractionDigits: 2});

/// Live trades for one token, replayed from Uniswap v3 Swap logs.
///
/// The side comes from the SIGN of the USDC amount in the Swap event, decided
/// server-side, because which of the two amounts is the USDC one depends on how
/// this token sorts against 0x3600 and getting it backwards labels every buy a
/// sell without erroring.
export function TradeFeed({token, symbol}: {token: string; symbol: string}) {
  const [state, setState] = useState<State>({kind: "loading"});

  useEffect(() => {
    let alive = true;
    const ctrl = new AbortController();

    const load = async () => {
      try {
        const res = await fetch(`/api/trades?token=${token}&limit=30`, {signal: ctrl.signal});
        const body = await res.json();
        if (!alive) return;
        if (body.error) {
          setState({kind: "error", reason: String(body.error)});
          return;
        }
        setState({
          kind: "ok",
          trades: body.trades ?? [],
          reachedBackToBlock: body.reachedBackToBlock ?? 0,
          headBlock: body.headBlock ?? 0,
        });
      } catch (err) {
        if (!alive || (err instanceof DOMException && err.name === "AbortError")) return;
        // A failed fetch is not an empty feed. Saying "no trades" about a
        // request that never answered is the one thing this must not do.
        setState({kind: "error", reason: "the trade feed did not answer"});
      }
    };

    void load();
    // Arc mines every ~0.5s but a token trades a few times an hour at most, so
    // a 20s poll is well inside the resolution anyone reading this cares about.
    const timer = setInterval(load, 20_000);
    return () => {
      alive = false;
      ctrl.abort();
      clearInterval(timer);
    };
  }, [token]);

  return (
    <section className="rounded-card border border-line bg-card p-6">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="font-display text-[19px] leading-none text-bone">Trades</h2>
        <span className="text-[10px] uppercase tracking-[0.09em] text-gold-lo">Live from chain</span>
      </div>

      {state.kind === "loading" && (
        <p className="mt-5 text-[12px] text-muted">Reading swaps…</p>
      )}

      {state.kind === "error" && (
        <p role="alert" className="mt-5 text-[12px] leading-relaxed text-loss">
          {state.reason}.
        </p>
      )}

      {state.kind === "ok" && state.trades.length === 0 && (
        <p className="mt-5 max-w-[62ch] text-[12px] leading-relaxed text-muted">
          No trades in the last {Math.max(1, Math.round((state.headBlock - state.reachedBackToBlock) * 0.506 / 3600))} hours.
          That is how far back this looked, not how far back {symbol} has existed.
        </p>
      )}

      {state.kind === "ok" && state.trades.length > 0 && (
        <div className="mt-5 -mx-2 overflow-x-auto">
          <table className="w-full min-w-[520px] border-collapse text-[12px]">
            <thead>
              <tr className="text-[10px] uppercase tracking-[0.09em] text-gold-lo">
                <th className="px-2 pb-2 text-left font-normal">Side</th>
                <th className="px-2 pb-2 text-right font-normal">USD</th>
                <th className="px-2 pb-2 text-right font-normal">{symbol}</th>
                <th className="px-2 pb-2 text-right font-normal">Price</th>
                <th className="px-2 pb-2 text-left font-normal">Trader</th>
                <th className="px-2 pb-2 text-right font-normal">Age</th>
              </tr>
            </thead>
            <tbody>
              {state.trades.map((t) => (
                <tr key={`${t.txHash}-${t.block}-${t.trader}-${t.usd}`} className="border-t border-line/60">
                  <td className={`px-2 py-2 font-medium ${t.side === "buy" ? "text-gain" : "text-loss"}`}>
                    {t.side === "buy" ? "Buy" : "Sell"}
                  </td>
                  <td className="px-2 py-2 text-right tabular-nums text-bone">{usd(t.usd)}</td>
                  <td className="px-2 py-2 text-right tabular-nums text-muted">{tokens(t.tokens)}</td>
                  <td className="px-2 py-2 text-right tabular-nums text-muted">
                    ${t.price < 0.01 ? t.price.toFixed(8) : t.price.toFixed(4)}
                  </td>
                  <td className="px-2 py-2">
                    <a
                      href={`https://arc-scan.org/address/${t.trader}`}
                      target="_blank"
                      rel="noreferrer noopener"
                      className={`text-gold-lo transition-colors hover:text-gold-hi ${FOCUS}`}
                    >
                      {short(t.trader)}
                    </a>
                  </td>
                  <td className="px-2 py-2 text-right tabular-nums text-muted/70">
                    <a
                      href={`https://arc-scan.org/tx/${t.txHash}`}
                      target="_blank"
                      rel="noreferrer noopener"
                      className={`transition-colors hover:text-gold-hi ${FOCUS}`}
                    >
                      {ago(t.tMs)}
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className="mt-4 text-[10px] leading-relaxed text-muted/60">
        {/* The trader is the swap's RECIPIENT. For anything routed through
            SwapRouter02 the sender is the router, so showing that would print
            one identical address on every row. */}
        Replayed from Uniswap v3 Swap events. The address shown is the swap
        recipient, which is the trader for a routed swap rather than the router.
      </p>
    </section>
  );
}
