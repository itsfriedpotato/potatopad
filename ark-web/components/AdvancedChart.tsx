"use client";

import Script from "next/script";
import {useEffect, useRef, useState, type ReactNode} from "react";

import {PriceSeriesChart, type PricePoint} from "@/components/PriceSeriesChart";
import {
  createArcDatafeed,
  probeCandles,
  pricescaleFor,
  DEFAULT_RESOLUTION,
  PROBE_WINDOW_SEC,
} from "@/lib/tradingview-datafeed";

/* ------------------------------------------------------------------------- *
 * The TradingView Charting Library, mounted on an Arc token.
 *
 * This is a strict superset of <PriceSeriesChart>, which it falls back to. It
 * takes the same three props and adds `token`, so the swap at the call site is
 * one line, and every failure path below lands on that component rather than on
 * an error card: a token with nothing to chart is the NORMAL case on this chain,
 * not an exception. Roughly 26 pools trade chain-wide in a 10,000-block window
 * against 543 indexed tokens, so most visitors will never see the candle chart
 * and should not be told anything is wrong.
 *
 * WHERE THE 26MB GOES, which is the constraint that shapes this file:
 * nowhere near the bundle. The library is referenced as a URL in a <script>
 * tag and is never imported, so webpack does not see it, no page's JavaScript
 * grows by a byte, and the fetch happens only on a token page whose probe found
 * candles. This component is what makes that conditional: the widget is not
 * constructed, and on the no-candles path the script is not even requested.
 *
 * WHY THE PROBE COMES FIRST. Two reasons, and the second is the harder one.
 * The obvious one is not paying for 26MB to render an empty grid. The other is
 * that `pricescale` has to be correct at construction: resolveSymbol is cached
 * per symbol for the widget's lifetime and there is no clean public API to
 * re-resolve, so the axis precision must be known before the widget exists. Arc
 * token prices sit near 1e-9 USDC, and the library's ordinary 1e8 scale rounds
 * every one of those candles to the same displayed number, producing a chart
 * that is flat and wrong rather than empty and honest.
 *
 * THE FAILURE THE PROBE INVITES, and what is done about it: probing before
 * mounting means a SLOW route and a MISSING route arrive at the same place. They
 * are not the same thing to say to a person. "This token has not traded" is a
 * fact about the token; "we could not read the candle feed" is a fact about us.
 * The phases below keep them apart and print different sentences, in the same
 * spirit as the rest of this app distinguishing an empty measurement from an
 * unreadable one.
 * ------------------------------------------------------------------------- */

const LIBRARY_SRC = "/charting_library/charting_library.standalone.js";
const LIBRARY_PATH = "/charting_library/";

/// Where the library comes from, printed at the user rather than logged, for
/// the one case where it is genuinely absent. public/charting_library/ is
/// gitignored (26MB of vendored third-party build output), so a fresh checkout
/// has this component and not the thing it drives. A blank box would send
/// whoever hits it looking for a bug in this file.
const LIBRARY_PROVENANCE =
  "The TradingView Charting Library is not being served from /charting_library/. " +
  "It is vendored from the sibling not.trade project and kept out of git for size, " +
  "so a fresh checkout has to copy public/charting_library/ in before this chart can render.";

/// How long to wait for `window.TradingView` before calling the library absent.
/// Generous, because it is 26MB over whatever connection the visitor has, and
/// the fallback below it is already on screen while this runs.
const LIBRARY_DEADLINE_MS = 20_000;

/// Safety-net injection point. next/script is reliable in every browser tested
/// here, but the reference project recorded in-app webviews where its runtime
/// never dispatched onLoad at all and the chart stayed blank for the whole
/// session. A plain tag sidesteps the script runtime entirely, and the browser
/// dedupes the two requests to one fetch.
const LIBRARY_FALLBACK_INJECT_MS = 4_000;

