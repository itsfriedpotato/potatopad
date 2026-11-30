/**
 * Every word a holder reads, in one place (design pages 49 to 51). Pure strings and small fill-in functions: no React, no chain access.
 * The words are the approved design's, verbatim; copy.test.ts types them out again from the design and compares.
 *
 * Wording rules (design, U21, U22): step 2 is "Migrate"; nothing names the pool's sale, a fee, or a contract function; "the Argus Safe";
 * "once available"; a claim made after the deposit window is just a claim.
 */
import type { Stage } from "./stage";

/** Start screen. */
export const START = {
  title: "Migrate",
  subtitle: "Move your tokens to a new launch on Argus.",
  tabs: { live: "Live", claim: "Claim", ended: "Ended" },
  /** Only the Claim tab's empty text is the design's; the other two are the plan's defaults (open question 12). */
  empty: { live: "Nothing live right now.", claim: "Nothing to claim right now.", ended: "Nothing has ended yet." },
  rowButton: { deposit: "Deposit", claim: "Claim", view: "View" },
  deposited: "Deposited",
  closed: (date: string) => `Closed ${date}`,
  canDeposit: "You can deposit",
  canClaim: "You can claim",
} as const;

export const BACK = "Migrations";

export type Badge = "Deposits open" | "Migrating" | "Claims open" | "Cancelled" | "Ended" | "Can't verify";
export type BadgeDot = "green" | "lilac" | "grey" | "red";

export const CANT_VERIFY: Badge = "Can't verify";

/** The stage's badge. Created has no screen in the design, so it has no badge. */
export function badgeFor(stage: Stage): { text: Badge; dot: BadgeDot } | null {
  switch (stage) {
    case "deposits":
      return { text: "Deposits open", dot: "green" };
    case "migrating":
      return { text: "Migrating", dot: "lilac" };
    case "claims":
      return { text: "Claims open", dot: "green" };
    case "cancelled":
      return { text: "Cancelled", dot: "grey" };
    case "ended":
      return { text: "Ended", dot: "grey" };
    default:
      return null;
  }
}
export const CANT_VERIFY_BADGE = { text: CANT_VERIFY, dot: "red" as BadgeDot };

export const COUNTDOWN = { deposits: "until deposits close", claims: "left to claim" } as const;

/** Wallet card: labels. */
export const LABEL = {
  depositsOpen: "Deposits are open",
  walletCanDeposit: "This wallet can deposit",
  notInSnapshot: "Not in the snapshot",
  canDeposit: "You can deposit",
  deposited: "Deposited",
  nothingToDeposit: "Nothing to deposit yet",
  wrongNetwork: "Wrong network",
  stop: "Stop",
  depositsClosed: "Deposits are closed",
  canClaim: "You can claim",
  claimed: "Claimed",
  nothingToClaim: "Nothing to claim",
  claimsOpen: "Claims are open",
  walletCanClaim: "This wallet can claim",
  almostReady: "Almost ready",
  takeBack: "You can take back",
  refunded: "Refunded",
  cancelled: "Cancelled",
  ended: "Ended",
} as const;

/** Wallet card: headlines (states without a figure). A headline never ends with a full stop (copy.test.ts holds every one to that). */
export const HEADLINE = {
  depositToGet: (old: string) => `Deposit your ${old} to get the new token`,
  heldNone: (old: string) => `This wallet held no ${old} at the snapshot`,
  holdsNone: (old: string) => `This wallet holds no ${old} right now`,
  switchToArc: "Switch your wallet to Arc",
  cantVerify: "This page can't verify the migration contract",
  claimOnceAvailable: "You can claim here once available",
  nothingToClaim: "This wallet has nothing to claim",
  claimYourNew: (fresh: string) => `Claim your new ${fresh}`,
  preparing: "Preparing your claim",
  allClaimed: "Everything set aside has been claimed",
  cancelled: "This migration was cancelled",
  ended: "This migration has ended",
  /** Not in the design: before deposits open (v1's sentence, open question 1). */
  notOpenYet: "Deposits haven't opened yet",
} as const;

/** Wallet card: sentences. Amounts arrive already formatted (lib/format.ts `figure`). */
export const SENTENCE = {
  onlySnapshotHolders: "Only snapshot holders can deposit.",
  claimOnceAvailable: "You claim the new token once available.",
  ofSnapshot: (s: string) => `Of ${s} in your snapshot.`,
  claimOpensHere: "Claim opens here once available.",
  depositedSoFar: (d: string, old: string) => `You've deposited ${d} ${old} so far.`,
  snapshotAllows: (s: string, old: string) => `Your snapshot allows up to ${s} ${old}.`,
  dontSign: "Don't deposit or sign anything here.",
  keepUntilThen: (old: string) => `Keep your ${old} in this wallet until then.`,
  inYourWallet: "The tokens are in your wallet.",
  youveClaimed: (sum: string) => `You've claimed ${sum}.`,
  wasCancelled: "This migration was cancelled.",
  backInWallet: "The tokens are back in your wallet.",
  nothingToTakeBack: "This wallet has nothing to take back.",
  claimsClosedOn: (when: string) => `Claims closed on ${when}.`,
} as const;

