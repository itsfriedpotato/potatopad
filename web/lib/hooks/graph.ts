// The node-graph model for PotatoPad's Uniswap v4 hook composer.
//
// THIS MODULE IS THE SINGLE SOURCE OF TRUTH. The editor renders from it, the
// preview and scenario runner compute with it, and `GraphInterpreter.sol` is a
// port of `evalNode` below. Same trick as lib/terminal/strategy.ts, where
// `strategyPreview()` and `computeStrategy()` share one tiling loop so the drawn
// shape provably matches what gets minted — except here the stake is higher. If
// the preview and the chain ever disagree, the editor lied to someone about what
// their coin does.
//
// ─────────────────────────────────────────────────────────────────────────────
// THE SAFETY POSITION, AND WHY IT CHANGED
//
// An earlier version of this file allowed only fee changes, so that a stranger's
// graph was structurally incapable of harm. That was too small an idea: it ruled
// out most of what makes hooks interesting, and Uniswap v4 pools allow exactly
// ONE hook contract each, so a narrow vocabulary is not something a creator can
// work around by adding a second hook.
//
// The vocabulary is now open — including the genuinely dangerous parts: blocking
// a trade, and taking a cut of one. Safety is no longer achieved by making harm
// inexpressible. It is achieved by making it LEGIBLE:
//
//   · `analyze()` reads a graph back and reports what it can actually do —
//     whether it can block trades, whether it can take tokens, the highest fee it
//     could ever charge, and whether it branches on who is trading.
//   · That last one is the honeypot signature. A honeypot is almost always
//     "if the seller is the creator, allow, otherwise block". A graph that reads
//     IS_CREATOR *and* can block is flagged `severe`, loudly, in the editor and
//     on the token page.
//   · The interpreter still never reverts of its own accord. Blocking is an
//     EFFECT the graph returns, which the hook contract acts on deliberately, so
//     a malformed graph degrades instead of bricking the pool.
//
// The rule to keep: anything added here must be analyzable. An opcode whose
// consequences cannot be summarised for a trader does not belong in the palette.

export const GRAPH_VERSION = 2;

/** Hard cap on nodes per graph. Bounds gas and the decoder's work. */
export const MAX_NODES = 32;

/**
 * Ceiling on any fee a graph can produce, in pips (1e-6). 500_000 = 50%.
 *
 * Enforced in Solidity too, so this constant is a UI courtesy rather than the
 * guarantee. It exists because an unbounded fee is a honeypot wearing a hat: at
 * 100% a "sale" returns nothing, which is indistinguishable from being blocked.
 */
export const MAX_FEE_PIPS = 500_000;

/** Ceiling on the cut a graph can take from a swap, in basis points. 1000 = 10%. */
export const MAX_CUT_BPS = 1_000;

/** Uniswap's own fee ceiling, for reference. */
export const UNISWAP_MAX_FEE_PIPS = 1_000_000;

/* ───────────────────────────────────────────────────────────────── opcodes ── */

export const OP = {
  // ── INPUT: facts about this swap. None makes an external call. ──────────
  CONST: 0x01,
  BLOCKS_SINCE_LAUNCH: 0x02,
  SECONDS_SINCE_LAUNCH: 0x03,
  IS_SELL: 0x04,
  SWAP_SIZE: 0x05,
  PRICE_CHANGE_BPS: 0x06,
  WALLET_BALANCE: 0x07,
  WALLET_HELD_BLOCKS: 0x08,
  IS_CREATOR: 0x09,
  TRADE_COUNT: 0x0a,
  HOLDER_COUNT: 0x0b,
  DICE: 0x0c,

  // ── TRANSFORM: pure integer math. ───────────────────────────────────────
  RAMP: 0x20,
  CLAMP: 0x21,
  IF_ELSE: 0x22,
  SCALE: 0x23,
  ADD: 0x24,
  SUB: 0x25,
  MUL: 0x26,
  DIV: 0x27,
  GREATER: 0x28,
  LESS: 0x29,
  EQUALS: 0x2a,
  AND: 0x2b,
  OR: 0x2c,
  NOT: 0x2d,
  MIN: 0x2e,
  MAX: 0x2f,

  // ── ACTION: the things a graph can actually cause. ──────────────────────
  SET_FEE: 0x40,
  BLOCK_IF: 0x41,
  TAKE_CUT: 0x42,
  AWARD_POINTS: 0x43,
} as const;

export type Opcode = (typeof OP)[keyof typeof OP];
export type NodeKind = "input" | "transform" | "action";

/** Where a TAKE_CUT sends what it takes. */
export const CUT_DEST = { TREASURY: 0, BURN: 1, HOLDERS: 2 } as const;
export const CUT_DEST_LABEL: Record<number, string> = {
  0: "the treasury",
  1: "the burn address",
  2: "holders",
};

/** One argument: a literal, or the output of an earlier node. */
export type Arg = { kind: "literal"; value: bigint } | { kind: "ref"; node: number };

export interface GraphNode {
  op: Opcode;
  args: Arg[];
}

export interface Graph {
  version: number;
  nodes: GraphNode[];
}

/* ──────────────────────────────────────────────────────────────── catalog ── */

export type ParamUnit = "percent" | "bps" | "raw" | "dest";

export interface OpSpec {
  op: Opcode;
  kind: NodeKind;
  label: string;
  /** One line for someone who has never written a contract. */
  blurb: string;
  params: string[];
  paramUnits?: ParamUnit[];
  /** True for the two capabilities that can cost a trader money. */
  dangerous?: boolean;
  /** Longer help, shown when the block is selected. */
  help?: string;
  /**
   * What this block's OUTPUT is measured in, shown as a suffix wherever that
   * output lands.
   *
   * Without this, a Ramp fed by Blocks Since Launch showed `input 25` directly
   * above `start at 25 %` — two unrelated 25s reading as if the input were the
   * percentage. The number was right and the display was a trap.
   */
  outputUnit?: string;
}

