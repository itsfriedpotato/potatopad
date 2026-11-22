/**
 * The send handlers moved out of views/Holder.tsx, run here against a fake sender and a fake RPC client. They hold what v1 held: an
 * approval is for exactly the amount and never sent when the allowance is already right; a claim with proofs stops on stale data before
 * anything is asked of the wallet, and says an approval stands when it stops after one; a burn is checked again at the click.
 * What is new is only that a hash comes back and a step is named.
 */
import { expect, test } from "vitest";
import type { Address, Hex, PublicClient } from "viem";
import { PHASE } from "../lib/abi";
import { approveExact, runBurn, runDeposit, runLateClaim, runSimple, type SendContext, type Sender, type Step } from "./useActions";

const ME = "0xDcAD33Fc4103C52e10c3c0258ee6f2550F5456F5" as Address;
const MIGRATION = "0xe7043B8095D51285734643E7a7811aDE60eF5F1D" as Address;
const OLD = "0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA" as Address;
const HASH = `0x${"cd".repeat(32)}` as Hex;
const APPROVE_HASH = `0x${"aa".repeat(32)}` as Hex;
const AMOUNT = 421_112n * 10n ** 18n;
const NOW = 1_800_000_000n;

interface Sent {
  address: Address;
  functionName: string;
  args: readonly unknown[];
  proofFree: boolean;
}

/** A sender that records every send. `fail` names the functions that don't go through. */
function sender(o: { fail?: string[]; switched?: boolean } = {}) {
  const sent: Sent[] = [];
  const steps: Step[] = [];
  let message: string | null = null;
  const s = {
    busy: false,
    setBusy: () => undefined,
    get message() {
      return message;
    },
    setMessage: (v: string | null | ((prev: string | null) => string | null)) => {
      message = typeof v === "function" ? v(message) : v;
    },
    step: null,
    setStep: (v: Step) => {
      steps.push(v);
    },
    send: async (address: Address, _abi: unknown, functionName: string, args: readonly unknown[], opts: { proofFree?: boolean } = {}) => {
      sent.push({ address, functionName, args, proofFree: opts.proofFree === true });
      if (o.fail?.includes(functionName)) {
        message = `${functionName} was refused.`;
        return false as const;
      }
      return functionName === "approve" ? APPROVE_HASH : HASH;
    },
    guarded: (fn: () => Promise<void>) => fn,
    switched: () => o.switched === true,
  };
  return { s: s as unknown as Sender, sent, steps, message: () => message };
}

/** A read client: an allowance, and a head whose timestamp follows `heads` (one per getBlock call). */
function context(o: { allowance?: bigint; heads?: bigint[] } = {}) {
  const calls: string[] = [];
  const heads = [...(o.heads ?? [])];
  const read = {
    readContract: async (a: { functionName: string; args: readonly unknown[] }) => {
      calls.push(a.functionName);
      if (a.functionName === "allowance") {
        expect(a.args).toEqual([ME, MIGRATION]);
        return o.allowance ?? 0n;
      }
      throw new Error(`unexpected read: ${a.functionName}`);
    },
    getBlock: async () => {
      calls.push("getBlock");
      return { number: 500n, timestamp: heads.length > 0 ? heads.shift()! : NOW };
    },
    getChainId: async () => 5042,
    getCode: async () => {
      throw new Error("the quote's reads are not answered in this test");
    },
    multicall: async () => {
      throw new Error("the quote's reads are not answered in this test");
    },
  };
  const p: SendContext = { read: read as unknown as PublicClient, chain: {} as SendContext["chain"], wallet: {} as SendContext["wallet"], account: ME, migration: MIGRATION, deployTx: HASH };
  return { p, calls };
}

test("an approval is for exactly the amount, to the migration only, and is not sent when the allowance is already that amount", async () => {
  const a = sender();
  expect(await approveExact(a.s, context({ allowance: 0n }).p, OLD, AMOUNT)).toBe(true);
  expect(a.sent).toEqual([{ address: OLD, functionName: "approve", args: [MIGRATION, AMOUNT], proofFree: false }]);
  expect(a.steps).toEqual([{ index: 1, kind: "approve", amount: AMOUNT }]);

  const b = sender();
  expect(await approveExact(b.s, context({ allowance: AMOUNT }).p, OLD, AMOUNT)).toBe(true);
  expect(b.sent).toEqual([]);
  expect(b.steps).toEqual([]);

  // A larger allowance left by anything else is brought down to the exact amount, never left standing.
  const c = sender();
  await approveExact(c.s, context({ allowance: AMOUNT * 5n }).p, OLD, AMOUNT);
  expect(c.sent[0].args).toEqual([MIGRATION, AMOUNT]);

  const d = sender({ fail: ["approve"] });
  expect(await approveExact(d.s, context().p, OLD, AMOUNT)).toBe(false);
});

