import type {
  Bar,
  DatafeedConfiguration,
  IBasicDataFeed,
  LibrarySymbolInfo,
  ResolutionString,
} from "@/charting_library";

/**
 * TradingView datafeed for the pool page, backed by `/api/terminal/ohlcv`.
 *
 * The endpoint returns **token-denominated** candles (base priced in quote —
 * tiny numbers like 0.0000000241) with `time` in **milliseconds**. TradingView
 * `Bar.time` is also milliseconds, so times pass through unchanged (the library
 * type — not the sibling-project blueprint — is authoritative here). We only
 * floor each time onto its resolution boundary and dedupe/sort ascending.
 *
 * Every o/h/l/c is multiplied by a `factor` read *fresh per fetch* from
 * `getFactor()`. That is what makes the USD-Price / USD-MCap toggle work: on
 * toggle the component flips the shared denomination mode and calls
 * `widget.resetCache()` + `activeChart().resetData()`, which re-invokes getBars,
 * which re-reads the (now different) factor.
 *
 * There is no websocket, so `subscribeBars` polls the newest candle every ~15s.
 */

// Our OHLCV resolutions already match TradingView's resolution strings exactly
// ("1","5","15","60","240","1D"), so the resolution map is the identity — we
// only guard against an unexpected string by falling back to "60".
const SUPPORTED_RESOLUTIONS = ["1", "5", "15", "60", "240", "1D"] as ResolutionString[];

/** Milliseconds spanned by one bar at each resolution (used to floor times to the bar boundary). */
const STEP_MS: Record<string, number> = {
  "1": 60_000,
  "5": 300_000,
  "15": 900_000,
  "60": 3_600_000,
  "240": 14_400_000,
  "1D": 86_400_000,
};

function toApiRes(r: ResolutionString): string {
  const s = String(r);
  return STEP_MS[s] ? s : "60";
}