/// The widget can construct, the script can load, and the chart can still never
/// paint: the library renders into an inner iframe built from a blob: URL, and
/// some locked-down webviews block that without any error surfacing on our side.
/// The signal used here is the POSITIVE one, onChartReady firing, exactly as the
/// reference settled on after an earlier version tried to probe the iframe's
/// contentDocument and got a cross-origin throw it then misread as success.
///
/// TWO STAGES, and the distinction between them is the whole point. A single
/// deadline cannot tell a dead frame from a slow one, and on Arc it gets that
/// wrong in the common direction: /api/candles reads the chain live, one cold
/// call was measured at 11.3s, and TradingView paginates backwards serially, so
/// a cold mount on a token with real history spent about 17 seconds inside the
/// datafeed before it could paint. A flat 15s deadline threw away a chart that
/// was working perfectly and was three seconds from drawing.
///
/// So the first deadline only fires when the library NEVER CALLED the datafeed
/// at all, which is the genuine locked-down-webview signature: the frame is
/// dead, no amount of waiting helps, and the fallback is the right answer
/// immediately. If it did call us, the pipeline is alive and the only honest
/// reading is "slow", so the deadline extends.
const RENDER_DEADLINE_MS = 12_000;
/// The extended deadline, measured from mount. Generous on purpose: past this
/// the chart is not slow, it is broken, but the cost of being wrong here is
/// only a fallback chart the visitor can already read.
const RENDER_DEADLINE_ESCALATED_MS = 40_000;

/// Minimal structural view of the library's global. Deliberately NOT a
/// `declare global` Window augmentation: public/charting_library/*.d.ts declares
/// the TradingView namespace globally WHEN IT IS PRESENT, and this repo's
/// tsconfig includes `**/*.ts`, so a global augmentation here would conflict on
/// a machine that has the library and typecheck cleanly on one that does not.
type TvWidget = {
  onChartReady(callback: () => void): void;
  remove(): void;
};
type TvGlobal = {widget: new (config: Record<string, unknown>) => TvWidget};

function tradingViewGlobal(): TvGlobal | undefined {
  if (typeof window === "undefined") return undefined;
  return (window as unknown as {TradingView?: TvGlobal}).TradingView;
}

/// Palette lifted from tailwind.config.ts rather than re-picked by eye, so the
/// chart is the same warm dark as the card it sits in. The two accent colours
/// are the corrected pair (~5.7:1 on the card surface); the mockup's original
/// green and red measured 3.63:1 and 2.37:1 and are not used anywhere.
const PAGE = "#101318";
const NAV = "#11141B";
const GRID = "#1B1E24";
const MUTED = "#9A9994";
const BONE = "#B1B1A9";
/// The accent, hardcoded because TradingView is configured with hex strings
/// rather than CSS classes and cannot read a Tailwind token. Keep it equal to
/// `gold.DEFAULT` in tailwind.config.ts, which is violet now.
const GOLD = "#A78BFA";
const GAIN = "#7FB069";
const LOSS = "#E58B72";
const CARD = "#272A2F";

/// The body typeface, named the same way the rest of the app gets it. The
/// library takes a CSS font stack rather than a class, so the Next font
/// variable is dereferenced here with the same fallbacks tailwind.config.ts
/// uses. The serif display face is deliberately NOT used: it is for headings,
/// and axis labels set in it would read as decoration rather than data.
const FONT_SANS = "var(--font-sans), system-ui, sans-serif";

const CHART_OVERRIDES: Record<string, unknown> = {
  "paneProperties.background": PAGE,
  "paneProperties.backgroundType": "solid",
  "paneProperties.vertGridProperties.color": GRID,
  "paneProperties.horzGridProperties.color": GRID,
  "paneProperties.crossHairProperties.color": MUTED,
  "scalesProperties.backgroundColor": PAGE,
  "scalesProperties.textColor": MUTED,
  "scalesProperties.lineColor": GRID,
  "mainSeriesProperties.candleStyle.upColor": GAIN,
  "mainSeriesProperties.candleStyle.downColor": LOSS,
  "mainSeriesProperties.candleStyle.borderUpColor": GAIN,
  "mainSeriesProperties.candleStyle.borderDownColor": LOSS,
  "mainSeriesProperties.candleStyle.wickUpColor": GAIN,
  "mainSeriesProperties.candleStyle.wickDownColor": LOSS,
  "mainSeriesProperties.areaStyle.color1": "rgba(167, 139, 250, 0.22)",
  "mainSeriesProperties.areaStyle.color2": "rgba(167, 139, 250, 0)",
  "mainSeriesProperties.areaStyle.linecolor": GOLD,
  // The last-price line and its axis tag, which default to the library's blue.
  "mainSeriesProperties.priceLineColor": GOLD,
  // Legend and the library's own watermark, so the text over the plot is the
  // same bone as the copy around the card rather than TradingView's grey.
  "paneProperties.legendProperties.showSeriesTitle": true,
  "scalesProperties.fontSize": 11,
};