test("deposit: the exact approval, then deposit(amount, S, proof); the hash comes back and each step is named", async () => {
  const a = sender();
  let done = 0;
  const proof = [`0x${"11".repeat(32)}`] as Hex[];
  const hash = await runDeposit(a.s, context().p, { oldToken: OLD }, { amount: AMOUNT, snapshotBalance: AMOUNT + 5n, proof }, () => done++);
  expect(hash).toBe(HASH);
  expect(a.sent.map((x) => [x.address, x.functionName, x.args])).toEqual([[OLD, "approve", [MIGRATION, AMOUNT]], [MIGRATION, "deposit", [AMOUNT, AMOUNT + 5n, proof]]]);
  expect(a.steps).toEqual([{ index: 1, kind: "approve", amount: AMOUNT }, { index: 2, kind: "deposit", amount: AMOUNT }]);
  expect(a.message()).toBe("Deposited.");
  expect(done).toBe(1);
});

test("deposit: a refused approval sends no deposit; a deposit that fails after the approval says the exact approval still stands", async () => {
  const a = sender({ fail: ["approve"] });
  expect(await runDeposit(a.s, context().p, { oldToken: OLD }, { amount: AMOUNT, snapshotBalance: AMOUNT, proof: [] }, () => undefined)).toBe(false);
  expect(a.sent.map((x) => x.functionName)).toEqual(["approve"]);
  expect(a.message()).toBe("approve was refused.");

  const b = sender({ fail: ["deposit"] });
  let done = 0;
  expect(await runDeposit(b.s, context().p, { oldToken: OLD }, { amount: AMOUNT, snapshotBalance: AMOUNT, proof: [] }, () => done++)).toBe(false);
  expect(b.message()).toBe(`deposit was refused. The exact approval of this amount from ${ME} to the migration still stands; only this migration can use it, and only when that account sends.`);
  expect(done).toBe(0);

  // R9-18: after a wallet switch nothing is said about this account's approval.
  const c = sender({ fail: ["deposit"], switched: true });
  await runDeposit(c.s, context().p, { oldToken: OLD }, { amount: AMOUNT, snapshotBalance: AMOUNT, proof: [] }, () => undefined);
  expect(c.message()).toBe("deposit was refused.");
});

test("claim, refund and cancelStale are one send with no arguments, flagged proof-free; anything else is not", async () => {
  for (const fn of ["claim", "refund", "cancelStale"]) {
    const a = sender();
    let done = 0;
    expect(await runSimple(a.s, context().p, fn, () => done++)).toBe(HASH);
    expect(a.sent).toEqual([{ address: MIGRATION, functionName: fn, args: [], proofFree: true }]);
    expect(a.steps).toEqual([]);
    expect(done).toBe(1);
  }
  const b = sender();
  await runSimple(b.s, context().p, "deposit", () => undefined);
  expect(b.sent[0].proofFree).toBe(false);
  const c = sender({ fail: ["claim"] });
  expect(await runSimple(c.s, context().p, "claim", () => undefined)).toBe(false);
});

const lateArgs = { amount: AMOUNT, snapshotBalance: AMOUNT, proof: [] as Hex[], eligibility: [{ amount: AMOUNT, proof: [] as Hex[] }], shownPayout: 1n, fresh: { decimals: 18, symbol: "NEW" } };
const claimsM = { chainId: 5042, burnAt: NOW + 1_000_000n, oldToken: OLD };
/** The device clock for these tests: the 60 second rule compares the head with Date.now. */
async function atDeviceTime<T>(seconds: bigint, fn: () => Promise<T>): Promise<T> {
  const real = Date.now;
  Date.now = () => Number(seconds) * 1000;
  try {
    return await fn();
  } finally {
    Date.now = real;
  }
}

