// A deterministic multi-swap scenario runner for the Hook Lab.
//
// `simulate()` in graph.ts answers "what does this graph do to ONE trade", which
// is enough to catch a broken graph and nowhere near enough to catch a bad idea.
// The interesting failures are all about state carried between trades: a
// cooldown that in practice stops most real traffic, a fee curve nobody can
// afford to sell into, a cut that quietly earns more than the pool does. None of
// those is visible one swap at a time.
//
// So this builds a small world (wallets, bags, a price) and walks a sequence of
// swaps through it, calling the SAME `simulate()` the contract mirrors on every
// one. Nothing here re-implements graph evaluation. If it did, then the day
// someone changed RAMP this file would keep confidently reporting the old
// behaviour, which is worse than having no simulator at all.
//
// ─────────────────────────────────────────────────────────────────────────────
// THE RULE EVERYTHING ELSE HANGS OFF: A BLOCKED SWAP DID NOT HAPPEN.
//
// It moves no price, moves no tokens, does not advance the wallet's holding
// clock and is not volume. It counts as an ATTEMPT and nothing else. Every
// honest number about a blocking graph depends on getting that one thing right,
// because a blocking graph that still "earned fees" in the report would make a
// honeypot look profitable for its holders.
//
// The world model is a shape model, not a pricing oracle. Price responds to net
// buy pressure with the right sign and a believable magnitude so that a graph
// reading PRICE_CHANGE_BPS is genuinely exercised. It is not an attempt to
// predict what a pool would do.

import {
  CUT_DEST,
  GRAPH_VERSION,
  MAX_CUT_BPS,
  MAX_FEE_PIPS,
  OP,
  simulate,
  type Graph,
  type HookContext,
  type SimulationResult,
} from "./graph";

/* ──────────────────────────────────────────────────────────────── the API ── */

export interface ScenarioConfig {
  /** Total quote volume across the whole run, in milli-ETH (1000 = 1 ETH). */
  totalVolumeMilli: bigint;
  /** How many swaps to model. */
  swapCount: number;
  /** Wall-clock span the swaps are spread over. */
  durationSeconds: number;
  /** 0..1, fraction of swaps that are sells. */
  sellRatio: number;
  /** Distinct traders in the run. */
  walletCount: number;
  /** Makes the whole run reproducible. */
  seed: number;
}

export interface SwapOutcome {
  index: number;
  /** Blocks since launch at this swap. Robinhood mines ~10 a second. */
  blockNumber: bigint;
  secondsSinceLaunch: bigint;
  /** Index into the simulated wallet set. Wallet 0 is the creator. */
  wallet: number;
  isSell: boolean;
  sizeMilli: bigint;
  /**
   * What the graph charged, in pips.
   *
   * On a BLOCKED row this is what the graph DECIDED, not what anyone paid, and
   * the same goes for `cuts` and `points`. Nothing on a blocked row reaches the
   * totals, so summing these columns yourself will not match `totals`. Filter on
   * `blocked` first.
   */
  feePips: number;
  /** The graph stopped this trade. Nothing about the world changed. */
  blocked: boolean;
  cuts: { dest: number; bps: number }[];
  points: bigint;
  /** Price at the moment of this swap, before it executed. */
  priceChangeBps: bigint;
}

export interface ScenarioTotals {
  /** Volume that actually executed. Blocked swaps excluded. */
  volumeMilli: bigint;
  /** Everything that was tried, blocked or not. Equals the configured total. */
  attemptedVolumeMilli: bigint;
  /** The swap fee, which is LP revenue. */
  lpFeesMilli: bigint;
  /**
   * What Take A Cut skimmed out of the trades themselves.
   *
   * Kept strictly separate from `lpFeesMilli` because it is different money
   * going to different people. Adding the two together would tell a liquidity
   * provider they earned money that went to a burn address.
   */
  hookChargesMilli: bigint;
  byDest: { treasuryMilli: bigint; burnMilli: bigint; holdersMilli: bigint };
  blockedCount: number;
  pointsAwarded: bigint;
  /**
   * Mean fee across EXECUTED swaps, in pips. Zero when nothing executed, which
   * means "no trade got through", not "trading was free".
   */
  avgFeePips: number;
  /** Highest fee any executed swap paid. Zero when nothing executed. */
  maxFeePips: number;
}

