"use client";

/// One account, shared by every panel that needs to know who is connected.
///
/// This is NOT a connector library and must not become one. wagmi and rainbowkit
/// are in package.json and deliberately unwired; lib/swap.ts explains why, and
/// that decision stands. The authorisation itself was never per-panel in the
/// first place - it lives in the extension, against this origin, and survives
/// reloads. What was per-panel was the KNOWLEDGE of it: every card started at
/// `account = null` and only learned an address from its own Connect button,
/// so a visitor who had already approved the origin in the trade panel was
/// asked to connect again by the fees card while `eth_accounts` would have
/// answered instantly and silently. This file asks that question once, on
/// mount, and then keeps the answer current.
///
/// It knows nothing about transactions. `ensureArc` in lib/swap.ts is still the
/// guard before every write and this does not replace it: `chainId` here is a
/// reading taken at some earlier moment, and the only chain check that can be
/// trusted is the one viem makes as it signs.

import {createContext, useCallback, useContext, useEffect, useMemo, useState} from "react";
import type {Address} from "viem";

import {arc} from "@/lib/arc";
import {walletClient} from "@/lib/swap";

/// The EIP-1193 event surface, hand-written because importing a type for it
/// would mean importing a library for it. Every member is optional and that is
/// the point rather than defensiveness: `removeListener` is the MetaMask
/// spelling, `off` is what several newer providers ship instead, and a provider
/// with neither - or with no emitter at all - is a wallet that simply never
/// tells us the account changed. That is a degraded experience, not an error.
type Listener = (payload: unknown) => void;

type Injected = {
  on?: (event: string, listener: Listener) => void;
  removeListener?: (event: string, listener: Listener) => void;
  off?: (event: string, listener: Listener) => void;
};

/// Null on the server and null for the large number of visitors who have no
/// wallet at all. Both are ordinary states this file renders rather than throws
/// on; the throwing version lives in `walletClient()`, where a caller is about
/// to need one.
function injected(): Injected | null {
  if (typeof window === "undefined") return null;
  const eth = (window as {ethereum?: unknown}).ethereum;
  return eth ? (eth as Injected) : null;
}

export type Wallet = {
  /// The authorised account, or null. Typed exactly as the four consumers'
  /// old `useState<Address | null>(null)` was, so destructuring it into the
  /// name `account` leaves every downstream expression unchanged.
  account: Address | null;
  /// Last known chain, for telling a reader they are on the wrong one. Null
  /// until the first read lands, and stale by construction after that.
  chainId: number | null;
  /// Whether anything is injected at all. False during the server render and
  /// during the first client frame, so nothing rendered from it can mismatch.
  hasWallet: boolean;
  /// `chainId === arc.id`. False while chainId is null, because "we have not
  /// looked yet" must not be shown as "you are on Arc".
  onArc: boolean;
  /// The loud one: `eth_requestAccounts`, which opens the extension. Only ever
  /// called from a click. Throws, and every caller catches into its own error
  /// surface rather than this file owning a message.
  connect: () => Promise<void>;
};

/// The value outside a provider, and it is a real fallback rather than a
/// placeholder: this context is mounted in app/layout.tsx, and a component
/// rendered before that mount lands should degrade to a permanently
/// disconnected control instead of throwing on `useContext` and taking the
/// whole route down with it. `connect` still throws so the failure is visible
/// in the panel's own error line rather than being a button that does nothing.
const DISCONNECTED: Wallet = {
  account: null,
  chainId: null,
  hasWallet: false,
  onArc: false,
  connect: async () => {
    throw new Error("Wallet support is not mounted on this page.");
  },
};

const WalletContext = createContext<Wallet>(DISCONNECTED);

export function useWallet(): Wallet {
  return useContext(WalletContext);
}

/**
 * Mounted once, in app/layout.tsx, around the whole body.
 *
 * The order the states arrive in, which is the part that has to be right:
 *
 *   server render   account null, chainId null, hasWallet false. Not a guess -
 *                   it is the server's actual knowledge, since nothing about a
 *                   browser extension is reachable from it.
 *   hydration       identical, because the state is initialised to those same
 *                   values rather than to a lazy read of `window`. No warning,
 *                   and no `suppressHydrationWarning` anywhere.
 *   effect          `eth_accounts` answers and the address appears.
 *
 * A `useLayoutEffect` here, as components/ThemeToggle.tsx uses, would buy
 * nothing: that one repairs a DOM attribute synchronously before paint, and
 * this one is waiting on a promise that cannot possibly settle before the first
 * frame no matter which effect starts it. The shape below is instead the one
 * already proven in app/create/page.tsx: the silent read, in a try, with an
 * `alive` flag so a resolve after unmount does not set state.
 */