test("a claim with proofs: data over 60 seconds old, either way, stops before anything is asked of the wallet", async () => {
  for (const head of [NOW - 61n, NOW + 61n, NOW - 600n, NOW + 600n]) {
    const a = sender();
    const c = context({ heads: [head] });
    let problem = "";
    const hash = await atDeviceTime(NOW, () => runLateClaim(a.s, c.p, claimsM, lateArgs, (t) => (problem = t), () => undefined));
    expect(hash).toBe(false);
    expect(a.sent).toEqual([]);
    expect(c.calls).toEqual(["getBlock"]);
    expect(problem).toMatch(/nothing is sent on it/);
    expect(a.message()).toBeNull();
  }
});

test("a claim with proofs: a window that closed by the head's clock stops before the approval", async () => {
  const a = sender();
  const c = context();
  let problem = "";
  expect(await atDeviceTime(NOW, () => runLateClaim(a.s, c.p, { ...claimsM, burnAt: NOW }, lateArgs, (t) => (problem = t), () => undefined))).toBe(false);
  expect(a.sent).toEqual([]);
  expect(problem).toBe("The claim window has closed. What is left in the contract burns.");
});

test("a claim with proofs: stale data after the approval sends no claim and says the exact approval, mined just now, still stands", async () => {
  const a = sender();
  const c = context({ heads: [NOW, NOW - 90n] });
  let problem = "";
  expect(await atDeviceTime(NOW, () => runLateClaim(a.s, c.p, claimsM, lateArgs, (t) => (problem = t), () => undefined))).toBe(false);
  expect(a.sent.map((x) => [x.functionName, x.args])).toEqual([["approve", [MIGRATION, AMOUNT]]]);
  expect(problem).toMatch(/90 seconds old/);
  expect(a.message()).toBe(`The exact approval of this amount from ${ME} to the migration, mined just now, still stands; only this migration can use it, and only when that account sends.`);
  expect(a.steps).toEqual([{ index: 1, kind: "approve", amount: AMOUNT }, { index: 2, kind: "claim", amount: AMOUNT }]);

  // With the allowance already exact nothing was mined just now, so nothing is said about an approval.
  const b = sender();
  const c2 = context({ allowance: AMOUNT, heads: [NOW, NOW - 90n] });
  await atDeviceTime(NOW, () => runLateClaim(b.s, c2.p, claimsM, lateArgs, () => undefined, () => undefined));
  expect(b.sent).toEqual([]);
  expect(b.message()).toBeNull();
});

test("a claim with proofs: a refused approval ends it; a quote that can't be made at the head sends no claim", async () => {
  const a = sender({ fail: ["approve"] });
  expect(await atDeviceTime(NOW, () => runLateClaim(a.s, context().p, claimsM, lateArgs, () => undefined, () => undefined))).toBe(false);
  expect(a.sent.map((x) => x.functionName)).toEqual(["approve"]);

  // The tools' quote at the head must answer, and must equal the figure shown, before lateDepositAndClaim is sent.
  const b = sender();
  let problem = "";
  expect(await atDeviceTime(NOW, () => runLateClaim(b.s, context().p, claimsM, lateArgs, (t) => (problem = t), () => undefined))).toBe(false);
  expect(b.sent.map((x) => x.functionName)).toEqual(["approve"]);
  expect(problem).not.toBe("");
  expect(b.message()).toMatch(/still stands/);
});

test("burn: checked again at the click on a fresh head by the chain's clock; early is a sentence and nothing is sent", async () => {
  const early = sender();
  let cleared = 0;
  expect(await runBurn(early.s, context({ heads: [NOW - 1n] }).p, { phase: PHASE.Claiming, burnAt: NOW }, () => cleared++, () => undefined)).toBe(false);
  expect(early.sent).toEqual([]);
  expect(cleared).toBe(0);
  expect(early.message()).toMatch(/Nothing can be burned yet.*Nothing was sent\.$/);

  const open = sender();
  let done = 0;
  expect(await runBurn(open.s, context({ heads: [NOW] }).p, { phase: PHASE.Claiming, burnAt: NOW }, () => cleared++, () => done++)).toBe(HASH);
  expect(open.sent).toEqual([{ address: MIGRATION, functionName: "burnAll", args: [], proofFree: true }]);
  // A tick is for one attempt: it is cleared before the send.
  expect(cleared).toBe(1);
  expect(done).toBe(1);
});