export const CATALOG: Record<Opcode, OpSpec> = {
  /* ── inputs ──────────────────────────────────────────────────────────── */
  [OP.CONST]: {
    op: OP.CONST, kind: "input", label: "Number",
    blurb: "A fixed number you type in yourself.", params: ["value"],
  },
  [OP.BLOCKS_SINCE_LAUNCH]: {
    op: OP.BLOCKS_SINCE_LAUNCH, kind: "input", label: "Blocks Since Launch",
    blurb: "Blocks since the coin went live. Robinhood mines ~10 a second.", params: [],
      outputUnit: "blocks",
  },
  [OP.SECONDS_SINCE_LAUNCH]: {
    op: OP.SECONDS_SINCE_LAUNCH, kind: "input", label: "Seconds Since Launch",
    blurb: "Wall-clock seconds since launch.", params: [],
      outputUnit: "secs",
  },
  [OP.IS_SELL]: {
    op: OP.IS_SELL, kind: "input", label: "Is Sell",
    blurb: "Yes when someone is selling, no when they are buying.", params: [],
      outputUnit: "yes/no",
  },
  [OP.SWAP_SIZE]: {
    op: OP.SWAP_SIZE, kind: "input", label: "Trade Size",
    blurb: "How big this trade is, counted in thousandths of an ETH: a 0.5 ETH trade reads 500, a 2 ETH trade reads 2000.", params: [],
      outputUnit: "mETH",
  },
  [OP.PRICE_CHANGE_BPS]: {
    op: OP.PRICE_CHANGE_BPS, kind: "input", label: "Price Change",
    blurb: "How far price has moved since launch. 100 means up 1%, 10000 means up 100%. Goes negative when price is down.", params: [],
      outputUnit: "bps",
  },
  [OP.WALLET_BALANCE]: {
    op: OP.WALLET_BALANCE, kind: "input", label: "Their Bag",
    blurb: "How many whole tokens this wallet holds right now, before this trade.", params: [],
      outputUnit: "tokens",
  },
  [OP.WALLET_HELD_BLOCKS]: {
    op: OP.WALLET_HELD_BLOCKS, kind: "input", label: "How Long They Held",
    blurb: "Blocks since this wallet first bought. Robinhood mines ~10 a second, so a day is about 864,000.", params: [],
      outputUnit: "blocks",
  },
  [OP.IS_CREATOR]: {
    op: OP.IS_CREATOR, kind: "input", label: "Is The Creator",
    blurb: "Yes when the trader is the person who launched the coin.", params: [],
    help:
      "Reading this is fine on its own. Combined with Block Trade it is the classic honeypot shape — everyone else is stopped from selling while the creator is not — so a graph doing both is flagged severe.",
      outputUnit: "yes/no",
  },
  [OP.TRADE_COUNT]: {
    op: OP.TRADE_COUNT, kind: "input", label: "Trade Number",
    blurb: "How many trades this coin has seen, counting this one.", params: [],
      outputUnit: "trades",
  },
  [OP.HOLDER_COUNT]: {
    op: OP.HOLDER_COUNT, kind: "input", label: "Holder Count",
    blurb: "How many wallets currently hold the coin.", params: [],
      outputUnit: "wallets",
  },
  [OP.DICE]: {
    op: OP.DICE, kind: "input", label: "Dice Roll",
    blurb: "A random whole number from 0 up to sides minus one. Changes every block.", params: ["sides"],
    help:
      "Derived from block data, so it is unpredictable in advance but NOT secure randomness — a determined validator could influence it. Great for lotteries and jackpots, wrong for anything expensive.",
  },

  /* ── transforms ──────────────────────────────────────────────────────── */
  [OP.RAMP]: {
    op: OP.RAMP, kind: "transform", label: "Ramp",
    blurb: "Slides from one value to another as the input climbs from zero to ‘over’.",
    params: ["input", "start at", "end at", "over"], paramUnits: ["raw", "percent", "percent", "raw"],
    help: "At input 0 you get 'start at'. At input 'over' or beyond you get 'end at'. In between it slides evenly.",
  },
  [OP.CLAMP]: {
    op: OP.CLAMP, kind: "transform", label: "Clamp",
    blurb: "Holds a value between a floor and a ceiling, whatever comes in.",
    params: ["input", "never below", "never above"], paramUnits: ["raw", "percent", "percent"],
  },
  [OP.IF_ELSE]: {
    op: OP.IF_ELSE, kind: "transform", label: "If / Else",
    blurb: "Picks one value when the test says yes, another when it says no.",
    params: ["test", "if on", "if off"], paramUnits: ["raw", "percent", "percent"],
  },
  [OP.SCALE]: {
    op: OP.SCALE, kind: "transform", label: "Scale",
    blurb: "Multiplies then divides. Use it to convert one unit into another.",
    params: ["input", "multiply by", "divide by"],
  },
  [OP.ADD]: { op: OP.ADD, kind: "transform", label: "Add", blurb: "Adds the two together.", params: ["a", "b"] },
  [OP.SUB]: { op: OP.SUB, kind: "transform", label: "Subtract", blurb: "Takes b away from a. Can go negative.", params: ["a", "b"] },
  [OP.MUL]: { op: OP.MUL, kind: "transform", label: "Multiply", blurb: "Multiplies the two together.", params: ["a", "b"] },
  [OP.DIV]: { op: OP.DIV, kind: "transform", label: "Divide", blurb: "Divides a by b, rounding toward zero. Dividing by zero gives zero.", params: ["a", "b"] },
  [OP.GREATER]: {
    op: OP.GREATER, kind: "transform", label: "Is Bigger",
    blurb: "Yes when a is bigger than b.", params: ["a", "b"],
      outputUnit: "yes/no",
  },
  [OP.LESS]: {
    op: OP.LESS, kind: "transform", label: "Is Smaller",
    blurb: "Yes when a is smaller than b.", params: ["a", "b"],
      outputUnit: "yes/no",
  },
  [OP.EQUALS]: {
    op: OP.EQUALS, kind: "transform", label: "Is Equal",
    blurb: "Yes when a and b are exactly the same.", params: ["a", "b"],
      outputUnit: "yes/no",
  },
  [OP.AND]: {
    op: OP.AND, kind: "transform", label: "And",
    blurb: "Yes only when a and b are both yes.", params: ["a", "b"],
      outputUnit: "yes/no",
  },
  [OP.OR]: {
    op: OP.OR, kind: "transform", label: "Or",
    blurb: "Yes when either a or b is yes.", params: ["a", "b"],
      outputUnit: "yes/no",
  },
  [OP.NOT]: {
    op: OP.NOT, kind: "transform", label: "Not",
    blurb: "Turns yes into no, and no into yes.", params: ["input"],
      outputUnit: "yes/no",
  },
  [OP.MIN]: { op: OP.MIN, kind: "transform", label: "Smaller Of", blurb: "Gives whichever of the two is lower.", params: ["a", "b"] },
  [OP.MAX]: { op: OP.MAX, kind: "transform", label: "Bigger Of", blurb: "Gives whichever of the two is higher.", params: ["a", "b"] },

  /* ── actions ─────────────────────────────────────────────────────────── */
  [OP.SET_FEE]: {
    op: OP.SET_FEE, kind: "action", label: "Set Swap Fee",
    blurb: "The fee traders pay on this swap. Everything else feeds into here.", params: ["fee"], paramUnits: ["percent"],
  },
  [OP.BLOCK_IF]: {
    op: OP.BLOCK_IF, kind: "action", label: "Block Trade", dangerous: true,
    blurb: "Stops the trade dead when the test says yes.", params: ["when"],
    help:
      "The trade reverts and the trader keeps their tokens but loses the gas. Legitimate for cooldowns and max-buy limits. Also exactly what a honeypot does, so any coin using this is badged, and combining it with Is The Creator is flagged severe.",
  },
  [OP.TAKE_CUT]: {
    op: OP.TAKE_CUT, kind: "action", label: "Take A Cut", dangerous: true,
    blurb: "Skims part of the trade itself and sends it somewhere. 100 bps is 1%.",
    params: ["how much", "where"], paramUnits: ["bps", "dest"],
    help:
      "Taken from the swap itself, on top of the swap fee. Send it to the treasury, burn it, or share it with holders. Capped so a graph cannot swallow a trade whole.",
  },
  [OP.AWARD_POINTS]: {
    op: OP.AWARD_POINTS, kind: "action", label: "Award Points",
    blurb: "Adds to this wallet’s score. Moves no money at all.",
    params: ["points"],
    help:
      "Pure bookkeeping for leaderboards, airdrops and diamond-hands rewards. It moves no money and cannot fail, so it is always safe to combine with anything.",
  },
};

