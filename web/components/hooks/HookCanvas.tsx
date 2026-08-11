"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  addEdge,
  Background,
  BackgroundVariant,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  type Connection,
  type Edge,
  type NodeTypes,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";

import {
  analyze,
  CATALOG,
  encode,
  MAX_NODES,
  presetById,
  PRESETS,
  toHex,
  type Graph,
  type Opcode,
} from "@/lib/hooks/graph";
import { lint, RISK_LABEL, type RiskLevel } from "@/lib/hooks/graph";
import { fromGraph, makeBlock, nextId, paramHandle, paramIndexOf, toGraph, type BlockNode } from "@/lib/hooks/flow";
import { compile, emptyContext, OP, simulate, type CompileResult } from "@/lib/hooks/graph";
import { BlockNodeView } from "./BlockNode";
import { StatusBar, type ReadinessState } from "./StatusBar";
import { SimulatorPanel } from "./SimulatorPanel";
import { Inspector } from "./Inspector";
import { LiveValuesContext } from "./liveValues";
import { FeePreview } from "./FeePreview";

const nodeTypes: NodeTypes = { block: BlockNodeView };

export function HookCanvas() {
  return (
    <ReactFlowProvider>
      <Editor />
    </ReactFlowProvider>
  );
}

function Editor() {
  const initial = useMemo(() => fromGraph(presetById("antisnipe")!.build()), []);
  const [nodes, setNodes, onNodesChange] = useNodesState<BlockNode>(initial.nodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(initial.edges);
  const [showBytes, setShowBytes] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(true);
  const [panelOpen, setPanelOpen] = useState(true);
  /**
   * The right-hand panel is a tab strip rather than three stacked panels,
   * because the canvas is the product and every pixel of chrome is one the
   * graph cannot use. Simulate gets a wider column: it carries tiles and a
   * per-swap chart, and squeezed into 264px the numbers stop being readable.
   */
  const [rightTab, setRightTab] = useState<"preview" | "simulate" | "inspect">("preview");

  /**
   * Fullscreen escapes the page entirely rather than just growing the box.
   *
   * A node graph wants every pixel, and on a 1333px viewport the site header,
   * this page's chrome and two floating panels left the middle column narrower
   * than three blocks side by side. Positioning fixed over the whole viewport is
   * the only version of "bigger" that actually helps.
   */
  const shellRef = useRef<HTMLDivElement | null>(null);
  const [fullscreen, setFullscreen] = useState(false);

  /*
   * The browser's own Fullscreen API, not a `position: fixed` overlay.
   *
   * The CSS version was tried first and half-worked: the canvas and the left
   * palette drew, while the right-hand panel and the status bar did not, despite
   * both being correctly positioned inside the viewport, opacity 1, and topmost
   * in elementsFromPoint. So the layout was right and the compositor simply was
   * not painting them. backdrop-filter was ruled out by disabling it. Rather
   * than keep guessing at a Chromium compositing quirk, this hands the job to
   * the browser: requestFullscreen promotes the element for real, so no stacking
   * context, containing block or paint order has to be reasoned about at all.
   *
   * Escape is handled by the browser, and `fullscreenchange` is what keeps our
   * state honest when it does — a local boolean would silently desync the moment
   * someone pressed Escape or used the browser's own control.
   */
  const toggleFullscreen = useCallback(() => {
    const el = shellRef.current;
    if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen?.();
    else void el.requestFullscreen?.().catch(() => setFullscreen(false));
  }, []);

  useEffect(() => {
    const sync = () => setFullscreen(document.fullscreenElement === shellRef.current);
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);

  /**
   * Whether the browser will honour a fullscreen request at all.
   *
   * Checked at runtime rather than assumed: embedded and automated contexts
   * disable it via permissions policy, and a button that silently does nothing
   * is worse than no button. Resolved after mount so the server-rendered markup
   * and the first client render agree.
   */
  const [canFullscreen, setCanFullscreen] = useState(false);
  useEffect(() => {
    setCanFullscreen(typeof document !== "undefined" && document.fullscreenEnabled === true);
  }, []);

  const { graph, errors, indexById } = useMemo(() => toGraph(nodes, edges), [nodes, edges]);

  /** The block the inspector is describing. */
  const selected = useMemo(() => {
    const n = nodes.find((x) => x.selected);
    return n ? { op: n.data.op } : null;
  }, [nodes]);

  /*
   * Undo / redo.
   *
   * Snapshots are DEBOUNCED rather than taken per change, because React Flow
   * emits a change on every frame of a drag — snapshotting each one would fill
   * the history with a hundred intermediate positions and make one ctrl-Z feel
   * like it did nothing. Waiting for the gesture to settle means one undo steps
   * back one intention.
   *
   * `restoring` guards the effect against the snapshot it just applied, which
   * would otherwise land back on the stack and make redo unreachable.
   */
  type Snapshot = { nodes: BlockNode[]; edges: Edge[] };
  const past = useRef<Snapshot[]>([]);
  const future = useRef<Snapshot[]>([]);
  const restoring = useRef(false);
  /** The state as of the last committed snapshot, which is what an undo restores. */
  const snapRef = useRef<Snapshot>({ nodes: initial.nodes, edges: initial.edges });
  const lastSnap = useRef<string>("");
  const [historyTick, setHistoryTick] = useState(0);

  useEffect(() => {
    if (restoring.current) {
      restoring.current = false;
      return;
    }
    const t = setTimeout(() => {
      // Positions are excluded from the signature on purpose: moving a block is
      // cosmetic, and making it undoable buries the edits that changed meaning.
      const sig = JSON.stringify({
        n: nodes.map((n) => ({ id: n.id, op: n.data.op, lit: n.data.literals })),
        e: edges.map((e) => ({ s: e.source, t: e.target, h: e.targetHandle })),
      });
      if (sig === lastSnap.current) return;
      if (lastSnap.current !== "") {
        past.current = [...past.current.slice(-49), snapRef.current];
        future.current = [];
        setHistoryTick((v) => v + 1);
      }
      lastSnap.current = sig;
      snapRef.current = { nodes, edges };
    }, 350);
    return () => clearTimeout(t);
  }, [nodes, edges]);

  const undo = useCallback(() => {
    const prev = past.current.pop();
    if (!prev) return;
    future.current.push(snapRef.current);
    restoring.current = true;
    snapRef.current = prev;
    lastSnap.current = "";
    setNodes(prev.nodes);
    setEdges(prev.edges);
    setHistoryTick((v) => v + 1);
  }, [setNodes, setEdges]);

  const redo = useCallback(() => {
    const next = future.current.pop();
    if (!next) return;
    past.current.push(snapRef.current);
    restoring.current = true;
    snapRef.current = next;
    lastSnap.current = "";
    setNodes(next.nodes);
    setEdges(next.edges);
    setHistoryTick((v) => v + 1);
  }, [setNodes, setEdges]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      // Never steal the shortcut from a field someone is typing in.
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "SELECT" || el.isContentEditable)) return;
      const k = e.key.toLowerCase();
      if (k === "z" && !e.shiftKey) {
        e.preventDefault();
        undo();
      } else if (k === "y" || (k === "z" && e.shiftKey)) {
        e.preventDefault();
        redo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, redo]);

  void historyTick; // re-render so the toolbar's disabled states track the stacks

  // What this graph can actually DO, read back out of the graph itself. This is
  // the whole answer to opening the vocabulary up: anyone can build anything, so
  // the defence is telling people plainly what they are looking at.
  const caps = useMemo(() => (graph && errors.length === 0 ? analyze(graph) : null), [graph, errors]);

  // Warnings compile fine but are probably not what was meant. Kept separate
  // from errors so they explain without ever blocking a launch.
  const warnings = useMemo(() => (graph && errors.length === 0 ? lint(graph) : []), [graph, errors]);

  // A representative mid-life trade, so the numbers on the wires are the ones a
  // real swap would carry rather than an all-zeroes edge case.
  const live = useMemo(() => {
    const byNode = new Map<string, bigint>();
    const unitByNode = new Map<string, string>();
    for (const n of nodes) {
      const u = CATALOG[n.data.op]?.outputUnit;
      if (u) unitByNode.set(n.id, u);
    }
    if (!graph) return { byNode, unitByNode, scenario: "" };
    const sample = emptyContext({
      // Deliberately NOT 25: the default Ramp starts at 25%, and a sample that
      // also read 25 made the block count look like the percentage.
      blocksSinceLaunch: 30n,
      secondsSinceLaunch: 3n,
      isSell: true,
      swapSizeMilli: 500n,
      walletHeldBlocks: 300n,
      holderCount: 42n,
      tradeCount: 17n,
      blockEntropy: 7n,
    });
    const r = simulate(graph, sample);
    for (const [id, i] of indexById) if (i < r.values.length) byNode.set(id, r.values[i]);
    return { byNode, unitByNode, scenario: "a 0.5 ETH sell, 30 blocks in, 42 holders" };
  }, [graph, indexById, nodes]);

  const encoded = useMemo(() => {
    if (!graph || errors.length > 0) return null;
    try {
      return toHex(encode(graph));
    } catch {
      return null;
    }
  }, [graph, errors]);

  /**
   * The compile verdict, held separately from the live status above.
   *
   * `compiled` is CLEARED on every canvas change rather than recomputed, which
   * is the whole point of having a button. A verdict that silently followed the
   * graph around would let someone read "compiles clean", nudge one number, and
   * still believe the tick applies — the failure mode where a badge outlives the
   * thing it described.
   */
  const [compiled, setCompiled] = useState<CompileResult | null>(null);
  const graphSig = useMemo(() => JSON.stringify({ nodes, edges }), [nodes, edges]);
  const compiledSig = useRef<string | null>(null);
  if (compiled !== null && compiledSig.current !== graphSig) {
    // Render-phase reset: cheaper and flicker-free next to an effect, and safe
    // because it only ever moves state back to null.
    setCompiled(null);
  }

  /**
   * The three readiness concerns, kept apart because they go stale at different
   * moments. Setup tracks the canvas, compile tracks a deliberate action, and
   * checks track the capability analysis — a single combined light would let a
   * tick earned twenty edits ago still be showing.
   */
  const readiness = useMemo(() => {
    const setup: { state: ReadinessState; detail: string } =
      nodes.length === 0
        ? { state: "pending", detail: "Nothing on the canvas yet." }
        : errors.length > 0
          ? { state: "blocked", detail: errors[0] }
          : { state: "ok", detail: `${nodes.length} blocks, all wired up.` };

    const compileCell: { state: ReadinessState; detail: string } = !compiled
      ? { state: "pending", detail: "Press Compile to check this graph." }
      : compiled.ok
        ? {
            state: "ok",
            detail: `${compiled.nodeCount} blocks into ${compiled.bytes?.length ?? 0} bytes.`,
          }
        : { state: "blocked", detail: compiled.errors[0] ?? "It did not compile." };

    // A severe verdict is the honeypot shape. It is a legal graph and it still
    // compiles, so this cell is the only place the editor can insist on it.
    const checks: { state: ReadinessState; detail: string } = !caps
      ? { state: "pending", detail: "Not analysed yet." }
      : caps.risk === "severe"
        ? { state: "blocked", detail: caps.findings[0] ?? "This can trap traders." }
        : { state: "ok", detail: `${RISK_LABEL[caps.risk]}. ${caps.findings[0] ?? ""}`.trim() };

    return { setup, compile: compileCell, checks };
  }, [nodes.length, errors, compiled, caps]);

  const runCompile = useCallback(() => {
    compiledSig.current = graphSig;
    setCompiled(compile(graph));
  }, [graph, graphSig]);

  /**
   * One wire per input. Connecting to an occupied parameter REPLACES what was
   * there rather than stacking a second invisible edge behind it — two wires into
   * one socket has no meaning in the model, and silently keeping the older one is
   * the kind of thing that makes an editor feel haunted.
   */
  const onConnect = useCallback(
    (c: Connection) =>
      setEdges((eds) => {
        const p = paramIndexOf(c.targetHandle);
        if (p === null) return eds;
        const cleared = eds.filter((e) => !(e.target === c.target && e.targetHandle === c.targetHandle));
        return addEdge({ ...c, id: `e-${c.source}-${c.target}-${c.targetHandle}` }, cleared);
      }),
    [setEdges],
  );

  const addBlock = useCallback(
    (op: Opcode) =>
      setNodes((ns) => {
        if (ns.length >= MAX_NODES) return ns;
        // Cascade so a new block never lands exactly on top of the last one,
        // which would look like nothing happened.
        const pos = { x: 260 + (ns.length % 4) * 44, y: 90 + (ns.length % 6) * 52 };
        return [...ns, makeBlock(op, nextId(ns), pos)];
      }),
    [setNodes],
  );

  const loadPreset = useCallback(
    (build: () => Graph) => {
      const next = fromGraph(build());
      setNodes(next.nodes);
      setEdges(next.edges);
    },
    [setNodes, setEdges],
  );

  /**
   * Repair the mistake everyone makes: a yes/no block wired straight into a fee.
   *
   * Warning someone is not enough when they cannot see the way out — the field
   * they want to type into is the one the wire took away. This splices an
   * If / Else into the existing connection and pre-fills both branches, so the
   * two boxes they were looking for appear exactly where they expected them.
   */
  const insertIfElse = useCallback(
    (targetId: string, paramIndex: number, sourceId: string) => {
      const id = nextId(nodes);
      const target = nodes.find((n) => n.id === targetId);
      const src = nodes.find((n) => n.id === sourceId);
      const pos = {
        x: ((src?.position.x ?? 0) + (target?.position.x ?? 300)) / 2,
        y: ((src?.position.y ?? 0) + (target?.position.y ?? 0)) / 2 + 40,
      };
      const block = makeBlock(OP.IF_ELSE, id, pos);
      setNodes((ns) => [...ns, block]);
      setEdges((eds) => [
        // drop the offending wire, then re-route through the new block
        ...eds.filter((e) => !(e.target === targetId && e.targetHandle === paramHandle(paramIndex))),
        { id: `e-${sourceId}-${id}-p0`, source: sourceId, target: id, targetHandle: paramHandle(0) },
        { id: `e-${id}-${targetId}-p${paramIndex}`, source: id, target: targetId, targetHandle: paramHandle(paramIndex) },
      ]);
    },
    [nodes, setNodes, setEdges],
  );

  /** Every yes/no -> money wire currently on the canvas, for the repair button. */
  const badWires = useMemo(() => {
    const YES_NO = new Set<number>([OP.IS_SELL, OP.IS_CREATOR, OP.GREATER, OP.LESS, OP.EQUALS, OP.AND, OP.OR, OP.NOT]);
    const MONEY: Partial<Record<number, number[]>> = {
      [OP.SET_FEE]: [0], [OP.TAKE_CUT]: [0], [OP.RAMP]: [1, 2], [OP.CLAMP]: [1, 2],
    };
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const out: { targetId: string; sourceId: string; paramIndex: number; label: string }[] = [];
    for (const e of edges) {
      const p = paramIndexOf(e.targetHandle);
      const t = byId.get(e.target);
      const srcNode = byId.get(e.source);
      if (p === null || !t || !srcNode) continue;
      if (!MONEY[t.data.op]?.includes(p)) continue;
      if (!YES_NO.has(srcNode.data.op)) continue;
      out.push({
        targetId: e.target,
        sourceId: e.source,
        paramIndex: p,
        label: `${CATALOG[srcNode.data.op].label} into ${CATALOG[t.data.op].label}`,
      });
    }
    return out;
  }, [nodes, edges]);

  const clear = useCallback(() => {
    setNodes([]);
    setEdges([]);
  }, [setNodes, setEdges]);

  const byKind = (kind: string) => (Object.values(CATALOG) as (typeof CATALOG)[Opcode][]).filter((s) => s.kind === kind);

  return (
    // The graph owns the whole surface and the panels float on top of it, the way
    // every node editor worth using does. Giving the panels their own layout
    // columns ate half the width and left three blocks unable to sit side by side.
    <LiveValuesContext.Provider value={live}>
    <div
      ref={shellRef}
      className={`relative h-full w-full overflow-hidden bg-[#0C0A09] ${
        fullscreen ? "rounded-none border-0" : "rounded-xl border border-[#2a2119]"
      }`}
    >
      <ReactFlow
        nodes={nodes}
        edges={edges}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        nodeTypes={nodeTypes}
        fitView
        // Per-side padding in px, sized to the floating panels, so the graph
        // lands in the clear middle instead of underneath them. A single
        // proportional padding cannot express this: the two sides differ, and a
        // value large enough to clear the wider panel shrinks the whole graph.
        // No minZoom on purpose either — pinning it fought fitView and clipped
        // the outer blocks. maxZoom just stops a one-block graph ballooning.
        fitViewOptions={{
          padding: { left: "200px", right: "288px", top: "24px", bottom: "24px" },
          maxZoom: 1.1,
        }}
        minZoom={0.3}
        maxZoom={1.8}
        deleteKeyCode={["Backspace", "Delete"]}
        // Clicking a block is the only way anyone asks "what IS this?", so it
        // moves the panel to Inspect rather than making them find the tab.
        onNodeClick={() => setRightTab("inspect")}
        proOptions={{ hideAttribution: true }}
        defaultEdgeOptions={{ style: { stroke: "#F59E0B", strokeWidth: 2 } }}
        // Scroll to zoom and drag to pan, so the on-canvas control buttons were
        // just a light-themed slab in the corner. Removed rather than restyled.
      >
        <Background variant={BackgroundVariant.Dots} gap={20} size={1} color="#2a2119" />
      </ReactFlow>

      {/* Empty state. An empty grid with no instruction is where people give up. */}
      {nodes.length === 0 && (
        <div className="pointer-events-none absolute inset-0 z-0 flex items-center justify-center">
          <div className="max-w-[300px] text-center">
            <p className="text-[13px] font-semibold text-[#C7C0B8]">Nothing here yet</p>
            <p className="mt-1.5 text-[11px] leading-relaxed text-[#78716C]">
              Pick a preset on the left to see a working example, or add blocks and wire them together. Every graph
              ends at a <span className="text-amber-400">Set Swap Fee</span>.
            </p>
          </div>
        </div>
      )}

      {/* ── palette, floating ───────────────────────────────────────────── */}
      <aside className="pointer-events-none absolute bottom-[74px] left-3 top-3 z-10 flex w-[164px] flex-col gap-1.5 sm:w-[176px]">
        <button
          onClick={() => setPaletteOpen((v) => !v)}
          className="pointer-events-auto w-fit rounded-md border border-[#2a2119] bg-[#17130f]/95 px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-[#A8A29E] backdrop-blur transition-colors hover:text-[#E8E1DF]"
        >
          {paletteOpen ? "Hide blocks" : "Blocks"}
        </button>

        {paletteOpen && (
          <div className="pointer-events-auto min-h-0 flex-1 overflow-y-auto rounded-xl border border-[#2a2119] bg-[#17130f]/95 p-2.5 backdrop-blur">
            <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wide text-[#78716C]">Presets</p>
            <div className="grid gap-1.5">
              {PRESETS.map((p) => (
                <button
                  key={p.id}
                  onClick={() => loadPreset(p.build)}
                  title={p.blurb}
                  className="rounded-lg border border-[#2a2119] bg-[#241c14] px-2 py-1.5 text-left text-[11px] font-semibold text-[#E8E1DF] transition-colors hover:border-amber-500/50"
                >
                  {p.label}
                </button>
              ))}
            </div>

            {(["input", "transform", "action"] as const).map((kind) => (
              <div key={kind} className="mt-2.5">
                <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-[#78716C]">
                  {kind === "input" ? "Inputs" : kind === "transform" ? "Shape it" : "Result"}
                </p>
                <div className="grid gap-1">
                  {byKind(kind).map((s) => (
                    <button
                      key={s.op}
                      onClick={() => addBlock(s.op)}
                      title={s.blurb}
                      disabled={nodes.length >= MAX_NODES}
                      className="truncate rounded-md border border-[#2a2119] bg-[#0C0A09] px-2 py-1 text-left text-[11px] text-[#C7C0B8] transition-colors hover:border-teal-400/50 hover:text-[#E8E1DF] disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      + {s.label}
                    </button>
                  ))}
                </div>
              </div>
            ))}

            <button
              onClick={clear}
              className="mt-2.5 w-full rounded-md border border-[#4a2f26] px-2 py-1 text-[10px] font-semibold text-red-300/90 transition-colors hover:bg-red-500/10"
            >
              Clear canvas
            </button>
          </div>
        )}
      </aside>

      {/* ── preview + status, floating ──────────────────────────────────── */}
      <aside className={`pointer-events-none absolute bottom-[74px] right-3 top-3 z-10 flex flex-col items-end gap-1.5 ${rightTab === "simulate" ? "w-[320px] sm:w-[420px]" : "w-[232px] sm:w-[264px]"}`}>
        <button
          onClick={() => setPanelOpen((v) => !v)}
          className="pointer-events-auto w-fit rounded-md border border-[#2a2119] bg-[#17130f]/95 px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-[#A8A29E] backdrop-blur transition-colors hover:text-[#E8E1DF]"
        >
          {panelOpen ? "Hide preview" : "Preview"}
        </button>

        {panelOpen && (
          <div className="pointer-events-auto min-h-0 w-full flex-1 space-y-2 overflow-y-auto">
            <div className="flex gap-1 rounded-lg border border-[#2a2119] bg-[#17130f]/95 p-1 backdrop-blur">
              {([
                ["preview", "Preview"],
                ["simulate", "Simulate"],
                ["inspect", "Inspect"],
              ] as const).map(([id, label]) => (
                <button
                  key={id}
                  onClick={() => setRightTab(id)}
                  className={`flex-1 rounded-md px-2 py-1 text-[10px] font-semibold transition-colors ${
                    rightTab === id ? "bg-amber-500 text-[#0C0A09]" : "text-[#A8A29E] hover:text-[#E8E1DF]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {rightTab === "preview" && (
              <div className="[&>div]:bg-[#17130f]/95 [&>div]:backdrop-blur">
                <FeePreview graph={errors.length === 0 ? graph : null} />
              </div>
            )}
            {rightTab === "simulate" && (
              <div className="[&>div]:bg-[#17130f]/95 [&>div]:backdrop-blur">
                <SimulatorPanel graph={errors.length === 0 ? graph : null} />
              </div>
            )}
            {rightTab === "inspect" && (
              <div className="[&>div]:bg-[#17130f]/95 [&>div]:backdrop-blur">
                <Inspector selected={selected} />
              </div>
            )}

            <div className="rounded-xl border border-[#2a2119] bg-[#17130f]/95 p-3 backdrop-blur">
              <button
                onClick={runCompile}
                disabled={errors.length > 0}
                className={`w-full rounded-lg px-3 py-2 text-[12px] font-bold transition-colors ${
                  errors.length > 0
                    ? "cursor-not-allowed bg-[#241c14] text-[#57534E]"
                    : "bg-amber-500 text-[#0C0A09] hover:bg-amber-400"
                }`}
              >
                {compiled ? "Compile again" : "Compile"}
              </button>

              {compiled && (
                <div
                  className={`mt-2 rounded-lg border p-2.5 ${
                    compiled.ok ? "border-teal-400/30 bg-teal-400/5" : "border-red-500/30 bg-red-500/5"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span
                      className={`text-[11px] font-bold uppercase tracking-wide ${
                        compiled.ok ? "text-teal-300" : "text-red-300"
                      }`}
                    >
                      {compiled.ok ? "Compiled" : `${compiled.errors.length} problem${compiled.errors.length === 1 ? "" : "s"}`}
                    </span>
                    {compiled.ok && compiled.bytes && (
                      <span className="font-mono text-[10px] tabular-nums text-[#78716C]">
                        {compiled.nodeCount} blocks &middot; {compiled.bytes.length} bytes
                      </span>
                    )}
                  </div>

                  {compiled.errors.map((e, i) => (
                    <p key={i} className="mt-1 text-[11px] leading-snug text-red-200/90">
                      {e}
                    </p>
                  ))}

                  {compiled.ok && (
                    <>
                      <p className="mt-1.5 text-[11px] leading-snug text-[#8A8079]">
                        {compiled.warnings.length > 0
                          ? `It builds, with ${compiled.warnings.length} thing${compiled.warnings.length === 1 ? "" : "s"} worth a second look above.`
                          : "No problems found. This is ready to go on chain."}
                      </p>
                      <button
                        disabled
                        title="The interpreter contract is not deployed yet, so nothing can launch from here."
                        className="mt-2 w-full cursor-not-allowed rounded-md border border-[#2a2119] bg-[#241c14] px-2 py-1.5 text-[11px] font-semibold text-[#57534E]"
                      >
                        Launch for 0.05 ETH &middot; not wired up yet
                      </button>
                    </>
                  )}
                </div>
              )}

              <div className="mt-2 border-t border-[#221b14] pt-2" />
              {errors.length > 0 ? (
                <>
                  <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-amber-400">
                    Not ready yet
                  </p>
                  <ul className="space-y-1">
                    {errors.map((e, i) => (
                      <li key={i} className="text-[11px] leading-snug text-[#C7C0B8]">
                        {e}
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <>
                  <div className="flex items-center justify-between">
                    <RiskChip level={caps?.risk ?? "safe"} />
                    <span className="font-mono text-[10px] tabular-nums text-[#78716C]">
                      {nodes.length}/{MAX_NODES} blocks
                    </span>
                  </div>
                  <ul className="mt-2 space-y-1">
                    {(caps?.findings ?? []).map((f, i) => (
                      <li key={i} className="flex gap-1.5 text-[11px] leading-snug text-[#8A8079]">
                        <span className="mt-[6px] h-1 w-1 shrink-0 rounded-full bg-[#57534E]" />
                        <span>{f}</span>
                      </li>
                    ))}
                  </ul>
                  {badWires.length > 0 && (
                    <div className="mt-2 space-y-1.5 border-t border-[#221b14] pt-2">
                      {badWires.map((b, i) => (
                        <button
                          key={i}
                          onClick={() => insertIfElse(b.targetId, b.paramIndex, b.sourceId)}
                          className="w-full rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1.5 text-left text-[11px] font-semibold text-amber-200 transition-colors hover:bg-amber-500/20"
                        >
                          Fix {b.label}: add an If / Else
                        </button>
                      ))}
                    </div>
                  )}
                  {warnings.length > 0 && (
                    <ul className="mt-2 space-y-1 border-t border-[#221b14] pt-2">
                      {warnings.map((w, i) => (
                        <li key={i} className="flex gap-1.5 text-[11px] leading-snug text-amber-200/80">
                          <span className="mt-[1px] shrink-0">!</span>
                          <span>{w}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                  {encoded && (
                    <>
                      <button
                        onClick={() => setShowBytes((v) => !v)}
                        className="mt-2 text-[10px] font-semibold text-[#78716C] underline decoration-[#2a2119] underline-offset-2 transition-colors hover:text-[#A8A29E]"
                      >
                        {showBytes ? "Hide" : "Show"} the on-chain data ({(encoded.length - 2) / 2} bytes)
                      </button>
                      {showBytes && (
                        <pre className="mt-1.5 max-h-28 overflow-auto whitespace-pre-wrap rounded-lg border border-[#221b14] bg-[#0C0A09] p-2 font-mono text-[9px] leading-relaxed text-[#57534E] [overflow-wrap:anywhere]">
                          {encoded}
                        </pre>
                      )}
                    </>
                  )}
                </>
              )}
            </div>
          </div>
        )}
      </aside>

      {/* ── readiness, across the foot of the canvas ─────────────────────── */}
      <div className="absolute bottom-3 left-3 right-3 z-20">
        <StatusBar
          setup={readiness.setup}
          compile={readiness.compile}
          checks={readiness.checks}
          right={
            <>
              {canFullscreen && (
              <button
                onClick={toggleFullscreen}
                title={fullscreen ? "Leave fullscreen (Esc)" : "Fill the screen"}
                className="rounded-md border border-[#2a2119] bg-[#241c14] px-2 py-1 text-[10px] font-semibold text-[#A8A29E] transition-colors hover:text-[#E8E1DF]"
              >
                {fullscreen ? "Exit full screen" : "Full screen"}
              </button>
              )}
              <button
                onClick={undo}
                title="Undo (Ctrl+Z)"
                className="rounded-md border border-[#2a2119] bg-[#241c14] px-2 py-1 text-[10px] font-semibold text-[#A8A29E] transition-colors hover:text-[#E8E1DF]"
              >
                Undo
              </button>
              <button
                onClick={redo}
                title="Redo (Ctrl+Y)"
                className="rounded-md border border-[#2a2119] bg-[#241c14] px-2 py-1 text-[10px] font-semibold text-[#A8A29E] transition-colors hover:text-[#E8E1DF]"
              >
                Redo
              </button>
              <button
                onClick={runCompile}
                disabled={errors.length > 0}
                className={`rounded-md px-2.5 py-1 text-[10px] font-bold transition-colors ${
                  errors.length > 0
                    ? "cursor-not-allowed bg-[#241c14] text-[#57534E]"
                    : "bg-amber-500 text-[#0C0A09] hover:bg-amber-400"
                }`}
              >
                Compile
              </button>
            </>
          }
        />
      </div>
    </div>
    </LiveValuesContext.Provider>
  );
}

/**
 * The verdict, as a trader would see it on the token page.
 *
 * Deliberately loud at the top end. A graph that can stop people selling based
 * on who they are is the shape of a honeypot, and burying that in grey body text
 * would make this editor complicit in whatever gets built with it.
 */
const RISK_STYLE: Record<RiskLevel, string> = {
  safe: "bg-teal-400/10 text-teal-300",
  notable: "bg-[#8A8079]/15 text-[#C7C0B8]",
  caution: "bg-amber-500/15 text-amber-300",
  severe: "bg-red-500/20 text-red-300",
};

function RiskChip({ level }: { level: RiskLevel }) {
  return (
    <span
      className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${RISK_STYLE[level]}`}
    >
      {RISK_LABEL[level]}
    </span>
  );
}
