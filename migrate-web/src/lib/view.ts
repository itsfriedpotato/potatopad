/**
 * What one wallet sees on a migration page: the design's page 2 table as one pure function. No React, no chain access.
 *
 * It decides nothing new about safety. Every rule is one of v1's functions, called in this order:
 *   1. the verdict (lib/safety.ts verifyMigration): a hard refusal shows only "Stop"; nothing else is computed.
 *   2. proofFreeAction (lib/gating.ts): Claim and Refund need no snapshot, so no snapshot, balance-check or freshness state can hide them.
 *   3. holderPanel (views/panel.ts): a Deposit or a claim that needs a proof is only ever offered when it says `full`, so never under the
 *      owner-only verdict, a refused or missing snapshot file, or a bad leaf.
 *   4. lateLimit (lib/eligibility.ts), latePayout and the 60 second rule (lib/late.ts) for the claim that needs the balance-check files.
 * The amounts are fixed: a deposit is min(W, S - D), a claim with proofs is for min(W, available). Sends themselves live in the container.
 *
 * Short names: S snapshot balance, D deposited, LD lateDeposited, W old tokens held now.
 */
import type { Address, Hex } from "viem";
import { holderPanel } from "../views/panel";
import { PHASE } from "./abi";
import { BURN, BUTTON, HEADLINE, LABEL, NOTE, RED, SENTENCE, START, STEP_LINE } from "./copy";
import type { LateLimit } from "./eligibility";
import { dateTime, figure as fmtFigure, signedFigure } from "./format";
import { burnAllGate, proofFreeAction } from "./gating";
import { MAX_HEAD_AGE_SECONDS } from "@tools/late-quote-lib.js";
import { latePayout, staleDataSentence } from "./late";
import type { MigrationState, WalletState } from "./reads";
import type { Eligibility } from "./safety";
import { stageOf, urgent, type Stage } from "./stage";

/**
 * The card's states. B1 to F1 are the design's ids. The rest have no drawing and reuse approved words only:
 *   C0, E0  no wallet connected while migrating or cancelled (C2's and E3's label and headline, a Connect button, the address field)
 *   C3      migrating, wallet not in the snapshot (B3's label and headline)
 *   C4      migrating, in the snapshot, nothing deposited and no old tokens in the wallet right now (C2's label, B10's headline). It
 *           is not told it can claim, and not told it can't: its limit is only fixed by a balance check, and it may still hold tokens
 *           by then (bought back, or taken out of a liquidity position)
 *   C5      migrating, in the snapshot, nothing deposited, and a balance check already on chain puts its limit at 0 (C2's label, D9's
 *           headline). A later balance check can only lower a limit, so this is final whatever the wallet holds
 *   STOP    B13's card inside the normal page: the owner-only verdict or a refused file, for a wallet whose only possible action needs a proof
 *   WAIT    a skeleton: the contract is being checked, or the position or the snapshot is still loading
 *   NEW     before deposits open
 * B6, B7, D2 (sending, failed) and B14, D14 (sections open) are overlays the container adds; D13 is the `redLine` on a claim state.
 * F2 and F3 belong to the burn section (burnView), so the card stays F1.
 */
export type StateId =
  | "B1" | "B2" | "B3" | "B4" | "B5" | "B8" | "B9" | "B10" | "B11" | "B12" | "B13"
  | "C0" | "C1" | "C2" | "C3" | "C4" | "C5"
  | "D1" | "D3" | "D4" | "D5" | "D7" | "D8" | "D9" | "D10" | "D11" | "D15" | "D16"
  | "E0" | "E1" | "E2" | "E3"
  | "F1"
  | "STOP" | "WAIT" | "NEW";

export const STATE_IDS: readonly StateId[] = ["B1", "B2", "B3", "B4", "B5", "B8", "B9", "B10", "B11", "B12", "B13", "C0", "C1", "C2", "C3", "C4", "C5", "D1", "D3", "D4", "D5", "D7", "D8", "D9", "D10", "D11", "D15", "D16", "E0", "E1", "E2", "E3", "F1", "STOP", "WAIT", "NEW"];