export interface ScenarioResult {
  /** The config as it was actually run, after clamping. Never the caller's object. */
  config: ScenarioConfig;
  swaps: SwapOutcome[];
  totals: ScenarioTotals;
  /** Plain-language observations about what the run revealed. Worst first. */
  findings: string[];
}

/**
 * A hot launch: 200 trades in the first minute across 25 wallets.
 *
 * Deliberately dense. Wallets come back around every few seconds, which is the
 * only regime where a cooldown, a holding clock or an opening fee window shows
 * up at all. A sleepier default would make every graph look harmless on first
 * load, which is the exact failure this engine exists to prevent.
 */
export const DEFAULT_SCENARIO: ScenarioConfig = {
  totalVolumeMilli: 20_000n,
  swapCount: 200,
  durationSeconds: 60,
  sellRatio: 0.45,
  walletCount: 25,
  seed: 7,
};

/* ────────────────────────────────────────────────────────────── constants ── */

/** Robinhood mines ~10 blocks a second, so one block is one tenth of a second. */
export const BLOCKS_PER_SECOND = 10n;

/** Wallet 0 launched the coin, so IS_CREATOR is true for it and nobody else. */
export const CREATOR_WALLET = 0;

// Bounds on the run itself. A scenario is a UI affordance, and the editor calls
// it on every keystroke, so the work has to stay bounded no matter what arrives.
const MAX_SWAPS = 5_000;
const MAX_WALLETS = 500;
const MAX_DURATION_SECONDS = 30 * 24 * 3_600;
const MAX_VOLUME_MILLI = 1_000_000_000n;

/** Price is carried at 1e12 to 1, so a 0.1% move survives integer truncation. */
const PRICE_ONE = 10n ** 12n;
const PRICE_FLOOR = PRICE_ONE / 1_000n;
const PRICE_CEIL = PRICE_ONE * 1_000_000n;

/** Tokens one milli-ETH buys at launch. Sets the scale WALLET_BALANCE reads. */
const TOKENS_PER_MILLI_AT_LAUNCH = 100_000n;

/**
 * Money is added up in micro-ETH and only rounded down to milli at the end.
 *
 * Rounding every swap to milli first looked harmless and was not: 1% of a 0.03
 * ETH trade is 0.3 milli, which truncates to nothing, and across a run of small
 * trades that under-reported LP fees by a third. Under-reporting what a graph
 * earns is exactly the wrong direction for this tool to be wrong in.
 */
const MICRO_PER_MILLI = 1_000n;

/** Smallest pool depth, so a tiny run does not move price to the moon. */
const MIN_DEPTH_MILLI = 1_000n;

/** At most this many findings, so the panel stays readable. */
const MAX_FINDINGS = 6;

/* ─────────────────────────────────────────────────── deterministic noise ── */

/**
 * mulberry32. Every step is an exact 32-bit integer operation, so the stream is
 * identical on every engine, which is what makes a reported run reproducible
 * from its seed alone rather than only within one browser.
 */
function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const u64 = (v: bigint) => BigInt.asUintN(64, v);

/**
 * Entropy for the DICE opcode, keyed on the BLOCK and never on the swap index.
 *
 * That is how a chain behaves and it matters: at ten blocks a second, several
 * trades land in one block and therefore share one dice roll, so a "1 in 100"
 * jackpot pays every trade in a winning block. Mixing the index in here would
 * hide that, and hiding it would make the simulator flatter than reality.
 */
function blockEntropyFor(seed: number, block: bigint): bigint {
  let x = u64(block * 0x9e3779b97f4a7c15n + BigInt(seed >>> 0) * 0xbf58476d1ce4e5b9n + 1n);
  x = u64((x ^ (x >> 30n)) * 0xbf58476d1ce4e5b9n);
  x = u64((x ^ (x >> 27n)) * 0x94d049bb133111ebn);
  return x ^ (x >> 31n);
}

/* ───────────────────────────────────────────────────────── config hygiene ── */

const clampBig = (v: bigint, lo: bigint, hi: bigint) => (v < lo ? lo : v > hi ? hi : v);

