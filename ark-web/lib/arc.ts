import {defineChain, type Address} from "viem";

import portal7Deploy from "./portal7.deploy.json";

/// Arc mainnet. Verified on-chain 2026-08-29, and several of these contradict
/// what the older potato.fm config assumes, so do not "correct" them from there.
///
/// The gas token IS USDC, at 18 decimals natively. It is also reachable as a
/// 6-decimal ERC-20 view at 0x3600..., and the two are ONE balance exactly 1e12
/// apart. Uniswap's pools quote against the 6-decimal view; there is no wrapped
/// native, and SwapRouter02's WETH9() is a stub that reverts on every call.
export const arc = defineChain({
  id: 5042,
  name: "Arc",
  nativeCurrency: {name: "USDC", symbol: "USDC", decimals: 18},
  rpcUrls: {default: {http: [process.env.NEXT_PUBLIC_ARC_RPC_URL || "https://rpc.arc-scan.org"]}},
  blockExplorers: {default: {name: "Arcscan", url: "https://arc-scan.org"}},
  contracts: {multicall3: {address: "0xcA11bde05977b3631167028862bE2a173976CA11"}},
});

export const ARC = {
  V3_FACTORY: "0xf0db7b58379503491d857dB50AC9ece64c653918",
  NPM: "0x39654A85A4C05127f5Fd6ED22CAeC077A0fB1377",
  SWAP_ROUTER_02: "0x53BF6B0684Ec7eF91e1387Da3D1a1769bC5A6F77",
  UNIVERSAL_ROUTER: "0x49423aaE94f2daECA4fFc10F68b249160382e596",
  /// The quote token: an ERC-20 view onto the native USDC balance, 6 decimals.
  USDC: "0x3600000000000000000000000000000000000000",
  FEE_TIER: 10_000,
} as const;

/// Where a burn goes on this pad, and the reason it is a BALANCE rather than a
/// supply reduction: ArgusConstants.DEAD is an address, the processor's
/// dispatch() sends the burn leg to it instead of calling burn(), and
/// totalSupply therefore never moves. Anything anywhere in this app that says
/// "burned" is a statement about where tokens sit, not about how many exist.
///
/// Lives here rather than in either of its two readers - the token page's
/// chain.ts and lib/padStats.ts - because two copies of an address is two
/// answers to one question, and the one that drifted would still read a
/// balance, just somebody else's.
export const DEAD: Address = "0x000000000000000000000000000000000000dEaD";

/// What every Argus launch is priced in, as a label.
///
/// 🔴 ONE COPY, BECAUSE A SECOND ONE IS A CLAIM THAT CAN GO STALE. It lived
/// as a local const in app/page.tsx, and the featured strip was about to
/// declare its own. Two hardcoded "USDC" strings agree until the day a Portal
/// ships against a different quote asset, at which point one card row says one
/// thing and another says the other. The quote asset is a Portal IMMUTABLE, so
/// if that day comes this should be read from it rather than typed anywhere.
export const QUOTE_SYMBOL = "USDC";

/// Native (18dp) <-> the 6dp ERC-20 view. One balance, two scales.
export const USDC_SCALE = 1_000_000_000_000n; // 1e12
export const toUsdc6 = (native18: bigint) => native18 / USDC_SCALE;
export const toNative18 = (usdc6: bigint) => usdc6 * USDC_SCALE;

export function formatUsd(usdc6: bigint, dp = 2): string {
  const whole = usdc6 / 1_000_000n;
  const frac = (usdc6 % 1_000_000n).toString().padStart(6, "0").slice(0, dp);
  return `$${whole.toLocaleString("en-US")}${dp ? "." + frac : ""}`;
}

