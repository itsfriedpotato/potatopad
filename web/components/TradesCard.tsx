"use client";

// Recent Trades: the last ~40 buys and sells for this token's Uniswap V3 pool,
// read from the server-side cached /api/trades scan (see lib/trades.ts). Styled
// to the warm-gold system, scrolls horizontally on mobile, and filters by side
// and minimum USD size client-side.

import { ArrowLeftRight } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { getAddress, isAddress, type Address } from "viem";
import { txUrl, ZERO_ADDRESS } from "@/lib/config";
import { formatUsd, imageProxyCandidates, shortAddress, timeAgo } from "@/lib/format";
import { useProfiles, type Profile } from "@/lib/profile/useProfile";
import { useRecentTrades, type Trade } from "@/lib/trades";

type SideFilter = "all" | "buy" | "sell";

/** How many (filtered) trades render per page. */
const PAGE_SIZE = 15;

/**
 * A trader's avatar. Base layer is a deterministic blue-violet gradient (the identicon
 * fallback); when the wallet is a registered user with a claimed picture, the
 * IPFS avatar fades in over it, proxied through /api/img via imageProxyCandidates
 * so a raw ipfs:// URI never hits an <img> directly.
 */
function AccountAvatar({ address, avatarUrl }: { address: string; avatarUrl?: string | null }) {
  const h = useMemo(() => {
    let acc = 0;
    const s = address.toLowerCase();
    for (let i = 0; i < s.length; i++) acc = (acc * 31 + s.charCodeAt(i)) | 0;
    return Math.abs(acc);
  }, [address]);
  // Arc's blue-to-violet arc (validator-blue 214 through quantum-plum 267),
  // not the old 24-49 warm-gold band. Nothing is drawn on top of this disc, so
  // unlike the token tile it stays mid-dark and reads as a filled mark at 20px.
  const hue1 = 214 + (h % 54);
  const hue2 = 214 + ((h >> 8) % 54);
  const angle = h % 360;

  const candidates = useMemo(() => imageProxyCandidates(avatarUrl), [avatarUrl]);
  const [idx, setIdx] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const src = idx < candidates.length ? candidates[idx] : undefined;

  return (
    <span
      className="relative inline-block h-5 w-5 shrink-0 overflow-hidden rounded-full border border-[#D5E0E7]"
      style={{
        background: `linear-gradient(${angle}deg, hsl(${hue1} 42% 46%), hsl(${hue2} 46% 30%))`,
      }}
      aria-hidden
    >
      {src && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          key={src}
          src={src}
          alt=""
          className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-200 ${
            loaded ? "opacity-100" : "opacity-0"
          }`}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onLoad={() => setLoaded(true)}
          onError={() => {
            setLoaded(false);
            setIdx((i) => i + 1);
          }}
        />
      )}
    </span>
  );
}

const TH = "px-3 py-2 text-left text-[10px] font-medium uppercase tracking-[0.12em] text-[#41464C] whitespace-nowrap";
const TD = "px-3 py-2.5 whitespace-nowrap align-middle";

/**
 * A registered trader's account links to their planter/profile page. Guard
 * getAddress so a malformed account can never throw: bail to null (plain text)
 * when it isn't a valid address. Same route + guarding as TokenCard/TokenHeaderCard.
 */
function profileHref(account: string): string | null {
  if (!isAddress(account)) return null;
  try {
    return `/creator/${getAddress(account)}`;
  } catch {
    return null;
  }
}

export function TradesCard({
  token,
  pool,
  chainId,
  symbol,
  creator,
  embedded = false,
}: {
  token: Address;
  pool: Address;
  chainId: number;
  symbol: string;
  // The token's creator wallet. When a trade's account matches, that row gets a
  // small "creator" badge in the account cell (mirrors the holders list pill).
  creator?: Address;
  // When embedded (e.g. inside TokenActivityPanel), drop the outer `.card`
  // wrapper and the "Trades" title/subtitle. The host card + tab label supply
  // those; we keep only the filter controls and the table.
  embedded?: boolean;
}) {
  const [side, setSide] = useState<SideFilter>("all");
  // Raw string so a decimal like "0.5" is typeable; parsed for filtering below.
  const [minUsdInput, setMinUsdInput] = useState<string>("");
  const [page, setPage] = useState(1);
  const { trades, isLoading, unavailable } = useRecentTrades(token, pool, chainId);

  const filtered = useMemo(() => {
    const parsed = Number(minUsdInput);
    const minUsd = Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
    return trades.filter(
      (t) => (side === "all" || t.type === side) && t.amountUsd >= minUsd,
    );
  }, [trades, side, minUsdInput]);

  // Client-side pagination over the already-fetched trades. `currentPage` clamps
  // `page` so a background refetch that shrinks the list can never slice out of
  // range (and never leaves the user stranded past the last page). Filter changes
  // reset `page` to 1 synchronously in the control handlers, no effect needed.
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const paged = useMemo(
    () => filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE),
    [filtered, currentPage],
  );

  // ONE batched profile request for every wallet on the visible page, never one
  // per row. React Query caches per address-set, so paging back is instant.
  const pageAddresses = useMemo(
    () => [...new Set(paged.map((t) => t.account.toLowerCase()))],
    [paged],
  );
  const { data: profiles } = useProfiles(pageAddresses);

  // Rules of hooks: every hook above runs before this early return.
  if (pool === ZERO_ADDRESS) return null;

  const hasRows = filtered.length > 0;

  // Filter controls (side + minimum USD size). Shared by both render modes.
  const controls = (
    <div className="flex items-center gap-2">
      <select
        value={side}
        onChange={(e) => {
          setSide(e.target.value as SideFilter);
          setPage(1);
        }}
        className="rounded-md border border-[#D5E0E7] bg-[#F4F6F8] px-2 py-1.5 text-xs text-[#41464C] outline-none transition-colors hover:border-[#664C88] focus:border-[#664C88]"
        aria-label="Filter trades by side"
      >
        <option value="all">All trades</option>
        <option value="buy">Buys</option>
        <option value="sell">Sells</option>
      </select>
      <div className="flex items-center rounded-md border border-[#D5E0E7] bg-[#F4F6F8] px-2 py-1.5 transition-colors focus-within:border-[#664C88]">
        <span className="mr-1 text-xs text-[#41464C]">$</span>
        <input
          type="number"
          min={0}
          inputMode="decimal"
          value={minUsdInput}
          onChange={(e) => {
            setMinUsdInput(e.target.value);
            setPage(1);
          }}
          placeholder="Min size"
          className="w-20 bg-transparent text-xs tabular-nums text-[#1B3158] placeholder-[#41464C] outline-none"
          aria-label="Minimum trade size in USD"
        />
      </div>
    </div>
  );

  const body = (
    <>
      {/* table: the overflow container scrolls on mobile so the page never widens */}
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[560px] border-collapse text-sm">
          <thead>
            <tr className="border-b border-[#D5E0E7]">
              <th className={TH}>Account</th>
              <th className={TH}>Type</th>
              <th className={TH}>Amount</th>
              <th className={TH}>Market Cap</th>
              <th className={TH}>Time</th>
              <th className={TH}>Txn</th>
            </tr>
          </thead>
          <tbody>
            {isLoading && trades.length === 0
              ? Array.from({ length: 6 }).map((_, i) => (
                  <tr key={`sk-${i}`} className="border-b border-[#D5E0E7]">
                    {Array.from({ length: 6 }).map((__, j) => (
                      <td key={j} className={TD}>
                        <div className="h-3.5 w-16 animate-pulse rounded bg-[#F4F6F8]" />
                      </td>
                    ))}
                  </tr>
                ))
              : paged.map((t) => (
                  <TradeRow
                    key={`${t.txHash}-${t.blockNumber}-${t.account}`}
                    t={t}
                    chainId={chainId}
                    creator={creator}
                    profile={profiles?.[t.account.toLowerCase()]}
                  />
                ))}
          </tbody>
        </table>
      </div>

      {/* pagination: only when the filtered set spans more than one page */}
      {filtered.length > PAGE_SIZE && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <span className="text-[11px] tabular-nums text-[#41464C]">
            {`Showing ${(currentPage - 1) * PAGE_SIZE + 1}-${Math.min(
              currentPage * PAGE_SIZE,
              filtered.length,
            )} of ${filtered.length}`}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPage(Math.max(1, currentPage - 1))}
              disabled={currentPage <= 1}
              className="inline-flex min-h-[40px] items-center rounded-md border border-[#D5E0E7] bg-[#F4F6F8] px-3 py-2 text-xs text-[#41464C] transition-colors hover:border-[#664C88] hover:text-[#4F3A6B] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-[#D5E0E7] disabled:hover:text-[#41464C] sm:min-h-[34px] sm:py-1.5"
              aria-label="Previous page of trades"
            >
              Prev
            </button>
            <span className="min-w-[84px] text-center text-[11px] tabular-nums text-[#41464C]">
              {`Page ${currentPage} of ${totalPages}`}
            </span>
            <button
              type="button"
              onClick={() => setPage(Math.min(totalPages, currentPage + 1))}
              disabled={currentPage >= totalPages}
              className="inline-flex min-h-[40px] items-center rounded-md border border-[#D5E0E7] bg-[#F4F6F8] px-3 py-2 text-xs text-[#41464C] transition-colors hover:border-[#664C88] hover:text-[#4F3A6B] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-[#D5E0E7] disabled:hover:text-[#41464C] sm:min-h-[34px] sm:py-1.5"
              aria-label="Next page of trades"
            >
              Next
            </button>
          </div>
        </div>
      )}

      {/* empty / unavailable states, in-card and graceful */}
      {!isLoading && !hasRows && (
        <p className="mt-4 text-center text-xs text-[#41464C]">
          {unavailable
            ? "Trade history is unavailable right now. Please try again shortly."
            : trades.length > 0
              ? "No trades match your filters."
              : `No trades yet for ${symbol}.`}
        </p>
      )}
    </>
  );

  // Embedded: no card wrapper, no title/subtitle. Keep the filter controls
  // (right-aligned) and the table; the host panel supplies the card + label.
  if (embedded) {
    return (
      <div>
        <div className="mt-4 flex flex-wrap items-center justify-end gap-3">{controls}</div>
        {body}
      </div>
    );
  }

  return (
    <div className="card p-5">
      {/* header: title + subtitle on the left, controls on the right */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 font-bold text-[#1B3158]">
            <ArrowLeftRight className="h-4 w-4 text-[#4F3A6B]" />
            Trades
          </h3>
          <p className="mt-1 text-[11px] text-[#41464C]">
            Recent buy and sell activity for this coin.
          </p>
        </div>
        {controls}
      </div>
      {body}
    </div>
  );
}

function TradeRow({
  t,
  chainId,
  creator,
  profile,
}: {
  t: Trade;
  chainId: number;
  creator?: Address;
  profile?: Profile;
}) {
  const isBuy = t.type === "buy";
  const explorer = txUrl(chainId, t.txHash);
  // Only a wallet that CLAIMED a name (isCustom) is a registered user; the store
  // always synthesizes a derived name otherwise, so gate on isCustom and fall
  // back to the short address for everyone else.
  const registered = !!profile?.isCustom;
  const displayName = registered ? profile!.username : shortAddress(t.account);
  // Registered traders link to their profile; everyone else stays plain text.
  // The guard means a bad address just yields null (no link), never a throw.
  const href = registered ? profileHref(t.account) : null;
  // Badge the row when the trader is the token's creator. Guard against a
  // missing or zero-address creator so unknown-creator tokens never mis-badge.
  const isCreator =
    !!creator &&
    creator !== ZERO_ADDRESS &&
    t.account.toLowerCase() === creator.toLowerCase();
  return (
    <tr className="border-b border-[#D5E0E7] transition-colors hover:bg-[#F4F6F8]">
      <td className={TD}>
        <span className="flex items-center gap-2" title={t.account}>
          {(() => {
            const identity = (
              <>
                <AccountAvatar address={t.account} avatarUrl={profile?.avatarUrl} />
                <span
                  // Mono only when this is actually an address. A registered
                  // trader's username is a name, and names are not hashes.
                  className={`max-w-[140px] truncate text-xs text-[#41464C]${
                    registered ? "" : " font-mono"
                  }${href ? " transition-colors group-hover/acct:text-[#4F3A6B]" : ""}`}
                >
                  {displayName}
                </span>
              </>
            );
            return href ? (
              <Link href={href} className="group/acct flex min-w-0 items-center gap-2">
                {identity}
              </Link>
            ) : (
              identity
            );
          })()}
          {isCreator && (
            <span className="ml-0.5 inline-flex shrink-0 items-center gap-0.5 rounded bg-[#2F578C]/10 px-1.5 py-0.5 text-[10px] font-semibold text-[#2F578C]">
              creator
            </span>
          )}
        </span>
      </td>
      <td className={TD}>
        <span
          className={`text-xs font-semibold uppercase tracking-[0.12em] ${
            isBuy ? "text-[#2F578C]" : "text-[#702718]"
          }`}
        >
          {isBuy ? "Buy" : "Sell"}
        </span>
      </td>
      <td className={TD}>
        <span
          className={`text-sm tabular-nums ${isBuy ? "text-[#2F578C]" : "text-[#702718]"}`}
        >
          {formatUsd(t.amountUsd)}
        </span>
      </td>
      <td className={TD}>
        <span className="text-sm tabular-nums text-[#1B3158]">
          {formatUsd(t.marketCapUsd)}
        </span>
      </td>
      <td className={TD}>
        <span className="text-xs tabular-nums text-[#41464C]">{timeAgo(t.timestamp)}</span>
      </td>
      <td className={TD}>
        {explorer ? (
          <a
            href={explorer}
            target="_blank"
            rel="noopener noreferrer"
            className="font-mono text-xs text-[#41464C] underline decoration-[#D5E0E7] underline-offset-2 transition-colors hover:text-[#4F3A6B]"
          >
            {shortAddress(t.txHash)}
          </a>
        ) : (
          <span className="font-mono text-xs text-[#41464C]">{shortAddress(t.txHash)}</span>
        )}
      </td>
    </tr>
  );
}
