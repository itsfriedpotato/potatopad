import assert from "node:assert/strict";
import { test } from "node:test";
import { checkSymbol, normaliseSymbol } from "./token-text.js";

const opts = { oldSymbol: "KAIRO" };

test("a plain new symbol has no flags", () => {
  assert.deepEqual(checkSymbol("KAIRON2", opts).flags, []);
  assert.deepEqual(checkSymbol("Kai2", opts).flags, []);
});

test("invisible and blank characters are flagged, never stripped", () => {
  assert.deepEqual(checkSymbol("KAI​RON", opts).flags, ["FORMAT"], "zero-width space");
  assert.deepEqual(checkSymbol("KAI‮NOR", opts).flags, ["FORMAT"], "right-to-left override");
  assert.deepEqual(checkSymbol("KAI\u{e0041}RON", opts).flags, ["TAG"], "a tag character, not reported as FORMAT");
  assert.deepEqual(checkSymbol("KAIㅤRON", opts).flags, ["FILLER"], "Hangul filler");
  assert.deepEqual(checkSymbol("KAI⠀RON", opts).flags, ["FILLER"], "braille blank");
  assert.deepEqual(checkSymbol("KAI RON", opts).flags, ["SEPARATOR"], "an ASCII space");
  assert.deepEqual(checkSymbol("KAI RON", opts).flags, ["SEPARATOR"], "no-break space");
  assert.deepEqual(checkSymbol("KAI RON", opts).flags, ["SEPARATOR"], "line separator");
  assert.deepEqual(checkSymbol("KAI\u0007RON", opts).flags, ["CONTROL"]);
  assert.deepEqual(checkSymbol("KAI͏RON", opts).flags, ["IGNORABLE"], "combining grapheme joiner");
  assert.deepEqual(checkSymbol("KAI️RON", opts).flags, ["IGNORABLE"], "variation selector");
  assert.deepEqual(checkSymbol("KAIRON", opts).flags, ["UNASSIGNED"], "private use");
  assert.deepEqual(checkSymbol("", opts).flags, ["EMPTY"]);
});

test("a symbol that reads as the old one or a quote is flagged after normalisation", () => {
  assert.deepEqual(checkSymbol("KAIRO", opts).flags, ["LOOKS_LIKE_OLD"]);
  assert.deepEqual(checkSymbol("kairo", opts).flags, ["LOOKS_LIKE_OLD"], "case");
  assert.deepEqual(checkSymbol("ＫＡＩＲＯ", opts).flags, ["LOOKS_LIKE_OLD"], "full width, folded by NFKC");
  assert.deepEqual(checkSymbol("KAI​RO", opts).flags, ["FORMAT", "LOOKS_LIKE_OLD"], "an invisible character doesn't hide the match");
  assert.deepEqual(checkSymbol("USDC", opts).flags, ["LOOKS_LIKE_QUOTE"]);
  assert.deepEqual(checkSymbol("usdc", opts).flags, ["LOOKS_LIKE_QUOTE"]);
  assert.deepEqual(checkSymbol("USDC", { oldSymbol: "KAIRO", quoteSymbols: ["EURC"] }).flags, [], "the quote list is the caller's");
  assert.deepEqual(checkSymbol("KAIROS", opts).flags, [], "a longer symbol is not the old one");
});

test("every flag has a sentence", () => {
  const c = checkSymbol("KAI​ㅤ RO", opts);
  assert.equal(c.reasons.length, c.flags.length);
  assert.ok(c.reasons.every((r) => r.length > 10));
});

test("normaliseSymbol is for comparison only", () => {
  assert.equal(normaliseSymbol("ｋａｉ​ro"), "KAIRO");
});
