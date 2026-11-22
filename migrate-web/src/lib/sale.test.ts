/**
 * "Migrated N USDC" read from the chain (owner ruling, 2026-11-22): the search of lib/sale.ts on a made-up chain. What must hold: the
 * figure is the pool's payment for exactly the withdrawn old tokens, paid for by the Safe, after the withdrawal and before claims
 * opened; nothing a stranger can do changes it; and the search costs a bounded number of reads.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { encodeAbiParameters, pad, toEventSelector, type Address, type Hex } from "viem";
import { expect, test } from "vitest";
import { ARC_OWNER_SAFE } from "@tools/migration-checks.js";
import { V3_SWAP_TOPIC } from "@tools/own-launch.js";
import { PHASE } from "./abi";
import type { MigrationState } from "./reads";
import { blockJustAfter, findSale, SALE_LOG_CHUNK, SALE_MAX_CHUNKS, SALE_MAX_RECEIPTS, SALE_SEARCH_STEPS, saleFactsOf, usdcMigratedShown, WITHDRAWN_TOPIC, type SaleFacts, type SaleLog, type SaleReads, type SaleReceipt } from "./sale";

const MIGRATION = "0xe7043B8095D51285734643E7a7811aDE60eF5F1D" as Address;
const SAFE = "0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB" as Address;
const POOL = "0xe59c7FaDA87C866cfFC9261c4E7Cb19848f0F3Db" as Address;
const KAIRO = "0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA" as Address;
const USDC = "0x3600000000000000000000000000000000000000" as Address;
const ROUTER = "0x00000000000000000000000000000000000a11ce" as Address;
const STRANGER = "0x00000000000000000000000000000000000bad01" as Address;
const TRANSFER_TOPIC = toEventSelector("Transfer(address,address,uint256)");

const WITHDRAWN = 392_500_000n * 10n ** 18n;
const PAID = 22_976_280_000n;
/** Arc's pace on this chain: two blocks a second. */
const T0 = 1_700_000_000n;
const timeOf = (n: bigint) => T0 + n / 2n;
const SNAPSHOT_BLOCK = 1_000_000n;
/** Claims opened here; the head is 60 days of blocks later. */
const CLAIM_BLOCK = 4_000_000n;
const HEAD = CLAIM_BLOCK + 60n * 172_800n;

const facts = (over: Partial<SaleFacts> = {}): SaleFacts => ({ migration: MIGRATION, owner: SAFE, sourcePool: POOL, oldToken: KAIRO, quoteToken: USDC, withdrawnAmount: WITHDRAWN, totalDeposited: WITHDRAWN, claimStart: timeOf(CLAIM_BLOCK), snapshotBlock: SNAPSHOT_BLOCK, head: { number: HEAD, time: timeOf(HEAD) }, ...over });

interface Tx {
  hash: Hex;
  blockNumber: bigint;
  logs: Array<{ address: Address; topics: Hex[]; data: Hex }>;
}
const word = (a: Address) => pad(a).toLowerCase() as Hex;
let nextHash = 1;
const tx = (blockNumber: bigint, logs: Tx["logs"]): Tx => ({ hash: pad(`0x${(nextHash++).toString(16)}`) as Hex, blockNumber, logs });
const withdrawnLog = (to: Address = SAFE, amount = WITHDRAWN) => ({ address: MIGRATION, topics: [WITHDRAWN_TOPIC, word(to)], data: encodeAbiParameters([{ type: "uint256" }], [amount]) });
const transferLog = (from: Address, to: Address, amount: bigint) => ({ address: KAIRO, topics: [TRANSFER_TOPIC, word(from), word(to)], data: encodeAbiParameters([{ type: "uint256" }], [amount]) });
/** USDC (0x36...) sorts below KAIRO (0x3E...), so the pool's token0 is USDC: amount0 is the USDC paid out (negative), amount1 the old token taken in. */
const swapLog = (recipient: Address, oldIn: bigint, usdcOut: bigint, pool: Address = POOL) => ({
  address: pool,
  topics: [V3_SWAP_TOPIC, word(ROUTER), word(recipient)],
  data: encodeAbiParameters([{ type: "int256" }, { type: "int256" }, { type: "uint160" }, { type: "uint128" }, { type: "int24" }], [-usdcOut, oldIn, 2n ** 96n, 10n ** 18n, 0]),
});
/** The Safe's own sale: the old token leaves the Safe for the pool, then the pool's Swap pays the Safe. */
const saleLogs = (oldIn = WITHDRAWN, usdcOut = PAID) => [transferLog(SAFE, POOL, oldIn), swapLog(SAFE, oldIn, usdcOut)];

