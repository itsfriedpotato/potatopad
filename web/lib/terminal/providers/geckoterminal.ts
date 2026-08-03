import type { Address } from "viem";
import { cgGet, gtNetwork } from "@/lib/terminal/coingecko";
import { protocolOf, UNIV3_DEX, UNIV4_DEX } from "./types";
import type {
  Candle,
  ListPoolsOptions,
  PoolDataProvider,
  PoolDetail,
  PoolRow,
  PoolTab,
  Resolution,
  Trade,
  Window,
} from "./types";

/**
 * GeckoTerminal-backed provider. On Robinhood, CoinGecko's on-chain API indexes
 * the active pools with real volume/TVL/txns (the long tail of dead pools just
 * returns 0/absent, which is exactly the set a screener should hide). This is
 * the screener + chart data source for v1; tick liquidity for the histogram is
 * the one thing GT can't give, so getTicks stays on RpcProvider.
 */

// ---- GeckoTerminal response shapes (only the fields we read) --------------

interface GtWindowed {
  m5?: string | number;
  h1?: string | number;
  h6?: string | number;
  h24?: string | number;
}
interface GtTxWindow {
  buys?: number;
  sells?: number;
  buyers?: number;
  sellers?: number;
}
interface GtPriceChange {
  m5?: string;
  m15?: string;
  m30?: string;
  h1?: string;
  h6?: string;
  h24?: string;
}
interface GtPoolAttributes {
  address: string;
  name: string;
  pool_created_at?: string;
  base_token_price_usd?: string;
  quote_token_price_usd?: string;
  base_token_price_quote_token?: string;
  reserve_in_usd?: string;
  fdv_usd?: string;
  market_cap_usd?: string;
  volume_usd?: GtWindowed;
  price_change_percentage?: GtPriceChange;
  transactions?: { m5?: GtTxWindow; h1?: GtTxWindow; h6?: GtTxWindow; h24?: GtTxWindow };
}
interface GtRelationshipRef {
  data?: { id?: string };
}
interface GtPool {
  attributes: GtPoolAttributes;
  relationships?: { base_token?: GtRelationshipRef; quote_token?: GtRelationshipRef; dex?: GtRelationshipRef };
}
/** Included token object when ?include=base_token,quote_token is passed. */
interface GtIncludedToken {
  id: string;
  type: string;
  attributes: { address?: string; symbol?: string; decimals?: number; image_url?: string };
}
interface GtListResponse {
  data?: GtPool[];
  included?: GtIncludedToken[];
}
interface GtOneResponse {
  data?: GtPool;
  included?: GtIncludedToken[];
}

/** id -> token metadata, built from a response's `included` array. */
type TokenMap = Map<string, GtIncludedToken["attributes"]>;
function buildTokenMap(included?: GtIncludedToken[]): TokenMap {
  const m: TokenMap = new Map();
  for (const t of included ?? []) if (t.type === "token") m.set(t.id, t.attributes);
  return m;
}

// ---- helpers --------------------------------------------------------------

/** Standard v3 tickSpacing per fee tier (GT does not expose it). */
const TICK_SPACING: Record<number, number> = { 100: 1, 500: 10, 3000: 60, 10000: 200 };

/**
 * GT encodes the fee tier only in the display name, e.g. "PIPEDOG / WETH 1%".
 * Parse symbols + fee tier out of it. feeTier is in hundredths of a bip
 * (1% => 10000). Falls back to the 1% memecoin default if the suffix is absent.
 */
function parseName(name: string): { sym0: string; sym1: string; feeTier: number } {
  const parts = name.split(" / ");
  const sym0 = (parts[0] ?? "").trim();
  const rest = parts.slice(1).join(" / ").trim();
  const m = rest.match(/\s+(\d+(?:\.\d+)?)%\s*$/);
  const feeTier = m ? Math.round(parseFloat(m[1]) * 10_000) : 10_000;
  const sym1 = (m ? rest.slice(0, m.index).trim() : rest) || "?";
  return { sym0: sym0 || "?", sym1, feeTier };
}

