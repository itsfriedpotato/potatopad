"use client";

import {useState} from "react";

const short = (a: string) => (a.length > 14 ? `${a.slice(0, 6)}...${a.slice(-4)}` : a);

/// `label` names what is being copied, and only the screen reader hears it.
/// It exists because this button is used twice in the header, for the token and
/// for the wallet that launched it, and a blind visitor told "copy contract
/// address 0x7ab..." about a creator's EOA has been told the wrong thing.
///
/// Client only for the clipboard write. Note the address wears font-sans
/// tabular-nums, not a monospace face. The brand has no mono, and an address
/// is exactly where that habit fires.
export function CopyAddress({address, label = "contract address"}: {address: string; label?: string}) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard is permission-gated and blocked outright in some embeds.
      // Silent failure beats an error toast on a page this quiet.
    }
  }

  return (
    <button type="button" onClick={copy} title={address}
            aria-label={copied ? "Address copied" : `Copy ${label} ${address}`}
            className="group inline-flex items-center gap-2 rounded-[5px] border border-line bg-nav
                       px-2.5 py-1.5 text-[12px] tabular-nums text-muted transition-colors
                       hover:border-gold-lo hover:text-bone">
      <span>{short(address)}</span>
      <span aria-hidden className="text-[10px] uppercase tracking-[0.09em] text-gold-lo">
        {copied ? "Copied" : "Copy"}
      </span>
    </button>
  );
}
