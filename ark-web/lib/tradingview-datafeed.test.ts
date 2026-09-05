/// Tests for the TradingView datafeed: the shaping pipeline, the capped-route
/// walk, and the failure semantics, all against a stubbed /api/candles.
///
/// Run with `npm test` (node:test through tsx, the same runner the rest of
/// ark-web uses). No network and no library: `fetch` is replaced per test, and
/// nothing here loads charting_library, so these stay fast and run in CI.
///
/// TWO OF THESE GUARD BUGS THAT SHIPPED AND WERE INVISIBLE, both of which cost
/// the whole chart while leaving the console silent, and both of which would
/// come back unnoticed without a test:
///
///   - getServerTime must exist whenever `supports_time: true` is advertised.
///     Without it the library never anchors its time scale: bars arrive, are
///     counted, and land nowhere, and exportData throws "time scale points
///     range is null" behind an empty plot.
///   - onError from getBars is fatal TO THE SYMBOL, not to the request.
///     TradingView drops the bars it already holds and renders "Symbol Error".
///     So a failure while paginating backwards must never reach onError, or one
///     slow response destroys a chart that was already drawn.
import assert from "node:assert/strict";
import test from "node:test";

import {
  createArcDatafeed,
  fetchCandles,
  pricescaleFor,
  RES_TO_API,
  RES_TO_MS,
} from "./tradingview-datafeed";

type Payload = unknown;
let lastUrl = "";
function stub(payload: Payload, init?: {status?: number; html?: boolean; hang?: boolean}) {
  (globalThis as any).fetch = async (url: string, opts: any) => {
    lastUrl = url;
    if (init?.hang) {
      await new Promise((_r, rej) => {
        opts.signal.addEventListener("abort", () =>
          rej(new DOMException("aborted", "AbortError")),
        );
      });
    }
    const body = init?.html ? "<!DOCTYPE html><html>404</html>" : JSON.stringify(payload);
    return {
      ok: (init?.status ?? 200) < 400,
      status: init?.status ?? 200,
      text: async () => body,
    };
  };
}

const SYM = {pricescale: 1e12} as any;
const PP = (from: number, to: number, first: boolean) => ({
  from,
  to,
  countBack: 300,
  firstDataRequest: first,
});

test("resolution map is identity and matches the ms table", () => {
  for (const k of Object.keys(RES_TO_API)) {
    assert.equal(RES_TO_API[k], k);
    assert.ok(RES_TO_MS[k] > 0, `${k} has no bucket width`);
  }
});

test("query string is token/resolution/from/to in seconds", async () => {
  stub({bars: []});
  await fetchCandles({token: "0xabc", resolution: "15", fromSec: 1000, toSec: 2000});
  assert.ok(lastUrl.includes("token=0xabc"), lastUrl);
  assert.ok(lastUrl.includes("resolution=15"), lastUrl);
  assert.ok(lastUrl.includes("from=1000"), lastUrl);
  assert.ok(lastUrl.includes("to=2000"), lastUrl);
});

test("reads the route's real short-name millisecond shape", async () => {
  // Exactly what app/api/candles/route.ts returns.
  stub({
    bars: [
      {t: 1_787_000_000_000, o: 1e-9, h: 2e-9, l: 1e-9, c: 2e-9, v: 12.5, vt: 3, n: 2},
      {t: 1_787_000_900_000, o: 2e-9, h: 3e-9, l: 2e-9, c: 3e-9, v: 4, vt: 1, n: 1},
    ],
    noData: false,
  });
  const got = await fetchCandles({token: "0x1", resolution: "15", fromSec: 1, toSec: 2});
  assert.ok(got.ok);
  assert.equal(got.candles.length, 2);
  // Already ms, must NOT be multiplied again.
  assert.equal(got.candles[0].time, 1_787_000_000_000);
  assert.equal(got.candles[0].close, 2e-9);
  assert.equal(got.candles[0].volume, 12.5);
});

