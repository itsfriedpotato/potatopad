/**
 * HH6 (owner ruling 2026-11-20): the checkpoint window, pure half. No network: checkpoint.ts does the reads.
 *
 * Each snapshot address's checkpoint credit is
 *
 *   lowest wallet balance from the start of the window through the last log before the Safe's sale transaction
 *   + the lowest credited LP KAIRO among (the window start, the state immediately before the sale transaction)
 *
 * and checkpoint-lib.ts buildCheckpoint adds what it deposited on time and caps the sum at its snapshot amount and at its amount in
 * every earlier root (no quota rises).
 *
 * The wallet half is exact: KAIRO Transfer logs are replayed in (block, logIndex) order from the window start, starting from the
 * balance at the end of the block before the window, and the replay stops at the sale transaction's first log, so a transaction earlier
 * in the sale's block is seen and the sale and everything after it are not. The balance after every log counts, including a balance
 * that only lasts inside one transaction.
 *
 * The LP half is valued by the manager's own exit (eth_call), which only runs at a block boundary. So "immediately before the sale"
 * is the end of the block before the sale's block, with one correction read from logs: a position the manager touched anywhere in the
 * window before the sale (DecreaseLiquidity, Collect or an ERC-721 Transfer of the position) is credited 0 there. What is NOT seen
 * inside the sale's block: a price move from swaps before the sale, which changes how much KAIRO an untouched position holds; a
 * position minted or increased there (it can only raise a value, and the window takes the lowest). See M1_12_REPORT.md "Not proven".
 */
import { getAddress, type Address } from "viem";
import { ReplayError, ZERO, type TransferLike } from "./lib.js";

/** Where the replay stops: the sale transaction's block and the logIndex of its first log (any contract's). */
export interface SaleCut {
  saleBlock: bigint;
  firstLogIndex: number;
}

const before = (l: { blockNumber: bigint; logIndex: number }, cut: SaleCut) => l.blockNumber < cut.saleBlock || (l.blockNumber === cut.saleBlock && l.logIndex < cut.firstLogIndex);

/**
 * The lowest wallet balance of each account in `accounts` over the window. `start` is every balance at the end of the block before the
 * window (absent is 0); `logs` are the token's Transfer logs from the window's first block through the sale's block, every one of them
 * (the caller fetched the range whole). Logs at or after the cut are ignored. A log before the window start, or after the sale's block,
 * is refused: the caller fetched the wrong range.
 */
export function lowestWalletBalances(a: { accounts: readonly Address[]; start: ReadonlyMap<Address, bigint>; logs: readonly TransferLike[]; windowStart: bigint; cut: SaleCut }): Map<Address, bigint> {
  if (a.windowStart > a.cut.saleBlock) throw new ReplayError(`WINDOW: the window starts at block ${a.windowStart}, after the sale's block ${a.cut.saleBlock}`);
  const tracked = new Set(a.accounts);
  const balance = new Map<Address, bigint>();
  const low = new Map<Address, bigint>();
  for (const acc of a.accounts) {
    const b = a.start.get(acc) ?? 0n;
    balance.set(acc, b);
    low.set(acc, b);
  }
  const ordered = [...a.logs].sort((x, y) => (x.blockNumber === y.blockNumber ? x.logIndex - y.logIndex : x.blockNumber < y.blockNumber ? -1 : 1));
  for (let i = 1; i < ordered.length; i++) {
    if (ordered[i].blockNumber === ordered[i - 1].blockNumber && ordered[i].logIndex === ordered[i - 1].logIndex) throw new ReplayError(`WINDOW: two logs at block ${ordered[i].blockNumber} index ${ordered[i].logIndex}`);
  }
  for (const l of ordered) {
    if (l.blockNumber < a.windowStart || l.blockNumber > a.cut.saleBlock) throw new ReplayError(`WINDOW: a log at block ${l.blockNumber} is outside the window ${a.windowStart}..${a.cut.saleBlock}`);
    if (!before(l, a.cut)) continue;
    const from = getAddress(l.from);
    const to = getAddress(l.to);
    if (from !== ZERO && tracked.has(from)) {
      const next = balance.get(from)! - l.value;
      if (next < 0n) throw new ReplayError(`WINDOW: ${from}'s balance went negative at block ${l.blockNumber} log ${l.logIndex}: the window's start balances or its logs are incomplete`);
      balance.set(from, next);
      if (next < low.get(from)!) low.set(from, next);
    }
    if (to !== ZERO && tracked.has(to)) balance.set(to, balance.get(to)! + l.value);
  }
  return low;
}

