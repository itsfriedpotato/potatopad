"use client";

import { ConnectButton } from "@rainbow-me/rainbowkit";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { useAccount } from "wagmi";
import { TERMINAL_MIN_USD, type TerminalAccess } from "@/lib/terminal/access";

/**
 * Access gate for the LP terminal. Entry is "hold at least $20 of ANY potato.fm
 * token", checked server-side by /api/terminal/access.
 *
 * This replaced a hardcoded 4-wallet beta allowlist. Each /terminal page calls
 * useTerminalGate() at the top and early-returns { ready }/{ gate } before its
 * own render. Done as a hook (not an app/terminal/layout.tsx) on purpose: a
 * nested layout trips Next 16's typed-routes validator.
 *
 * UI-level gate only — the public /api/terminal/* data routes stay reachable,
 * but they serve public CoinGecko + on-chain reads, and every LP/swap action
 * still needs the connected wallet's signature.
 */

type Status = "idle" | "checking" | "ok" | "denied" | "error";

/**
 * One shared in-flight check + result per address, module level, so the page
 * gate and the header's Pools link never fire two requests for the same wallet
 * (both hooks mount on every terminal page).
 */
const RESULT_TTL_MS = 30_000;
const results = new Map<string, { at: number; access: TerminalAccess }>();
const inFlight = new Map<string, Promise<TerminalAccess>>();
/** Bumped on every resolution so mounted hooks re-read the shared cache. */
let version = 0;
const listeners = new Set<() => void>();
function publish() {
  version++;
  for (const l of listeners) l();
}

function fetchAccess(address: string): Promise<TerminalAccess> {
  const key = address.toLowerCase();
  const existing = inFlight.get(key);
  if (existing) return existing;
  const p = fetch(`/api/terminal/access?address=${key}`)
    .then(async (r) => {
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
      return j as TerminalAccess;
    })
    .then((access) => {
      results.set(key, { at: Date.now(), access });
      publish();
      return access;
    })
    .finally(() => {
      inFlight.delete(key);
    });
  inFlight.set(key, p);
  return p;
}

/** Shared holdings check. `status` drives both the gate and the header link. */
function useTerminalEligibility(): { mounted: boolean; status: Status; access: TerminalAccess | null } {
  const [mounted, setMounted] = useState(false);
  const [, forceRender] = useState(0);
  const { address, isConnected } = useAccount();

  useEffect(() => setMounted(true), []);

  // Re-render this hook whenever any address's result lands.
  useEffect(() => {
    const l = () => forceRender(version);
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, []);

  const key = address?.toLowerCase() ?? "";
  const cached = key ? results.get(key) : undefined;
  const fresh = cached && Date.now() - cached.at < RESULT_TTL_MS ? cached.access : undefined;

  const [errored, setErrored] = useState(false);
  useEffect(() => {
    setErrored(false);
    if (!mounted || !isConnected || !key) return;
    const hit = results.get(key);
    if (hit && Date.now() - hit.at < RESULT_TTL_MS) return;
    let live = true;
    fetchAccess(key).catch(() => {
      if (live) setErrored(true);
    });
    return () => {
      live = false;
    };
  }, [mounted, isConnected, key]);

  if (!mounted) return { mounted: false, status: "idle", access: null };
  if (!isConnected || !key) return { mounted: true, status: "idle", access: null };
  if (errored) return { mounted: true, status: "error", access: null };
  if (!fresh) return { mounted: true, status: "checking", access: null };
  return { mounted: true, status: fresh.eligible ? "ok" : "denied", access: fresh };
}

const usd = (n: number) => `$${n.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;

function GateScreen({ status, access }: { status: Status; access: TerminalAccess | null }) {
  const min = access?.minUsd ?? TERMINAL_MIN_USD;
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-[#0C0A09] px-6 text-center">
      <div className="text-4xl" aria-hidden>
        🥔🔒
      </div>
      <h1 className="text-xl font-bold text-[#E8E1DF]">Liquidity Terminal</h1>

      {status === "checking" && <p className="max-w-sm text-sm text-[#8A8079]">Checking your bags…</p>}

      {status === "idle" && (
        <p className="max-w-sm text-sm text-[#8A8079]">
          Hold at least {usd(min)} of any PotatoPad coin to use the terminal. Connect your wallet to check.
        </p>
      )}

      {status === "denied" && (
        <>
          <p className="max-w-sm text-sm text-[#8A8079]">
            Hold at least {usd(min)} of any PotatoPad coin to use the terminal.
          </p>
          <p className="text-xs text-[#78716C]">
            Your bag right now: <span className="font-mono text-[#E8E1DF]">{usd(access?.usd ?? 0)}</span>
          </p>
        </>
      )}

      {status === "error" && (
        <p className="max-w-sm text-sm text-[#8A8079]">
          Couldn&apos;t check your holdings right now. Refresh in a moment.
        </p>
      )}

      {status === "denied" ? (
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-2.5 text-xs font-bold text-[#0C0A09] shadow-sm shadow-amber-500/25 transition-all hover:bg-amber-400 active:scale-[0.98]"
        >
          Browse coins
        </Link>
      ) : (
        <ConnectButton />
      )}

      {status === "denied" && (
        <p className="max-w-xs text-[10px] leading-relaxed text-[#57534E]">
          Any coin launched on potato.fm counts, at its current price.
        </p>
      )}
    </div>
  );
}

/**
 * Call at the TOP of a terminal page (before its other hooks), then:
 *   if (!ready) return null;   // not hydrated / still checking — render nothing
 *   if (gate) return gate;     // not eligible — render the locked screen
 */
export function useTerminalGate(): { ready: boolean; gate: ReactNode } {
  const { mounted, status, access } = useTerminalEligibility();
  // Not hydrated yet: render nothing, so the gate never flashes over a wallet
  // that is about to reconnect.
  if (!mounted) return { ready: false, gate: null };
  if (status === "ok") return { ready: true, gate: null };
  return { ready: true, gate: <GateScreen status={status} access={access} /> };
}

/**
 * Does the connected wallet clear the terminal's holdings bar? Used by the site
 * header to show the "Pools" link. False until the check resolves, so the server
 * and first client paint agree.
 */
export function useTerminalAccess(): boolean {
  const { status } = useTerminalEligibility();
  return status === "ok";
}
