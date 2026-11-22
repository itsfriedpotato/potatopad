/**
 * The two gates at the click that only the e2e suite held before: the contract is checked again before every send, and under the
 * owner-only verdict only the fixed proof-free set goes through; a claim with proofs is sent only when the tools' quote at the head is
 * exactly the figure on screen. The contract check, the checked send and the tools' quote are replaced here, nothing else.
 */
import { beforeEach, expect, test, vi } from "vitest";
import type { Abi, Address, Hex, PublicClient } from "viem";
import { LateQuoteRefused, quoteLateClaim } from "@tools/late-quote-lib.js";
import { RED } from "../lib/copy";
import { verifyMigration, type Verdict } from "../lib/safety";
import { sendChecked, type SendResult } from "../lib/send";
import { checkedSend, runLateClaim, type SendContext, type Sender, type SendReport } from "./useActions";

vi.mock("../lib/safety", async (original) => ({ ...(await original<typeof import("../lib/safety")>()), verifyMigration: vi.fn() }));
vi.mock("../lib/send", () => ({ sendChecked: vi.fn() }));
vi.mock("@tools/late-quote-lib.js", async (original) => ({ ...(await original<typeof import("@tools/late-quote-lib.js")>()), quoteLateClaim: vi.fn() }));

const ME = "0xDcAD33Fc4103C52e10c3c0258ee6f2550F5456F5" as Address;
const MIGRATION = "0xe7043B8095D51285734643E7a7811aDE60eF5F1D" as Address;
const OLD = "0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA" as Address;
const HASH = `0x${"cd".repeat(32)}` as Hex;
const ABI = [] as unknown as Abi;
const AMOUNT = 421_112n * 10n ** 18n;
const NOW = 1_800_000_000n;

const verify = vi.mocked(verifyMigration);
const checked = vi.mocked(sendChecked);
const quote = vi.mocked(quoteLateClaim);

const OK: Verdict = { ok: true };
const OWNER_ONLY: Verdict = { ok: false, ownerOnly: true, reason: "The contract's owner isn't the Argus Safe." };
const HARD: Verdict = { ok: false, reason: "This isn't the migration contract." };
const TRANSIENT: Verdict = { ok: false, transient: true, reason: "The chain couldn't be read." };

function context(): SendContext {
  const read = {
    readContract: async () => 0n,
    getBlock: async () => ({ number: 500n, timestamp: NOW }),
  };
  return { read: read as unknown as PublicClient, chain: {} as SendContext["chain"], wallet: {} as SendContext["wallet"], account: ME, migration: MIGRATION, deployTx: HASH };
}

function report() {
  const seen = { message: null as string | null, locked: 0, switched: null as boolean | null };
  const r: SendReport = { setMessage: (t) => (seen.message = t), setLocked: () => seen.locked++, setSwitched: (v) => (seen.switched = v) };
  return { r, seen };
}

beforeEach(() => {
  verify.mockReset();
  checked.mockReset();
  quote.mockReset();
  checked.mockResolvedValue({ ok: true, hash: HASH });
});

test("every send checks the contract again first, and a refusal sends nothing", async () => {
  for (const verdict of [HARD, TRANSIENT]) {
    for (const [fn, proofFree] of [["deposit", false], ["claim", true], ["refund", true], ["burnAll", true], ["approve", false]] as const) {
      verify.mockResolvedValue(verdict);
      const { r, seen } = report();
      expect(await checkedSend(context(), r, MIGRATION, ABI, fn, [], { proofFree })).toBe(false);
      expect(seen.message).toBe(verdict.ok ? null : verdict.reason);
    }
  }
  expect(checked).not.toHaveBeenCalled();
  expect(verify).toHaveBeenCalledWith(expect.anything(), MIGRATION, HASH);

  verify.mockResolvedValue(OK);
  const { r, seen } = report();
  expect(await checkedSend(context(), r, MIGRATION, ABI, "deposit", [AMOUNT, AMOUNT, []])).toBe(HASH);
  expect(checked).toHaveBeenCalledTimes(1);
  expect(checked.mock.calls[0][0]).toMatchObject({ account: ME, address: MIGRATION, functionName: "deposit", args: [AMOUNT, AMOUNT, []] });
  expect(seen).toEqual({ message: null, locked: 0, switched: false });
});

