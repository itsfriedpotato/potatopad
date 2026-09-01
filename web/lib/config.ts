import { defineChain, type Address, type Chain } from "viem";
import { baseSepolia, hardhat } from "wagmi/chains";
import { chainIconBackground, chainIconUrl } from "@/lib/chainIcons";
import { SITE_NAME } from "@/lib/siteBrand";

/** Canonical public origin. Also the website a coin gets when its creator leaves
 *  the field blank, so explorers reading the launch metadata link somewhere real
 *  instead of showing nothing.
 *
 *  Declared HERE, at the top, and not beside the other URL helpers at the foot
 *  of the file. The venue table below is a module-scope object literal, so it is
 *  evaluated the moment this module is imported, and it reads SITE_URL for the
 *  brand each venue presents under. Left at the bottom, that read lands in the
 *  temporal dead zone and every import of this file throws. */
export const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://potato.fm";

/**
 * Robinhood Chain mainnet (Arbitrum Orbit L2, chainId 4663). Not in wagmi/chains
 * yet, so defined here. Uses the PUBLIC RPC for client reads — never embed a
 * private Alchemy key in the browser bundle.
 */
export const robinhoodChain = defineChain({
  id: 4663,
  name: "Robinhood Chain",
  // Logo for RainbowKit's network switcher. Without these the modal renders a
  // blank swatch beside each name, which is unreadable once there is more than
  // one chain to pick from. See lib/chainIcons.ts.
  iconUrl: chainIconUrl(4663),
  iconBackground: chainIconBackground(4663),
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: ["https://rpc.mainnet.chain.robinhood.com"] } },
  blockExplorers: {
    default: { name: "Robinscan", url: "https://robinhoodchain.blockscout.com" },
  },
  contracts: {
    // Canonical Multicall3, verified live on Robinhood via eth_getCode. Lets
    // wagmi/viem batch the Discover slot0 fan-out (~39 pool reads per visitor)
    // into ONE eth_call (multicall3.aggregate3) instead of 39, which is the
    // single biggest cut to burst RPC volume — bigger than adding nodes.
    multicall3: { address: "0xcA11bde05977b3631167028862bE2a173976CA11" },
  },
});

/**
 * Arc testnet (Circle's stablechain, chainId 5042002). Not in wagmi/chains, so
 * defined here.
 *
 * THE GAS TOKEN IS USDC, NOT ETH. Native USDC has 18 decimals, so every
 * msg.value / formatEther / wei calculation behaves exactly as on an ETH chain
 * and no decimal conversion is needed anywhere. What DOES change is the price:
 * the quote asset is worth $1, not whatever ETH costs, which is why ChainConfig
 * carries a `quoteUsd` mode (see below) instead of assuming an ETH oracle.
 *
 * Arc also exposes USDC through an ERC-20 view at 0x3600…0000 with SIX decimals.
 * That is the SAME asset through a different interface, not a second token. The
 * pad, the pools and this frontend all work exclusively in the 18-decimal native
 * or wrapped form; never mix the 6-decimal view into pricing or accounting.
 *
 * Arc MAINNET does not exist yet (Circle targets summer 2026). When it ships,
 * add an `arcChain` entry beside this one and a CHAINS entry below.
 */
export const arcTestnetChain = defineChain({
  id: 5042002,
  name: "Arc Testnet",
  iconUrl: chainIconUrl(5042002),
  iconBackground: chainIconBackground(5042002),
  nativeCurrency: { name: "USDC", symbol: "USDC", decimals: 18 },
  // Overridable so the Arc deploy can be rehearsed against a local node wearing
  // Arc's chain id (see the arcLocal network in contracts/hardhat.config.ts).
  rpcUrls: {
    default: {
      http: [process.env.NEXT_PUBLIC_ARC_RPC_URL || "https://rpc.testnet.arc.io"],
    },
  },
  blockExplorers: {
    default: { name: "Arcscan", url: "https://testnet.arcscan.app" },
  },
  contracts: {
    // Canonical Multicall3, verified live on Arc testnet via eth_getCode. Same
    // batching win as on Robinhood: the Discover slot0 fan-out collapses into a
    // single eth_call instead of one per pool.
    multicall3: { address: "0xcA11bde05977b3631167028862bE2a173976CA11" },
  },
  testnet: true,
});

/**
 * Arc MAINNET — pre-wired, INERT until Circle publishes it.
 *
 * Circle targets summer 2026. Everything about it is env-driven because the two
 * facts we do not have are its chain id and its RPC; the rest of the plumbing
 * (proxy pool, feed, pricing, switcher, badge) already works the moment those
 * land, because every one of those systems is keyed off the CHAINS entry below.
 *
 * Uniswap: expect an OFFICIAL Uniswap V3 deployment at chain-specific (non
 * canonical) addresses, arriving through the UAC governance process — that is
 * how it landed on the other stablecoin-gas chain, Stable
 * (https://docs.stable.xyz/en/reference/dexes). Our pads are V3 contracts, so
 * that deployment is directly usable; drop its factory/NPM/router/quoter into
 * the env vars below and no code changes at all.
 *
 * If Uniswap ships only v4 on Arc, the pads cannot target it (v4's singleton
 * PoolManager is a different architecture), and we deploy our own V3 the same
 * way we did for testnet — contracts/scripts/deploy-univ3.ts.
 *
 * To activate: set NEXT_PUBLIC_ARC_MAINNET_CHAIN_ID and NEXT_PUBLIC_ARC_MAINNET_RPC_URL.
 * Until then this is `undefined` and Arc mainnet simply does not exist in the app.
 */
const ARC_MAINNET_CHAIN_ID = Number(process.env.NEXT_PUBLIC_ARC_MAINNET_CHAIN_ID) || 0;

export const arcChain = ARC_MAINNET_CHAIN_ID
  ? defineChain({
      id: ARC_MAINNET_CHAIN_ID,
      name: "Arc",
      iconUrl: chainIconUrl(5042002), // same Arc mark as testnet
      iconBackground: chainIconBackground(5042002),
      nativeCurrency: { name: "USDC", symbol: "USDC", decimals: 18 },
      rpcUrls: {
        default: { http: [process.env.NEXT_PUBLIC_ARC_MAINNET_RPC_URL as string] },
      },
      blockExplorers: {
        default: {
          name: "Arcscan",
          url: process.env.NEXT_PUBLIC_ARC_MAINNET_EXPLORER || "https://arcscan.app",
        },
      },
      contracts: {
        // Canonical on both Robinhood and Arc testnet; verify with eth_getCode
        // before trusting it on mainnet.
        multicall3: { address: "0xcA11bde05977b3631167028862bE2a173976CA11" },
      },
    })
  : undefined;

