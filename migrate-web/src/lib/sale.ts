/**
 * "Migrated 22,976.28 USDC", read from the chain (owner ruling, 2026-11-22).
 *
 * What the chain records. ArgusMigration never holds or counts USDC: `withdrawDeposits` stores the old tokens it handed to the Argus
 * Safe (`withdrawnAmount`) and logs `DepositsWithdrawn(to, amount)`, and `depositNewToken` stores the new tokens and the rate. The USDC
 * exists only in the source pool's own `Swap` log of the transaction in which the Safe sold those old tokens (runbook step 6). That log
 * is what the operator tools already hold the launch to (`tools/migrate-checks/src/own-launch.ts` `checkSale`, the SALE_TX check), so
 * the page reads the same log with the same function and shows what it returns.
 *
 * Why a stranger can't forge or blur it. Every address used is one the page has already verified: the migration (pinned code and
 * deployment), its `owner()` (held to the pinned Safe by saleFactsOf below, or nothing is searched) and its immutables `sourcePool`, `oldToken` and `quoteToken` (the tools' Arc pins).
 *   - The withdrawal is the verified migration's own `DepositsWithdrawn` log. It is emitted once (the phase leaves Open), must name the
 *     Safe as the receiver, and must state exactly the stored `withdrawnAmount`.
 *   - The sale must be a `Swap` log of the pinned pool, after that withdrawal and before claims opened, that pays the Safe, takes in
 *     exactly `withdrawnAmount` of the old token, and (checkSale) is paid for by the Safe itself: the old token's Transfer from the Safe
 *     to the pool sits right before it, which only the Safe's own approval can produce. Sending USDC to the Safe, swapping in the pool,
 *     or naming the Safe as the receiver of someone else's swap produces none of that.
 *   - Exactly one such sale must exist in the whole range. None, or more than one, and the page shows no chain figure.
 * The figure is the pool's own USDC delta of that swap, in USDC's 6 decimals.
 *
 * Cost. One search per page load and migration, kept (never per tick), and only once claims have opened on the migration's own page:
 * a few block headers to find a block just after `claimStart` (the contract stores times, not block numbers), one `token0()`, then
 * one bounded log query per 9,000 blocks walking back from there to the withdrawal (Arc refuses wider ranges), then one receipt. A
 * withdrawal more than SALE_MAX_CHUNKS queries before claims opened is not searched for: the page then falls back to the operator's
 * VITE_USDC_MIGRATED, or to the plain "Migrated".
 */
import { decodeEventLog, getAddress, parseAbi, toEventSelector, type Address, type Hex, type PublicClient } from "viem";
import { ARC_OWNER_SAFE } from "@tools/migration-checks.js";
import { checkSale, V3_SWAP_TOPIC, type LaunchLog } from "@tools/own-launch.js";
import { PHASE } from "./abi";
import { snapshotTime, type MigrationState } from "./reads";

/** Arc's endpoints refuse a log query over more than 10,000 blocks; the site's own scanners use 9,000. */
export const SALE_LOG_CHUNK = 9_000n;
/** At most this many log queries per search: about two days of Arc blocks between the withdrawal and the start of claims. */
export const SALE_MAX_CHUNKS = 40;
/** At most this many receipts are fetched. Each costs a candidate that already matches the receiver and the exact amount. */
export const SALE_MAX_RECEIPTS = 4;
/** Block headers read, at most, to find a block just after claimStart. */
export const SALE_SEARCH_STEPS = 24;
/** A block this close after claimStart is close enough to start from (seconds). */
const NEAR_SECONDS = 600n;
/** Blocks added above the block found, so a block sharing claimStart's second is never cut off. */
const TOP_MARGIN = 8n;

const EVENTS = parseAbi([
  "event DepositsWithdrawn(address indexed to, uint256 amount)",
  "event Swap(address indexed sender, address indexed recipient, int256 amount0, int256 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick)",
]);
export const WITHDRAWN_TOPIC = toEventSelector(EVENTS[0]);
const POOL_ABI = parseAbi(["function token0() view returns (address)"]);

export interface SaleFacts {
  migration: Address;
  /** The verified migration's owner(): the pinned Argus Safe. */
  owner: Address;
  sourcePool: Address;
  oldToken: Address;
  quoteToken: Address;
  withdrawnAmount: bigint;
  totalDeposited: bigint;
  claimStart: bigint;
  snapshotBlock: bigint;
  /** The read the facts come from: the head's number and time. */
  head: { number: bigint; time: bigint };
}

/**
 * The facts of a migration whose pool has migrated and whose claims have opened (Claiming or Burned); null in every other phase.
 * Null too unless the owner read is the pinned Argus Safe itself. The page also reads a migration whose verdict is owner-only (the
 * contract is the pinned one, its owner is not, or not only, the Safe), and there `owner()` is whoever holds it now: a sale that
 * address paid for is not the Safe's, so no chain figure is looked for and the fallback applies.
 */
