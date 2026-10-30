/**
 * Cutover shadow comparison (keeper/docs/CUTOVER_RUNBOOK.md §A). Read-only: it lists the old keeper's on-chain
 * transactions in a block window, classifies each into the duties it performed, and compares them with what the
 * Global Keeper planned at KEEPER_SEND=0 in the same window (`target_history`, migration 020).
 *
 * Nothing here signs or sends: the chain side uses only read methods (the RPC pool refuses anything else), and the
 * store side reads through a read-only SQLite handle.
 *
 * Finding the old keeper's transactions: by NONCE, not by event logs. `eth_getTransactionCount(wallet, block)` at
 * the window's edges gives exactly how many transactions each wallet sent in the window; each nonce is then located
 * by a galloping search over blocks and read from the block itself. So reverted sends, no-op sends and calls the
 * comparison does not recognise are all listed, and a nonce that cannot be found makes the run incomplete rather
 * than silently short. This needs historical state (`eth_getTransactionCount` at past blocks) on the endpoint.
 */
import { decodeAbiParameters, decodeFunctionData, parseAbi, parseAbiParameters, toEventSelector, toFunctionSelector } from "viem";
import type { Hex } from "viem";
import { P6P7_EVENTS } from "../../modules/p6p7/actions.ts";
import { ACTIONS as P8_ACTIONS } from "../../modules/p8/abi.ts";

// ───────────────────────────── chain side

export interface ChainTx {
  hash: string;
  from: string;
  to: string | null;
  nonce: number;
  input: string;
}
export interface ChainBlock {
  number: number;
  /** Seconds, as the chain reports it. */
  timestamp: number;
  transactions: ChainTx[];
}
export interface ChainLog {
  address: string;
  topics: string[];
  data: string;
}
export interface ChainReceipt {
  status: 0 | 1;
  gasUsed: bigint;
  logs: ChainLog[];
}
/** The reads the comparison needs. `poolChain` binds them to the keeper's RpcPool; tests bind fixtures. */
export interface ChainReader {
  head(): Promise<number>;
  nonceAt(wallet: string, block: number): Promise<number>;
  /** Full transactions. */
  block(n: number): Promise<ChainBlock>;
  receipt(hash: string): Promise<ChainReceipt>;
}

export class IncompleteError extends Error {
  constructor(message: string) { super(message); this.name = "IncompleteError"; }
}

const lc = (s: string) => s.toLowerCase();
const qty = (v: unknown, what: string): number => {
  if (typeof v !== "string" || !/^0x[0-9a-fA-F]+$/.test(v)) throw new IncompleteError(`${what}: not a quantity`);
  const n = Number.parseInt(v, 16);
  if (!Number.isSafeInteger(n)) throw new IncompleteError(`${what}: out of range`);
  return n;
};

export interface ReadPool { request<T = unknown>(method: string, params?: unknown[]): Promise<T>; blockNumber(): Promise<number> }

export function poolChain(pool: ReadPool): ChainReader {
  const hex = (n: number) => "0x" + n.toString(16);
  return {
    head: () => pool.blockNumber(),
    nonceAt: async (wallet, block) => qty(await pool.request("eth_getTransactionCount", [wallet, hex(block)]), `nonce of ${wallet} at ${block}`),
    block: async (n) => {
      const b = await pool.request<{ number?: string; timestamp?: string; transactions?: unknown[] } | null>("eth_getBlockByNumber", [hex(n), true]);
      if (!b || !Array.isArray(b.transactions)) throw new IncompleteError(`block ${n}: not served`);
      if (qty(b.number, `block ${n} number`) !== n) throw new IncompleteError(`block ${n}: endpoint answered another block`);
      return {
        number: n, timestamp: qty(b.timestamp, `block ${n} timestamp`),
        transactions: b.transactions.map((t) => {
          const x = t as { hash?: string; from?: string; to?: string | null; nonce?: string; input?: string };
          if (typeof x !== "object" || typeof x.hash !== "string" || typeof x.from !== "string") throw new IncompleteError(`block ${n}: transactions are not full objects`);
          return { hash: lc(x.hash), from: lc(x.from), to: x.to ? lc(x.to) : null, nonce: qty(x.nonce, `tx ${x.hash} nonce`), input: lc(x.input ?? "0x") };
        }),
      };
    },
    receipt: async (hash) => {
      const r = await pool.request<{ status?: string; gasUsed?: string; logs?: ChainLog[]; transactionHash?: string } | null>("eth_getTransactionReceipt", [hash]);
      if (!r || lc(r.transactionHash ?? "") !== lc(hash) || !Array.isArray(r.logs)) throw new IncompleteError(`receipt ${hash}: not served`);
      return { status: qty(r.status, `receipt ${hash} status`) === 1 ? 1 : 0, gasUsed: BigInt(qty(r.gasUsed, `receipt ${hash} gasUsed`)),
        logs: r.logs.map((l) => ({ address: lc(l.address), topics: l.topics.map(lc), data: lc(l.data) })) };
    },
  };
}

