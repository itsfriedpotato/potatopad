/// Which launches this site lists, by what they trade against.
///
/// Portal #6 records a quote per launch, and its governance can approve quotes
/// other than Arc USDC. It has: ARGUS is approved on #6 and BABYARGUS trades
/// against it.
///
/// 🔴 THE GATE USED TO BE A BUILD FLAG AND IS NOW A CHAIN FACT, AND THE REASON
/// IS WHAT MAKES REMOVING THE GUARD SAFE. The old rule was "USDC, or a local
/// build with NEXT_PUBLIC_ALT_QUOTES=1", and it was right for as long as the
/// site could not price a non-USDC quote leg: every dollar figure read the
/// pool's ratio as USDC's 6dp view per token, so an ARGUS-quoted launch had no
/// page here that was not wrong. Turning that flag on would not have unhidden
/// BABYARGUS, it would have printed its ARGUS price with a dollar sign on it.
///
/// lib/quotePricing.ts is what changed. It prices the QUOTE asset in dollars
/// out of the same path that prices every other row, so an ARGUS-quoted launch
/// now has a real USD price: (ARGUS per token) x (USD per ARGUS). A launch is
/// therefore listed when its dollars can be MEASURED, which is a question about
/// the chain and not about which environment ran `next build` - and the two
/// answers can no longer differ between a developer's machine and production.
///
/// What has NOT changed is the honest refusal. A quote this site cannot price -
/// not a launch on this pad, no initialized pool, quoted in something that is
/// itself not USDC - still gets `unlisted` on the token page and still stays out
/// of every dollar total on the board. Null there means "we cannot price this",
/// and it renders as an absence rather than as a number.
import type {Address} from "viem";

import type {QuoteUsd} from "@/lib/quotePricing";
import {USDC_6} from "@/lib/v4";

export function isUsdcQuote(quoteAsset: string): boolean {
  return quoteAsset.toLowerCase() === USDC_6.toLowerCase();
}

/// Whether a launch paired against `quoteAsset` gets a token page. Arc USDC
/// always does; any other quote does exactly when its own dollar price could be
/// read - see {readQuoteUsd}, whose null is the refusal.
///
/// `quoteUsd` is passed rather than fetched so the decision stays pure and the
/// caller keeps the one read it already had to make. It is ignored for USDC,
/// which needs no lookup.
export function listedOnSite(quoteAsset: Address, quoteUsd: QuoteUsd | null): boolean {
  return isUsdcQuote(quoteAsset) || quoteUsd !== null;
}