/** Buttons, the note, the tooltip and the lines that take the note's place. */
export const BUTTON = {
  connect: "Connect wallet",
  connectToDeposit: "Connect wallet to deposit",
  connectToClaim: "Connect wallet to claim",
  depositAll: "Deposit all",
  switchToArc: "Switch to Arc",
  claim: "Claim",
  refund: "Refund",
  trade: "Trade on Argus",
  burn: "Burn",
  check: "Check",
  confirmInWallet: "Confirm in wallet…",
  wrongNetwork: "Wrong network",
} as const;

export const NOTE = {
  depositsFinal: "Deposits are final.",
  depositsFinalTip: "The Argus Safe can cancel before the pool migrates. Every depositor then gets a full refund.",
  /** Not in the design: under a send button that is drawn but can't be pressed because its amount is zero (lib/view.ts neverSendZero). */
  nothingToSend: "Nothing to send from this wallet.",
} as const;

export const FIELD = { placeholder: "Or check any address: 0x…" } as const;

export const LINK = { viewTransaction: "View transaction" } as const;

/** Red lines. The rejection sentence is v1's own (errors.ts); it is repeated here only so the copy test can hold it to the design. */
export const RED = {
  burnedOn: (when: string) => `Unclaimed tokens are burned on ${when}.`,
  rejected: "You rejected the request in your wallet. Nothing was sent.",
  /** Not in the design: a wallet that doesn't know Arc (open question 10). */
  addArc: "Add Arc to your wallet, then try again.",
  /** D15 when the balance-check files can't be fetched at all, left-aligned under the headline. The page keeps trying each tick and does not say so. */
  filesUnreachable: "The balance check couldn't be loaded.",
  /** Not in the design: a claim with proofs the tools refuse at the click (their own text names internals, so it is not printed). */
  claimNotSent: "This claim can't be sent right now. Nothing was sent.",
} as const;

/** The line under a waiting button. Step 1 is the design's (B6); step 2's words are the plan's default (open question 11). */
export const STEP_LINE = {
  approve: (amount: string, old: string) => `Step 1 of 2: approve ${amount} ${old}.`,
  deposit: (amount: string, old: string) => `Step 2 of 2: deposit ${amount} ${old}.`,
  claim: "Step 2 of 2: claim.",
} as const;

export const BURN = {
  title: "Burn what's left",
  confirm: "Burn every unclaimed token, for good",
  button: "Burn",
  done: "Everything left was burned",
} as const;

export const NEW_CONTRACT = "New contract";

/** Steps. */
export type StepState = "idle" | "active" | "done";
export interface Step {
  title: "Deposit" | "Migrate" | "Claim";
  caption: string;
  state: StepState;
}

export interface StepFacts {
  /** "Dec 15": depositEnd. Empty before deposits open. */
  depositEnd: string;
  /** "90": claimDuration in whole days. */
  claimDays: string;
  /** "50.0": the share deposited, or null until the snapshot file is verified. */
  share: string | null;
  /** "23.0K": the USDC migrated, read from the chain (lib/sale.ts) or else the operator's setting; null with neither. */
  usdc: string | null;
  /** "Mar 17": burnAt. Empty until claims open. */
  burnAt: string;
  /** "Dec 10": when the migration was cancelled, or null if that couldn't be read. */
  cancelledOn: string | null;
}

/** The three steps for a stage, or null where the design shows none (before deposits open; "Can't verify" is the caller's case). */
export function stepsFor(stage: Stage, f: StepFacts): [Step, Step, Step] | null {
  const deposited = f.share === null ? `Closed ${f.depositEnd}` : `${f.share}% deposited`;
  const migrated = f.usdc === null ? "Migrated" : `${f.usdc} USDC`;
  switch (stage) {
    case "deposits":
      return [
        { title: "Deposit", caption: `Until ${f.depositEnd}`, state: "active" },
        { title: "Migrate", caption: "After deposits close", state: "idle" },
        { title: "Claim", caption: `For ${f.claimDays} days`, state: "idle" },
      ];
    case "migrating":
      return [
        { title: "Deposit", caption: `Closed ${f.depositEnd}`, state: "done" },
        { title: "Migrate", caption: "In progress", state: "active" },
        { title: "Claim", caption: `For ${f.claimDays} days`, state: "idle" },
      ];
    case "claims":
      return [
        { title: "Deposit", caption: deposited, state: "done" },
        { title: "Migrate", caption: migrated, state: "done" },
        { title: "Claim", caption: `Until ${f.burnAt}`, state: "active" },
      ];
    case "ended":
      return [
        { title: "Deposit", caption: deposited, state: "done" },
        { title: "Migrate", caption: migrated, state: "done" },
        { title: "Claim", caption: `Closed ${f.burnAt}`, state: "done" },
      ];
    case "cancelled":
      return [
        { title: "Deposit", caption: f.cancelledOn === null ? "Cancelled" : `Cancelled ${f.cancelledOn}`, state: "idle" },
        { title: "Migrate", caption: "Not migrated", state: "idle" },
        { title: "Claim", caption: "No claim", state: "idle" },
      ];
    default:
      return null;
  }
}