export type Subject = { kind: "none" } | { kind: "connected"; address: Address } | { kind: "checked"; address: Address };

/** The snapshot file, with no wallet: still loading, unreachable (v1's sentence), refused by checkSnapshotFile, or accepted. */
export type SnapshotState = { kind: "loading" } | { kind: "error"; text: string } | { kind: "refused"; reason: string } | { kind: "ok" };

/** The balance-check files for the subject: v1's LateLimit, or still loading, or unreachable. */
export type LateState = { kind: "loading" } | { kind: "error" } | LateLimit;

export interface Session {
  depositTx?: Hex;
  claimTx?: Hex;
  lateTx?: Hex;
  refundTx?: Hex;
  burnTx?: Hex;
}

export interface ViewInput {
  /** From verifyMigration, unchanged: null verdict is "checking"; ok; ownerOnly; anything else is "hard". */
  verdict: "checking" | "ok" | "ownerOnly" | "hard";
  m: MigrationState | null;
  subject: Subject;
  /** chainProblem(...) !== null for the connected wallet. */
  wrongNetwork: boolean;
  /** The subject's position, read at m's block. null while loading. */
  w: WalletState | null;
  snapshot: SnapshotState;
  /** v1's type: refused, not-in-snapshot, eligible {S, proof}. null until the file is accepted and looked up. */
  eligibility: Eligibility | null;
  late: LateState;
  /** staleDataSentence(m.chainId, m.now, nowMs) === null. Gates only the claim that needs the balance-check files. */
  fresh: boolean;
  session: Session;
}

export type SendAction = "deposit" | "claim" | "lateClaim" | "refund";

export type ViewButton =
  /** `disabled`: the amount is zero, so there is nothing to send. The button is drawn but can't be pressed, and the note says why. */
  | { kind: "send"; action: SendAction; amount: bigint; text: string; disabled?: boolean }
  | { kind: "connect"; text: string }
  | { kind: "switch"; text: string }
  | { kind: "trade"; text: string };

export type Sign = { call: "approve"; amount: bigint } | { call: "deposit" | "claim" | "lateDepositAndClaim" | "refund" };

export interface WalletView {
  id: StateId;
  /** null only before the migration has been read. */
  stage: Stage | null;
  label: { text: string; tone: "plain" | "done" | "stop" } | null;
  /** `token` says whose logo, ticker and decimals to draw. `text` is the two-decimal form. */
  figure: { raw: bigint; token: "old" | "new"; text: string } | null;
  headline: string | null;
  sentence: string | null;
  button: ViewButton | null;
  /** "Deposits are final." with its tooltip. */
  note: { text: string; tooltip?: string } | null;
  /** D13's burn date, or v1's sentence for a snapshot file that can't be loaded. Send errors are added by the container, not here. */
  redLine: string | null;
  /** What the wallet would be asked to sign, in order. An approval is always for exactly the action's amount. */
  signs: Sign[];
  show: { newContract: boolean; addressCheck: boolean; txLink: Hex | null };
}

const min = (a: bigint, b: bigint) => (a < b ? a : b);
const E18 = 10n ** 18n;

const blank = (id: StateId, stage: Stage | null): WalletView => ({ id, stage, label: null, figure: null, headline: null, sentence: null, button: null, note: null, redLine: null, signs: [], show: { newContract: false, addressCheck: false, txLink: null } });
const plain = (text: string) => ({ text, tone: "plain" as const });
const done = (text: string) => ({ text, tone: "done" as const });

/** The on-time claim's amount, as the contract pays it: floor(D * rateWad / 1e18). entitlementOf reads 0 once claimed, so it is recomputed. */
export const onTimeAmount = (deposited: bigint, rateWad: bigint) => (deposited * rateWad) / E18;

