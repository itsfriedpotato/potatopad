"use client";

import Script from "next/script";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  DENOM_CHANGE_EVENT,
  type DenomMode,
  formatAxisValue,
  getDenomMode,
  setDenomMode,
} from "@/lib/terminal/chartDenomination";
import { createDatafeed } from "@/lib/terminal/tvDatafeed";
import type { PoolDetail } from "@/lib/terminal/providers/types";
import type {
  ChartingLibraryWidgetOptions,
  DrawingEventType,
  EntityId,
  IChartingLibraryWidget,
  IChartWidgetApi,
  ISymbolValueFormatter,
  ResolutionString,
} from "@/charting_library";

/**
 * Full TradingView Advanced Chart for the pool page. Replaces the
 * lightweight-charts CandleChart with: a USD-Price / USD-MarketCap toggle, the
 * light Arc palette, and quantum-plum Max/Min lines overlaying the LP range.
 *
 * The library is loaded from the vendored standalone bundle via next/script and
 * only touches `window`, so this component is client-only (rendered through
 * TVChartLazy with ssr:false).
 */

export interface TVChartProps {
  pool: string;
  /**
   * Optional LP range to overlay as gold Max/Min horizontal lines. Values are in
   * the RAW candle unit (quote-per-base = token1 per token0), exactly what
   * AddLiquidityPanel lifts — this component applies the same denomination
   * factor as the candles before drawing. null/undefined draws nothing.
   */
  rangeLines?: { min: number; max: number } | null;
  /**
   * Fires when the user DRAGS a Max/Min line on the chart. Values are converted
   * back to the RAW candle unit (quote-per-base = token1 per token0) — the same
   * unit `rangeLines` comes in — by dividing out the denomination factor, so the
   * pool page can feed it straight back to AddLiquidityPanel as `externalRange`.
   * min/max are sorted ascending. Debounced while dragging.
   */
  onRangeChange?: (min: number, max: number) => void;
}

const LIB_SRC = "/charting_library/charting_library.standalone.js";
const LINESTYLE_DASHED = 2; // from the library: `declare const LINESTYLE_DASHED = 2`
const ACCENT = "#664C88"; // quantum-plum, the Argus accent

/**
 * Per-bar multiplicative factor turning a raw token-denominated candle into the
 * chosen display unit, or `null` when the USD figure that mode needs is missing.
 *
 * `null` is NOT the same as 1: callers still multiply by 1 (so the chart plots
 * the RAW quote-per-base ratio rather than nothing), but they must stop calling
 * it dollars. Previously this returned 1 unconditionally, so a pool with no
 * mcap rendered a flat "$0" chart and a pool with no quote price labelled the
 * raw token ratio as USD.
 */
function computeFactor(mode: DenomMode, d: PoolDetail | null | undefined): number | null {
  if (!d) return null;
  const q = d.quotePriceUsd;
  if (!(q > 0)) return null;
  const f = mode === "mcap" ? (d.mcapUsd > 0 && d.priceUsd > 0 ? q * (d.mcapUsd / d.priceUsd) : NaN) : q;
  // A non-finite / non-positive factor would make every bar drop in toBars and
  // the chart would silently render "no data".
  return Number.isFinite(f) && f > 0 ? f : null;
}

/** Which denominations this pool actually has the USD figures to display. */
function availability(d: PoolDetail | null | undefined) {
  return { price: computeFactor("price", d) !== null, mcap: computeFactor("mcap", d) !== null };
}

