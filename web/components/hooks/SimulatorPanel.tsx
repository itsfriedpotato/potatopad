"use client";

import { useCallback, useMemo, useState } from "react";
import { MAX_FEE_PIPS, pipsToPct, validate, type Graph } from "@/lib/hooks/graph";
import {
  DEFAULT_SCENARIO,
  runScenario,
  type ScenarioConfig,
  type ScenarioResult,
  type SwapOutcome,
} from "@/lib/hooks/scenario";

/**
 * The test drive: run a made-up day of trading through this graph and report
 * what it actually did to people.
 *
 * `FeePreview` sweeps one input at a time, which answers "what is the shape".
 * This answers the different and more useful question: over a whole run, how
 * much got charged, how many trades were stopped, and where did the money go.
 *
 * Two rules this panel exists to keep:
 *
 *   · LP FEES AND HOOK CHARGES ARE NEVER ADDED TOGETHER. The swap fee is pool
 *     revenue paid to liquidity providers. A cut is taken out of the trade
 *     itself, on top of that fee, and sent somewhere else entirely. One combined
 *     "total extracted" number would flatter a graph that skims and would
 *     misdescribe one that does not.
 *   · A RESULT IS A RECORD, NOT A CLAIM. `HookCanvas` clears its compile verdict
 *     whenever the canvas changes, because a stale tick would be a lie about the
 *     graph on screen. A finished run is different: it is a record of something
 *     that happened, and blanking it because someone nudged a field elsewhere
 *     destroys what they were reading. So it stays, clearly labelled as stale.
 */

const W = 600;
const H = 120;

/**
 * One bar per trade until there are too many to see, then buckets.
 *
 * Below this the bars are still at least half a pixel wide at the rendered size,
 * which is the point where sub-pixel bars start dropping out entirely and the
 * chart quietly stops showing some trades.
 */
const MAX_BARS = 300;

/**
 * Ceiling on the modelled trade count. The run is synchronous, so an absent-
 * minded extra zero in that field would lock the tab up rather than error.
 */
const MAX_SWAPS = 2_000;

// SVG `fill` cannot take a Tailwind class, and the legend keys below the chart
// cannot take a hex, so both read these. They used to be set independently and
// had already drifted: the legend swatch for a charged fee was a different blue
// from the bars it was labelling.
const FEE_FILL = "#2F578C"; // validator-blue
const BLOCKED_FILL = "#702718"; // burnt-block
const GUIDE_STROKE = "#41464C"; // gray-700

/* ─────────────────────────────────────────────────────────────── formatting ── */

/**
 * Milli-ETH to a plain ETH string, by integer maths only.
 *
 * Milli-ETH is the smallest unit the model carries, so three decimals is the
 * entire truth rather than a rounding of it. Trailing zeros come off so a round
 * number reads as "12" and not "12.000".
 */
