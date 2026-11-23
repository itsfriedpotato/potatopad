/**
 * The design's copy (pages 49 to 51), typed out again here as literals and compared with what copy.ts produces, with the design's own
 * example figures. Then every holder-facing string is scanned for the words the design retires.
 */
import { describe, expect, test } from "vitest";
import * as copy from "./copy";
import { MIGRATION_ERROR_SENTENCES } from "./errors";
import { lateShare } from "./late";
import type { Stage } from "./stage";

const Q = { old: "KAIRO", share: lateShare(2_500), cancelFrom: "Jan 14, 19:00 UTC", burnAt: "Mar 17, 15:00 UTC", rate: "1.1463", phaseOpen: true };
const STEPS = { depositEnd: "Dec 15", claimDays: "90", share: "50.0", usdc: "23.0K", burnAt: "Mar 17", cancelledOn: "Dec 10" };
const captions = (stage: Stage, f: copy.StepFacts = STEPS) => copy.stepsFor(stage, f)?.map((s) => `${s.title}:${s.caption}:${s.state}`);

test("start screen", () => {
  expect(copy.START.title).toBe("Migrate");
  expect(copy.START.subtitle).toBe("Move your tokens to a new launch on Argus.");
  expect(copy.START.tabs).toEqual({ live: "Live", claim: "Claim", ended: "Ended" });
  expect(copy.START.empty.claim).toBe("Nothing to claim right now.");
  expect(copy.START.rowButton).toEqual({ deposit: "Deposit", claim: "Claim", view: "View" });
  expect(`${copy.START.canDeposit} 421,112.09 KAIRO`).toBe("You can deposit 421,112.09 KAIRO");
  expect(`${copy.START.canClaim} 482,709.47 KAIRO`).toBe("You can claim 482,709.47 KAIRO");
  expect(copy.START.closed("Mar 17")).toBe("Closed Mar 17");
  expect(copy.START.deposited).toBe("Deposited");
  expect(copy.COUNTDOWN).toEqual({ deposits: "until deposits close", claims: "left to claim" });
  expect(copy.BACK).toBe("Migrations");
});

test("badges, with their dots", () => {
  expect(copy.badgeFor("deposits")).toEqual({ text: "Deposits open", dot: "green" });
  expect(copy.badgeFor("migrating")).toEqual({ text: "Migrating", dot: "lilac" });
  expect(copy.badgeFor("claims")).toEqual({ text: "Claims open", dot: "green" });
  expect(copy.badgeFor("cancelled")).toEqual({ text: "Cancelled", dot: "grey" });
  expect(copy.badgeFor("ended")).toEqual({ text: "Ended", dot: "grey" });
  expect(copy.badgeFor("created")).toBeNull();
  expect(copy.CANT_VERIFY_BADGE).toEqual({ text: "Can't verify", dot: "red" });
});

test("steps: titles, captions and states per stage", () => {
  expect(captions("deposits")).toEqual(["Deposit:Until Dec 15:active", "Migrate:After deposits close:idle", "Claim:For 90 days:idle"]);
  expect(captions("migrating")).toEqual(["Deposit:Closed Dec 15:done", "Migrate:In progress:active", "Claim:For 90 days:idle"]);
  expect(captions("claims")).toEqual(["Deposit:50.0% deposited:done", "Migrate:23.0K USDC:done", "Claim:Until Mar 17:active"]);
  expect(captions("ended")).toEqual(["Deposit:50.0% deposited:done", "Migrate:23.0K USDC:done", "Claim:Closed Mar 17:done"]);
  expect(captions("cancelled")).toEqual(["Deposit:Cancelled Dec 10:idle", "Migrate:Not migrated:idle", "Claim:No claim:idle"]);
  expect(copy.stepsFor("created", STEPS)).toBeNull();
});

test("steps without the values the contract doesn't store: no figure is made up", () => {
  expect(captions("claims", { ...STEPS, usdc: null, share: null })).toEqual(["Deposit:Closed Dec 15:done", "Migrate:Migrated:done", "Claim:Until Mar 17:active"]);
  expect(captions("cancelled", { ...STEPS, cancelledOn: null })?.[0]).toBe("Deposit:Cancelled:idle");
});

test("deposit progress card", () => {
  expect(copy.PROGRESS.label("deposits")).toBe("Deposited so far");
  expect(copy.PROGRESS.label("migrating")).toBe("Deposited");
  expect(copy.PROGRESS.amounts("181.3M", "785.0M", "KAIRO")).toBe("181.3M of 785.0M KAIRO");
  expect((["created", "deposits", "migrating", "claims", "ended", "cancelled"] as const).filter(copy.showsProgress)).toEqual(["deposits", "migrating"]);
});

