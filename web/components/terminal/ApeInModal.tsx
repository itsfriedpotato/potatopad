"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { Address } from "viem";
import { robinhoodChain, WETH_ADDRESSES } from "@/lib/config";
import { TradeWidget } from "@/components/TradeWidget";
import type { TokenMeta } from "@/lib/terminal/providers/types";

/**
 * Ape-In: a compact buy/sell modal for a terminal pool. Reuses the app's tested
 * TradeWidget (SwapRouter02 exactInputSingle + QuoterV2, slippage, approvals) so
 * there's no new money-path code. Works for WETH-paired pools (the base token
 * trades against WETH); non-WETH-quote pools are gated with a clear message
 * since TradeWidget quotes against WETH.
 */

const WETH = WETH_ADDRESSES[robinhoodChain.id];

export function apeable(token0: TokenMeta, token1: TokenMeta): { base: TokenMeta; ok: true } | { ok: false } {
  const w = WETH.toLowerCase();
  if (token0.address.toLowerCase() === w) return { base: token1, ok: true };
  if (token1.address.toLowerCase() === w) return { base: token0, ok: true };
  return { ok: false };
}

export default function ApeInModal({
  pool,
  token0,
  token1,
  feeTier,
  onClose,
}: {
  pool: Address;
  token0: TokenMeta;
  token1: TokenMeta;
  feeTier: number;
  onClose: () => void;
}) {
  // Portal to document.body so the overlay escapes any transformed / filtered
  // ancestor (which would otherwise make `position: fixed` resolve against that
  // ancestor and push the modal off-screen). Mount-guarded for SSR safety.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  // close on Escape + lock body scroll while open
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [onClose]);

  const res = apeable(token0, token1);

  if (!mounted) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto bg-black/70 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div className="my-auto w-full max-w-sm" onClick={(e) => e.stopPropagation()}>
        <div className="mb-2 flex items-center justify-between px-1">
          <span className="text-sm font-semibold text-[#E8E1DF]">
            {res.ok ? `Ape ${res.base.symbol}` : "Trade"}
          </span>
          <button onClick={onClose} className="text-sm text-[#78716C] hover:text-[#E8E1DF]">
            ✕
          </button>
        </div>
        {res.ok ? (
          <TradeWidget
            token={res.base.address}
            symbol={res.base.symbol}
            pool={pool}
            feeTier={feeTier}
            chainId={robinhoodChain.id}
          />
        ) : (
          <div className="rounded-xl border border-[#352a1f] bg-[#0C0A09] p-5 text-center text-xs text-[#78716C]">
            In-app swaps currently support WETH-paired pools only. {token0.symbol}/{token1.symbol} is quoted in a non-WETH
            asset, so trade it on the pool's DEX directly for now.
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}