export const ZERO_ADDRESS =
  "0x0000000000000000000000000000000000000000" as Address;

/**
 * Wallets allowed to manage site-wide operator content (token narratives shown on
 * the Trending Now cards) from the /admin page. The ONLY entry is the treasury
 * wallet 0xd3358b1F39A6a71911c6e33717D185F99d43e80d. Stored lowercased so lookups
 * are a plain membership test. This is deliberately separate from the feedback
 * board's ADMIN_ADDRESS (lib/feedback/types.ts): the two roles need not be the
 * same wallet, so they stay independent.
 */
export const ADMIN_ADDRESSES: ReadonlySet<string> = new Set([
  "0xd3358b1f39a6a71911c6e33717d185f99d43e80d", // treasury wallet
]);

/** True only for an allowlisted admin wallet. False for undefined / any other wallet. */
export function isAdmin(address?: string): boolean {
  return !!address && ADMIN_ADDRESSES.has(address.toLowerCase());
}

/**
 * Tokens shown as Migrated even though their on-chain `bonded` latch is false.
 *
 * bond() must be called WHILE price sits above the bond tick; the chain keeps
 * no memory of past crossings. Blue Chip crossed 100% before the bond keeper
 * existed, nobody latched it during the window, and price retraced, so the
 * flag can't be set until price returns. It DID break the line, and the
 * missed latch was our tooling gap, so it displays as Migrated. The bond keeper
 * (scripts/bond-keeper.mjs) is meant to latch crossings within seconds, but only
 * while it is actually running and quick enough; a missed window (keeper down or
 * slow) lets price retrace and lands the token here by hand. This should be
 * automated with a sticky "ever-crossed" flag so the list stops growing manually.
 */
export const MIGRATED_OVERRIDES: ReadonlySet<string> = new Set([
  "0x0f4144954467ef961c0244ab4ab9e41f8d38a4f3", // Blue Chip $BLUECHIP
  "0xda54d66721d4190d6bfa2931e33e578458f0608a", // egg prices will soar $egg
  "0x1d0a632cf332256ff26537b4d9583c74b4266896", // Give to the Poor $POOR
  "0x1e4d3243a287edb687a4cbf2a1223da54e8c835f", // CHIP $CHIP
]);

/**
 * Whether a curve token should render as Migrated.
 *
 * True if ANY of: the on-chain `bonded` latch is set; the token is in the durable
 * sticky "ever-crossed" set (`dbMigrated`, fetched once from /api/migrated — see
 * lib/migrated/useMigratedTokens); or the hand-curated MIGRATED_OVERRIDES fallback.
 *
 * The `dbMigrated` set is the AUTO + STICKY-FOREVER + RETROACTIVE source: a token
 * that has EVER crossed its bond tick is recorded there permanently by the
 * bond-cron sweep, so it shows Migrated even after price retraces and even though
 * bond() can never be latched. MIGRATED_OVERRIDES stays as the Supabase-down
 * fallback seed so the badge still works when the DB set is empty/unavailable.
 */
export function isMigrated(
  token: string,
  onchainBonded: boolean,
  dbMigrated?: ReadonlySet<string>,
): boolean {
  const key = token.toLowerCase();
  return onchainBonded || (dbMigrated?.has(key) ?? false) || MIGRATED_OVERRIDES.has(key);
}

/**
 * Social links added AFTER launch. Launch metadata is immutable on-chain, so
 * communities that spin up socials later (CHIP predates its own X/Telegram)
 * can only get them surfaced via this display-time merge. Overrides win over
 * the on-chain value for the fields they set; unset fields fall through.
 */
export const SOCIAL_OVERRIDES: Record<
  string,
  { website?: string; twitter?: string; telegram?: string }
> = {
  // CHIP - the original pad's test token
  "0x1e4d3243a287edb687a4cbf2a1223da54e8c835f": {
    twitter: "https://x.com/chip_potatopad",
    telegram: "https://telegram.me/Chipcto_rh",
  },
  // 0x7a70 - the vanity-prefix curve launch. Its launch metadata pointed at
  // potato.fm and a single X post rather than the project's own accounts.
  // http://0x7a70.wiki/ 308-redirects to https, so the https form is stored.
  "0x7a701d2ca3274fa1a3bed634d5e9fcd8e041693f": {
    website: "https://0x7a70.wiki/",
    twitter: "https://x.com/0x7a70",
    telegram: "https://t.me/tg0x7a70",
  },
};

/**
 * Curated one-line descriptions for tokens that have no creator-set on-chain/db
 * description. These are DISPLAY fallbacks only: a real description saved by the
 * creator always wins (see getTokenDescriptionOverride's callers). Keys MUST be
 * lowercase — always look up by `token.toLowerCase()`.
 */
export const TOKEN_DESCRIPTION_OVERRIDES: Record<string, string> = {
  "0x1e4d3243a287edb687a4cbf2a1223da54e8c835f": "first token on the launchpad",   // CHIP
  "0x309de839225091181f4d12b18828488f9c33a234": "reward holders with ETH",        // HODL
  "0x9241589b1cff5440298c64ecffeb142b3dd2cba7": "put the fries on the bag",        // FRIES
  "0xebffb3843d3eb2e63225d56061637e7d1881c946": "Potato's alt",                    // CATITO
  "0x0f4144954467ef961c0244ab4ab9e41f8d38a4f3": "is it a chip or a blue chip",     // BLUECHIP
  "0x7a701d2ca3274fa1a3bed634d5e9fcd8e041693f": "enter the potato patch.",         // 0x7a70
};

/** Curated fallback description for a token, or "" when there is none. */
export function getTokenDescriptionOverride(token: string): string {
  return TOKEN_DESCRIPTION_OVERRIDES[token.toLowerCase()] ?? "";
}

function envAddress(value: string | undefined): Address {
  return value && /^0x[0-9a-fA-F]{40}$/.test(value)
    ? (value as Address)
    : ZERO_ADDRESS;
}

/**
 * Like {envAddress} but yields `undefined` rather than the zero address, for
 * OPTIONAL config where "unset" must stay distinguishable from "set to zero" —
 * an unset `swapRouter` disables in-app trading, whereas a zero address would
 * be treated as a real contract and every swap would revert.
 */
function envAddressOpt(value: string | undefined): Address | undefined {
  const a = envAddress(value);
  return a === ZERO_ADDRESS ? undefined : a;
}

/** Whether a pad is the bonding-curve launcher or the direct-to-Uniswap one. */
export type PadKind = "curve" | "direct";