test("reads the briefed long-name second shape identically", async () => {
  stub({
    candles: [
      {time: 1_787_000_000, open: 1e-9, high: 2e-9, low: 1e-9, close: 2e-9, volume: 12.5},
    ],
  });
  const got = await fetchCandles({token: "0x1", resolution: "15", fromSec: 1, toSec: 2});
  assert.ok(got.ok);
  assert.equal(got.candles[0].time, 1_787_000_000_000, "seconds must be scaled to ms");
});

test("bare array envelope also reads", async () => {
  stub([{t: 1_787_000_000_000, o: 1, h: 1, l: 1, c: 1, v: 0}]);
  const got = await fetchCandles({token: "0x1", resolution: "15", fromSec: 1, toSec: 2});
  assert.ok(got.ok);
  assert.equal(got.candles.length, 1);
});

test("an HTML body is a failure, never an empty chart", async () => {
  stub(null, {status: 404, html: true});
  const got = await fetchCandles({token: "0x1", resolution: "15", fromSec: 1, toSec: 2});
  assert.equal(got.ok, false);
  assert.ok(!got.ok && /HTTP 404/.test(got.reason), got.ok ? "" : got.reason);
});

test("the route's own error sentence is surfaced, not the status code", async () => {
  stub({error: "Arc RPC failed while reading swaps: block range extends beyond head"}, {
    status: 502,
  });
  const got = await fetchCandles({token: "0x1", resolution: "15", fromSec: 1, toSec: 2});
  assert.equal(got.ok, false);
  assert.ok(!got.ok && got.reason.startsWith("Arc RPC failed"), got.ok ? "" : got.reason);
});

test("a hanging route ends as an unreachable, not as an empty result", async () => {
  stub(null, {hang: true});
  const got = await fetchCandles({
    token: "0x1",
    resolution: "15",
    fromSec: 1,
    toSec: 2,
    timeoutMs: 60,
  });
  assert.equal(got.ok, false);
  assert.ok(!got.ok && /did not answer/.test(got.reason), got.ok ? "" : got.reason);
});

test("pricescale opens the axis wide enough for a 1e-9 price", () => {
  const scale = pricescaleFor([
    {time: 1, open: 1e-9, high: 2e-9, low: 1e-9, close: 2e-9, volume: 0},
  ]);
  // 1e-9 needs at least nine places to be non-zero at all, and this asks for
  // four significant figures on top of that, capped at twelve.
  assert.equal(scale, 1e12);
  // Two candles a thousandth apart must land on DIFFERENT displayed values,
  // which is the whole point of deriving the scale.
  assert.notEqual(Math.round(1.0e-9 * scale), Math.round(1.001e-9 * scale));
  // The library's ordinary default would have collapsed both to zero.
  assert.equal(Math.round(1.0e-9 * 1e8), Math.round(1.001e-9 * 1e8));
});

test("pricescale falls back cleanly with no candles", () => {
  assert.equal(pricescaleFor([]), 1e8);
});

function feed() {
  return createArcDatafeed({token: "0x1", symbol: "ARK", pricescale: 1e12});
}

test("onReady and resolveSymbol fire asynchronously", async () => {
  const df = feed();
  let sync = true;
  let cfg: any = null;
  df.onReady((c) => {
    cfg = c;
    assert.equal(sync, false, "onReady fired synchronously, which hangs onChartReady");
  });
  sync = false;
  await new Promise((r) => setTimeout(r, 5));
  assert.ok(cfg);
  assert.deepEqual(cfg.supported_resolutions, ["1", "5", "15", "60", "240", "1D"]);

  let info: any = null;
  let sync2 = true;
  df.resolveSymbol(
    "0x1",
    (i) => {
      info = i;
      assert.equal(sync2, false, "resolveSymbol fired synchronously");
    },
    () => {},
  );
  sync2 = false;
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(info.pricescale, 1e12);
  assert.equal(info.has_empty_bars, false, "true would paper over the gaps on a sparse token");
  assert.equal(info.session, "24x7");
});