/** A chain of transactions, and reads that count themselves. Log indexes run across each block, as on a real chain. */
function chain(txs: Tx[], o: { token0?: Address; time?: (n: bigint) => bigint; failLogs?: boolean } = {}) {
  const calls = { blockTime: 0, poolToken0: 0, logs: [] as Array<[bigint, bigint]>, receipt: [] as Hex[] };
  const placed = new Map<Hex, { tx: Tx; first: number; index: number }>();
  const perBlock = new Map<bigint, { logs: number; txs: number }>();
  for (const t of [...txs].sort((a, b) => (a.blockNumber < b.blockNumber ? -1 : a.blockNumber > b.blockNumber ? 1 : 0))) {
    const b = perBlock.get(t.blockNumber) ?? { logs: 0, txs: 0 };
    placed.set(t.hash, { tx: t, first: b.logs, index: b.txs });
    perBlock.set(t.blockNumber, { logs: b.logs + t.logs.length, txs: b.txs + 1 });
  }
  const reads: SaleReads = {
    blockTime: async (n) => {
      calls.blockTime++;
      return (o.time ?? timeOf)(n);
    },
    poolToken0: async () => {
      calls.poolToken0++;
      return o.token0 ?? USDC;
    },
    logs: async (from, to) => {
      calls.logs.push([from, to]);
      if (o.failLogs) throw new Error("429");
      const out: SaleLog[] = [];
      for (const { tx: t, first } of placed.values()) {
        if (t.blockNumber < from || t.blockNumber > to) continue;
        t.logs.forEach((l, i) => {
          const wanted = (l.address === MIGRATION && l.topics[0] === WITHDRAWN_TOPIC) || (l.address === POOL && l.topics[0] === V3_SWAP_TOPIC);
          if (wanted) out.push({ ...l, logIndex: first + i, blockNumber: t.blockNumber, transactionHash: t.hash });
        });
      }
      return out;
    },
    receipt: async (hash): Promise<SaleReceipt> => {
      calls.receipt.push(hash);
      const p = placed.get(hash)!;
      return { status: "success", blockNumber: p.tx.blockNumber, transactionIndex: p.index, logs: p.tx.logs.map((l, i) => ({ ...l, logIndex: p.first + i })) };
    },
  };
  return { reads, calls };
}

const SALE_BLOCK = CLAIM_BLOCK - 5_000n;

test("the runbook's shape: one Safe transaction withdraws and sells; the figure is the pool's USDC for exactly the withdrawn tokens", async () => {
  const bundle = tx(SALE_BLOCK, [withdrawnLog(), ...saleLogs()]);
  const { reads, calls } = chain([bundle]);
  expect(await findSale(reads, facts())).toEqual({ usdc: PAID, tx: bundle.hash, blockNumber: SALE_BLOCK });
  // The cost: block headers to find a block just after claimStart, one token0, one log query, one receipt.
  expect(calls.blockTime).toBeLessThanOrEqual(3);
  expect(calls.poolToken0).toBe(1);
  expect(calls.logs).toHaveLength(1);
  expect(calls.receipt).toEqual([bundle.hash]);
});