function intIn(v: unknown, lo: number, hi: number, fallback: number): number {
  // Number.isFinite first: Math.min/Math.max propagate NaN happily, and TypeScript
  // will not stop a NaN that arrived from a parsed input field or stored JSON.
  if (typeof v !== "number" || !Number.isFinite(v)) return fallback;
  const n = Math.trunc(v);
  return n < lo ? lo : n > hi ? hi : n;
}

const ratioIn = (v: unknown): number =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;

const seedIn = (v: unknown): number =>
  typeof v === "number" && Number.isFinite(v) ? Math.trunc(v) >>> 0 : 0;

/**
 * Read a milli-ETH amount that may not have survived a round trip.
 *
 * JSON cannot hold a bigint, so a config that went through localStorage or an
 * URL comes back with a string or a number where this type says bigint. Coercing
 * beats throwing: a saved scenario should reopen, not explode.
 */
function toMilli(v: unknown): bigint {
  if (typeof v === "bigint") return v;
  if (typeof v === "number") return Number.isFinite(v) ? BigInt(Math.trunc(v)) : 0n;
  if (typeof v === "string" && /^-?\d+$/.test(v.trim())) return BigInt(v.trim());
  return 0n;
}

function normalizeConfig(config: ScenarioConfig): ScenarioConfig {
  const swapCount = intIn(config?.swapCount, 0, MAX_SWAPS, 0);
  return {
    // A run with no swaps has no volume. Zeroing it here rather than passing the
    // caller's number through keeps `attemptedVolumeMilli === totalVolumeMilli`
    // unconditionally true, so anything downstream can reconcile the books
    // without a special case for the empty run.
    totalVolumeMilli: swapCount === 0 ? 0n : clampBig(toMilli(config?.totalVolumeMilli), 0n, MAX_VOLUME_MILLI),
    swapCount,
    durationSeconds: intIn(config?.durationSeconds, 0, MAX_DURATION_SECONDS, 0),
    sellRatio: ratioIn(config?.sellRatio),
    walletCount: intIn(config?.walletCount, 1, MAX_WALLETS, 1),
    seed: seedIn(config?.seed),
  };
}

/* ───────────────────────────────────────────────────────────── the plan ── */

interface PlannedSwap {
  block: bigint;
  sizeMilli: bigint;
  /** What the traffic wanted. A sell with nobody holding becomes a buy. */
  wantsSell: boolean;
  /** 0..1, used to pick a wallet once the world says which ones exist. */
  pick: number;
}

/**
 * The traffic, decided before any graph runs.
 *
 * Every random draw happens here, which means the plan depends on the config and
 * NOTHING else. Two different graphs therefore see the identical sequence of
 * trades, and any difference between their results is the graph rather than the
 * dice. That is the only way an A/B between two ideas means anything.
 */
function planSwaps(config: ScenarioConfig): PlannedSwap[] {
  const { swapCount, durationSeconds, totalVolumeMilli, sellRatio, seed } = config;
  if (swapCount <= 0) return [];

  const rand = makeRng(seed);
  const totalBlocks = BigInt(durationSeconds) * BLOCKS_PER_SECOND;
  const span = Number(totalBlocks);

  const blocks: bigint[] = [];
  for (let i = 0; i < swapCount; i++) {
    const jitter = rand();
    // The first trade is the launch trade. Pinning it to block 0 keeps the
    // opening conditions in every run instead of letting the jitter decide
    // whether an anti-snipe window was ever observed at all.
    const pos = i === 0 ? 0 : i + jitter;
    blocks.push(clampBig(BigInt(Math.round((span * pos) / swapCount)), 0n, totalBlocks));
  }

  // Sizes: mostly small with the occasional whale. Cubing a uniform draw skews
  // hard toward the small end, which is what real order flow looks like and what
  // makes a size-dependent fee curve interesting rather than uniform.
  const weights: bigint[] = [];
  let weightSum = 0n;
  for (let i = 0; i < swapCount; i++) {
    const u = rand();
    const w = BigInt(1 + Math.floor(u * u * u * 60));
    weights.push(w);
    weightSum += w;
  }
  // Allocate cumulatively so the parts add up to exactly the configured total
  // however the weights fall. Rounding each size on its own would leave a
  // remainder that quietly grows with swapCount.
  const sizes: bigint[] = [];
  let cum = 0n;
  let laid = 0n;
  for (let i = 0; i < swapCount; i++) {
    cum += weights[i];
    const upto = (totalVolumeMilli * cum) / weightSum;
    sizes.push(upto - laid);
    laid = upto;
  }

  // An exact count of sells rather than a coin flip per swap, so the configured
  // ratio is the ratio that ran and a small scenario is not dominated by
  // sampling noise.
  const wantsSell: boolean[] = new Array<boolean>(swapCount).fill(false);
  const sellCount = Math.min(swapCount, Math.round(swapCount * sellRatio));
  for (let i = 0; i < sellCount; i++) wantsSell[i] = true;
  for (let i = swapCount - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = wantsSell[i];
    wantsSell[i] = wantsSell[j];
    wantsSell[j] = tmp;
  }

  const picks: number[] = [];
  for (let i = 0; i < swapCount; i++) picks.push(rand());

  return blocks.map((block, i) => ({
    block,
    sizeMilli: sizes[i],
    wantsSell: wantsSell[i],
    pick: picks[i],
  }));
}

