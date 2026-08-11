"use client";

import { Handle, Position, useReactFlow, useStore, type NodeProps } from "@xyflow/react";
import { CATALOG, CUT_DEST_LABEL, type Opcode, type ParamUnit } from "@/lib/hooks/graph";
import { paramHandle, type BlockNode as BlockNodeType } from "@/lib/hooks/flow";
import { formatLive, useLiveValues } from "./liveValues";

/**
 * One block on the canvas.
 *
 * Ports sit LEFT for inputs and RIGHT for the output, the convention people
 * arrive already knowing from Blueprint and every editor since.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * DO NOT PUT `overflow-hidden` ON THE WRAPPER.
 *
 * An earlier version did, for tidy rounded corners. Pins are positioned OUTSIDE
 * the box so they are easy to grab, so the clip made every input pin invisible
 * and unclickable — the editor looked finished and simply could not be wired up.
 * The header bar rounds its own corners instead, which costs nothing.
 */

const KIND_STYLE: Record<string, { bar: string; pin: string; chip: string; label: string }> = {
  // Colour carries meaning: where values come from, what reshapes them, what
  // takes effect, and which ones can cost a trader money.
  input: { bar: "bg-teal-400", pin: "!bg-teal-400", chip: "bg-teal-400/10 text-teal-300", label: "Input" },
  transform: { bar: "bg-[#A8A29E]", pin: "!bg-[#A8A29E]", chip: "bg-[#8A8079]/15 text-[#C7C0B8]", label: "Shape" },
  action: { bar: "bg-amber-500", pin: "!bg-amber-500", chip: "bg-amber-500/10 text-amber-300", label: "Result" },
  dangerous: { bar: "bg-red-400", pin: "!bg-red-400", chip: "bg-red-500/15 text-red-300", label: "Powerful" },
};

export function BlockNodeView({ id, data, selected }: NodeProps<BlockNodeType>) {
  const spec = CATALOG[data.op as Opcode];

  // Which parameters have a wire into them, read from the live edge list so a
  // field disables the instant it is connected.
  const wiredKey = useStore((s) => {
    const pairs: string[] = [];
    for (const e of s.edges) {
      if (e.target !== id || !e.targetHandle) continue;
      const n = Number(e.targetHandle.slice(1));
      if (Number.isInteger(n)) pairs.push(`${n}:${e.source}`);
    }
    return pairs.sort().join(",");
  });
  // param index -> the id of the block feeding it, so the field can show the
  // value actually arriving rather than the word "wired".
  const sourceByParam = new Map<number, string>(
    wiredKey ? wiredKey.split(",").map((p) => {
      const [i, src] = p.split(":");
      return [Number(i), src] as [number, string];
    }) : [],
  );

  if (!spec) return null;
  const style = spec.dangerous ? KIND_STYLE.dangerous : KIND_STYLE[spec.kind];

  return (
    <div
      className={`relative w-[224px] rounded-xl border bg-[#17130f] shadow-[0_4px_20px_rgba(0,0,0,0.55)] transition-colors ${
        selected ? "border-amber-500" : "border-[#2a2119]"
      }`}
    >
      <div className={`h-[3px] w-full rounded-t-[10px] ${style.bar}`} />

      <div className="px-3 pb-2 pt-2.5">
        <div className="flex items-start justify-between gap-2">
          <span className="text-[13px] font-bold leading-tight text-[#E8E1DF]">{spec.label}</span>
          <span
            className={`mt-[1px] shrink-0 rounded px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide ${style.chip}`}
          >
            {style.label}
          </span>
        </div>
        <p className="mt-1 text-[10px] leading-snug text-[#78716C]">{spec.blurb}</p>
      </div>

      {spec.params.length > 0 && (
        <div className="border-t border-[#221b14] px-3 py-2">
          {spec.params.map((param, i) => (
            <ParamRow
              key={i}
              nodeId={id}
              index={i}
              name={param}
              unit={spec.paramUnits?.[i] ?? "raw"}
              value={data.literals?.[i] ?? ""}
              sourceId={sourceByParam.get(i)}
            />
          ))}
        </div>
      )}

      {/* Results are sinks: nothing consumes them, so they carry no output pin.
          Everything else gets one, aligned with the title. */}
      {spec.kind !== "action" && (
        <>
          <Handle
            type="source"
            position={Position.Right}
            className={`!h-3.5 !w-3.5 !border-2 !border-[#0C0A09] !transition-transform hover:!scale-125 ${style.pin}`}
            style={{ right: -8, top: 28 }}
          />
          <span className="pointer-events-none absolute right-[15px] top-[21px] text-[9px] text-[#57534E]">out</span>
        </>
      )}
    </div>
  );
}