/** A position-manager log in the sale's block: DecreaseLiquidity, Collect (topic 1 is the token id) or an ERC-721 Transfer (topic 3). */
export interface ManagerLog {
  blockNumber: bigint;
  logIndex: number;
  kind: "decrease" | "collect" | "transfer" | "other";
  tokenId: bigint | null;
}

/**
 * The positions the manager touched inside the window before the sale (Tools audit round 1, L-1: anywhere in the window, not only in the
 * sale's block): credited 0 immediately before the sale. LP is valued at two points only, so a position removed and re-added between them
 * would otherwise keep its credit. `logs` are every manager log from the window's first block through the sale's block.
 */
export function touchedBeforeSale(logs: readonly ManagerLog[], cut: SaleCut, windowStart: bigint = cut.saleBlock): Set<bigint> {
  const out = new Set<bigint>();
  for (const l of logs) {
    if (l.blockNumber < windowStart || l.blockNumber > cut.saleBlock) throw new ReplayError(`WINDOW: a manager log at block ${l.blockNumber} is outside the window ${windowStart}..${cut.saleBlock}`);
    if (!before(l, cut) || l.kind === "other") continue;
    if (l.tokenId === null) throw new ReplayError(`WINDOW: a ${l.kind} log at index ${l.logIndex} has no token id`);
    out.add(l.tokenId);
  }
  return out;
}

/**
 * Each owner's credited LP total at one point, from the valued positions (lib.ts LpPosition), skipping `zeroed` token ids and every
 * position whose owner is excluded (dEaD, the FeeLocker): those stay out with the pool, exactly as lib.ts lpCredits leaves them.
 */
export function lpByOwner(positions: ReadonlyArray<{ tokenId: bigint; owner: Address; amount: bigint; ownerExcluded: boolean }>, zeroed: ReadonlySet<bigint> = new Set()): Map<Address, bigint> {
  const m = new Map<Address, bigint>();
  for (const p of positions) if (!p.ownerExcluded && !zeroed.has(p.tokenId) && p.amount > 0n) m.set(p.owner, (m.get(p.owner) ?? 0n) + p.amount);
  return m;
}

export interface WindowCredit {
  /** lowest wallet + lowest LP, per snapshot account (absent is 0). */
  credited: Map<Address, bigint>;
  wallet: Map<Address, bigint>;
  lp: Map<Address, bigint>;
}

/** The window credit: lowest wallet balance plus min(LP at the window start, LP immediately before the sale), per account. */
export function windowCredit(a: { accounts: readonly Address[]; wallet: ReadonlyMap<Address, bigint>; lpStart: ReadonlyMap<Address, bigint>; lpBeforeSale: ReadonlyMap<Address, bigint> }): WindowCredit {
  const credited = new Map<Address, bigint>();
  const wallet = new Map<Address, bigint>();
  const lp = new Map<Address, bigint>();
  for (const acc of a.accounts) {
    const w = a.wallet.get(acc) ?? 0n;
    const s = a.lpStart.get(acc) ?? 0n;
    const b = a.lpBeforeSale.get(acc) ?? 0n;
    const l = s < b ? s : b;
    wallet.set(acc, w);
    lp.set(acc, l);
    credited.set(acc, w + l);
  }
  return { credited, wallet, lp };
}