/* ──────────────────────────────────────────────────────────────── the run ── */

const percentOf = (part: number, whole: number) => (whole <= 0 ? 0 : Math.round((100 * part) / whole));

/** Milli-ETH into words. mETH is an internal unit and nobody thinks in it. */
function ethText(milli: bigint): string {
  const eth = Number(milli) / 1_000;
  if (eth >= 10) return `${eth.toFixed(1)} ETH`;
  if (eth >= 1) return `${eth.toFixed(2)} ETH`;
  return `${eth.toFixed(3)} ETH`;
}

function pctText(pips: number): string {
  // Round to the digits that will be shown BEFORE choosing the branch. Testing
  // the raw value instead let 9.9986% take the two-decimal path and then print
  // "10.00" trimmed to "10", so the branch and the digits disagreed.
  const shown = Number((pips / 10_000).toFixed(2));
  if (shown >= 10) return `${Math.round(shown)}%`;
  return `${shown.toFixed(2).replace(/\.?0+$/, "")}%`;
}

/**
 * What the graph decided, made safe to do arithmetic with.
 *
 * `simulate()` is total for a graph that passed `validate()`, but not for one
 * that came off the wire: `decode()` happily accepts a SET_FEE with no inputs,
 * `evalNode` reads its missing first argument as undefined, and the fee comes
 * back NaN. Converting that to a bigint throws, which would take this whole
 * report down over one malformed byte. So nothing from simulate() is trusted
 * until it has been through here.
 */
function safeEffects(r: SimulationResult): { feePips: number; cuts: { dest: number; bps: number }[]; points: bigint } {
  const fee = Number.isFinite(r.feePips) ? Math.trunc(r.feePips) : 0;
  const cuts: { dest: number; bps: number }[] = [];
  for (const c of r.cuts) {
    if (!Number.isFinite(c.bps) || c.bps <= 0) continue;
    const dest = c.dest === CUT_DEST.BURN || c.dest === CUT_DEST.HOLDERS ? c.dest : CUT_DEST.TREASURY;
    cuts.push({ dest, bps: Math.min(Math.trunc(c.bps), MAX_CUT_BPS) });
  }
  return {
    feePips: fee < 0 ? 0 : fee > MAX_FEE_PIPS ? MAX_FEE_PIPS : fee,
    cuts,
    points: typeof r.points === "bigint" && r.points > 0n ? r.points : 0n,
  };
}

/** Tokens a micro-ETH notional buys at the current price. */
const tokensFor = (micro: bigint, priceUnits: bigint): bigint =>
  (micro * TOKENS_PER_MILLI_AT_LAUNCH * PRICE_ONE) / (priceUnits * MICRO_PER_MILLI);