/**
 * Which AMM a pool lives on.
 *
 *   "univ3"      — Uniswap V3, and any fork that is ABI-identical to it.
 *   "slipstream" — up.'s concentrated-liquidity engine (Velodrome's Slipstream).
 *
 * This is NOT a cosmetic label. The two venues disagree about the shape of
 * `slot0` (7 fields vs 6), the shape of `ticks` (8 vs 10), whether a pool is
 * keyed by fee or by tick spacing, and which router struct a swap takes. Any
 * code that touches a pool, a quote, or a position has to branch on it, which is
 * why it rides on the PAD rather than on the chain: both venues are live on
 * Robinhood at the same time, so chain id cannot tell them apart.
 */
export type Dex = "univ3" | "slipstream";

/** Everything venue-specific about one AMM deployment on one chain. */
export interface VenueConfig {
  dex: Dex;
  /** Human label for the venue, e.g. "Uniswap V3" or "up." */
  label: string;
  /**
   * The pool's third identity field: a FEE TIER (uint24, hundredths of a bip) on
   * Uniswap, a TICK SPACING (int24) on Slipstream. Both are 3 bytes and both sit
   * in the same slot of a multi-hop path, which is exactly why conflating them is
   * so easy and so costly: 10000 means 1% on Uniswap, and 2000 means 1% on up.
   * while 200 there means 0.3%.
   */
  poolKey: number;
  /** Pool factory. Needed to resolve a token's pool address without an indexer. */
  factory?: Address;
  /** ERC-721 position manager, for LP reads and mints. */
  positionManager?: Address;
  /** Router for in-app buy/sell. Omit to disable in-app trading on this venue. */
  swapRouter?: Address;
  /** Quoter for buy/sell estimates. Omit to disable in-app quotes on this venue. */
  quoter?: Address;
  /**
   * OUR fee-taking router for BUYS, if this venue has one (see HigherFeeRouter).
   *
   * Present only where the venue's own router cannot take the fee we want. up.'s
   * `unwrapWETH9WithFee`/`sweepTokenWithFee` hard-cap at 1% and, on a buy, would
   * take the fee in the launched token rather than ETH, so higher.fm routes buys
   * through its own thin contract instead. The swap still executes against up.'s
   * pool; only the input is trimmed first.
   *
   * Unset means buys go straight to the venue router with no fee, which is the
   * Uniswap path's behavior and must stay that way.
   */
  buyFeeRouter?: Address;
  /**
   * Uniswap's router is SwapRouter02, whose `exactInputSingle` struct carries NO
   * deadline (the frontend wraps it in `multicall(deadline, [...])` so a signed
   * swap cannot be held in the mempool and executed later). up. ships the ORIGINAL
   * SwapRouter, which takes `deadline` inside the struct and needs no wrapper.
   * True means "deadline lives in the struct".
   */
  routerHasDeadline: boolean;
  /** GeckoTerminal dex id, for filtering charts to this venue. */
  geckoTerminalDex?: string;
  /** External trade link for a token on this venue, or undefined to hide it. */
  tradeUrl?: (token: string) => string;
  /**
   * The PRODUCT a launch on this venue belongs to. The Uniswap pad is ARGUS
   * (formerly potato.fm); the up. pad is higher.fm. They are separate brands sharing one codebase, one
   * chain and one deployment, so this cannot be a build-time constant — a single
   * page can list tokens from both and each has to name its own home.
   *
   * Anything user-facing that would otherwise hardcode a pad's name and can
   * render an up. token must read this instead.
   */
  brand: BrandConfig;
}

/** The product identity a launch presents under. */
export interface BrandConfig {
  /** Display name, e.g. "ARGUS" or "higher.fm". */
  name: string;
  /** Canonical origin, and the fallback website stamped on a launch whose
   *  creator leaves the field blank. */
  url: string;
}

/** A single pad deployment: its address, the block to scan logs from, and kind. */
export interface PadDeployment {
  address: Address;
  startBlock: bigint;
  /** Optional last block to index. Legacy pads are capped at the repoint block so
   *  their EXISTING tokens still render, but post-repoint launches on a superseded
   *  (blacklist-less) pad don't surface. Omit = scan to latest. */
  endBlock?: bigint;
  /** Defaults to "direct" when omitted (e.g. legacy pad literals). */
  kind?: PadKind;
  /**
   * The AMM this pad launches into. Defaults to "univ3" when omitted, which is
   * correct for every pad deployed before up. existed — that default is what
   * keeps all ten legacy pads resolving and trading with no edit.
   */
  dex?: Dex;
}

/**
 * Everything the frontend needs to know about ONE chain, in one place. Adding a
 * chain means adding a single entry to {CHAINS} below — every per-chain lookup
 * map exported from this file is DERIVED from these entries, so there is exactly
 * one edit site. See docs/ADDING_A_CHAIN.md for the end-to-end process.
 */
export interface ChainConfig {
  /** The viem/wagmi chain object (id, RPC, explorer). */
  chain: Chain;
  /**
   * The read-only DIRECT-to-Uniswap PotatoPad address (legacy launch mode), from
   * a public env var. New launches no longer use it, but its tokens still resolve
   * and trade. Zero/undefined = not deployed.
   */
  padAddress?: string;
  /**
   * The PRIMARY (write) bonding-curve launcher — PotatoCurvePad — from a public
   * env var. All new launches go here. Zero/undefined = not deployed.
   */
  curvePadAddress?: string;
  /** Block to start scanning the curve pad's event logs from (its deploy block). */
  curvePadStartBlock?: bigint;
  /**
   * The AMM the PRIMARY curve pad launches into. Defaults to "univ3".
   *
   * Set this to "slipstream" to send NEW launches to up. Doing so does NOT touch
   * anything already launched: every legacy pad keeps its own `dex` (defaulting
   * to "univ3"), so existing tokens go on resolving, charting and trading on
   * Uniswap exactly as before. The two venues are live side by side.
   */
  curvePadDex?: Dex;
  /**
   * Every AMM this chain can read from, keyed by {Dex}. A chain needs an entry
   * for each venue any of its pads point at, including retired ones, or those
   * pads' tokens lose their pool reads.
   */
  venues?: Partial<Record<Dex, VenueConfig>>;
  /** Canonical WETH the single-sided LP pairs against (locker pays fees in WETH). */
  weth: Address;
  /** Uniswap SwapRouter02 for in-app buy/sell. Omit to disable the in-app router. */
  swapRouter?: Address;
  /** Uniswap QuoterV2 for accurate buy/sell estimates. Omit to disable in-app quotes. */
  quoter?: Address;
  /** Block to start scanning pad event logs from (the pad's deploy block). */
  padStartBlock: bigint;
  /** Read-only pads from EARLIER deploys that still custody launched tokens. */
  legacyPads?: PadDeployment[];
  /** Uniswap interface chain slug, for the "Trade on Uniswap" link. */
  uniswapSlug?: string;
  /** GeckoTerminal network slug, for the embedded pool chart (only GT-indexed chains). */
  geckoTerminalNetwork?: string;
  /** Dexscreener chain slug, for the external chart link. Omit to hide the link. */
  dexscreenerSlug?: string;
  /**
   * How to price this chain's QUOTE asset (the thing `weth` wraps) in USD.
   *
   *   "oracle" — the quote asset floats, so fetch a spot price (/api/eth-usd).
   *   "stable" — the quote asset IS a dollar, so the price is exactly 1.
   *
   * Every FDV, market cap and USD figure in the UI is `quoteAmount * thisPrice`.
   * Without this, Arc would price 1 USDC as though it were 1 ETH and inflate
   * every market cap by roughly three orders of magnitude.
   */
  quoteUsd: "oracle" | "stable";
  /**
   * Multiplier applied to estimated gas before sending a write, in bps.
   *
   * Robinhood wallets under-estimate fees and the transaction then fails with
   * "gas price too low, retry", so it runs at 15000 (1.5x). That buffer must NOT
   * be global: on Arc the gas token IS the quote token users are trading, so a
   * blanket 1.5x visibly over-quotes what a trade costs. Omit for the 1.0x
   * default.
   */
  feeBufferBps?: bigint;
}

