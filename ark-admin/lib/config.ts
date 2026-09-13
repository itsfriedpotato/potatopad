/// Every address, endpoint and threshold this panel watches, in one place.
///
/// 🔴 NOTHING SECRET LIVES HERE. Addresses are public and belong in source where
/// a reviewer can see them change. The only secrets this service takes are the
/// panel password and the RPC URL, both from the environment, and neither is
/// ever rendered or logged. See lib/auth.ts and {arcRpcs}.

/// Arc mainnet.
export const CHAIN_ID = 5042;

/// USDC is the GAS TOKEN on Arc, which is why keeper runway is measured in
/// dollars rather than in a separate coin. The 18dp native balance is what pays
/// for gas; `0x3600...` is the 6dp ERC-20 view of the same money.
export const USDC_ERC20 = "0x3600000000000000000000000000000000000000" as const;

/// The site the panel reports on.
export const SITE_URL = process.env.ADMIN_SITE_URL ?? "https://arguspad.io";

/// 🔴 SHARED WITH THE SITE BY THE OPERATOR'S CHOICE, AND THE ORDER IS THE SITE'S.
/// The private endpoint first, then the good public one, then the node that must
/// never take parallel fan-out. Sharing means a quota wall blinds this panel at
/// the moment it is most needed, so every check that cannot read returns
/// `unread` and the panel treats that as an alarm rather than a blank. The
/// RPC-health check below exists to name that case directly.
export function arcRpcs(): string[] {
  /// 🔴 arc-mainnet-rpc.baracat.meme WAS HERE AND IS GONE. It answered 502 Bad
  /// Gateway to every probe on 2026-09-12, from a laptop and from Railway alike,
  /// and it sat SECOND - so every fallback spent a round trip and a timeout on a
  /// dead host before reaching the one public node that works. A dead endpoint
  /// in a fallback chain is not neutral: it is latency on the exact path you
  /// take when the primary is already unwell. Put it back only with a probe
  /// showing it serving an eth_call.
  return [process.env.ARC_RPC_URL, "https://rpc.arc-scan.org"].filter(
    (u): u is string => typeof u === "string" && u.length > 0
  );
}

/// Only the host, for display. The primary carries an API key in its path.
export function rpcLabel(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "malformed endpoint";
  }
}

/// The wallets that must not run out of gas, and what each one stops if it does.
///
/// Deliberately NOT read from a keeper's env: this panel should notice a keeper
/// that was pointed at a new key without anyone telling it, and it cannot do
/// that if it learns the address from the same place the keeper does.
export const KEEPERS = [
  {
    id: "fee-keeper",
    address: "0x94526a5fb9d18545ff1767c8a6ffd3ef1c716b6c" as const,
    what: "collects LP fees and cranks every splitter. If it stops, buybacks and burns stop.",
  },
  {
    id: "deployer",
    address: "0x7d613c6316eDe9d257f3BF512777Cb4Ea4A6beE4" as const,
    what: "the deploy wallet. Not needed hourly, but a launch or a fix waits on it.",
  },
  {
    id: "admission-keeper",
    address: "0x4e2afb3341A8edc65215cC3028717920D21c2053" as const,
    /// 🔴 DELIBERATELY STOPPED, AND THE PANEL MUST NOT NAG ABOUT IT.
    ///
    /// This wallet fed automatic quote admission. The owner took that route out
    /// on 2026-09-13 and quotes are whitelist-only again, so its Railway service
    /// is down on purpose and its ADMISSION_SEND is 0. An idle balance here is
    /// the intended state, not a fault.
    ///
    /// Only the designated keeper can call sample(), so with this stopped no
    /// nomination can complete and the module cannot admit anything, whatever
    /// its own halted flag says. That is what makes stopping it sufficient.
    ///
    /// If it is ever started again, the sentence that matters is: a bucket that
    /// closes with no sample LAPSES the nomination rather than delaying it, so
    /// downtime costs a creator their window rather than postponing it.
    what:
      "fed automatic quote admission, which is switched off: quotes are Safe-approved " +
      "only. Its service is down on purpose, so an idle balance here is expected.",
  },
] as const;

/// The Portal new launches actually go through.
///
/// 🔴 NOT PORTAL #7. #7 is deployed and has tokenCount 0; the site launches
/// through this one. A panel pointed at #7 would report on a Portal nobody uses
/// and call it healthy. Verified 2026-09-12.
export const LAUNCH_PORTAL = "0xA5628A11c412596E1f63b75a2C0284F843C549d6" as const;