/** Everything the findings pass needs that the totals do not already carry. */
interface RunStats {
  executed: number;
  attemptedSells: number;
  blockedSells: number;
  blockedBuys: number;
  blockedWallets: number;
  creatorSellAttempts: number;
  creatorBlocked: number;
  otherBlockedSells: number;
  defaultFeeSwaps: number;
  buyFeeSum: number;
  buyCount: number;
  sellFeeSum: number;
  sellCount: number;
  lastFeePips: number;
  busiestBlock: number;
  sameOutcomeThroughout: boolean;
}

/**
 * Run a graph against a whole sequence of swaps.
 *
 * Never throws. The config is clamped rather than rejected, an empty or hostile
 * graph runs to a report of nothing happening, and every division guards its
 * divisor. The editor calls this while someone is mid-edit, so refusing to
 * produce a result is the same as producing a blank panel with extra steps.
 */
export function runScenario(graph: Graph, config: ScenarioConfig): ScenarioResult {
  const cfg = normalizeConfig(config);
  // The type says this is a Graph. The editor says it is whatever someone has
  // half-dragged onto the canvas, so check rather than trust.
  const g: Graph = Array.isArray(graph?.nodes) ? graph : { version: GRAPH_VERSION, nodes: [] };
  const plan = planSwaps(cfg);

  // ── the world ──────────────────────────────────────────────────────────────
  const balance = new Array<bigint>(cfg.walletCount).fill(0n);
  // null means "holds nothing", so the holding clock restarts on the next entry.
  const firstBuyBlock = new Array<bigint | null>(cfg.walletCount).fill(null);
  let holderCount = 0;
  let priceUnits = PRICE_ONE;

  // Depth sets how hard the run moves price. Tying it to the run's own volume
  // keeps the shape of the price path the same whether someone models 2 ETH or
  // 200, so the scenario reads as "what this graph does" and not "how big I
  // typed the number".
  const depthMicro = clampBig(cfg.totalVolumeMilli / 3n, MIN_DEPTH_MILLI, MAX_VOLUME_MILLI) * MICRO_PER_MILLI;

  const swaps: SwapOutcome[] = [];
  let executed = 0;
  let volumeMilli = 0n;
  let lpFeesMicro = 0n;
  let treasuryMicro = 0n;
  let burnMicro = 0n;
  let holdersMicro = 0n;
  let pointsAwarded = 0n;
  let blockedCount = 0;
  let feePipsSum = 0;
  let maxFeePips = 0;

  const stats: RunStats = {
    executed: 0,
    attemptedSells: 0,
    blockedSells: 0,
    blockedBuys: 0,
    blockedWallets: 0,
    creatorSellAttempts: 0,
    creatorBlocked: 0,
    otherBlockedSells: 0,
    defaultFeeSwaps: 0,
    buyFeeSum: 0,
    buyCount: 0,
    sellFeeSum: 0,
    sellCount: 0,
    lastFeePips: 0,
    busiestBlock: 0,
    sameOutcomeThroughout: true,
  };
  const walletsBlocked = new Set<number>();
  const swapsPerBlock = new Map<string, number>();
  let outcomeSignature: string | null = null;

  for (let i = 0; i < plan.length; i++) {
    const p = plan[i];
    const block = p.block;

    const perBlock = (swapsPerBlock.get(block.toString()) ?? 0) + 1;
    swapsPerBlock.set(block.toString(), perBlock);
    if (perBlock > stats.busiestBlock) stats.busiestBlock = perBlock;

    // A sell needs something to sell. Very early in a run nobody holds anything
    // yet, so the traffic that wanted to sell buys instead rather than inventing
    // tokens out of nowhere.
    const canSell = holderCount > 0;
    const isSell = p.wantsSell && canSell;

    let wallet: number;
    if (isSell) {
      const holders: number[] = [];
      for (let w = 0; w < cfg.walletCount; w++) if (balance[w] > 0n) holders.push(w);
      wallet = holders[Math.min(holders.length - 1, Math.floor(p.pick * holders.length))];
    } else {
      wallet = Math.min(cfg.walletCount - 1, Math.floor(p.pick * cfg.walletCount));
    }

    const held = firstBuyBlock[wallet];
    const ctx: HookContext = {
      blocksSinceLaunch: block,
      secondsSinceLaunch: block / BLOCKS_PER_SECOND,
      isSell,
      swapSizeMilli: p.sizeMilli,
      priceChangeBps: ((priceUnits - PRICE_ONE) * 10_000n) / PRICE_ONE,
      walletBalance: balance[wallet],
      walletHeldBlocks: held === null ? 0n : block - held,
      isCreator: wallet === CREATOR_WALLET,
      // Counting this one, as the block's own description promises. A blocked
      // trade never lands, so it never joins the count for the next swap.
      tradeCount: BigInt(executed + 1),
      holderCount: BigInt(holderCount),
      blockEntropy: blockEntropyFor(cfg.seed, block),
    };

    const raw = simulate(g, ctx);
    const { feePips, cuts, points } = safeEffects(raw);

    swaps.push({
      index: i,
      blockNumber: block,
      secondsSinceLaunch: ctx.secondsSinceLaunch,
      wallet,
      isSell,
      sizeMilli: p.sizeMilli,
      feePips,
      blocked: raw.blocked,
      cuts,
      points,
      priceChangeBps: ctx.priceChangeBps,
    });

    if (isSell) stats.attemptedSells++;
    if (isSell && wallet === CREATOR_WALLET) stats.creatorSellAttempts++;

    // Two trades "came out the same" when the graph decided the same thing about
    // both. Comparing decisions rather than money is the point: a flat 1% on
    // trades of different sizes is still a graph that reacted to nothing.
    const signature = `${raw.blocked ? 1 : 0}|${feePips}|${cuts.map((c) => `${c.dest}:${c.bps}`).join(",")}|${points}`;
    if (outcomeSignature === null) outcomeSignature = signature;
    else if (outcomeSignature !== signature) stats.sameOutcomeThroughout = false;

    if (raw.blocked) {
      // Nothing below this line touches the world. That is the whole contract of
      // a blocked trade: no price move, no tokens, no clock, no volume.
      blockedCount++;
      walletsBlocked.add(wallet);
      if (isSell) {
        stats.blockedSells++;
        if (wallet !== CREATOR_WALLET) stats.otherBlockedSells++;
      } else {
        stats.blockedBuys++;
      }
      if (wallet === CREATOR_WALLET) stats.creatorBlocked++;
      continue;
    }

    const size = p.sizeMilli;
    const sizeMicro = size * MICRO_PER_MILLI;
    const lpFeeMicro = (sizeMicro * BigInt(feePips)) / 1_000_000n;
    let cutMicro = 0n;
    for (const c of cuts) {
      const amount = (sizeMicro * BigInt(c.bps)) / 10_000n;
      cutMicro += amount;
      // Every cut lands in exactly one of the three buckets, so byDest sums to
      // hookCharges no matter what destination the graph asked for.
      if (c.dest === CUT_DEST.BURN) burnMicro += amount;
      else if (c.dest === CUT_DEST.HOLDERS) holdersMicro += amount;
      else treasuryMicro += amount;
    }

    lpFeesMicro += lpFeeMicro;
    volumeMilli += size;
    pointsAwarded += points;
    feePipsSum += feePips;
    if (feePips > maxFeePips) maxFeePips = feePips;
    if (raw.usedDefaultFee) stats.defaultFeeSwaps++;
    stats.lastFeePips = feePips;
    if (isSell) {
      stats.sellCount++;
      stats.sellFeeSum += feePips;
    } else {
      stats.buyCount++;
      stats.buyFeeSum += feePips;
    }
    executed++;

    // What reaches the pool is what is left after the fee and any cut, so a
    // punitive graph visibly shrinks both the bag and the price impact.
    const net = sizeMicro - lpFeeMicro - cutMicro;
    const toPool = net > 0n ? net : 0n;

    if (isSell) {
      // The trader hands over tokens worth the full notional and receives the
      // net. Capped at the bag, since nobody can sell what they do not hold.
      const asked = tokensFor(sizeMicro, priceUnits);
      const sold = asked < balance[wallet] ? asked : balance[wallet];
      balance[wallet] -= sold;
      if (balance[wallet] === 0n) {
        holderCount--;
        firstBuyBlock[wallet] = null;
      }
      priceUnits = (priceUnits * depthMicro) / (depthMicro + toPool);
    } else {
      const bought = tokensFor(toPool, priceUnits);
      if (bought > 0n) {
        if (balance[wallet] === 0n) {
          holderCount++;
          firstBuyBlock[wallet] = block;
        }
        balance[wallet] += bought;
      }
      priceUnits = (priceUnits * (depthMicro + toPool)) / depthMicro;
    }
    priceUnits = clampBig(priceUnits, PRICE_FLOOR, PRICE_CEIL);
  }

  stats.executed = executed;
  stats.blockedWallets = walletsBlocked.size;

  // Round each destination down on its own and let the total be their sum,
  // rather than rounding the total and letting the parts disagree with it. The
  // parts are what a reader checks against the graph they drew.
  const treasuryMilli = treasuryMicro / MICRO_PER_MILLI;
  const burnMilli = burnMicro / MICRO_PER_MILLI;
  const holdersMilli = holdersMicro / MICRO_PER_MILLI;

  const totals: ScenarioTotals = {
    volumeMilli,
    attemptedVolumeMilli: cfg.totalVolumeMilli,
    lpFeesMilli: lpFeesMicro / MICRO_PER_MILLI,
    hookChargesMilli: treasuryMilli + burnMilli + holdersMilli,
    byDest: { treasuryMilli, burnMilli, holdersMilli },
    blockedCount,
    pointsAwarded,
    avgFeePips: executed === 0 ? 0 : Math.round(feePipsSum / executed),
    maxFeePips,
  };

  return { config: cfg, swaps, totals, findings: buildFindings(g, cfg, totals, stats) };
}

