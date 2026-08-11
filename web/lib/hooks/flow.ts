// Bridge between React Flow's canvas state and the pure graph model.
//
// `graph.ts` stays free of React and of the editor: it is the thing the contract
// mirrors, so it must be portable and testable on its own. Everything that knows
// what a "node position" or an "edge handle" is lives here instead.
//
// The interesting direction is canvas -> graph. On the canvas a wire is an edge
// between two node ids and the order of nodes is whatever the user dragged them
// into. The encoding needs the opposite: an array where every reference points
// BACKWARDS, so the interpreter can be one forward pass. `toGraph` does that
// topological sort, and reports a cycle as an error rather than hanging.

import type { Edge, Node } from "@xyflow/react";
import {
  CATALOG,
  GRAPH_VERSION,
  MAX_NODES,
  OP,
  type Arg,
  type Graph,
  type Opcode,
  type ParamUnit,
} from "./graph";

/** What we hang off each React Flow node. */
export interface BlockData extends Record<string, unknown> {
  op: Opcode;
  /** Literal value per parameter index, used whenever no wire feeds that input. */
  literals: Record<number, string>;
}

export type BlockNode = Node<BlockData, "block">;

/** Target handle id for parameter `i`. Kept in one place so both ends agree. */
export const paramHandle = (i: number) => `p${i}`;
export const paramIndexOf = (handleId: string | null | undefined): number | null => {
  if (!handleId || !handleId.startsWith("p")) return null;
  const n = Number(handleId.slice(1));
  return Number.isInteger(n) && n >= 0 ? n : null;
};

/**
 * Parse a user-typed literal into the value the chain stores.
 *
 * Percent params are typed as "25" and stored as 250000 pips. Doing the
 * conversion HERE rather than in the input keeps the field holding exactly what
 * was typed — including half-finished states like "1." or "-" — instead of
 * round-tripping the value on every keystroke and fighting the person mid-edit.
 *
 * Blank or malformed reads as 0 rather than NaN, because a half-built graph
 * should still preview instead of erroring.
 */
export function parseLiteral(raw: string | undefined, unit: ParamUnit = "raw"): bigint {
  if (raw === undefined) return 0n;
  const t = raw.trim();
  if (t === "" || t === "-" || t === "." || t === "-.") return 0n;
  const n = Number(t);
  if (!Number.isFinite(n)) return 0n;
  // Percentages carry four decimal places of precision once scaled to pips;
  // everything else is already an integer on-chain, so truncate.
  return unit === "percent" ? BigInt(Math.round(n * 10_000)) : BigInt(Math.trunc(n));
}

/** The inverse, for loading a stored graph back into the editor. */
export function formatLiteral(value: bigint, unit: ParamUnit = "raw"): string {
  if (unit !== "percent") return value.toString();
  // Trim the trailing zeros toFixed leaves behind so the field reads "25", not
  // "25.0000", and stays comfortable to edit.
  return String(Number((Number(value) / 10_000).toFixed(4)));
}

export interface ToGraphResult {
  graph: Graph | null;
  /** Human-readable problems. Non-empty means the canvas cannot be encoded yet. */
  errors: string[];
  /** Canvas node id -> index in `graph.nodes`, for mapping results back. */
  indexById: Map<string, number>;
}

/**
 * Convert the canvas into an encodable graph.
 *
 * Errors here are written for someone who has never seen a compiler. "This block
 * needs something plugged into X" beats "unsatisfied dependency at index 3".
 */