test("wallet card: labels", () => {
  expect(copy.LABEL).toEqual({
    depositsOpen: "Deposits are open", walletCanDeposit: "This wallet can deposit", notInSnapshot: "Not in the snapshot", canDeposit: "You can deposit", deposited: "Deposited",
    nothingToDeposit: "Nothing to deposit yet", wrongNetwork: "Wrong network", stop: "Stop", depositsClosed: "Deposits are closed", canClaim: "You can claim", claimed: "Claimed",
    nothingToClaim: "Nothing to claim", claimsOpen: "Claims are open", walletCanClaim: "This wallet can claim", almostReady: "Almost ready", takeBack: "You can take back", refunded: "Refunded",
    cancelled: "Cancelled", ended: "Ended",
  });
});

test("wallet card: headlines", () => {
  expect(copy.HEADLINE.depositToGet("KAIRO")).toBe("Deposit your KAIRO to get the new token");
  expect(copy.HEADLINE.heldNone("KAIRO")).toBe("This wallet held no KAIRO at the snapshot");
  expect(copy.HEADLINE.holdsNone("KAIRO")).toBe("This wallet holds no KAIRO right now");
  expect(copy.HEADLINE.switchToArc).toBe("Switch your wallet to Arc");
  expect(copy.HEADLINE.cantVerify).toBe("This page can't verify the migration contract");
  expect(copy.HEADLINE.claimOnceAvailable).toBe("You can claim here once available");
  expect(copy.HEADLINE.nothingToClaim).toBe("This wallet has nothing to claim");
  expect(copy.HEADLINE.claimYourNew("KAIRO")).toBe("Claim your new KAIRO");
  expect(copy.HEADLINE.preparing).toBe("Preparing your claim");
  expect(copy.HEADLINE.allClaimed).toBe("Everything set aside has been claimed");
  expect(copy.HEADLINE.cancelled).toBe("This migration was cancelled");
  expect(copy.HEADLINE.ended).toBe("This migration has ended");
});

test("wallet card: sentences, with the design's figures", () => {
  expect(copy.SENTENCE.onlySnapshotHolders).toBe("Only snapshot holders can deposit.");
  expect(copy.SENTENCE.claimOnceAvailable).toBe("You claim the new token once available.");
  expect(copy.SENTENCE.ofSnapshot("421,112.09")).toBe("Of 421,112.09 in your snapshot.");
  expect(copy.SENTENCE.claimOpensHere).toBe("Claim opens here once available.");
  expect(copy.SENTENCE.depositedSoFar("350,000.00", "KAIRO")).toBe("You've deposited 350,000.00 KAIRO so far.");
  expect(copy.SENTENCE.snapshotAllows("421,112.09", "KAIRO")).toBe("Your snapshot allows up to 421,112.09 KAIRO.");
  expect(copy.SENTENCE.dontSign).toBe("Don't deposit or sign anything here.");
  expect(copy.SENTENCE.keepUntilThen("KAIRO")).toBe("Keep your KAIRO in this wallet until then.");
  expect(copy.SENTENCE.inYourWallet).toBe("The tokens are in your wallet.");
  expect(copy.SENTENCE.youveClaimed("401,195.59")).toBe("You've claimed 401,195.59.");
  expect(copy.SENTENCE.wasCancelled).toBe("This migration was cancelled.");
  expect(copy.SENTENCE.backInWallet).toBe("The tokens are back in your wallet.");
  expect(copy.SENTENCE.nothingToTakeBack).toBe("This wallet has nothing to take back.");
  expect(copy.SENTENCE.claimsClosedOn("Mar 17, 15:00 UTC")).toBe("Claims closed on Mar 17, 15:00 UTC.");
});