export const isKnownOp = (op: number): op is Opcode => op in CATALOG;
export const specOf = (op: number): OpSpec | undefined => CATALOG[op as Opcode];

/* ──────────────────────────────────────────────────────────────── context ── */

/** Everything a graph can see. Deliberately all local to the swap. */
export interface HookContext {
  blocksSinceLaunch: bigint;
  secondsSinceLaunch: bigint;
  isSell: boolean;
  /** Trade size in milli-ETH (1000 = 1 ETH). */
  swapSizeMilli: bigint;
  priceChangeBps: bigint;
  /** Whole tokens the trader already holds. */
  walletBalance: bigint;
  /** Blocks since the trader first bought. */
  walletHeldBlocks: bigint;
  isCreator: boolean;
  tradeCount: bigint;
  holderCount: bigint;
  /** Per-block entropy the DICE opcode derives from. */
  blockEntropy: bigint;
}

export const emptyContext = (over: Partial<HookContext> = {}): HookContext => ({
  blocksSinceLaunch: 0n,
  secondsSinceLaunch: 0n,
  isSell: false,
  swapSizeMilli: 0n,
  priceChangeBps: 0n,
  walletBalance: 0n,
  walletHeldBlocks: 0n,
  isCreator: false,
  tradeCount: 0n,
  holderCount: 0n,
  blockEntropy: 0n,
  ...over,
});

/* ───────────────────────────────────────────────────────────── validation ── */

export interface ValidationResult {
  ok: boolean;
  errors: string[];
}

/**
 * Refs may only point BACKWARDS. That single rule lets the interpreter be one
 * forward pass over an array rather than a graph walk with a visited set, which
 * is most of why this is cheap enough to run inside every swap. It also makes
 * cycles unrepresentable rather than merely rejected.
 */
export function validate(graph: Graph): ValidationResult {
  const errors: string[] = [];

  if (graph.version !== GRAPH_VERSION) {
    errors.push(`Unsupported graph version ${graph.version}, expected ${GRAPH_VERSION}.`);
  }
  if (graph.nodes.length === 0) errors.push("This graph is empty. Add a block that does something.");
  if (graph.nodes.length > MAX_NODES) {
    errors.push(`Too many blocks: ${graph.nodes.length}. The limit is ${MAX_NODES}.`);
  }

  let actions = 0;
  let feeActions = 0;
  graph.nodes.forEach((node, i) => {
    const spec = specOf(node.op);
    if (!spec) {
      errors.push(`Block ${i} has an unknown type (0x${node.op.toString(16)}).`);
      return;
    }
    if (spec.kind === "action") actions++;
    if (node.op === OP.SET_FEE) feeActions++;
    if (node.args.length !== spec.params.length) {
      errors.push(`"${spec.label}" needs ${spec.params.length} input(s), got ${node.args.length}.`);
    }
    node.args.forEach((arg, a) => {
      if (arg.kind !== "ref") return;
      if (arg.node < 0 || arg.node >= graph.nodes.length) {
        errors.push(`"${spec.label}" input "${spec.params[a] ?? a}" points at a block that does not exist.`);
      } else if (arg.node >= i) {
        errors.push(`"${spec.label}" input "${spec.params[a] ?? a}" points forwards, which would be a loop.`);
      }
    });
  });

  if (actions === 0) errors.push("Nothing here has an effect. Add a Result block.");
  if (feeActions > 1) errors.push("Only one Set Swap Fee block is allowed.");

  return { ok: errors.length === 0, errors };
}

/* ─────────────────────────────────────────────────────────────── encoding ── */