export function toGraph(nodes: BlockNode[], edges: Edge[]): ToGraphResult {
  const errors: string[] = [];
  const indexById = new Map<string, number>();

  if (nodes.length === 0) {
    return { graph: null, errors: ["Add some blocks to get started."], indexById };
  }
  if (nodes.length > MAX_NODES) {
    errors.push(`Too many blocks: ${nodes.length}. The limit is ${MAX_NODES}.`);
  }

  // incoming[nodeId][paramIndex] = source node id
  const incoming = new Map<string, Map<number, string>>();
  for (const e of edges) {
    const p = paramIndexOf(e.targetHandle);
    if (p === null) continue;
    if (!incoming.has(e.target)) incoming.set(e.target, new Map());
    incoming.get(e.target)!.set(p, e.source);
  }

  // Kahn's algorithm. Dependencies are "every node wired into one of my inputs".
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const deps = new Map<string, Set<string>>();
  for (const n of nodes) {
    const set = new Set<string>();
    for (const src of incoming.get(n.id)?.values() ?? []) if (byId.has(src)) set.add(src);
    deps.set(n.id, set);
  }

  const order: string[] = [];
  const remaining = new Set(nodes.map((n) => n.id));
  while (remaining.size > 0) {
    // Stable: walk `nodes` order so the encoding is deterministic for a given
    // canvas rather than depending on Set iteration.
    const ready = nodes.filter((n) => remaining.has(n.id) && [...deps.get(n.id)!].every((d) => !remaining.has(d)));
    if (ready.length === 0) {
      errors.push("These blocks are wired in a loop. Something feeds back into itself.");
      break;
    }
    for (const n of ready) {
      order.push(n.id);
      remaining.delete(n.id);
    }
  }
  if (errors.length > 0 && order.length !== nodes.length) return { graph: null, errors, indexById };

  order.forEach((id, i) => indexById.set(id, i));

  const graphNodes = order.map((id) => {
    const node = byId.get(id)!;
    const spec = CATALOG[node.data.op];
    const wired = incoming.get(id);
    const args: Arg[] = spec.params.map((paramName, i) => {
      const src = wired?.get(i);
      if (src !== undefined && indexById.has(src)) return { kind: "ref", node: indexById.get(src)! };
      if (src !== undefined) errors.push(`"${spec.label}" has a wire from a block that is gone.`);
      // No wire: fall back to the typed literal. That is deliberate — it means a
      // half-built graph still previews instead of refusing to render.
      void paramName;
      return { kind: "literal", value: parseLiteral(node.data.literals?.[i], spec.paramUnits?.[i]) };
    });
    return { op: node.data.op, args };
  });

  // Mirror `validate()` exactly: ANY number of different actions is legal, and
  // only SET_FEE is limited to one. Counting all actions instead rejected three
  // of the seven shipped presets (cooldown, diamond, burn) the moment they were
  // loaded onto the canvas — a fee plus a burn plus points is a normal graph,
  // and this was the only place that disagreed.
  const actions = graphNodes.filter((n) => CATALOG[n.op]?.kind === "action");
  const feeActions = graphNodes.filter((n) => n.op === OP.SET_FEE);
  if (actions.length === 0) errors.push("Nothing here has an effect. Add a Result block.");
  if (feeActions.length > 1) errors.push("Only one Set Swap Fee block is allowed.");

  return { graph: { version: GRAPH_VERSION, nodes: graphNodes }, errors, indexById };
}

/* ─────────────────────────────────────────────────────── graph -> canvas ── */

/** Lay a graph out left-to-right in dependency order, for loading a preset. */
export function fromGraph(graph: Graph): { nodes: BlockNode[]; edges: Edge[] } {
  // Depth = longest path from a root, so wired blocks always sit to the right of
  // what feeds them and the flow reads the way it executes.
  const depth: number[] = [];
  graph.nodes.forEach((n, i) => {
    let d = 0;
    for (const a of n.args) if (a.kind === "ref" && a.node < i) d = Math.max(d, depth[a.node] + 1);
    depth[i] = d;
  });

  const perColumn = new Map<number, number>();
  const nodes: BlockNode[] = graph.nodes.map((n, i) => {
    const col = depth[i];
    const row = perColumn.get(col) ?? 0;
    perColumn.set(col, row + 1);
    const literals: Record<number, string> = {};
    const spec = CATALOG[n.op];
    n.args.forEach((a, ai) => {
      if (a.kind === "literal") literals[ai] = formatLiteral(a.value, spec?.paramUnits?.[ai]);
    });
    return {
      id: `n${i}`,
      type: "block",
      // Blocks are 218px wide, so a 320px column pitch leaves ~100px of wire
      // between them. Tighter than that and the graph reads as a solid wall
      // rather than a flow.
      position: { x: col * 286, y: row * 168 },
      data: { op: n.op, literals },
    };
  });

  const edges: Edge[] = [];
  graph.nodes.forEach((n, i) => {
    n.args.forEach((a, ai) => {
      if (a.kind !== "ref") return;
      edges.push({
        id: `e${a.node}-${i}-${ai}`,
        source: `n${a.node}`,
        target: `n${i}`,
        targetHandle: paramHandle(ai),
      });
    });
  });

  return { nodes, edges };
}

/** Next free canvas id. Ids only need to be unique, not contiguous. */
export function nextId(nodes: BlockNode[]): string {
  let max = -1;
  for (const n of nodes) {
    const v = Number(n.id.replace(/^n/, ""));
    if (Number.isInteger(v)) max = Math.max(max, v);
  }
  return `n${max + 1}`;
}

/** A fresh block with sensible starting literals, placed at `position`. */
export function makeBlock(op: Opcode, id: string, position: { x: number; y: number }): BlockNode {
  const spec = CATALOG[op];
  const literals: Record<number, string> = {};
  spec.params.forEach((p, i) => {
    literals[i] = defaultLiteralFor(op, p, i);
  });
  return { id, type: "block", position, data: { op, literals } };
}

/**
 * Starting values, in the units the FIELD shows (percentages where the catalog
 * says so). Chosen so a freshly dropped block already does something sensible
 * rather than sitting at zero and looking broken.
 */
function defaultLiteralFor(op: Opcode, param: string, i: number): string {
  if (op === OP.SET_FEE) return "1";                              // 1%
  if (op === OP.RAMP) return ["0", "25", "1", "50"][i] ?? "0";     // 25% -> 1% over 50
  if (op === OP.CLAMP) return ["0", "0", "25"][i] ?? "0";
  if (op === OP.IF_ELSE) return ["0", "5", "1"][i] ?? "0";         // 5% on, 1% off
  if (op === OP.SCALE) return ["0", "1", "1"][i] ?? "0";
  void param;
  return "0";
}