test("the withdrawal and the sale as two transactions, a day apart: found, with one log query per 9,000 blocks and never a wider one", async () => {
  const withdrawal = tx(CLAIM_BLOCK - 172_800n, [withdrawnLog()]);
  const sale = tx(CLAIM_BLOCK - 40_000n, saleLogs());
  const { reads, calls } = chain([withdrawal, sale]);
  expect((await findSale(reads, facts()))?.usdc).toBe(PAID);
  expect(calls.logs.length).toBeGreaterThan(15);
  expect(calls.logs.length).toBeLessThanOrEqual(21);
  for (const [from, to] of calls.logs) {
    expect(to - from + 1n).toBeLessThanOrEqual(SALE_LOG_CHUNK);
    expect(from).toBeGreaterThan(SNAPSHOT_BLOCK);
    expect(to).toBeLessThanOrEqual(HEAD);
  }
  // It walks back from claims opening and stops at the withdrawal: no query below it, none far above claimStart.
  expect(calls.logs.at(-1)![0]).toBeLessThanOrEqual(withdrawal.blockNumber);
  expect(calls.logs.at(-1)![1]).toBeGreaterThanOrEqual(withdrawal.blockNumber);
  expect(calls.logs[0][1] - CLAIM_BLOCK).toBeLessThan(2_000n);
  expect(calls.receipt).toEqual([sale.hash]);
});

test("the pool's tokens in the other order give the same figure", async () => {
  const swap = { address: POOL, topics: [V3_SWAP_TOPIC, word(ROUTER), word(SAFE)], data: encodeAbiParameters([{ type: "int256" }, { type: "int256" }, { type: "uint160" }, { type: "uint128" }, { type: "int24" }], [WITHDRAWN, -PAID, 2n ** 96n, 10n ** 18n, 0]) };
  const { reads } = chain([tx(SALE_BLOCK, [withdrawnLog(), transferLog(SAFE, POOL, WITHDRAWN), swap])], { token0: KAIRO });
  expect((await findSale(reads, facts()))?.usdc).toBe(PAID);
});

test("a stranger can't change the figure: USDC sent to the Safe, swaps that name the Safe, a copy of the exact amount paid for by someone else", async () => {
  const withdrawal = tx(SALE_BLOCK - 10n, [withdrawnLog()]);
  const sale = tx(SALE_BLOCK, saleLogs());
  const noise = [
    // USDC sent straight to the Safe: no pool log at all.
    tx(SALE_BLOCK + 1n, [{ address: USDC, topics: [TRANSFER_TOPIC, word(STRANGER), word(SAFE)], data: encodeAbiParameters([{ type: "uint256" }], [5_000_000_000_000n]) }]),
    // A stranger's swap in the pool that pays the Safe, any size.
    tx(SALE_BLOCK + 2n, [transferLog(STRANGER, POOL, 7n * 10n ** 18n), swapLog(SAFE, 7n * 10n ** 18n, 99_000_000_000n)]),
    // The exact amount, paying the Safe, but the old tokens came from the stranger: the tools' check refuses it.
    tx(SALE_BLOCK + 3n, [transferLog(STRANGER, POOL, WITHDRAWN), swapLog(SAFE, WITHDRAWN, 1n)]),
    // The exact amount paid for by the Safe in a look-alike pool: not the pinned pool's log.
    tx(SALE_BLOCK + 4n, [transferLog(SAFE, STRANGER, WITHDRAWN), swapLog(SAFE, WITHDRAWN, 77n, STRANGER)]),
    // An ordinary trade paying the trader.
    tx(SALE_BLOCK + 5n, [transferLog(STRANGER, POOL, WITHDRAWN), swapLog(STRANGER, WITHDRAWN, 123n)]),
  ];
  const { reads, calls } = chain([withdrawal, sale, ...noise]);
  expect(await findSale(reads, facts())).toEqual({ usdc: PAID, tx: sale.hash, blockNumber: SALE_BLOCK });
  // Only the two logs with the receiver and the exact amount cost a receipt.
  expect(calls.receipt).toHaveLength(2);
});