/** First block in [lo, hi] whose timestamp is at or after `sec` (hi + 1 if none). */
export async function blockAtOrAfter(chain: ChainReader, sec: number, lo: number, hi: number): Promise<number> {
  let a = lo, b = hi + 1;
  while (a < b) {
    const m = Math.floor((a + b) / 2);
    if ((await chain.block(m)).timestamp >= sec) b = m; else a = m + 1;
  }
  return a;
}

export interface WalletAccount { address: string; startNonce: number; endNonce: number; found: number }

/**
 * Run B16 item 5(d) (Andrew round 7): what each old wallet sent in the window, split for the stop proof. The old
 * keeper's Portal 8 dividend pushes keep running after its cranks stop (runbook §0 item 5, §B step 1), so a wallet
 * that sends both moves its nonce after STOP whatever happens: "startNonce = endNonce" cannot prove the cranks
 * stopped. `crankSends` (every transaction that is not purely Portal 8 `claimDividendsFor`: cranks, treasury and
 * creator claims, anything unclassified, reverted calls included) must be 0; `p8DividendSends` is allowed.
 * `sharesCrankAndDividends` is true when the wallet sent both kinds in the window (then only `crankSends` proves
 * anything).
 */
export interface WalletStopProof { address: string; sends: number; crankSends: number; p8DividendSends: number; sharesCrankAndDividends: boolean; stopped: boolean }
export function walletStopProof(accounts: readonly WalletAccount[], txs: readonly ClassifiedTx[]): WalletStopProof[] {
  return accounts.map((acct) => {
    const mine = txs.filter((t) => t.from === acct.address);
    const dividend = (t: ClassifiedTx) => t.duties.length > 0 && t.unclassified.length === 0 && t.duties.every((d) => d.module === "p8" && d.kind === "claimDividendsFor");
    const p8DividendSends = mine.filter(dividend).length, crankSends = acct.endNonce - acct.startNonce - p8DividendSends;
    return { address: acct.address, sends: acct.endNonce - acct.startNonce, crankSends, p8DividendSends, sharesCrankAndDividends: crankSends > 0 && p8DividendSends > 0, stopped: crankSends === 0 };
  });
}
export interface OldTx extends ChainTx { block: number; timestamp: number }

/**
 * Every transaction each wallet sent in blocks [from, to], by nonce. Throws IncompleteError if the endpoint's
 * answers are inconsistent (a nonce that no block carries). `cache` lets callers share block reads.
 */
export async function walletTransactions(chain: ChainReader, wallets: string[], from: number, to: number,
  cache = new Map<number, ChainBlock>()): Promise<{ txs: OldTx[]; accounts: WalletAccount[] }> {
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 1 || to < from) throw new Error(`invalid block window ${from}..${to}`);
  const block = async (n: number) => { let b = cache.get(n); if (!b) { b = await chain.block(n); cache.set(n, b); } return b; };
  const txs: OldTx[] = [], accounts: WalletAccount[] = [];
  for (const raw of wallets) {
    const wallet = lc(raw);
    const nonces = new Map<number, number>();
    const nonceAt = async (b: number) => { let n = nonces.get(b); if (n === undefined) { n = await chain.nonceAt(wallet, b); nonces.set(b, n); } return n; };
    const start = await nonceAt(from - 1), end = await nonceAt(to);
    if (end < start) throw new IncompleteError(`${wallet}: nonce went down from ${start} (block ${from - 1}) to ${end} (block ${to})`);
    let k = start, lo = from, found = 0;
    while (k < end) {
      // Smallest b in [lo, to] with nonceAt(b) > k. Galloping from lo: sends are usually close together.
      let low = lo - 1, high = lo, step = 1;
      while ((await nonceAt(high)) <= k) {
        if (high >= to) throw new IncompleteError(`${wallet}: nonce ${k} not consumed by block ${to}, though the count there is ${end}`);
        low = high; high = Math.min(to, high + step); step *= 2;
      }
      while (high - low > 1) {
        const m = Math.floor((low + high) / 2);
        if ((await nonceAt(m)) > k) high = m; else low = m;
      }
      const b = await block(high), after = await nonceAt(high);
      const mine = new Map(b.transactions.filter((t) => t.from === wallet).map((t) => [t.nonce, t]));
      for (; k < after; k++) {
        const tx = mine.get(k);
        if (!tx) throw new IncompleteError(`${wallet}: nonce ${k} is consumed at block ${high} but that block carries no transaction from it with that nonce`);
        txs.push({ ...tx, block: high, timestamp: b.timestamp });
        found++;
      }
      lo = high + 1;
    }
    accounts.push({ address: wallet, startNonce: start, endNonce: end, found });
  }
  txs.sort((a, b) => a.block - b.block || a.from.localeCompare(b.from) || a.nonce - b.nonce);
  return { txs, accounts };
}