export function formatCompactUsd(usdc6: bigint): string {
  const n = Number(usdc6) / 1e6;
  // Above a trillion the number is not a market cap, it is an artefact: a token
  // priced off a pool holding a few cents produces an arbitrarily large figure,
  // and `toFixed` starts returning exponential notation past 1e21, so the cell
  // rendered literally as "$1e+25B". Name it instead of printing it. The index
  // gates these out by pool depth before they reach here; this is the backstop
  // for the one that gets through, and it must not look like a real number.
  if (n >= 1e15) return `over $1,000T`;
  if (n >= 1e12) return `$${(n / 1e12).toFixed(1)}T`;
  if (n >= 1e9) return `$${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  // Below a dollar, two decimals is not enough resolution to be useful and
  // rounds a real value to $0.00, which reads as broken rather than small.
  if (n > 0 && n < 1) return `<$1`;
  // Whole dollars carry no cents: a market cap of $864.00 implies a precision
  // the number does not have.
  return `$${Math.round(n).toLocaleString("en-US")}`;
}

/// Render a price held as "USDC 6dp-units per whole token, scaled by 1e18",
/// which is what the Arc token index stores. Divide by 1e24 for dollars.
///
/// Fixed decimal places do not work across this range. The index carries both
/// tokens priced in dollars and memecoins priced around 1e-9 USD, and any dp
/// wide enough for the second is absurd for the first. So this switches on
/// magnitude: four significant digits BELOW a dollar, and fixed two decimal
/// places at or above one.
///
/// It used to say "four significant digits either way", which is false on the
/// whole-dollar branch: $1.23456 renders $1.23. Caught by a test that asserted
/// behaviour rather than repeating the comment. Two dp is right for a price
/// someone reads as money; the claim was just wrong.
export function formatTokenPrice(priceUsdc6X18: string): string {
  const p = BigInt(priceUsdc6X18);
  if (p === 0n) return "-";

  // 1e24 scale down to dollars, done in fixed point so a sub-cent price does
  // not lose its leading digits to float rounding on the way in.
  const DOLLARS = 10n ** 24n;
  const whole = p / DOLLARS;
  if (whole > 0n) {
    const cents = (p % DOLLARS) / 10n ** 22n; // two dp
    return `$${whole.toLocaleString("en-US")}.${cents.toString().padStart(2, "0")}`;
  }

  // Under a dollar: find the first significant digit and show four from there,
  // so 0.00000000123 reads as $0.000000001230 rather than $0.00.
  let lead = 0;
  let rest = p;
  while (rest < DOLLARS / 10n && lead < 18) {
    rest *= 10n;
    lead++;
  }
  const digits = ((rest * 10_000n) / DOLLARS).toString().padStart(4, "0").slice(0, 4);
  return `$0.${"0".repeat(lead)}${digits}`;
}

/// Every ArgusPortal ever deployed to Arc mainnet, NEWEST FIRST.
///
/// A LIST, and the reason is that a Portal cannot be replaced. It has no owner,
/// no upgrade path and ten immutables with no setters, so shipping a fix means
/// deploying a second Portal beside the first - and the first keeps running,
/// keeps holding its launches' fee lockers, and its tokens keep trading. A
/// single address was therefore never "the Portal"; it was only ever the newest
/// one, and every consumer that read it as the former would drop every earlier
/// launch off the board, off /stats and off its own token page the moment a
/// second Portal went out. Nothing would error. The tokens would just stop
/// existing, which is the failure this file exists to make impossible.
///
/// HARDCODED, not configured, and that is a deliberate reversal of the usual
/// instinct. These addresses are permanent facts about what has been deployed,
/// not deployment settings: a Portal that launched a token is part of this pad's
/// history forever, whatever any environment says. Putting the history in code
/// means an operator cannot drop it by forgetting an env var, and the deploy
/// step for a new Portal is a PREPEND to this array - an edit that adds to the
/// list and cannot silently shorten it.
///
/// It lives in this file rather than in a component for two reasons. Importing
/// it from components/FeeClaimCard.tsx pulled a 28KB "use client" module into
/// the graph of every page that needed only the address. And when a Portal is
/// deployed, the edit should be one line in a constants file rather than a hunt
/// through a fee-claim card.
/// Argus's own token, and the only launch /stats reports a burn for.
///
/// A NAMED ADDRESS RATHER THAN A FLAG, because nothing on chain marks it. The
/// Portal does not know which of its launches belongs to the people who
/// deployed it; every launch is a launch. So the one place this is decided is
/// here, and anything treating a token as "ours" reads it from this constant.
///
/// It is deliberately a single address and not a list. If a second Argus-owned
/// token ever exists this becomes a set and every consumer keeps working, but
/// pretending that day has arrived would put an empty-array branch in three
/// files to serve a case that does not exist.
export const ARGUS_TOKEN: `0x${string}` = "0xeCe5cA8bf9220718E5727754026757512212cb3c";

/// 🔴 PORTAL #7, WHICH IS NOT DEPLOYED, AND EVERY FIELD OF IT IS A PLACEHOLDER.
///
/// The addresses live in `lib/portal7.deploy.json` rather than in this file,
/// because `contracts-ark/tools/abi-bundle.mjs` publishes the same ones and two
/// transcriptions of one deploy output is two answers to one question. That file
/// carries the deploy-day order; this one carries what the site does with it.
///
/// WHAT #7 IS. Portal #6 with USDC payouts for quotes that are not keep-listed:
/// the launch record is still ELEVEN words and word 10 is still the pool's
/// PAIRING quote, so a #7 launch decodes exactly as a #6 one and the board, the
/// token page and the hook's `bonded()` read need no change. What tells them
/// apart is `registry()`, which answers on #7 and reverts on #6 - see
/// lib/portals.ts. The payout asset is NOT in the record, and each page asks for
/// it only where it needs it: the token page reads the tracker's
/// `payoutAsset()`, and the create page asks the registry's `payoutAssetFor`
/// before a launch. The fee card asks neither - a non-null registry is all it
/// needs to know the third bucket exists - and nothing here reads the splitter's
/// `converts()`, which is the other place the chain keeps the same fact.
type Portal7Deploy = {
  launchOnPortal7: boolean;
  portal: string | null;
  deployBlock: number | null;
  registry: string | null;
  forwarder: string | null;
  converter: string | null;
  tokenImpl: string | null;
  splitterImpl: string | null;
  lockerImpl: string | null;
  trackerImpl: string | null;
  launchConfig: string | null;
  hookStore: string | null;
};

/// CAST TO A DECLARED SHAPE, and that is not decoration. A JSON import types
/// every null field as the literal `null`, so without this the file type-checks
/// today and STOPS type-checking on the day an operator fills an address in -
/// which is the one day nobody wants to be reading a compiler error.
export const PORTAL7 = portal7Deploy as Portal7Deploy;

/// An address out of the deploy file, or null when it is still a placeholder.
/// A malformed one THROWS at module load rather than reaching a transaction:
/// a truncated paste is the likeliest way this file goes wrong, and viem would
/// otherwise carry it as far as an `eth_call` against nothing.
function deployAddress(value: string | null, field: string): `0x${string}` | null {
  if (value === null) return null;
  if (!/^0x[0-9a-fA-F]{40}$/.test(value)) {
    throw new Error(`lib/portal7.deploy.json: ${field} is not an address: ${JSON.stringify(value)}`);
  }
  return value as `0x${string}`;
}

export const PORTAL7_ADDRESS = deployAddress(PORTAL7.portal, "portal");
export const PORTAL7_DEPLOY_BLOCK = PORTAL7.deployBlock === null ? null : BigInt(PORTAL7.deployBlock);

/// The registry is validated but NOT exported, and that is deliberate: the
/// create page reads it from the Portal itself (`registry()`), which is also
/// how it knows the Portal is #7 at all. An exported constant would be a second
/// answer to that question, and the one that drifted would still look like an
/// address.
deployAddress(PORTAL7.registry, "registry");

/// 🔴 AN ADDRESS WITHOUT ITS BLOCK IS A SILENT UNDERCOUNT, so the pair is
/// refused rather than half-used. `lib/payouts.ts` walks a creator's lifetime
/// payouts from the Portal's own deploy block, and with no floor for the Portal
/// that launched a token it reports NOTHING - which is the honest answer, but it
/// would arrive as a blank figure on a live launch with no explanation anywhere.
if (PORTAL7_ADDRESS !== null && PORTAL7_DEPLOY_BLOCK === null) {
  throw new Error(
    "lib/portal7.deploy.json names a Portal #7 address with no deployBlock. Bisect it with " +
      "eth_getCode - see PORTAL_DEPLOY_BLOCKS below - and fill it in, or set portal back to null."
  );
}

/// THE SWITCH, AND IT FAILS LOUDLY RATHER THAN FALLING BACK. Flipping
/// `launchOnPortal7` with no address is an operator halfway through deploy day;
/// the quiet reading of it would send every launch to Portal #6 while the
/// release notes said #7.
if (PORTAL7.launchOnPortal7 && PORTAL7_ADDRESS === null) {
  throw new Error(
    "lib/portal7.deploy.json sets launchOnPortal7 with no portal address. Fill the addresses from the " +
      "BROADCAST deploy run first; the switch is the last step, not the first."
  );
}

/// Portal #6, named rather than taken from index 0 of the list below, because
/// this screen's launches went there before #7 existed and must keep going there
/// until the switch is flipped. See {ARGUS_LAUNCH_PORTAL}.
const PORTAL_6: `0x${string}` = "0xA5628A11c412596E1f63b75a2C0284F843C549d6";

const DEPLOYED_PORTALS: readonly `0x${string}`[] = [
  /// NEWEST FIRST, WITH ONE DELIBERATE EXCEPTION: PORTAL #7 IS LAST, and the
  /// note on its own entry below says why. The order decides what the board
  /// shows first; it no longer decides where a launch GOES - see
  /// {ARGUS_LAUNCH_PORTAL}, which names its Portal instead of taking index 0,
  /// so that listing #7 for READING cannot move real money to a Portal nobody
  /// has verified yet.
  ///
  /// 🔴 PORTAL #6 (`ArgusV4Portal6`), THE QUOTE-ALLOWLIST PORTAL. Deployed
  /// 2026-09-10 at block 20,240,260, tx 0xf9eb3ed3. EVERY NEW LAUNCH GOES HERE.
  /// Every deployed byte of its nine contracts was compared against the
  /// reviewed tree and is identical (verify-portal6-bytecode.mjs), and the
  /// deploy script's read-only verify passed against chain.
  ///
  /// The site speaks it off `LAUNCH_STRUCT_WORDS() == 11`: the board, token
  /// pages and profiles read its eleven-word record (lib/portals.ts,
  /// lib/board.ts), and the create page uses its non-payable, approve-then-
  /// launch encoding (lib/quotedLaunch.ts). Its splitter ACCRUES the creator's
  /// quote share, so it is also in DEPLOYED_CLAIM_ONLY_PORTALS below.
  ///
  /// The SAME constant {ARGUS_LAUNCH_PORTAL} falls back to, not a second copy
  /// of the address: reading and launching must name one Portal, or a
  /// correction to one of them leaves the other pointing at the old pad.
  PORTAL_6,
  ///
  /// 🔴 PORTAL #7 (`ArgusV4Portal7`), READ-ONLY, AND DELIBERATELY NOT FIRST.
  /// Deployed 2026-09-11 at block 20,395,275 - BISECTED with eth_getCode (no
  /// code at 20,395,274), not read off the deploy log. It is in this list only
  /// once its address is filled in, and being here means its launches are READ:
  /// the board, token pages and the fee card. That is what the owner's own
  /// verification launches need before the switch.
  ///
  /// 🔴 IT IS NOT AT THE HEAD BECAUSE ITS `launch()` IS NOT #6's. #7 appends a
  /// fourteenth field, `expectConvert`, and appending it MOVED THE SELECTOR -
  /// #6's 0x67e33d78 is not #7's. {ARGUS_LAUNCH_PORTAL} already names its
  /// Portal rather than taking index 0, so the head of this list does not by
  /// itself send a launch anywhere; keeping #6 there means the list's head and
  /// the launch target cannot come to disagree, and a future reader who does
  /// reach for index 0 finds the Portal whose encoding the create page sends.
  /// Reading is earned the day it deploys; launching is earned by
  /// `launchOnPortal7` in lib/portal7.deploy.json, and by nothing else.
  ...(PORTAL7_ADDRESS ? [PORTAL7_ADDRESS] : []),
  ///
  /// 🔴 PORTAL #5, THE SETTABLE-POINTER PORTAL. Deployed 2026-09-10 at block
  /// 20,081,606, tx 0xf4276c97. Every new launch went here until Portal #6.
  ///
  /// WHAT IS NEW, AND IT IS THE FIRST PRIVILEGED ROLE THIS LINE HAS EVER HAD.
  /// Three of its pointers can be changed after deploy: `hookStore`,
  /// `splitterImpl` and `lockerImpl`. `tokenImpl` cannot; it is immutable, so
  /// the settable set is three and not four. A change is queued on chain, is
  /// visible as a `PointerQueued` event the moment it is queued, and CANNOT
  /// execute for four hours. Verified against the deployed contract rather
  /// than the source: `admin()` is 0xf5A088fd (a 2-of-3 Safe, v1.4.1) and
  /// `timelockDelay()` is 0x3840, which is 14,400 seconds.
  ///
  /// 🔴 IT CANNOT REACH A TOKEN THAT HAS ALREADY LAUNCHED, and that is the
  /// sentence the docs page turns on. All three pointers are read once, inside
  /// `launch()`. What a launched token holds afterwards are DEPLOYED addresses:
  /// its hook is a CREATE2 contract and its splitter and locker are EIP-1167
  /// clones with the implementation baked into their own runtime. A pointer
  /// moved next month reaches next month's launches and cannot follow an old
  /// one. The only forward-looking reader of the current `splitterImpl` is
  /// `predictSplitter`, which exists to answer "where WILL a launch land" for
  /// the salt miner.
  ///
  /// THE DELAY IS A ONE-WAY RATCHET. `raiseTimelockDelay` refuses anything not
  /// strictly greater and there is no lowering function anywhere in the
  /// contract, so four hours is the LOWEST it can ever be for the life of this
  /// Portal. It can go up to thirty days at any time. Chosen low deliberately
  /// while the implementations are still moving.
  ///
  /// The other permanent values, read back off chain: treasuryBps 1000 (10%),
  /// devBuyMaxBps 10000 - which is NO CAP, not a 10000bps cap: the guard
  /// becomes `tokensOut > supply` and is unreachable, so a creator may take
  /// their whole supply inside the launch transaction. Reviewed and chosen.
  /// DEV_BUY_MAX_TICK_MOVE at 4.00x of price travel is what actually bounds it.
  "0x07a688a001f416cC433c68Ff56Aa26bC5131Cc6E",
  ///
  /// 🔴 THE BONDED v4 HOOKED PORTAL, deployed 2026-09-07 at block
  /// 19,690,658, tx 0x1cedd8c2. Every new launch goes here.
  ///
  /// WHAT IS NEW, AND IT IS NOT A NEWER BUILD OF THE ONE BELOW. This Portal
  /// records a BOND MILESTONE per launch - `tickBond`, word 9 of `launches` -
  /// and its hook latches a `bonded` flag inside `afterSwap` the moment the
  /// price crosses it. There is NO `bond()` and no `bondable()` on this
  /// Portal: keeping them alongside the latch measured 25,044 bytes against
  /// an EIP-170 limit of 24,576, because the hook's creation code is spliced
  /// into the Portal's own runtime byte for byte. So the milestone is reached
  /// in the SAME TRANSACTION as the swap that crosses it, by the hook, and
  /// there is no crank for a keeper to miss.
  ///
  /// INTEGRATORS READ THE HOOK, NOT THE PORTAL: `bonded()`, `bondTick()` and
  /// `bondBound()` are public getters on the launch's hook address.
  ///
  /// 🔴 ITS `launches` RETURNS TEN WORDS AND SO DOES THE LEGACY SHAPE, which
  /// is why `LAUNCH_STRUCT_WORDS()` exists and why `lib/portals.ts` asks for
  /// it rather than inferring the shape. The two returns differ only in their
  /// TYPES, so BOTH decoders succeed against EITHER record and hand back
  /// plausible garbage - a `locker` read out of `tickBond`'s slot. A wrong
  /// answer here does not throw, it renders.
  ///
  /// Verified on chain before this line was written: `LAUNCH_STRUCT_WORDS()`
  /// answers 10, `treasury()` is 0x934DEA9A at 1000 bps, and `tokenCount()`
  /// was 0 at that moment. It is not any more - the count moves with every
  /// launch, so it is recorded here as the state at wiring time and nothing
  /// reads it from this comment.
  "0xa36c443A797771Df82533B8B4A86F0AFfd970862",
  ///
  /// 🔴 THE v4 HOOKED PORTAL, deployed 2026-09-07 at block 19,663,707.
  /// Every new launch goes here. It is a DIFFERENT PRODUCT from the three
  /// below, not a newer build of them: `launch` takes FOUR arguments rather
  /// than three, the fourth being a hook salt that has to be mined, and its
  /// params are FLAT, with a FOUR-way allocation instead of a nested
  /// `TaxConfig`. A screen that sends the old shape here does not misprice a
  /// launch, it fails to encode one.
  ///
  /// 🔴 THE THIRD PORTAL DEPLOYED THIS DAY, and the two before it are
  /// abandoned with `tokenCount() == 0`: `0x056B278e` charged one tax rate on
  /// both sides, and `0xfA6d6aB9` capped the creator's tax at 9%. Each change
  /// is a HOOK change, and the hook's creation code is frozen into the
  /// Portal's runtime, so neither could be amended in place.
  /// `0x056B278e`. That one charged ONE rate on both sides of a trade; this
  /// one has separate buy and sell legs, which is a hook change and therefore
  /// a new Portal - the hook's creation code is frozen into the Portal's own
  /// runtime and cannot be replaced. Nothing was ever launched on `0x056B278e`
  /// (`tokenCount() == 0`), so it is abandoned rather than supported.
  ///
  /// The older Portals stay in the list because reading is what the list is
  /// for: the tokens they launched are still live and still need their pages.
  "0x7A17Ab0106C46C0be30623F3EB7F299CC0058338",
  ///
  /// Deployed 2026-09-04 at block 19,056,397, carrying the fixes from the
  /// audit of the same week: the crank's return-data griefing, the empty-pool
  /// seed theft in the deploy script, the stranded-dividend recovery, the
  /// held-bank flush, all four implementations locked, and the locker's
  /// creator taken from the config instead of from msg.sender.
  "0xBed9880A0ba12722ba4b8791c0B6F8c74338246C",
  /// The first, launched ARGUS at 0xeCe5cA8bf9220718E5727754026757512212cb3c.
  /// It stays here forever. The Portal is immutable with no owner and ARGUS's
  /// token, locker and processor are clones pointing at it, so there is nothing
  /// to migrate and no way to migrate it - the token keeps trading, keeps
  /// earning, and keeps every defect that shipped with it.
  "0x0F1C7Cb26D6cD36BD4189E41947658b39437587A",
];

/// The env override REPLACES the list rather than adding to it, and exists for
/// forks and testnets where none of the addresses above are deployed. Replace
/// rather than union so that the value of the variable is the whole answer: a
/// union would quietly promote whatever an environment happened to hold into the
/// set of Portals the site trusts, and nobody reading the deploy line could
/// predict the result. The singular `..._PORTAL` is the older spelling of the
/// same thing and still means exactly what it used to - one Portal, and only
/// that one.
///
/// FOUR NAMES READ, TWO OF THEM DEAD, and the dead pair is kept on purpose. The
/// ARK_ spellings are what this variable was called before the rebrand, and they
/// are set NOWHERE - not on the deployed service, not in any .env.local here -
/// so dropping them would break nothing that exists today. They stay because the
/// failure they would cause is silent and expensive: a fork or a testnet still
/// exporting ARK_PORTALS would not error, it would fall through to
/// DEPLOYED_PORTALS and serve Arc mainnet's Portals under a configuration that
/// was meant to replace them. Reading both costs one `||`.
///
/// NEXT_PUBLIC_ is required: Next inlines only those, and without the prefix the
/// value reads as `undefined` in the browser and every page silently decides the
/// Portal is unconfigured.
const configured = (
  process.env.NEXT_PUBLIC_ARGUS_PORTALS ||
  process.env.NEXT_PUBLIC_ARGUS_PORTAL ||
  process.env.NEXT_PUBLIC_ARK_PORTALS ||
  process.env.NEXT_PUBLIC_ARK_PORTAL ||
  ""
)
  .split(",")
  .map((s) => s.trim())
  .filter((s) => /^0x[0-9a-fA-F]{40}$/.test(s));

/// Deduped case-insensitively, because an address is the same address in any
/// case and asking one Portal twice would double every read it costs.
export const ARGUS_PORTALS: readonly `0x${string}`[] = (() => {
  const source = configured.length > 0 ? configured : [...DEPLOYED_PORTALS];
  const seen = new Set<string>();
  return source.filter((a) => {
    const k = a.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  }) as `0x${string}`[];
})();

/// An empty list is a CONFIGURATION ERROR, and it fails here, at module load,
/// rather than downstream. `ARGUS_LAUNCH_PORTAL` below is typed as an address and
/// `tsconfig` does not run with `noUncheckedIndexedAccess`, so an empty array
/// would hand every consumer a confidently-typed `undefined`: the launch screen
/// would call `getCode({address: undefined})`, land in its own catch, and tell
/// the operator the RPC is unreachable while the real fault is that there is no
/// Portal at all - and the launch button one screen down would build a
/// transaction to nowhere. The slip that produces this is a specific and likely
/// one: prepending a new Portal by REPLACING the array's contents rather than
/// adding to them. Throwing turns that into a build that does not start, which
/// is the cheapest moment for it to be found.
if (ARGUS_PORTALS.length === 0) {
  throw new Error(
    "ARGUS_PORTALS is empty: there is no Portal to read from or launch through. " +
      "Check DEPLOYED_PORTALS in lib/arc.ts and NEXT_PUBLIC_ARGUS_PORTALS."
  );
}

/// The block each Portal's own code first existed at, lowercased address to
/// block number.
///
/// 🔴 A FLOOR FOR A LOG WALK, AND THAT IS ITS ONLY JOB. Every locker,
/// splitter and tracker on this pad is a CLONE deployed by a Portal, so none of
/// them - and none of their events - can predate the Portal that made them.
/// `lib/payouts.ts` sums a creator's lifetime payouts out of `eth_getLogs`, Arc
/// caps a request at 10,000 blocks, and a walk that starts too late silently
/// returns a SMALLER total rather than an error. That is not hypothetical: a
/// scan of the last two pages of $LOCK's splitter returns 2 payments worth
/// $14.81, and the full walk from its deployment returns 12 worth $197.80.
///
/// MEASURED, NOT TRANSCRIBED. Each of these was found by bisecting
/// `eth_getCode` over the address on 2026-09-08 against rpc.arc-scan.org. The
/// prose comments above give 19,663,707 for `0x7A17Ab01`; the chain says
/// 19,674,154, and the chain is the authority. A value that is too LATE here
/// undercounts somebody's money in silence, so if one of these is ever edited it
/// must be re-bisected rather than read off a deploy log.
///
/// An address missing from this map is not an error - `lib/payouts.ts` bisects
/// for the clone's own deployment and falls back to this floor only when the
/// endpoint will not answer a historical `eth_getCode`. With neither, it reports
/// the total as unknown rather than as a smaller number.
export const PORTAL_DEPLOY_BLOCKS: Readonly<Record<string, bigint>> = {
  // Portal #7, and ONLY once `lib/portal7.deploy.json` carries both its address
  // and its block. BISECT it - the paragraph above is why, and it is the one
  // field of that file whose wrong value produces a smaller number rather than
  // an error.
  ...(PORTAL7_ADDRESS !== null && PORTAL7_DEPLOY_BLOCK !== null
    ? {[PORTAL7_ADDRESS.toLowerCase()]: PORTAL7_DEPLOY_BLOCK}
    : {}),
  // Portal #6. BISECTED on 2026-09-10 against rpc.arc-scan.org: no code at
  // 20,240,259 and 22,023 bytes at 20,240,260, the Portal's compiled size.
  "0xa5628a11c412596e1f63b75a2c0284f843c549d6": 20_240_260n,
  // Portal #5. BISECTED on 2026-09-10 against rpc.arc-scan.org, not read off
  // the deploy log, per the paragraph above. The two agree: the log says the
  // Portal was created in block 20,081,606 and the bisection puts its first
  // code there too, at 20,652 bytes, which is the Portal's compiled size.
  "0x07a688a001f416cc433c68ff56aa26bc5131cc6e": 20_081_606n,
  "0xa36c443a797771df82533b8b4a86f0affd970862": 19_690_658n,
  "0x7a17ab0106c46c0be30623f3eb7f299cc0058338": 19_674_154n,
  "0xbed9880a0ba12722ba4b8791c0b6f8c74338246c": 19_056_397n,
  "0x0f1c7cb26d6cd36bd4189e41947658b39437587a": 18_817_867n,
};

/// The Portals whose splitter CREDITS the creator's quote share instead of
/// sending it - "claim-only". Lowercased addresses, and Portals #5 and #6,
/// both measured.
///
/// 🔴 WHAT A BALANCE IN `claimableQuote6` MEANS DEPENDS ON WHICH
/// BUILD WROTE IT, AND NOTHING ON CHAIN SAYS WHICH. On the deployed splitter
/// the creator's share is a push - `_pushQuote(creator, ...)` - so a balance
/// there is money a transfer FAILED to deliver. On the claim-only build that
/// call site is `_accrueQuote(creator, ...)`, which sends nothing and credits
/// the same mapping on every crank, so a balance there is the ordinary healthy
/// state. Same mapping, same ABI, opposite news.
///
/// WHY A LIST OF PORTALS AND NOT A READ. The splitter is a
/// `Clones.cloneDeterministic` off `ArgusV4HookedPortal.splitterImpl`, which is
/// `immutable` with no setter and no upgrade path, so a new splitter build can
/// only reach chain as a NEW PORTAL - which partitions the two behaviours by
/// Portal address exactly, and `resolveLaunch` already returns which Portal
/// answered. The claim-only diff adds one event and one private function and
/// NO public getter, so there is no version marker to read: the two builds are
/// identical across the whole ABI. Until one exists, this list is the only
/// place that knowledge can live.
///
/// 🔴 EMPTY IS A MEASUREMENT, NOT A PLACEHOLDER, AND THE MERGE
/// DID NOT CHANGE IT. `contracts-ark/CREATOR_CLAIM_ONLY.md` opens with
/// "Nothing was broadcast, deployed, or signed", and the only
/// `ArgusV4HookedSplitter` implementation on chain -
/// `0xa5846F00C180c04Ad5f135b67F703a6f3eB318C3`, in `DEPLOYED.md` - was
/// deployed 2026-09-07, two days BEFORE the claim-only change merged. So every
/// Portal in `DEPLOYED_PORTALS` clones the PUSH build, and every creator
/// balance this site can read today really is a failed delivery.
///
/// WHICH MEANS THE COPY THIS LIST SELECTS IS CURRENTLY UNREACHABLE, DELIBERATELY.
/// The source having merged is not the same fact as the chain having changed,
/// and this front end reads the chain. Shipping the sentence now is
/// pre-positioning, not a fix applied to a live defect.
///
/// Add the new address here in the same commit that adds it to
/// `DEPLOYED_PORTALS`, and not before - naming it early tells creators on live
/// launches that stranded money is normal, which is the same false alarm this
/// change exists to remove, pointed the other way.
const DEPLOYED_CLAIM_ONLY_PORTALS: readonly string[] = [
  // Portal #7, once it is deployed. ArgusV4HookedSplitter7 is a copy of #6's
  // splitter and accrues the creator's share the same way, so a balance in
  // `claimableQuote6` there is the ordinary healthy state and not a failed
  // delivery. Its THIRD bucket, `claimableUsdc6`, is accrued for the creator on
  // exactly the same terms - see {LockerView.parkedCreatorUsdc6}.
  ...(PORTAL7_ADDRESS !== null ? [PORTAL7_ADDRESS.toLowerCase()] : []),
  // Portal #6: ArgusV4HookedSplitter6 accrues the creator's quote share and
  // delivers it through claim(address creator), which anyone may call.
  "0xa5628a11c412596e1f63b75a2c0284f843c549d6",
  // Portal #5: MEASURED on chain 2026-09-11, not assumed. Its splitterImpl
  // 0x05e9a405 carries claim(address) and not claim(), and its one launch
  // (SEND) had 13.77 USDC credited to its creator and undelivered. It pays the
  // claim in native USDC where #6 pays the quote as an ERC-20. Portals #3 and
  // #4 carry claim() only and had no credited creator across 23 launches:
  // they are push builds and stay off this list.
  "0x07a688a001f416cc433c68ff56aa26bc5131cc6e",
];

/// Replaces the list, never unions with it - same rule and same reason as
/// `NEXT_PUBLIC_ARGUS_PORTALS` above.
const configuredClaimOnly = (process.env.NEXT_PUBLIC_ARGUS_CLAIM_ONLY_PORTALS || "")
  .split(",")
  .map((s) => s.trim())
  .filter((s) => /^0x[0-9a-fA-F]{40}$/.test(s));

export const CLAIM_ONLY_PORTALS: ReadonlySet<string> = new Set(
  (configuredClaimOnly.length > 0 ? configuredClaimOnly : DEPLOYED_CLAIM_ONLY_PORTALS).map((a) =>
    a.toLowerCase()
  )
);

/// Whether a launch found on `portal` pays its creator by accrual rather than
/// by push.
///
/// FALSE IS THE SAFE ANSWER and it is what an unknown Portal gets. A launch on
/// a Portal nobody listed keeps the failure copy, which is what every Portal on
/// chain today actually does; the opposite default would apply the healthy
/// reading to a genuinely stranded balance.
export function portalIsClaimOnly(portal: string | null | undefined): boolean {
  return portal ? CLAIM_ONLY_PORTALS.has(portal.toLowerCase()) : false;
}

/// The one Portal a NEW launch goes through.
///
/// A SEPARATE EXPORT rather than `ARGUS_PORTALS[0]` at each call site, and the
/// separation is the whole point. Launching must target exactly one Portal and
/// must never iterate; reading must iterate and must never pick one. Written as
/// an index into a shared list, a caller that reordered or filtered that list
/// for its own reasons would move where real money is sent, and the transaction
/// would still build and still succeed - into the wrong pad. Named once here,
/// the two questions cannot be confused for each other.
///
/// 🔴 IT IS NAMED, NOT TAKEN FROM INDEX 0, AND THAT CHANGED WITH PORTAL #7.
/// The list above is ordered newest-first for READING, and #7 is prepended to
/// it the moment its address is filled in - which must NOT move where launches
/// go, because reading a Portal and sending real money to it are earned at
/// different moments. A deployed Portal is readable immediately; it becomes the
/// launch target only after somebody has verified it on chain and flipped
/// `launchOnPortal7` in lib/portal7.deploy.json. Written as an index, filling in
/// an address would have done both at once, silently.
///
/// THE ENV OVERRIDE STILL TAKES INDEX 0, and deliberately: a fork or a testnet
/// sets NEXT_PUBLIC_ARGUS_PORTALS to its own deployments, where neither the
/// hardcoded #6 address nor a #7 placeholder means anything, and launching must
/// go where that environment points.
///
/// WHICH ENCODING A LAUNCH TAKES IS NOT READ FROM HERE. The create page asks
/// the Portal itself (`registry()`), so a switch flipped against an address
/// that is not #7 cannot send #7's calldata: the page refuses instead.
export const ARGUS_LAUNCH_PORTAL: `0x${string}` =
  configured.length > 0 ? ARGUS_PORTALS[0] : PORTAL7.launchOnPortal7 && PORTAL7_ADDRESS ? PORTAL7_ADDRESS : PORTAL_6;