test("no figure unless the chain shows exactly one sale", async () => {
  const withdrawal = tx(SALE_BLOCK - 10n, [withdrawnLog()]);
  // None: the Safe has not sold (or sold another amount).
  expect(await findSale(chain([withdrawal]).reads, facts())).toBeNull();
  expect(await findSale(chain([withdrawal, tx(SALE_BLOCK, saleLogs(WITHDRAWN - 1n))]).reads, facts())).toBeNull();
  // Two that both pass: ambiguous.
  expect(await findSale(chain([withdrawal, tx(SALE_BLOCK, saleLogs()), tx(SALE_BLOCK + 9n, saleLogs(WITHDRAWN, PAID + 1n))]).reads, facts())).toBeNull();
  // A sale before the withdrawal, in an earlier block or earlier in the same block, is not this migration's.
  expect(await findSale(chain([tx(SALE_BLOCK - 20n, saleLogs()), withdrawal]).reads, facts())).toBeNull();
  expect(await findSale(chain([tx(SALE_BLOCK, saleLogs()), tx(SALE_BLOCK, [withdrawnLog()])]).reads, facts())).toBeNull();
  // The same two transactions in the other order within one block are the sale.
  expect((await findSale(chain([tx(SALE_BLOCK, [withdrawnLog()]), tx(SALE_BLOCK, saleLogs())]).reads, facts()))?.usdc).toBe(PAID);
  // A sale after claims opened is outside the range.
  expect(await findSale(chain([withdrawal, tx(CLAIM_BLOCK + 50_000n, saleLogs())]).reads, facts())).toBeNull();
});

test("a withdrawal that is not the stored one ends the search: another receiver, or another amount", async () => {
  expect(await findSale(chain([tx(SALE_BLOCK, [withdrawnLog(STRANGER), ...saleLogs()])]).reads, facts())).toBeNull();
  expect(await findSale(chain([tx(SALE_BLOCK, [withdrawnLog(SAFE, WITHDRAWN + 1n), ...saleLogs()])]).reads, facts())).toBeNull();
});

test("bounded: a withdrawal too far before claims opened is not searched for, and too many look-alikes cost no receipt", async () => {
  const far = tx(CLAIM_BLOCK - SALE_LOG_CHUNK * BigInt(SALE_MAX_CHUNKS) - 20_000n, [withdrawnLog(), ...saleLogs()]);
  const a = chain([far]);
  expect(await findSale(a.reads, facts())).toBeNull();
  expect(a.calls.logs).toHaveLength(SALE_MAX_CHUNKS);
  expect(a.calls.receipt).toHaveLength(0);
  expect(a.calls.blockTime).toBeLessThanOrEqual(SALE_SEARCH_STEPS);
  // The floor: nothing at or below the snapshot block is ever asked for.
  const b = chain([], {});
  expect(await findSale(b.reads, facts({ snapshotBlock: CLAIM_BLOCK - 20_000n }))).toBeNull();
  expect(b.calls.logs.length).toBeLessThanOrEqual(4);
  expect(b.calls.logs.at(-1)![0]).toBe(CLAIM_BLOCK - 20_000n + 1n);
  // More candidates than the receipt limit: no figure, and not one receipt fetched.
  const many = Array.from({ length: SALE_MAX_RECEIPTS + 1 }, (_, i) => tx(SALE_BLOCK + BigInt(i) + 1n, [transferLog(STRANGER, POOL, WITHDRAWN), swapLog(SAFE, WITHDRAWN, 1n)]));
  const c = chain([tx(SALE_BLOCK - 10n, [withdrawnLog()]), tx(SALE_BLOCK, saleLogs()), ...many]);
  expect(await findSale(c.reads, facts())).toBeNull();
  expect(c.calls.receipt).toHaveLength(0);
});

test("a read that fails is not an answer: the search rejects, so the caller can look again", async () => {
  await expect(findSale(chain([tx(SALE_BLOCK, [withdrawnLog(), ...saleLogs()])], { failLogs: true }).reads, facts())).rejects.toThrow("429");
});