test("no headline ends with a full stop, and none of the labels, buttons or titles does; every sentence does", () => {
  const texts = (o: Record<string, unknown>) => Object.entries(o).map(([key, v]) => [key, typeof v === "function" ? (v as (...a: string[]) => string)("KAIRO", "KAIRO") : (v as string)] as const);
  const stops = /[.!?:;,\u2026]$/;
  expect(copy.HEADLINE.notOpenYet).toBe("Deposits haven't opened yet");
  expect(Object.keys(copy.HEADLINE).length).toBe(13);
  for (const [key, text] of texts(copy.HEADLINE)) expect(stops.test(text), `HEADLINE.${key}: ${text}`).toBe(false);
  for (const [key, text] of texts(copy.LABEL)) expect(stops.test(text), `LABEL.${key}: ${text}`).toBe(false);
  for (const [key, text] of texts({ ...copy.BUTTON, confirmInWallet: "" })) expect(stops.test(text), `BUTTON.${key}: ${text}`).toBe(false);
  for (const text of [copy.START.title, copy.BACK, copy.BURN.title, copy.BURN.confirm, copy.BURN.done, copy.BURN.button, copy.CANCEL.title, copy.CANCEL.button, copy.DETAILS.title, copy.QUESTIONS_TITLE, copy.NEW_CONTRACT, ...Object.values(copy.START.tabs), ...Object.values(copy.START.rowButton)]) expect(stops.test(text), text).toBe(false);
  for (const stage of ["deposits", "migrating", "claims", "cancelled", "ended"] as const) expect(stops.test(copy.badgeFor(stage)!.text)).toBe(false);
  // The lines that are sentences keep theirs.
  for (const [key, text] of texts(copy.SENTENCE)) expect(text.endsWith("."), `SENTENCE.${key}: ${text}`).toBe(true);
  for (const [key, text] of texts(copy.RED)) expect(text.endsWith("."), `RED.${key}: ${text}`).toBe(true);
  for (const [key, text] of texts(copy.NOTE)) expect(text.endsWith("."), `NOTE.${key}: ${text}`).toBe(true);
  for (const text of Object.values(copy.START.empty)) expect(text.endsWith(".")).toBe(true);
  expect(copy.START.subtitle.endsWith(".")).toBe(true);
});

test("buttons, the note and its tooltip, the field, the red lines, the step line", () => {
  expect(copy.NOTE.nothingToSend).toBe("Nothing to send from this wallet.");
  expect(copy.BUTTON).toMatchObject({ connect: "Connect wallet", connectToDeposit: "Connect wallet to deposit", connectToClaim: "Connect wallet to claim", depositAll: "Deposit all", switchToArc: "Switch to Arc", claim: "Claim", refund: "Refund", trade: "Trade on Argus", burn: "Burn", check: "Check", confirmInWallet: "Confirm in wallet…", wrongNetwork: "Wrong network" });
  expect(copy.NOTE.depositsFinal).toBe("Deposits are final.");
  expect(copy.NOTE.depositsFinalTip).toBe("The Argus Safe can cancel before the pool migrates. Every depositor then gets a full refund.");
  expect(copy.FIELD.placeholder).toBe("Or check any address: 0x…");
  expect(copy.LINK.viewTransaction).toBe("View transaction");
  expect(copy.RED.burnedOn("Mar 17, 15:00 UTC")).toBe("Unclaimed tokens are burned on Mar 17, 15:00 UTC.");
  expect(copy.RED.rejected).toBe("You rejected the request in your wallet. Nothing was sent.");
  expect(copy.STEP_LINE.approve("421,112.09", "KAIRO")).toBe("Step 1 of 2: approve 421,112.09 KAIRO.");
  expect(copy.BURN).toEqual({ title: "Burn what's left", confirm: "Burn every unclaimed token, for good", button: "Burn", done: "Everything left was burned" });
  expect(copy.NEW_CONTRACT).toBe("New contract");
});

test("B7's sentence is the one v1's error mapping already says for a rejection", async () => {
  const { explainError } = await import("./errors");
  const { UserRejectedRequestError } = await import("viem");
  expect(explainError(new UserRejectedRequestError(new Error("User rejected the request.")))).toBe(copy.RED.rejected);
});

