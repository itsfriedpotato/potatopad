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

export type SymbolFlag = "EMPTY" | "CONTROL" | "FORMAT" | "SEPARATOR" | "TAG" | "FILLER" | "IGNORABLE" | "UNASSIGNED" | "LOOKS_LIKE_OLD" | "LOOKS_LIKE_QUOTE";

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
  return null;
};

/**
 * The comparison form: NFKC (so full-width and compatibility forms fold), every flagged character dropped, upper-cased. Used
 * ONLY to compare against the old and quote symbols, never to display.
 */
export function normaliseSymbol(s: string): string {
  let out = "";
  for (const ch of s.normalize("NFKC")) if (kindOf(ch.codePointAt(0)!, ch) === null) out += ch;
  return out.toUpperCase();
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
  }
  const n = normaliseSymbol(symbol);
  if (n.length > 0 && n === normaliseSymbol(opts.oldSymbol)) flags.add("LOOKS_LIKE_OLD");
  if (n.length > 0 && (opts.quoteSymbols ?? QUOTE_SYMBOLS).some((q) => normaliseSymbol(q) === n)) flags.add("LOOKS_LIKE_QUOTE");
  const list = [...flags];
  return { flags: list, reasons: list.map((f) => SENTENCE[f]) };
}
