"use client";

import {
  CircleAlert,
  CircleCheck,
  CircleDashed,
  Package,
  PackageCheck,
  PackageX,
  Shield,
  ShieldAlert,
  ShieldCheck,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";

/**
 * The readiness strip that sits above the canvas.
 *
 * Three concerns, kept apart on purpose. They fail for different reasons and at
 * different moments, and collapsing them into one "ready / not ready" light is
 * how someone ends up believing a stale tick: the graph compiled twenty edits
 * ago, the capability analysis ran before that, and the single light said yes to
 * both. Each one gets its own state so the one that went stale is the one that
 * changes.
 *
 * Purely presentational. Every state and every sentence comes from the parent,
 * which owns the graph and is the only thing that can know.
 */

export type ReadinessState = "blocked" | "pending" | "ok";

interface Concern {
  state: ReadinessState;
  detail: string;
}

/**
 * Three icon FAMILIES, one per concern, each carrying three glyphs.
 *
 * The family (circle, box, shield) is what keeps the three cells apart at a
 * glance, including the common case where all three sit in the same state and
 * the colours are identical. The glyph WITHIN a family carries the state, so
 * the reading survives without colour: a slashed box and a ticked box are
 * different shapes before they are different colours.
 */
const ICONS: Record<"setup" | "compile" | "checks", Record<ReadinessState, LucideIcon>> = {
  setup: { blocked: CircleAlert, pending: CircleDashed, ok: CircleCheck },
  compile: { blocked: PackageX, pending: Package, ok: PackageCheck },
  checks: { blocked: ShieldAlert, pending: Shield, ok: ShieldCheck },
};

/**
 * Arc's palette has no green, so "ok" cannot be a green tick. Positive is
 * validator-blue and negative is burnt-block, both above 7:1 on white, and the
 * pair is friendlier to a colour-blind reader than green against red would have
 * been. Pending stays plain body colour: an unrun check is absent, not a state
 * worth lighting up.
 */
const TONE: Record<ReadinessState, string> = {
  blocked: "text-notable",
  pending: "text-[#41464C]",
  ok: "text-[#2F578C]",
};

/**
 * The state as a word, because the icon and the colour are both things a person
 * can miss. Worded per concern rather than shared, since "compiled: clear" and
 * "checks: done" both read as slightly wrong answers to the question asked.
 */
const WORD: Record<"setup" | "compile" | "checks", Record<ReadinessState, string>> = {
  setup: { blocked: "problem", pending: "unfinished", ok: "done" },
  compile: { blocked: "failed", pending: "not yet", ok: "done" },
  checks: { blocked: "problem", pending: "not run", ok: "clear" },
};

const TITLE: Record<"setup" | "compile" | "checks", string> = {
  setup: "Setup",
  compile: "Compiled",
  checks: "Checks",
};

export function StatusBar({
  setup,
  compile,
  checks,
  right,
}: {
  setup: Concern;
  compile: Concern;
  checks: Concern;
  /** Slot for the parent's action buttons, so the bar never owns behaviour. */
  right?: ReactNode;
}) {
  const cells: { id: "setup" | "compile" | "checks"; concern: Concern }[] = [
    { id: "setup", concern: setup },
    { id: "compile", concern: compile },
    { id: "checks", concern: checks },
  ];

  return (
    <div className="flex items-stretch gap-1 card-level-1 rounded-xl px-1.5 py-1.5">
      {cells.map(({ id, concern }, i) => {
        const Icon = ICONS[id][concern.state];
        const tone = TONE[concern.state];
        return (
          <div
            key={id}
            // min-w-0 is load-bearing: without it a flex child refuses to shrink
            // below its content, and the truncate below silently does nothing.
            className={`flex min-w-0 flex-1 items-center gap-2 px-1.5 ${
              i > 0 ? "border-l border-[color:var(--rule)]" : ""
            }`}
          >
            <Icon className={`h-4 w-4 shrink-0 ${tone}`} aria-hidden />
            <div className="min-w-0 flex-1">
              {/* Clipped as well as the detail below it. Three cells on a phone
                  are about 115px each, which is exactly where "COMPILED · NOT
                  YET" wraps, and one wrapped title puts the whole bar over the
                  height it is allowed to be. */}
              <p className="truncate text-[10px] font-semibold uppercase leading-[13px] tracking-wide text-[#41464C]">
                {TITLE[id]} <span className={tone}>&middot; {WORD[id][concern.state]}</span>
              </p>
              {/* The detail is an arbitrary sentence from the parent, and some of
                  them are long. One line, clipped, with the whole thing on hover
                  rather than a bar that grows to three lines and shoves the
                  canvas down. */}
              <p className="truncate text-[11px] leading-[15px] text-[#41464C]" title={concern.detail}>
                {concern.detail}
              </p>
            </div>
          </div>
        );
      })}

      {right && <div className="flex shrink-0 items-center gap-1.5 border-l border-[color:var(--rule)] pl-2">{right}</div>}
    </div>
  );
}