test("finding a block just after claimStart: a few headers on an even chain, and it ends on an uneven one", async () => {
  const even = chain([]);
  const found = await blockJustAfter(even.reads, timeOf(CLAIM_BLOCK), SNAPSHOT_BLOCK, { number: HEAD, time: timeOf(HEAD) });
  expect(timeOf(found)).toBeGreaterThanOrEqual(timeOf(CLAIM_BLOCK));
  expect(found - CLAIM_BLOCK).toBeLessThan(1_300n);
  expect(even.calls.blockTime).toBeLessThanOrEqual(3);
  // The head is already close: nothing is read.
  const near = chain([]);
  expect(await blockJustAfter(near.reads, timeOf(HEAD) - 30n, SNAPSHOT_BLOCK, { number: HEAD, time: timeOf(HEAD) })).toBe(HEAD);
  expect(near.calls.blockTime).toBe(0);
  // A test fork: 300 blocks, and the clock jumps 14 and 77 days at two of them.
  const DAY = 86_400n;
  const warped = (n: bigint) => T0 + n + (n >= 120n ? 14n * DAY : 0n) + (n >= 180n ? 77n * DAY : 0n);
  for (const claimBlock of [121n, 150n, 179n]) {
    const fork = chain([], { time: warped });
    const b = await blockJustAfter(fork.reads, warped(claimBlock), 100n, { number: 400n, time: warped(400n) });
    expect(warped(b)).toBeGreaterThanOrEqual(warped(claimBlock));
    expect(b).toBeLessThanOrEqual(180n);
    expect(fork.calls.blockTime).toBeLessThanOrEqual(SALE_SEARCH_STEPS);
  }
});

test("the search exists only once claims have opened, and only for a withdrawal that happened", () => {
  const m = (over: Partial<MigrationState>) => ({ phase: PHASE.Claiming, owner: SAFE, sourcePool: POOL, oldToken: KAIRO, quoteToken: USDC, withdrawnAmount: WITHDRAWN, totalDeposited: WITHDRAWN, claimStart: 500n, snapshotBlock: 9n, block: 77n, now: 900n, ...over }) as MigrationState;
  expect(saleFactsOf(MIGRATION, m({}))).toEqual({ migration: MIGRATION, owner: SAFE, sourcePool: POOL, oldToken: KAIRO, quoteToken: USDC, withdrawnAmount: WITHDRAWN, totalDeposited: WITHDRAWN, claimStart: 500n, snapshotBlock: 9n, head: { number: 77n, time: 900n } });
  expect(saleFactsOf(MIGRATION, m({ phase: PHASE.Burned }))).not.toBeNull();
  for (const phase of [PHASE.Created, PHASE.Open, PHASE.Withdrawn, PHASE.Cancelled]) expect(saleFactsOf(MIGRATION, m({ phase })), String(phase)).toBeNull();
  expect(saleFactsOf(MIGRATION, m({ withdrawnAmount: 0n }))).toBeNull();
  expect(saleFactsOf(MIGRATION, m({ claimStart: 0n }))).toBeNull();
  // An owner-only verdict still reads the migration, and there owner() can be anyone: only the pinned Safe's sale is looked for.
  expect(SAFE).toBe(ARC_OWNER_SAFE);
  expect(saleFactsOf(MIGRATION, m({ owner: STRANGER }))).toBeNull();
});

test("what is shown: the chain's figure when there is one, the operator's setting only without it, and nothing with neither", () => {
  expect(usdcMigratedShown(PAID, null)).toBe(PAID);
  // Both, and they differ: the chain's.
  expect(usdcMigratedShown(PAID, 23_000_000_000n)).toBe(PAID);
  expect(usdcMigratedShown(null, 23_000_000_000n)).toBe(23_000_000_000n);
  expect(usdcMigratedShown(null, null)).toBeNull();
});

test("the page asks for the search on the migration's own page only, and the start screen shows the setting as before", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const holder = readFileSync(join(here, "../views/Holder.tsx"), "utf8");
  const start = readFileSync(join(here, "../views/Start.tsx"), "utf8");
  expect(holder).toContain("useMigrationExtras(read, entry, m, { sale: true })");
  expect(holder).toContain("usdcMigrated: usdcMigratedShown(extras.usdcMigrated, entry.usdcMigrated)");
  expect(start).toContain("useMigrationExtras(read, entry, m)");
  expect(start).not.toContain("sale");
});