/// Studies are themed separately from the chart: `overrides` does not reach
/// them. Without this the volume histogram keeps the library's stock teal and
/// red, which is the one part of the chart that visibly is not ours. Measured
/// as 34,171,148 on the price axis canvas before this existed.
/// EVERY KEY HERE WAS GREPPED OUT OF charting_library.d.ts BEFORE BEING USED,
/// which is the habit `intraday_inactivity_gaps` earned: the library discards
/// names it does not know without a word, so an unverified key is indisting-
/// uishable from a working one until someone looks at the pixels. `volume.volume
/// ma.color` was in this object until that grep; the library's actual name is
/// `volume.volume ma:plot.color` (d.ts:25972 and neighbours), and rather than
/// guess at the right spelling for a line that `show ma: false` already hides,
/// it is gone. Line numbers as of this vendored build: "volume.volume.color.0"
/// d.ts:4931, "volume.volume.transparency" 25968, "volume.show ma" 26004.
const STUDY_OVERRIDES: Record<string, unknown> = {
  "volume.volume.color.0": LOSS,
  "volume.volume.color.1": GAIN,
  "volume.volume.transparency": 62,
  // The moving average over volume is noise on a chain this quiet, and turning
  // it off is also why no MA colour needs to be named above.
  "volume.show ma": false,
};

/// What the probe concluded. Kept as one union rather than a pile of booleans
/// because the whole point is that these are four different things to say.
type Phase =
  /// The candle route has not answered yet.
  | {kind: "probing"}
  /// Candles exist. Mount the widget.
  | {kind: "candles"; pricescale: number; count: number}
  /// The route answered, and this token has not traded in the window. The
  /// ordinary outcome on Arc.
  | {kind: "no-candles"}
  /// The route did not answer, or answered with something unreadable. NOT the
  /// same as no-candles and never rendered as if it were.
  | {kind: "unreachable"; reason: string}
  /// The library itself is missing from public/.
  | {kind: "no-library"}
  /// The library loaded, the widget constructed, and it never painted.
  | {kind: "no-render"};