// ───────────────────────────── classification

/** `quarantines`: each H22a quarantine of the launch, [from, to) in ms (to null while active). */
export interface P6P7Launch { token: string; locker: string; splitter: string; creator: string; quarantines: { from: number; to: number | null }[] }
export interface P8Launch { token: string; escrow: string; burn: string; liquidity: string; lock: string }
export interface Registry { p6p7: P6P7Launch[]; p8: P8Launch[] }

export interface Duty {
  module: "p6p7" | "p8";
  kind: string;
  token: string;
  to: string;
  /** true: the proving event is in the receipt; false: the call ran and proved nothing (a no-op); null: tx reverted. */
  proved: boolean | null;
  quarantined?: boolean;
  holder?: string;
}
export interface Unclassified { to: string | null; selector: string; why: string }
export interface ClassifiedTx { hash: string; from: string; nonce: number; block: number; timestamp: number; status: 0 | 1; gasUsed: string; via: "direct" | "multicall"; duties: Duty[]; unclassified: Unclassified[] }

export const SELECTORS = { collect: "0xe5225381", distribute: "0xe4fc6b6d", claim: "0x1e83409a" } as const;
const MULTICALLS = parseAbi([
  "function aggregate((address target, bytes callData)[] calls) returns (uint256 blockNumber, bytes[] returnData)",
  "function tryAggregate(bool requireSuccess, (address target, bytes callData)[] calls) returns ((bool success, bytes returnData)[] returnData)",
  "function blockAndAggregate((address target, bytes callData)[] calls) returns (uint256 blockNumber, bytes32 blockHash, (bool success, bytes returnData)[] returnData)",
  "function tryBlockAndAggregate(bool requireSuccess, (address target, bytes callData)[] calls) returns (uint256 blockNumber, bytes32 blockHash, (bool success, bytes returnData)[] returnData)",
  "function aggregate3((address target, bool allowFailure, bytes callData)[] calls) returns ((bool success, bytes returnData)[] returnData)",
  "function aggregate3Value((address target, bool allowFailure, uint256 value, bytes callData)[] calls) returns ((bool success, bytes returnData)[] returnData)",
]);
const MULTICALL_SELECTORS = new Set<string>(MULTICALLS.map((f) => toFunctionSelector(f)));
const P8_EVENTS: Record<string, string> = { claimTreasury: "TreasuryClaimed", claimDividendsFor: "DividendClaimed", buyAndBurn: "Burned", buyAndAdd: "LiquidityAdded", buyAndLock: "BoughtAndLocked" };
const P8_TOPICS: Record<string, string> = Object.fromEntries(Object.entries(P8_EVENTS).map(([kind, name]) => {
  const ev = P8_ACTIONS.find((e) => e.type === "event" && e.name === name);
  if (!ev || ev.type !== "event") throw new Error(`P8 event ${name} missing from the vendored ABI`);
  return [kind, lc(toEventSelector(ev))];
}));