/**
 * What a wallet has claimed so far, in the new token: the on-time part if it claimed, plus the part claimed with proofs. Several separate
 * claims with proofs floor separately on chain, so this can differ from what was paid by dust.
 */
export function claimedSum(w: Pick<WalletState, "deposited" | "lateDeposited" | "claimed">, m: Pick<MigrationState, "rateWad" | "latePenaltyBps">): bigint {
  return (w.claimed ? onTimeAmount(w.deposited, m.rateWad) : 0n) + latePayout(w.lateDeposited, m.rateWad, m.latePenaltyBps).payout;
}

/** The freshness input, by v1's rule (the tools' 60 seconds, either direction). */
export const isFresh = (m: Pick<MigrationState, "chainId" | "now">, nowMs: number = Date.now()) => staleDataSentence(m.chainId, m.now, nowMs) === null;

/**
 * How long from `nowMs` until a read taken at chain time `now` stops being fresh by that rule, in milliseconds (0 or less: it already
 * has). The page sets one timer for this, so "Preparing your claim" (D15) replaces a figure at the 60 seconds, not at the next tick.
 */
export const staleAfterMs = (now: bigint, nowMs: number = Date.now()) => (Number(now) + Number(MAX_HEAD_AGE_SECONDS) + 1) * 1000 - nowMs;

/** 0.01 of the old token, in its base units: the least a wallet is offered to deposit, or to claim with the balance check (U26). */
export const minimumOf = (decimals: number) => (decimals >= 2 ? 10n ** BigInt(decimals - 2) : 1n);

/**
 * The line under a waiting button, from what the wallet is asked to sign and never from the card's figure: a claim's figure is the new
 * token paid out, while its approval is for the old tokens moved. `step` is which of the two requests is open; a send of one request
 * has no line.
 */
export function stepLineOf(v: Pick<WalletView, "signs" | "button">, step: "approve" | "send", old: { symbol: string; decimals: number }): string | null {
  const approval = v.signs.find((sign): sign is Extract<Sign, { call: "approve" }> => sign.call === "approve");
  if (!approval) return null;
  const amount = signedFigure(approval.amount, old.decimals);
  if (step === "approve") return STEP_LINE.approve(amount, old.symbol);
  return v.button?.kind === "send" && v.button.action === "deposit" ? STEP_LINE.deposit(amount, old.symbol) : STEP_LINE.claim;
}

export function resolveWalletView(i: ViewInput): WalletView {
  // 1. The contract. A hard refusal shows nothing read from it; while it is being checked there is nothing to show.
  if (i.verdict === "hard") return stop(null);
  if (i.verdict === "checking" || !i.m) return blank("WAIT", null);
  const m = i.m;
  const stage = stageOf(m);
  const view = neverSendZero(resolveConnected(i, m, stage));
  return i.subject.kind === "checked" ? asChecked(view) : view;
}

/**
 * The last word on every send button: an amount of zero is never sent. Each branch below already offers a send only for an amount above
 * zero that the contract takes (it reverts ZeroAmount, NothingToClaim, ZeroPayout and NothingToRefund on nothing), so this changes no
 * state the resolver gives today. It is here so that no later branch can put a live button beside a true zero: the button stays drawn,
 * it can't be pressed, nothing is listed to sign, and the note says why.
 */
export function neverSendZero(v: WalletView): WalletView {
  if (v.button?.kind !== "send" || v.button.amount > 0n) return v;
  return { ...v, button: { ...v.button, disabled: true }, note: { text: NOTE.nothingToSend }, signs: [] };
}

function stop(stage: Stage | null): WalletView {
  return { ...blank(stage === null ? "B13" : "STOP", stage), label: { text: LABEL.stop, tone: "stop" }, headline: HEADLINE.cantVerify, sentence: SENTENCE.dontSign };
}

