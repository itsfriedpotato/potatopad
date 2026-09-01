"use client";

import CreatePoolCard from "@/components/terminal/CreatePoolCard";
import { useTerminalGate } from "@/components/terminal/TerminalGate";

/**
 * /terminal/create — Quick-create pool. Static segment, so it wins over the
 * [pool] dynamic route (same as /terminal/positions). Gated by the terminal
 * allowlist like every other terminal page.
 *
 * Creating a pool is normally a modal on the screener, but this stays a real
 * route so deep links (and the gate) keep working. It renders the SAME
 * CreatePoolCard — the card owns the heading, so there is nothing to duplicate
 * at page level.
 */
export default function CreatePoolPage() {
  const { ready, gate } = useTerminalGate();
  if (!ready) return null;
  if (gate) return gate;

  return (
    <div className="min-h-screen bg-[#FFFFFF] px-4 py-8 sm:px-6 sm:py-14">
      <CreatePoolCard />
    </div>
  );
}
