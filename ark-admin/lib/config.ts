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
  /// 🔴 THE PUBLIC FALLBACKS ARE NAMED HERE, NOT LEFT TO ONE VARIABLE. On
  /// 2026-09-15 this panel reported "0/2 answering eth_call - nobody can launch
  /// a token right now" while launches were in fact working: Portal #7 took a
  /// launch during the incident. The chain was fine and the PANEL was blind,
  /// because `ARC_RPC_URL` still held an Infura endpoint that had exhausted its
  /// quota and the only other entry was arc-scan, which was refusing most
  /// requests that hour. A monitor whose own reachability depends on a single
  /// operator-set variable reports on that variable, not on the chain.
  ///
  /// Measured the same day, 300 calls paced at 20/s:
  ///
  ///     warp-arc     300/300      arcorigin  297/300
  ///     arc-scan      92/300      infura     -32600 quota exhausted
  ///
  /// arc-scan stays LAST rather than being removed: it is the one endpoint of
  /// the four that accepts JSON-RPC batches, so it remains the right answer for
  /// anything that needs them, and a fourth opinion costs nothing on a path that
  /// only walks the list when the ones before it have already failed.
  ///
  /// `ARC_RPC_URL` may hold a comma or whitespace separated LIST, matching the
  /// keeper's transport, so an operator can put a private endpoint in front of
  /// all of these without editing code.
  const configured = String(process.env.ARC_RPC_URL ?? "")
    .split(/[\s,]+/)
    .map((u) => u.trim())
    .filter((u) => /^https?:\/\//.test(u));
  const known = [
    "https://warp-arc-production.up.railway.app/rpc",
    "https://arcorigin.xyz/api/onchain/rpc",
    "https://rpc.arc-scan.org",
  ];
  /// Configured first and in the operator's order, then the known-good public
  /// nodes, deduplicated so naming one of them does not cost a second attempt.
  return [...new Set([...configured, ...known])];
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
/// 🔴 TWO MODELS, BECAUSE TWO KINDS OF WALLET. `rate` wallets send on a
/// schedule, so a burn rate is a real property of them and runway is the honest
/// alarm. `reserve` wallets spend in lumps whenever a person does something, so
/// they have no rate at all: measuring one and dividing produces the number that
/// started this, "About 0.0 days left at the recent rate of $7865.95/day", which
/// was one deployment read as a daily habit. The question a reserve wallet has
/// to answer is not "how many days" but "can it still pay for the next job".
export type KeeperModel = "rate" | "reserve";

export const KEEPERS = [
  {
    id: "fee-keeper",
    address: "0x94526a5fb9d18545ff1767c8a6ffd3ef1c716b6c" as const,
    model: "rate" as KeeperModel,
    what: "collects LP fees and cranks every splitter. If it stops, buybacks and burns stop.",
  },
  {
    id: "deployer",
    address: "0x7d613c6316eDe9d257f3BF512777Cb4Ea4A6beE4" as const,
    /// 🔴 THE OPERATOR'S OWN SENTENCE IS THE SPEC: "Not needed hourly, but a
    /// launch or a fix waits on it." That is a reserve, not a rate. It can sit
    /// untouched for a week and then spend a deploy line in one minute, so days
    /// of runway is a category error on this wallet and a loud one: it prints an
    /// emergency on the quietest wallet on the panel.
    model: "reserve" as KeeperModel,
    what: "the deploy wallet. Not needed hourly, but a launch or a fix waits on it.",
  },
  {
    id: "admission-keeper",
    address: "0x4e2afb3341A8edc65215cC3028717920D21c2053" as const,
    model: "rate" as KeeperModel,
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

/// 🔴 A TRIPWIRE FOR THE SIX HOURS A RATE KEEPER HAS NO RUNWAY. The burn history
/// lives in memory, so every redeploy restarts it, and raising the measurement
/// floor from one hour to six means a freshly deployed panel cannot estimate
/// fee-keeper runway for six hours. During that gap the only guard was
/// {KEEPER_MIN_USDC}, and $2 on a wallet that cranks every splitter hourly is
/// very thin. This is a plain balance warning that needs no history at all, so
/// the warm-up is covered by something rather than by nothing.
export const KEEPER_WARM_WARN_USDC = 20;

/// 🔴 HOW LITTLE HISTORY MAY BE MULTIPLIED BY 24. The old floor was one hour,
/// and one hour is how "$7865.95/day" happened: a single ~$328 outflow inside a
/// 60 minute window, extrapolated. An hour of a wallet's life is not its habit.
/// Six hours spans a quiet spell and a busy one, and at a five minute tick it is
/// 72 samples rather than two.
export const BURN_MIN_WINDOW_HOURS = 6;

/// 🔴 AND HOW MANY SEPARATE OUTFLOWS IT TOOK. A window can be six hours long and
/// still contain exactly one spend, which is the same lie told more slowly: one
/// deployment does not become a rate by being watched for longer. Three separate
/// decreases is the minimum evidence that the wallet is SPENDING rather than
/// that something happened to it once.
export const BURN_MIN_DROPS = 3;

/// The deploy wallet's reserve, in USDC, answering "can it still pay for a
/// launch or a fix" instead of a day count.
///
/// 🔴 THE ALERT FLOOR IS NOT INVENTED, IT IS THE REPO'S OWN PRECONDITION. Every
/// deploy script in contracts-ark/script carries
/// `MIN_DEPLOYER_BALANCE = 3e18` and refuses to run below it, so under $3 the
/// answer to "can this wallet pay for a fix" is a measured no: the script will
/// not even start. For scale, that comment records the whole five-contract v3
/// line costing 0.4132 USDC at 40 gwei, so $3 is several full deploys.
///
/// The warn level exists so the floor is never the first anyone hears of it: it
/// is roughly a couple of deploy lines of headroom, which is enough notice to
/// top up before a launch waits.
export const DEPLOY_RESERVE_ALERT_USDC = 3;
export const DEPLOY_RESERVE_WARN_USDC = 10;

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

/* ------------------------------------------------- new pairs and listings -- */

/// The two venues a new Arc market can appear on, both verified live on
/// 2026-09-15 by scanning them.
///
/// 🔴 A DISCOVERY SCAN POINTED AT THE WRONG ADDRESS RETURNS ZERO FOREVER AND
/// LOOKS EXACTLY LIKE A QUIET CHAIN. That is the failure this whole panel keeps
/// being written against, so neither address is copied from a doc. Both were
/// read off the repo and then proved by a live `eth_getLogs`: the V3 factory
/// answered 193 `PoolCreated` and the V4 manager 105 `Initialize` over the same
/// 76,000 blocks, and the newest V3 pair decoded to USDC / SDOG.
export const V3_FACTORY = "0xf0db7b58379503491d857dB50AC9ece64c653918" as const;
export const V4_POOL_MANAGER = "0x8366a39CC670B4001A1121B8F6A443A643e40951" as const;

/// How far back a listing may be and still be worth announcing, in minutes of
/// CHAIN time.
///
/// 🔴 THIS IS THE ANTI-SPAM DESIGN, NOT A TUNING KNOB. Nothing older than this
/// is alertable, ever, so a restart can re-announce at most one window rather
/// than the whole history of the chain. The rule is lifted from the issuer
/// monitor's `discovery.mjs`, which will only classify a block as `live` when
/// its timestamp is within [-60s, +300s] of now and calls everything else
/// historical: "historical ranges never become live notifications".
///
/// 45 minutes is long enough that the two-consecutive-loud-ticks damping in
/// lib/alerts/telegram.ts can fire (it needs two five minute ticks) with a wide
/// margin, and short enough to stay one `eth_getLogs` page inside Arc's 10,000
/// block cap: at 0.5069s a block, 45 minutes is about 5,300 blocks.
export const LISTING_WINDOW_MINUTES = 45;

/// Arc block time, measured, used only to size the scan. The age of a specific
/// pool is computed from real block timestamps, never from this.
export const ARC_SECONDS_PER_BLOCK = 0.5069;

/// 🔴 A CAP ON SYMBOL READS PER TICK, BECAUSE THE FEED IS A FIREHOSE. Arc
/// creates about 28 pools an hour (298 across 10.7 measured hours, 668/day), so
/// a window can hold ~21 new pools and each needs a `symbol()` to be matched.
/// Uncapped, a burst would fan out over a hundred `eth_call`s at the exact
/// moment the chain is busiest. Symbols are cached by token address, so the
/// steady state is a handful per tick and this cap only bites on a cold start.
export const LISTING_SYMBOL_READS_MAX = 60;

/// Cloudflare is monitored only when the operator supplies a token. Without one
/// the check reports `unread` and says what is missing, rather than silently
/// not existing.
export function cloudflare(): {token: string; zone: string} | null {
  const token = process.env.CLOUDFLARE_API_TOKEN;
  const zone = process.env.CLOUDFLARE_ZONE_ID;
  return token && zone ? {token, zone} : null;
}