function ParamRow({
  nodeId,
  index,
  name,
  unit,
  value,
  sourceId,
}: {
  nodeId: string;
  index: number;
  name: string;
  unit: ParamUnit;
  value: string;
  sourceId?: string;
}) {
  const { setNodes } = useReactFlow();
  const { byNode, unitByNode } = useLiveValues();
  const wired = sourceId !== undefined;
  // A wired input is measured in whatever the block feeding it produces, NOT in
  // this parameter's own unit — that mismatch is exactly what made "input 25"
  // sitting above "start at 25 %" unreadable.
  const ownSuffix = unit === "percent" ? "%" : unit === "bps" ? "bps" : null;
  const suffix = wired ? (unitByNode.get(sourceId) ?? ownSuffix) : ownSuffix;
  const live = wired ? formatLive(byNode.get(sourceId), unit) : null;

  // The field holds EXACTLY what was typed, including half-finished states like
  // "1." or "-". Converting on every keystroke round-trips the value and fights
  // the person mid-edit; `toGraph` converts once, when the graph is built.
  const update = (typed: string) =>
    setNodes((nodes) =>
      nodes.map((n) =>
        n.id === nodeId
          ? { ...n, data: { ...n.data, literals: { ...(n.data as BlockNodeType["data"]).literals, [index]: typed } } }
          : n,
      ),
    );

  return (
    <div className="relative flex items-center gap-2 py-[3px]">
      {/* Outside the box and deliberately large: this is the thing a person has
          to hit with a mouse, and a 6px dot on the border is not hittable. */}
      <Handle
        type="target"
        id={paramHandle(index)}
        position={Position.Left}
        className={`!h-3.5 !w-3.5 !border-2 !border-[#0C0A09] !transition-transform hover:!scale-125 ${
          wired ? "!bg-teal-300" : "!bg-[#57534E]"
        }`}
        style={{ left: -20 }}
      />
      <span className="w-[66px] shrink-0 truncate text-[10px] text-[#8A8079]" title={name}>
        {name}
      </span>
      <div className="relative min-w-0 flex-1">
        {unit === "dest" ? (
          <select
            className="nodrag w-full rounded border border-[#2a2119] bg-[#0C0A09] px-1 py-[3px] text-right text-[10px] text-[#E8E1DF] outline-none focus:border-amber-500/60"
            value={value || "0"}
            disabled={wired}
            onChange={(e) => update(e.target.value)}
            aria-label={name}
          >
            {Object.entries(CUT_DEST_LABEL).map(([v, label]) => (
              <option key={v} value={v}>
                {label}
              </option>
            ))}
          </select>
        ) : (
          <input
            // `nodrag` stops the canvas panning when you drag to select text.
            className={`nodrag w-full rounded border py-[3px] pl-1.5 text-right font-mono text-[11px] tabular-nums outline-none ${
              suffix ? (suffix.length > 2 ? "pr-[38px]" : "pr-[20px]") : "pr-1.5"
            } ${
              wired
                ? "cursor-not-allowed border-[#221b14] bg-[#221b14] text-teal-300/80"
                : "border-[#2a2119] bg-[#0C0A09] text-[#E8E1DF] focus:border-amber-500/60"
            }`}
            value={wired ? (live ?? "—") : value}
            disabled={wired}
            title={wired ? "This value comes from the wire. Unplug it to type your own." : undefined}
            inputMode="decimal"
            onChange={(e) => update(e.target.value)}
            aria-label={name}
          />
        )}
        {suffix && unit !== "dest" && (
          <span className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 text-[10px] text-[#57534E]">
            {suffix}
          </span>
        )}
      </div>
    </div>
  );
}