/** Relationship id is `${network}_${address}`; pull the address out. */
function addrFromRel(ref: GtRelationshipRef | undefined): Address {
  const id = ref?.data?.id ?? "";
  const addr = id.split("_").pop() ?? "";
  return (addr || "0x0000000000000000000000000000000000000000").toLowerCase() as Address;
}

function num(v: string | number | undefined): number {
  const n = typeof v === "number" ? v : parseFloat(v ?? "");
  return Number.isFinite(n) ? n : 0;
}

/** Cumulative % change for the selected window (mirrors windowVolume/windowTxns). */
function windowPriceChange(pc: GtPriceChange | undefined, w: Window): number {
  if (!pc) return 0;
  return num(w === "5m" ? pc.m5 : w === "1h" ? pc.h1 : w === "6h" ? pc.h6 : pc.h24);
}

/**
 * Reconstruct a coarse price path from GT's cumulative % changes, so the screener
 * gets a trend sparkline for free (no per-pool OHLCV calls). Each window's change
 * is relative to now (price_ago = now / (1 + pct/100)), so we keep only the points
 * INSIDE the selected window — the trend then matches the Vol/Fees/Txns columns
 * beside it. Ordered oldest -> newest. A degenerate window (<= -100%) yields [].
 */
function sparklineFrom(priceNow: number, pc: GtPriceChange | undefined, w: Window): number[] {
  if (!priceNow || !pc) return [];
  const ago = (pctStr?: string) => priceNow / (1 + num(pctStr) / 100);
  const points: (keyof GtPriceChange)[] =
    w === "5m"
      ? ["m5"]
      : w === "1h"
        ? ["h1", "m30", "m15", "m5"]
        : w === "6h"
          ? ["h6", "h1", "m30", "m15", "m5"]
          : ["h24", "h6", "h1", "m30", "m15", "m5"];
  const series = points.map((k) => ago(pc[k]));
  series.push(priceNow);
  return series.length >= 2 && series.every((n) => Number.isFinite(n) && n > 0) ? series : [];
}

function windowVolume(v: GtWindowed | undefined, w: Window): number {
  if (!v) return 0;
  return num(w === "5m" ? v.m5 : w === "1h" ? v.h1 : w === "6h" ? v.h6 : v.h24);
}
function windowTxns(
  t: GtPoolAttributes["transactions"],
  w: Window,
): number {
  const b = t?.[w === "5m" ? "m5" : w === "1h" ? "h1" : w === "6h" ? "h6" : "h24"];
  return (b?.buys ?? 0) + (b?.sells ?? 0);
}
/** Unique traders (buyers + sellers) over the window. */
function windowTraders(t: GtPoolAttributes["transactions"], w: Window): number {
  const b = t?.[w === "5m" ? "m5" : w === "1h" ? "h1" : w === "6h" ? "h6" : "h24"];
  return (b?.buyers ?? 0) + (b?.sellers ?? 0);
}

const PATH_BY_TAB: Record<PoolTab, string> = {
  top: "/pools",
  trending: "/trending_pools",
  new: "/new_pools",
};

/** TradingView resolution -> GT ohlcv (timeframe, aggregate). */
const OHLCV_TF: Record<Resolution, { timeframe: string; aggregate: number }> = {
  "1": { timeframe: "minute", aggregate: 1 },
  "5": { timeframe: "minute", aggregate: 5 },
  "15": { timeframe: "minute", aggregate: 15 },
  "60": { timeframe: "hour", aggregate: 1 },
  "240": { timeframe: "hour", aggregate: 4 },
  "1D": { timeframe: "day", aggregate: 1 },
};

// ---- provider -------------------------------------------------------------

export class GeckoTerminalProvider implements PoolDataProvider {
  readonly chainId: number;
  private readonly network: string;

