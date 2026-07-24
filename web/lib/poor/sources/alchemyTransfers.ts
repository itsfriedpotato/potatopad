// Alchemy `alchemy_getAssetTransfers` source for the poor-wallet classifier.
// Box-side only (never shipped to the client — carries the API key).
//
// Two paginated calls (from + to) per wallet return every native-ETH and
// ERC-20 leg — the fast path: seconds per wallet, no block scanning. The
// native ("external") legs are what captures router-unwrapped sells.

import { NATIVE, type RawTransfer } from "../classify";

export interface AlchemySourceOptions {
  /** Full Alchemy endpoint INCLUDING the key (…/v2/<key>). */
  url: string;
  /** Page size (max 1000). */
  pageSize?: number;
  /** Max pages per direction (safety valve for huge wallets). */
  maxPages?: number;
}

interface AlchemyTransfer {
  hash: string;
  blockNum: string;
  from: string;
  to: string | null;
  value: number | null;
  category: string;
  asset: string | null;
  rawContract?: { value?: string | null; address?: string | null } | null;
}

async function fetchDirection(
  wallet: string,
  key: "fromAddress" | "toAddress",
  opts: AlchemySourceOptions,
): Promise<RawTransfer[]> {
  const out: RawTransfer[] = [];
  const pageSize = opts.pageSize ?? 1000;
  const maxPages = opts.maxPages ?? 50;
  let pageKey: string | undefined;
  for (let page = 0; page < maxPages; page++) {
    const params: Record<string, unknown> = {
      [key]: wallet,
      category: ["external", "erc20"],
      withMetadata: false,
      excludeZeroValue: true,
      maxCount: "0x" + pageSize.toString(16),
      order: "asc",
    };
    if (pageKey) params.pageKey = pageKey;
    const res = await fetch(opts.url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "alchemy_getAssetTransfers", params: [params] }),
    });
    if (!res.ok) throw new Error(`alchemy_getAssetTransfers HTTP ${res.status}`);
    const json = (await res.json()) as {
      error?: { message: string };
      result?: { transfers: AlchemyTransfer[]; pageKey?: string };
    };
    if (json.error) throw new Error(`alchemy_getAssetTransfers: ${json.error.message}`);
    const r = json.result;
    if (!r) break;
    for (const t of r.transfers) {
      if (!t.to) continue;
      if (t.category === "external") {
        if (t.value == null) continue;
        out.push({
          txHash: t.hash,
          blockNumber: parseInt(t.blockNum, 16),
          token: NATIVE,
          from: t.from,
          to: t.to,
          value: BigInt(Math.round(t.value * 1e18)),
        });
      } else if (t.category === "erc20") {
        const token = (t.rawContract?.address ?? "").toLowerCase();
        const raw = t.rawContract?.value;
        if (!token || !raw) continue;
        out.push({
          txHash: t.hash,
          blockNumber: parseInt(t.blockNum, 16),
          token,
          from: t.from,
          to: t.to,
          value: BigInt(raw),
        });
      }
    }
    if (!r.pageKey) break;
    pageKey = r.pageKey;
  }
  return out;
}

/** All native + ERC-20 transfer legs for `wallet`, ascending. */
export async function fetchWalletTransfers(
  wallet: string,
  opts: AlchemySourceOptions,
): Promise<RawTransfer[]> {
  const [out, inc] = await Promise.all([
    fetchDirection(wallet, "fromAddress", opts),
    fetchDirection(wallet, "toAddress", opts),
  ]);
  return [...out, ...inc].sort((a, b) => a.blockNumber - b.blockNumber);
}
