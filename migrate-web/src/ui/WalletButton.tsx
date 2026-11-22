/**
 * The header's wallet button, drawn like the Argus site's (its outline button with the wallet icon): "Connect wallet", the short address,
 * or "Wrong network". Connected, it opens a small menu: Copy address, View on explorer, Disconnect. Props only: the wallet itself is
 * v1's single injected connector, in hooks/useWallet.tsx. The two test ids are v1's.
 */
import { useEffect, useRef, useState } from "react";
import { WALLET } from "../lib/copy";
import { shortAddress } from "../lib/format";
import { CheckIcon, CopyIcon, ExternalLinkIcon, LogOutIcon, WalletIcon } from "./icons";

export type WalletButtonState = { kind: "disconnected"; connecting: boolean; wrongNetwork: boolean } | { kind: "connected"; address: string; wrongNetwork: boolean };

interface Props {
  state: WalletButtonState;
  onConnect: () => void;
  onDisconnect: () => void;
  /** The explorer's page for the connected address, or null. */
  explorerHref: string | null;
  /** The menu open from the start, for still pictures. */
  initialOpen?: boolean;
}

export function WalletButton({ state, onConnect, onDisconnect, explorerHref, initialOpen = false }: Props) {
  const [open, setOpen] = useState(initialOpen);
  const [copied, setCopied] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", key);
    };
  }, [open]);
  useEffect(() => {
    if (!copied) return;
    const id = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(id);
  }, [copied]);

  if (state.kind === "disconnected") {
    const label = state.connecting ? WALLET.connecting : state.wrongNetwork ? WALLET.wrongNetwork : WALLET.connect;
    return (
      <button type="button" className="wallet-button" data-testid="connect" disabled={state.connecting} aria-busy={state.connecting} aria-label={label} onClick={onConnect}>
        <WalletIcon />
        <span className="wallet-button-label">{label}</span>
      </button>
    );
  }
  const label = state.wrongNetwork ? WALLET.wrongNetwork : shortAddress(state.address);
  return (
    <div className="wallet-menu-root" ref={root}>
      <button type="button" className="wallet-button" data-testid="wallet-address" data-address={state.address} data-wrong-network={state.wrongNetwork ? "true" : "false"} aria-haspopup="menu" aria-expanded={open} aria-label={label} onClick={() => setOpen((v) => !v)}>
        <WalletIcon />
        <span className="wallet-button-label">{label}</span>
      </button>
      {open && (
        <div className="wallet-menu" role="menu" aria-label={WALLET.menu} data-testid="wallet-menu">
          <p className="wallet-menu-address">{state.address}</p>
          <button type="button" role="menuitem" data-testid="wallet-copy" onClick={() => void navigator.clipboard?.writeText(state.address).then(() => setCopied(true), () => undefined)}>
            {copied ? <CheckIcon className="ok" /> : <CopyIcon />}
            {copied ? WALLET.addressCopied : WALLET.copyAddress}
          </button>
          {explorerHref && (
            <a role="menuitem" href={explorerHref} target="_blank" rel="noopener noreferrer">
              <ExternalLinkIcon />
              {WALLET.viewOnExplorer}
            </a>
          )}
          <button
            type="button"
            role="menuitem"
            className="danger"
            data-testid="disconnect"
            onClick={() => {
              setOpen(false);
              onDisconnect();
            }}
          >
            <LogOutIcon />
            {WALLET.disconnect}
          </button>
        </div>
      )}
    </div>
  );
}