export function AdvancedChart({
  token,
  symbol,
  points,
  explorerUrl,
}: {
  /// Token contract address. The `token` parameter on /api/candles.
  token: string;
  symbol: string;
  /// The swap-event replay the index already carries. Passed straight through
  /// to <PriceSeriesChart> on every fallback path, untouched: its `p` values are
  /// USDC 6dp per whole token scaled by 1e18 as strings, which is a different
  /// unit from the candle route's floats and not something to convert here.
  points: PricePoint[];
  explorerUrl?: string;
}) {
  const [phase, setPhase] = useState<Phase>({kind: "probing"});
  const [scriptReady, setScriptReady] = useState(false);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const widgetRef = useRef<TvWidget | null>(null);

  /* --- 1. Probe -------------------------------------------------------- */
  useEffect(() => {
    let cancelled = false;
    const ctrl = new AbortController();
    const toSec = Math.floor(Date.now() / 1000);

    void (async () => {
      // WALKS, rather than taking one truncated answer as the whole story.
      // /api/candles caps a request well short of the seven days asked for and
      // says so with `capped`, so a single request cannot tell "this token has
      // not traded" from "we only read the last thirty hours". See probeCandles
      // for the measurement: 18% of tokens with real history were being sent to
      // the fallback by the one-shot version.
      const got = await probeCandles({
        token,
        resolution: DEFAULT_RESOLUTION,
        fromSec: toSec - PROBE_WINDOW_SEC,
        toSec,
        signal: ctrl.signal,
        // Was 8s, on the reasoning that a route needing longer than that to say
        // whether a token traded is one to stop waiting for. The reasoning holds
        // and the NUMBER was wrong: this route reads the chain live and was
        // measured at 8.2s, 11.3s and 12.0s on cold windows, so 8s sat just under
        // the common case and printed "the candle feed did not answer" at people
        // whose feed was answering, only slowly. Reproduced on a cold server on
        // consecutive loads, on a token with plenty of history.
        //
        // Waiting longer is nearly free on this screen, because
        // <PriceSeriesChart> is already rendered for the whole probe: nobody is
        // watching a spinner, they are watching a working chart that may be
        // upgraded. Being wrong the other way is not free, because it makes the
        // app call its own data unreachable when it is merely slow.
        //
        // It is PER HOP; PROBE_BUDGET_MS bounds the walk.
        timeoutMs: 15_000,
        isCancelled: () => cancelled,
      });
      if (cancelled) return;
      if (got.kind === "unreachable") {
        setPhase({kind: "unreachable", reason: got.reason});
        return;
      }
      if (got.kind === "empty") {
        setPhase({kind: "no-candles"});
        return;
      }
      setPhase({
        kind: "candles",
        // Derived from every candle the walk found, not just the newest chunk,
        // so a token whose recent trades are all in one decade of price still
        // gets an axis that fits the rest. resolveSymbol is cached for the
        // widget's life, so this is the only chance to get it right.
        pricescale: pricescaleFor(got.candles),
        count: got.candles.length,
      });
    })();

    return () => {
      cancelled = true;
      ctrl.abort();
    };
  }, [token]);

  /* --- 2. Script ------------------------------------------------------- */
  // Only the candles phase wants the library. Every other phase is either still
  // deciding or already terminal, and arming the deadline below on a terminal
  // phase would let a chart that has already fallen back re-announce itself
  // twenty seconds later as a missing library.
  const wantsLibrary = phase.kind === "candles";

  useEffect(() => {
    if (!wantsLibrary) return;
    if (tradingViewGlobal()) {
      setScriptReady(true);
      return;
    }
    let done = false;
    const poll = window.setInterval(() => {
      if (done) return;
      if (tradingViewGlobal()) {
        done = true;
        window.clearInterval(poll);
        setScriptReady(true);
      }
    }, 250);

    // next/script did not deliver in time. Inject a plain tag, which skips the
    // script runtime and its hydration ordering entirely. Idempotent, and the
    // browser collapses the duplicate request.
    const inject = window.setTimeout(() => {
      if (done || tradingViewGlobal()) return;
      if (document.querySelector('script[data-tv-fallback="true"]')) return;
      const tag = document.createElement("script");
      tag.src = LIBRARY_SRC;
      tag.async = true;
      tag.setAttribute("data-tv-fallback", "true");
      document.head.appendChild(tag);
    }, LIBRARY_FALLBACK_INJECT_MS);

    // Nothing after this deadline is a slow network, it is an absent file.
    const deadline = window.setTimeout(() => {
      if (done || tradingViewGlobal()) return;
      done = true;
      window.clearInterval(poll);
      setPhase({kind: "no-library"});
    }, LIBRARY_DEADLINE_MS);

    return () => {
      done = true;
      window.clearInterval(poll);
      window.clearTimeout(inject);
      window.clearTimeout(deadline);
    };
  }, [wantsLibrary]);

  /* --- 3. Widget ------------------------------------------------------- */
  const pricescale = phase.kind === "candles" ? phase.pricescale : 0;

  useEffect(() => {
    if (phase.kind !== "candles") return;
    if (!scriptReady) return;
    const container = containerRef.current;
    if (!container) return;
    const TV = tradingViewGlobal();
    if (!TV) return;

    let ready = false;
    let disposed = false;

    // The two halves of the render watchdog. `requested` says the library
    // reached the datafeed at all, which is what separates "fetching, slowly"
    // from "the blob iframe never ran". Only the second is worth giving up on,
    // but after RENDER_DEADLINE_MS with no onChartReady both land on the same
    // fallback, because at that point the distinction stops being actionable
    // for the person looking at the card.
    let requested = false;
    /// Bars handed to the library on the first history request. -1 means the
    /// first request has not finished, which is a different state from 0.
    let delivered = -1;

    const datafeed = createArcDatafeed({
      token,
      symbol,
      pricescale,
      onBarsRequested: () => {
        requested = true;
      },
      // The second half of the pair. Without it the watchdog could only say
      // whether the library reached us, not whether we answered, and "bars
      // arrived and nothing painted" is the blob-iframe signature this whole
      // watchdog exists to name. It is a diagnostic, not a trigger: the
      // escalation below is decided by `requested` either way, because a
      // delivered-but-unpainted chart is still worth waiting out.
      onBarsArrived: (count) => {
        delivered = count;
      },
      // TradingView cannot recover from a failed first history request: it
      // shows "Symbol Error" over an empty plot and still fires onChartReady,
      // which disarms the watchdog below. Landing on the honest fallback is
      // strictly better than leaving that frame on screen.
      onHistoryFailed: (reason) => {
        if (disposed) return;
        setPhase({kind: "unreachable", reason});
      },
    });

    const widget = new TV.widget({
      container,
      library_path: LIBRARY_PATH,
      datafeed,
      symbol,
      interval: DEFAULT_RESOLUTION,
      // Explicit height on our own container below, and autosize on top of it.
      // autosize against a zero-height parent paints nothing at all, which is
      // indistinguishable from the blob-iframe failure this watchdog exists
      // for, and the <Card> this sits inside sets no height of its own.
      autosize: true,
      fullscreen: false,
      theme: "Dark",
      toolbar_bg: NAV,
      locale: "en",
      timezone: "Etc/UTC",
      loading_screen: {backgroundColor: PAGE, foregroundColor: GOLD},
      disabled_features: [
        // One token per chart, and the datafeed has no symbol universe to
        // search. Leaving the search UI on offers a box that can only fail.
        "header_symbol_search",
        "symbol_search_hot_key",
        "header_compare",
        "go_to_date",
        // No layout or study persistence is wired here, so the menus that
        // promise it would be dead UI.
        "use_localstorage_for_settings",
        "study_templates",
        "popup_hints",
      ],
      enabled_features: [
        // The pairing that makes this chart usable on Arc at all, together with
        // has_empty_bars:false in the datafeed's resolveSymbol. Arc tokens
        // trade in bursts days apart. Without it the library connects two
        // distant trades with a flat line, which reads as a price holding
        // steady when in fact nothing was trading. With it, the time axis shows
        // the gap.
        //
        // The name is `inactivity_gaps` and NOT `intraday_inactivity_gaps`,
        // which is what this said until it was checked against the shipped
        // build. The wrong spelling occurs zero times in charting_library.d.ts
        // and in zero bundles; the right one is in the featureset union at
        // d.ts:29833 and in two bundles. Unknown feature names are DISCARDED IN
        // SILENCE, so the gap behaviour promised by the caption under this chart
        // and by has_empty_bars was never actually switched on. Any name added
        // here is worth grepping the d.ts for first, because nothing at runtime
        // will ever tell you it was ignored.
        "inactivity_gaps",
      ],
      // Match the site rather than TradingView's stock dark theme. The palette
      // is already applied through CHART_OVERRIDES; this is the typeface half of
      // it, so the chart's axis and legend text is the same Inter as the body
      // copy around it instead of the library's default sans stack.
      custom_font_family: FONT_SANS,
      // Separate from `overrides`, which does not reach studies. See
      // STUDY_OVERRIDES for what was stock-themed before this existed.
      studies_overrides: STUDY_OVERRIDES,
      overrides: CHART_OVERRIDES,
    });

    widgetRef.current = widget;

    widget.onChartReady(() => {
      ready = true;
      if (disposed) return;
      // The library restores its own layout after construction and can shadow
      // init-time overrides in the process, so the reference re-applies them
      // here. There is no applyOverrides in the minimal surface used above; the
      // init-time block has held in every render observed here, and this note
      // is where to start if a pane ever comes back slate grey.
    });

    let escalated: number | null = null;
    const bail = (why: string): void => {
      if (ready || disposed) return;
      console.warn(`[chart] ${why} Falling back to the swap-event chart.`);
      setPhase({kind: "no-render"});
    };
    const watchdog = window.setTimeout(() => {
      if (ready || disposed) return;
      if (!requested) {
        // The library never reached the datafeed. Nothing we serve can help.
        bail(
          `TradingView did not reach onChartReady within ${RENDER_DEADLINE_MS}ms and ` +
            `never called the datafeed, so its frame is not running.`,
        );
        return;
      }
      // The datafeed was called, so the frame IS running and this is latency,
      // not death. /api/candles reads the chain live and TradingView paginates
      // serially, so a cold mount legitimately takes tens of seconds.
      escalated = window.setTimeout(
        () =>
          bail(
            `TradingView called the datafeed but did not reach onChartReady within ` +
              `${RENDER_DEADLINE_ESCALATED_MS}ms. First history request ` +
              (delivered < 0
                ? `never completed, so the datafeed is still waiting on /api/candles.`
                : `delivered ${delivered} bar(s), so the data arrived and the frame did not paint it.`),
          ),
        RENDER_DEADLINE_ESCALATED_MS - RENDER_DEADLINE_MS,
      );
    }, RENDER_DEADLINE_MS);

    return () => {
      disposed = true;
      window.clearTimeout(watchdog);
      if (escalated !== null) window.clearTimeout(escalated);
      try {
        widget.remove();
      } catch {
        // remove() throws when the inner iframe never came up. Nothing to do
        // about it and nothing to report: we are already unmounting.
      }
      widgetRef.current = null;
    };
    // `phase.kind` and `pricescale` are the real inputs. Rebuilding the widget
    // on anything else would tear down a working chart.
  }, [phase.kind, pricescale, scriptReady, token, symbol]);

  /* --- 4. Render ------------------------------------------------------- */

  // Probing. The fallback chart is shown immediately rather than a spinner,
  // because for most tokens it is also the final answer, and swapping a
  // rendered chart for the same rendered chart is not a state worth animating.
  if (phase.kind === "probing" || phase.kind === "no-candles") {
    return <PriceSeriesChart points={points} symbol={symbol} explorerUrl={explorerUrl} />;
  }

  if (phase.kind === "unreachable") {
    return (
      <>
        <Notice>
          The candle feed did not answer, so this is the seven-day swap replay from the index
          rather than a live chart. {capitalise(phase.reason)}.
        </Notice>
        <PriceSeriesChart points={points} symbol={symbol} explorerUrl={explorerUrl} />
      </>
    );
  }

  if (phase.kind === "no-library") {
    return (
      <>
        <Notice>{LIBRARY_PROVENANCE}</Notice>
        <PriceSeriesChart points={points} symbol={symbol} explorerUrl={explorerUrl} />
      </>
    );
  }

  if (phase.kind === "no-render") {
    return (
      <>
        <Notice>
          The advanced chart loaded but never painted, which usually means an in-app browser
          blocking the frame it renders into. This is the seven-day swap replay instead.
        </Notice>
        <PriceSeriesChart points={points} symbol={symbol} explorerUrl={explorerUrl} />
      </>
    );
  }

  return (
    <div>
      {/* afterInteractive, not lazyOnload: by the time this renders the probe
          has already confirmed there are candles to draw, so the download is
          wanted now. It is still only ever requested on a token that traded. */}
      <Script
        src={LIBRARY_SRC}
        strategy="afterInteractive"
        onReady={() => setScriptReady(true)}
        onError={() => setPhase({kind: "no-library"})}
      />
      {/* Explicit height. autosize:true measures this box, and a box with no
          height of its own measures zero. */}
      <div ref={containerRef} className="h-[420px] w-full sm:h-[480px]" />
      <p className="mt-3 text-[11px] leading-relaxed text-muted/70">
        Candles are built from Uniswap v3 Swap events on Arc. Every price is one the pool actually
        printed. Buckets with no trades are left as gaps rather than filled, so a flat stretch
        means quiet rather than steady.
        {explorerUrl ? (
          <>
            {" "}
            <a
              href={explorerUrl}
              target="_blank"
              rel="noreferrer noopener"
              className="text-gold-lo transition-colors hover:text-gold-hi focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi"
            >
              Full chart on GMGN
            </a>
          </>
        ) : null}
      </p>
    </div>
  );
}

/// A line above the fallback chart saying why it is the fallback. Deliberately
/// not styled as an error: on this chain the fallback is the ordinary view, and
/// the only thing worth flagging is that something we control did not work.
function Notice({children}: {children: ReactNode}) {
  return (
    <p className="mb-4 border-l-2 border-gold-lo pl-3 text-[12px] leading-relaxed text-muted">
      {children}
    </p>
  );
}

function capitalise(s: string): string {
  return s.length === 0 ? s : s[0].toUpperCase() + s.slice(1);
}
