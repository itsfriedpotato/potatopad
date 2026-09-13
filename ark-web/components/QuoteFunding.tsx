"use client";
import {useEffect, useRef, useState} from "react";
import {formatUnits, type Address} from "viem";
import {ARC, ARGUS_LAUNCH_PORTAL, arc, formatUsd} from "@/lib/arc";
import {assetAmount, isUsdcAsset, launchAssetAbi, sameAsset, type LaunchAsset} from "@/lib/launchAssets";
import {FUNDING_GAS_RESERVE, FUNDING_ROUTES, fundingCall, fundingQuote, fundingReceived, pendingFunding, type FundingPending, type FundingQuote} from "@/lib/quoteFunding";
import {isRejection, quoteTokenAbi} from "@/lib/quotedLaunch";
import {ensureArc, gasParams, publicClient, SWAP_ROUTER, walletClient, walletPublicClient} from "@/lib/swap";
import {useWallet} from "@/lib/wallet";

const storageKey = `argus:funding:${arc.id}:${ARGUS_LAUNCH_PORTAL.toLowerCase()}`;
export function QuoteFunding({asset, disabled, approved, onLock, onFunded}: {
  asset: LaunchAsset; disabled: boolean; approved: boolean;
  onLock: (locked: boolean) => void; onFunded: (asset: LaunchAsset, account: Address, amount: bigint) => void;
}) {
  const {chosen, account} = useWallet();
  const [amount, setAmount] = useState("");
  const [quote, setQuote] = useState<FundingQuote | null>(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<FundingPending | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const context = useRef({asset, account, onLock, onFunded}); context.current = {asset, account, onLock, onFunded};
  const inFlight = useRef(false);
  const sameContext = (q: {asset: LaunchAsset; account: Address}) => sameAsset(context.current.asset.address, q.asset.address) && !!context.current.account && sameAsset(context.current.account, q.account);
  useEffect(() => {
    try {const p = pendingFunding(JSON.parse(localStorage.getItem(storageKey) || "null")); if (p) setPending(p);} catch { /* optional */ }
  }, []);
  useEffect(() => {context.current.onLock(busy || pending !== null);}, [busy, pending]);
  useEffect(() => {setQuote(null); setAmount(""); setError(""); setMessage("");}, [asset.address, account]);
  function save(p: FundingPending | null) {
    setPending(p);
    try {if (p) localStorage.setItem(storageKey, JSON.stringify(p)); else localStorage.removeItem(storageKey);} catch { /* still locked in memory */ }
  }
  async function check(p: FundingPending, wait: boolean) {
    const hash = p.hash;
    if (!hash) {setMessage("The wallet did not return a transaction hash. Check its activity before retrying funding or launching."); return false;}
    const pc = publicClient(); const witness = walletPublicClient(chosen?.provider) ?? pc;
    const receipt = await (wait ? witness.waitForTransactionReceipt({hash, timeout: 90_000}) : pc.getTransactionReceipt({hash})).catch(() => null);
    if (!receipt) {setMessage("Transaction is not confirmed yet. Check its status before sending another swap or launching."); return false;}
    if (receipt.status !== "success") {save(null); setQuote(null); throw new Error(`${p.stage === "swap" ? "Swap" : "Approval"} reverted. No launch was sent. Preview again to retry.`);}
    if (p.stage === "swap") {
      const received = fundingReceived(receipt.logs, p.asset.address, p.account);
      if (received <= 0n) {save(null); setQuote(null); throw new Error("Swap confirmed but its received amount could not be verified. Check the transaction and your quote balance before launching.");}
      setMessage(`Swap confirmed: ${formatUnits(received, p.asset.decimals)} ${p.asset.symbol} received. Review the dev buy below, then confirm launch separately.`);
      if (sameContext(p)) context.current.onFunded(p.asset, p.account, received);
      else setMessage(`Swap confirmed for ${p.account}. Switch back to that account and asset to use its balance.`);
      setQuote(null); setAmount("");
    } else setMessage("USDC approval confirmed.");
    save(null); return true;
  }
  async function preview() {
    if (inFlight.current || pending || !account || !approved) return;
    inFlight.current = true; setBusy(true); setError(""); setMessage(""); setQuote(null);
    const owner = account, selected = asset;
    try {
      const q = await fundingQuote(publicClient(), selected, owner, assetAmount(amount, 6));
      if (sameContext(q)) setQuote(q);
    } catch (e) {setError(e instanceof Error ? e.message : "Could not quote this swap.");}
    finally {inFlight.current = false; setBusy(false);}
  }
  async function send() {
    if (inFlight.current || pending || !quote || !sameContext(quote)) return;
    inFlight.current = true; setBusy(true); setError(""); setMessage("");
    const q = quote;
    try {
      const pc = publicClient(), wc = walletClient(chosen?.provider);
      await ensureArc(wc);
      const checkAccount = async () => {
        const [current] = await wc.getAddresses();
        if (!current || !sameAsset(current, q.account) || !sameContext(q) || await wc.getChainId() !== arc.id) throw new Error("Wallet or asset changed. Preview again.");
        if ((await pc.getBlock()).timestamp >= q.deadline) throw new Error("Quote expired. Preview again before swapping.");
      };
      await checkAccount();
      const [held, allowed, approvedNow] = await Promise.all([
        pc.readContract({address: ARC.USDC, abi: quoteTokenAbi, functionName: "balanceOf", args: [q.account]}),
        pc.readContract({address: ARC.USDC, abi: quoteTokenAbi, functionName: "allowance", args: [q.account, SWAP_ROUTER]}),
        pc.readContract({address: ARGUS_LAUNCH_PORTAL, abi: launchAssetAbi, functionName: "quoteApproved", args: [q.asset.address]}),
      ]);
      if (!approvedNow) throw new Error("This asset's approval was removed. No swap was sent.");
      if (held < q.amountIn + FUNDING_GAS_RESERVE) throw new Error(`Leave at least ${formatUsd(FUNDING_GAS_RESERVE)} USDC for approval, swap and launch gas.`);
      if (allowed < q.amountIn) {
        await checkAccount();
        save({hash: null, account: q.account, asset: q.asset, stage: "approval"});
        const hash = await wc.writeContract({address: ARC.USDC, abi: quoteTokenAbi, functionName: "approve", args: [SWAP_ROUTER, q.amountIn], account: q.account});
        const p: FundingPending = {hash, account: q.account, asset: q.asset, stage: "approval"}; save(p);
        if (!await check(p, true)) return;
      }
      await checkAccount();
      const call = fundingCall(q);
      await pc.call({...call, account: q.account});
      const gas = await gasParams(pc, {account: q.account, to: call.to, data: call.data});
      await checkAccount();
      save({hash: null, account: q.account, asset: q.asset, stage: "swap"});
      const hash = await wc.sendTransaction({...call, ...gas, account: q.account});
      const p: FundingPending = {hash, account: q.account, asset: q.asset, stage: "swap"}; save(p);
      await check(p, true);
    } catch (e) {if (isRejection(e)) save(null); setError(e instanceof Error ? e.message.slice(0, 500) : "Swap could not be completed."); setQuote(null);}
    finally {inFlight.current = false; setBusy(false);}
  }
  if (isUsdcAsset(asset) && !pending) return null;
  return <div className="my-4 rounded border border-line bg-nav p-4">
    <h4 className="mb-2 text-sm font-semibold">1. Get {asset.symbol} with USDC</h4>
    <p className="mb-3 text-xs leading-relaxed text-muted">Already hold {asset.symbol}? Skip this step and enter your dev buy below. Funding and launch are separate transactions.</p>
    {!FUNDING_ROUTES[asset.address.toLowerCase()] ? <p className="text-xs text-muted">No supported USDC funding route yet. This approved asset can be used from your existing balance.</p> : <>
      <label className="text-xs">USDC to spend<input aria-label="USDC to swap" value={amount} disabled={disabled || busy || !!pending} onChange={e => {setAmount(e.target.value); setQuote(null);}}
        inputMode="decimal" placeholder="75" className="mt-1 block w-full rounded border border-line bg-black/20 px-3 py-2 text-sm" /></label>
      <button type="button" disabled={disabled || busy || !!pending || !account || !approved} onClick={() => void preview()} className="mt-3 border border-line px-3 py-2 text-xs disabled:opacity-40">Preview USDC swap</button>
      {quote && <div className="mt-3 text-xs leading-relaxed">
        <p>Estimated receive: {formatUnits(quote.net, asset.decimals)} {asset.symbol}</p>
        <p>Minimum receive: {formatUnits(quote.netMinimum, asset.decimals)} {asset.symbol}</p>
        <p className="text-muted">Includes {quote.fee / 10_000}% pool fee and {quote.buyTaxBps / 100}% buy tax. 1% slippage limit; quote expires after 3 minutes. Gas is additional.</p>
        <button type="button" disabled={disabled || busy || !!pending} onClick={() => void send()} className="mt-3 border border-gain bg-gain/10 px-3 py-2 text-gain disabled:opacity-40">Swap USDC for {asset.symbol}</button>
      </div>}
    </>}
    {pending && <div className="mt-3 text-xs">
      <a target="_blank" rel="noreferrer" className="underline" href={`${arc.blockExplorers.default.url}/${pending.hash ? `tx/${pending.hash}` : `address/${pending.account}`}`}>View {pending.hash ? `pending ${pending.stage}` : "wallet activity"}</a>
      {pending.hash ? <button type="button" disabled={busy} className="ml-3 underline" onClick={() => {
        if (inFlight.current) return; inFlight.current = true; setBusy(true); setError("");
        void check(pending, false).catch(e => setError(e.message)).finally(() => {inFlight.current = false; setBusy(false);});
      }}>Check transaction</button> : <>
        <p className="mt-2">The wallet request has no confirmed transaction hash. Do not send another funding swap until you check its activity and your quote balance.</p>
        <button type="button" disabled={busy} className="mt-2 underline" onClick={() => {
          if (window.confirm("Have you checked that the previous request is no longer pending? If it swapped successfully, use your quote balance instead of buying again.")) {
            save(null); setQuote(null); setAmount(""); setError(""); setMessage("Funding request cleared. Check your quote balance before starting another swap.");
          }
        }}>I checked my wallet; clear this request</button>
      </>}
    </div>}
    {busy && <p role="status" className="mt-2 text-xs">Checking wallet or waiting for confirmation…</p>}
    {message && <p role="status" className="mt-2 text-xs text-gain">{message}</p>}
    {error && <p role="alert" className="mt-2 break-words text-xs text-loss">{error}</p>}
  </div>;
}
