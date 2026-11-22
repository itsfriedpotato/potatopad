/** The reads the holder app adds outside the tick: each is made once and kept, and none of them touches the tick's own batches. */
import { expect, test } from "vitest";
import type { Address, Hex, PublicClient } from "viem";
import { cancelTime, snapshotTime, tokenLogo } from "./reads";

const OLD = "0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA" as Address;
const NEW = "0xfbeEE6AF672c620DCafEa34B74ae5e81c245c1bD" as Address;
const MIGRATION = "0xe7043B8095D51285734643E7a7811aDE60eF5F1D" as Address;
const DEPLOY = `0x${"ab".repeat(32)}` as Hex;

function named(name: string, cause?: unknown) {
  const e = new Error(name) as Error & { cause?: unknown };
  e.name = name;
  e.cause = cause;
  return e;
}

function fake(o: { logo?: (address: Address) => Promise<unknown>; logs?: () => Promise<unknown[]> } = {}) {
  const count = { getBlock: 0, readContract: 0, multicall: 0, getLogs: 0, receipt: 0 };
  const asked: Address[] = [];
  const client = {
    getBlock: async (a: { blockNumber: bigint }) => (count.getBlock++, { number: a.blockNumber, timestamp: 1_000_000n + a.blockNumber }),
    readContract: async (a: { address: Address; functionName: string }) => {
      count.readContract++;
      asked.push(a.address);
      expect(a.functionName).toBe("logo");
      return o.logo ? o.logo(a.address) : `ipfs://logo-of-${a.address}`;
    },
    multicall: async () => {
      count.multicall++;
      throw new Error("these reads are not part of a batch");
    },
    getTransactionReceipt: async () => (count.receipt++, { blockNumber: 40n }),
    getLogs: async (a: { address: Address; fromBlock: bigint }) => {
      count.getLogs++;
      expect(a.address).toBe(MIGRATION);
      expect(a.fromBlock).toBe(40n);
      return o.logs ? o.logs() : [{ blockNumber: 77n }];
    },
  };
  return { client: client as unknown as PublicClient, count, asked };
}

test("the snapshot block's time is read once per block and kept", async () => {
  const { client, count } = fake();
  expect(await snapshotTime(client, 29_194_401n)).toBe(1_000_000n + 29_194_401n);
  expect(await snapshotTime(client, 29_194_401n)).toBe(1_000_000n + 29_194_401n);
  expect(count.getBlock).toBe(1);
  await snapshotTime(client, 5n);
  expect(count.getBlock).toBe(2);
  expect(count.multicall).toBe(0);
});

test("a token's logo() is read once, for exactly the token asked about, and never through the tick's batch", async () => {
  const { client, count, asked } = fake();
  expect(await tokenLogo(client, NEW)).toBe(`ipfs://logo-of-${NEW}`);
  expect(await tokenLogo(client, NEW)).toBe(`ipfs://logo-of-${NEW}`);
  expect(await tokenLogo(client, NEW.toLowerCase() as Address)).toBe(`ipfs://logo-of-${NEW}`);
  expect(count.readContract).toBe(1);
  expect(asked).toEqual([NEW]);
  // The old token's logo is its own read, of its own address.
  expect(await tokenLogo(client, OLD)).toBe(`ipfs://logo-of-${OLD}`);
  expect(asked).toEqual([NEW, OLD]);
  expect(count.multicall).toBe(0);
});

test("a token without logo() answers null, once; a network failure is not an answer and is tried again", async () => {
  const none = fake({ logo: async () => Promise.reject(named("ContractFunctionExecutionError", named("ContractFunctionRevertedError"))) });
  expect(await tokenLogo(none.client, NEW)).toBeNull();
  expect(await tokenLogo(none.client, NEW)).toBeNull();
  expect(none.count.readContract).toBe(1);
  const empty = fake({ logo: async () => Promise.reject(named("ContractFunctionExecutionError", named("ContractFunctionZeroDataError"))) });
  expect(await tokenLogo(empty.client, NEW)).toBeNull();

  let calls = 0;
  const flaky = fake({ logo: async () => (calls++ === 0 ? Promise.reject(named("HttpRequestError")) : "ipfs://later") });
  await expect(tokenLogo(flaky.client, NEW)).rejects.toThrow("HttpRequestError");
  await new Promise((r) => setTimeout(r, 0));
  expect(await tokenLogo(flaky.client, NEW)).toBe("ipfs://later");
});

test("a logo() value that is empty, not text, or huge is treated as no logo", async () => {
  for (const v of ["", 5, null, "x".repeat(96 * 1024 + 1)]) expect(await tokenLogo(fake({ logo: async () => v }).client, NEW)).toBeNull();
});

test("the cancel date is the block time of the migration's own cancel log, read once; unreadable logs give null, not a guess", async () => {
  const { client, count } = fake();
  expect(await cancelTime(client, MIGRATION, DEPLOY)).toBe(1_000_077n);
  expect(await cancelTime(client, MIGRATION, DEPLOY)).toBe(1_000_077n);
  expect(count).toMatchObject({ receipt: 1, getLogs: 1, getBlock: 1 });
  expect(await cancelTime(fake({ logs: async () => [] }).client, MIGRATION, DEPLOY)).toBeNull();
  const failing = fake({ logs: async () => Promise.reject(new Error("query returned more than 10000 results")) });
  expect(await cancelTime(failing.client, MIGRATION, DEPLOY)).toBeNull();
  expect(await cancelTime(failing.client, MIGRATION, DEPLOY)).toBeNull();
  expect(failing.count.getLogs).toBe(1);
});
