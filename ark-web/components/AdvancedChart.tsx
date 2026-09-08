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

/// The chrome bars around the plot, which are CSS inside the library's iframe
/// and so are the one part of the chart that neither `overrides` nor the
/// palettes below can reach. See the file itself for why `toolbar_bg` is not
/// used instead, and why one static file is enough to cover both themes.
///
/// ABSOLUTE on purpose: the iframe carries <base href="/charting_library/">,
/// which would swallow a relative path. It also lives OUTSIDE that directory on
/// purpose, because public/charting_library/ is gitignored as vendored build
/// output and this file has to survive a fresh checkout.
const CHROME_CSS = "/charting-library-chrome.css";

/// Where the library comes from. NOT rendered any more - see the no-library
/// branch below - because being gitignored means `railway up` never uploads it
/// and the deployed site 404s on /charting_library/charting_library.js, so the
/// "fresh checkout" this text describes is in fact every production visit.
/// Kept as the answer to "where did the chart library go", for a developer.
/// It is vendored from the sibling not.trade project and kept out of git for
/// size - 26MB of third-party build output - so a fresh checkout has this
/// component and not the thing it drives, and so does every deploy. Copy
/// public/charting_library/ in by hand if you want the TradingView surface
/// back, and change ark-web/.dockerignore and the .gitignore entry with it.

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
  /// Present in the vendored build (CL v31.2.0): charting_library.d.ts:12191
  /// declares it on IChartingLibraryWidget, the standalone wrapper forwards it
  /// to the inner window, and the inner bundle resolves the name against its
  /// standard-theme table. `ThemeName` there is exactly "light" | "dark", which
  /// is why ChartTheme uses those spellings and not the "Dark" this file used
  /// to pass at construction.
  changeTheme(themeName: ChartTheme, options?: {disableUndo: boolean}): Promise<void>;
  /// d.ts:12061 and 12069. Needed because changeTheme() applies a STANDARD
  /// theme, which overwrites everything below with the library's own colours.
  applyOverrides(overrides: Record<string, unknown>): void;
  applyStudiesOverrides(overrides: Record<string, unknown>): void;
};
type TvGlobal = {widget: new (config: Record<string, unknown>) => TvWidget};

function tradingViewGlobal(): TvGlobal | undefined {
  if (typeof window === "undefined") return undefined;
  return (window as unknown as {TradingView?: TvGlobal}).TradingView;
}

/// THIS USED TO SAY IT WAS THE ONE PLACE IN THE APP THAT CANNOT READ A TOKEN,
/// AND THAT WAS NOT TRUE. It cost the chart a palette drift nobody saw for weeks.
///
/// The reasoning was that TradingView paints into its own iframe, so it cannot
/// see our classes or our custom properties. Both halves of that are correct and
/// the conclusion does not follow: the widget is CONFIGURED from our document,
/// by the code below, where `getComputedStyle(document.documentElement)` resolves
/// every token in globals.css perfectly well. Only the painting happens over
/// there; the colour strings are chosen over here. So they are read rather than
/// restated, and the two hand-maintained tables are gone.
///
/// WHAT THE HAND-MAINTAINED VERSION ACTUALLY COST, since "it might drift" is
/// cheap to say and this one had already drifted in production:
///
///   - `muted` was pinned at #9A9994, which is the value that token held BEFORE
///     the contrast lift moved it to #B6B5B0. Every scale label and the crosshair
///     had been rendering a rung dimmer than the rest of the app ever since, on
///     the live site, with nothing to indicate it.
///   - the plot ground was pinned to `page` with a comment saying it was so the
///     chart "reads as part of the card rather than a window cut into it". The
///     chart is mounted inside a <Card>, and `page` was DARKER than `card`, so
///     the comment described the opposite of what shipped. It read as exactly the
///     window it said it was avoiding. It is `card` now, which is what that
///     sentence always meant.
///   - gridlines carried a note explaining that they deliberately did NOT use
///     `line`, because dark's `line` was darker than dark's page and would
///     "invert the gridlines' polarity". That was a true observation about a real
///     defect, worked around locally. `line` is lighter than what it bounds now,
///     so the reason is gone and so is the workaround.
///
/// `filter: invert()` on the container is the obvious shortcut and is wrong for
/// a reason worth writing down: it would swap the candle colours too, so green
/// would mean down. A chart that lies about direction is worse than one that is
/// the wrong shade of grey.
type ChartTheme = "dark" | "light";