interface RawCandle {
  time: number; // milliseconds
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface DatafeedOptions {
  pool: string;
  /**
   * Multiplicative factor applied to raw token-denominated o/h/l/c. Read fresh
   * on every getBars/poll so the denomination toggle takes effect on resetData.
   * Price mode → quotePriceUsd; MCap mode → quotePriceUsd * (mcap/price).
   */
  getFactor: () => number;
  /**
   * Reports the plotted price bounds (in *display* units, i.e. after `factor`)
   * from the first data page, so the caller can range-guard overlay lines.
   */
  onBounds?: (b: { lo: number; hi: number } | null) => void;
  /**
   * Pricescale (1/minTick) for the current mode, read at resolveSymbol time.
   * Tiny USD prices need 1e8; large market caps (millions) must be COARSE (~100)
   * or TradingView can't lay out gridlines across ~1e15 scale-units and the
   * candles never render. Because pricescale is sticky across resetData, the
   * caller re-RESOLVES the symbol on a mode toggle so this is re-read.
   */
  getPricescale?: () => number;
}

async function fetchCandles(
  pool: string,
  res: string,
  from: number,
  to: number,
  firstDataRequest: boolean,
): Promise<RawCandle[]> {
  const p = new URLSearchParams({ pool, res });
  // The first (live) request is intentionally byte-identical to the known-good
  // CandleChart call — pool+res only. GeckoTerminal returns the newest ~1000
  // candles; sending `from` here would post-filter that down to [from, now] and
  // risk an empty first page on a sparse pool. When paging back (not the first
  // request) we send the window so older bars load as the user scrolls.
  if (!firstDataRequest) {
    if (to > 0) p.set("to", String(to));
    if (from > 0) p.set("from", String(from));
  }
  const r = await fetch(`/api/terminal/ohlcv?${p.toString()}`);
  const j = await r.json();
  if (j?.error) throw new Error(String(j.error));
  return (j?.candles ?? []) as RawCandle[];
}

/** Convert raw token-denominated candles to display-unit bars: floor time, apply factor, drop non-finite, dedupe, sort ascending. */
function toBars(raw: RawCandle[], factor: number, stepMs: number): Bar[] {
  const seen = new Set<number>();
  const bars: Bar[] = [];
  for (const c of raw) {
    const t = Math.floor(c.time / stepMs) * stepMs;
    if (seen.has(t)) continue;
    const open = c.open * factor;
    const high = c.high * factor;
    const low = c.low * factor;
    const close = c.close * factor;
    if (
      !Number.isFinite(open) ||
      !Number.isFinite(high) ||
      !Number.isFinite(low) ||
      !Number.isFinite(close)
    ) {
      continue;
    }
    seen.add(t);
    bars.push({ time: t, open, high, low, close, volume: Number.isFinite(c.volume) ? c.volume : 0 });
  }
  bars.sort((a, b) => a.time - b.time);
  return bars;
}

export function createDatafeed(opts: DatafeedOptions): IBasicDataFeed {
  const { pool, getFactor, onBounds, getPricescale } = opts;
  // One poll timer + last-delivered bar time per subscription guid.
  const timers = new Map<string, ReturnType<typeof setInterval>>();
  const lastBarTime = new Map<string, number>();

  return {
    onReady(callback) {
      // Must be async per the datafeed contract.
      setTimeout(
        () => callback({ supported_resolutions: SUPPORTED_RESOLUTIONS } as DatafeedConfiguration),
        0,
      );
    },

    searchSymbols(_userInput, _exchange, _symbolType, onResult) {
      // Single-symbol chart; search is disabled in the widget UI anyway.
      onResult([]);
    },

    resolveSymbol(symbolName, onResolve) {
      // The caller appends "#price" / "#mcap" so a denomination toggle is a REAL
      // symbol change (setSymbol with an identical string is a no-op, which left
      // the chart plotting the previous mode's factor). It is a cache-busting
      // token, not part of the instrument, so it never reaches the legend.
      const display = String(symbolName).split("#")[0];
      const info: LibrarySymbolInfo = {
        name: display,
        ticker: display,
        description: "",
        type: "crypto",
        session: "24x7",
        exchange: "",
        listed_exchange: "",
        timezone: "Etc/UTC",
        format: "price",
        // Mode-adaptive: 1e8 for tiny USD prices, ~100 for large market caps.
        // A $38M mcap at a 1e-8 min tick can't be gridded and won't render (a
        // smaller $59K one happens to squeak by). Re-read on every resolveSymbol,
        // which the caller forces on a mode toggle by re-resolving the symbol.
        pricescale: getPricescale ? getPricescale() : 1e8,
        minmov: 1,
        has_intraday: true,
        has_daily: true,
        supported_resolutions: SUPPORTED_RESOLUTIONS,
        volume_precision: 2,
        data_status: "streaming",
      };
      setTimeout(() => onResolve(info), 0);
    },

    async getBars(_symbolInfo, resolution, periodParams, onResult, onError) {
      const res = toApiRes(resolution);
      const stepMs = STEP_MS[res] ?? 3_600_000;
      const { from, to, firstDataRequest } = periodParams;
      try {
        const raw = await fetchCandles(pool, res, from, to, firstDataRequest);
        const bars = toBars(raw, getFactor(), stepMs);
        if (!bars.length) {
          // CRITICAL: without noData:true TradingView pages backward forever.
          onResult([], { noData: true });
          return;
        }
        if (firstDataRequest && onBounds) {
          let lo = Infinity;
          let hi = -Infinity;
          for (const b of bars) {
            if (b.low < lo) lo = b.low;
            if (b.high > hi) hi = b.high;
          }
          onBounds(lo > 0 && Number.isFinite(lo) && Number.isFinite(hi) ? { lo, hi } : null);
        }
        onResult(bars, { noData: false });
      } catch (e) {
        onError(e instanceof Error ? e.message : "ohlcv failed");
      }
    },

    subscribeBars(_symbolInfo, resolution, onTick, listenerGuid) {
      const res = toApiRes(resolution);
      const stepMs = STEP_MS[res] ?? 3_600_000;
      const poll = async () => {
        try {
          const raw = await fetchCandles(pool, res, 0, 0, true);
          if (!raw.length) return;
          const bars = toBars(raw, getFactor(), stepMs);
          if (!bars.length) return;
          const latest = bars[bars.length - 1];
          const prev = lastBarTime.get(listenerGuid) ?? 0;
          // Never push a bar older than the last one delivered on this guid.
          if (latest.time < prev) return;
          lastBarTime.set(listenerGuid, latest.time);
          onTick(latest);
        } catch {
          /* transient network error — the next tick retries */
        }
      };
      const id = setInterval(poll, 15_000);
      timers.set(listenerGuid, id);
    },

    unsubscribeBars(listenerGuid) {
      const id = timers.get(listenerGuid);
      if (id) clearInterval(id);
      timers.delete(listenerGuid);
      lastBarTime.delete(listenerGuid);
    },
  };
}