describe("Details", () => {
  const facts = { old: "KAIRO", snapshot: "Dec 1, 19:00 UTC", deposited: "392.5M", eligible: "785.0M", holders: "1,341", usdc: "22,976.28", rate: "1.1463", oldToken: "0xOLD", newToken: "0xNEW", migration: "0xMIG" };
  test("deposits open, migrating and cancelled: Snapshot, Old contract, Migration contract", () => {
    for (const stage of ["deposits", "migrating", "cancelled"] as const) {
      expect(copy.detailsFor(stage, facts)).toEqual({ rows: [{ label: "Snapshot", value: "Dec 1, 19:00 UTC" }], contracts: [{ label: "Old contract", address: "0xOLD" }, { label: "Migration contract", address: "0xMIG" }] });
    }
  });
  test("claims open and after: also Deposited, Eligible, Holders in the snapshot, Migrated, Rate and New contract, in the screen's order", () => {
    for (const stage of ["claims", "ended"] as const) {
      expect(copy.detailsFor(stage, facts)).toEqual({
        rows: [
          { label: "Deposited", value: "392.5M KAIRO" },
          { label: "Eligible", value: "785.0M KAIRO" },
          { label: "Holders in the snapshot", value: "1,341" },
          { label: "Snapshot", value: "Dec 1, 19:00 UTC" },
          { label: "Migrated", value: "22,976.28 USDC" },
          { label: "Rate", value: "1.1463 new per old KAIRO" },
        ],
        contracts: [{ label: "Old contract", address: "0xOLD" }, { label: "New contract", address: "0xNEW" }, { label: "Migration contract", address: "0xMIG" }],
      });
    }
  });
  test("a value the page doesn't have is left out, not guessed", () => {
    const bare = copy.detailsFor("claims", { ...facts, snapshot: null, eligible: null, holders: null, usdc: null, rate: null, newToken: null });
    expect(bare.rows).toEqual([{ label: "Deposited", value: "392.5M KAIRO" }]);
    expect(bare.contracts.map((c) => c.label)).toEqual(["Old contract", "Migration contract"]);
    expect(copy.DETAILS.title).toBe("Details");
  });
});

describe("Questions, in the order the screens show them, with the migration's own dates and rate", () => {
  test("deposits open: five", () => {
    expect(copy.questionsFor("deposits", Q)).toEqual([
      { q: "Can I get my KAIRO back after depositing?", a: "Only if the migration is cancelled. Every depositor then gets a full refund." },
      { q: "Who can deposit?", a: "Wallets that held KAIRO at the snapshot, up to the amount they held then." },
      { q: "What do I get?", a: "The new token, at the same rate for every KAIRO deposited." },
      { q: "What if I don't deposit in time?", a: "You can still claim once the new token is available, at 75% of the depositors' rate. Keep your KAIRO in this wallet until the pool has migrated: selling or moving any lowers what you can claim." },
      { q: "Who holds the funds while the pool migrates?", a: "The Argus Safe, until the new token is ready to claim." },
    ]);
  });
  test("migrating: four", () => {
    expect(copy.questionsFor("migrating", Q)).toEqual([
      { q: "When can I claim?", a: "As soon as the new token is available. This page updates by itself." },
      { q: "Who holds the funds while the pool migrates?", a: "The Argus Safe, until the new token is ready to claim." },
      { q: "What if the pool never migrates?", a: "If it hasn't by Jan 14, 19:00 UTC, anyone can cancel it and every depositor is refunded." },
      { q: "I didn't deposit. Can I still claim?", a: "Yes, if this wallet was in the snapshot. You get 75% of the depositors' rate, for the KAIRO this wallet kept until the pool migrated." },
    ]);
  });
  test("claims open: three", () => {
    expect(copy.questionsFor("claims", Q)).toEqual([
      { q: "Is there a deadline to claim?", a: "Yes. Unclaimed tokens are burned on Mar 17, 15:00 UTC." },
      { q: "How is my amount worked out?", a: "Your deposit times the rate: 1.1463 new for each old KAIRO." },
      { q: "I didn't deposit. Can I still claim?", a: "Yes, if this wallet was in the snapshot. You get 75% of the depositors' rate, for the KAIRO this wallet kept until the pool migrated." },
    ]);
  });
  test("none on cancelled, ended, or before deposits open", () => {
    for (const stage of ["cancelled", "ended", "created"] as const) expect(copy.questionsFor(stage, Q)).toEqual([]);
    expect(copy.QUESTIONS_TITLE).toBe("Questions");
  });
  test("the contract wins: once the Argus Safe has withdrawn nobody can cancel, so that question is not asked", () => {
    const qs = copy.questionsFor("migrating", { ...Q, phaseOpen: false });
    expect(qs.map((x) => x.q)).toEqual(["When can I claim?", "Who holds the funds while the pool migrates?", "I didn't deposit. Can I still claim?"]);
  });
  test("the share is the contract's, not a constant", () => {
    const qs = copy.questionsFor("deposits", { ...Q, share: lateShare(3_000) });
    expect(qs[3].a).toContain("at 70% of the depositors' rate");
  });
});

