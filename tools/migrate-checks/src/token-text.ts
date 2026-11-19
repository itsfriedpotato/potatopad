/**
 * R9-14: a token symbol is untrusted text, and Portal 9's own symbol guard is an exact byte match (ArgusV6Portal.sol), so a
 * symbol that differs from the real one only by an invisible character, or that reads as the old token's or a quote's symbol,
 * passes it. This module FLAGS such a symbol; it never strips anything, because stripping is what makes two different byte
 * strings look the same. The page shows the flags next to the full token address, and `check-launch` refuses on any flag.
 *
 * Shared by the page and the tools (PRD §9.2: import, don't copy). No I/O.
 */

/** Unicode filler characters that render as nothing, and are not all in Default_Ignorable_Code_Point. */
const FILLERS = new Set([0x115f, 0x1160, 0x3164, 0xffa0, 0x2800, 0x17b4, 0x17b5, 0x180e]);

/** Quote symbols a new token must not read as: Arc's stablecoins and the common majors. */
export const QUOTE_SYMBOLS: readonly string[] = ["USDC", "EURC", "USYC", "USDT", "USD", "DAI", "ETH", "WETH", "BTC", "WBTC"];

export type SymbolFlag = "EMPTY" | "CONTROL" | "FORMAT" | "SEPARATOR" | "TAG" | "FILLER" | "IGNORABLE" | "UNASSIGNED" | "COMBINING" | "NON_ASCII" | "LOOKS_LIKE_OLD" | "LOOKS_LIKE_QUOTE";

export interface SymbolCheck {
  flags: SymbolFlag[];
  /** One sentence per flag, for a person. */
  reasons: string[];
}

const kindOf = (cp: number, ch: string): SymbolFlag | null => {
  if (cp >= 0xe0000 && cp <= 0xe007f) return "TAG";
  if (FILLERS.has(cp)) return "FILLER";
  if (/\p{Cc}/u.test(ch)) return "CONTROL";
  if (/\p{Cf}/u.test(ch)) return "FORMAT";
  if (/\p{Z}/u.test(ch)) return "SEPARATOR";
  if (/\p{Default_Ignorable_Code_Point}/u.test(ch)) return "IGNORABLE";
  if (/[\p{Cn}\p{Co}\p{Cs}]/u.test(ch)) return "UNASSIGNED";
  if (/\p{M}/u.test(ch)) return "COMBINING";
  return null;
};

/**
 * Letters from other scripts that render as a Latin capital or digit (a subset of Unicode's confusables, UTS #39), folded for
 * comparison only. Any such letter is also flagged NON_ASCII on its own; this makes the old/quote match fire too.
 */
const CONFUSABLE: Record<string, string> = {
  // Cyrillic
  "А": "A", "В": "B", "Е": "E", "К": "K", "М": "M", "Н": "H", "О": "O", "Р": "P", "С": "C", "Т": "T", "Х": "X", "У": "Y", "І": "I", "Ј": "J", "Ѕ": "S", "Ү": "Y", "Ԁ": "D", "Ԛ": "Q", "Ԝ": "W", "Ӏ": "I",
  // Greek
  "Α": "A", "Β": "B", "Ε": "E", "Ζ": "Z", "Η": "H", "Ι": "I", "Κ": "K", "Μ": "M", "Ν": "N", "Ο": "O", "Ρ": "P", "Τ": "T", "Υ": "Y", "Χ": "X",
  // Latin lookalikes NFKD leaves alone
  "ı": "I", "Ø": "O", "Ð": "D", "Đ": "D", "Ł": "L", "Ħ": "H", "Ŧ": "T", "ß": "SS",
};

/**
 * The comparison form: NFKD (so full-width and compatibility forms fold and accents split off), every flagged character and mark
 * dropped, ASCII and other-script lookalikes folded, upper-cased, ASCII punctuation dropped. Used ONLY to compare against the old and
 * quote symbols, never to display.
 */
export function normaliseSymbol(s: string): string {
  // NFKD (compatibility forms fold, accents split off as marks), every flagged character and mark dropped, upper-cased, known
  // lookalikes folded to Latin, and ASCII punctuation dropped (so U.S.D.C compares as USDC). For comparison only (R9-14, M1.10 audit).
  let out = "";
  for (const ch of s.normalize("NFKD")) if (kindOf(ch.codePointAt(0)!, ch) === null) out += ch;
  // ASCII lookalikes (UTS #39 subset), before upper-casing so a lower-case l is still told from L: KAIR0, KA1RO, U5DC and U$DC compare
  // as KAIRO and USDC. "$" is folded here, so the punctuation strip below never sees it.
  const ASCII_FOLD: Record<string, string> = { "0": "O", "1": "I", "l": "I", "|": "I", "!": "I", "5": "S", "$": "S", "2": "Z", "8": "B" };
  out = [...out].map((c) => ASCII_FOLD[c] ?? c).join("");
  out = out.toUpperCase().normalize("NFKD");
  let folded = "";
  for (const ch of out) folded += CONFUSABLE[ch] ?? ch;
  return folded.replace(/[\x21-\x2f\x3a-\x40\x5b-\x60\x7b-\x7e]/g, "");
}

const SENTENCE: Record<SymbolFlag, string> = {
  EMPTY: "the symbol is empty",
  CONTROL: "it contains a control character",
  FORMAT: "it contains an invisible format character (for example a zero-width space or a direction override)",
  SEPARATOR: "it contains a space or another separator character",
  TAG: "it contains an invisible Unicode tag character",
  FILLER: "it contains a filler character that renders as blank",
  IGNORABLE: "it contains a character that renders as nothing",
  UNASSIGNED: "it contains an unassigned, private-use or broken character",
  COMBINING: "it contains a combining mark, which draws over the letter before it",
  NON_ASCII: "it contains a letter outside plain ASCII, which may look like a different letter (for example Cyrillic А for Latin A)",
  LOOKS_LIKE_OLD: "it reads as the old token's symbol",
  LOOKS_LIKE_QUOTE: "it reads as a quote token's symbol",
};

/** Every flag on `symbol`. `oldSymbol` is the migrating token's symbol (KAIRO). Empty `flags` means nothing was found. */
export function checkSymbol(symbol: string, opts: { oldSymbol: string; quoteSymbols?: readonly string[] }): SymbolCheck {
  const flags = new Set<SymbolFlag>();
  if (symbol.length === 0) flags.add("EMPTY");
  for (const ch of symbol) {
    const k = kindOf(ch.codePointAt(0)!, ch);
    if (k !== null) flags.add(k);
    else if (ch.codePointAt(0)! > 0x7e) flags.add("NON_ASCII");
  }
  const n = normaliseSymbol(symbol);
  if (n.length > 0 && n === normaliseSymbol(opts.oldSymbol)) flags.add("LOOKS_LIKE_OLD");
  // A quote symbol of 4 or more letters with at most 2 added around it (USDCE, USDC.e, WUSDC, USDC2) reads as that quote too.
  const readsAs = (q: string) => {
    const nq = normaliseSymbol(q);
    return nq === n || (nq.length >= 4 && n.includes(nq) && n.length - nq.length <= 2);
  };
  if (n.length > 0 && (opts.quoteSymbols ?? QUOTE_SYMBOLS).some(readsAs)) flags.add("LOOKS_LIKE_QUOTE");
  const list = [...flags];
  return { flags: list, reasons: list.map((f) => SENTENCE[f]) };
}