/// The Safe. Admin of the Portal and of the route registry, and the only thing
/// that can approve or revoke a quote.
export const SAFE = "0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB" as const;

/// ArgusQuoteAdmissionModule, the on-chain gate that admits a new quote token.
///
/// Deployed 2026-09-13 in block 20,587,924 and enabled on the Safe as a module,
/// so it can approve a quote WITHOUT a signature once a nomination has cleared
/// six hours of keeper samples. It points at LAUNCH_PORTAL and carries all seven
/// Portal generations as provenance sources, #7 included.
export const ADMISSION_MODULE = "0x09F375Ce35614bF91cA89541a3FebBDd4209d7Ca" as const;

/* ------------------------------------------------------------- thresholds -- */

/// Keeper gas, as DAYS OF RUNWAY rather than a bare percentage.
///
/// 🔴 A PERCENTAGE OF WHAT? The operator asked for "notify at 10-20% gas
/// availability", which needs a baseline that does not exist: these are hot
/// wallets that are topped up by hand at no fixed amount, so 10% of the last
/// top-up is a different number every time and means nothing on its own. What
/// the question is really asking is "will it run out before I notice", and that
/// is answerable: measure the burn over recent history and divide. Runway is the
/// honest form of the same alarm, and it gets LOUDER as spend rises, which a
/// percentage does not.
export const KEEPER_RUNWAY_WARN_DAYS = 7;
export const KEEPER_RUNWAY_ALERT_DAYS = 2;

/// A floor for the case where burn cannot be measured yet. Below this a keeper
/// is a few hundred transactions from stopping whatever its rate is.
export const KEEPER_MIN_USDC = 2;

/// Network gas, watched for a spike rather than a level.
///
/// The operator asked for "like 20x gas every 5 min check". 20x of WHAT is the
/// same question as above, so the baseline is a rolling median of this panel's
/// own recent readings rather than a constant someone has to maintain.
export const GAS_SPIKE_WARN = 5;
export const GAS_SPIKE_ALERT = 20;

/// Splitter carry, in USDC of unswept quote.
///
/// 🔴 CARRY IS NOT BALANCE, AND THE DIFFERENCE IS THE WHOLE CHECK. A splitter's
/// USDC balance mixes parked principal, an unswept token leg and fees that
/// arrived seconds ago. Reading it would call a healthy splitter clogged and a
/// clogged one healthy. What a clog actually is: `distribute()` may swap at most
/// 0.5% of pool depth per 8 blocks, so it takes one slice and announces the rest
/// as `carriedQuote6` in its `Distributed` event. A carry that does not fall
/// across successive cranks is the clog. POTATO ran to $614 that way while its
/// burn looked perfectly healthy every 1.4 hours.
export const CARRY_WARN_USDC = 50;
export const CARRY_ALERT_USDC = 250;

/// How long a splitter may go without a `Distributed` before it is a fault
/// rather than a quiet pool.
export const CRANK_SILENCE_WARN_HOURS = 4;
export const CRANK_SILENCE_ALERT_HOURS = 12;

/// The admission gates an approved quote is expected to keep clearing.
///
/// These mirror ArgusQuoteAdmissionModule's MCAP_FLOOR_USD6 and
/// LOCKED_FLOOR_USD6.
///
/// 🔴 THE MODULE IS NOW LIVE, AND IT STILL DOES NOT MAKE THIS CHECK REDUNDANT.
/// Deployed 2026-09-13 in block 20,587,924, enabled on the Safe, not halted. But
/// it gates ADMISSION and nothing more: it decides whether a quote gets in, and
/// once a quote is approved the module never looks at it again. A token can fall
/// below the bar it was admitted on and stay approved indefinitely, which is the
/// report the operator asked for and the reason this stays an off-chain check.
export const QUOTE_MCAP_FLOOR_USD = 250_000;
export const QUOTE_LIQUIDITY_FLOOR_USD = 30_000;

/// Cloudflare is monitored only when the operator supplies a token. Without one
/// the check reports `unread` and says what is missing, rather than silently
/// not existing.
export function cloudflare(): {token: string; zone: string} | null {
  const token = process.env.CLOUDFLARE_API_TOKEN;
  const zone = process.env.CLOUDFLARE_ZONE_ID;
  return token && zone ? {token, zone} : null;
}