function resolveConnected(i: ViewInput, m: MigrationState, stage: Stage): WalletView {
  const old = m.old.symbol;
  const oldFig = (raw: bigint) => ({ raw, token: "old" as const, text: fmtFigure(raw, m.old.decimals) });
  const newDecimals = m.fresh?.decimals ?? 18;
  const newFig = (raw: bigint) => ({ raw, token: "new" as const, text: fmtFigure(raw, newDecimals) });
  const base = (id: StateId) => blank(id, stage);
  const hasNew = m.fresh !== null;
  const trade: ViewButton = { kind: "trade", text: BUTTON.trade };

  if (stage === "created") return { ...base("NEW"), headline: HEADLINE.notOpenYet };

  // Nobody connected and no address checked.
  if (i.subject.kind === "none") {
    const connect: ViewButton = { kind: "connect", text: BUTTON.connect };
    const ask = { newContract: false, addressCheck: true, txLink: null };
    // A snapshot file that fails its check (B13, "a tampered snapshot file") is said before anyone connects: while a deposit or a claim
    // with proofs is what the page would invite, the invitation is replaced by the Stop card. Cancelled and ended need no file.
    if (i.snapshot.kind === "refused" && (stage === "deposits" || stage === "migrating" || stage === "claims")) return stop(stage);
    if (stage === "deposits") return { ...base("B1"), label: plain(LABEL.depositsOpen), headline: HEADLINE.depositToGet(old), button: connect, show: ask };
    if (stage === "migrating") return { ...base("C0"), label: plain(LABEL.depositsClosed), headline: HEADLINE.claimOnceAvailable, button: connect, show: ask };
    if (stage === "claims") return { ...base("D10"), label: plain(LABEL.claimsOpen), headline: HEADLINE.claimYourNew(m.fresh?.symbol ?? old), button: connect, show: ask };
    if (stage === "cancelled") return { ...base("E0"), label: plain(LABEL.cancelled), headline: HEADLINE.cancelled, button: connect, show: ask };
    return ended();
  }

  if (i.subject.kind === "connected" && i.wrongNetwork) return { ...base("B12"), label: plain(LABEL.wrongNetwork), headline: HEADLINE.switchToArc, button: { kind: "switch", text: BUTTON.switchToArc } };

  // Ended needs nothing from the wallet.
  if (stage === "ended") return ended();

  const w = i.w;
  if (!w) return base("WAIT");
  // The 0.01 minimum (U26): what a wallet could still move is counted as nothing when it is under 0.01 old tokens, so nobody is offered
  // a send that pays gas to move a few base units. It is applied to the wallet's balance, its snapshot balance, what it can still
  // deposit and what the balance check still allows, and to nothing already in the migration: a claim or a refund for deposited tokens
  // has no minimum, or they would be locked in. Exactly 0.01 counts. The contract is unchanged.
  const least = minimumOf(m.old.decimals);
  const atLeast = (v: bigint) => (v < least ? 0n : v);
  const D = w.deposited;
  const W = atLeast(w.oldBalance);

  // 2. Claim and Refund take no proof (v1, G9): decided before any snapshot, balance-check, owner-only or freshness state is looked at.
  const proofFree = proofFreeAction(m, w);
  // A deposit so small that it pays nothing (the contract reverts NothingToClaim on a zero amount) is not offered as a claim.
  if (proofFree === "claim" && w.entitlement > 0n) {
    return withBurnLine({ ...base("D1"), label: plain(LABEL.canClaim), figure: newFig(w.entitlement), button: { kind: "send", action: "claim", amount: w.entitlement, text: BUTTON.claim }, signs: [{ call: "claim" }], show: { newContract: hasNew, addressCheck: false, txLink: null } });
  }
  if (proofFree === "refund") {
    return { ...base("E1"), label: plain(LABEL.takeBack), figure: oldFig(D), sentence: SENTENCE.wasCancelled, button: { kind: "send", action: "refund", amount: D, text: BUTTON.refund }, signs: [{ call: "refund" }] };
  }

  // Cancelled: chain facts only.
  if (stage === "cancelled") {
    if (D > 0n && w.refunded) return { ...base("E2"), label: done(LABEL.refunded), figure: oldFig(D), sentence: SENTENCE.backInWallet, show: { newContract: false, addressCheck: false, txLink: i.session.refundTx ?? null } };
    return { ...base("E3"), label: plain(LABEL.cancelled), headline: HEADLINE.cancelled, sentence: SENTENCE.nothingToTakeBack };
  }

  // Migrating, deposited: a chain fact too.
  if (stage === "migrating" && D > 0n) return { ...base("C1"), label: done(LABEL.deposited), figure: oldFig(D), sentence: SENTENCE.claimOpensHere };

  // Claims open with no old tokens in the wallet: nothing with a proof can be claimed whatever the files say, so the answer is the chain's.
  const hasClaimed = w.claimed || w.lateDeposited > 0n;
  const claimedState = (): WalletView => ({
    ...base(w.lateDeposited > 0n ? "D7" : "D3"),
    label: done(LABEL.claimed),
    figure: newFig(claimedSum(w, m)),
    sentence: SENTENCE.inYourWallet,
    button: trade,
    show: { newContract: hasNew, addressCheck: false, txLink: (w.lateDeposited > 0n ? (i.session.lateTx ?? i.session.claimTx) : i.session.claimTx) ?? null },
  });
  const nothingToClaim = (): WalletView => ({ ...base("D9"), label: plain(LABEL.nothingToClaim), headline: HEADLINE.nothingToClaim, button: trade, show: { newContract: hasNew, addressCheck: false, txLink: null } });
  const settled = () => (hasClaimed ? claimedState() : nothingToClaim());
  if (stage === "claims" && W === 0n) return settled();

  // 3. Everything below needs the wallet's proof. v1's holderPanel says whether proof-backed actions exist at all.
  const ownerOnly = i.verdict === "ownerOnly";
  const panel = holderPanel({ m, w, eligibility: i.eligibility, snapshotError: i.snapshot.kind === "error" ? i.snapshot.text : null, ownerProblem: ownerOnly ? "owner-only" : null });
  if (ownerOnly) return stop(stage);
  if (i.snapshot.kind === "refused" || i.eligibility?.kind === "refused") return stop(stage);
  // D15 says nothing while files load or data is old; only a file that could not be fetched adds a red line, so nobody waits unknowing.
  const preparing = (redLine: string | null = null): WalletView => ({ ...base("D15"), label: plain(LABEL.almostReady), headline: HEADLINE.preparing, redLine });
  if (i.snapshot.kind !== "ok" || i.eligibility === null) {
    if (stage === "claims") return preparing(i.snapshot.kind === "error" ? i.snapshot.text : null);
    return { ...base("WAIT"), redLine: i.snapshot.kind === "error" ? i.snapshot.text : null };
  }

  // A snapshot balance under 0.01 is no snapshot balance (the minimum above), unless something was deposited from it: that is said.
  const S = i.eligibility.kind === "eligible" ? i.eligibility.snapshotBalance : 0n;
  if (i.eligibility.kind === "not-in-snapshot" || (atLeast(S) === 0n && D === 0n)) {
    if (stage === "deposits") return { ...base("B11"), label: plain(LABEL.notInSnapshot), headline: HEADLINE.heldNone(old), sentence: SENTENCE.onlySnapshotHolders };
    if (stage === "migrating") return { ...base("C3"), label: plain(LABEL.notInSnapshot), headline: HEADLINE.heldNone(old) };
    return settled();
  }

  if (stage === "migrating") {
    // The wallet's limit is the least of its snapshot balance and every balance check (ArgusMigration.lateDepositAndClaim), and a check
    // can be on chain before claims open. Only a limit of 0 read from the verified files says "nothing to claim": it can't rise again.
    // Files that are missing, loading, unreachable or refused say nothing here, and no action depends on them at this stage.
    if (i.late.kind === "ok" && atLeast(i.late.available) === 0n) return { ...base("C5"), label: plain(LABEL.depositsClosed), headline: HEADLINE.nothingToClaim };
    // No old tokens in the wallet right now: it is not promised a claim (and has nothing to "keep"), and it is not refused one either,
    // because what counts is what it holds at the balance check. It is told the one thing that is known.
    if (W === 0n) return { ...base("C4"), label: plain(LABEL.depositsClosed), headline: HEADLINE.holdsNone(old) };
    return { ...base("C2"), label: plain(LABEL.depositsClosed), headline: HEADLINE.claimOnceAvailable, sentence: SENTENCE.keepUntilThen(old) };
  }

  if (stage === "deposits") {
    // v1's `room` and `max` (Holder.tsx): the smaller of the wallet's balance and its unused snapshot balance.
    const room = atLeast(S > D ? S - D : 0n);
    const amount = min(W, room);
    if (amount === 0n) {
      if (D > 0n) return { ...base("B8"), label: done(LABEL.deposited), figure: oldFig(D), sentence: SENTENCE.claimOpensHere, show: { newContract: false, addressCheck: false, txLink: i.session.depositTx ?? null } };
      return { ...base("B10"), label: plain(LABEL.nothingToDeposit), headline: HEADLINE.holdsNone(old), sentence: SENTENCE.snapshotAllows(fmtFigure(S, m.old.decimals), old) };
    }
    // A Deposit button exists only where v1's panel is `full`.
    if (!panel.full) return stop(stage);
    const id: StateId = D > 0n ? "B9" : W >= S ? "B4" : "B5";
    const sentence = id === "B9" ? SENTENCE.depositedSoFar(fmtFigure(D, m.old.decimals), old) : id === "B4" ? SENTENCE.claimOnceAvailable : SENTENCE.ofSnapshot(fmtFigure(S, m.old.decimals));
    return {
      ...base(id),
      label: plain(LABEL.canDeposit),
      figure: oldFig(amount),
      sentence,
      button: { kind: "send", action: "deposit", amount, text: BUTTON.depositAll },
      note: { text: NOTE.depositsFinal, tooltip: NOTE.depositsFinalTip },
      signs: [{ call: "approve", amount }, { call: "deposit" }],
    };
  }

  // 4. Claims open, old tokens in the wallet, nothing to claim without a proof: the claim that needs the balance-check files.
  const late = i.late;
  if (late.kind === "refused") return stop(stage);
  if (late.kind !== "ok") return preparing(late.kind === "error" ? RED.filesUnreachable : null); // no balance check on chain yet, files loading, or files unreachable
  const amount = min(W, atLeast(late.available));
  if (amount <= 0n) return settled();
  if (!i.fresh) return preparing(); // before the reserve is judged, so nothing is said from old data
  const pay = latePayout(amount, m.rateWad, m.latePenaltyBps);
  if (pay.payout === 0n) return settled();
  if (pay.gross > m.lateReserve) return { ...base("D16"), label: plain(LABEL.nothingToClaim), headline: HEADLINE.allClaimed };
  if (!panel.full) return stop(stage);
  const id: StateId = hasClaimed ? "D8" : W <= late.available ? "D4" : "D5";
  return withBurnLine({
    ...base(id),
    label: plain(LABEL.canClaim),
    figure: newFig(pay.payout),
    sentence: id === "D8" ? SENTENCE.youveClaimed(fmtFigure(claimedSum(w, m), newDecimals)) : null,
    button: { kind: "send", action: "lateClaim", amount, text: BUTTON.claim },
    signs: [{ call: "approve", amount }, { call: "lateDepositAndClaim" }],
    show: { newContract: hasNew, addressCheck: false, txLink: null },
  });

  function ended(): WalletView {
    return { ...base("F1"), label: plain(LABEL.ended), headline: HEADLINE.ended, sentence: m.burnAt > 0n ? SENTENCE.claimsClosedOn(dateTime(m.burnAt)) : null, button: hasNew ? trade : null, show: { newContract: hasNew, addressCheck: false, txLink: null } };
  }
  /** D13: in the last 14 days every state with a Claim button says when the burn is. */
  function withBurnLine(v: WalletView): WalletView {
    return urgent(m) ? { ...v, redLine: RED.burnedOn(dateTime(m.burnAt)) } : v;
  }
}