  constructor(chainId: number) {
    const net = gtNetwork(chainId);
    if (!net) throw new Error(`GeckoTerminal does not index chain ${chainId}`);
    this.chainId = chainId;
    this.network = net;
  }

  private toRow(p: GtPool, window: Window, tokens: TokenMap): PoolRow {
    const a = p.attributes;
    const parsed = parseName(a.name ?? "");
    const feeTier = parsed.feeTier;
    // Prefer real token metadata (symbol/decimals/logo) from the included set;
    // fall back to the symbols parsed out of the pool name.
    const base = tokens.get(p.relationships?.base_token?.data?.id ?? "");
    const quote = tokens.get(p.relationships?.quote_token?.data?.id ?? "");
    const volumeUsd = windowVolume(a.volume_usd, window);
    const tvlUsd = num(a.reserve_in_usd);
    const createdMs = a.pool_created_at ? Date.parse(a.pool_created_at) : NaN;
    const dex = p.relationships?.dex?.data?.id ?? "";
    return {
      address: (a.address ?? "").toLowerCase() as Address,
      token0: {
        address: addrFromRel(p.relationships?.base_token),
        symbol: base?.symbol || parsed.sym0,
        decimals: base?.decimals ?? 18,
        logo: base?.image_url && base.image_url !== "missing.png" ? base.image_url : undefined,
      },
      token1: {
        address: addrFromRel(p.relationships?.quote_token),
        symbol: quote?.symbol || parsed.sym1,
        decimals: quote?.decimals ?? 18,
        logo: quote?.image_url && quote.image_url !== "missing.png" ? quote.image_url : undefined,
      },
      feeTier,
      tickSpacing: TICK_SPACING[feeTier] ?? 200,
      dex,
      version: protocolOf(dex),
      createdBlock: 0, // GT does not expose the creation block; not needed for the screener
      ageMs: Number.isFinite(createdMs) ? Math.max(0, Date.now() - createdMs) : 0,
      priceToken1PerToken0: num(a.base_token_price_quote_token),
      priceUsd: num(a.base_token_price_usd),
      quotePriceUsd: num(a.quote_token_price_usd),
      tvlUsd,
      feesUsd: (volumeUsd * feeTier) / 1_000_000, // volume x fee fraction (feeTier/1e6)
      volumeUsd,
      volTvl: tvlUsd >= 1 ? volumeUsd / tvlUsd : 0,
      txns: windowTxns(a.transactions, window),
      traders: windowTraders(a.transactions, window),
      mcapUsd: num(a.market_cap_usd) || num(a.fdv_usd),
      priceChangePct: windowPriceChange(a.price_change_percentage, window) / 100,
      sparkline: sparklineFrom(num(a.base_token_price_usd), a.price_change_percentage, window),
      window,
    };
  }

  async listPools(opts?: ListPoolsOptions): Promise<PoolRow[]> {
    const tab: PoolTab = opts?.tab ?? "top";
    const window: Window = opts?.window ?? "24h";
    const limit = opts?.limit ?? 100;
    const path = `/networks/${this.network}${PATH_BY_TAB[tab]}`;

    // GT returns 20 rows/page. Fetch page 1 first (a page-1 failure is a real
    // outage -> rethrow so the route serves stale / a clean 502, not an empty
    // list cached as success), then the remaining pages CONCURRENTLY so first
    // load is ~2 round-trips instead of ~8 sequential. The free host caps at
    // page 10 (200); a Pro key goes deeper.
    // We keep ONLY Uniswap v3/v4 (concentrated-liquidity) pools, a fraction of
    // every DEX GT ranks (~45-60% of a page; the rest are uniswap-v2, pons,
    // dyorswap, clanker, etc). Over-fetch 3x the naive page count so the filtered
    // list still fills ~limit, holding the 25-page fan-out cap the code already
    // used; pages past GT's real depth just return empty/reject and get dropped.
    const OVERFETCH = 3;
    const maxPages = Math.min(Math.ceil(limit / 20) * OVERFETCH, 25);
    const fetchPage = (page: number) =>
      cgGet<GtListResponse>(path, {
        page,
        include: "base_token,quote_token,dex",
        sort: tab === "top" ? "h24_volume_usd_desc" : undefined,
      });

    const first = await fetchPage(1); // throws on a real page-1 outage
    const pages: GtListResponse[] = [first];
    if ((first.data?.length ?? 0) === 20 && maxPages > 1) {
      const rest = await Promise.allSettled(
        Array.from({ length: maxPages - 1 }, (_, i) => fetchPage(i + 2)),
      );
      for (const r of rest) if (r.status === "fulfilled") pages.push(r.value); // order preserved
    }

    return this.rowsFrom(pages, window, limit);
  }

