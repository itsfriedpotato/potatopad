"use client";

import { Check, Copy, ExternalLink } from "lucide-react";
import { useState } from "react";
import { addressUrl } from "@/lib/config";
import { shortAddress } from "@/lib/format";

/** Shortened mono address with copy-to-clipboard (2s ✓) and explorer link. */
export function AddressChip({
  address,
  chainId,
  className = "",
}: {
  address: string;
  chainId?: number;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  const explorer = chainId !== undefined ? addressUrl(chainId, address) : undefined;

  async function copy() {
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // clipboard unavailable (e.g. insecure context) — ignore
    }
  }

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-lg border border-[#D5E0E7] bg-[#F4F6F8] px-2 py-1 font-mono text-xs text-[#41464C] ${className}`}
    >
      <span>{shortAddress(address)}</span>
      <button
        type="button"
        onClick={copy}
        className="text-[#41464C] transition-colors hover:text-[#664C88]"
        title="Copy address"
      >
        {/* Arc's palette has no green, so the copied tick is validator-blue. */}
        {copied ? (
          <Check className="h-3.5 w-3.5 text-[#2F578C]" />
        ) : (
          <Copy className="h-3.5 w-3.5" />
        )}
      </button>
      {explorer && (
        <a
          href={explorer}
          target="_blank"
          rel="noreferrer"
          className="text-[#41464C] transition-colors hover:text-[#664C88]"
          title="View on explorer"
        >
          <ExternalLink className="h-3.5 w-3.5" />
        </a>
      )}
    </span>
  );
}
