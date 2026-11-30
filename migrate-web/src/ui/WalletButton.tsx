/**
 * The header's wallet button, drawn like the Argus site's (its outline button with the wallet icon): "Connect wallet", the short address,
 * or "Wrong network". Connected, it opens a small menu: Copy address, View on explorer, Disconnect. Props only: the wallet itself is
 * v1's single injected connector, in hooks/useWallet.tsx. The two test ids are v1's.
 */
import { useEffect, useRef, useState } from "react";
import { WALLET } from "../lib/copy";
import { shortAddress } from "../lib/format";
import { CheckIcon, CopyIcon, ExternalLinkIcon, LogOutIcon, WalletIcon } from "./icons";
import { Announce, useKeepFocus } from "./parts";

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
  // One wrapper in both states, so disconnecting hands the keyboard's place from the menu to "Connect wallet" (parts.tsx useKeepFocus).
  const root = useKeepFocus<HTMLDivElement>(state.kind, (el) => el.querySelector("button"));
  // The menu was opened with the keyboard: focus goes to its first item. A click leaves focus where the pointer put it.
  const byKeyboard = useRef(false);
  const items = () => Array.from(root.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
  const button = () => root.current?.querySelector<HTMLElement>(".wallet-button") ?? null;
  useEffect(() => {
    if (!open) return;
    if (byKeyboard.current) items()[0]?.focus();
    const away = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    // The menu pattern's keys: the arrows, Home and End move through the items and never scroll the page; Escape closes the menu and
    // returns to its button; Tab leaves it, and it closes.
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        button()?.focus();
        return;
      }
      if (e.key === "Tab") return setOpen(false);
      const all = items();
      const at = all.indexOf(document.activeElement as HTMLElement);
      const to = e.key === "ArrowDown" ? (at + 1) % all.length : e.key === "ArrowUp" ? (at - 1 + all.length) % all.length : e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : -1;
      if (to < 0 || all.length === 0) return;
      e.preventDefault();
      all[to].focus();
    };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", key);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  useEffect(() => {
    if (!copied) return;
    const id = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(id);
  }, [copied]);

  if (state.kind === "disconnected") {
    const label = state.connecting ? WALLET.connecting : state.wrongNetwork ? WALLET.wrongNetwork : WALLET.connect;
    return (
      <div className="wallet-menu-root" ref={root}>
        <button type="button" className="wallet-button" data-testid="connect" disabled={state.connecting} aria-busy={state.connecting} aria-label={label} onClick={onConnect}>
          <WalletIcon />
          <span className="wallet-button-label">{label}</span>
        </button>
      </div>
    );
  }
  const label = state.wrongNetwork ? WALLET.wrongNetwork : shortAddress(state.address);
  return (
    <div className="wallet-menu-root" ref={root}>
      <button type="button" className="wallet-button" data-testid="wallet-address" data-address={state.address} data-wrong-network={state.wrongNetwork ? "true" : "false"} aria-haspopup="menu" aria-expanded={open} aria-label={label} onClick={(e) => {
          // A click made by Enter or Space has no pointer position (detail 0).
          byKeyboard.current = e.detail === 0;
          setOpen((v) => !v);
        }}>
        <WalletIcon />
        <span className="wallet-button-label">{label}</span>
      </button>
      <Announce text={copied ? WALLET.addressCopied : ""} />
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