  /**
   * Flatten GT list responses into screener rows: dedupe by pool address and keep
   * Uniswap concentrated-liquidity ONLY (v3/v4), the sole DEXes with ticks/ranges
   * to LP against. Exact-equality on the GT dex id drops uniswap-v2 and every
   * non-Uniswap DEX (pons, dyorswap, clanker, ...); it is stricter than
   * protocolOf, which would pass a hypothetical pancakeswap-v3 via its /v3/ match.
   *
   * Shared by listPools / searchPools / getPoolRows so every consumer of this
   * provider gets shape-identical rows out of the same mapper.
   */
  private rowsFrom(pages: GtListResponse[], window: Window, limit: number): PoolRow[] {
    const rows: PoolRow[] = [];
    const seen = new Set<string>(); // dedup: a pool can straddle a page boundary, and search repeats hits
    for (const resp of pages) {
      const tokens = buildTokenMap(resp.included);
      for (const p of resp.data ?? []) {
        const addr = (p.attributes?.address ?? "").toLowerCase();
        if (!addr || seen.has(addr)) continue;
        const dexId = p.relationships?.dex?.data?.id ?? "";
        if (dexId !== UNIV3_DEX && dexId !== UNIV4_DEX) continue;
        seen.add(addr);
        rows.push(this.toRow(p, window, tokens));
      }
    }
    return rows.slice(0, limit);
  }

  /**
   * Free-text pool search (symbol / name / address) across this network, via GT's
   * /search/pools. This is what lets the screener find a pool that is NOT in the
   * ranked page it loaded — the ranked list is the ~150 most active pools, and
   * everything else was previously invisible to the search box.
   *
   * Coverage caveat, measured live: GT's search index is NARROWER than its pool
   * index. Searching "ASTROCAT" returns only that token's pons-dot-family pools,
   * never its Uniswap v3 one, even though /pools/multi has the v3 pool with full
   * stats. So a miss here is expected and callers must have a fallback (see
   * lib/terminal/poolSearch.ts, which matches the PotatoPad launch feed).
   */
  async searchPools(query: string, opts?: { window?: Window; limit?: number }): Promise<PoolRow[]> {
    const window: Window = opts?.window ?? "24h";
    const limit = opts?.limit ?? 50;
    const resp = await cgGet<GtListResponse>("/search/pools", {
      query,
      network: this.network,
      include: "base_token,quote_token,dex",
    });
    return this.rowsFrom([resp], window, limit);
  }

  /**
   * Rows for a known set of pool addresses (GT's /pools/multi). Unlike the ranked
   * lists this reaches ANY indexed pool, however cold — which is how a PotatoPad
   * launch that the search index has never heard of still gets real volume/TVL
   * numbers instead of an on-chain-only husk. Chunked at 20 per call (the
   * endpoint's cap is 30, but the URL is address-heavy) and best-effort per
   * chunk: a failed chunk drops its pools rather than sinking the whole lookup.
   */
  async getPoolRows(pools: Address[], window: Window = "24h"): Promise<PoolRow[]> {
    if (pools.length === 0) return [];
    const chunks: Address[][] = [];
    for (let i = 0; i < pools.length; i += 20) chunks.push(pools.slice(i, i + 20));
    const settled = await Promise.allSettled(
      chunks.map((c) =>
        cgGet<GtListResponse>(`/networks/${this.network}/pools/multi/${c.join(",")}`, {
          include: "base_token,quote_token,dex",
        }),
      ),
    );
    const pages: GtListResponse[] = [];
    for (const r of settled) if (r.status === "fulfilled") pages.push(r.value);
    return this.rowsFrom(pages, window, pools.length);
  }