export function saleFactsOf(migration: Address, m: MigrationState): SaleFacts | null {
  if (!same(m.owner, ARC_OWNER_SAFE)) return null;
  if (m.phase !== PHASE.Claiming && m.phase !== PHASE.Burned) return null;
  if (m.claimStart === 0n || m.withdrawnAmount === 0n || m.snapshotBlock === 0n || m.now < m.claimStart) return null;
  return { migration, owner: m.owner, sourcePool: m.sourcePool, oldToken: m.oldToken, quoteToken: m.quoteToken, withdrawnAmount: m.withdrawnAmount, totalDeposited: m.totalDeposited, claimStart: m.claimStart, snapshotBlock: m.snapshotBlock, head: { number: m.block, time: m.now } };
}

export interface SaleLog extends LaunchLog {
  blockNumber: bigint;
  transactionHash: Hex;
}

export interface SaleReceipt {
  status: "success" | "reverted";
  blockNumber: bigint;
  transactionIndex: number;
  logs: readonly LaunchLog[];
}

/** The four reads the search makes. The page's are `saleReads`; the unit tests count their own. */
export interface SaleReads {
  blockTime(blockNumber: bigint): Promise<bigint>;
  poolToken0(): Promise<Address>;
  /** The migration's and the pool's logs with the two topics, in blocks from..to inclusive (at most SALE_LOG_CHUNK blocks). */
  logs(fromBlock: bigint, toBlock: bigint): Promise<readonly SaleLog[]>;
  receipt(hash: Hex): Promise<SaleReceipt>;
}

export interface Sale {
  /** The USDC the pool paid the Safe for the withdrawn old tokens, in USDC's 6 decimals. */
  usdc: bigint;
  tx: Hex;
  blockNumber: bigint;
}

const same = (a: Address, b: Address) => getAddress(a) === getAddress(b);
const min = (a: bigint, b: bigint) => (a < b ? a : b);
const max = (a: bigint, b: bigint) => (a > b ? a : b);

/**
 * A block whose time is at or after `target`, close to it: block headers only. The chain's pace is nearly even, so the first guess is
 * a straight line between two known blocks, aimed a little late; every third step halves the range instead, so an uneven chain (a
 * test fork whose clock was moved) still ends.
 */
export async function blockJustAfter(reads: Pick<SaleReads, "blockTime">, target: bigint, floor: bigint, head: { number: bigint; time: bigint }): Promise<bigint> {
  let hi = { n: head.number, t: head.time };
  if (hi.n <= floor || hi.t - target <= NEAR_SECONDS) return hi.n;
  let lo = { n: floor, t: await reads.blockTime(floor) };
  if (lo.t >= target) return lo.n;
  for (let step = 1; step < SALE_SEARCH_STEPS && hi.n - lo.n > 1n && hi.t - target > NEAR_SECONDS; step++) {
    const span = hi.n - lo.n;
    const line = hi.t > lo.t ? lo.n + (span * (target + NEAR_SECONDS / 4n - lo.t)) / (hi.t - lo.t) + 1n : lo.n + span / 2n;
    const guess = min(hi.n - 1n, max(lo.n + 1n, step % 3 === 0 ? lo.n + span / 2n : line));
    const t = await reads.blockTime(guess);
    if (t >= target) hi = { n: guess, t };
    else lo = { n: guess, t };
  }
  return hi.n;
}

/**
 * The search. Resolves to the sale, or to null when the chain does not show exactly one (see the header). Rejects only when a read
 * failed, so the caller can tell "not there" from "could not look".
 */