/** Deposit progress card (deposits open and migrating only). */
export const PROGRESS = {
  label: (stage: Stage) => (stage === "deposits" ? "Deposited so far" : "Deposited"),
  /** "181.3M of 785.0M KAIRO"; the holders icon and count follow it. */
  amounts: (deposited: string, eligible: string, old: string) => `${deposited} of ${eligible} ${old}`,
} as const;
export const showsProgress = (stage: Stage) => stage === "deposits" || stage === "migrating";

/** Details. */
export const DETAILS = {
  title: "Details",
  snapshot: "Snapshot",
  deposited: "Deposited",
  eligible: "Eligible",
  holders: "Holders in the snapshot",
  migrated: "Migrated",
  rate: "Rate",
  rateValue: (rate: string, old: string) => `${rate} new per old ${old}`,
  oldContract: "Old contract",
  newContract: "New contract",
  migrationContract: "Migration contract",
} as const;

export interface DetailsFacts {
  old: string;
  /** "Dec 1, 19:00 UTC", or null until the snapshot block's time is read. */
  snapshot: string | null;
  /** "392.5M". */
  deposited: string;
  /** "785.0M", or null until the snapshot file is verified. */
  eligible: string | null;
  /** "1,341", or null until the snapshot file is verified. */
  holders: string | null;
  /** "22,976.28", or null when not set. */
  usdc: string | null;
  /** "1.1463", or null before the rate is fixed. */
  rate: string | null;
  oldToken: string;
  /** null until a new token exists. */
  newToken: string | null;
  migration: string;
}

export interface DetailsData {
  rows: Array<{ label: string; value: string }>;
  contracts: Array<{ label: string; address: string }>;
}

/**
 * Deposits open, migrating and cancelled: Snapshot, Old contract, Migration contract. Claims open and ended: also Deposited, Eligible,
 * Holders in the snapshot, Migrated, Rate and New contract. A value the page doesn't have yet is left out, never guessed.
 */
export function detailsFor(stage: Stage, f: DetailsFacts): DetailsData {
  const snapshot = f.snapshot === null ? [] : [{ label: DETAILS.snapshot, value: f.snapshot }];
  const after = stage === "claims" || stage === "ended";
  if (!after) return { rows: snapshot, contracts: [{ label: DETAILS.oldContract, address: f.oldToken }, { label: DETAILS.migrationContract, address: f.migration }] };
  return {
    rows: [
      { label: DETAILS.deposited, value: `${f.deposited} ${f.old}` },
      ...(f.eligible === null ? [] : [{ label: DETAILS.eligible, value: `${f.eligible} ${f.old}` }]),
      ...(f.holders === null ? [] : [{ label: DETAILS.holders, value: f.holders }]),
      ...snapshot,
      ...(f.usdc === null ? [] : [{ label: DETAILS.migrated, value: `${f.usdc} USDC` }]),
      ...(f.rate === null ? [] : [{ label: DETAILS.rate, value: DETAILS.rateValue(f.rate, f.old) }]),
    ],
    contracts: [
      { label: DETAILS.oldContract, address: f.oldToken },
      ...(f.newToken === null ? [] : [{ label: DETAILS.newContract, address: f.newToken }]),
      { label: DETAILS.migrationContract, address: f.migration },
    ],
  };
}

/** Questions. */
export const QUESTIONS_TITLE = "Questions";

export interface QuestionFacts {
  old: string;
  /** "75%": 100% less the contract's penalty (lib/late.ts lateShare). Never a constant. */
  share: string;
  /** "Jan 14, 19:00 UTC": depositEnd + cancelGrace. */
  cancelFrom: string;
  /** "Mar 17, 15:00 UTC": burnAt. */
  burnAt: string;
  /** "1.1463". */
  rate: string;
  /**
   * The contract's phase is still Open. "What if the pool never migrates?" is only true then: once the Argus Safe has withdrawn the
   * deposits nobody can cancel (ArgusMigration.cancelStale needs phase Open), so the question is left out rather than promise it.
   */
  phaseOpen: boolean;
}