/** Inner calls of a multicall, or undefined if `input` is not one. */
function multicallCalls(input: string): { target: string; callData: string }[] | undefined {
  if (!MULTICALL_SELECTORS.has(input.slice(0, 10))) return undefined;
  try {
    const { functionName, args } = decodeFunctionData({ abi: MULTICALLS, data: input as Hex });
    const list = (functionName === "tryAggregate" || functionName === "tryBlockAndAggregate" ? args[1] : args[0]) as readonly { target: string; callData: string }[];
    return list.map((c) => ({ target: lc(c.target), callData: lc(c.callData) }));
  } catch { return undefined; }
}

/** P6/P7 proving rule, the same as the Global Keeper's own receipt proof (src/modules/p6p7/actions.ts). */
function p6p7Proved(kind: keyof typeof SELECTORS, to: string, creator: string, logs: ChainLog[], used: Set<number>): boolean {
  const words = kind === "collect" ? 2 : kind === "distribute" ? 4 : 1;
  const i = logs.findIndex((l, j) => !used.has(j) && l.address === to && l.topics[0] === lc(P6P7_EVENTS[kind]) && l.data.length === 2 + words * 64 &&
    Array.from({ length: words }, (_, w) => BigInt("0x" + l.data.slice(2 + w * 64, 2 + (w + 1) * 64))).some((v) => v > 0n) &&
    (kind !== "claim" || l.topics[1] === "0x" + creator.slice(2).padStart(64, "0")));
  if (i < 0) return false;
  used.add(i);
  return true;
}

export function classifyTx(tx: OldTx, receipt: ChainReceipt, registry: Registry): ClassifiedTx {
  const byLocker = new Map(registry.p6p7.map((l) => [lc(l.locker), l]));
  const bySplitter = new Map(registry.p6p7.map((l) => [lc(l.splitter), l]));
  const byEscrow = new Map(registry.p8.map((l) => [lc(l.escrow), l]));
  const p8Contracts = new Set(registry.p8.flatMap((l) => [lc(l.burn), lc(l.liquidity), lc(l.lock)]));
  const inner = tx.to ? multicallCalls(tx.input) : undefined;
  const calls = inner ?? [{ target: tx.to ?? "", callData: tx.input }];
  const used = new Set<number>(), duties: Duty[] = [], unclassified: Unclassified[] = [];
  const reverted = receipt.status === 0, atMs = tx.timestamp * 1000;
  const quarantinedAt = (l: P6P7Launch) => l.quarantines.some((q) => q.from <= atMs && (q.to === null || q.to > atMs));
  for (const call of calls) {
    const sel = call.callData.slice(0, 10), to = call.target || null;
    const l6 = to ? (sel === SELECTORS.collect ? byLocker.get(to) : sel === SELECTORS.distribute || sel === SELECTORS.claim ? bySplitter.get(to) : undefined) : undefined;
    if (to && l6) {
      const kind = (Object.keys(SELECTORS) as (keyof typeof SELECTORS)[]).find((k) => SELECTORS[k] === sel)!;
      if (kind === "claim") {
        let who: string | undefined;
        try { who = lc((decodeAbiParameters(parseAbiParameters("address"), ("0x" + call.callData.slice(10)) as Hex)[0])); } catch { who = undefined; }
        if (who !== lc(l6.creator)) { unclassified.push({ to, selector: sel, why: `claim(${who ?? "undecodable"}) on a P6/P7 splitter: the Global Keeper only plans claim(creator)` }); continue; }
      }
      duties.push({ module: "p6p7", kind, token: lc(l6.token), to, proved: reverted ? null : p6p7Proved(kind, to, lc(l6.creator), receipt.logs, used), ...(quarantinedAt(l6) ? { quarantined: true } : {}) });
      continue;
    }
    if (to && (byEscrow.has(to) || p8Contracts.has(to))) {
      let decoded: { functionName: string; args?: readonly unknown[] } | undefined;
      try { decoded = decodeFunctionData({ abi: P8_ACTIONS, data: call.callData as Hex }) as { functionName: string; args?: readonly unknown[] }; } catch { decoded = undefined; }
      const kind = decoded?.functionName;
      const launch = kind === "claimTreasury" || kind === "claimDividendsFor" ? byEscrow.get(to) : kind && kind.startsWith("buy") && p8Contracts.has(to) ? byEscrow.get(lc(String(decoded!.args?.[0] ?? ""))) : undefined;
      if (kind && kind in P8_EVENTS && launch) {
        let proved: boolean | null = null;
        if (!reverted) {
          const i = receipt.logs.findIndex((l, j) => !used.has(j) && l.address === to && l.topics[0] === P8_TOPICS[kind]);
          proved = i >= 0;
          if (i >= 0) used.add(i);
        }
        duties.push({ module: "p8", kind, token: lc(launch.token), to, proved, ...(kind === "claimDividendsFor" ? { holder: lc(String(decoded!.args?.[0])) } : {}) });
        continue;
      }
    }
    const known = Object.entries(SELECTORS).find(([, s]) => s === sel)?.[0];
    unclassified.push({ to, selector: sel || "0x", why: known ? `${known}() on an address that is not a launch in the Global Keeper's registry` : inner ? "multicall inner call not recognised" : "not a recognised keeper call" });
  }
  return { hash: tx.hash, from: tx.from, nonce: tx.nonce, block: tx.block, timestamp: tx.timestamp, status: receipt.status, gasUsed: String(receipt.gasUsed),
    via: inner ? "multicall" : "direct", duties, unclassified };
}