type ChartPalette = {
  /// `card`. The plot ground and the price/time scale background, so the chart
  /// reads as part of the card rather than a window cut into it - the card it is
  /// actually mounted in, which is the part that used to be wrong.
  page: string;
  /// `line`. Gridlines and scale rules, in both themes.
  grid: string;
  /// `muted`. Scale labels and the crosshair.
  muted: string;
  /// `gold`. The series accent: the area line and the last-price line.
  gold: string;
  /// `gold` again, as the rgba pair the area fill gradient needs. TradingView
  /// takes no opacity property here, so the alpha lives in the colour.
  goldFillTop: string;
  goldFillBottom: string;
  /// `gain` / `loss`. Candles, wicks and the volume histogram.
  gain: string;
  loss: string;
};

/// Only reachable when there is no document to read - a server render, or a
/// stylesheet that has not landed. Kept equal to globals.css so the fallback is
/// not itself a drift, but nothing in a browser should ever see these.
const FALLBACK: Record<ChartTheme, ChartPalette> = {
  dark: {
    page: "#353331",
    grid: "#666462",
    muted: "#ACA8A4",
    gold: "#A78BFA",
    goldFillTop: "rgba(167, 139, 250, 0.22)",
    goldFillBottom: "rgba(167, 139, 250, 0)",
    gain: "#8FD5A8",
    loss: "#E89184",
  },
  light: {
    page: "#FFFFFF",
    grid: "#E4E4E9",
    muted: "#52525A",
    gold: "#6D28D9",
    goldFillTop: "rgba(109, 40, 217, 0.22)",
    goldFillBottom: "rgba(109, 40, 217, 0)",
    gain: "#2F7D32",
    loss: "#B3402A",
  },
};