// graph := version:u8 · nodeCount:u8 · node*
// node  := opcode:u8  · argCount:u8  · arg*
// arg   := tag:u8 (0 literal, 1 ref) · value:int64 big-endian two's complement

const ARG_LITERAL = 0x00;
const ARG_REF = 0x01;

function writeInt64(out: number[], v: bigint): void {
  const u = BigInt.asUintN(64, v);
  for (let shift = 56n; shift >= 0n; shift -= 8n) out.push(Number((u >> shift) & 0xffn));
}

function readInt64(bytes: Uint8Array, at: number): bigint {
  let u = 0n;
  for (let i = 0; i < 8; i++) u = (u << 8n) | BigInt(bytes[at + i]);
  return BigInt.asIntN(64, u);
}

export function encode(graph: Graph): Uint8Array {
  const v = validate(graph);
  if (!v.ok) throw new Error(`Cannot encode an invalid graph: ${v.errors.join(" ")}`);

  const out: number[] = [graph.version & 0xff, graph.nodes.length & 0xff];
  for (const node of graph.nodes) {
    out.push(node.op & 0xff, node.args.length & 0xff);
    for (const arg of node.args) {
      out.push(arg.kind === "literal" ? ARG_LITERAL : ARG_REF);
      writeInt64(out, arg.kind === "literal" ? arg.value : BigInt(arg.node));
    }
  }
  return Uint8Array.from(out);
}

export function decode(bytes: Uint8Array): Graph {
  if (bytes.length < 2) throw new Error("Graph data is too short.");
  const version = bytes[0];
  const count = bytes[1];
  if (count > MAX_NODES) throw new Error(`Graph declares ${count} blocks, over the ${MAX_NODES} limit.`);

  const nodes: GraphNode[] = [];
  let p = 2;
  for (let i = 0; i < count; i++) {
    if (p + 2 > bytes.length) throw new Error(`Graph data ends inside block ${i}.`);
    const op = bytes[p++] as Opcode;
    const argCount = bytes[p++];
    const args: Arg[] = [];
    for (let a = 0; a < argCount; a++) {
      if (p + 9 > bytes.length) throw new Error(`Graph data ends inside an input of block ${i}.`);
      const tag = bytes[p++];
      const value = readInt64(bytes, p);
      p += 8;
      if (tag === ARG_REF) args.push({ kind: "ref", node: Number(value) });
      else if (tag === ARG_LITERAL) args.push({ kind: "literal", value });
      else throw new Error(`Block ${i} has an input with an unknown tag ${tag}.`);
    }
    nodes.push({ op, args });
  }
  return { version, nodes };
}