test("the owner-only verdict: claim, refund, cancelStale and burnAll go through; deposit, the claim with proofs and an approval never do", async () => {
  verify.mockResolvedValue(OWNER_ONLY);
  for (const fn of ["deposit", "lateDepositAndClaim", "approve"]) {
    // Neither without the caller's flag nor with it: the function itself must be one of the fixed set.
    for (const proofFree of [false, true]) {
      const { r, seen } = report();
      expect(await checkedSend(context(), r, MIGRATION, ABI, fn, [], { proofFree })).toBe(false);
      expect(seen.message).toBe("The contract's owner isn't the Argus Safe.");
    }
  }
  // One of the fixed set, but not flagged by its caller: refused as well.
  expect(await checkedSend(context(), report().r, MIGRATION, ABI, "claim", [])).toBe(false);
  expect(checked).not.toHaveBeenCalled();

  for (const fn of ["claim", "refund", "cancelStale", "burnAll"]) {
    expect(await checkedSend(context(), report().r, MIGRATION, ABI, fn, [], { proofFree: true })).toBe(HASH);
  }
  expect(checked.mock.calls.map((c) => c[0].functionName)).toEqual(["claim", "refund", "cancelStale", "burnAll"]);
});

test("a send that didn't go through reports its sentence, the pending lock and a switched wallet; no wallet is a sentence", async () => {
  verify.mockResolvedValue(OK);
  checked.mockResolvedValue({ ok: false, message: "It may still land.", pending: HASH } as SendResult);
  const a = report();
  expect(await checkedSend(context(), a.r, MIGRATION, ABI, "claim", [], { proofFree: true })).toBe(false);
  expect(a.seen).toEqual({ message: "It may still land.", locked: 1, switched: false });

  checked.mockResolvedValue({ ok: false, message: "Another account.", switched: true } as SendResult);
  const b = report();
  expect(await checkedSend(context(), b.r, MIGRATION, ABI, "claim", [], { proofFree: true })).toBe(false);
  expect(b.seen).toEqual({ message: "Another account.", locked: 0, switched: true });

  const c = report();
  verify.mockClear();
  expect(await checkedSend({ ...context(), wallet: null }, c.r, MIGRATION, ABI, "claim", [], { proofFree: true })).toBe(false);
  expect(c.seen.message).toBe("Your wallet isn't ready. Reconnect it.");
  expect(verify).not.toHaveBeenCalled();
});

/** A sender that records every send and goes through. */
function sender() {
  const sent: Array<{ functionName: string; args: readonly unknown[] }> = [];
  let message: string | null = null;
  const s = {
    busy: false,
    setBusy: () => undefined,
    setMessage: (v: string | null | ((prev: string | null) => string | null)) => {
      message = typeof v === "function" ? v(message) : v;
    },
    step: null,
    setStep: () => undefined,
    send: async (_address: Address, _abi: unknown, functionName: string, args: readonly unknown[]) => {
      sent.push({ functionName, args });
      return HASH;
    },
    guarded: (fn: () => Promise<void>) => fn,
    switched: () => false,
  };
  return { s: s as unknown as Sender, sent, message: () => message };
}

const claimsM = { chainId: 5042, burnAt: NOW + 1_000_000n, oldToken: OLD };
const lateArgs = { amount: AMOUNT, snapshotBalance: AMOUNT, proof: [] as Hex[], eligibility: [{ amount: AMOUNT, proof: [] as Hex[] }], shownPayout: 1_000n, fresh: { decimals: 18, symbol: "NEW" } };

