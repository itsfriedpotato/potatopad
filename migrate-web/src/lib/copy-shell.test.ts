/**
 * The strings the screens added beside the design's copy table, pinned as literals: the wallet button and its menu (the Argus site's own
 * words), the names of icon-only controls, and the two sections kept from v1. copy.test.ts scans all of copy.ts, these included, for the
 * retired words; this file holds each to its exact text, and to the design's words where the design has them.
 */
import { expect, test } from "vitest";
import * as copy from "./copy";

test("the wallet button says the design's three states, and its menu the site's three entries", () => {
  expect(copy.WALLET).toEqual({
    connect: "Connect wallet",
    connecting: "Connecting…",
    wrongNetwork: "Wrong network",
    menu: "Connected wallet",
    copyAddress: "Copy address",
    addressCopied: "Address copied",
    viewOnExplorer: "View on explorer",
    disconnect: "Disconnect",
  });
  // The header's words are the card's words: one spelling of each on the page.
  expect(copy.WALLET.connect).toBe(copy.BUTTON.connect);
  expect(copy.WALLET.wrongNetwork).toBe(copy.BUTTON.wrongNetwork);
  expect(copy.WALLET.wrongNetwork).toBe(copy.LABEL.wrongNetwork);
});

test("the waiting button and the step lines", () => {
  expect(copy.BUTTON.confirmInWallet).toBe("Confirm in wallet…");
  expect(copy.STEP_LINE.approve("421,112.09", "KAIRO")).toBe("Step 1 of 2: approve 421,112.09 KAIRO.");
  expect(copy.STEP_LINE.deposit("421,112.09", "KAIRO")).toBe("Step 2 of 2: deposit 421,112.09 KAIRO.");
  expect(copy.STEP_LINE.claim).toBe("Step 2 of 2: claim.");
});

test("names for controls that are only an icon", () => {
  expect(copy.NAMES.home).toBe("Argus home");
  expect(copy.NAMES.footerLinks).toBe("Footer links");
  expect(copy.NAMES.social).toBe("Argus on social media");
  expect(copy.NAMES.x).toBe("X");
  expect(copy.NAMES.telegram).toBe("Telegram");
  expect(copy.NAMES.tabs).toBe("Migrations");
  expect(copy.NAMES.moreInfo).toBe("More info");
  expect(copy.NAMES.addressField).toBe("Address to check");
  expect(copy.NAMES.steps).toBe("Steps");
  expect(copy.NAMES.copyAddress("new contract")).toBe("Copy the new contract address");
  expect(copy.NAMES.copied).toBe("Copied");
  expect(copy.NAMES.viewOnExplorer("migration contract")).toBe("View the migration contract on the explorer");
  expect(copy.NAMES.holders("1.34K")).toBe("1.34K holders");
});

test("the two sections kept from v1 use plain words, and the cancel one the approved question's", () => {
  expect(copy.CANCEL).toEqual({ title: "Cancel this migration", body: "The pool hasn't migrated. Anyone can cancel it and every depositor is refunded.", button: "Cancel migration" });
  const question = copy.questionsFor("migrating", { old: "KAIRO", share: "75%", cancelFrom: "Jan 14, 19:00 UTC", burnAt: "", rate: "", phaseOpen: true }).find((q) => q.q === "What if the pool never migrates?")!;
  expect(question.a).toContain("anyone can cancel it and every depositor is refunded.");
  expect(copy.CONTRACT_HOLDER.title).toBe("Holding in a smart account?");
});

test("a flagged new symbol: v1's sentence, with the reasons, the symbol as returned and the full address", () => {
  expect(copy.newTokenFlagged("it has an invisible character", "KAI<U+200B>RO", "0xfbeEE6AF672c620DCafEa34B74ae5e81c245c1bD")).toBe(
    "Warning: the new token's symbol is flagged: it has an invisible character. As the token returns it, with invisible characters shown, it reads KAI<U+200B>RO. Check the new token's address, 0xfbeEE6AF672c620DCafEa34B74ae5e81c245c1bD, against the one the team published before you claim, trade or approve anything.",
  );
});