// ───────────────────────────── comparison

export interface Episode { target_id: number; module: string; kind: string; token: string; opened_at: number; last_seen_at: number; first_value_usd: number; max_value_usd: number; closed_at: number | null;
  /** The latest price-gate refusal on this target (migration 020), when it was set; null when none. */
  gate_error?: string | null; gate_at?: number | null }
export interface OldDuty extends Duty { hash: string; block: number; atMs: number }
export interface CompareInput {
  txs: ClassifiedTx[];
  episodes: Episode[];
  /** Window edges in ms (block timestamps of the first and last block). */
  fromMs: number;
  toMs: number;
  /** The crank's running intervals (crank_uptime, migration 020). A moment outside them is not covered. */
  uptime: Uptime[];
  /** Clock and read-latency tolerance between the chain's timestamps and the keeper's clock. */
  skewMs: number;
}
export interface Comparison {
  matched: (OldDuty & { targetId: number })[];
  missed: (OldDuty & { reason: "no-episode" | "quarantined" })[];
  withheld: (OldDuty & { targetId: number; gate: string })[];
  extra: (Episode & { open: boolean })[];
  uncovered: OldDuty[];
  noop: OldDuty[];
  reverted: OldDuty[];
  notCompared: OldDuty[];
  unclassified: (Unclassified & { hash: string; block: number })[];
}

export interface Uptime { from_at: number; to_at: number }
/** The crank's heartbeat period: after its last beat an interval counts this long (round 2, L4: not 120 s + skew). */
export const BEAT_MS = 30_000;
/** Tolerance between block timestamps and the host clock (both NTP time). */
export const CLOCK_MS = 10_000;
/** The crank was running at t: inside an interval of its running heartbeats, the last one counting for one period. */
export const running = (uptime: Uptime[], t: number) => uptime.some((u) => t >= u.from_at - CLOCK_MS && t <= u.to_at + BEAT_MS + CLOCK_MS);
/** The parts of [fromMs, toMs] the crank was not running (same rule as running()). */
export function uptimeGaps(uptime: Uptime[], fromMs: number, toMs: number): { from: number; to: number }[] {
  const spans = uptime.map((u) => [u.from_at - CLOCK_MS, u.to_at + BEAT_MS + CLOCK_MS] as const).sort((a, b) => a[0] - b[0]);
  const gaps: { from: number; to: number }[] = [];
  let at = fromMs;
  for (const [a, b] of spans) {
    if (b < at) continue;
    if (a > toMs) break;
    if (a > at) gaps.push({ from: at, to: Math.min(a, toMs) });
    at = Math.max(at, b);
    if (at >= toMs) break;
  }
  if (at < toMs) gaps.push({ from: at, to: toMs });
  return gaps;
}

/** The overlap rule, in one place (mutation-checked). An episode e explains a duty at time t if it was open at t. */
export const covers = (e: Episode, t: number, skewMs: number) => e.opened_at <= t + skewMs && (e.closed_at === null || e.closed_at >= t - skewMs);

