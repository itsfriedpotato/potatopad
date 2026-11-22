/**
 * Every send the holder page makes, moved here from views/Holder.tsx as it was: the re-check of the contract before each send, the
 * exact approval, the 60 second rule before and after the approval of a claim with proofs, the tools' own quote at the head, the pending
 * lock, the click-time check before a burn. Nothing here is new logic. What changed, all additive:
 *   - the amount is passed in (the page now states a fixed amount; v1 parsed it from a field),
 *   - `send` returns the transaction's hash instead of `true`, for the "View transaction" link,
 *   - a `step` value says which of two wallet requests is being asked for, for the line under a waiting button.
 * Every send still goes through lib/send.ts sendChecked: chain check, simulation, account re-read, then the wallet.
 */
import { useRef, useState } from "react";
import type { Abi, Address, Chain, Hex, PublicClient, WalletClient } from "viem";
import { LateQuoteRefused, quoteLateClaim } from "@tools/late-quote-lib.js";
import { ERC20_ABI, MIGRATION_ABI } from "../lib/abi";
import { RED } from "../lib/copy";
import { explainError } from "../lib/errors";
import { amount as fmt, utc } from "../lib/format";
import { burnAllEarlySentence, burnAllGate } from "../lib/gating";
import { staleDataSentence } from "../lib/late";
import type { MigrationState } from "../lib/reads";
import { verifyMigration } from "../lib/safety";
import { sendChecked } from "../lib/send";

/** What a send needs to know: the configured RPC client, the wallet, the account the page read for, and the migration it verified. */
export interface SendContext {
  read: PublicClient;
  chain: Chain;
  wallet: WalletClient | null;
  account: Address;
  migration: Address;
  deployTx: Hex;
}

/**
 * Page audit round 2, L-1: accounts with a transaction that may still land. Module-level, so a re-render or remount of an action
 * can't forget it; only a page reload clears it, and the message tells the holder to check the hash first. It is keyed by account
 * across every migration on the page, which is stricter than v1's single migration, never looser.
 */
const pendingByAccount = new Set<Address>();

/** The only sends an owner-only warning still allows: none takes a proof, and none gives the owner anything. */
const OWNER_ONLY_ALLOWED = new Set(["claim", "refund", "cancelStale", "burnAll"]);

/** Which wallet request of a two-request action is being asked for. One-request sends have no step. */
export type Step = { index: 1 | 2; kind: "approve" | "deposit" | "claim"; amount: bigint } | null;

/** What `checkedSend` reports back: one sentence, the pending lock, and whether the wallet was found on another account. */
export interface SendReport {
  setMessage: (text: string) => void;
  setLocked: () => void;
  setSwitched: (switched: boolean) => void;
}

/**
 * One send, with its two gates, as v1's `send` had them: the contract is checked again first (and an owner-only verdict lets through
 * only the fixed proof-free set), then lib/send.ts sendChecked (chain check, simulation, account re-read, then the wallet). A plain
 * function, so both gates are unit-tested. Returns the mined transaction's hash, or false.
 */
export async function checkedSend(p: SendContext, report: SendReport, address: Address, abi: Abi, functionName: string, args: readonly unknown[], o: { proofFree?: boolean } = {}): Promise<Hex | false> {
  if (!p.wallet) {
    report.setMessage("Your wallet isn't ready. Reconnect it.");
    return false;
  }
  // Re-check the contract before every send: the verdict on screen may be minutes old.
  const v = await verifyMigration(p.read, p.migration, p.deployTx);
  // Round 3, M-1: an owner-only refusal still allows claim, refund and cancelStale; never deposit or a late claim. Page audit M1.9
  // round 1, L-2: the caller's flag alone isn't enough; the function must be one of the fixed set that gives the owner nothing.
  if (!v.ok && !(v.ownerOnly && o.proofFree && OWNER_ONLY_ALLOWED.has(functionName))) {
    report.setMessage(v.reason);
    return false;
  }
  const r = await sendChecked({ read: p.read, wallet: p.wallet, chain: p.chain, account: p.account, address, abi, functionName, args });
  report.setSwitched(!r.ok && r.switched === true);
  if (!r.ok) {
    report.setMessage(r.message);
    // L-3: a transaction that may still land locks every action until the page is reloaded.
    if (r.pending) report.setLocked();
    return false;
  }
  return r.hash;
}