export async function findSale(reads: SaleReads, f: SaleFacts): Promise<Sale | null> {
  const floor = f.snapshotBlock + 1n;
  const top = min(f.head.number, (await blockJustAfter(reads, f.claimStart, f.snapshotBlock, f.head)) + TOP_MARGIN);
  const quoteIs0 = same(await reads.poolToken0(), f.quoteToken);

  let withdrawal: { blockNumber: bigint; logIndex: number } | null = null;
  const candidates: Array<{ tx: Hex; blockNumber: bigint; logIndex: number }> = [];
  let to = top;
  for (let chunk = 0; chunk < SALE_MAX_CHUNKS && to >= floor && withdrawal === null; chunk++) {
    const from = max(floor, to - SALE_LOG_CHUNK + 1n);
    for (const l of await reads.logs(from, to)) {
      if (same(l.address, f.migration) && l.topics[0] === WITHDRAWN_TOPIC) {
        const a = decodeEventLog({ abi: EVENTS, eventName: "DepositsWithdrawn", topics: l.topics as [Hex, ...Hex[]], data: l.data, strict: true }).args;
        // The Safe may withdraw to any address; only a withdrawal to itself is followed by the Safe's own sale. The amount is the stored one.
        if (!same(a.to, f.owner) || a.amount !== f.withdrawnAmount) return null;
        withdrawal = { blockNumber: l.blockNumber, logIndex: l.logIndex };
      } else if (same(l.address, f.sourcePool) && l.topics[0] === V3_SWAP_TOPIC) {
        const a = decodeEventLog({ abi: EVENTS, eventName: "Swap", topics: l.topics as [Hex, ...Hex[]], data: l.data, strict: true }).args;
        const oldDelta = quoteIs0 ? a.amount1 : a.amount0;
        const quoteDelta = quoteIs0 ? a.amount0 : a.amount1;
        if (same(a.recipient, f.owner) && oldDelta === f.withdrawnAmount && quoteDelta < 0n) candidates.push({ tx: l.transactionHash, blockNumber: l.blockNumber, logIndex: l.logIndex });
      }
    }
    to = from - 1n;
  }
  // No withdrawal within reach: the range was not walked to its start, so "exactly one sale" can't be said.
  if (withdrawal === null) return null;
  const w = withdrawal;
  // Only what came after the withdrawal (a log index counts across a whole block), one entry per transaction.
  const after = candidates.filter((c) => c.blockNumber > w.blockNumber || (c.blockNumber === w.blockNumber && c.logIndex > w.logIndex));
  const hashes = [...new Set(after.map((c) => c.tx))];
  if (hashes.length === 0 || hashes.length > SALE_MAX_RECEIPTS) return null;

  const sales: Sale[] = [];
  for (const hash of hashes) {
    const r = await reads.receipt(hash);
    let usdc: bigint;
    try {
      // The tools' own check of step 6, unchanged. The order (after the withdrawal, before claims opened) is the log range above, so the
      // two inputs it takes for that are stated from it: the phase at the sale was Withdrawn, and the bound is the range's top.
      usdc = checkSale({ hash, status: r.status, blockNumber: r.blockNumber, transactionIndex: r.transactionIndex, logs: r.logs, owner: f.owner, sourcePool: f.sourcePool, oldToken: f.oldToken, quoteToken: f.quoteToken, poolToken0: quoteIs0 ? f.quoteToken : f.oldToken, withdrawnAmount: f.withdrawnAmount, totalDeposited: f.totalDeposited, phaseAtSaleBlock: PHASE.Withdrawn, launch: { blockNumber: top + 1n, transactionIndex: 0 } });
    } catch {
      continue;
    }
    if (usdc > 0n) sales.push({ usdc, tx: hash, blockNumber: r.blockNumber });
  }
  return sales.length === 1 ? sales[0] : null;
}

/** The page's reads, through the configured RPC (the client the verification used). */
export function saleReads(client: PublicClient, f: Pick<SaleFacts, "migration" | "sourcePool">): SaleReads {
  return {
    blockTime: (blockNumber) => snapshotTime(client, blockNumber),
    poolToken0: () => client.readContract({ address: f.sourcePool, abi: POOL_ABI, functionName: "token0" }),
    logs: async (fromBlock, toBlock) => {
      const logs = await client.getLogs({ address: [f.migration, f.sourcePool], events: EVENTS, fromBlock, toBlock, strict: false });
      return logs.flatMap((l) => (l.blockNumber === null || l.logIndex === null || l.transactionHash === null ? [] : [{ address: l.address, topics: l.topics as readonly Hex[], data: l.data, logIndex: l.logIndex, blockNumber: l.blockNumber, transactionHash: l.transactionHash }]));
    },
    receipt: async (hash) => {
      const r = await client.getTransactionReceipt({ hash });
      return { status: r.status, blockNumber: r.blockNumber, transactionIndex: r.transactionIndex, logs: r.logs.map((l) => ({ address: l.address, topics: l.topics as readonly Hex[], data: l.data, logIndex: l.logIndex })) };
    },
  };
}

const saleCache = new WeakMap<object, Map<string, Promise<Sale | null>>>();

/**
 * The sale of one migration, searched for once per client and kept: a second caller gets the same promise. A search that could not
 * read is forgotten, so a later call looks again; an answer (a sale, or none) is final for the page load.
 */
export function usdcMigratedOnChain(client: PublicClient, f: SaleFacts): Promise<Sale | null> {
  let m = saleCache.get(client);
  if (!m) saleCache.set(client, (m = new Map()));
  const key = f.migration.toLowerCase();
  let p = m.get(key);
  if (!p) {
    p = findSale(saleReads(client, f), f);
    m.set(key, p);
    p.catch(() => m!.delete(key));
  }
  return p;
}

/**
 * What the page shows: the chain's figure whenever there is one. The operator's VITE_USDC_MIGRATED is only the fallback, shown while
 * the chain's is being read and when it can't be found; where both exist and differ, the chain's wins. Neither: null, and the step
 * says "Migrated" with no Details row.
 */
export function usdcMigratedShown(chain: bigint | null, setting: bigint | null): bigint | null {
  return chain ?? setting;
}
