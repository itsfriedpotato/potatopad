"use client";

import {useEffect, useRef, useState} from "react";
import {getAddress, isAddress, type Address} from "viem";
import {ARGUS_LAUNCH_PORTAL, ARC, ARGUS_TOKEN} from "@/lib/arc";
import {INITIAL_LAUNCH_ASSETS, launchAssetAbi, savedAssetAddresses, sameAsset, type LaunchAsset} from "@/lib/launchAssets";
import {publicClient} from "@/lib/swap";

type Row = {asset: LaunchAsset; approval: "checking" | "approved" | "pending" | "unavailable"};
const key = `argus:launch-assets:${ARGUS_LAUNCH_PORTAL.toLowerCase()}`;

export function LaunchAssetPicker({selected, account, disabled, onSelect, onStatus}: {
  selected: LaunchAsset; account?: Address | null; disabled: boolean;
  onSelect: (asset: LaunchAsset) => void;
  onStatus: (address: Address, approved: boolean, balance: bigint | null) => void;
}) {
  const [addresses, setAddresses] = useState<Address[]>(INITIAL_LAUNCH_ASSETS.map(a => a.address));
  const [rows, setRows] = useState<Row[]>(INITIAL_LAUNCH_ASSETS.map(asset => ({asset, approval: "checking"})));
  const [input, setInput] = useState("");
  const [note, setNote] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [visibleCount, setVisibleCount] = useState(24);
  const callbacks = useRef({onStatus, onSelect}); callbacks.current = {onStatus, onSelect};
  useEffect(() => {
    try { setAddresses(a => savedAssetAddresses([...a, ...savedAssetAddresses(JSON.parse(localStorage.getItem(key) || "[]"))])); } catch { /* storage is optional */ }
  }, []);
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
  }, [refresh]);
  useEffect(() => {
    let alive = true;
    const load = async () => {
      const pc = publicClient();
      const next = await Promise.all(addresses.slice(0, visibleCount).map(async address => {
        const seed = INITIAL_LAUNCH_ASSETS.find(a => sameAsset(a.address, address));
        let asset: LaunchAsset = seed ?? {address, symbol: `${address.slice(0, 6)}…`, decimals: 18};
        try {
          const [approved, decimals, symbol] = await Promise.all([
            pc.readContract({address: ARGUS_LAUNCH_PORTAL, abi: launchAssetAbi, functionName: "quoteApproved", args: [address]}),
            pc.readContract({address, abi: launchAssetAbi, functionName: "decimals"}),
            pc.readContract({address, abi: launchAssetAbi, functionName: "symbol"}),
          ]);
          if (decimals > 18 || !symbol.trim()) throw new Error("Unsupported metadata");
          asset = {address, decimals, symbol: seed?.symbol ?? symbol.slice(0, 24)};
          if (alive && sameAsset(address, selected.address)) {
            const balance = account ? await pc.readContract({address, abi: launchAssetAbi, functionName: "balanceOf", args: [account]}).catch(() => null) : null;
            if (alive) callbacks.current.onStatus(address, approved, balance);
          }
          return {asset, approval: approved ? "approved" : "pending"} as Row;
        } catch {
          if (alive && sameAsset(address, selected.address)) callbacks.current.onStatus(address, false, null);
          return {asset, approval: "unavailable"} as Row;
        }
      }));
      if (alive) setRows(next);
    };
    void load(); const timer = setInterval(() => void load(), 30_000);
    return () => {alive = false; clearInterval(timer);};
  }, [addresses, selected.address, account, refresh, visibleCount]);

  function add() {
    if (!isAddress(input.trim())) {setNote("Enter a valid token contract address on Arc."); return;}
    const address = getAddress(input.trim());
    if (addresses.some(a => sameAsset(a, address))) {setNote("That asset is already shown."); return;}
    const next = [...addresses.slice(0, 2), address, ...addresses.slice(2)]; setAddresses(next); setInput("");
    try {localStorage.setItem(key, JSON.stringify(next));} catch { /* optional */ }
    setNote("Address added for checking. It becomes selectable only after approval on this Portal.");
  }
  return <section className="mb-8 border-b border-line pb-8" aria-labelledby="paired-asset-heading">
    <p className="mb-5 text-sm leading-relaxed text-muted">Choose what people use to buy your token.</p>
    <h2 id="paired-asset-heading" className="mb-3 font-mono text-xs font-bold uppercase tracking-[0.16em]">Paired asset</h2>
    <div className="flex flex-wrap gap-3" role="group" aria-label="Paired asset">
      {rows.map(({asset, approval}) => {
        const active = sameAsset(selected.address, asset.address);
        return <button type="button" key={asset.address} aria-pressed={active} disabled={disabled || approval !== "approved"}
          onClick={() => callbacks.current.onSelect(asset)} title={asset.address}
          className={`min-w-[150px] border px-4 py-3 text-left transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold disabled:opacity-50 ${active ? "border-gain bg-gain/10 text-gain" : "border-line bg-nav text-bone hover:border-gold"}`}>
          <span className="flex items-center gap-3"><span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-white/10 font-bold">{sameAsset(asset.address, ARC.USDC) || sameAsset(asset.address, ARGUS_TOKEN)
              ? <img src={sameAsset(asset.address, ARC.USDC) ? "/quote/usdc.png" : "/brand/ark-logo.png"} alt="" className="h-8 w-8 object-contain" />
              : asset.symbol.slice(0, 1)}</span><span className="max-w-[180px] break-all font-mono font-bold tracking-wider">{asset.symbol}</span></span>
          <span className="mt-2 block font-mono text-[10px]">{asset.address.slice(0, 6)}…{asset.address.slice(-4)}</span>
          {approval !== "approved" && <span className="mt-1 block text-[11px]">{approval === "pending" ? "Awaiting approval" : approval === "checking" ? "Checking approval…" : "Could not verify"}</span>}
        </button>;
      })}
    </div>
    {addresses.length > visibleCount && <button type="button" disabled={disabled} onClick={() => setVisibleCount(n => n + 24)} className="mt-3 text-xs underline">Show more assets</button>}
    <div className="mt-5 flex flex-wrap gap-2">
      <input aria-label="Additional quote token contract address" value={input} onChange={e => setInput(e.target.value)} disabled={disabled}
        placeholder="Add a token contract address" className="min-w-0 basis-full sm:basis-auto flex-1 rounded border border-line bg-nav px-3 py-2 font-mono text-xs" />
      <button type="button" disabled={disabled} onClick={add} className="border border-line px-3 py-2 text-xs">Check asset</button>
      <button type="button" disabled={disabled} onClick={() => setRefresh(r => r + 1)} className="border border-line px-3 py-2 text-xs">Refresh approvals</button>
    </div>
    <p className="mt-2 text-xs leading-relaxed text-muted">Newly approved assets appear here automatically. You can also check a contract address. It becomes selectable after Safe approval or completed automatic admission; checking an address does not submit a verification request.</p>
    {note && <p role="status" className="mt-2 text-xs text-muted">{note}</p>}
  </section>;
}
