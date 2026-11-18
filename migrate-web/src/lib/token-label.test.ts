import { expect, test } from "vitest";
import { plainText } from "./text";
import * as label from "./token-label";

const NEW = "0x4444444444444444444444444444444444444444" as const;

test("R9-14: the flag is computed on the raw on-chain symbol, not the stripped display string", () => {
  const zwsp = "KAIRO​"; // KAIRO + a zero-width space: Portal 9's byte-match guard passes it
  // The display filter strips it, so the stripped string would hide the difference entirely...
  expect(plainText(zwsp, 16)).toBe("KAIRO");
  // ...so the raw string is what gets checked, and it is flagged both for the invisible character and for reading as the old symbol.
  const c = label.newSymbolCheck(zwsp, "KAIRO");
  expect(c.flags).toContain("FORMAT");
  expect(c.flags).toContain("LOOKS_LIKE_OLD");
  // A symbol that reads as a quote token's, after normalisation (full-width letters).
  expect(label.newSymbolCheck("ＵＳＤＣ", "KAIRO").flags).toContain("LOOKS_LIKE_QUOTE");
  // A clean, distinct symbol has no flag.
  expect(label.newSymbolCheck("KAIRON1", "KAIRO").flags).toEqual([]);
  // A bidi override inside the raw symbol.
  expect(label.newSymbolCheck("KAI‮ORIAK", "KAIRO").flags).toContain("FORMAT");
});

test("R9-14: the label shows the full address next to the symbol, and shows invisible characters instead of stripping them", () => {
  const clean = label.newTokenLabel("KAIRON1", NEW, label.newSymbolCheck("KAIRON1", "KAIRO"));
  expect(clean).toBe(`KAIRON1 (${NEW})`);
  const sneaky = label.newTokenLabel("KAIRO​", NEW, label.newSymbolCheck("KAIRO​", "KAIRO"));
  expect(sneaky).toBe(`KAIRO<U+200B> (${NEW}) [symbol flagged]`);
  expect(label.revealSymbol("A‮B\u0000C\u{e0041}")).toBe("A<U+202E>B<U+0000>C<U+E0041>");
  expect(label.revealSymbol("x".repeat(40), 8)).toBe("xxxxxxxx…");
  // A flag for reading as the old symbol alone, with no invisible character, still marks the label.
  expect(label.newTokenLabel("kairo", NEW, label.newSymbolCheck("kairo", "KAIRO"))).toBe(`kairo (${NEW}) [symbol flagged]`);
});