/**
 * The live product is Robinhood-only. Arc is pre-wired but OFF by default, so it
 * never appears in the feed, the chain switcher, or the wallet's network list.
 * Set NEXT_PUBLIC_ENABLE_ARC=1 to bring Arc (testnet, and mainnet once its id is
 * set) back into the chain set. Everything downstream derives from CHAINS, so
 * this one flag governs the feed merge, the switcher, and wagmi together.
 */
const ENABLE_ARC = process.env.NEXT_PUBLIC_ENABLE_ARC === "1";

/**
 * SINGLE SOURCE OF TRUTH for supported chains. To add a chain, append one entry
 * here (and deploy the pad + wire contracts/ — see docs/ADDING_A_CHAIN.md). The
 * derived maps below need no edits.
 */
export const CHAINS: ChainConfig[] = [
  {
    chain: robinhoodChain,
    padAddress: process.env.NEXT_PUBLIC_PAD_ADDRESS_ROBINHOOD,
    curvePadAddress: process.env.NEXT_PUBLIC_CURVE_PAD_ADDRESS_ROBINHOOD,
    // PotatoCurvePad 0xbE2aCD…9d4B (open 1.3 ETH / bond 23 ETH, Give-the-Poor now
    // hard-locked at creator=0 on-chain). Deploy block 20461687. The prior curve pad
    // 0x165105…8241 is kept as a legacy CURVE pad below so its coins keep resolving.
    // Hardcoded default is the UNISWAP pad's deploy block. higher.fm points at a
    // different pad entirely, and starting its log scan 13.5M blocks early is the
    // difference between a page load and a timeout — so it is overridable, and
    // the default is what keeps potato.fm scanning from the right place.
    curvePadStartBlock: BigInt(
      process.env.NEXT_PUBLIC_CURVE_PAD_START_BLOCK_ROBINHOOD || 20_461_687,
    ),
    // Which AMM NEW launches open into. Flip to "slipstream" to move the pad to
    // up.; every already-launched token is unaffected because its own pad entry
    // carries the venue it was launched on.
    curvePadDex: (process.env.NEXT_PUBLIC_CURVE_PAD_DEX_ROBINHOOD as Dex) || "univ3",
    // Verified on-chain (a live Uniswap pool's token0) and in Robinhood's docs.
    // Shared by BOTH venues: up. pairs against the same canonical WETH.
    weth: "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73",
    // Only Robinhood is wired for in-app trading (router + quoter present).
    // Mirrors venues.univ3 below; kept because the legacy top-level fields are
    // still read by the Uniswap-only paths that have not been made venue-aware.
    swapRouter: "0xcaf681a66d020601342297493863e78c959e5cb2",
    quoter: "0x33e885ed0ec9bf04ecfb19341582aadcb4c8a9e7",
    venues: {
      univ3: {
        dex: "univ3",
        label: "Uniswap V3",
        poolKey: 10_000, // the 1% FEE TIER
        swapRouter: "0xcaf681a66d020601342297493863e78c959e5cb2",
        quoter: "0x33e885ed0ec9bf04ecfb19341582aadcb4c8a9e7",
        // SwapRouter02: no deadline in the struct, so swaps go through
        // multicall(deadline, [...]).
        routerHasDeadline: false,
        geckoTerminalDex: "uniswap-v3-robinhood",
        tradeUrl: (token) =>
          `https://app.uniswap.org/swap?outputCurrency=${token}&chain=robinhood`,
        // Reads the deployment's own identity rather than spelling out a name,
        // so this stays correct after the rebrand and stays correct for
        // higher.fm, which renders the same table. The URL stays SITE_URL rather
        // than a hardcoded domain: the site is reachable at whatever
        // NEXT_PUBLIC_SITE_URL says, and a guessed domain would be a dead link.
        brand: { name: SITE_NAME, url: SITE_URL },
      },
      // up. — a ve(3,3) DEX on Robinhood whose v3 engine is Slipstream. Addresses
      // from https://up33.xyz/docs/security, each verified live via eth_call
      // (CLFactory.tickSpacingToFee(2000) == 10000).
      slipstream: {
        dex: "slipstream",
        label: "up.",
        // TICK SPACING, not a fee tier. 2000 is up.'s 1% tier; 200 is its 0.3%
        // tier, which is what a careless copy of the Uniswap value would select.
        poolKey: 2000,
        factory: "0x1ac9dB4a2608ba45D6127B1737949b51Bb54B7F3",
        positionManager: "0x07F44c47743A2f36414A82b9F558ECFCf0EEdCEf",
        swapRouter: "0xC062b870E813fcA720f1e002c234369Ab3aB9415",
        quoter: "0x03983AB2C057a2eac211ff01738a1e49ff325B49",
        // The original SwapRouter: deadline is a struct field, no multicall wrapper.
        routerHasDeadline: true,
        // higher.fm's own buy-side fee router. Unset until deployed, which leaves
        // buys routing directly to up. with no fee rather than breaking.
        buyFeeRouter: envAddressOpt(process.env.NEXT_PUBLIC_BUY_FEE_ROUTER_ROBINHOOD),
        // GeckoTerminal indexes up. as its own dex, so charts work from launch.
        geckoTerminalDex: "up-v3",
        tradeUrl: (token) => `https://up33.xyz/trade?outputCurrency=${token}`,
        brand: { name: "higher.fm", url: "https://higher.fm" },
      },
    },
    // The DIRECT pad is read-only now: the curve pad above is the primary launcher.
    // Points at the newest direct deploy (0x88bb90…Ca07, the collectAndClaim locker)
    // so its tokens resolve; older direct pads follow in legacyPads.
    padStartBlock: 14_984_800n, // deploy block of the direct pad 0x88bb90…Ca07
    legacyPads: [
      // The RETIRED higher.fm pad 0x8665c5…5C5C is deliberately NOT listed. It was
      // a test deploy carrying reward mode, poor mode and a max-wallet cap that
      // the current contracts removed, so its coins do not behave the way this
      // site describes its launches. Adding it here is all it would take to bring
      // them back, and nothing else needs to change.
      // PRIOR CURVE pad 0x165105…8241 — superseded by 0xbE2aCD…9d4B (Give-the-Poor now
      // hard-locked at creator=0 on-chain). Tagged kind:"curve" so its coins keep
      // resolving via curves() and trading. UNCAPPED like the other retired curve
      // pads; the stale-client guard blocks new launches here.
      { address: "0x1651056D39141717179581fF5305b0EF45C68241", startBlock: 19_264_637n, kind: "curve" },
      // PRIOR CURVE pad 0x006238…194a — superseded by 0x165105…8241 (Give-the-Poor
      // launches, deploy block 19264637). Tagged kind:"curve" so its coins keep
      // resolving via curves() and trading. The stale-client guard blocks new
      // launches here (the config endpoint now reports the new pad).
      { address: "0x00623884A6F2F2D07F805264D39b1c19e0F3194a", startBlock: 17_543_173n, kind: "curve" },
      // PRIOR CURVE pad 0x94085E…6069 — superseded by 0x006238…194a (adjustable
      // treasury share). Tagged kind:"curve" so its coins resolve via curves() and
      // keep their bonding-curve behavior. UNCAPPED: it carries the owner + banned
      // list (moderated) and the stale-client guard already blocks new launches on
      // a retired pad, so there's nothing to hide.
      { address: "0x94085E08B91dA3cB974c14FE6d51B20a014b6069", startBlock: 14_984_902n, kind: "curve" },
      // v6 direct pad 0x88eB…A338 — first holder-rewards pad, superseded same day by
      // 0x88bb90…Ca07 (which added the locker's one-transaction collectAndClaim).
      { address: "0x88eB8F4aC925C0a6b5501da0eb7E202a036EA338", startBlock: 14_072_000n, endBlock: 14_984_900n },
      // Superseded pads, CAPPED at the block their successor took over: existing
      // tokens still render, but launches after the repoint do not surface. No
      // token is lost — every pre-repoint launch is below the cap. (The cap on
      // 0x6722 has a small buffer past 13_221_549 to cover the deploy→repoint
      // window, so a token launched during it still shows.)
      // v5 pad 0xe26e…9001 — the 2%/redirect/owner pad. Deliberately UNCAPPED: a
      // stale browser tab still had this address inlined as the write pad, so real
      // launches landed here AFTER the repoint (DeepFryer, block 14992109) and were
      // invisible behind the old cap. This pad carries the owner + banned list, so
      // launches on it are still moderated and there is nothing to gain by hiding a
      // creator's coin. Capping is for pads with NO blacklist, which this is not.
      { address: "0xe26e17B552A3f0361b0546443FFe58F7cF509001", startBlock: 13_221_549n },
      // v4 pad 0x6722…63E8 — the burn+blacklist pad, superseded by the redirect pad.
      { address: "0x67225AC6ba037aA220F68e5aAA2b49Be4B0863E8", startBlock: 12_757_281n, endBlock: 13_230_000n },
      // v3 pad 0x12A0…D91F — held all launches before the burn+blacklist upgrade.
      { address: "0x12A075A946c790F05a23d2DcEa70B207DB23D91F", startBlock: 11_555_000n, endBlock: 12_757_281n },
      // v2 pad (pre-CREATE2 fix) — still holds CHIP + anything launched on it.
      { address: "0xc12723c251dABcBe10c4F44060A6AE6b5E96a79d", startBlock: 11_481_181n, endBlock: 12_757_281n },
    ],
    uniswapSlug: "robinhood",
    geckoTerminalNetwork: "robinhood",
    dexscreenerSlug: "robinhood",
    quoteUsd: "oracle", // quote asset is ETH
    // Robinhood wallets under-estimate fees; without the 1.5x buffer writes fail
    // with "gas price too low, retry".
    feeBufferBps: 15_000n,
  },
  // Arc testnet. Gated off by default (ENABLE_ARC) so the live product stays
  // Robinhood-only. THE QUOTE ASSET IS USDC, so `weth` here is our own
  // WrappedNative deployed as WUSDC — Arc ships no wrapped native of its own.
  //
  // Arc also ships NO Uniswap: the canonical v3 factory/NPM/router/quoter and
  // the canonical v4 PoolManager all have zero code there. The whole stack is
  // ours, provisioned by contracts/scripts/deploy-univ3.ts, so these addresses
  // come from that deploy rather than from an official deployments page.
  ...(ENABLE_ARC
    ? [
        {
          chain: arcTestnetChain,
          padAddress: undefined, // no legacy direct pad on Arc, and there never will be
          curvePadAddress: process.env.NEXT_PUBLIC_CURVE_PAD_ADDRESS_ARC,
          // Set to the curve pad's deploy block after deploying, so the log scan
          // does not walk the whole chain. Arc produces ~180k blocks/day at 0.48s.
          curvePadStartBlock: BigInt(process.env.NEXT_PUBLIC_CURVE_PAD_START_BLOCK_ARC || 0),
          weth: envAddress(process.env.NEXT_PUBLIC_WRAPPED_NATIVE_ARC),
          swapRouter: envAddressOpt(process.env.NEXT_PUBLIC_SWAP_ROUTER_ARC),
          quoter: envAddressOpt(process.env.NEXT_PUBLIC_QUOTER_ARC),
          padStartBlock: 0n,
          // Our own V3 deployment is not indexed by anyone: no Uniswap interface
          // entry, no GeckoTerminal, no Dexscreener. Those links stay hidden on
          // Arc, and the in-app trade widget is the only venue.
          quoteUsd: "stable" as const, // quote asset is USDC, worth exactly $1
        },
      ]
    : []),
  {
    chain: baseSepolia,
    padAddress: process.env.NEXT_PUBLIC_PAD_ADDRESS_BASE_SEPOLIA,
    curvePadAddress: process.env.NEXT_PUBLIC_CURVE_PAD_ADDRESS_BASE_SEPOLIA,
    curvePadStartBlock: 0n,
    weth: "0x4200000000000000000000000000000000000006",
    padStartBlock: 0n,
    uniswapSlug: "base_sepolia",
    // NB: base-sepolia is NOT indexed by GeckoTerminal (404s), so no chart network.
    quoteUsd: "oracle",
  },
  {
    chain: hardhat,
    padAddress: process.env.NEXT_PUBLIC_PAD_ADDRESS_LOCALHOST,
    curvePadAddress: process.env.NEXT_PUBLIC_CURVE_PAD_ADDRESS_LOCALHOST,
    curvePadStartBlock: 0n, // fresh local chain scans from genesis
    weth: envAddress(process.env.NEXT_PUBLIC_WETH_ADDRESS_LOCALHOST),
    padStartBlock: 0n, // fresh local chain scans from genesis
    // A local chain has no canonical Uniswap deployment, so the router and
    // quoter are whatever `scripts/local-playground.ts` just deployed. Unset
    // means no in-app trading, exactly as on any other unwired chain.
    swapRouter: envAddressOpt(process.env.NEXT_PUBLIC_SWAP_ROUTER_LOCALHOST),
    quoter: envAddressOpt(process.env.NEXT_PUBLIC_QUOTER_LOCALHOST),
    quoteUsd: "oracle",
  },
  // Arc MAINNET. Present only when Arc is enabled (ENABLE_ARC) AND
  // NEXT_PUBLIC_ARC_MAINNET_CHAIN_ID is set (see arcChain above), so this is a
  // no-op until Circle ships. Every address is an env var: when the official
  // Uniswap V3 lands, fill them in and rebuild.
  ...(ENABLE_ARC && arcChain
    ? [
        {
          chain: arcChain,
          padAddress: undefined, // no legacy direct pad on Arc, and there never will be
          curvePadAddress: process.env.NEXT_PUBLIC_CURVE_PAD_ADDRESS_ARC_MAINNET,
          curvePadStartBlock: BigInt(
            process.env.NEXT_PUBLIC_CURVE_PAD_START_BLOCK_ARC_MAINNET || 0,
          ),
          // The wrapped native Uniswap pairs against. If the official deployment
          // brings its own WUSDC, use that address; otherwise it is ours from
          // contracts/scripts/deploy-univ3.ts.
          weth: envAddress(process.env.NEXT_PUBLIC_WRAPPED_NATIVE_ARC_MAINNET),
          swapRouter: envAddressOpt(process.env.NEXT_PUBLIC_SWAP_ROUTER_ARC_MAINNET),
          quoter: envAddressOpt(process.env.NEXT_PUBLIC_QUOTER_ARC_MAINNET),
          padStartBlock: 0n,
          // Set these once Arc mainnet is actually indexed by each service.
          // Leaving them unset hides the links rather than producing dead ones.
          uniswapSlug: process.env.NEXT_PUBLIC_ARC_MAINNET_UNISWAP_SLUG,
          geckoTerminalNetwork: process.env.NEXT_PUBLIC_ARC_MAINNET_GT_NETWORK,
          dexscreenerSlug: process.env.NEXT_PUBLIC_ARC_MAINNET_DEXSCREENER_SLUG,
          quoteUsd: "stable" as const, // quote asset is USDC, worth exactly $1
        },
      ]
    : []),
];