export const toHex = (bytes: Uint8Array): `0x${string}` =>
  `0x${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;

export const fromHex = (hex: string): Uint8Array => {
  const clean = hex.startsWith("0x") ? hex.slice(2) : hex;
  if (clean.length % 2 !== 0) throw new Error("Hex string has an odd length.");
  return Uint8Array.from(clean.match(/.{2}/g)?.map((h) => parseInt(h, 16)) ?? []);
};

/* ────────────────────────────────────────────────────────────── evaluation ── */

const bool = (b: boolean) => (b ? 1n : 0n);

/**
 * Evaluate ONE node. `GraphInterpreter.sol` mirrors this switch exactly.
 *
 * Two invariants keep the two implementations in step. Every value is a bigint,
 * so JS never drifts into float where Solidity has no floats at all. And BigInt
 * division truncates toward zero, which is what Solidity's signed `/` does — do
 * not "fix" a negative-division rounding case on one side only.
 *
 * Nothing here throws. Division by zero yields 0, degenerate ranges collapse to
 * a sane end of themselves. A hook that reverts bricks every swap in the pool,
 * so totality is not a nicety.
 */
function evalNode(op: Opcode, a: bigint[], ctx: HookContext): bigint {
  switch (op) {
    case OP.CONST: return a[0];
    case OP.BLOCKS_SINCE_LAUNCH: return ctx.blocksSinceLaunch;
    case OP.SECONDS_SINCE_LAUNCH: return ctx.secondsSinceLaunch;
    case OP.IS_SELL: return bool(ctx.isSell);
    case OP.SWAP_SIZE: return ctx.swapSizeMilli;
    case OP.PRICE_CHANGE_BPS: return ctx.priceChangeBps;
    case OP.WALLET_BALANCE: return ctx.walletBalance;
    case OP.WALLET_HELD_BLOCKS: return ctx.walletHeldBlocks;
    case OP.IS_CREATOR: return bool(ctx.isCreator);
    case OP.TRADE_COUNT: return ctx.tradeCount;
    case OP.HOLDER_COUNT: return ctx.holderCount;
    case OP.DICE: {
      const sides = a[0];
      if (sides <= 1n) return 0n;
      const m = ctx.blockEntropy % sides;
      return m < 0n ? m + sides : m;
    }

    case OP.RAMP: {
      const [x, from, to, over] = a;
      if (over <= 0n) return to;
      const t = x <= 0n ? 0n : x >= over ? over : x;
      return from + ((to - from) * t) / over;
    }
    case OP.CLAMP: {
      const [x, lo, hi] = a;
      const min = lo <= hi ? lo : hi;
      const max = lo <= hi ? hi : lo;
      return x < min ? min : x > max ? max : x;
    }
    case OP.IF_ELSE: return a[0] !== 0n ? a[1] : a[2];
    case OP.SCALE: {
      const [x, mul, div] = a;
      return div === 0n ? 0n : (x * mul) / div;
    }
    case OP.ADD: return a[0] + a[1];
    case OP.SUB: return a[0] - a[1];
    case OP.MUL: return a[0] * a[1];
    case OP.DIV: return a[1] === 0n ? 0n : a[0] / a[1];
    case OP.GREATER: return bool(a[0] > a[1]);
    case OP.LESS: return bool(a[0] < a[1]);
    case OP.EQUALS: return bool(a[0] === a[1]);
    case OP.AND: return bool(a[0] !== 0n && a[1] !== 0n);
    case OP.OR: return bool(a[0] !== 0n || a[1] !== 0n);
    case OP.NOT: return bool(a[0] === 0n);
    case OP.MIN: return a[0] < a[1] ? a[0] : a[1];
    case OP.MAX: return a[0] > a[1] ? a[0] : a[1];

    // Actions pass their primary input through so they can be inspected on the
    // canvas like any other node.
    case OP.SET_FEE:
    case OP.BLOCK_IF:
    case OP.TAKE_CUT:
    case OP.AWARD_POINTS:
      return a[0];

    default:
      return 0n; // unknown opcode contributes nothing rather than throwing
  }
}

/** Everything a graph can cause on one swap. */
export interface Effects {
  /** Fee in pips, already clamped to MAX_FEE_PIPS. */
  feePips: number;
  /** True when the graph stopped this trade. */
  blocked: boolean;
  /**
   * Every cut this swap takes, each keeping its own destination.
   *
   * An earlier version collapsed these into one bps total plus a single
   * destination, which silently discarded the destination of every cut after the
   * first — "burn 2% and send 1% to holders" quietly became 3% to the burn
   * address. A list is the only honest shape.
   */
  cuts: { dest: number; bps: number }[];
  /** Sum of every cut, clamped to MAX_CUT_BPS. Convenience for display. */
  cutBps: number;
  /** Points awarded to this wallet. */
  points: bigint;
  /** True when no SET_FEE ran, so the pool's own fee applies. */
  usedDefaultFee: boolean;
}

export interface SimulationResult extends Effects {
  /** Per-node outputs, so the editor can show live values on the wires. */
  values: bigint[];
}

const clampN = (v: bigint, lo: bigint, hi: bigint) => (v < lo ? lo : v > hi ? hi : v);

/**
 * Run a graph over one swap. Total by construction: every path returns, and
 * nothing here throws for a decoded graph.
 */
export function simulate(graph: Graph, ctx: HookContext): SimulationResult {
  const values: bigint[] = [];
  let fee: bigint | null = null;
  let blocked = false;
  const cuts: { dest: number; bps: number }[] = [];
  let points = 0n;

  for (let i = 0; i < graph.nodes.length && i < MAX_NODES; i++) {
    const node = graph.nodes[i];
    const args = node.args.map((arg) =>
      arg.kind === "literal"
        ? arg.value
        : // `validate` guarantees backwards refs, but `decode` accepts bytes from
          // anywhere, so an out-of-range ref reads as 0 rather than trusting it.
          arg.node >= 0 && arg.node < values.length
          ? values[arg.node]
          : 0n,
    );
    // Pad to the arity the opcode expects.
    //
    // `decode` will happily accept a SET_FEE declaring zero arguments, and
    // `evalNode` then read `a[0]` as `undefined`. Every comparison against
    // undefined is false, so the clamp fell through and `feePips` came back NaN;
    // `BigInt(NaN)` then threw and took the whole run with it. A zero-argument
    // BLOCK_IF had the quieter version: `undefined !== 0n` is true, so it
    // blocked every single trade.
    //
    // This is the totality guarantee the whole design rests on: the Solidity
    // twin reading past the end of an array is an out-of-bounds revert, and a
    // reverting hook bricks every swap in the pool. Bytes arrive from the chain,
    // not from the editor, so they cannot be assumed well formed.
    const arity = specOf(node.op)?.params.length ?? args.length;
    while (args.length < arity) args.push(0n);
    const out = evalNode(node.op, args, ctx);
    values.push(out);

    switch (node.op) {
      case OP.SET_FEE:
        fee = out;
        break;
      case OP.BLOCK_IF:
        if (out !== 0n) blocked = true;
        break;
      case OP.TAKE_CUT: {
        // Cuts accumulate and each keeps its own destination, so "burn 2% and
        // give holders 1%" does both. The TOTAL is bounded below, which is what
        // stops a graph swallowing a trade whole.
        const amount = clampN(args[0] ?? 0n, 0n, BigInt(MAX_CUT_BPS));
        if (amount > 0n) cuts.push({ dest: Number(clampN(args[1] ?? 0n, 0n, 2n)), bps: Number(amount) });
        break;
      }
      case OP.AWARD_POINTS:
        points += out > 0n ? out : 0n;
        break;
    }
  }

  const capped = fee === null ? 0n : clampN(fee, 0n, BigInt(MAX_FEE_PIPS));

  // Bound the TOTAL, then trim the individual cuts down proportionally from the
  // end, so the reported list always sums to the reported total.
  let running = 0;
  const bounded: { dest: number; bps: number }[] = [];
  for (const c of cuts) {
    const room = MAX_CUT_BPS - running;
    if (room <= 0) break;
    const bps = Math.min(c.bps, room);
    bounded.push({ dest: c.dest, bps });
    running += bps;
  }

  return {
    values,
    feePips: Number(capped),
    usedDefaultFee: fee === null,
    blocked,
    cuts: bounded,
    cutBps: running,
    points,
  };
}

/* ─────────────────────────────────────────────────────────────── analysis ── */

export type RiskLevel = "safe" | "notable" | "caution" | "severe";

export interface Capabilities {
  canBlockTrades: boolean;
  canTakeTokens: boolean;
  /** Highest fee this graph could ever charge, in pips. */
  maxFeePips: number;
  /** Largest cut it could take, in bps. */
  maxCutBps: number;
  readsWhoIsTrading: boolean;
  awardsPoints: boolean;
  usesRandomness: boolean;
  risk: RiskLevel;
  /** Plain sentences for a trader, worst first. */
  findings: string[];
}

/**
 * Read a graph back and say what it can actually do.
 *
 * This is the load-bearing feature of the whole open-vocabulary design. Because
 * anyone can build anything, the only honest defence is telling traders what
 * they are buying into — so this output belongs on the token page, not just in
 * the editor.
 *
 * `maxFeePips` is a genuine upper bound rather than a sample: it walks the graph
 * computing the maximum each node could produce, so a fee hidden behind a rare
 * condition is still reported. It is deliberately conservative and will
 * sometimes over-report, which is the correct direction to be wrong in.
 */
/**
 * "No sound ceiling exists for this value." Large enough that it clamps to the
 * fee cap at the end, and small enough that arithmetic on it cannot overflow
 * into something that wraps back around and looks small.
 */
const UNBOUNDED = 2n ** 80n;
const maxOfTwo = (a: bigint, b: bigint) => (a > b ? a : b);
const addBound = (a: bigint, b: bigint) =>
  a >= UNBOUNDED || b >= UNBOUNDED ? UNBOUNDED : a + b;

export function analyze(graph: Graph): Capabilities {
  const maxOf: bigint[] = [];
  let canBlock = false;
  let canCut = false;
  let readsWho = false;
  let points = false;
  let random = false;
  let maxFee = 0n;
  let maxCut = 0n;
  // Blocking that depends on who is trading is the honeypot signature.
  let blockDependsOnIdentity = false;

  const taintedByIdentity = new Set<number>();

  graph.nodes.forEach((node, i) => {
    const argMax = node.args.map((a) =>
      a.kind === "literal" ? a.value : a.node >= 0 && a.node < maxOf.length ? maxOf[a.node] : 0n,
    );
    const tainted = node.args.some((a) => a.kind === "ref" && taintedByIdentity.has(a.node));

    if (node.op === OP.IS_CREATOR) {
      readsWho = true;
      taintedByIdentity.add(i);
    } else if (tainted) {
      taintedByIdentity.add(i);
    }
    if (node.op === OP.DICE) random = true;

    // Upper bound per node.
    //
    // REGRESSION GUARD. This used to fall through to "the max of my arguments"
    // for anything without an explicit case, which is not a bound at all and was
    // wrong in the dangerous direction, twice over:
    //
    //   · SCALE had no case, so CONST 1000 -> SCALE(x100000, /1) -> SET_FEE was
    //     reported as a 10% ceiling while the graph actually charged the full
    //     50%. The trader-facing badge under-reported by 5x.
    //   · Every no-argument INPUT reduced an empty list to 0, so a graph as
    //     simple as Blocks Since Launch -> Set Swap Fee claimed a 0% ceiling.
    //
    // The rule now: if a sound bound cannot be computed, say UNBOUNDED. That
    // clamps to MAX_FEE at the end, so the badge over-reports. Over-reporting is
    // a creator complaining their coin looks scarier than it is. Under-reporting
    // is a trader getting charged five times what they were promised.
    let bound: bigint;
    switch (node.op) {
      // Yes/no answers are exactly 0 or 1.
      case OP.IS_SELL: case OP.IS_CREATOR:
      case OP.GREATER: case OP.LESS: case OP.EQUALS:
      case OP.AND: case OP.OR: case OP.NOT:
        bound = 1n; break;

      // Reads the chain. Nothing here has a ceiling we can know statically.
      case OP.BLOCKS_SINCE_LAUNCH: case OP.SECONDS_SINCE_LAUNCH:
      case OP.SWAP_SIZE: case OP.PRICE_CHANGE_BPS:
      case OP.WALLET_BALANCE: case OP.WALLET_HELD_BLOCKS:
      case OP.TRADE_COUNT: case OP.HOLDER_COUNT:
        bound = UNBOUNDED; break;

      case OP.CONST: bound = argMax[0]; break;
      // A roll is 0..sides-1, so it is bounded exactly when `sides` is.
      case OP.DICE: bound = argMax[0] >= UNBOUNDED ? UNBOUNDED : argMax[0] > 0n ? argMax[0] - 1n : 0n; break;

      // Picks one of two ends, so the higher end bounds it.
      case OP.RAMP: bound = maxOfTwo(argMax[1], argMax[2]); break;
      case OP.IF_ELSE: bound = maxOfTwo(argMax[1], argMax[2]); break;
      // evalNode swaps an inverted range, so either bound can be the ceiling.
      case OP.CLAMP: bound = maxOfTwo(argMax[1], argMax[2]); break;
      case OP.MIN: bound = argMax[0] < argMax[1] ? argMax[0] : argMax[1]; break;
      case OP.MAX: bound = maxOfTwo(argMax[0], argMax[1]); break;

      case OP.ADD: bound = addBound(argMax[0], argMax[1]); break;
      // Only sound when both sides are known non-negative; a negative operand
      // makes the product larger, and we track maxima only, never minima.
      case OP.MUL:
        bound = argMax[0] >= UNBOUNDED || argMax[1] >= UNBOUNDED || argMax[0] < 0n || argMax[1] < 0n
          ? UNBOUNDED : argMax[0] * argMax[1];
        break;
      // Subtracting a KNOWN non-negative literal cannot raise the maximum.
      // Anything else needs a minimum we do not have.
      case OP.SUB: {
        const b = node.args[1];
        bound = b?.kind === "literal" && b.value >= 0n ? argMax[0] : UNBOUNDED;
        break;
      }
      // Dividing by a KNOWN positive literal shrinks predictably. A divisor that
      // arrives on a wire could be 1, so it bounds nothing.
      case OP.DIV: {
        const d = node.args[1];
        bound = d?.kind === "literal" && d.value > 0n && argMax[0] < UNBOUNDED
          ? argMax[0] / d.value : UNBOUNDED;
        break;
      }
      case OP.SCALE: {
        const d = node.args[2];
        const scaled = addBound(argMax[0], 0n) >= UNBOUNDED || argMax[1] >= UNBOUNDED || argMax[0] < 0n || argMax[1] < 0n
          ? UNBOUNDED : argMax[0] * argMax[1];
        bound = d?.kind === "literal" && d.value > 0n && scaled < UNBOUNDED ? scaled / d.value : UNBOUNDED;
        break;
      }

      // Actions pass their first input through.
      case OP.SET_FEE: case OP.BLOCK_IF: case OP.TAKE_CUT: case OP.AWARD_POINTS:
        bound = argMax[0] ?? 0n; break;

      default: bound = UNBOUNDED; // an opcode nobody taught this function about
    }
    if (bound > UNBOUNDED) bound = UNBOUNDED;
    maxOf.push(bound);

    if (node.op === OP.SET_FEE && bound > maxFee) maxFee = bound;
    if (node.op === OP.BLOCK_IF) {
      canBlock = true;
      if (tainted) blockDependsOnIdentity = true;
    }
    if (node.op === OP.TAKE_CUT) {
      canCut = true;
      const c = argMax[0] ?? 0n;
      if (c > maxCut) maxCut = c;
    }
    if (node.op === OP.AWARD_POINTS) points = true;
  });

  const maxFeePips = Number(clampN(maxFee, 0n, BigInt(MAX_FEE_PIPS)));
  const maxCutBps = Number(clampN(maxCut, 0n, BigInt(MAX_CUT_BPS)));

  const findings: string[] = [];
  // Escalate through a rank rather than reassigning and re-comparing: the latter
  // lets TypeScript narrow `risk` to whatever was just assigned, which silently
  // turns the later guards into dead code.
  const RANK: Record<RiskLevel, number> = { safe: 0, notable: 1, caution: 2, severe: 3 };
  let risk: RiskLevel = "safe";
  const raise = (r: RiskLevel) => {
    if (RANK[r] > RANK[risk]) risk = r;
  };

  if (canBlock && blockDependsOnIdentity) {
    raise("severe");
    findings.push(
      "This can stop a trade based on WHO is trading. That is the shape of a honeypot: everyone else is prevented from selling while the creator is not.",
    );
  } else if (canBlock) {
    raise("caution");
    findings.push("This can stop a trade from happening. Traders lose the gas, but keep their tokens.");
  }

  if (canCut) {
    raise("caution");
    findings.push(
      `This takes up to ${(maxCutBps / 100).toFixed(2)}% out of each trade, on top of the swap fee, and sends it elsewhere.`,
    );
  }

  if (maxFeePips >= MAX_FEE_PIPS) {
    raise("caution");
    findings.push(`The fee can reach the ${(MAX_FEE_PIPS / 10_000).toFixed(0)}% ceiling, which is very high.`);
  } else if (maxFeePips > 100_000) {
    raise("notable");
    findings.push(`The fee can reach ${(maxFeePips / 10_000).toFixed(2)}%.`);
  } else if (maxFeePips > 0) {
    findings.push(`The fee never goes above ${(maxFeePips / 10_000).toFixed(2)}%.`);
  }

  if (random) {
    raise("notable");
    findings.push("Some of what this does depends on a dice roll, so two identical trades can differ.");
  }
  if (points) findings.push("It keeps score for wallets. That costs nobody anything.");
  if (!canBlock && !canCut) findings.push("It cannot stop a trade or take anyone's tokens.");

  return {
    canBlockTrades: canBlock,
    canTakeTokens: canCut,
    maxFeePips,
    maxCutBps,
    readsWhoIsTrading: readsWho,
    awardsPoints: points,
    usesRandomness: random,
    risk,
    findings,
  };
}

export const RISK_LABEL: Record<RiskLevel, string> = {
  safe: "Safe",
  notable: "Worth knowing",
  caution: "Handle with care",
  severe: "Honeypot shape",
};

/* ───────────────────────────────────────────────────────────────── presets ── */

export const pctToPips = (pct: number): bigint => BigInt(Math.round(pct * 10_000));
export const pipsToPct = (pips: number): number => pips / 10_000;

const lit = (v: bigint | number): Arg => ({ kind: "literal", value: BigInt(v) });
const ref = (n: number): Arg => ({ kind: "ref", node: n });

export interface Preset {
  id: string;
  label: string;
  blurb: string;
  build: () => Graph;
}

export const PRESETS: Preset[] = [
  {
    id: "antisnipe",
    label: "Anti-snipe",
    blurb: "Opens at 25% and settles to 1% over the first 50 blocks.",
    build: () => ({
      version: GRAPH_VERSION,
      nodes: [
        { op: OP.BLOCKS_SINCE_LAUNCH, args: [] },
        { op: OP.RAMP, args: [ref(0), lit(pctToPips(25)), lit(pctToPips(1)), lit(50)] },
        { op: OP.SET_FEE, args: [ref(1)] },
      ],
    }),
  },
  {
    id: "selltax",
    label: "Sell tax",
    blurb: "Sells pay 5%, buys pay 1%.",
    build: () => ({
      version: GRAPH_VERSION,
      nodes: [
        { op: OP.IS_SELL, args: [] },
        { op: OP.IF_ELSE, args: [ref(0), lit(pctToPips(5)), lit(pctToPips(1))] },
        { op: OP.SET_FEE, args: [ref(1)] },
      ],
    }),
  },
  {
    id: "whale",
    label: "Whale tax",
    blurb: "Fee climbs with trade size, from 1% up to 10%.",
    build: () => ({
      version: GRAPH_VERSION,
      nodes: [
        { op: OP.SWAP_SIZE, args: [] },
        { op: OP.RAMP, args: [ref(0), lit(pctToPips(1)), lit(pctToPips(10)), lit(5_000)] },
        { op: OP.SET_FEE, args: [ref(1)] },
      ],
    }),
  },
  {
    id: "diamond",
    label: "Diamond hands",
    blurb: "Hold a day and your sell fee drops to nothing. Points for holding.",
    build: () => ({
      version: GRAPH_VERSION,
      nodes: [
        { op: OP.WALLET_HELD_BLOCKS, args: [] },
        { op: OP.RAMP, args: [ref(0), lit(pctToPips(10)), lit(0), lit(864_000)] },
        { op: OP.SET_FEE, args: [ref(1)] },
        { op: OP.SCALE, args: [ref(0), lit(1), lit(100)] },
        { op: OP.AWARD_POINTS, args: [ref(3)] },
      ],
    }),
  },
  {
    id: "burn",
    label: "Deflationary",
    blurb: "Burns 2% of every sell, forever.",
    build: () => ({
      version: GRAPH_VERSION,
      nodes: [
        { op: OP.IS_SELL, args: [] },
        { op: OP.IF_ELSE, args: [ref(0), lit(200), lit(0)] },
        { op: OP.TAKE_CUT, args: [ref(1), lit(CUT_DEST.BURN)] },
        { op: OP.SET_FEE, args: [lit(pctToPips(1))] },
      ],
    }),
  },
  {
    id: "jackpot",
    label: "Jackpot",
    blurb: "A 1-in-100 trade pays no fee at all. Everyone else pays 3%.",
    build: () => ({
      version: GRAPH_VERSION,
      nodes: [
        { op: OP.DICE, args: [lit(100)] },
        { op: OP.EQUALS, args: [ref(0), lit(0)] },
        { op: OP.IF_ELSE, args: [ref(1), lit(0), lit(pctToPips(3))] },
        { op: OP.SET_FEE, args: [ref(2)] },
      ],
    }),
  },
  {
    id: "cooldown",
    label: "Cooldown",
    blurb: "Blocks selling until a wallet has held for 100 blocks. Uses Block Trade.",
    build: () => ({
      version: GRAPH_VERSION,
      nodes: [
        { op: OP.WALLET_HELD_BLOCKS, args: [] },
        { op: OP.LESS, args: [ref(0), lit(100)] },
        { op: OP.IS_SELL, args: [] },
        { op: OP.AND, args: [ref(1), ref(2)] },
        { op: OP.BLOCK_IF, args: [ref(3)] },
        { op: OP.SET_FEE, args: [lit(pctToPips(1))] },
      ],
    }),
  },
];

export const presetById = (id: string) => PRESETS.find((p) => p.id === id);

/* ─────────────────────────────────────────────────────────────────── lint ── */

/** Ops that answer yes/no, so they only ever produce 1 or 0. */
const YES_NO_OPS = new Set<number>([
  OP.IS_SELL, OP.IS_CREATOR, OP.GREATER, OP.LESS, OP.EQUALS, OP.AND, OP.OR, OP.NOT,
]);

/** Params that are read as a fee or a cut, so a bare 1 or 0 there is a mistake. */
const MONEY_PARAM: Partial<Record<Opcode, number[]>> = {
  [OP.SET_FEE]: [0],
  [OP.TAKE_CUT]: [0],
  [OP.RAMP]: [1, 2],
  [OP.CLAMP]: [1, 2],
};

/**
 * Warnings: things that compile and run, but almost certainly are not what was
 * meant. Separate from `validate` on purpose — these must never block a launch,
 * only explain.
 *
 * The first rule exists because it is the mistake everyone makes on their first
 * graph: wire "Is Bigger" straight into the fee and wonder why the fee is
 * 0.0001%. A comparison answers yes or no; turning that answer into two
 * different fees is what If / Else is for.
 */
export function lint(graph: Graph): string[] {
  const warnings: string[] = [];

  graph.nodes.forEach((node) => {
    const moneyParams = MONEY_PARAM[node.op];
    if (!moneyParams) return;
    const spec = specOf(node.op);
    node.args.forEach((arg, i) => {
      if (arg.kind !== "ref" || !moneyParams.includes(i)) return;
      const src = graph.nodes[arg.node];
      if (!src || !YES_NO_OPS.has(src.op)) return;
      const srcLabel = specOf(src.op)?.label ?? "That block";
      warnings.push(
        `"${srcLabel}" answers yes or no, so it feeds ${spec?.label ?? "this"} a 1 or a 0 rather than a real amount. ` +
          `Put an If / Else in between and give it the two values you actually want.`,
      );
    });
  });

  // A graph that reads something and never uses it is usually a half-finished
  // thought rather than a bug, but it is worth saying out loud.
  const used = new Set<number>();
  graph.nodes.forEach((n) => n.args.forEach((a) => a.kind === "ref" && used.add(a.node)));
  graph.nodes.forEach((n, i) => {
    if (specOf(n.op)?.kind === "action") return;
    if (!used.has(i)) warnings.push(`"${specOf(n.op)?.label ?? "A block"}" is not wired into anything, so it does nothing.`);
  });

  return warnings;
}

/* ────────────────────────────────────────────────────────────────── compile ── */

export interface CompileResult {
  ok: boolean;
  /** Blocking problems. Non-empty means `bytes` is null and nothing can launch. */
  errors: string[];
  /** Compiles fine, probably not what was meant. Never blocks. */
  warnings: string[];
  /** What the graph can do, for the badge that follows the coin onto its page. */
  capabilities: Capabilities | null;
  /** The encoded graph, or null when it did not compile. */
  bytes: Uint8Array | null;
  hex: `0x${string}` | null;
  nodeCount: number;
}

/**
 * The single entry point between "someone is drawing" and "this can go on chain".
 *
 * Everything a launch depends on is decided here and nowhere else — validation,
 * warnings, the capability analysis that becomes the trader-facing badge, and the
 * bytes themselves. Having one function own that means the launch path cannot
 * accidentally skip a check that the editor happened to run, which is exactly the
 * class of mistake that ships a honeypot with a clean label on it.
 *
 * Note it never throws: a caller gets `ok: false` and a list, not an exception.
 */
export function compile(graph: Graph | null): CompileResult {
  if (!graph) {
    return {
      ok: false,
      errors: ["There is nothing to compile yet."],
      warnings: [],
      capabilities: null,
      bytes: null,
      hex: null,
      nodeCount: 0,
    };
  }

  const { errors } = validate(graph);
  const warnings = errors.length === 0 ? lint(graph) : [];

  if (errors.length > 0) {
    return { ok: false, errors, warnings, capabilities: null, bytes: null, hex: null, nodeCount: graph.nodes.length };
  }

  let bytes: Uint8Array | null = null;
  try {
    bytes = encode(graph);
  } catch (e) {
    // `validate` passed but encoding did not, which means the two disagree.
    // Surface it rather than swallowing it — that is a bug in this module.
    return {
      ok: false,
      errors: [`Could not encode this graph: ${e instanceof Error ? e.message : String(e)}`],
      warnings,
      capabilities: null,
      bytes: null,
      hex: null,
      nodeCount: graph.nodes.length,
    };
  }

  return {
    ok: true,
    errors: [],
    warnings,
    capabilities: analyze(graph),
    bytes,
    hex: toHex(bytes),
    nodeCount: graph.nodes.length,
  };
}