test("getBars aligns, sorts, dedupes and carries continuity across a gap", async () => {
  const R = 900_000; // 15m
  const base = Math.floor(1_787_000_000_000 / 900_000) * 900_000; // on a 15m boundary
  stub({
    bars: [
      // Deliberately out of order, one misaligned by 37s, one duplicate bucket.
      {t: base + R + 37_000, o: 5, h: 6, l: 5, c: 6, v: 1},
      {t: base, o: 1, h: 2, l: 1, c: 2, v: 1},
      {t: base + R, o: 9, h: 9, l: 9, c: 9, v: 1},
      // A three-bucket hole, then a bar opening far from the previous close.
      {t: base + 4 * R, o: 100, h: 120, l: 90, c: 110, v: 1},
    ],
    noData: false,
  });
  let bars: any[] = [];
  let meta: any = null;
  await feed().getBars(SYM, "15", PP(base / 1000 - 10_000, base / 1000 + 10_000, true), (b, m) => {
    bars = b;
    meta = m;
  }, (e) => assert.fail(e));

  assert.equal(bars.length, 3, "the duplicate bucket must collapse");
  assert.deepEqual(bars.map((b) => b.time), [base, base + R, base + 4 * R]);
  for (const b of bars) assert.equal(b.time % R, 0, "every bar must sit on a bucket boundary");
  assert.equal(bars[1].open, bars[0].close, "continuity: open follows the previous close");
  assert.equal(bars[2].open, bars[1].close, "continuity must hold ACROSS the empty buckets too");
  assert.ok(bars[2].high >= bars[2].open && bars[2].low <= bars[2].open,
    "widening the open must not push it outside the bar");
  assert.equal(meta.noData, false);
});

test("a zero or non-finite price is dropped, not floored onto the axis", async () => {
  stub({bars: [
    {t: 1_787_000_000_000, o: 0, h: 0, l: 0, c: 0, v: 1},
    {t: 1_787_000_900_000, o: 1, h: 1, l: 1, c: 1, v: 1},
    {t: 1_787_001_800_000, o: "x", h: 1, l: 1, c: 1, v: 1},
  ]});
  let bars: any[] = [];
  await feed().getBars(SYM, "15", PP(0, 1_787_003_000, true), (b) => {bars = b;}, () => {});
  assert.equal(bars.length, 1);
  assert.equal(bars[0].close, 1);
});

test("an empty answer terminates pagination even when the route says more exists", async () => {
  // The route sets noData only at pool genesis. But a zero-bar answer leaves
  // TradingView's cursor where it was, so the next request would be identical.
  stub({bars: [], noData: false});
  let meta: any = null;
  await feed().getBars(SYM, "15", PP(0, 1_787_000_000, false), (_b, m) => {meta = m;}, () => {});
  assert.equal(meta.noData, true, "an empty answer must stop the loop or it spins forever");
});

test("the route's genesis terminator is forwarded", async () => {
  stub({bars: [{t: 1_787_000_000_000, o: 1, h: 1, l: 1, c: 1, v: 0}], noData: true});
  let meta: any = null;
  await feed().getBars(SYM, "15", PP(0, 1_787_100_000, false), (_b, m) => {meta = m;}, () => {});
  assert.equal(meta.noData, true, "noData must survive even with bars present");
});

test("pagination drops bars newer than the cursor", async () => {
  const base = Math.floor(1_787_000_000_000 / 900_000) * 900_000; // on a 15m boundary
  stub({bars: [
    {t: base - 900_000, o: 1, h: 1, l: 1, c: 1, v: 0},
    {t: base + 900_000, o: 2, h: 2, l: 2, c: 2, v: 0},
  ]});
  let bars: any[] = [];
  await feed().getBars(SYM, "15", PP(0, base / 1000, false), (b) => {bars = b;}, () => {});
  assert.equal(bars.length, 1);
  assert.equal(bars[0].time, base - 900_000);
});