/**
 * A checked address (nobody connected): the same resolver, shown without anything a wallet would do. A send becomes "Connect wallet to
 * ...", there is no sentence, note, New contract box or link, and the address field stays under the card. Nothing is asked of any wallet.
 */
function asChecked(v: WalletView): WalletView {
  if (v.id === "B13" || v.id === "WAIT" || v.id === "NEW" || v.id === "STOP") return { ...v, show: { ...v.show, addressCheck: v.id !== "B13" } };
  const out: WalletView = { ...v, sentence: null, note: null, redLine: null, signs: [], button: null, show: { newContract: false, addressCheck: true, txLink: null } };
  if (v.id === "B11") return { ...out, id: "B3" };
  if (v.button?.kind === "send") {
    const a = v.button.action;
    if (a === "deposit") return { ...out, id: "B2", label: plain(LABEL.walletCanDeposit), button: { kind: "connect", text: BUTTON.connectToDeposit } };
    if (a === "claim" || a === "lateClaim") return { ...out, id: "D11", label: plain(LABEL.walletCanClaim), button: { kind: "connect", text: BUTTON.connectToClaim } };
    return { ...out, button: { kind: "connect", text: BUTTON.connect } };
  }
  return out;
}

/** The start screen row's personal line, from the same view: only when the connected wallet has something to do. */
export function rowLine(v: WalletView, tickers: { old: string; fresh: string | null }): { prefix: string; amount: string; ticker: string } | null {
  if (v.button?.kind !== "send" || v.button.disabled || !v.figure) return null;
  if (v.button.action === "deposit") return { prefix: START.canDeposit, amount: v.figure.text, ticker: tickers.old };
  if (v.button.action === "claim" || v.button.action === "lateClaim") return { prefix: START.canClaim, amount: v.figure.text, ticker: tickers.fresh ?? tickers.old };
  return null;
}

