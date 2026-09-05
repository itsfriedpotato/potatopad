"use client";

import ScreenerView from "@/components/terminal/ScreenerView";
import { useTerminalGate } from "@/components/terminal/TerminalGate";

/**
 * /terminal — the Liquidity Terminal screener.
 *
 * No section rail here: the site already has a full header, so a sidebar beside it
 * duplicated the brand and the navigation (two stacked navbars). The terminal is
 * reachable from the header's "Pools" link instead, which is shown only to
 * allowlisted wallets while the beta is closed, and the launchpad stays one click
 * away via Discover.
 *
 * Thin on purpose: the access check runs first (a hook, never a nested layout,
 * which would trip Next's typed-routes validator). All screener state, data
 * fetching and formatting live in ScreenerView, which also lets the view be
 * rendered outside this gate during visual QA.
 */
export default function TerminalPage() {
  const { ready, gate } = useTerminalGate();
  if (!ready) return null; // wait for hydration before deciding access
  if (gate) return gate; // not on the allowlist — show the private-beta screen
  return (
    // The terminal wants width, but the app layout boxes every page into max-w-6xl.
    // Break out to a wider, viewport-centered band (capped so it never forces a
    // horizontal scrollbar) just for this tool.
    <div className="relative left-1/2 min-h-screen w-[min(1600px,100vw-1rem)] -translate-x-1/2 bg-[#FFFFFF] px-3 py-6 sm:px-4">
      <ScreenerView />
    </div>
  );
}