/** Look up a chain's config by id (undefined for unsupported chains). */
function configFor(chainId: number): ChainConfig | undefined {
  return CHAINS.find((c) => c.chain.id === chainId);
}

/** Build a `Record<chainId, T>` from each chain's config in one place. */
function byChain<T>(pick: (c: ChainConfig) => T): Record<number, T> {
  return Object.fromEntries(CHAINS.map((c) => [c.chain.id, pick(c)]));
}

/** Read-only DIRECT-to-Uniswap PotatoPad address per chain (zero = not deployed). */
export const PAD_ADDRESSES: Record<number, Address> = byChain((c) => envAddress(c.padAddress));

/** PRIMARY (write) bonding-curve PotatoCurvePad address per chain (zero = not deployed). */
export const CURVE_PAD_ADDRESSES: Record<number, Address> = byChain((c) => envAddress(c.curvePadAddress));

/** Canonical WETH per chain (single-sided LP pairs token/WETH; locker pays fees in WETH). */
export const WETH_ADDRESSES: Record<number, Address> = byChain((c) => c.weth);

/**
 * Uniswap V3 1% fee tier — the tier every UNISWAP-venue pool is launched into.
 * Buys/sells and quotes on that venue must target this exact tier.
 *
 * DO NOT reach for this when the venue might be up. A Slipstream pool is keyed by
 * tick spacing, and its 1% tier is 2000; passing 10000 there selects no pool at
 * all, while passing 200 (the Uniswap spacing for 1%) silently selects the 0.3%
 * tier. Venue-aware code must read {VenueConfig.poolKey} via {venueFor} instead.
 * This constant remains only for the Uniswap-only paths that have not been
 * converted yet.
 */
