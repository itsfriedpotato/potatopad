import { expect, test } from "vitest";
import type { PublicClient } from "viem";
import * as reads from "./reads";

const MIGRATION = "0x3333333333333333333333333333333333333333" as const;
const KAIRO = "0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA" as const;
const NEW = "0x4444444444444444444444444444444444444444" as const;
const ME = "0x1111111111111111111111111111111111111111" as const;
const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11";

/** Answers for every view the page reads, by function name (balanceOf, symbol and decimals by token). */
const VALUES: Record<string, unknown> = {
  phase: 3, owner: "0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB", portal: "0x4B3E00D773BF865804acDb956aFB5993285d50EB", oldToken: KAIRO, quoteToken: "0x3600000000000000000000000000000000000000",
  sourcePool: "0xe59c7FaDA87C866cfFC9261c4E7Cb19848f0F3Db", newToken: NEW, depositDuration: 1_209_600n, claimDuration: 7_776_000n, cancelGrace: 2_592_000n,
  latePenaltyBps: 2_500, merkleRoot: `0x${"12".repeat(32)}`, snapshotBlock: 29_194_401n, snapshotUri: "ipfs://x", depositEnd: 10n, claimStart: 20n, burnAt: 30n, rateWad: 5n, totalDeposited: 1n, withdrawnAmount: 1n,
  newTokenDeposited: 1n, outstanding: 1n, totalClaimed: 0n, totalRefunded: 0n, totalLateDeposited: 0n, totalLatePaid: 0n, totalPenaltyHeld: 0n, lateTotal: 0n, lateReserveInitial: 0n, lateReserve: 0n, allowance: 0n, deposited: 7n, lateDeposited: 0n, entitlementOf: 9n, claimed: false, refunded: false,
  eligibilityRootCount: 0n, eligibilityRoots: [`0x${"34".repeat(32)}`, 200n, 7n],
};

/** A client that answers through multicall only: any unbatched readContract fails the test. It counts every request. */
function fakeClient() {
  const count = { multicall: 0, getBlock: 0, getChainId: 0, readContract: 0, subcalls: 0 };
  let block = 100n;
  const client = {
    uid: Math.random().toString(),
    getBlock: async () => (count.getBlock++, { number: ++block, timestamp: 1_000n + block }),
    getChainId: async () => (count.getChainId++, 5042),
    readContract: async () => {
      count.readContract++;
      throw new Error("an unbatched read");
    },
    multicall: async (a: { contracts: Array<{ address: string; functionName: string }>; multicallAddress?: string; allowFailure?: boolean }) => {
      count.multicall++;
      count.subcalls += a.contracts.length;
      expect(a.multicallAddress).toBe(MULTICALL3);
      expect(a.allowFailure).toBe(false);
      return a.contracts.map((c) => (c.functionName === "symbol" ? (c.address === NEW ? "KAIRO​" : "KAIRO") : c.functionName === "decimals" ? 18 : c.functionName === "balanceOf" ? (c.address === NEW ? 3n : 4n) : VALUES[c.functionName]));
    },
  };
  return { client: client as unknown as PublicClient, count };
}

test("R9-18: immutables are read once; each tick is one block read and one Multicall3 batch for the migration, one for the wallet", async () => {
  const { client, count } = fakeClient();
  const first = await reads.readMigration(client, MIGRATION);
  const afterFirst = { ...count };
  expect(afterFirst.readContract).toBe(0);
  expect(afterFirst.getChainId).toBe(1);
  // The first read: the immutables and the old token's metadata, the per-tick batch, and the new token's metadata once it exists.
  expect(afterFirst.multicall).toBeLessThanOrEqual(4);
  const second = await reads.readMigration(client, MIGRATION);
  expect(count.getChainId).toBe(1);
  expect(count.getBlock - afterFirst.getBlock).toBe(1);
  expect(count.multicall - afterFirst.multicall).toBe(1);
  expect(count.readContract).toBe(0);
  expect(second.block).toBeGreaterThan(first.block);
  const before = count.multicall;
  const w = await reads.readWallet(client, MIGRATION, second, ME);
  expect(count.multicall - before).toBe(1);
  expect(w).toMatchObject({ address: ME, oldBalance: 4n, deposited: 7n, entitlement: 9n, newBalance: 3n, claimed: false });
  // Every state field is still there.
  expect(second).toMatchObject({ chainId: 5042, phase: 3, latePenaltyBps: 2_500, depositDuration: 1_209_600n, newToken: NEW, burnAt: 30n, rateWad: 5n });
});

test("HH3: the eligibility roots are read at the same block, in one more batch, only once any exist", async () => {
  const { client, count } = fakeClient();
  VALUES.eligibilityRootCount = 2n;
  try {
    await reads.readMigration(client, MIGRATION);
    const before = { ...count };
    const m = await reads.readMigration(client, MIGRATION);
    expect(count.multicall - before.multicall).toBe(2);
    expect(count.readContract).toBe(0);
    expect(m.eligibilityRoots).toEqual([{ root: `0x${"34".repeat(32)}`, checkpointBlock: 200n, lateTotal: 7n }, { root: `0x${"34".repeat(32)}`, checkpointBlock: 200n, lateTotal: 7n }]);
  } finally {
    VALUES.eligibilityRootCount = 0n;
  }
  expect((await reads.readMigration(client, MIGRATION)).eligibilityRoots).toEqual([]);
});

test("R9-14: the token symbols keep their raw on-chain string beside the filtered display one", async () => {
  const { client } = fakeClient();
  const m = await reads.readMigration(client, MIGRATION);
  expect(m.old.symbol).toBe("KAIRO");
  expect(m.fresh?.symbol).toBe("KAIRO");
  expect(m.fresh?.rawSymbol).toBe("KAIRO​");
  expect(m.old.rawSymbol).toBe("KAIRO");
});