export function useSend(p: SendContext) {
  const [busyState, setBusyState] = useState(false);
  const [, setLockTick] = useState(0);
  const locked = pendingByAccount.has(p.account);
  const setLocked = (on: boolean) => {
    if (on) pendingByAccount.add(p.account);
    setLockTick((t) => t + 1);
  };
  const busy = busyState || locked;
  const setBusy = (v: boolean) => setBusyState(v);
  const [message, setMessage] = useState<string | null>(null);
  const [step, setStep] = useState<Step>(null);
  // R9-18: the last send found the wallet on another account. Nothing is then said about this account's approval.
  const switchedRef = useRef(false);
  /** Returns the mined transaction's hash, or false. */
  const report: SendReport = { setMessage, setLocked: () => setLocked(true), setSwitched: (v) => (switchedRef.current = v) };
  const send = (address: Address, abi: Abi, functionName: string, args: readonly unknown[], o: { proofFree?: boolean } = {}): Promise<Hex | false> => checkedSend(p, report, address, abi, functionName, args, o);
  /** Page audit round 2, L-5: any throw in a click handler becomes a sentence, and the button is released. */
  const guarded = (fn: () => Promise<void>) => async () => {
    setBusy(true);
    setMessage(null);
    try {
      await fn();
    } catch (error) {
      setMessage(explainError(error));
    } finally {
      setStep(null);
      setBusy(false);
    }
  };
  return { busy, setBusy, message, setMessage, step, setStep, send, guarded, switched: () => switchedRef.current };
}

export type Sender = ReturnType<typeof useSend>;

/**
 * Exact-amount approval, never unlimited (PRD v1.9 §9.3). An allowance that already equals the amount needs no approval; any other is
 * replaced by exactly the amount. Returns true when the allowance is right (whether or not a transaction was needed).
 */
export async function approveExact(s: Sender, p: SendContext, token: Address, amount: bigint): Promise<boolean> {
  const allowance = (await p.read.readContract({ address: token, abi: ERC20_ABI, functionName: "allowance", args: [p.account, p.migration] })) as bigint;
  if (allowance === amount) return true;
  s.setStep({ index: 1, kind: "approve", amount });
  return (await s.send(token, ERC20_ABI, "approve", [p.migration, amount])) !== false;
}

/** The sends that take no proof and give the owner nothing. */
export type SimpleSend = "claim" | "refund" | "cancelStale";

/** claim(), refund() or cancelStale(): one send, no arguments. Returns the hash, or false. */
export async function runSimple(s: Sender, p: SendContext, fn: string, onDone: () => void): Promise<Hex | false> {
  const hash = await s.send(p.migration, MIGRATION_ABI, fn, [], { proofFree: ["claim", "refund", "cancelStale"].includes(fn) });
  if (hash) {
    s.setMessage("Done.");
    onDone();
  }
  return hash;
}

/** An exact approval of `amount`, then deposit(amount, S, proof). Returns the deposit's hash, or false. */
export async function runDeposit(s: Sender, p: SendContext, m: Pick<MigrationState, "oldToken">, a: { amount: bigint; snapshotBalance: bigint; proof: Hex[] }, onDone: () => void): Promise<Hex | false> {
  const approved = await approveExact(s, p, m.oldToken, a.amount);
  if (approved) s.setStep({ index: 2, kind: "deposit", amount: a.amount });
  const hash = approved && (await s.send(p.migration, MIGRATION_ABI, "deposit", [a.amount, a.snapshotBalance, a.proof]));
  // Page audit round 4, L-3: after a mined approval, "nothing was sent" is not the whole story.
  // R9-18: never after a wallet switch, and always naming the account the approval is from.
  if (approved && !hash && !s.switched()) s.setMessage((prev) => `${prev ?? "The deposit didn't go through."} The exact approval of this amount from ${p.account} to the migration still stands; only this migration can use it, and only when that account sends.`);
  if (hash) {
    s.setMessage("Deposited.");
    onDone();
  }
  return hash;
}

export interface LateClaimArgs {
  amount: bigint;
  snapshotBalance: bigint;
  proof: Hex[];
  /** One entry per on-chain balance check, in root order (lib/eligibility.ts lateLimit). */
  eligibility: ReadonlyArray<{ amount: bigint; proof: Hex[] }>;
  /** The payout the page is showing for `amount`. The send is refused unless the tools' quote at the head is exactly this. */
  shownPayout: bigint | null;
  /** How the new token is written in a refusal: its decimals and its label. */
  fresh: { decimals: number; symbol: string };
}

/**
 * The claim that needs the balance-check proofs: an exact approval of `amount`, then lateDepositAndClaim(amount, S, proof, checks).
 * `setProblem` receives a refusal that stops before sending. Returns the claim's hash, or false.
 *
 * `onStale`, when given, is told that the 60 second rule stopped the claim, instead of v1's sentence going to `setProblem`: the page
 * then shows "Preparing your claim" (D15) and reads again. The check, its two places and what it stops are the same either way.
 */
