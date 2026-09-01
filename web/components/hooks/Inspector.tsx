"use client";

import { MousePointerClick, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { CUT_DEST_LABEL, specOf, type NodeKind, type Opcode, type ParamUnit } from "@/lib/hooks/graph";

/**
 * What the selected block actually is, in words.
 *
 * Everything here is read straight out of the CATALOG in graph.ts, never
 * restated. The catalog is the thing the contract mirrors, so a second copy of
 * "what Ramp does" living in a panel is a second copy that can drift out of
 * step with the block it describes, and the drift would be invisible: both
 * would look like confident prose.
 *
 * A block's own body is tiny by necessity, since a dozen of them share one
 * canvas. This is where the room is, so this is where the longer `help` text
 * and the danger warning go.
 */

/** The three groups as the rest of the editor names them. Keyed on `kind`. */
const GROUP: Record<NodeKind, { label: string; chip: string }> = {
  input: { label: "Input", chip: "bg-[#FFFFFF] text-[#2F578C]" },
  transform: { label: "Shape", chip: "bg-[#FFFFFF] text-[#41464C]" },
  action: { label: "Result", chip: "bg-[#FFFFFF] text-[#664C88]" },
};

/**
 * What each parameter is measured in, in a word.
 *
 * Deliberately short. Every arithmetic block has two or three of these rows, so
 * a sentence per row turns the panel into a wall and buries the two units that
 * actually matter.
 */
const UNIT_WORD: Record<ParamUnit, string> = {
  percent: "percent",
  bps: "basis points",
  raw: "number",
  dest: "a choice",
};

/** "the treasury, the burn address, or holders", built from the model's own labels. */
function destinationList(): string {
  const all = Object.values(CUT_DEST_LABEL);
  if (all.length < 2) return all[0] ?? "";
  return `${all.slice(0, -1).join(", ")}, or ${all[all.length - 1]}`;
}

export function Inspector({ selected }: { selected: { op: Opcode } | null }) {
  if (!selected) return <EmptyState />;

  // `specOf` rather than indexing CATALOG directly: a graph can arrive from
  // chain bytes, and `decode` will happily hand back an opcode this build of the
  // editor has never heard of. Saying so beats rendering a panel of blanks.
  const spec = specOf(selected.op);
  if (!spec) {
    return (
      <Panel>
        <p className="text-[13px] font-bold text-[#1B3158]">Unknown block</p>
        <p className="mt-1.5 text-[11px] leading-relaxed text-[#41464C]">
          This editor does not recognise this block, so there is nothing to describe. It may have been built with a
          newer version.
        </p>
      </Panel>
    );
  }

  const group = GROUP[spec.kind];

  return (
    <Panel>
      <div className="flex items-start justify-between gap-2">
        <p className="text-[13px] font-bold leading-tight text-[#1B3158]">{spec.label}</p>
        <span
          className={`mt-[1px] shrink-0 rounded px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide ${group.chip}`}
        >
          {group.label}
        </span>
      </div>

      <p className="mt-1.5 text-[11px] leading-relaxed text-[#41464C]">{spec.blurb}</p>

      {/* Directly under the blurb, not at the bottom. This whole feature's
          position is that harm should be legible before anything else, and a
          warning below the parameter list is a warning someone scrolls past. */}
      {spec.dangerous && (
        <div className="mt-2.5 flex gap-2 rounded-lg border border-[#D5E0E7] border-l-2 border-l-notable bg-[#FFFFFF] p-2">
          <TriangleAlert className="mt-[1px] h-3.5 w-3.5 shrink-0 text-notable" aria-hidden />
          <div className="min-w-0">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-notable">This one can cost money</p>
            <p className="mt-1 text-[11px] leading-relaxed text-[#41464C]">
              This block can leave a trader worse off than they expected. Every coin that uses it is labelled on its
              token page, so anyone can see it before they buy.
            </p>
          </div>
        </div>
      )}

      {spec.help && (
        <p className="mt-2.5 card rounded-lg p-2 text-[11px] leading-relaxed text-[#41464C]">
          {spec.help}
        </p>
      )}

      <div className="mt-3 border-t border-[#D5E0E7] pt-2.5">
        {/* "What plugs in" rather than "Inputs": the chip at the top of this same
            panel already says "Input" to mean a GROUP of blocks, and reusing the
            word two inches below it for parameters reads as the same thing. */}
        <p className="text-[10px] font-semibold uppercase tracking-wide text-[#41464C]">What plugs in</p>
        {spec.params.length === 0 ? (
          <p className="mt-1 text-[11px] leading-relaxed text-[#41464C]">
            Nothing plugs into this block. It works on its own.
          </p>
        ) : (
          <ul className="mt-1.5 space-y-1">
            {spec.params.map((name, i) => {
              const unit = spec.paramUnits?.[i] ?? "raw";
              return (
                <li key={i}>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="min-w-0 truncate text-[11px] text-[#41464C]" title={name}>
                      {name}
                    </span>
                    <span className="shrink-0 text-[10px] text-[#41464C]">{UNIT_WORD[unit]}</span>
                  </div>
                  {/* The destination is an enum, not a measurement, so naming the
                      unit tells nobody anything. Name the options instead. */}
                  {unit === "dest" && (
                    <p className="mt-0.5 text-[10px] leading-snug text-[#41464C]">{destinationList()}</p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {spec.outputUnit && (
        <div className="mt-2.5 flex items-baseline justify-between gap-2 border-t border-[#D5E0E7] pt-2.5">
          <span className="text-[10px] font-semibold uppercase tracking-wide text-[#41464C]">Gives back</span>
          <span className="shrink-0 text-[10px] text-[#2F578C]">{spec.outputUnit}</span>
        </div>
      )}

      {/* Results are sinks on the canvas, so they carry no output pin. Say why,
          otherwise the missing pin reads as a block that failed to load. */}
      {spec.kind === "action" && (
        <p className="mt-2.5 border-t border-[#D5E0E7] pt-2.5 text-[11px] leading-relaxed text-[#41464C]">
          This is where a graph ends. Nothing reads from a Result block, so it has no output to plug in anywhere.
        </p>
      )}
    </Panel>
  );
}

function Panel({ children }: { children: ReactNode }) {
  return <div className="card-level-1 rounded-xl p-3">{children}</div>;
}

function EmptyState() {
  return (
    <Panel>
      <div className="flex flex-col items-center px-2 py-4 text-center">
        <MousePointerClick className="h-5 w-5 text-[#41464C]" aria-hidden />
        <p className="mt-2 text-[11px] font-semibold uppercase tracking-wide text-[#41464C]">Nothing selected</p>
        <p className="mt-1.5 text-[11px] leading-relaxed text-[#41464C]">
          Click a block on the canvas to read what it does, what plugs into it, and what it hands back.
        </p>
      </div>
    </Panel>
  );
}