export const POOL_FEE_TIER = 10_000;

/** Every venue a chain can read from, keyed by {Dex}. */
export const CHAIN_VENUES: Record<number, Partial<Record<Dex, VenueConfig>>> =
  byChain((c) => c.venues ?? {});

/**
 * The AMM this chain's PRIMARY (write) curve pad launches into. Defaults to
 * "univ3" so a chain that never opts in keeps its historical behavior exactly.
 */
export const CURVE_PAD_DEX: Record<number, Dex> = byChain((c) => c.curvePadDex ?? "univ3");

/**
 * A chain's venue config for one AMM, or undefined when that chain has no such
 * venue. Callers MUST handle undefined rather than defaulting to the Uniswap
 * entry: silently falling back would point an up. token's swap at a Uniswap
 * router, which finds no pool and reverts with nothing useful.
 */
export function venueFor(chainId: number, dex: Dex = "univ3"): VenueConfig | undefined {
  return CHAIN_VENUES[chainId]?.[dex];
}

/** The venue a given pad launches into. Pads with no `dex` are Uniswap, by age. */
export function venueForPad(chainId: number, pad: Pick<PadDeployment, "dex">): VenueConfig | undefined {
  return venueFor(chainId, pad.dex ?? "univ3");
}

/**
 * The brand a launch on `dex` belongs to. This deployment for Uniswap launches,
 * higher.fm for up. launches. Falls back to the site-wide brand for a chain with
 * no venue table, which is every chain except Robinhood today.
 */