function fmtEth(milli: bigint): string {
  const neg = milli < 0n;
  const abs = neg ? -milli : milli;
  const frac = (abs % 1000n).toString().padStart(3, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${(abs / 1000n).toLocaleString("en-US")}${frac ? `.${frac}` : ""}`;
}

const trimNum = (n: number) => String(Number(n.toFixed(2)));

/** Seconds in the largest unit that still reads as a round-ish number. */
function fmtDuration(seconds: number): string {
  if (seconds < 90) return `${Math.max(0, Math.round(seconds))} seconds`;
  const mins = seconds / 60;
  if (mins < 90) return `${trimNum(mins)} minutes`;
  const hours = mins / 60;
  if (hours < 48) return `${trimNum(hours)} hours`;
  return `${trimNum(hours / 24)} days`;
}

/**
 * Pips to a percentage. 10,000 pips is 1%.
 *
 * Guarded because these numbers cross a module boundary: an average over zero
 * executed trades is a plausible way for the runner to hand back a NaN, and
 * "NaN%" printed in a headline tile is worse than admitting there is no answer.
 */
const fmtPct = (pips: number) => (Number.isFinite(pips) ? `${pipsToPct(pips).toFixed(2)}%` : "—");

const finite = (n: number) => (Number.isFinite(n) ? n : 0);

/* ───────────────────────────────────────────────────────────────── the form ── */

/**
 * The fields hold EXACTLY what was typed, and are parsed once when the button is
 * pressed. Same reasoning as `parseLiteral` in flow.ts: converting on every
 * keystroke round-trips the value and fights the person mid-edit, so a half
 * typed "1." stops being editable.
 */
interface FormState {
  volumeEth: string;
  swapCount: string;
  minutes: string;
  sellPct: string;
  wallets: string;
  seed: string;
}

const INITIAL_FORM: FormState = {
  volumeEth: fmtEth(DEFAULT_SCENARIO.totalVolumeMilli),
  swapCount: String(DEFAULT_SCENARIO.swapCount),
  // Minutes, not hours: the default run is a 60 second launch burst, and a field
  // that opens reading "0.02" is a field nobody can tell is correct.
  minutes: trimNum(DEFAULT_SCENARIO.durationSeconds / 60),
  sellPct: String(Math.round(DEFAULT_SCENARIO.sellRatio * 100)),
  wallets: String(DEFAULT_SCENARIO.walletCount),
  seed: String(DEFAULT_SCENARIO.seed),
};

const num = (raw: string, fallback: number): number => {
  // Group separators are stripped rather than rejected. People type "1,000", and
  // the volume field is seeded from `fmtEth`, which groups: reading that back as
  // nothing would silently run an empty scenario on first press.
  const cleaned = raw.replace(/[\s,]/g, "");
  const n = Number(cleaned);
  return cleaned !== "" && Number.isFinite(n) ? n : fallback;
};

const clamp = (n: number, lo: number, hi: number) => (n < lo ? lo : n > hi ? hi : n);

/**
 * Form to config. Every field is clamped to something the runner can survive:
 * it belongs to another module, and a wallet count of zero or a swap count of a
 * million is the kind of input that turns into a divide by zero or a frozen tab
 * somewhere out of sight.
 */
function toConfig(form: FormState): ScenarioConfig {
  const eth = clamp(num(form.volumeEth, 0), 0, 1_000_000_000);
  return {
    // The field is in ETH because that is what people think in. The model counts
    // milli-ETH, so the conversion happens once, here.
    //
    // NAME MISMATCH, ON PURPOSE: the shared spec for this module called the field
    // `totalVolumeMilliEth`; scenario.ts shipped it as `totalVolumeMilli`. This
    // follows the module that exists rather than the spec that does not, so if
    // the two are reconciled later, this line and two others move together.
    totalVolumeMilli: BigInt(Math.round(eth * 1000)),
    swapCount: Math.round(clamp(num(form.swapCount, 1), 1, MAX_SWAPS)),
    durationSeconds: Math.round(clamp(num(form.minutes, 1) * 60, 1, 60 * 60 * 24 * 3650)),
    sellRatio: clamp(num(form.sellPct, 0), 0, 100) / 100,
    walletCount: Math.round(clamp(num(form.wallets, 1), 1, 100_000)),
    seed: Math.trunc(clamp(num(form.seed, 1), 0, Number.MAX_SAFE_INTEGER)),
  };
}

/* ──────────────────────────────────────────────────────────────── the panel ── */

type RunState =
  | { kind: "ok"; result: ScenarioResult; sig: string }
  | { kind: "error"; message: string; sig: string };

export function SimulatorPanel({ graph }: { graph: Graph | null }) {
  const [form, setForm] = useState<FormState>(INITIAL_FORM);
  const [run, setRun] = useState<RunState | null>(null);

  /**
   * Identity of the thing that was run, so a result can say whether it still
   * describes what is on screen. A plain `JSON.stringify(graph)` throws on the
   * bigint literals, hence the replacer.
   */
  const graphSig = useMemo(
    () => (graph ? JSON.stringify(graph, (_k, v) => (typeof v === "bigint" ? v.toString() : v)) : ""),
    [graph],
  );
  const sigOf = useCallback((f: FormState) => `${graphSig}|${JSON.stringify(f)}`, [graphSig]);
  const stale = run !== null && run.sig !== sigOf(form);

  /**
   * Why the button is off, in one sentence, or null when it is on.
   *
   * `validate` rather than `compile`: this panel needs to know whether the graph
   * can be run, not whether it can go on chain, and the compile verdict belongs
   * to the parent. Two components each holding their own opinion of "compiled"
   * is how a panel ends up saying ready while the badge beside it says no.
   */
  const notReady = useMemo(() => {
    if (!graph) return "There is no working graph yet. Wire one up on the canvas and this turns on.";
    const v = validate(graph);
    return v.ok ? null : v.errors[0];
  }, [graph]);

  const runWith = useCallback(
    (f: FormState) => {
      if (!graph) return;
      const sig = sigOf(f);
      try {
        setRun({ kind: "ok", result: runScenario(graph, toConfig(f)), sig });
      } catch (e) {
        // The runner lives in another module. A throw here should read as a
        // message rather than take the editor down with it.
        setRun({ kind: "error", message: e instanceof Error ? e.message : String(e), sig });
      }
    },
    [graph, sigOf],
  );

  /**
   * A different run, still reproducible. Nothing in this panel touches
   * Math.random: the seed is the only source of variation and it is on screen,
   * so any run can be reproduced by typing its number back in.
   */
  const bumpSeed = useCallback(() => {
    const next: FormState = { ...form, seed: String((Number(form.seed) || 0) + 1) };
    setForm(next);
    if (run) runWith(next);
  }, [form, run, runWith]);

  const set = (key: keyof FormState) => (value: string) => setForm((f) => ({ ...f, [key]: value }));

  return (
    <div className="card-level-1 rounded-xl p-3">
      <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-[#41464C]">Test drive</span>
        <span className="text-[10px] text-[#41464C]">a pretend run, trade by trade</span>
      </div>

      <div className="grid grid-cols-[repeat(auto-fit,minmax(92px,1fr))] gap-2">
        <Field label="Volume traded" suffix="ETH" value={form.volumeEth} onChange={set("volumeEth")} />
        <Field label="How many trades" value={form.swapCount} onChange={set("swapCount")} />
        <Field label="Spread over" suffix="mins" value={form.minutes} onChange={set("minutes")} />
        <Field label="Share that sell" suffix="%" value={form.sellPct} onChange={set("sellPct")} />
        <Field label="Wallets trading" value={form.wallets} onChange={set("wallets")} />
        <Field label="Seed" value={form.seed} onChange={set("seed")} />
      </div>

      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <p className="text-[10px] leading-snug text-[#41464C]">The same inputs always give the same run.</p>
        <button
          onClick={bumpSeed}
          className="card rounded-md px-2 py-1 text-[10px] font-semibold text-[#41464C] transition-colors hover:text-[#1B3158]"
        >
          Different luck
        </button>
      </div>

      <button
        onClick={() => runWith(form)}
        disabled={notReady !== null}
        title={notReady ?? undefined}
        className={`mt-2.5 w-full rounded-lg px-3 py-2 text-[12px] font-bold transition-colors ${
          notReady !== null
            ? "cursor-not-allowed card text-[#41464C]"
            : "bg-[#664C88] text-[#FFFFFF] hover:bg-[#4F3A6B]"
        }`}
      >
        {run ? "Run it again" : "Run simulation"}
      </button>

      {notReady !== null && <p className="mt-2 text-[11px] leading-snug text-[#41464C]">{notReady}</p>}

      {run === null && notReady === null && (
        <div className="mt-2.5 rounded-lg border border-dashed border-[#D5E0E7] px-3 py-4 text-center">
          <p className="text-[11px] font-semibold text-[#41464C]">Nothing has been run yet</p>
          <p className="mt-1 text-[11px] leading-relaxed text-[#41464C]">
            Press the button and the numbers appear here. Until then there is nothing to show, so nothing is shown.
          </p>
        </div>
      )}

      {stale && (
        <div className="mt-2.5 rounded-lg border border-[#D5E0E7] border-l-2 border-l-attention bg-[#FFFFFF] p-2.5">
          <p className="text-[11px] leading-snug text-[#1B3158]">
            These numbers came from an earlier run. Something has changed since. Run it again to see what happens now.
          </p>
        </div>
      )}

      {run?.kind === "error" && (
        <div className="mt-2.5 rounded-lg border border-[#D5E0E7] border-l-2 border-l-notable bg-[#FFFFFF] p-2.5">
          <p className="text-[11px] font-bold uppercase tracking-wide text-notable">That run did not finish</p>
          <p className="mt-1 text-[11px] leading-snug text-[#41464C]">{run.message}</p>
        </div>
      )}

      {/*
        A stale run is NOT dimmed. On the old near-black panel, fading the
        results to 60% still left them around 5:1; on white the same fade drops
        body text to 3.2:1 and the tile figures to 3.8:1, so the moment a run
        went stale every number in it became unreadable. The notice directly
        above says it in words, which is where the meaning belonged anyway.
      */}
      {run?.kind === "ok" && <Results result={run.result} />}
    </div>
  );
}

/* ───────────────────────────────────────────────────────────────── results ── */

function Results({ result }: { result: ScenarioResult }) {
  const { totals, swaps, config, findings } = result;

  // Executed count is derived from the totals rather than counted off the swap
  // list, so the two headline tiles cannot disagree with each other.
  const executed = swaps.length - totals.blockedCount;
  const cutTotal = totals.hookChargesMilli;

  return (
    <>
      <p className="mt-2.5 text-[10px] leading-relaxed tabular-nums text-[#41464C]">
        {fmtEth(config.totalVolumeMilli)} ETH over {config.swapCount.toLocaleString()} trades in{" "}
        {fmtDuration(config.durationSeconds)}, {Math.round(config.sellRatio * 100)}% sells,{" "}
        {config.walletCount.toLocaleString()} wallets, seed {config.seed}
      </p>

      <div className="mt-2 grid grid-cols-[repeat(auto-fit,minmax(104px,1fr))] gap-1.5">
        <Tile label="Trades done" value={executed.toLocaleString()} foot={`of ${swaps.length.toLocaleString()} tried`} />
        <Tile
          label="Trades stopped"
          value={totals.blockedCount.toLocaleString()}
          tone={totals.blockedCount > 0 ? "text-notable" : undefined}
          foot={totals.blockedCount > 0 ? "these people kept their tokens and lost the gas" : "nobody was turned away"}
        />
        {/* The runner averages over EXECUTED swaps and reports zero when none
            got through. Printing "0.00%" there would read as free trading, which
            is the opposite of what happened, so that case says so instead. */}
        <Tile
          label="Average fee"
          value={executed === 0 ? "—" : fmtPct(totals.avgFeePips)}
          foot={
            executed === 0
              ? "nothing got through to charge"
              : `highest ${fmtPct(totals.maxFeePips)}${totals.maxFeePips >= MAX_FEE_PIPS ? ", the ceiling" : ""}`
          }
        />
        <Tile
          label="Fees to liquidity"
          value={fmtEth(totals.lpFeesMilli)}
          unit="ETH"
          tone="text-[#2F578C]"
          foot="the swap fee, paid to whoever supplies the pool"
        />
        <Tile
          label="Taken out of trades"
          value={fmtEth(cutTotal)}
          unit="ETH"
          tone={cutTotal > 0n ? "text-notable" : undefined}
          foot={cutTotal > 0n ? "skimmed by the graph, on top of the fee" : "the graph skimmed nothing"}
        />
      </div>

      {/* Said out loud because the two figures look addable and are not. */}
      <p className="mt-1.5 text-[10px] leading-snug text-[#41464C]">
        Those last two are never added together. The fee is what the pool charges, and it goes to the people supplying
        liquidity. A cut comes out of the trade itself, on top of that fee, and goes wherever the graph sends it.
      </p>

      {cutTotal > 0n && (
        <div className="mt-2 grid grid-cols-[repeat(auto-fit,minmax(88px,1fr))] gap-1.5">
          <Tile small label="To the treasury" value={fmtEth(totals.byDest.treasuryMilli)} unit="ETH" />
          <Tile small label="Burned" value={fmtEth(totals.byDest.burnMilli)} unit="ETH" />
          <Tile small label="To holders" value={fmtEth(totals.byDest.holdersMilli)} unit="ETH" />
        </div>
      )}

      <dl className="mt-2 grid grid-cols-[repeat(auto-fit,minmax(132px,1fr))] gap-x-3 gap-y-0.5">
        <Row k="Volume that went through" v={`${fmtEth(totals.volumeMilli)} ETH`} />
        <Row k="Volume attempted" v={`${fmtEth(totals.attemptedVolumeMilli)} ETH`} />
        {totals.pointsAwarded > 0n && <Row k="Points handed out" v={totals.pointsAwarded.toLocaleString("en-US")} />}
      </dl>

      <FeeChart swaps={swaps} topPips={totals.maxFeePips} avgPips={totals.avgFeePips} />

      <div className="mt-3 border-t border-[#D5E0E7] pt-2">
        <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wide text-[#41464C]">What this run showed</p>
        {findings.length === 0 ? (
          <p className="text-[11px] leading-snug text-[#41464C]">Nothing stood out. This run was uneventful.</p>
        ) : (
          <ul className="space-y-1">
            {findings.map((f, i) => (
              <li key={i} className="flex gap-1.5 text-[11px] leading-snug text-[#41464C]">
                <span className="mt-[6px] h-1 w-1 shrink-0 rounded-full bg-[#41464C]" />
                <span>{f}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}

/* ─────────────────────────────────────────────────────────────────── chart ── */

interface Bar {
  /** Highest fee actually charged in this bar, in pips. */
  feePips: number;
  blocked: boolean;
  from: number;
  to: number;
}

/**
 * Trades to bars, bucketing once there are more trades than pixels.
 *
 * A bucket is drawn at the HIGHEST fee any of its executed trades paid and is
 * marked stopped if ANY of them was stopped. That over-reports both, which is
 * the direction to be wrong in: a fee spike hidden inside an average is the one
 * failure this chart exists to prevent. The caption below says so whenever
 * bucketing is on, because otherwise three stopped trades in two thousand would
 * paint the run redder than it was.
 */
function toBars(swaps: SwapOutcome[]): { bars: Bar[]; perBar: number } {
  const perBar = Math.max(1, Math.ceil(swaps.length / MAX_BARS));
  const bars: Bar[] = [];
  for (let i = 0; i < swaps.length; i += perBar) {
    const slice = swaps.slice(i, i + perBar);
    let feePips = 0;
    let blocked = false;
    for (const s of slice) {
      if (s.blocked) blocked = true;
      else if (s.feePips > feePips) feePips = s.feePips;
    }
    bars.push({ feePips, blocked, from: i, to: i + slice.length - 1 });
  }
  return { bars, perBar };
}

/**
 * Fee charged across the run.
 *
 * A stopped trade is drawn as a full-height red column rather than at its fee
 * height, because that fee was never paid: drawing it as a bar would put revenue
 * on the chart that nobody ever collected.
 *
 * Scaled to this run's own peak rather than to the fee ceiling, with the peak
 * printed above, so a graph that only ever charges 1% still shows its variation
 * instead of being a flat line at the bottom. `FeePreview` makes the opposite
 * choice on purpose: it is there to show headroom against the cap.
 */
function FeeChart({ swaps, topPips, avgPips }: { swaps: SwapOutcome[]; topPips: number; avgPips: number }) {
  const { bars, perBar } = useMemo(() => toBars(swaps), [swaps]);
  if (bars.length === 0) return null;

  const top = Math.max(finite(topPips), 1);
  const avg = finite(avgPips);
  const bw = W / bars.length;
  const gap = bw > 3 ? 1 : 0.15;
  const avgY = H - clamp(avg / top, 0, 1) * (H - 2);
  // The legend describes what is on the chart, not what could be. A red key
  // beside a run where nothing was stopped reads as a warning that is not there.
  const anyBlocked = bars.some((b) => b.blocked);
  const anyCharged = bars.some((b) => !b.blocked);

  return (
    <div className="mt-2.5">
      <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-2 text-[10px]">
        <span className="font-semibold uppercase tracking-wide text-[#41464C]">Fee on each trade</span>
        <span className="font-mono tabular-nums text-[#41464C]">
          {anyCharged ? `top of chart ${fmtPct(top)}` : "no trade got through"}
        </span>
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full"
        style={{ height: H }}
        role="img"
        aria-label={`Fee charged on each of ${swaps.length} trades, in order`}
      >
        {bars.map((b, i) => {
          const x = i * bw;
          const w = Math.max(0.6, bw - gap);
          const label =
            perBar === 1
              ? `Trade ${b.from + 1}`
              : `Trades ${(b.from + 1).toLocaleString()} to ${(b.to + 1).toLocaleString()}`;
          if (b.blocked) {
            return (
              <rect key={i} x={x} y={0} width={w} height={H} fill={BLOCKED_FILL} opacity={0.85}>
                <title>{`${label}: stopped by the graph`}</title>
              </rect>
            );
          }
          const h = Math.max(1, (b.feePips / top) * (H - 2));
          return (
            <rect
              key={i}
              x={x}
              y={H - h}
              width={w}
              height={h}
              rx={bw > 3 ? 1.5 : 0}
              fill={FEE_FILL}
              opacity={0.8 + 0.2 * (b.feePips / top)}
            >
              <title>{`${label}: ${fmtPct(b.feePips)}`}</title>
            </rect>
          );
        })}

        {avg > 0 && (
          <line x1={0} y1={avgY} x2={W} y2={avgY} stroke={GUIDE_STROKE} strokeWidth={1} strokeDasharray="4 4" />
        )}
      </svg>

      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-[#41464C]">
        {anyCharged && (
          <span className="flex items-center gap-1">
            <span className="h-2 w-2 rounded-[2px]" style={{ background: FEE_FILL }} /> fee charged
          </span>
        )}
        {anyBlocked && (
          <span className="flex items-center gap-1">
            <span className="h-2 w-2 rounded-[2px]" style={{ background: BLOCKED_FILL }} /> trade stopped
          </span>
        )}
        {avg > 0 && (
          <span className="flex items-center gap-1">
            <span className="h-px w-3" style={{ background: GUIDE_STROKE }} /> average {fmtPct(avg)}
          </span>
        )}
      </div>

      {perBar > 1 && (
        <p className="mt-1 text-[10px] leading-snug text-[#41464C]">
          Each bar covers {perBar.toLocaleString()} trades, drawn at the highest fee any of them paid, and red if any
          one of them was stopped.
        </p>
      )}
    </div>
  );
}

/* ───────────────────────────────────────────────────────────────── bits ── */

function Field({
  label,
  suffix,
  value,
  onChange,
}: {
  label: string;
  suffix?: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <label className="block min-w-0">
      <span className="mb-1 block truncate text-[10px] font-semibold uppercase tracking-wide text-[#41464C]">
        {label}
      </span>
      <span className="relative block">
        <input
          className={`w-full card rounded-md py-[5px] pl-2 text-right font-mono text-[11px] tabular-nums text-[#1B3158] outline-none focus:border-[#2F578C] ${
            suffix ? (suffix.length > 2 ? "pr-[30px]" : "pr-[18px]") : "pr-2"
          }`}
          value={value}
          inputMode="decimal"
          onChange={(e) => onChange(e.target.value)}
        />
        {suffix && (
          <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[10px] text-[#41464C]">
            {suffix}
          </span>
        )}
      </span>
    </label>
  );
}

function Tile({
  label,
  value,
  unit,
  tone,
  foot,
  small,
}: {
  label: string;
  value: string;
  unit?: string;
  tone?: string;
  foot?: string;
  small?: boolean;
}) {
  return (
    <div className="min-w-0 card rounded-lg px-2.5 py-2">
      <p className="truncate text-[10px] font-semibold uppercase tracking-wide text-[#41464C]" title={label}>
        {label}
      </p>
      <p
        className={`mt-0.5 font-mono font-bold tabular-nums ${small ? "text-[12px]" : "text-[15px]"} ${
          tone ?? "text-[#1B3158]"
        }`}
      >
        {value}
        {unit && <span className="ml-1 text-[10px] font-semibold text-[#41464C]">{unit}</span>}
      </p>
      {foot && <p className="mt-0.5 text-[10px] leading-snug text-[#41464C]">{foot}</p>}
    </div>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <dt className="truncate text-[10px] text-[#41464C]">{k}</dt>
      <dd className="shrink-0 font-mono text-[11px] tabular-nums text-[#41464C]">{v}</dd>
    </div>
  );
}