export function WalletProvider({children}: {children: React.ReactNode}) {
  const [account, setAccount] = useState<Address | null>(null);
  const [chainId, setChainId] = useState<number | null>(null);
  const [hasWallet, setHasWallet] = useState(false);

  useEffect(() => {
    const eth = injected();
    if (!eth) return;
    setHasWallet(true);

    let alive = true;

    void (async () => {
      try {
        const wc = walletClient();
        // `getAddresses` is `eth_accounts`, the SILENT one. It reports an
        // account this origin has already been granted and never opens the
        // extension, which is what makes it safe on mount. The loud twin,
        // `eth_requestAccounts`, would pop a wallet prompt on every page load
        // for every visitor - the same complaint this file exists to fix, only
        // inverted and worse.
        const [addr] = await wc.getAddresses();
        if (alive && addr) setAccount(addr);
        const id = await wc.getChainId();
        if (alive) setChainId(id);
      } catch {
        // A locked wallet answers `eth_accounts` with an empty array rather
        // than an error, so this is the rarer case: a provider that refused
        // the read outright. Nothing to recover, and nothing to say.
      }
    })();

    // Without these the address on screen goes stale the moment somebody
    // switches accounts in MetaMask, and a stale address sitting beside a
    // Claim button is a claim about the wrong wallet's money.
    const onAccounts = (payload: unknown) => {
      const [next] = Array.isArray(payload) ? (payload as Address[]) : [];
      // An empty array is what arrives when the wallet is locked or the origin
      // is revoked, and it means disconnected rather than unchanged.
      setAccount(next ?? null);
    };
    const onChain = (payload: unknown) => {
      // Providers send this as a hex string. `parseInt` with radix 16 accepts
      // the 0x prefix, and anything unparseable becomes null rather than NaN
      // so `onArc` below reads false instead of comparing against a NaN.
      const id = typeof payload === "string" ? Number.parseInt(payload, 16) : Number(payload);
      setChainId(Number.isFinite(id) ? id : null);
    };

    eth.on?.("accountsChanged", onAccounts);
    eth.on?.("chainChanged", onChain);

    return () => {
      alive = false;
      // `removeListener` or `off`, whichever this provider has, called on the
      // provider so an implementation using `this` still works.
      const drop = eth.removeListener ?? eth.off;
      drop?.call(eth, "accountsChanged", onAccounts);
      drop?.call(eth, "chainChanged", onChain);
    };
    // `[hasWallet]`, not `[]`, and the difference is a real hole rather than a
    // tidy-up. A provider that injects AFTER hydration - a wallet installed or
    // unlocked while the page is open - leaves this effect having returned early
    // at `!eth`, so `connect()` can still succeed from the button while no
    // `accountsChanged` listener was ever attached, and the address then goes
    // stale beside a Claim button in exactly the way the whole subscription
    // exists to prevent. `connect()` sets hasWallet, which re-runs this and
    // attaches them. It terminates because the second `setHasWallet(true)` is
    // the same value and React bails out of the re-render; the only cost in the
    // ordinary case, where the provider was there all along, is one repeated
    // silent `eth_accounts`.
  }, [hasWallet]);

  const connect = useCallback(async () => {
    // Throws with a readable sentence when nothing is injected, which is a
    // state the caller renders rather than a crash.
    const wc = walletClient();
    const [addr] = await wc.requestAddresses();
    if (!addr) throw new Error("The wallet returned no account.");
    setHasWallet(true);
    setAccount(addr);
    try {
      setChainId(await wc.getChainId());
    } catch {
      // The approval landed. Failing to also learn the chain is not a failed
      // connection, and letting it throw here would show the caller an error
      // beside an account that is now connected.
    }
  }, []);

  const value = useMemo<Wallet>(
    () => ({account, chainId, hasWallet, onArc: chainId === arc.id, connect}),
    [account, chainId, hasWallet, connect]
  );

  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
}