export default function TVChart({ pool, rangeLines, onRangeChange }: TVChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const widgetRef = useRef<IChartingLibraryWidget | null>(null);
  const chartApiRef = useRef<IChartWidgetApi | null>(null);
  // Pool USD figures drive the denomination factor. `undefined` = still loading
  // (widget creation waits for it so the first bars are already USD-scaled);
  // `null` = load failed → factor falls back to 1.
  const detailRef = useRef<PoolDetail | null | undefined>(undefined);

  // --- Draggable-range plumbing ---------------------------------------------
  // The EntityIds of the two overlay lines, so a drag event can be attributed to
  // Max/Min and both prices read back at once. Reset whenever the chart is torn
  // down (the ids belong to a dead chart).
  const shapeIdsRef = useRef<{ min: EntityId | null; max: EntityId | null }>({ min: null, max: null });
  // Latest onRangeChange, read by the once-subscribed drawing_event handler.
  const onRangeChangeRef = useRef(onRangeChange);
  onRangeChangeRef.current = onRangeChange;
  // True while the user is actively dragging a line (set on each move event,
  // cleared ~300ms after the last one). While true the range effect leaves the
  // shapes untouched so a drag isn't destroyed by a redraw round-trip.
  const draggingRef = useRef(false);
  const dragIdleTimerRef = useRef<number | null>(null);
  const emitTimerRef = useRef<number | null>(null);
  // EntityIds this component removed itself, during a redraw teardown. A
  // removeEntity() call raises the SAME "remove" drawing event a user delete
  // does, so without this the restore-on-delete guard below would treat its own
  // cleanup as a deletion and redraw forever.
  const selfRemovedRef = useRef<Set<EntityId>>(new Set());

  // Read both lines' current prices, convert display→raw (inverse of the factor
  // the candles are multiplied by) and emit sorted ascending. Refs-only → stable.
  const emitFromShapes = useCallback(() => {
    const chart = chartApiRef.current;
    const cb = onRangeChangeRef.current;
    if (!chart || !cb) return;
    const { min: idMin, max: idMax } = shapeIdsRef.current;
    if (idMin == null || idMax == null) return;
    const factor = computeFactor(getDenomMode(), detailRef.current) ?? 1;
    try {
      // getShapeById/getPoints are typed non-null; a stale id throws → caught.
      const p0 = chart.getShapeById(idMin).getPoints()[0]?.price;
      const p1 = chart.getShapeById(idMax).getPoints()[0]?.price;
      if (!Number.isFinite(p0) || !Number.isFinite(p1)) return;
      let lo = (p0 as number) / factor;
      let hi = (p1 as number) / factor;
      if (lo > hi) [lo, hi] = [hi, lo];
      if (!(lo > 0) || !(hi > 0)) return;
      cb(lo, hi);
    } catch {
      /* shape removed mid-read */
    }
  }, []);

  const [detailSettled, setDetailSettled] = useState(false);
  const [scriptReady, setScriptReady] = useState(false);
  const [chartReady, setChartReady] = useState(false);
  const [mode, setMode] = useState<DenomMode>(() => getDenomMode());
  // Which denominations this pool can honestly show. Both false until detail
  // settles; a mode whose USD input is missing must not be offered (MCap) and
  // must not be labelled in dollars (Price falls back to the raw ratio).
  const [denomAvail, setDenomAvail] = useState<{ price: boolean; mcap: boolean }>({ price: false, mcap: false });
  // Plotted price bounds (display units) from the first data page — used to skip
  // range lines that sit far outside the candles and would hijack autoscale.
  const [bounds, setBounds] = useState<{ lo: number; hi: number } | null>(null);
  // Bumped when the user deletes one of the LP range lines, to re-run the draw
  // effect and put it back. The lines are chart furniture, not the user's own
  // drawings: deleting one would strip the range UI off the chart with no way
  // back short of a reload.
  const [rangeRedraw, setRangeRedraw] = useState(0);

  // Fetch pool detail for the denomination factor.
  useEffect(() => {
    let live = true;
    detailRef.current = undefined;
    setDetailSettled(false);
    fetch(`/api/terminal/pool?pool=${pool}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!live) return;
        const d = (j?.pool ?? null) as PoolDetail | null;
        detailRef.current = d;
        const avail = availability(d);
        // MCap with no mcap can only ever draw a flat $0 chart. Drop back to Price
        // BEFORE detailSettled flips, so the widget is created in the right mode
        // (its effect doesn't depend on `mode`, so a later correction wouldn't
        // reach it).
        if (!avail.mcap && getDenomMode() === "mcap") {
          setDenomMode("price");
          setMode("price");
        }
        setDenomAvail(avail);
        setDetailSettled(true);
      })
      .catch(() => {
        if (!live) return;
        detailRef.current = null;
        setDenomAvail({ price: false, mcap: false });
        if (getDenomMode() === "mcap") {
          setDenomMode("price");
          setMode("price");
        }
        setDetailSettled(true);
      });
    return () => {
      live = false;
    };
  }, [pool]);

  // The library may already be present (cached from a previous mount).
  useEffect(() => {
    if (typeof window !== "undefined" && window.TradingView) setScriptReady(true);
  }, []);

  // Datafeed reads the factor fresh on every fetch, so a toggle takes effect via
  // resetData without rebuilding the datafeed.
  // `?? 1` = plot the raw quote-per-base ratio when there's no USD figure; the
  // axis formatter drops the "$" in that case so it isn't mislabelled.
  const getFactor = useCallback(() => computeFactor(getDenomMode(), detailRef.current) ?? 1, []);

  // Create the widget exactly once, after the script is present AND pool detail
  // has settled (so the initial factor is correct). Torn down on pool change /
  // unmount, mirroring StrictMode's create→remove→create in dev.
  useEffect(() => {
    if (!scriptReady || !detailSettled) return;
    const TV = typeof window !== "undefined" ? window.TradingView : undefined;
    if (!TV || !containerRef.current) return;

    setChartReady(false);
    setBounds(null);
    chartApiRef.current = null;
    // The overlay lines belong to the chart we're about to (re)build; drop any
    // reference to a prior chart's shapes and cancel a stale drag window.
    shapeIdsRef.current = { min: null, max: null };
    draggingRef.current = false;

    const options: ChartingLibraryWidgetOptions = {
      container: containerRef.current,
      library_path: "/charting_library/",
      datafeed: createDatafeed({
        pool,
        getFactor,
        onBounds: setBounds,
        getPricescale: () => (getDenomMode() === "mcap" ? 100 : 1e8),
      }),
      symbol: pool,
      interval: "60" as ResolutionString,
      locale: "en",
      autosize: true,
      theme: "light",
      toolbar_bg: "#FFFFFF",
      loading_screen: { backgroundColor: "#FFFFFF", foregroundColor: ACCENT },
      disabled_features: [
        "header_symbol_search",
        "symbol_search_hot_key",
        "header_compare",
        "use_localstorage_for_settings",
      ],
      custom_formatters: {
        priceFormatterFactory: (): ISymbolValueFormatter => ({
          format: (price?: number) => {
            const m = getDenomMode();
            // Only prefix "$" when the plotted series really IS in dollars.
            return formatAxisValue(m, price, computeFactor(m, detailRef.current) !== null);
          },
        }),
      },
      overrides: {
        // TV's dark default is a gradient that ignores a flat color unless the
        // background type is explicitly solid.
        "paneProperties.background": "#FFFFFF",
        "paneProperties.backgroundType": "solid",
        "paneProperties.vertGridProperties.color": "#D5E0E7",
        "paneProperties.horzGridProperties.color": "#D5E0E7",
        "scalesProperties.textColor": "#41464C",
        "scalesProperties.lineColor": "#D5E0E7",
        "mainSeriesProperties.candleStyle.upColor": "#2F578C",
        "mainSeriesProperties.candleStyle.downColor": "#702718",
        "mainSeriesProperties.candleStyle.borderUpColor": "#2F578C",
        "mainSeriesProperties.candleStyle.borderDownColor": "#702718",
        "mainSeriesProperties.candleStyle.wickUpColor": "#2F578C",
        "mainSeriesProperties.candleStyle.wickDownColor": "#702718",
        // Crosshair and watermark had no override, so both kept TV dark defaults.
        // The watermark must never be darker than the candles.
        "paneProperties.crossHairProperties.color": "#41464C",
        "symbolWatermarkProperties.color": "rgba(213,224,231,0.45)",
      },
    };

    const widget = new TV.widget(options);
    widgetRef.current = widget;
    widget.onChartReady(() => {
      chartApiRef.current = widget.activeChart();
      setChartReady(true);
    });

    return () => {
      setChartReady(false);
      chartApiRef.current = null;
      widgetRef.current = null;
      try {
        widget.remove();
      } catch {
        /* already torn down */
      }
    };
  }, [scriptReady, detailSettled, pool, getFactor]);

  // Toggle: flip the shared mode, then force the chart to re-fetch (getBars picks
  // up the new factor) and re-format the axis. resetCache before resetData so
  // cached bars don't leak through.
  const toggle = useCallback((next: DenomMode) => {
    // A pill click means the pointer isn't on a chart line, so any "drag" flag is
    // a stale idle window. Clear it (and pending emits) so the range effect is
    // free to redraw the lines at the NEW factor instead of leaving them frozen
    // at old-factor pixels while the candles rescale by orders of magnitude.
    draggingRef.current = false;
    if (dragIdleTimerRef.current) clearTimeout(dragIdleTimerRef.current);
    if (emitTimerRef.current) clearTimeout(emitTimerRef.current);
    setDenomMode(next); // updates module state synchronously → getFactor/getPricescale correct
    setMode(next);
    const w = widgetRef.current;
    if (!w) return;
    try {
      const chart = w.activeChart();
      const res = chart.resolution();
      w.resetCache();
      // Re-RESOLVE the symbol (not just resetData): resolveSymbol re-runs and picks
      // the mode-appropriate pricescale (1e8 price / 100 mcap) AND re-fetches bars
      // with the new factor. resetData alone leaves the sticky pricescale wrong, so
      // a large mcap ($38M) renders off-scale / invisible while a small one ($59K)
      // squeaks by — the exact CASHCAT-vs-CHIP bug.
      //
      // The `#mode` suffix is load bearing: setSymbol with the SAME symbol string
      // is a no-op, so resolveSymbol/getBars never re-ran and the chart kept the
      // old factor's candles. Clicking MCap flipped the pill while still plotting
      // price. The datafeed fetches by its own `pool` option and strips this
      // suffix from the display name, so the legend is unchanged.
      w.setSymbol(`${pool}#${next}`, res, () => {});
    } catch {
      /* chart not ready yet — initial getBars will use the current mode anyway */
    }
  }, [pool]);

  // Keep local `mode` in sync if another view changes it (persisted + broadcast).
  useEffect(() => {
    const onChange = (e: Event) => {
      const m = (e as CustomEvent<DenomMode>).detail;
      if (m === "price" || m === "mcap") setMode(m);
    };
    window.addEventListener(DENOM_CHANGE_EVENT, onChange);
    return () => window.removeEventListener(DENOM_CHANGE_EVENT, onChange);
  }, []);

  // Overlay the LP range as gold Max/Min horizontal lines, UNLOCKED so the user
  // can drag them (drag → onRangeChange, wired in the drawing_event effect). The
  // incoming values are RAW (quote-per-base), so multiply by the current factor
  // to match the plotted candles. Skip any line that is non-finite, non-positive,
  // or > ~1 order of magnitude outside the plotted bounds (a full-range LP pick
  // is ~1e38 and would flatten every candle). Re-runs when the range, mode
  // (factor) or bounds change.
  //
  // While a drag is in flight the panel round-trips a snapped range straight back
  // into `rangeLines`; redrawing then would destroy the very shape under the
  // pointer and abort the drag. So this effect (and its cleanup) becomes a no-op
  // whenever draggingRef is set — the shapes already sit where the user put them.
  useEffect(() => {
    const chart = chartApiRef.current;
    if (!chart || !chartReady) return;
    if (!rangeLines) return;
    if (draggingRef.current) return; // never disturb a shape mid-drag

    // Remove shapes from a prior draw. Normally React's cleanup did this, but the
    // cleanup is skipped during a drag, so a since-ended drag can leave orphans in
    // shapeIdsRef; clearing here (not just relying on cleanup) keeps it to two.
    const clearExisting = () => {
      const prev = shapeIdsRef.current;
      for (const id of [prev.min, prev.max]) {
        if (id != null) {
          try {
            selfRemovedRef.current.add(id); // ours, not a user delete
            chart.removeEntity(id);
          } catch {
            /* already gone */
          }
        }
      }
      shapeIdsRef.current = { min: null, max: null };
    };
    clearExisting();

    let cancelled = false;
    const factor = computeFactor(mode, detailRef.current) ?? 1;
    const nowSec = Math.floor(Date.now() / 1000);
    const inScale = (p: number) =>
      Number.isFinite(p) && p > 0 && (!bounds || (p >= bounds.lo / 10 && p <= bounds.hi * 10));

    const draw = async (raw: number, title: string, key: "min" | "max") => {
      const price = raw * factor;
      if (!inScale(price)) return;
      try {
        const id = await chart.createShape(
          { time: nowSec, price },
          {
            shape: "horizontal_line",
            lock: false, // draggable
            disableSelection: false,
            disableSave: true,
            showInObjectsTree: false,
            text: title,
            overrides: {
              "linetoolhorzline.linecolor": ACCENT,
              "linetoolhorzline.linewidth": 2,
              "linetoolhorzline.linestyle": LINESTYLE_DASHED,
              "linetoolhorzline.showPrice": true,
              "linetoolhorzline.textcolor": ACCENT,
            },
          },
        );
        if (cancelled) {
          chart.removeEntity(id);
          return;
        }
        shapeIdsRef.current[key] = id;
      } catch {
        /* chart torn down mid-draw */
      }
    };

    void draw(rangeLines.max, "Max", "max");
    void draw(rangeLines.min, "Min", "min");

    return () => {
      cancelled = true;
      if (draggingRef.current) return; // keep the dragged shapes alive
      clearExisting();
    };
  }, [rangeLines?.min, rangeLines?.max, mode, bounds, chartReady, rangeRedraw]);

  // Turn a drag of either gold line into an onRangeChange emit. Subscribed once
  // per chart. `move` streams during the drag on some library builds and fires
  // only on drop on others; `points_changed` carries the new position in the
  // drop-only builds — accept both. `create`/`click`/etc. are ignored so the
  // programmatic redraw above never loops back as a fake drag. Emits are
  // debounced (~60ms) and a 300ms idle window after the last move clears the
  // drag flag so the range effect can redraw normally again.
  useEffect(() => {
    const w = widgetRef.current;
    if (!w || !chartReady) return;
    const onDrawing = (id: EntityId, ev: DrawingEventType) => {
      // The Max/Min lines are movable but NOT removable: they are the range UI,
      // not a user drawing. TradingView offers no per-shape "undeletable" flag
      // (`lock` would also block the drag, `disableSelection` blocks both), so
      // catch the deletion and put the line straight back. This covers every
      // route out of the library: Delete key, right-click Remove, and Remove all
      // drawings. Our own teardown removals are filtered out first.
      if (ev === "remove") {
        if (selfRemovedRef.current.delete(id)) return;
        const cur = shapeIdsRef.current;
        if (id !== cur.min && id !== cur.max) return; // some other drawing of theirs
        if (id === cur.min) cur.min = null;
        if (id === cur.max) cur.max = null;
        draggingRef.current = false; // a delete is not a drag; let the redraw run
        setRangeRedraw((n) => n + 1);
        return;
      }
      if (ev !== "move" && ev !== "points_changed") return;
      const { min, max } = shapeIdsRef.current;
      if (id !== min && id !== max) return;
      draggingRef.current = true;
      if (dragIdleTimerRef.current) clearTimeout(dragIdleTimerRef.current);
      dragIdleTimerRef.current = window.setTimeout(() => {
        draggingRef.current = false;
      }, 300);
      if (emitTimerRef.current) clearTimeout(emitTimerRef.current);
      emitTimerRef.current = window.setTimeout(emitFromShapes, 60);
    };
    try {
      w.subscribe("drawing_event", onDrawing);
    } catch {
      /* older build without this event — lines simply stay non-interactive */
    }
    return () => {
      try {
        w.unsubscribe("drawing_event", onDrawing);
      } catch {
        /* widget already removed */
      }
      if (dragIdleTimerRef.current) clearTimeout(dragIdleTimerRef.current);
      if (emitTimerRef.current) clearTimeout(emitTimerRef.current);
      draggingRef.current = false;
      shapeIdsRef.current = { min: null, max: null };
      selfRemovedRef.current.clear(); // ids belong to a dead chart
    };
  }, [chartReady, emitFromShapes]);

  const pill = (active: boolean, disabled = false) =>
    `rounded px-2 py-0.5 text-[11px] font-medium transition-colors ${
      disabled
        ? "cursor-not-allowed text-[#908290]"
        : active
          ? "bg-amber-500/10 text-amber-400"
          : "text-[#41464C] hover:text-[#41464C]"
    }`;
  // Only disable MCap once detail has settled — otherwise it flashes disabled on
  // every load. A pool with no market cap can only draw a flat $0 chart there.
  const mcapBlocked = detailSettled && !denomAvail.mcap;

  return (
    <div className="rounded-xl border border-[#F4F6F8] bg-[#FFFFFF]">
      <div className="flex flex-wrap items-center gap-1 border-b border-[#F4F6F8] px-2 py-1.5">
        <span className="mr-1 text-[10px] uppercase tracking-wide text-[#41464C]">Denom</span>
        <button type="button" onClick={() => toggle("price")} className={pill(mode === "price")}>
          Price
        </button>
        <button
          type="button"
          onClick={() => toggle("mcap")}
          disabled={mcapBlocked}
          title={mcapBlocked ? "No market cap for this pool" : undefined}
          className={pill(mode === "mcap", mcapBlocked)}
        >
          MCap
        </button>
        {detailSettled && !denomAvail.price && (
          <span className="ml-2 text-[10px] text-[#41464C]">no USD price · raw ratio</span>
        )}
        {!chartReady && <span className="ml-2 text-[10px] text-[#41464C]">loading…</span>}
      </div>
      <div ref={containerRef} className="h-[380px] w-full sm:h-[520px]" />
      <Script src={LIB_SRC} strategy="afterInteractive" onReady={() => setScriptReady(true)} />
    </div>
  );
}