export async function runLateClaim(s: Sender, p: SendContext, m: Pick<MigrationState, "chainId" | "burnAt" | "oldToken">, a: LateClaimArgs, setProblem: (text: string) => void, onDone: () => void, onStale?: () => void): Promise<Hex | false> {
  const stopStale = (sentence: string) => (onStale ? onStale() : setProblem(sentence));
  // R10-05 kept: the head first, before anything is asked of the wallet. The payout itself doesn't move, but the phase, burnAt, the
  // limit and the reserve left on screen are only today's if the head is, so a stale endpoint stops here, with no approval sent.
  const first = await p.read.getBlock();
  const staleFirst = staleDataSentence(m.chainId, first.timestamp);
  if (staleFirst) {
    stopStale(staleFirst);
    return false;
  }
  if (first.timestamp >= m.burnAt) {
    setProblem("The claim window has closed. What is left in the contract burns.");
    return false;
  }
  const before = (await p.read.readContract({ address: m.oldToken, abi: ERC20_ABI, functionName: "allowance", args: [p.account, p.migration] })) as bigint;
  const approved = await approveExact(s, p, m.oldToken, a.amount);
  // R10-05: from here on an exact approval may have been mined; every refusal below says it stands.
  const stands = approved && before !== a.amount ? `The exact approval of this amount from ${p.account} to the migration, mined just now, still stands; only this migration can use it, and only when that account sends.` : "";
  if (!approved) return false;
  s.setStep({ index: 2, kind: "claim", amount: a.amount });
  // R9-11: and again immediately before sending.
  const head = await p.read.getBlock();
  const stale = staleDataSentence(m.chainId, head.timestamp);
  if (stale) {
    stopStale(stale);
    if (stands) s.setMessage(stands);
    return false;
  }
  // HH5: the tools' own quote at this head (late-quote-lib quoteLateClaim): the same fixed amount, to the raw unit, and its refusals
  // (the phase, burnAt, ZeroPayout, LATE_RESERVE). A different amount means the page's read is old: show the new one, send nothing.
  let q;
  try {
    q = await quoteLateClaim(p.read, { chainId: m.chainId, migration: p.migration, amount: a.amount, blockNumber: head.number });
  } catch (e) {
    // The tools' refusal names internals (the reserve, error names); the holder is told only that nothing was sent.
    setProblem(e instanceof LateQuoteRefused ? RED.claimNotSent : explainError(e));
    if (stands) s.setMessage(stands);
    return false;
  }
  if (a.shownPayout !== null && q.payout !== a.shownPayout) {
    setProblem(`The migration now pays ${fmt(q.payout, a.fresh.decimals, a.fresh.symbol)} for this amount, not the figure shown. Nothing was sent; reload and send again.`);
    if (stands) s.setMessage(stands);
    return false;
  }
  // HH5: four arguments, no minimum and no deadline: the payout is fixed. The send simulates first (useSend).
  const hash = await s.send(p.migration, MIGRATION_ABI, "lateDepositAndClaim", [a.amount, a.snapshotBalance, a.proof, a.eligibility.map((e) => ({ amount: e.amount, proof: e.proof }))]);
  if (!hash && !s.switched()) s.setMessage((prev) => `${prev ?? "The claim didn't go through."} The exact approval of this amount from ${p.account} to the migration still stands; only this migration can use it, and only when that account sends.`);
  if (hash) {
    s.setMessage("Late claim done.");
    onDone();
  }
  return hash;
}

/**
 * burnAll(), open to anyone once the claim window has closed. The gate is checked again at the click, on a fresh head by the chain's
 * clock; `clearConfirm` unticks the box, so a tick is for one attempt. Returns the hash, or false.
 */
export async function runBurn(s: Sender, p: SendContext, m: Pick<MigrationState, "phase" | "burnAt">, clearConfirm: () => void, onDone: () => void): Promise<Hex | false> {
  // Refused before burnAt with a sentence, read from the chain's clock at the head, not the visitor's.
  const head = await p.read.getBlock();
  const now = burnAllGate({ phase: m.phase, now: head.timestamp, burnAt: m.burnAt });
  if (now?.kind === "early") {
    s.setMessage(burnAllEarlySentence(utc(now.burnAt), true));
    return false;
  }
  clearConfirm();
  const hash = await s.send(p.migration, MIGRATION_ABI, "burnAll", [], { proofFree: true });
  if (hash) {
    s.setMessage("Burned.");
    onDone();
  }
  return hash;
}