/* ─────────────────────────────────────────────────────────────── findings ── */

interface Finding {
  /** Higher is worse. Only used to order and trim. */
  rank: number;
  text: string;
}

/**
 * Read the run back and say what it revealed, worst first.
 *
 * Everything here is computed from what actually happened, and every line is
 * gated on a threshold that makes it worth reading. A panel that always has six
 * bullets is a panel nobody reads, so this is allowed to return nothing at all,
 * and for a well behaved graph it usually does.
 */
function buildFindings(
  graph: Graph,
  cfg: ScenarioConfig,
  totals: ScenarioTotals,
  s: RunStats,
): string[] {
  const out: Finding[] = [];
  const attempts = cfg.swapCount;
  if (attempts === 0) return [];

  const blockedShare = totals.blockedCount / attempts;
  const readsIdentity = graph.nodes.some((n) => n.op === OP.IS_CREATOR);
  const rollsDice = graph.nodes.some((n) => n.op === OP.DICE);

  if (s.executed === 0) {
    out.push({
      rank: 100,
      text: `Not one trade got through. All ${attempts} attempts were stopped, so this pool would be dead on arrival.`,
    });
  }

  // The honeypot signature, observed rather than inferred. The structural check
  // matters: a cooldown also lets a patient creator sell while stopping hasty
  // strangers, and calling that a honeypot would teach people to ignore this.
  if (readsIdentity && s.creatorSellAttempts > 0 && s.creatorBlocked === 0 && s.otherBlockedSells > 0) {
    out.push({
      rank: 95,
      text:
        `The creator sold ${s.creatorSellAttempts} time${s.creatorSellAttempts === 1 ? "" : "s"} without ever being stopped, ` +
        `while ${s.otherBlockedSells} sells from other wallets were blocked. That is what a honeypot looks like from the outside.`,
    });
  }

  if (s.executed > 0 && blockedShare >= 0.5) {
    out.push({
      rank: 90,
      text: `This stopped ${totals.blockedCount} of the ${attempts} trades it saw, so most people trying to trade this coin would fail.`,
    });
  }

  if (s.attemptedSells >= 4 && s.blockedSells / s.attemptedSells >= 0.5 && s.executed > 0) {
    out.push({
      rank: 85,
      text: `${s.blockedSells} of the ${s.attemptedSells} attempted sells were stopped. Most holders could not get out.`,
    });
  }

  const attemptedBuys = attempts - s.attemptedSells;
  if (attemptedBuys >= 4 && s.blockedBuys / attemptedBuys >= 0.25 && s.executed > 0) {
    out.push({
      rank: 80,
      text: `${s.blockedBuys} of the ${attemptedBuys} attempted buys were stopped, so people could not reliably get in.`,
    });
  }

  if (s.executed > 0 && blockedShare >= 0.1 && blockedShare < 0.5) {
    out.push({
      rank: 70,
      text:
        `This stopped ${totals.blockedCount} of the ${attempts} trades it saw, ${percentOf(totals.blockedCount, attempts)}% of them, ` +
        `across ${s.blockedWallets} different wallets. Every one of those people paid gas for nothing.`,
    });
  }

  if (totals.avgFeePips >= 200_000) {
    out.push({
      rank: 65,
      text: `The average trade paid ${pctText(totals.avgFeePips)} in fees. At that level most people will not trade at all.`,
    });
  } else if (totals.avgFeePips >= 100_000) {
    out.push({
      rank: 55,
      text: `The average trade paid ${pctText(totals.avgFeePips)} in fees, which is steep enough to put people off.`,
    });
  }

  if (totals.hookChargesMilli > 0n && totals.hookChargesMilli > totals.lpFeesMilli) {
    out.push({
      rank: 60,
      text:
        `Take A Cut skimmed ${ethText(totals.hookChargesMilli)} out of the trades themselves, more than the ` +
        `${ethText(totals.lpFeesMilli)} the pool earned in swap fees. That money leaves the trade and never reaches liquidity providers.`,
    });
  }

  // An opening fee that never finished falling. Reported against the run's own
  // peak rather than a guess at the intended floor, so it fires for any shape of
  // window and not just a Ramp.
  if (s.executed >= 5 && totals.maxFeePips >= 100_000 && s.lastFeePips * 2 >= totals.maxFeePips) {
    out.push({
      rank: 50,
      text:
        `The fee peaked at ${pctText(totals.maxFeePips)} and was still ${pctText(s.lastFeePips)} on the last trade, ` +
        `${cfg.durationSeconds} seconds in. Nothing in this run lasted long enough to see it settle.`,
    });
  }

  if (totals.maxFeePips >= MAX_FEE_PIPS) {
    out.push({
      rank: 45,
      text: `The fee reached the ${pctText(MAX_FEE_PIPS)} ceiling during this run, which is the most a graph is allowed to charge.`,
    });
  }

  if (rollsDice && s.busiestBlock > 1) {
    out.push({
      rank: 40,
      text:
        `Up to ${s.busiestBlock} trades landed in the same block, and the dice roll is per block rather than per trade. ` +
        `Every trade in a winning block wins together.`,
    });
  }

  if (s.buyCount >= 4 && s.sellCount >= 4) {
    const buyAvg = Math.round(s.buyFeeSum / s.buyCount);
    const sellAvg = Math.round(s.sellFeeSum / s.sellCount);
    if (sellAvg >= buyAvg * 2 && sellAvg > 0) {
      out.push({
        rank: 30,
        text: `Sells paid ${pctText(sellAvg)} on average and buys paid ${pctText(buyAvg)}, so getting out costs a lot more than getting in.`,
      });
    }
  }

  if (s.executed >= 10 && s.sameOutcomeThroughout) {
    out.push({
      rank: 35,
      text: `Every trade came out the same, ${pctText(totals.avgFeePips)} and nothing else. Nothing in this graph reacted to anything that happened.`,
    });
  }

  if (totals.hookChargesMilli > 0n) {
    const parts: string[] = [];
    if (totals.byDest.burnMilli > 0n) parts.push(`${ethText(totals.byDest.burnMilli)} burned`);
    if (totals.byDest.treasuryMilli > 0n) parts.push(`${ethText(totals.byDest.treasuryMilli)} to the treasury`);
    if (totals.byDest.holdersMilli > 0n) parts.push(`${ethText(totals.byDest.holdersMilli)} to holders`);
    out.push({ rank: 25, text: `Cuts taken out of the trades came to ${parts.join(", ")}.` });
  }

  if (s.executed > 0 && s.defaultFeeSwaps === s.executed) {
    out.push({
      rank: 20,
      text: "Nothing here sets a swap fee, so every trade paid whatever the pool's own fee happens to be.",
    });
  }

  return out
    .sort((a, b) => b.rank - a.rank)
    .slice(0, MAX_FINDINGS)
    .map((f) => f.text);
}
