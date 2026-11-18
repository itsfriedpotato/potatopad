/**
 * R9-14: how the page names the new token. Portal 9's symbol guard is an exact byte match, so a symbol that differs from the real one only
 * by an invisible character passes it, and `plainText` (text.ts), which strips such characters for display, would make it look identical.
 * So the flags are computed on the RAW on-chain string with the tools' `checkSymbol` (imported, not copied), the old symbol is the old
 * token's raw on-chain symbol, and the page always shows the new token's full address next to its symbol.
 */
import type { Address } from "viem";
import { checkSymbol, type SymbolCheck } from "@tools/token-text.js";

/** The flags on the new token's raw symbol, against the old token's raw symbol and the tools' quote symbols. */
export function newSymbolCheck(rawNew: string, rawOld: string): SymbolCheck {
  return checkSymbol(rawNew, { oldSymbol: rawOld });
}

/**
 * The raw symbol made safe to show WITHOUT hiding anything: every character checkSymbol flags on its own (format, control, separator,
 * tag, filler, ignorable, unassigned) is written as <U+XXXX>, so a bidi override, a zero-width space or a tag shows up instead of
 * vanishing. Capped at `max` characters of the original.
 */
export function revealSymbol(raw: string, max = 32): string {
  let out = "";
  let n = 0;
  for (const ch of raw) {
    if (n++ >= max) return `${out}…`;
    const flagged = checkSymbol(ch, { oldSymbol: "", quoteSymbols: [] }).flags.length > 0;
    out += flagged ? `<U+${ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}>` : ch;
  }
  return out;
}

/** "SYMBOL (0xFullAddress)": how the new token is named wherever it appears. A flagged symbol says so in the label itself. */
export function newTokenLabel(rawSymbol: string, address: Address, check: SymbolCheck): string {
  return `${revealSymbol(rawSymbol)} (${address})${check.flags.length > 0 ? " [symbol flagged]" : ""}`;
}
