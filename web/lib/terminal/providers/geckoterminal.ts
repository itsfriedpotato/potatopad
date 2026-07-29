import type { Address } from "viem";
import { cgGet, gtNetwork } from "@/lib/terminal/coingecko";
import type {
  ListPoolsOptions,
  PoolDataProvider,
  PoolDetail,
  PoolRow,
  PoolTab,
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
}
interface GtPoolAttributes {
  address: string;
  name: string;
  pool_created_at?: string;
  base_token_price_usd?: string;
  base_token_price_quote_token?: string;
  reserve_in_usd?: string;
  volume_usd?: GtWindowed;
  transactions?: { m5?: GtTxWindow; h1?: GtTxWindow; h6?: GtTxWindow; h24?: GtTxWindow };
}
interface GtRelationshipRef {
  data?: { id?: string };
}
interface GtPool {
  attributes: GtPoolAttributes;
  relationships?: { base_token?: GtRelationshipRef; quote_token?: GtRelationshipRef };
}
interface GtListResponse {
  data?: GtPool[];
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

const PATH_BY_TAB: Record<PoolTab, string> = {
  top: "/pools",
  trending: "/trending_pools",
  new: "/new_pools",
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

  private toRow(p: GtPool, window: Window): PoolRow {
    const a = p.attributes;
    const { sym0, sym1, feeTier } = parseName(a.name ?? "");
    const volumeUsd = windowVolume(a.volume_usd, window);
    const createdMs = a.pool_created_at ? Date.parse(a.pool_created_at) : NaN;
    return {
      address: (a.address ?? "").toLowerCase() as Address,
      token0: { address: addrFromRel(p.relationships?.base_token), symbol: sym0, decimals: 18 },
      token1: { address: addrFromRel(p.relationships?.quote_token), symbol: sym1, decimals: 18 },
      feeTier,
      tickSpacing: TICK_SPACING[feeTier] ?? 200,
      createdBlock: 0, // GT does not expose the creation block; not needed for the screener
      ageMs: Number.isFinite(createdMs) ? Math.max(0, Date.now() - createdMs) : 0,
      priceToken1PerToken0: num(a.base_token_price_quote_token),
      priceUsd: num(a.base_token_price_usd),
      tvlUsd: num(a.reserve_in_usd),
      feesUsd: (volumeUsd * feeTier) / 1_000_000, // volume x fee fraction (feeTier/1e6)
      volumeUsd,
      txns: windowTxns(a.transactions, window),
      sparkline: [], // Phase 1: batch OHLCV per pool; empty until then
      window,
    };
  }

  async listPools(opts?: ListPoolsOptions): Promise<PoolRow[]> {
    const tab: PoolTab = opts?.tab ?? "top";
    const window: Window = opts?.window ?? "24h";
    const limit = opts?.limit ?? 100;
    const path = `/networks/${this.network}${PATH_BY_TAB[tab]}`;

    // GT returns 20 rows/page. Page until we have `limit` (or a short/empty page).
    // The free host caps at page 10 (200); a Pro key goes deeper.
    const rows: PoolRow[] = [];
    const maxPages = Math.min(Math.ceil(limit / 20), 25);
    for (let page = 1; page <= maxPages; page++) {
      let resp: GtListResponse;
      try {
        resp = await cgGet<GtListResponse>(path, {
          page,
          sort: tab === "top" ? "h24_volume_usd_desc" : undefined,
        });
      } catch {
        break; // page cap (401) or transient error — return what we have
      }
      const data = resp.data ?? [];
      for (const p of data) rows.push(this.toRow(p, window));
      if (data.length < 20) break;
      if (rows.length >= limit) break;
    }
    return rows.slice(0, limit);
  }

  async getPool(pool: Address, window: Window = "24h"): Promise<PoolDetail> {
    const resp = await cgGet<{ data?: GtPool }>(`/networks/${this.network}/pools/${pool}`);
    if (!resp.data) throw new Error(`pool ${pool} not found on ${this.network}`);
    const row = this.toRow(resp.data, window);
    // Live tick/reserves come from RpcProvider (slot0) on the pool page; GT does
    // not carry them. Zero-filled here so the type is satisfied for Phase 0.
    return { ...row, tick: 0, sqrtPriceX96: 0n, liquidity: 0n, reserve0: 0n, reserve1: 0n };
  }
}