export function brandFor(chainId: number, dex: Dex = "univ3"): BrandConfig {
  return venueFor(chainId, dex)?.brand ?? { name: SITE_NAME, url: SITE_URL };
}

/**
 * Uniswap SwapRouter02 per chain, for in-app buy/sell. Only Robinhood is wired
 * for in-app trading; other chains are `undefined`, which disables the router
 * path and falls back to the "Trade on Uniswap" link.
 */
export const SWAP_ROUTER_ADDRESSES: Record<number, Address | undefined> = byChain((c) => c.swapRouter);

/**
 * Uniswap QuoterV2 per chain, for accurate buy/sell output estimates that
 * account for the single-sided pool's price impact. Optional — a missing quote
 * disables the in-app trade button (the Uniswap link still works).
 */
export const QUOTER_ADDRESSES: Record<number, Address | undefined> = byChain((c) => c.quoter);

/**
 * Block to start scanning pad event logs from, per chain. Live RPCs cap
 * eth_getLogs ranges (Alchemy on Robinhood = 10k blocks), so we scan from the
 * pad's deploy block forward in chunks rather than from genesis. 0 = genesis
 * (fine for a fresh local chain). UPDATE the live value when you redeploy the pad.
 */
export const PAD_START_BLOCK: Record<number, bigint> = byChain((c) => c.padStartBlock);

/** Block to start scanning the curve pad's logs from, per chain. */
export const CURVE_PAD_START_BLOCK: Record<number, bigint> = byChain((c) => c.curvePadStartBlock ?? 0n);

/**
 * Read-only pads from EARLIER deploys that still custody launched tokens. The
 * primary (write) pad lives in {PAD_ADDRESSES} via env; these are historical,
 * hard-coded address constants so their tokens keep showing after a repoint.
 */
export const LEGACY_PADS: Record<number, PadDeployment[]> = byChain((c) => c.legacyPads ?? []);

/**
 * Restricts EVERY pad this site reads to a single venue.
 *
 * One codebase serves two products. potato.fm is the Uniswap pad plus ten
 * retired ones; higher.fm is the up. pad and nothing else. Without this they
 * would be the same site with different logos: `padDeployments` returns the
 * primary pad AND all of `legacyPads`, so a higher.fm deploy would list every
 * potato.fm coin ever launched in Discover, in the ticker, and in token
 * resolution.
 *
 * UNSET IS "EVERY VENUE", which is exactly potato.fm's behaviour today — this
 * is inert until a deployment opts in, so it cannot change the live site.
 * higher.fm sets NEXT_PUBLIC_SITE_DEX=slipstream.
 *
 * Scoping by VENUE rather than by pad address is deliberate: a future higher.fm
 * pad redeploy lands in scope automatically, where an address allowlist would
 * silently drop every coin from the previous one.
 */
export const SITE_DEX: Dex | undefined =
  (process.env.NEXT_PUBLIC_SITE_DEX as Dex) || undefined;

/** A pad's venue, applying the same "omitted means Uniswap" default as everywhere else. */
const dexOf = (p: PadDeployment): Dex => p.dex ?? "univ3";

/** Drops pads from other venues when this deployment is scoped to one. */
function inSiteScope(pads: PadDeployment[]): PadDeployment[] {
  return SITE_DEX ? pads.filter((p) => dexOf(p) === SITE_DEX) : pads;
}

/**
 * Every pad to READ for a chain when discovering / resolving tokens: the primary
 * (write) pad first, then legacy pads. Deduped by address and stripped of the
 * zero address, so if the primary env pad still equals a legacy one we never
 * double-scan.
 */
export function padDeployments(chainId: number): PadDeployment[] {
  const all: PadDeployment[] = [
    { address: PAD_ADDRESSES[chainId] ?? ZERO_ADDRESS, startBlock: PAD_START_BLOCK[chainId] ?? 0n },
    ...(LEGACY_PADS[chainId] ?? []),
  ];
  const seen = new Set<string>();
  const out: PadDeployment[] = [];
  for (const p of all) {
    const key = p.address.toLowerCase();
    if (p.address === ZERO_ADDRESS || seen.has(key)) continue;
    seen.add(key);
    out.push(p);
  }
  return inSiteScope(out);
}

/**
 * Tokens hidden from the browse LISTS (Discover feed + ticker strip) — e.g. a
 * PotatoPad launch that duplicates a curated Ancient runner, so it should surface
 * only under Ancients. Hidden from lists ONLY: the token's own page and in-app
 * trade still resolve by direct link. Compared lowercase.
 */
const HIDDEN_TOKENS = new Set<string>([
  "0x6b1855cca09b826dd9b2b6025ef4f7447de549a5", // duplicates an Ancient entry
]);

export function isHiddenToken(address: string): boolean {
  return HIDDEN_TOKENS.has(address.toLowerCase());
}

/**
 * Give-the-Poor / cashback launches now show in the browse lists everywhere. The
 * mode is live (it launches a flat cashback reward token — no broken keeper), so
 * its tokens belong in Discover like any other launch. Flip back to
 * `process.env.NODE_ENV !== "production"` to hide poor tokens in production again.
 */
const SHOW_POOR_IN_LISTS = true;

/** Browse-list visibility gate: address blocklist OR (in prod) a poor-mode launch. */
export function isHiddenFromLists(c: { token: string; poor?: boolean }): boolean {
  return isHiddenToken(c.token) || (!SHOW_POOR_IN_LISTS && !!c.poor);
}

/** The chain's bonding-curve pad as a scannable deployment, or undefined if unset. */
export function curvePadDeployment(chainId: number): PadDeployment | undefined {
  const address = CURVE_PAD_ADDRESSES[chainId] ?? ZERO_ADDRESS;
  if (address === ZERO_ADDRESS) return undefined;
  return {
    address,
    startBlock: CURVE_PAD_START_BLOCK[chainId] ?? 0n,
    kind: "curve",
    // The PRIMARY pad is the only one whose venue is configurable; every legacy
    // pad below is pinned to the venue it actually launched on.
    dex: CURVE_PAD_DEX[chainId] ?? "univ3",
  };
}

