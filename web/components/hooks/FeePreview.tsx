"use client";

import { useMemo, useState } from "react";
import { emptyContext, MAX_FEE_PIPS, pipsToPct, simulate, type Graph, type HookContext } from "@/lib/hooks/graph";

/**
 * The live curve: what this graph actually charges, swept across one input.
 *
 * It calls the SAME `simulate()` the contract mirrors, rather than re-deriving
 * the shape for display. That is the whole point — a preview computed a second
 * way is a preview that can disagree with the chain, and a fee curve that lies
 * is worse than no preview at all.
 *
 * Drawn as SVG bars in the house style (LiquidityHistogram.tsx), with one
 * deliberate departure: no `preserveAspectRatio="none"`. Stretching is fine for
 * bar charts where only x carries meaning, but here the curve's slope IS the
 * message and squashing it would misrepresent how sharply the fee falls.
 */

type Axis = "blocks" | "size" | "direction";

const AXES: { id: Axis; label: string; unit: string; max: number }[] = [
  { id: "blocks", label: "Over time", unit: "blocks since launch", max: 120 },
  { id: "size", label: "By trade size", unit: "mETH", max: 10_000 },
  { id: "direction", label: "Buy vs sell", unit: "", max: 1 },
];

const W = 600;
const H = 132;
const N = 60;

export function FeePreview({ graph }: { graph: Graph | null }) {
  const [axis, setAxis] = useState<Axis>("blocks");
  const spec = AXES.find((a) => a.id === axis)!;

  const samples = useMemo(() => {
    if (!graph) return [];
    const base: HookContext = emptyContext();
    const steps: number = axis === "direction" ? 2 : N;
    return Array.from({ length: steps }, (_, i) => {
      const x = Math.round((i / (steps - 1)) * spec.max);
      const ctx: HookContext =
        axis === "blocks"
          ? { ...base, blocksSinceLaunch: BigInt(x), secondsSinceLaunch: BigInt(Math.round(x / 10)) }
          : axis === "size"
            ? { ...base, swapSizeMilli: BigInt(x) }
            : { ...base, isSell: i === 1 };
      return { x, fee: simulate(graph, ctx).feePips };
    });
  }, [graph, axis, spec.max]);

  const peak = Math.max(1, ...samples.map((s) => s.fee));
  // Scale to the graph's own peak, but never let a flat 1% curve look like it
  // fills the cap — so the axis top is at least a quarter of MAX_FEE.
  const top = Math.max(peak, MAX_FEE_PIPS / 4);

  const first = samples[0]?.fee ?? 0;
  const last = samples[samples.length - 1]?.fee ?? 0;

  return (
    <div className="card-level-1 rounded-xl p-3">
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-[#41464C]">What traders pay</span>
        <div className="flex gap-1">
          {AXES.map((a) => (
            <button
              key={a.id}
              onClick={() => setAxis(a.id)}
              className={`rounded-md px-2 py-0.5 text-[10px] font-semibold transition-colors ${
                axis === a.id ? "bg-[#664C88] text-[#FFFFFF]" : "card text-[#41464C] hover:text-[#1B3158]"
              }`}
            >
              {a.label}
            </button>
          ))}
        </div>
      </div>

      {samples.length === 0 ? (
        <div className="flex h-[132px] items-center justify-center rounded-lg border border-dashed border-[color:var(--rule)] text-[11px] text-[#41464C]">
          Wire up a Set Swap Fee block to see the curve.
        </div>
      ) : (
        <>
          <svg viewBox={`0 0 ${W} ${H}`} className="w-full" style={{ height: H }} role="img" aria-label="Fee curve">
            {/* the cap, so it is always visible how much headroom is left */}
            {MAX_FEE_PIPS <= top && (
              <line
                x1={0}
                y1={H - (MAX_FEE_PIPS / top) * H}
                x2={W}
                y2={H - (MAX_FEE_PIPS / top) * H}
                stroke="#41464C"
                strokeWidth={1}
                strokeDasharray="4 4"
              />
            )}
            {samples.map((s, i) => {
              const bw = W / samples.length;
              const h = Math.max(1, (s.fee / top) * (H - 2));
              return (
                <rect
                  key={i}
                  x={i * bw}
                  y={H - h}
                  width={Math.max(1, bw - 1.5)}
                  height={h}
                  rx={1.5}
                  fill={s.fee >= MAX_FEE_PIPS ? "#664C88" : "#2F578C"}
                  opacity={0.75 + 0.25 * (s.fee / top)}
                />
              );
            })}
          </svg>

          {/* Mono is for the figures only. The axis name in the middle is a
              phrase, and setting it in Space Mono makes it read as data. */}
          <div className="mt-2 flex items-center justify-between text-[10px] text-[#41464C]">
            <span className="font-mono tabular-nums">
              {pipsToPct(first).toFixed(2)}% {axis === "direction" ? "buying" : "at start"}
            </span>
            <span>{spec.unit}</span>
            <span className="font-mono tabular-nums">
              {pipsToPct(last).toFixed(2)}% {axis === "direction" ? "selling" : `at ${spec.max.toLocaleString()}`}
            </span>
          </div>
        </>
      )}
    </div>
  );
}
