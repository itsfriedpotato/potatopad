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
      <span aria-hidden className="text-[10px] uppercase tracking-[0.09em] text-gold">
        {copied ? "Copied" : "Copy"}
      </span>
    </button>
  );
}

/// One address, as a single compact control: what it is, the address itself, a
/// copy, and the explorer link, sharing one border.
///
/// REPLACES A TWO-ROW DEFINITION LIST. The header carried the contract and the
/// creator as a `<dl>` - an uppercase label in its own grid column, then a pill,
/// then a separate "Arcscan" link, with gap-x-4 between each - so two addresses
/// occupied two full rows and most of the header's width to say two things.
/// Everything here is the same four facts in one line.
///
/// The address stays VISIBLE rather than collapsing to the word "Contract" the
/// way the layout this was measured against does. It is the only thing on the
/// page a reader can check against an explorer, and a page about one token can
/// afford the twelve characters.
///
/// TWO CONTROLS IN ONE BORDER, not a button wrapping a link - that is invalid
/// markup and browsers resolve it by guessing. They are siblings with a divider
/// between them, and each has its own accessible name.
export function AddressPill({
  label,
  address,
  href,
  what = "contract address",
}: {
  label: string;
  address: string;
  href: string;
  what?: string;
}) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard is permission-gated and blocked outright in some embeds.
    }
  }

  return (
    <span className="inline-flex items-stretch overflow-hidden rounded-[6px] border border-line bg-nav">
      <button
        type="button"
        onClick={copy}
        title={`${label}: ${address}`}
        aria-label={copied ? `${what} copied` : `Copy ${what} ${address}`}
        className="inline-flex items-center gap-2 px-2.5 py-1 text-[12px] transition-colors hover:bg-card
          focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gold-hi"
      >
        <span className="text-[10px] uppercase tracking-[0.08em] text-muted">{label}</span>
        <span className="tabular-nums text-bone">{short(address)}</span>
        {/* The icon swaps to a tick rather than the word "Copied" widening the
            pill and shifting the link beside it under the pointer. */}
        <span aria-hidden className={copied ? "text-gold" : "text-muted"}>
          {copied ? (
            <svg width="11" height="11" viewBox="0 0 16 16" fill="none">
              <path d="M3 8.5l3.5 3.5L13 5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          ) : (
            <svg width="11" height="11" viewBox="0 0 16 16" fill="none">
              <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" stroke="currentColor" strokeWidth="1.5" />
              <path d="M10.5 3.5A1.5 1.5 0 009 2H3.5A1.5 1.5 0 002 3.5V9a1.5 1.5 0 001.5 1.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          )}
        </span>
      </button>
      <a
        href={href}
        target="_blank"
        rel="noreferrer noopener"
        aria-label={`${label} on Arcscan`}
        title={`${label} on Arcscan`}
        className="inline-flex items-center border-l border-line px-2 text-muted transition-colors
          hover:bg-card hover:text-gold-hi
          focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gold-hi"
      >
        <svg width="11" height="11" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M6 3h7v7M13 3L4 12" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </a>
    </span>
  );
}