/// The palette, read off <html> at the moment it is needed.
///
/// `theme` selects the fallback only. The DOM is the source of truth for the
/// colours themselves, and it is already correct whenever this runs: the swap
/// path is driven by a MutationObserver on the theme attribute, so the attribute
/// has changed before anything here is called, and the construction path reads
/// domTheme() off the same element.
function readPalette(theme: ChartTheme): ChartPalette {
  const fb = FALLBACK[theme];
  if (typeof document === "undefined") return fb;
  const cs = getComputedStyle(document.documentElement);

  /// NORMALISED TO HEX, AND THIS IS THE ONE THING HERE THAT IS NOT COSMETIC.
  ///
  /// globals.css writes its colours as `rgb(var(--x-rgb))`, and the channels are
  /// space separated, so getComputedStyle hands back the CSS Color 4 form -
  /// "rgb(53 51 49)", not "rgb(53, 51, 49)". Chrome resolves it happily because
  /// it is Chrome's own serialisation. TradingView does not get it from Chrome:
  /// these strings are passed into the library as configuration and IT parses
  /// them, inside its own iframe, with its own colour parser. A parser that
  /// predates Color 4 reads "rgb(53 51 49)" as malformed, and the failure mode
  /// is not a warning, it is the widget falling back to TradingView grey.
  ///
  /// Hex is the form the hand-maintained tables used and the form every parser
  /// has always accepted, so the values are converted rather than passed
  /// through. Anything that is not a plain rgb()/rgba() triple - a hex literal
  /// somebody writes into globals.css later, a named colour - is returned
  /// untouched, since those already parse everywhere.
  const toHex = (v: string): string => {
    const m = v.match(/^rgba?\(([^)]+)\)$/i);
    if (m === null) return v;
    const parts = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    if (parts.length < 3 || parts.slice(0, 3).some((n) => !Number.isFinite(n))) return v;
    return "#" + parts.slice(0, 3)
      .map((n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0"))
      .join("");
  };

  const tok = (name: string, fallback: string): string => {
    const raw = cs.getPropertyValue(name).trim();
    return raw === "" ? fallback : toHex(raw);
  };

  /// The area fill needs an alpha, and a custom property holding `rgb(...)`
  /// cannot be given one. `--gold-rgb` exists for exactly this: it is the bare
  /// channels, "167 139 250". Rejoined with commas rather than passed through as
  /// spaces because TradingView parses these strings itself and the legacy
  /// comma form is the one every build of the library accepts.
  const channels = tok("--gold-rgb", "").split(/[\s,]+/).filter(Boolean);
  const fill = (alpha: string, fallback: string): string =>
    channels.length === 3 ? `rgba(${channels.join(", ")}, ${alpha})` : fallback;

  return {
    page: tok("--card", fb.page),
    grid: tok("--line", fb.grid),
    muted: tok("--muted", fb.muted),
    gold: tok("--gold", fb.gold),
    goldFillTop: fill("0.22", fb.goldFillTop),
    goldFillBottom: fill("0", fb.goldFillBottom),
    gain: tok("--gain", fb.gain),
    loss: tok("--loss", fb.loss),
  };
}

/// The theme, read from the DOM rather than from localStorage. The attribute is
/// the source of truth and the stored preference is not: the toggle has a
/// "system" setting that follows the OS live, so a page can move between themes
/// with nothing in storage changing. Anything that is not exactly "light" is
/// dark, matching the contract's rule that a missing or unknown theme is dark.
function domTheme(): ChartTheme {
  if (typeof document === "undefined") return "dark";
  return document.documentElement.dataset.theme === "light" ? "light" : "dark";
}

/// Re-theme a LIVE widget, which is the whole reason this component is a
/// separate job from the rest of the theme work.
///
/// THE CHOICE, because the two candidates are not close. Tearing the widget
/// down and building a new one would be correct in the sense that every
/// construction-time option gets re-read, and it is the wrong answer here: the
/// datafeed comments above measured a cold /api/candles call at 11.3s and a
/// cold mount at roughly 17 seconds end to end, because TradingView paginates
/// history backwards one serial request at a time. Flipping a toggle would
/// replace a chart the visitor is reading with a loading screen for that long.
/// changeTheme() keeps the loaded history and swaps colours in place.
///
/// It exists in THIS build, which is not something to assume: it is absent from
/// older Charting Library versions and the failure mode is a TypeError, not a
/// no-op. Checked three ways in public/charting_library/ before being used, the
/// same habit `inactivity_gaps` earned. d.ts:12191 declares it,
/// charting_library.standalone.js forwards it to the inner window, and
/// bundles/library.*.js resolves the name in a themes table.
///
/// AND WHY THE OVERRIDES COME BACK AFTERWARDS. changeTheme applies a STANDARD
/// theme: it lands in loadTheme -> applyTheme -> restoreTheme with the theme's
/// own chartProperties and mainSourceProperties, which is exactly the set that
/// chartOverrides() writes. Without the re-apply the chart goes TradingView
/// grey with TradingView's green and red the moment anyone touches the toggle.
/// Studies are a second, separate set for the same reason STUDY overrides are
/// separate at construction: `applyOverrides` does not reach them.
/// THE ONE PLACE the palette is written onto a live widget, extracted rather
/// than inlined into the promise chain below for a specific reason: the
/// ORDERING IT DEPENDS ON HAS NOT BEEN OBSERVED. Everything asserted about
/// changeTheme here was read out of charting_library.d.ts and the minified
/// bundle; no rendered chart has been watched changing theme. The risk that
/// reading cannot rule out is that the promise resolves BEFORE the standard
/// theme has finished landing, in which case these two calls are written and
/// then overwritten, and the chart ends up TradingView grey with TradingView's
/// green and red.
///
/// If that turns out to be what happens, the fix is to change WHEN this is
/// called and nothing else. The cheap belt-and-braces is a second call one
/// frame later — `requestAnimationFrame(() => applyPalette(widget, theme))`
/// alongside the existing one — which is idempotent and costs a repaint. That
/// is deliberately NOT done yet: it would paper over the ordering before anyone
/// has measured it. A second, rAF-deferred apply IS now in place at the single
/// call site below; the comment there says why, and says what would remove it.
function applyPalette(widget: TvWidget, theme: ChartTheme): void {
  const palette = readPalette(theme);
  widget.applyOverrides(chartOverrides(palette));
  widget.applyStudiesOverrides(studyOverrides(palette));
}

function swapChartTheme(
  widgetRef: {current: TvWidget | null},
  shownRef: {current: ChartTheme},
  next: ChartTheme,
): void {
  const widget = widgetRef.current;
  if (widget === null) return;
  shownRef.current = next;
  void widget
    .changeTheme(next)
    .then(() => {
      // The widget can be torn down while this promise is in flight, and
      // applyOverrides on a removed widget throws from inside the library.
      // widgetRef going null or changing identity is the unmount signal.
      if (widgetRef.current !== widget) return;
      applyPalette(widget, next);
      // Applied twice, one frame apart, and the second one is about what we do
      // NOT know rather than about the library.
      //
      // `changeTheme` routes through restoreTheme(..., applyOverrides:false),
      // which clobbers exactly the properties applyPalette writes. That much is
      // read from the bundle. What nobody has observed is the ORDERING: whether
      // the promise resolves before or after the theme has finished landing. If
      // it resolves early, the write above is overwritten a moment later and the
      // chart silently keeps the other theme's colours - a bug that would present
      // as unreproducible, because it depends on timing nobody controls.
      //
      // applyOverrides is a plain property write, so a second call is idempotent
      // and costs one repaint on an interaction that happens rarely. That is a
      // cheap hedge against an expensive failure.
      //
      // DELETE THIS the moment someone watches a toggle on a foreground tab and
      // confirms the first apply survives. It is here because the question is
      // open, not because the library is known to need it.
      requestAnimationFrame(() => {
        if (widgetRef.current !== widget) return;
        applyPalette(widget, next);
      });
    })
    .catch((err: unknown) => {
      // Not fatal and not worth a fallback: the chart is still drawing real
      // candles, it is only wearing the other theme's colours.
      console.warn(`[chart] changeTheme("${next}") failed, colours are stale.`, err);
    });
}

/// The body typeface, named the same way the rest of the app gets it. The
/// library takes a CSS font stack rather than a class, so the Next font
/// variable is dereferenced here with the same fallbacks tailwind.config.ts
/// uses. The serif display face is deliberately NOT used: it is for headings,
/// and axis labels set in it would read as decoration rather than data.
const FONT_SANS = "var(--font-sans), system-ui, sans-serif";

function chartOverrides(p: ChartPalette): Record<string, unknown> {
  return {
    "paneProperties.background": p.page,
    "paneProperties.backgroundType": "solid",
    "paneProperties.vertGridProperties.color": p.grid,
    "paneProperties.horzGridProperties.color": p.grid,
    "paneProperties.crossHairProperties.color": p.muted,
    "scalesProperties.backgroundColor": p.page,
    "scalesProperties.textColor": p.muted,
    "scalesProperties.lineColor": p.grid,
    "mainSeriesProperties.candleStyle.upColor": p.gain,
    "mainSeriesProperties.candleStyle.downColor": p.loss,
    "mainSeriesProperties.candleStyle.borderUpColor": p.gain,
    "mainSeriesProperties.candleStyle.borderDownColor": p.loss,
    "mainSeriesProperties.candleStyle.wickUpColor": p.gain,
    "mainSeriesProperties.candleStyle.wickDownColor": p.loss,
    "mainSeriesProperties.areaStyle.color1": p.goldFillTop,
    "mainSeriesProperties.areaStyle.color2": p.goldFillBottom,
    "mainSeriesProperties.areaStyle.linecolor": p.gold,
    // The last-price line and its axis tag, which default to the library's blue.
    "mainSeriesProperties.priceLineColor": p.gold,
    // Legend and the library's own watermark, so the text over the plot is the
    // same bone as the copy around the card rather than TradingView's grey.
    "paneProperties.legendProperties.showSeriesTitle": true,
    "scalesProperties.fontSize": 11,
  };
}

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
function studyOverrides(p: ChartPalette): Record<string, unknown> {
  return {
    "volume.volume.color.0": p.loss,
    "volume.volume.color.1": p.gain,
    "volume.volume.transparency": 62,
    // The moving average over volume is noise on a chain this quiet, and turning
    // it off is also why no MA colour needs to be named above.
    "volume.show ma": false,
  };
}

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

  /// What the DOM says, and what the WIDGET is currently wearing. They are two
  /// different facts and the gap between them is the whole state machine: the
  /// widget is built once with whatever the attribute said at construction, and
  /// only a later divergence is worth a changeTheme call.
  ///
  /// `theme` is state and `shownTheme` is a ref ON PURPOSE. Putting the theme
  /// in the widget effect's dependency array would tear the widget down and
  /// rebuild it on every toggle, which is the 17-second rebuild this component
  /// goes out of its way to avoid, and it would look fine on a warm local run.
  /// The construction path reads domTheme() directly instead, so it needs
  /// neither the state nor a dependency.
  const [theme, setTheme] = useState<ChartTheme>("dark");
  const shownThemeRef = useRef<ChartTheme>("dark");
  /// changeTheme() reaches through to the inner window, so calling it before
  /// the frame is up throws. Local `ready` inside the widget effect cannot be
  /// seen from the theme effect below, hence the ref.
  const chartReadyRef = useRef(false);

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

  /* --- 2. Theme -------------------------------------------------------- */
  // Watch the attribute, not storage. A storage listener does not fire in the
  // tab that made the write, so the toggle sitting in this same page would move
  // every other colour on screen and leave the chart behind. [data-theme] on
  // <html> is the one place every path ends up, so it is the only thing worth
  // observing.
  //
  // The first setTheme is not redundant with the initial state: the blocking
  // script in <head> has already stamped the attribute by the time this runs,
  // and the "dark" the state was created with is only the SSR-safe default.
  useEffect(() => {
    const root = document.documentElement;
    setTheme(domTheme());
    const observer = new MutationObserver(() => setTheme(domTheme()));
    observer.observe(root, {attributes: true, attributeFilter: ["data-theme"]});
    return () => observer.disconnect();
  }, []);

  // The only place a live theme swap is issued. It deliberately does nothing
  // when there is no widget or the frame is not up yet: in the first case the
  // widget has not been built and will read the attribute itself, and in the
  // second onChartReady reconciles, which is what covers a toggle during the
  // tens of seconds a cold mount can spend paginating history.
  useEffect(() => {
    if (!chartReadyRef.current) return;
    if (theme === shownThemeRef.current) return;
    swapChartTheme(widgetRef, shownThemeRef, theme);
  }, [theme]);

  /* --- 3. Script ------------------------------------------------------- */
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

  /* --- 4. Widget ------------------------------------------------------- */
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

    // Read STRAIGHT FROM THE DOM rather than from the `theme` state, so this
    // effect keeps its four real dependencies and does not gain a fifth that
    // would rebuild the widget on a toggle. It is also the value that is
    // correct at this instant: the state may still be one render behind the
    // attribute on the very first mount.
    const builtTheme = domTheme();
    const palette = readPalette(builtTheme);
    chartReadyRef.current = false;
    shownThemeRef.current = builtTheme;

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
      // The library's OWN theme, which is a separate thing from the overrides
      // below and cannot be skipped: overrides colour the plot, `theme` colours
      // the chrome the plot sits in — the header, the settings dialogs, the
      // context menus, the indicator picker. Setting one without the other
      // leaves half the widget in the wrong mode.
      //
      // Lowercase because that is what the library's ThemeName actually is
      // (d.ts:30248). This passed "Dark" until now and worked only by accident:
      // the wrapper lowercases the option before building the iframe URL, so
      // any string that was not "light" landed on dark. That accident does not
      // extend to changeTheme(), which looks the name up in a table.
      theme: builtTheme,
      // toolbar_bg is NOT set, and its absence is deliberate. The wrapper turns
      // it into a `toolbarbg` URL param, and the iframe answers by appending a
      // one-shot <style> reading
      //   body,.chart-controls-bar,#footer-chart-panel{background-color:#... !important}
      // at load. Baked, !important, and never revisited — there is no runtime
      // path to it, so a widget built in one theme would keep the other theme's
      // chrome bars for the rest of its life. CHROME_CSS does that job instead,
      // keyed on the data-theme the library maintains inside its own iframe, so
      // it re-evaluates on every changeTheme with nothing to re-inject.
      custom_css_url: CHROME_CSS,
      locale: "en",
      timezone: "Etc/UTC",
      // Construction-only like toolbar_bg, and unlike toolbar_bg that is fine:
      // the loading screen is gone before anyone can reach the toggle.
      loading_screen: {backgroundColor: palette.page, foregroundColor: palette.gold},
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
      // studyOverrides() for what was stock-themed before this existed.
      studies_overrides: studyOverrides(palette),
      overrides: chartOverrides(palette),
    });

    widgetRef.current = widget;

    widget.onChartReady(() => {
      ready = true;
      if (disposed) return;
      // The library restores its own layout after construction and can shadow
      // init-time overrides in the process, so the reference re-applies them
      // here. The init-time block has held in every render observed here, so
      // that re-apply is still not done unconditionally; this note is where to
      // start if a pane ever comes back slate grey. The fix is now one line
      // rather than a redesign: applyPalette(widget, shownThemeRef.current).
      chartReadyRef.current = true;
      // Reconcile. A cold mount can spend tens of seconds inside the datafeed
      // before this fires, which is more than long enough for someone to hit
      // the toggle; the theme effect saw chartReadyRef false and correctly did
      // nothing, so this is where that toggle actually lands.
      const current = domTheme();
      if (current !== shownThemeRef.current) {
        swapChartTheme(widgetRef, shownThemeRef, current);
      }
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
      // Cleared BEFORE remove(), because an in-flight changeTheme promise
      // checks widgetRef to decide whether it still has a widget to paint.
      chartReadyRef.current = false;
      widgetRef.current = null;
      try {
        widget.remove();
      } catch {
        // remove() throws when the inner iframe never came up. Nothing to do
        // about it and nothing to report: we are already unmounting.
      }
    };
    // `phase.kind` and `pricescale` are the real inputs. Rebuilding the widget
    // on anything else would tear down a working chart.
  }, [phase.kind, pricescale, scriptReady, token, symbol]);

  /* --- 5. Render ------------------------------------------------------- */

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
    // NO NOTICE. This used to print LIBRARY_PROVENANCE at the visitor, on the
    // reasoning that a blank box would send whoever hit it looking for a bug in
    // this file. That reasoning was right about a fresh checkout and wrong about
    // production, where it turns out to be the ONLY state: public/charting_library
    // is gitignored, `railway up` honours .gitignore, so the library has never
    // been uploaded and /charting_library/charting_library.js is a 404 on the
    // deployed site. Every visitor to an Arc token page was reading a paragraph
    // about a git checkout.
    //
    // The fallback is not a degraded chart either, which is what makes silence
    // honest rather than convenient: PriceSeriesChart replays the pool's own
    // Swap logs, so every point is a price that actually printed, with exact
    // timestamps and a scrubbable readout. Falling back to it costs the visitor
    // nothing they can name. The provenance is still recorded above, for the
    // developer who wonders where the library went.
    return <PriceSeriesChart points={points} symbol={symbol} explorerUrl={explorerUrl} />;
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
      <p className="mt-3 text-[11px] leading-relaxed text-muted">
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
              className="text-gold transition-colors hover:text-gold-hi focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi"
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
