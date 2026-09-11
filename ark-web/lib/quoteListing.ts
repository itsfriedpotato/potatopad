/// Which launches this site lists, by what they trade against.
///
/// Portal #6 records a quote per launch, and its governance can approve quotes
/// other than Arc USDC. Every dollar figure, the chart, the trades table, the
/// fee card and the trade panel read a launch's quote leg as USDC's 6dp view,
/// so a launch paired against anything else has no page here that is right.
/// Partners link every #6 launch to /token/<address>, so the token page has to
/// say so rather than render one.
import type {Address} from "viem";

import {USDC_6} from "@/lib/v4";

/// The local-only switch for testing other quotes. ONLY the exact string "1"
/// turns it on.
///
/// 🔴 BUILD TIME, AND NEVER SET ON RAILWAY. `NEXT_PUBLIC_*` is inlined when
/// the site is built, and only for the literal `process.env.NEXT_PUBLIC_...`
/// expression below. The Dockerfile declares no ARG for it, so a production
/// build cannot turn it on; lib/quoteListing.test.ts fails if one is added.
export function altQuotesOn(raw: string | undefined): boolean {
  return raw === "1";
}

export const ALT_QUOTES_ENABLED = altQuotesOn(process.env.NEXT_PUBLIC_ALT_QUOTES);

export function isUsdcQuote(quoteAsset: string): boolean {
  return quoteAsset.toLowerCase() === USDC_6.toLowerCase();
}

/// Whether a launch paired against `quoteAsset` gets a token page. Arc USDC
/// always does; anything else only on a build with the local switch on.
export function listedOnSite(quoteAsset: Address, altQuotes: boolean = ALT_QUOTES_ENABLED): boolean {
  return isUsdcQuote(quoteAsset) || altQuotes;
}
