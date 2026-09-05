"use client";

import { Moon } from "lucide-react";
import { useSwitchChain } from "wagmi";
import { SUPPORTED_CHAINS, chainName, isChainDeployed } from "@/lib/config";
import { SITE_NAME } from "@/lib/siteBrand";

/** Env-var names, so they need a ground of their own. `.card` is page white, so
 *  the chip takes the panel tint: white on white would be an outline and nothing else. */
const code = "rounded border border-[#D5E0E7] bg-[#F4F6F8] px-1 py-0.5 font-mono text-xs";

/** Friendly empty state when the pad has no address configured for this chain. */
export function NotDeployed({ chainId }: { chainId: number }) {
  const { switchChain } = useSwitchChain();
  const alternatives = SUPPORTED_CHAINS.filter(
    (c) => c.id !== chainId && isChainDeployed(c.id),
  );

  return (
    <div className="card mx-auto max-w-lg p-8 text-center">
      <Moon className="mx-auto h-10 w-10 text-[#664C88]" aria-hidden />
      <h2 className="mt-4 font-display text-lg font-bold text-[#1B3158]">
        {SITE_NAME} isn&apos;t deployed on {chainName(chainId)}
      </h2>
      <p className="mt-2 text-sm text-[#41464C]">
        No contract address is configured for this network. Set{" "}
        <code className={code}>NEXT_PUBLIC_CURVE_PAD_ADDRESS_*</code> in{" "}
        <code className={code}>.env.local</code> or switch to a network where it lives.
      </p>
      {alternatives.length > 0 && (
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          {alternatives.map((c) => (
            <button
              key={c.id}
              type="button"
              className="btn-secondary"
              onClick={() => switchChain({ chainId: c.id })}
            >
              Switch to {c.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