test("footer", () => {
  expect(copy.FOOTER.tagline).toBe("Every idea gets a seat.");
  expect(copy.FOOTER.links).toEqual(["Analytics", "Brandkit", "Docs", "For agents", "Terms", "Privacy"]);
  expect(copy.FOOTER.rights(2026)).toBe("© 2026 Argus. All rights reserved.");
});

/** Every string copy.ts can produce: constants, and each function called with the fixtures above. */
function everyString(): string[] {
  const out: string[] = [];
  const walk = (v: unknown) => {
    if (typeof v === "string") out.push(v);
    else if (typeof v === "function") {
      try {
        walk((v as (...a: unknown[]) => unknown)("X1", "X2", "X3"));
      } catch {
        // a function that needs structured facts is called below
      }
    } else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  const { stepsFor: _s, detailsFor: _d, questionsFor: _q, badgeFor: _b, showsProgress: _p, ...constants } = copy;
  walk(constants);
  for (const stage of ["created", "deposits", "migrating", "claims", "ended", "cancelled"] as const) {
    walk(copy.badgeFor(stage));
    walk(copy.stepsFor(stage, STEPS));
    walk(copy.stepsFor(stage, { ...STEPS, usdc: null, share: null, cancelledOn: null }));
    walk(copy.questionsFor(stage, Q));
    walk(copy.detailsFor(stage, { old: "KAIRO", snapshot: "Dec 1, 19:00 UTC", deposited: "392.5M", eligible: "785.0M", holders: "1,341", usdc: "22,976.28", rate: "1.1463", oldToken: "0xOLD", newToken: "0xNEW", migration: "0xMIG" }));
  }
  return out;
}

/** Figure dash to horizontal bar (the en and em dashes are between them), by code point so none is written here. */
const LONG_DASH = new RegExp(`[${String.fromCharCode(0x2012)}-${String.fromCharCode(0x2015)}]`);

describe("wording rules", () => {
  const strings = everyString();
  test("the scan sees the copy", () => {
    expect(strings.length).toBeGreaterThan(120);
    expect(strings).toContain("Deposits are final.");
    expect(strings).toContain("Who holds the funds while the pool migrates?");
  });
  test("nothing a holder reads uses a retired word", () => {
    const retired = [/\bsale\b/i, /\bsold\b/i, /portal\s*9/i, /cancelStale/i, /burnAll/i, /AR-1/i, /\bbps\b/i, /\blate\b/i, /\bfees?\b/i, /admin safe/i, /lateDepositAndClaim/i, /\bdeposit\(/, /\bclaim\(/, /\brefund\(/];
    for (const s of strings) for (const r of retired) expect(r.test(s), `${JSON.stringify(s)} matches ${r}`).toBe(false);
  });
  test("no long dashes, and none of the phrases the brief forbids", () => {
    // The phrases the brief forbids are assembled here, so this file doesn't contain them either.
    const forbidden = [LONG_DASH, new RegExp(["un", "audited"].join(""), "i"), new RegExp(["not (yet )?", "audited"].join(""), "i"), new RegExp(["afford", "to", "lose"].join(" "), "i")];
    for (const s of strings) for (const r of forbidden) expect(r.test(s), `${JSON.stringify(s)} matches ${r}`).toBe(false);
  });
  test("it says 'the Argus Safe' and 'once available'", () => {
    for (const s of strings.filter((x) => /\bSafe\b/.test(x))) expect(s).toContain("The Argus Safe");
    expect(strings.filter((x) => x.includes("once available")).length).toBeGreaterThanOrEqual(3);
    expect(strings.some((x) => /when (it is |it's )?(live|ready|launched)/i.test(x))).toBe(false);
  });
  test("the contract's error sentences a holder's own sends can meet (they show as the red line) follow the same rules", () => {
    // Owner steps and deployment errors can't be reached from a holder's deposit, claim, refund or burn; they keep the team's words.
    const holder = Object.entries(MIGRATION_ERROR_SENTENCES).filter(([, s]) => !/\((owner step|deployment)\)\.$/.test(s));
    expect(holder.length).toBeGreaterThan(20);
    const retired = [/\bsale\b/i, /portal\s*9/i, /cancelStale/i, /burnAll/i, /AR-1/i, /\bbps\b/i, /\blate\b/i, /late-claim/i, /\bfees?\b/i, /admin safe/i, LONG_DASH];
    for (const [name, s] of holder) for (const r of retired) expect(r.test(s), `${name}: ${JSON.stringify(s)} matches ${r}`).toBe(false);
  });
});