test("a first request keeps everything, countBack is a floor not a cap", async () => {
  const base = Math.floor(1_787_000_000_000 / 900_000) * 900_000; // on a 15m boundary
  const bars = Array.from({length: 500}, (_v, i) => ({
    t: base + i * 900_000, o: 1, h: 1, l: 1, c: 1, v: 0,
  }));
  stub({bars});
  let out: any[] = [];
  await feed().getBars(SYM, "15", PP(0, (base + 500 * 900_000) / 1000, true), (b) => {out = b;}, () => {});
  assert.equal(out.length, 500, "slicing to countBack causes a second round trip and a visible stutter");
});

test("a failed fetch reaches onError, never onResult with an empty set", async () => {
  stub({error: "Arc RPC unavailable: connect ECONNREFUSED"}, {status: 502});
  let errored: string | null = null;
  let resulted = false;
  await feed().getBars(SYM, "15", PP(0, 1, true), () => {resulted = true;}, (e) => {errored = e;});
  assert.equal(resulted, false, "a broken route must not be reported as a token with no trades");
  assert.ok(errored && /Arc RPC unavailable/.test(errored));
});

test("an unsupported resolution is refused rather than silently reinterpreted", async () => {
  let errored: string | null = null;
  await feed().getBars(SYM, "1S", PP(0, 1, true), () => assert.fail("should not resolve"), (e) => {errored = e;});
  assert.ok(errored && /Unsupported resolution 1S/.test(errored));
});

/* --- the capped route ------------------------------------------------- */

// Serve one chunk per call, walking back the way the real route does: each
// answer covers ~30h and reports `capped` with the exact edge it reached.
function chunked(chunks: Array<{bars: any[]; coveredFrom: number; noData?: boolean}>) {
  let i = 0;
  const asked: number[] = [];
  (globalThis as any).fetch = async (url: string) => {
    asked.push(Number(new URL("http://x" + url).searchParams.get("to")));
    const c = chunks[Math.min(i++, chunks.length - 1)];
    return {
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({bars: c.bars, noData: c.noData ?? false, capped: true, coveredFrom: c.coveredFrom}),
    };
  };
  return {asked, calls: () => i};
}

test("a capped chunk WITH bars is handed straight to TradingView, not walked", async () => {
  const base = Math.floor(1_787_000_000_000 / 900_000) * 900_000;
  const t = chunked([
    {bars: [{t: base, o: 1, h: 1, l: 1, c: 1, v: 0}], coveredFrom: base / 1000 - 108_000},
  ]);
  let bars: any[] = [];
  let meta: any = null;
  await feed().getBars(SYM, "15", PP(base / 1000 - 604_800, base / 1000, true), (b, m) => {bars = b; meta = m;}, () => {});
  assert.equal(t.calls(), 1, "TradingView paginates from the oldest bar itself");
  assert.equal(bars.length, 1);
  assert.equal(meta.noData, false, "a short range must NEVER be reported as noData");
});

test("an EMPTY capped chunk is walked back until bars are found", async () => {
  const base = Math.floor(1_787_000_000_000 / 900_000) * 900_000;
  const sec = base / 1000;
  const CH = 108_000; // ~30h, the route's page budget
  const t = chunked([
    {bars: [], coveredFrom: sec - CH},
    {bars: [], coveredFrom: sec - 2 * CH},
    {bars: [{t: base - 3 * CH * 1000, o: 2, h: 2, l: 2, c: 2, v: 0}], coveredFrom: sec - 3 * CH},
  ]);
  let bars: any[] = [];
  let meta: any = null;
  await feed().getBars(SYM, "15", PP(sec - 604_800, sec, true), (b, m) => {bars = b; meta = m;}, () => {});
  assert.equal(t.calls(), 3, "the empty chunks must be walked, TradingView cannot advance past them");
  // Each hop must start just before the previous chunk's real covered edge.
  assert.deepEqual(t.asked, [sec, sec - CH - 1, sec - 2 * CH - 1]);
  assert.equal(bars.length, 1);
  assert.equal(meta.noData, false);
});