/**
 * Every pad to READ for a chain, KIND-TAGGED: the curve pad FIRST (primary going
 * forward, so it wins token-resolution precedence), then the direct pad(s). Used
 * by the launch-feed scan, the holders scan's earliest block, and token
 * resolution. Deduped by address, zero-stripped.
 */
export function allPadDeployments(chainId: number): PadDeployment[] {
  const curve = curvePadDeployment(chainId);
  // Preserve an explicit kind (e.g. a legacy CURVE pad) — default to "direct".
  // `dex` defaults to "univ3" for the same reason: every pad in this list predates
  // up., so anything without an explicit venue launched on Uniswap.
  const rest: PadDeployment[] = padDeployments(chainId).map((p) => ({
    ...p,
    kind: p.kind ?? "direct",
    dex: p.dex ?? "univ3",
  }));
  const all: PadDeployment[] = curve ? [curve, ...rest] : rest;
  const seen = new Set<string>();
  const out: PadDeployment[] = [];
  for (const p of all) {
    const key = p.address.toLowerCase();
    if (p.address === ZERO_ADDRESS || seen.has(key)) continue;
    seen.add(key);
    out.push(p);
  }
  return inSiteScope(out);
}

/** True if the chain can launch (curve pad set) OR has any legacy/direct token to show. */
export function isChainDeployed(chainId: number): boolean {
  return (CURVE_PAD_ADDRESSES[chainId] ?? ZERO_ADDRESS) !== ZERO_ADDRESS
    || padDeployments(chainId).length > 0;
}

export const SUPPORTED_CHAINS = CHAINS.map((c) => c.chain);

export function chainName(chainId: number): string {
  return configFor(chainId)?.chain.name ?? `chain ${chainId}`;
}

/** Block-explorer base URL for a chain, if it has one (local Hardhat does not). */
export function explorerBaseUrl(chainId: number): string | undefined {
  return configFor(chainId)?.chain.blockExplorers?.default?.url;
}

export function txUrl(chainId: number, hash: string): string | undefined {
  const base = explorerBaseUrl(chainId);
  return base ? `${base}/tx/${hash}` : undefined;
}

export function addressUrl(chainId: number, address: string): string | undefined {
  const base = explorerBaseUrl(chainId);
  return base ? `${base}/address/${address}` : undefined;
}

/**
 * Uniswap interface chain slugs, for the "Trade on Uniswap" link. Derived from
 * {CHAINS}, plus a few extra live networks a token could be bridged/traded on.
 */
const UNISWAP_CHAIN_SLUGS: Record<number, string> = {
  8453: "base", // base mainnet — not a launch chain, but a valid Uniswap target
  ...byChain((c) => c.uniswapSlug),
};

/**
 * The "Trade on Uniswap" deep link, or undefined when the chain has no Uniswap
 * interface entry (Arc, local, base-sepolia) and the link must be hidden.
 *
 * This used to fall back to `|| "robinhood"` for any unknown chain, which sent
 * an Arc token to a Robinhood-scoped Uniswap page that cannot possibly resolve
 * it. A missing slug now means no link, which is the honest answer.
 */
export function uniswapSwapUrl(token: string, chainId?: number): string | undefined {
  const slug = chainId !== undefined ? UNISWAP_CHAIN_SLUGS[chainId] : undefined;
  return slug
    ? `https://app.uniswap.org/swap?outputCurrency=${token}&chain=${slug}`
    : undefined;
}

/**
 * Dexscreener chart link, or undefined when the chain is not indexed there.
 * Same reasoning as {uniswapSwapUrl}: previously the `robinhood` slug was
 * inlined at the call site, which would have mis-linked every Arc token.
 */
export function dexscreenerUrl(token: string, chainId?: number): string | undefined {
  const slug = chainId !== undefined ? configFor(chainId)?.dexscreenerSlug : undefined;
  return slug ? `https://dexscreener.com/${slug}/${token}` : undefined;
}

/**
 * Symbol of the chain's quote asset — what prices, FDVs and balances are
 * denominated in. ETH on Robinhood, USDC on Arc. Use this instead of hardcoding
 * "ETH" in any user-facing string.
 */
export function quoteSymbol(chainId: number): string {
  return configFor(chainId)?.chain.nativeCurrency.symbol ?? "ETH";
}

/**
 * Whether the chain's quote asset is a dollar stablecoin (price is exactly 1)
 * or a floating asset that needs a spot-price lookup.
 *
 * Callers that convert a quote-asset amount to USD must go through this rather
 * than assuming an ETH oracle, or Arc market caps come out ~3000x too high.
 */
export function quoteIsStable(chainId: number): boolean {
  return configFor(chainId)?.quoteUsd === "stable";
}

/**
 * Gas-estimate multiplier in bps for a chain's writes (10000 = 1.0x).
 * See ChainConfig.feeBufferBps for why this cannot be a global constant.
 */
export function feeBufferBps(chainId: number): bigint {
  return configFor(chainId)?.feeBufferBps ?? 10_000n;
}

/**
 * GeckoTerminal network slugs by chain id, for the embedded pool chart. Every
 * v2 token is live on Uniswap V3 from launch, so its pool is charted directly.
 * Only live, GT-indexed networks belong here — testnets and local chains 404
 * (verified: `base-sepolia` is not indexed) and fall back to a placeholder.
 * Derived from {CHAINS}, plus common L1/L2s a bridged token could chart on.
 * Full slug list: GET api.geckoterminal.com/api/v2/networks
 */
export const GECKOTERMINAL_NETWORKS: Record<number, string> = {
  1: "eth",
  10: "optimism",
  8453: "base",
  42161: "arbitrum",
  ...byChain((c) => c.geckoTerminalNetwork),
};

/**
 * The embedded GeckoTerminal chart.
 *
 * `light_chart` and `bg_color` are load-bearing for the ARGUS theme. They used
 * to ask for a black chart, and TokenChart.tsx then ran a CSS sepia/hue-rotate
 * filter over the iframe to warm that black toward the old amber-on-dark look.
 * Remove the filter without changing this URL and you get a pure black rectangle
 * sitting in a white card. The iframe is cross-origin, so CSS cannot reach
 * inside it: the only way to light the chart is to ask the other side for it.
 */
export function geckoTerminalPoolUrl(chainId: number, pool: string): string | undefined {
  const network = GECKOTERMINAL_NETWORKS[chainId];
  return network
    ? `https://www.geckoterminal.com/${network}/pools/${pool}?embed=1&info=0&swaps=0&light_chart=1&chart_type=market_cap&resolution=1m&bg_color=ffffff`
    : undefined;
}

export const PROOF_OF_POTATO_URL = "https://proofofpotato.com";