async function atDeviceTime<T>(seconds: bigint, fn: () => Promise<T>): Promise<T> {
  const real = Date.now;
  Date.now = () => Number(seconds) * 1000;
  try {
    return await fn();
  } finally {
    Date.now = real;
  }
}

test("a claim with proofs is sent only when the tools' quote at the head is exactly the figure shown", async () => {
  for (const payout of [999n, 1_001n, 0n]) {
    quote.mockResolvedValue({ payout } as Awaited<ReturnType<typeof quoteLateClaim>>);
    const a = sender();
    let problem = "";
    expect(await atDeviceTime(NOW, () => runLateClaim(a.s, context(), claimsM, lateArgs, (t) => (problem = t), () => undefined))).toBe(false);
    expect(a.sent.map((x) => x.functionName)).toEqual(["approve"]);
    expect(problem).toMatch(/not the figure shown\. Nothing was sent/);
    expect(a.message()).toMatch(/still stands/);
  }

  quote.mockResolvedValue({ payout: 1_000n } as Awaited<ReturnType<typeof quoteLateClaim>>);
  const b = sender();
  let done = 0;
  expect(await atDeviceTime(NOW, () => runLateClaim(b.s, context(), claimsM, lateArgs, () => undefined, () => done++))).toBe(HASH);
  expect(b.sent.map((x) => x.functionName)).toEqual(["approve", "lateDepositAndClaim"]);
  expect(b.sent[1].args).toEqual([AMOUNT, AMOUNT, [], [{ amount: AMOUNT, proof: [] }]]);
  expect(done).toBe(1);
  // The quote was asked for this migration, this amount, at the head just read.
  expect(quote.mock.calls.at(-1)?.[1]).toEqual({ chainId: 5042, migration: MIGRATION, amount: AMOUNT, blockNumber: 500n });
});

test("a claim the tools refuse at the head sends nothing, and their own words are not printed", async () => {
  quote.mockRejectedValue(new LateQuoteRefused("LATE_RESERVE: the late-claim reserve has too little left"));
  const a = sender();
  let problem = "";
  expect(await atDeviceTime(NOW, () => runLateClaim(a.s, context(), claimsM, lateArgs, (t) => (problem = t), () => undefined))).toBe(false);
  expect(a.sent.map((x) => x.functionName)).toEqual(["approve"]);
  expect(problem).toBe(RED.claimNotSent);
  expect(problem).not.toMatch(/late|reserve|LATE/i);
  expect(a.message()).toMatch(/still stands/);
});

test("the 60 second rule at the click, told as a signal: nothing is asked of the wallet and no sentence is printed", async () => {
  // Before the approval.
  const a = sender();
  let problem = "";
  let stale = 0;
  const old = { ...context(), read: { readContract: async () => 0n, getBlock: async () => ({ number: 500n, timestamp: NOW - 61n }) } as unknown as PublicClient };
  expect(await atDeviceTime(NOW, () => runLateClaim(a.s, old, claimsM, lateArgs, (t) => (problem = t), () => undefined, () => stale++))).toBe(false);
  expect(a.sent).toEqual([]);
  expect([problem, stale, a.message()]).toEqual(["", 1, null]);

  // After the approval: the claim is not sent, and the approval is still said to stand.
  const heads = [NOW, NOW - 90n];
  const later = { ...context(), read: { readContract: async () => 0n, getBlock: async () => ({ number: 500n, timestamp: heads.shift()! }) } as unknown as PublicClient };
  const b = sender();
  stale = 0;
  expect(await atDeviceTime(NOW, () => runLateClaim(b.s, later, claimsM, lateArgs, (t) => (problem = t), () => undefined, () => stale++))).toBe(false);
  expect(b.sent.map((x) => x.functionName)).toEqual(["approve"]);
  expect([problem, stale]).toEqual(["", 1]);
  expect(b.message()).toMatch(/mined just now, still stands/);
  expect(quote).not.toHaveBeenCalled();
});