test("the walk stops at genesis rather than burning its whole budget", async () => {
  const sec = 1_787_000_000;
  const t = chunked([
    {bars: [], coveredFrom: sec - 108_000},
    {bars: [], coveredFrom: sec - 216_000, noData: true},
    {bars: [], coveredFrom: sec - 324_000},
  ]);
  let meta: any = null;
  await feed().getBars(SYM, "15", PP(sec - 604_800, sec, true), (_b, m) => {meta = m;}, () => {});
  assert.equal(t.calls(), 2, "noData means the pool's first block, so stop");
  assert.equal(meta.noData, true);
});

test("the walk stops once it has covered the window that was asked for", async () => {
  const sec = 1_787_000_000;
  const t = chunked([{bars: [], coveredFrom: sec - 7200}]);
  let meta: any = null;
  // Asking for only the last hour: the chunk already read further back than
  // that, so the requested window genuinely has no trades.
  await feed().getBars(SYM, "15", PP(sec - 3600, sec, true), (_b, m) => {meta = m;}, () => {});
  assert.equal(t.calls(), 1);
  assert.equal(meta.noData, true);
});

test("the walk is bounded and does not spin on a route that never advances", async () => {
  const sec = 1_787_000_000;
  // A route reporting a covered edge NEWER than the cursor it was handed: no
  // progress is possible, and this must not become an infinite loop.
  const t = chunked([{bars: [], coveredFrom: sec + 10_000}]);
  let meta: any = null;
  await feed().getBars(SYM, "15", PP(sec - 604_800, sec, true), (_b, m) => {meta = m;}, () => {});
  assert.equal(t.calls(), 1);
  assert.equal(meta.noData, true);
});

test("the hop budget is finite on an endlessly empty capped route", async () => {
  const sec = 1_787_000_000;
  let i = 0;
  const asked: number[] = [];
  (globalThis as any).fetch = async (url: string) => {
    asked.push(Number(new URL("http://x" + url).searchParams.get("to")));
    const to = asked[asked.length - 1];
    i++;
    return {ok: true, status: 200, text: async () =>
      JSON.stringify({bars: [], noData: false, capped: true, coveredFrom: to - 108_000})};
  };
  let meta: any = null;
  // `from` far enough back that the budget, not the window, is the limit.
  await feed().getBars(SYM, "15", PP(sec - 100 * 108_000, sec, true), (_b, m) => {meta = m;}, () => {});
  assert.equal(i, 5, "one initial request plus MAX_EMPTY_CHUNK_HOPS of walking");
  assert.equal(meta.noData, true, "an empty answer still has to terminate or TradingView spins");
});

/* --- a failing route must not cost the whole symbol -------------------- */

// TradingView treats onError from getBars as fatal to the SYMBOL: it drops the
// bars it already holds and renders "Symbol Error" over an empty plot. These
// pin the rule that only a first request with nothing to show may do that.

function failing() {
  (globalThis as any).fetch = async () => {
    throw new Error("boom");
  };
}

test("a FIRST request that fails reaches onError, and tells the component", async () => {
  failing();
  let errored: string | null = null;
  let fatal: string | null = null;
  let resulted = false;
  const df = createArcDatafeed({
    token: "0x1",
    symbol: "ARK",
    pricescale: 1e12,
    onHistoryFailed: (r) => {fatal = r;},
  });
  await df.getBars(SYM, "15", PP(1_787_000_000 - 3600, 1_787_000_000, true), () => {resulted = true;}, (e) => {errored = e;});
  assert.ok(errored, "nothing to show, so the error is the honest answer");
  assert.ok(fatal, "and the component must be told, or the visitor is stranded on Symbol Error");
  assert.equal(resulted, false);
});