/** The start screen row's button: navigation only, it never sends. */
export function rowButton(stage: Stage, cantVerify = false): { text: string; primary: boolean } {
  if (cantVerify) return { text: START.rowButton.view, primary: false };
  if (stage === "deposits") return { text: START.rowButton.deposit, primary: true };
  if (stage === "claims") return { text: START.rowButton.claim, primary: true };
  return { text: START.rowButton.view, primary: false };
}

/**
 * "Burn what's left", a closed section under Details, only after claims close (U20). F2: v1's burnAllGate is open (phase Claiming, chain
 * time at or past burnAt); the tick box and the click-time head check stay in the container. F3: the contract's phase is Burned.
 */
export type BurnView = { id: "F2"; title: string; confirm: string; button: string } | { id: "F3"; title: string; done: string; txLink: Hex | null } | null;

export function burnView(m: Pick<MigrationState, "phase" | "now" | "burnAt">, session: Session = {}): BurnView {
  if (m.phase === PHASE.Burned) return { id: "F3", title: BURN.title, done: BURN.done, txLink: session.burnTx ?? null };
  if (burnAllGate(m)?.kind === "open") return { id: "F2", title: BURN.title, confirm: BURN.confirm, button: BURN.button };
  return null;
}

/**
 * The page's badge is "Can't verify" when the contract is refused, or when the snapshot file is refused and this subject has no action
 * that works without it. A depositor with a claim or a refund keeps the stage's own badge, because the page still offers that.
 */
export function cantVerify(i: Pick<ViewInput, "verdict" | "m" | "w" | "snapshot">): boolean {
  if (i.verdict === "hard") return true;
  if (i.snapshot.kind !== "refused" || !i.m) return false;
  const action = proofFreeAction(i.m, i.w);
  return action !== "claim" && action !== "refund";
}
