import { expect, test } from "vitest";
import type { Address, Hex } from "viem";
import { loadSent, saveSent, sentKey } from "./sent";

const MIGRATION = "0xe7043B8095D51285734643E7a7811aDE60eF5F1D" as Address;
const ME = "0xDcAD33Fc4103C52e10c3c0258ee6f2550F5456F5" as Address;
const OTHER = "0x1111111111111111111111111111111111111111" as Address;
const HASH = `0x${"ab".repeat(32)}` as Hex;

function store(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
}

test("a kept hash comes back for the same account and migration only", () => {
  const s = store();
  saveSent(s, MIGRATION, ME, { depositTx: HASH });
  expect(loadSent(s, MIGRATION, ME)).toEqual({ depositTx: HASH });
  expect(loadSent(s, MIGRATION, ME.toLowerCase() as Address)).toEqual({ depositTx: HASH });
  expect(loadSent(s, MIGRATION, OTHER)).toEqual({});
  expect(loadSent(s, OTHER, ME)).toEqual({});
});

test("only transaction hashes under the known names are read back; anything else is dropped", () => {
  const key = sentKey(MIGRATION, ME);
  expect(loadSent(store({ [key]: JSON.stringify({ depositTx: "https://example.org/x", claimTx: HASH, other: HASH, refundTx: `${HASH}00`, burnTx: 5 }) }), MIGRATION, ME)).toEqual({ claimTx: HASH });
  for (const raw of ["", "not json", "null", "[]", "5", '"x"']) expect(loadSent(store({ [key]: raw }), MIGRATION, ME)).toEqual({});
});

test("no storage, or a storage that throws, is an empty answer and never an error", () => {
  expect(loadSent(null, MIGRATION, ME)).toEqual({});
  saveSent(null, MIGRATION, ME, { depositTx: HASH });
  const broken = {
    getItem: () => {
      throw new Error("closed");
    },
    setItem: () => {
      throw new Error("full");
    },
  };
  expect(loadSent(broken, MIGRATION, ME)).toEqual({});
  expect(() => saveSent(broken, MIGRATION, ME, { depositTx: HASH })).not.toThrow();
});