test("a PAGINATION failure never calls onError, because that discards the drawn chart", async () => {
  failing();
  let errored: string | null = null;
  let fatal: string | null = null;
  let meta: any = null;
  const df = createArcDatafeed({
    token: "0x1",
    symbol: "ARK",
    pricescale: 1e12,
    onHistoryFailed: (r) => {fatal = r;},
  });
  // firstDataRequest false: bars are already on screen from an earlier call.
  await df.getBars(SYM, "15", PP(1_787_000_000 - 3600, 1_787_000_000, false), (_b, m) => {meta = m;}, (e) => {errored = e;});
  assert.equal(errored, null, "failing the symbol would throw away bars that are fine");
  assert.equal(fatal, null, "and it is not fatal: the chart on screen stays");
  assert.deepEqual(meta, {noData: true}, "it just stops the backward walk");
});

test("a first request whose walk dies with nothing collected falls back honestly", async () => {
  // The walk only continues while chunks come back EMPTY, so within one getBars
  // there are never bars in hand when a later hop fails. That makes this the
  // no-bars case, and reporting it is right: there is no chart to protect, and
  // the component's swap-replay fallback says more than a blank frame would.
  const base = Math.floor(1_787_000_000_000 / 900_000) * 900_000;
  const sec = base / 1000;
  let n = 0;
  (globalThis as any).fetch = async () => {
    n++;
    if (n === 1) {
      return {ok: true, status: 200, text: async () =>
        JSON.stringify({bars: [], noData: false, capped: true, coveredFrom: sec - 108_000})};
    }
    throw new Error("route died mid-walk");
  };
  let errored: string | null = null;
  let fatal: string | null = null;
  const df = createArcDatafeed({
    token: "0x1", symbol: "ARK", pricescale: 1e12,
    onHistoryFailed: (r) => {fatal = r;},
  });
  await df.getBars(SYM, "15", PP(sec - 604_800, sec, true), () => {}, (e) => {errored = e;});
  assert.equal(n, 2);
  assert.ok(errored, "nothing was collected, so there is nothing to preserve");
  assert.ok(fatal, "and the component takes over rather than leaving Symbol Error up");
});

/* --- the contract with the library itself ------------------------------ */

test("getServerTime exists and answers in SECONDS whenever supports_time is on", async () => {
  const df = feed();
  const config: any = await new Promise((r) => df.onReady(r));
  // If this ever advertises supports_time without the method below, the
  // library waits forever on an unanchored time scale and the plot stays empty
  // with no error anywhere. The two must move together.
  if (config.supports_time) {
    assert.equal(typeof df.getServerTime, "function", "supports_time:true obliges getServerTime");
  }
  const t: number = await new Promise((r) => df.getServerTime(r));
  assert.equal(Number.isInteger(t), true, "unix SECONDS, not milliseconds");
  const drift = Math.abs(t - Math.floor(Date.now() / 1000));
  assert.ok(drift < 5, `server time should sit at now, drifted ${drift}s`);
  // The commonest way to get this wrong is to hand over Bar.time's unit.
  assert.ok(t < 1e11, "milliseconds here would put the chart in the year 55000");
});

test("resolveSymbol advertises 24x7 and UTC, so no bar is dropped as out-of-session", async () => {
  const info: any = await new Promise((r) => feed().resolveSymbol("ARK", r, () => {}));
  // A non-24x7 session silently discards every bar outside trading hours,
  // which on a chain that never closes means most of them.
  assert.equal(info.session, "24x7");
  assert.equal(info.timezone, "Etc/UTC");
  assert.equal(info.has_empty_bars, false, "quiet buckets must stay gaps, not flat fill");
  assert.ok(Number.isInteger(info.pricescale) && info.pricescale > 0);
});