  async getPool(pool: Address, window: Window = "24h"): Promise<PoolDetail> {
    const resp = await cgGet<GtOneResponse>(`/networks/${this.network}/pools/${pool}`, {
      include: "base_token,quote_token,dex",
    });
    if (!resp.data) throw new Error(`pool ${pool} not found on ${this.network}`);
    const row = this.toRow(resp.data, window, buildTokenMap(resp.included));
    // Live tick/reserves come from RpcProvider (slot0) on the pool page; GT does
    // not carry them. Zero-filled here so the type is satisfied.
    return { ...row, tick: 0, sqrtPriceX96: "0", liquidity: "0", reserve0: "0", reserve1: "0" };
  }

  /**
   * Candles for the pool-page chart, from GT's pre-cleaned OHLCV feed (the same
   * one DexScreener consumes), so no ghost-candle/decimals cleaning is needed.
   * Returns up to 1000 candles ascending by time; `toSec` pages backward.
   */
  async getOhlcv(pool: Address, res: Resolution, fromSec = 0, toSec = 0): Promise<Candle[]> {
    const tf = OHLCV_TF[res] ?? OHLCV_TF["60"];
    const resp = await cgGet<{ data?: { attributes?: { ohlcv_list?: number[][] } } }>(
      `/networks/${this.network}/pools/${pool}/ohlcv/${tf.timeframe}`,
      { aggregate: tf.aggregate, limit: 1000, currency: "token", before_timestamp: toSec || undefined },
    );
    const list = resp.data?.attributes?.ohlcv_list ?? [];
    return list
      .map(([t, o, h, l, c, v]) => ({ time: t * 1000, open: o, high: h, low: l, close: c, volume: v }))
      .filter((c) => (!fromSec || c.time >= fromSec * 1000) && (!toSec || c.time <= toSec * 1000))
      .sort((a, b) => a.time - b.time);
  }

  /**
   * Recent trades for the pool-page Trades tab, from GT's trades feed (the same
   * one DexScreener shows). `kind` is buy/sell of the base token; the base-token
   * amount is derived from the USD volume and price so it needs no token metadata.
   */
  async getTrades(pool: Address, limit = 60): Promise<Trade[]> {
    const resp = await cgGet<{
      data?: {
        attributes?: {
          kind?: string;
          volume_in_usd?: string;
          price_to_in_usd?: string;
          price_from_in_usd?: string;
          block_timestamp?: string;
          tx_hash?: string;
          tx_from_address?: string;
        };
      }[];
    }>(`/networks/${this.network}/pools/${pool}/trades`, {});
    return (resp.data ?? []).slice(0, limit).map((t) => {
      const a = t.attributes ?? {};
      const priceUsd = num(a.price_to_in_usd) || num(a.price_from_in_usd);
      const amountUsd = num(a.volume_in_usd);
      return {
        time: a.block_timestamp ? Date.parse(a.block_timestamp) : 0,
        side: a.kind === "buy" ? "buy" : "sell",
        amountToken: priceUsd > 0 ? amountUsd / priceUsd : 0,
        amountUsd,
        priceUsd,
        txHash: (a.tx_hash ?? "0x0") as `0x${string}`,
        maker: (a.tx_from_address ?? ZERO_ADDR) as Address,
      } satisfies Trade;
    });
  }
}

const ZERO_ADDR = "0x0000000000000000000000000000000000000000" as const;
