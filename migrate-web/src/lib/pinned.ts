/**
 * The one name a page may show for a migration it has not verified (design state B13, the same row on the start screen, and the title
 * while the first read is on its way): the old token's ticker and logo as the BUILD pins them.
 *
 * Why this is safe: nothing here is read from the migration contract, and nothing is read from the chain at all.
 *   - The ticker is a build-time setting for that migration (VITE_OLD_TOKEN_TICKER, or "ticker" in VITE_MIGRATIONS_EXTRA), validated as
 *     plain letters and digits (lib/migrations.ts tickerFrom). A forged or swapped contract can't change it.
 *   - The logo is looked up for the old token the tools pin for Arc (ARC_PINS.oldToken, the address every migration's `oldToken()` is
 *     held to before the page offers anything), and only from files bundled with the page or the two-letter monogram: the token's
 *     on-chain logo() is not asked, so an unverified page makes no extra read.
 * With no ticker pinned the page keeps the migration's short address as its title.
 */
import type { Address } from "viem";
import { ARC_PINS } from "@tools/migration-checks.js";
import { logoFor, type TokenLogo } from "./logo";
import type { MigrationEntry } from "./migrations";

export interface PinnedToken {
  ticker: string;
  logo: TokenLogo;
}

/** The old token every migration this build can verify must name (R-13's Arc pin). */
export const PINNED_OLD_TOKEN: Address = ARC_PINS.oldToken;

export function pinnedToken(entry: Pick<MigrationEntry, "ticker">, bundled?: Readonly<Record<string, string>>): PinnedToken | null {
  if (entry.ticker === null) return null;
  return { ticker: entry.ticker, logo: logoFor(PINNED_OLD_TOKEN, { symbol: entry.ticker, onChain: null, gateway: null, bundled }) };
}