export interface Question {
  q: string;
  a: string;
}

/** The stage's questions, in the order the screens show them. None on cancelled, ended, or before deposits open. */
export function questionsFor(stage: Stage, f: QuestionFacts): Question[] {
  const whoHolds: Question = { q: "Who holds the funds while the pool migrates?", a: "The Argus Safe, until the new token is ready to claim." };
  const didntDeposit: Question = { q: "I didn't deposit. Can I still claim?", a: `Yes, if this wallet was in the snapshot. You get ${f.share} of the depositors' rate, for the ${f.old} this wallet kept until the pool migrated.` };
  if (stage === "deposits") {
    return [
      { q: `Can I get my ${f.old} back after depositing?`, a: "Only if the migration is cancelled. Every depositor then gets a full refund." },
      { q: "Who can deposit?", a: `Wallets that held ${f.old} at the snapshot, up to the amount they held then.` },
      { q: "What do I get?", a: `The new token, at the same rate for every ${f.old} deposited.` },
      { q: "What if I don't deposit in time?", a: `You can still claim once the new token is available, at ${f.share} of the depositors' rate. Keep your ${f.old} in this wallet until the pool has migrated: selling or moving any lowers what you can claim.` },
      whoHolds,
    ];
  }
  if (stage === "migrating") {
    return [
      { q: "When can I claim?", a: "As soon as the new token is available. This page updates by itself." },
      whoHolds,
      ...(f.phaseOpen ? [{ q: "What if the pool never migrates?", a: `If it hasn't by ${f.cancelFrom}, anyone can cancel it and every depositor is refunded.` }] : []),
      didntDeposit,
    ];
  }
  if (stage === "claims") {
    return [
      { q: "Is there a deadline to claim?", a: `Yes. Unclaimed tokens are burned on ${f.burnAt}.` },
      { q: "How is my amount worked out?", a: `Your deposit times the rate: ${f.rate} new for each old ${f.old}.` },
      didntDeposit,
    ];
  }
  return [];
}

/** Footer (the site's own words; links are built in ui/site.ts). */
export const FOOTER = {
  tagline: "Every idea gets a seat.",
  links: ["Analytics", "Brandkit", "Docs", "For agents", "Terms", "Privacy"],
  rights: (year: number) => `© ${year} Argus. All rights reserved.`,
} as const;

/**
 * The frame: the header's wallet button and its menu (the Argus site's own words for them), and the names of controls that are only an
 * icon, for screen readers. None of these is in the design's copy table; none says more than the control does.
 */
export const WALLET = {
  connect: "Connect wallet",
  connecting: "Connecting…",
  wrongNetwork: "Wrong network",
  menu: "Connected wallet",
  copyAddress: "Copy address",
  addressCopied: "Address copied",
  viewOnExplorer: "View on explorer",
  disconnect: "Disconnect",
} as const;

export const NAMES = {
  home: "Argus home",
  footerLinks: "Footer links",
  social: "Argus on social media",
  x: "X",
  telegram: "Telegram",
  tabs: "Migrations",
  moreInfo: "More info",
  addressField: "Address to check",
  steps: "Steps",
  copyAddress: (what: string) => `Copy the ${what} address`,
  copied: "Copied",
  viewOnExplorer: (what: string) => `View the ${what} on the explorer`,
  holders: (count: string) => `${count} holders`,
  /** For a keyboard and a screen reader only: the first stop on every page, and what a send says while it waits and when it lands. */
  skip: "Skip to content",
  waitingForWallet: "Waiting for your wallet.",
  migrationAddress: "migration contract",
} as const;

/**
 * Not in the design (plan, open question 2): one closed section under Details that keeps what v1 offered. Cancelling a migration that
 * was never migrated, with the approved question's own words, shown only once the contract allows it. (The closed row for holders that
 * are contracts was dropped by the owner's ruling of 2026-11-22.)
 */
export const CANCEL = {
  title: "Cancel this migration",
  body: "The pool hasn't migrated. Anyone can cancel it and every depositor is refunded.",
  button: "Cancel migration",
} as const;

/** R9-14, v1's sentence: a new token whose symbol is flagged says so in red inside the New contract box, with its full address. */
export const newTokenFlagged = (reasons: string, shown: string, address: string) =>
  `Warning: the new token's symbol is flagged: ${reasons}. As the token returns it, with invisible characters shown, it reads ${shown}. Check the new token's address, ${address}, against the one the team published before you claim, trade or approve anything.`;
