/**
 * Collapsing a wallet's NFT positions into readable groups.
 *
 * A strategy deposit (AddLiquidityPanel's spot/curve/bidask/skew/optimize modes)
 * mints N sub-positions in ONE NPM.multicall — see lib/terminal/strategy.ts. The
 * NPM assigns `tokenId = _nextId++`, and a multicall is atomic, so those N NFTs
 * always land on N CONSECUTIVE token ids with nothing able to interleave. That
 * makes an id run the reliable fingerprint of one deployment.
 *
 * Why not tick adjacency: computeStrategy drops empty bins (bidask's low middle,
 * curve's far tails), so one deployment's ranges are not always contiguous. The
 * ids still are.
 *
 * The second blow-up mode is plain repeated adds over the SAME range from
 * separate transactions: not adjacent, not id-consecutive, just M identical
 * bands. Those collapse by exact range equality instead.
 *
 * Nothing here touches money — grouping is a display concern. Collect still runs
 * per tokenId through the page's single write path.
 */

/** The minimum a position must expose to be grouped. */
export interface GroupMember {
  id: bigint;
  tickLower: number;
  tickUpper: number;
  liquidity: bigint;
}

/**
 * - `run`   — consecutive token ids: one strategy deposit, N weighted bins.
 * - `stack` — repeated adds over an identical range.
 * - `single`— one lone position.
 */
export type GroupKind = "single" | "run" | "stack";

export interface PositionGroup<T> {
  key: string;
  kind: GroupKind;
  /** Members sorted by tickLower (so a run reads left-to-right across the range). */
  members: T[];
  /** The group's outer bounds: min tickLower, max tickUpper. */
  tickLower: number;
  tickUpper: number;
}

const byIdAsc = (a: GroupMember, b: GroupMember) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const byTickAsc = (a: GroupMember, b: GroupMember) => a.tickLower - b.tickLower || a.tickUpper - b.tickUpper;

/**
 * A real strategy deployment tiles its range: every bin is distinct and no two
 * overlap. Requiring that stops two unrelated single mints that happened to get
 * neighbouring ids (possible when the chain is quiet) from being fused into a
 * fake "strategy".
 */
function looksLikeTiling(run: GroupMember[]): boolean {
  const sorted = [...run].sort(byTickAsc);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].tickLower < sorted[i - 1].tickUpper) return false; // overlap
    if (sorted[i].tickLower === sorted[i - 1].tickLower && sorted[i].tickUpper === sorted[i - 1].tickUpper) return false; // duplicate
  }
  return true;
}

function makeGroup<T extends GroupMember>(kind: GroupKind, members: T[]): PositionGroup<T> {
  const sorted = [...members].sort(byTickAsc);
  return {
    key: sorted.map((m) => String(m.id)).join("-"),
    kind,
    members: sorted,
    tickLower: Math.min(...sorted.map((m) => m.tickLower)),
    tickUpper: Math.max(...sorted.map((m) => m.tickUpper)),
  };
}

/**
 * Group one pool's positions. Call with EVERY position in the pool (including
 * fully-withdrawn ones): a run is detected on the ids as minted, so filtering
 * dead bins out first would split one deployment into fragments. Filter the
 * members afterwards instead.
 */
export function groupPositions<T extends GroupMember>(items: T[]): PositionGroup<T>[] {
  if (items.length === 0) return [];

  // Pass 1: runs of consecutive token ids.
  const sorted = [...items].sort(byIdAsc);
  const runs: T[][] = [];
  let cur: T[] = [];
  for (const it of sorted) {
    const prev = cur[cur.length - 1];
    if (prev && it.id === prev.id + 1n) cur.push(it);
    else {
      if (cur.length > 0) runs.push(cur);
      cur = [it];
    }
  }
  if (cur.length > 0) runs.push(cur);

  const groups: PositionGroup<T>[] = [];
  const loose: T[] = [];
  for (const run of runs) {
    if (run.length > 1 && looksLikeTiling(run)) groups.push(makeGroup("run", run));
    else loose.push(...run);
  }

  // Pass 2: whatever is left, collapsed by identical range (repeated adds).
  const stacks = new Map<string, T[]>();
  for (const it of loose) {
    const k = `${it.tickLower}:${it.tickUpper}`;
    stacks.set(k, [...(stacks.get(k) ?? []), it]);
  }
  for (const members of stacks.values()) {
    groups.push(makeGroup(members.length > 1 ? "stack" : "single", members));
  }

  return groups;
}

/**
 * Name the shape of a run from its liquidity profile.
 *
 * computeStrategy mints bin i at L_i proportional to its weight w_i (every bin
 * is then scaled by the same constant), so the on-chain liquidity across a run
 * IS the weight curve the user picked — uniform, bell, U, or a ramp. Bin WIDTH
 * doesn't enter: L is set from the weight alone, not weight x width.
 *
 * Returns null when the profile doesn't clearly match one of the presets, so the
 * caller can fall back to a neutral geometric label. This is inference from
 * on-chain shape, never a recorded fact — the UI must say so.
 */
export type ShapeName = "Spot" | "Curve" | "Bid-Ask" | "Skew";

export function inferShape(members: GroupMember[]): ShapeName | null {
  if (members.length < 3) return null;
  const v = [...members].sort(byTickAsc).map((m) => Number(m.liquidity));
  const max = Math.max(...v);
  if (!(max > 0) || !isFinite(max)) return null;
  const w = v.map((x) => x / max);
  const n = w.length;
  const min = Math.min(...w);
  const tol = 0.05;

  // Uniform weights -> spot.
  if (min >= 0.8) return "Spot";

  // Monotone across the whole range -> a one-sided ladder.
  const rising = w.every((x, i) => i === 0 || x >= w[i - 1] - tol);
  const falling = w.every((x, i) => i === 0 || x <= w[i - 1] + tol);
  if (rising || falling) return "Skew";

  // Both edges heavy with a light middle -> bid-ask.
  const iMin = w.indexOf(min);
  if (iMin > 0 && iMin < n - 1 && w[0] >= 0.6 && w[n - 1] >= 0.6 && min <= 0.5) return "Bid-Ask";

  // Interior peak with light edges, rising then falling -> curve.
  const iMax = w.indexOf(1);
  if (iMax > 0 && iMax < n - 1 && Math.max(w[0], w[n - 1]) <= 0.6) {
    const up = w.slice(0, iMax + 1).every((x, i, a) => i === 0 || x >= a[i - 1] - tol);
    const down = w.slice(iMax).every((x, i, a) => i === 0 || x <= a[i - 1] + tol);
    if (up && down) return "Curve";
  }

  return null;
}
