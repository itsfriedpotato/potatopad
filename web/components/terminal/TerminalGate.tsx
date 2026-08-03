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

  const [errored, setErrored] = useState(false);

  // Load on mount and on address change, then revalidate a stale answer when the
  // tab regains focus. Deliberately NOT on an interval: this gate is advisory
  // (the /api/terminal/* data routes are public by design and every write still
  // needs a signature), so a slightly stale verdict costs nothing, while polling
  // from every open terminal tab would cost real RPC.
  useEffect(() => {
    setErrored(false);
    if (!mounted || !isConnected || !key) return;
    let live = true;
    const load = () => {
      const hit = results.get(key);
      if (hit && Date.now() - hit.at < RESULT_TTL_MS) return;
      fetchAccess(key).catch(() => {
        if (live) setErrored(true);
      });
    };
    load();
    window.addEventListener("focus", load);
    return () => {
      live = false;
      window.removeEventListener("focus", load);
    };
  }, [mounted, isConnected, key]);

  if (!mounted) return { mounted: false, status: "idle", access: null };
  if (!isConnected || !key) return { mounted: true, status: "idle", access: null };
  // Render from the LAST KNOWN verdict even after the TTL lapses.
  //
  // This ordering is the fix for "stuck on Checking your bags": the old code
  // derived a `fresh` value that went undefined at TTL and fell through to
  // "checking", but the effect above only re-runs when mounted/isConnected/key
  // change — none of which happen while you sit on the page. So an expired TTL
  // was a permanent spinner that only a refresh could clear, for a wallet that
  // had already passed. Age now controls REVALIDATION only, never what we show.
  //
  // A known verdict also beats `errored` on purpose: a failed background refresh
  // must not evict someone who already qualified.
  if (cached) return { mounted: true, status: cached.access.eligible ? "ok" : "denied", access: cached.access };
  if (errored) return { mounted: true, status: "error", access: null };
  return { mounted: true, status: "checking", access: null };
}

const usd = (n: number) => `$${n.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;

/**
 * The locked screen.
 *
 * Sits INSIDE the site's <main> (max-w-6xl, py-8) under a `relative` header, so
 * it deliberately does NOT use min-h-screen — that overflowed the viewport by the
 * height of the header plus main's padding and pushed the whole composition below
 * centre. The calc() below reserves that chrome so the art lands optically centred.
 *
 * The vault art is a static asset generated once with gemini-3-pro-image-preview
 * (same model and call shape as /api/generate-art), not an emoji and not a
 * per-render API call. Its background is already near-#0C0A09, and the radial
 * mask feathers the remaining edge so it dissolves into the page.
 */
/**
 * The threshold figure, given its own colour so it reads as the one number that
 * decides whether you get in.
 *
 * Teal rather than gold on purpose: gold is already carrying the eyebrow, the
 * backdrop glow and the CTA, so a gold amount would dissolve into them. Teal is
 * the secondary accent from the approved mockups, so the amount ends up the only
 * thing on the screen wearing it, which is exactly the point.
 */
const Threshold = ({ children }: { children: ReactNode }) => (
  <span className="font-semibold tabular-nums text-teal-300">{children}</span>
);

function GateScreen({ status, access }: { status: Status; access: TerminalAccess | null }) {
  const min = access?.minUsd ?? TERMINAL_MIN_USD;
  const denied = status === "denied";

  return (
    <div className="mx-auto flex min-h-[calc(100vh-13rem)] w-full max-w-md flex-col items-center justify-center px-2 text-center">
      <div className="relative mb-7">
        <div
          aria-hidden
          className="pointer-events-none absolute left-1/2 top-1/2 h-40 w-40 -translate-x-1/2 -translate-y-1/2 rounded-full bg-amber-500/20 blur-[64px] sm:h-52 sm:w-52"
        />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/terminal-gate.jpg"
          alt=""
          aria-hidden
          width={208}
          height={208}
          className="relative h-44 w-44 select-none object-contain sm:h-52 sm:w-52 [mask-image:radial-gradient(circle_at_50%_48%,#000_52%,transparent_76%)]"
        />
      </div>

      <p className="mb-2.5 text-[10px] font-semibold uppercase tracking-[0.22em] text-amber-500/70">
        Liquidity Terminal
      </p>

      <h1 className="text-balance text-2xl font-bold tracking-tight text-[#E8E1DF] sm:text-3xl">
        {status === "checking" ? (
          "Checking your bags"
        ) : denied ? (
          <>
            Hold <Threshold>{usd(min)}</Threshold> to enter
          </>
        ) : (
          "Members only"
        )}
      </h1>

      <p className="mt-3 text-pretty text-sm leading-relaxed text-[#8A8079]">
        {status === "checking" && "One moment while we read your wallet."}
        {status === "error" &&
          "We couldn't read your holdings just now. Refresh in a moment and it should sort itself out."}
        {status === "idle" && (
          <>
            The terminal is open to anyone holding at least <Threshold>{usd(min)}</Threshold> of a coin launched on
            potato.fm. Connect your wallet to check.
          </>
        )}
        {denied && (
          <>
            The terminal is open to anyone holding at least <Threshold>{usd(min)}</Threshold> of a coin launched on
            potato.fm. Any of them counts, at its current price.
          </>
        )}
      </p>

      {denied && (
        <div className="mt-6 flex w-full items-center justify-between rounded-xl border border-[#2a2119] bg-[#17130f] px-4 py-3">
          <span className="text-[11px] uppercase tracking-[0.14em] text-[#78716C]">Your bag</span>
          <span className="font-mono text-base font-bold tabular-nums text-[#E8E1DF]">{usd(access?.usd ?? 0)}</span>
        </div>
      )}

      <div className="mt-7 flex flex-col items-center gap-3">
        {denied ? (
          <>
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-5 py-3 text-xs font-bold text-[#0C0A09] shadow-sm shadow-amber-500/25 transition-all hover:bg-amber-400 active:scale-[0.98]"
            >
              Buy tokens
              <svg
                width={13}
                height={13}
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2.5}
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden
              >
                <path d="m9 18 6-6-6-6" />
              </svg>
            </Link>
            <p className="text-[10px] leading-relaxed text-[#57534E]">
              Already holding? Your balance refreshes every 30 seconds.
            </p>
          </>
        ) : status === "checking" ? (
          <span
            aria-hidden
            className="h-1.5 w-24 animate-pulse rounded-full bg-gradient-to-r from-transparent via-amber-500/50 to-transparent"
          />
        ) : (
          <ConnectButton />
        )}
      </div>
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
