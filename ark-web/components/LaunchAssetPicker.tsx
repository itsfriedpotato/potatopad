"use client";

import {useEffect, useRef, useState} from "react";
import {type Address} from "viem";
import {ARGUS_LAUNCH_PORTAL, ARC, ARGUS_TOKEN} from "@/lib/arc";
import {INITIAL_LAUNCH_ASSETS, launchAssetAbi, savedAssetAddresses, sameAsset, type LaunchAsset} from "@/lib/launchAssets";
import {resolveLogo} from "@/lib/board";
import {TokenAvatar} from "@/components/TokenAvatar";
import {parseAbi} from "viem";
import {publicClient} from "@/lib/swap";

/// 🔴 `logo()` IS NOT AN ERC-20 METHOD, which is why it is its own abi here the
/// same way lib/board.ts keeps it out of `erc20Abi`. A token that does not
/// implement it reverts, and that revert is ordinary: about a third of Arc
/// tokens expose no art at all and never will.
const logoAbi = parseAbi(["function logo() view returns (string)"]);

type Row = {asset: LaunchAsset; approval: "checking" | "approved" | "pending" | "unavailable"; logo: string | null};

export function LaunchAssetPicker({selected, account, disabled, onSelect, onStatus}: {
  selected: LaunchAsset; account?: Address | null; disabled: boolean;
  onSelect: (asset: LaunchAsset) => void;
  onStatus: (address: Address, approved: boolean, balance: bigint | null) => void;
}) {
  const [addresses, setAddresses] = useState<Address[]>(INITIAL_LAUNCH_ASSETS.map(a => a.address));
  const [rows, setRows] = useState<Row[]>(INITIAL_LAUNCH_ASSETS.map(asset => ({asset, approval: "checking", logo: null})));
  const [visibleCount, setVisibleCount] = useState(24);
  const callbacks = useRef({onStatus, onSelect}); callbacks.current = {onStatus, onSelect};
  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const response = await fetch("/api/launch-assets", {signal: AbortSignal.timeout(15_000)});
        if (!response.ok) return;
        const data = await response.json();
        const discovered = savedAssetAddresses(data.addresses, 512);
        if (alive) setAddresses(previous => {
          const added = discovered.filter(a => !previous.some(p => sameAsset(p, a)));
          return added.length ? [...previous, ...added] : previous;
        });
      } catch { /* seed tiles and manual imports still work */ }
    };
    void load(); const timer = setInterval(() => void load(), 30_000);
    return () => {alive = false; clearInterval(timer);};
  }, []);
  useEffect(() => {
    let alive = true;
    const load = async () => {
      const pc = publicClient();
      const next = await Promise.all(addresses.slice(0, visibleCount).map(async address => {
        const seed = INITIAL_LAUNCH_ASSETS.find(a => sameAsset(a.address, address));
        let asset: LaunchAsset = seed ?? {address, symbol: `${address.slice(0, 6)}…`, decimals: 18};
        try {
          // 🔴 THE ART IS READ, NOT MATCHED AGAINST A LIST. This used to render
          // a hardcoded file for exactly two addresses and the first letter of
          // the symbol for everything else, so the day the Safe approved a third
          // quote it appeared as a grey "A". A quote asset is a token like any
          // other and it knows its own art; the board has always read it this
          // way. `logo()` is caught rather than awaited with the rest, because
          // its revert is the ordinary case for a token without art and must not
          // take the tile down with it.
          // 🔴 USDC IS NOT ASKED, BECAUSE THE ANSWER CANNOT BE NO.
          //
          // It is the Portal's `defaultQuoteAsset`, and `revokeQuote` opens with
          // `if (quote == defaultQuoteAsset) revert DefaultQuoteNotRevocable();`
          // on both #6 and #7. So the approval is structurally permanent and the
          // read has exactly one possible answer.
          //
          // Which makes it worse than useless: it cannot inform, and it CAN
          // fail. A rate-limited or blinking endpoint turned the default tile
          // into "Awaiting approval" and disabled the only asset anybody
          // launches against, on a page whose whole job is launching. A read
          // whose only outcomes are "true" and "the launch button is dead" is
          // one to delete.
          const isDefaultQuote = sameAsset(address, ARC.USDC);
          const [approved, decimals, symbol, logoUri] = await Promise.all([
            isDefaultQuote
              ? Promise.resolve(true)
              : pc.readContract({address: ARGUS_LAUNCH_PORTAL, abi: launchAssetAbi, functionName: "quoteApproved", args: [address]}),
            pc.readContract({address, abi: launchAssetAbi, functionName: "decimals"}),
            pc.readContract({address, abi: launchAssetAbi, functionName: "symbol"}),
            pc.readContract({address, abi: logoAbi, functionName: "logo"}).catch(() => null),
          ]);
          if (decimals > 18 || !symbol.trim()) throw new Error("Unsupported metadata");
          asset = {address, decimals, symbol: seed?.symbol ?? symbol.slice(0, 24)};
          if (alive && sameAsset(address, selected.address)) {
            const balance = account ? await pc.readContract({address, abi: launchAssetAbi, functionName: "balanceOf", args: [account]}).catch(() => null) : null;
            if (alive) callbacks.current.onStatus(address, approved, balance);
          }
          return {asset, approval: approved ? "approved" : "pending", logo: resolveLogo(logoUri)} as Row;
        } catch {
          if (alive && sameAsset(address, selected.address)) callbacks.current.onStatus(address, false, null);
          return {asset, approval: "unavailable", logo: null} as Row;
        }
      }));
      if (alive) setRows(next);
    };
    void load(); const timer = setInterval(() => void load(), 30_000);
    return () => {alive = false; clearInterval(timer);};
  }, [addresses, selected.address, account, visibleCount]);

  return <section className="mt-5" aria-labelledby="paired-asset-heading">
    <h2 id="paired-asset-heading" className="mb-3 font-mono text-xs font-bold uppercase tracking-[0.16em]">Paired asset</h2>
    <div className="flex flex-wrap gap-3" role="group" aria-label="Paired asset">
      {rows.map(({asset, approval, logo}) => {
        const active = sameAsset(selected.address, asset.address);
        // Our own two, shipped as files. Everything else draws its own logo().
        const pinned = sameAsset(asset.address, ARC.USDC) ? "/quote/usdc.png"
          : sameAsset(asset.address, ARGUS_TOKEN) ? "/quote/argus.png"
          : null;
        return <button type="button" key={asset.address} aria-pressed={active} disabled={disabled || approval !== "approved"}
          // The truncated address used to sit under the symbol. Two approved
          // quotes do not need disambiguating by hex, and a half-address is not
          // checkable anyway: anyone verifying one wants all forty characters.
          // It stays as `title`, which is where the full value lives.
          onClick={() => callbacks.current.onSelect(asset)} title={asset.address}
          className={`min-w-[150px] border px-4 py-3 text-left transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold disabled:opacity-50 ${active ? "border-gain bg-gain/10 text-gain" : "border-line bg-nav text-bone hover:border-gold"}`}>
          <span className="flex items-center gap-3">
            {/* TokenAvatar already owns every case this needs: an optimized host
                versus one the browser fetches itself, an onError that falls back
                rather than leaving a broken image, and a monogram tinted off the
                ADDRESS rather than the symbol, because symbols are not unique on
                Arc. Reusing it means a quote tile and a board row cannot draw the
                same token two different ways.

                The two pinned files stay for USDC and ARGUS: USDC's 6dp view has
                no `logo()` to read, and pinning our own token's art keeps a
                remote gateway out of the one tile that is always on screen. */}
            {/* 🔴 THE PINNED FILES DO NOT GO THROUGH TokenAvatar, AND THAT IS
                NOT AN INCONSISTENCY. `usableSrc` in lib/logo.ts requires an
                absolute https URL and rejects everything else: `new URL()` on a
                root-relative path throws, so "/quote/usdc.png" resolves to null
                and the avatar draws a monogram. I shipped exactly that to
                staging and USDC and ARGUS both fell back to "US" and "AR".

                Widening `usableSrc` would be the wrong fix. Its strictness is
                load-bearing for REMOTE art: it refuses non-https, localhost, IP
                literals and dotless hosts, and those rules exist because that
                input comes from a token's own `logo()` and is attacker-chosen.
                A file we ship needs none of it, so it takes the plain img the
                picker always used. */}
            {pinned ? (
              <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-white/10">
                <img src={pinned} alt="" className="h-8 w-8 object-contain" />
              </span>
            ) : (
              <TokenAvatar src={logo} symbol={asset.symbol} address={asset.address} size={32} />
            )}
            <span className="max-w-[180px] break-all font-mono font-bold tracking-wider">{asset.symbol}</span>
          </span>
          {approval !== "approved" && <span className="mt-1 block text-[11px]">{approval === "pending" ? "Awaiting approval" : approval === "checking" ? "Checking approval…" : "Could not verify"}</span>}
        </button>;
      })}
    </div>
    {addresses.length > visibleCount && <button type="button" disabled={disabled} onClick={() => setVisibleCount(n => n + 24)} className="mt-3 text-xs underline">Show more assets</button>}
  </section>;
}