export function compare(input: CompareInput): Comparison {
  const out: Comparison = { matched: [], missed: [], withheld: [], extra: [], uncovered: [], noop: [], reverted: [], notCompared: [], unclassified: [] };
  const byKey = new Map<string, Episode[]>();
  for (const e of input.episodes) {
    if (e.module !== "p6p7") continue;
    const key = `${e.kind}:${lc(e.token)}`;
    byKey.set(key, [...(byKey.get(key) ?? []), e]);
  }
  const served = new Set<number>();
  for (const tx of input.txs) {
    for (const u of tx.unclassified) out.unclassified.push({ ...u, hash: tx.hash, block: tx.block });
    for (const d of tx.duties) {
      const duty: OldDuty = { ...d, hash: tx.hash, block: tx.block, atMs: tx.timestamp * 1000 };
      if (d.proved === null) { out.reverted.push(duty); continue; }
      if (d.module !== "p6p7") { out.notCompared.push(duty); continue; }
      // A no-op had nothing to do, so the Global Keeper planning nothing for it is correct; it may still match.
      const hit = (byKey.get(`${d.kind}:${d.token}`) ?? []).find((e) => covers(e, duty.atMs, input.skewMs));
      // Round 2 (L5): a no-op served nothing, so it does not take a GK target out of `extra`.
      if (!d.proved) { out.noop.push(duty); continue; }
      if (hit) served.add(hit.target_id);
      // H22a: the Global Keeper never sends for a quarantined launch, though its queued target stays open (review
      // round 1, finding 1), so a duty on one is missed whatever the history shows.
      if (d.quarantined) out.missed.push({ ...duty, reason: "quarantined" });
      else if (!running(input.uptime, duty.atMs)) out.uncovered.push(duty);
      // Round 2 (M3): an open target the price gate held back at that moment (last_error set at or before the duty
      // and not cleared by a later read) is work the GK would not have sent then: withheld, a difference.
      else if (hit && hit.gate_error != null && hit.gate_at != null && hit.gate_at <= duty.atMs)
        out.withheld.push({ ...duty, targetId: hit.target_id, gate: hit.gate_error });
      else if (hit) out.matched.push({ ...duty, targetId: hit.target_id });
      else out.missed.push({ ...duty, reason: "no-episode" });
    }
  }
  // Extra: planned work inside the window that no old-keeper send served. The window's edges are trimmed by the
  // skew so a send just outside the window does not make its episode look extra.
  for (const list of byKey.values())
    for (const e of list) {
      if (served.has(e.target_id)) continue;
      if (e.opened_at > input.toMs - input.skewMs) continue;
      if (e.closed_at !== null && e.closed_at < input.fromMs + input.skewMs) continue;
      // Last read before the window and closed later: served before the window, closed at the next read (round 1, L8).
      if (e.closed_at !== null && e.last_seen_at < input.fromMs + input.skewMs) continue;
      out.extra.push({ ...e, open: e.closed_at === null || e.closed_at > input.toMs });
    }
  return out;
}

export interface GasStat { n: number; min: number; median: number; max: number }
const stat = (xs: number[]): GasStat => {
  const s = [...xs].sort((a, b) => a - b);
  return { n: s.length, min: s[0]!, median: s.length % 2 ? s[(s.length - 1) / 2]! : Math.round((s[s.length / 2 - 1]! + s[s.length / 2]!) / 2), max: s[s.length - 1]! };
};
/** Gas per duty by module:kind (a bundle's gas split evenly over its duties), successful sends only. */
export function gasPerDuty(rows: { module: string; kind: string; gasUsed: number; duties: number }[]): Record<string, GasStat> {
  const by = new Map<string, number[]>();
  for (const r of rows) {
    if (r.duties < 1) continue;
    const key = `${r.module}:${r.kind}`;
    // One sample per duty: a bundle of n duties contributes n samples of gasUsed / n.
    by.set(key, [...(by.get(key) ?? []), ...Array<number>(r.duties).fill(Math.round(r.gasUsed / r.duties))]);
  }
  return Object.fromEntries([...by].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, stat(v)]));
}
export function oldKeeperGas(txs: ClassifiedTx[]): Record<string, GasStat> {
  // Only sends where every duty proved work: a no-op moves nothing and is cheaper, which would bias the baseline low.
  return gasPerDuty(txs.filter((t) => t.status === 1 && t.duties.length && t.duties.every((d) => d.proved === true) && t.unclassified.length === 0 && new Set(t.duties.map((d) => `${d.module}:${d.kind}`)).size === 1)
    .map((t) => ({ module: t.duties[0]!.module, kind: t.duties[0]!.kind, gasUsed: Number(t.gasUsed), duties: t.duties.length })));
}
