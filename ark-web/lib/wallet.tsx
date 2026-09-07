"use client";

/// One wallet connection, shared by every panel that needs to know who is
/// connected.
///
/// This is NOT a connector library and must not become one. wagmi and rainbowkit
/// are in package.json and deliberately unwired; lib/swap.ts explains why, and
/// that decision stands. What the app was missing was never the authorisation -
/// that lives in the extension, against this origin, and survives reloads - but
/// the KNOWLEDGE of it: every card started at `account = null` and only learned
/// an address from its own Connect button, so a visitor who had already
/// approved the origin in the trade panel was asked again by the fees card.
///
/// WHICH WALLET is discovered through EIP-6963 rather than read off
/// `window.ethereum`. See lib/providers.ts for the bug that forces this; the
/// short version is that one global shared by every extension means the page
/// talks to whichever won the load race.
///
/// This owns identity, not activity. Per-token balances, quotes and
/// transactions belong to the panel doing them. The one balance kept here is
/// the wallet's own USDC on Arc, because that is a fact about the connected
/// account rather than about any token page.
///
/// It knows nothing about transactions. `ensureArc` in lib/swap.ts is still the
/// guard before every write and this does not replace it: `chainId` here is a
/// reading taken at some earlier moment, and the only chain check that can be
/// trusted is the one viem makes as it signs.

import {createContext, useCallback, useContext, useEffect, useMemo, useState} from "react";
import type {Address} from "viem";

import {arc, toUsdc6} from "@/lib/arc";
import {
  availableWallets,
  forgetRdns,
  rememberRdns,
  rememberedRdns,
  type Eip1193,
  type WalletChoice,
} from "@/lib/providers";
import {ensureArc, publicClient, walletClient} from "@/lib/swap";
import {track} from "@/components/Analytics";

export type Wallet = {
  /// The wallet the user picked, or null. Its `provider` is what every write
  /// path must build its client from.
  chosen: WalletChoice | null;
  /// The authorised account, or null. Typed exactly as the consumers' old
  /// `useState<Address | null>(null)` was, so destructuring it into the name
  /// `account` leaves every downstream expression unchanged.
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
  /// True while a wallet prompt is open, so buttons disable rather than queue a
  /// second prompt behind the first.
  busy: boolean;
  /// The connected account's USDC on Arc, in the 6dp scale, and THREE states
  /// rather than two. `undefined` is "not read yet", `null` is "the read
  /// failed", a bigint is the answer. Collapsing the first two is what made a
  /// freshly connected wallet flash a failure before its balance had even been
  /// requested, and a failed read is not a statement that the account is empty.
  balanceUsdc6: bigint | null | undefined;
  /// The loud one: opens the extension, or the picker when several are
  /// installed. Only ever called from a click.
  connect: () => Promise<void>;
  disconnect: () => Promise<void>;
  changeWallet: () => Promise<void>;
};

/// The value outside a provider, and it is a real fallback rather than a
/// placeholder: this context is mounted in app/layout.tsx, and a component
/// rendered before that mount lands should degrade to a permanently
/// disconnected control instead of throwing on `useContext` and taking the
/// whole route down with it.
const DISCONNECTED: Wallet = {
  chosen: null,
  account: null,
  chainId: null,
  hasWallet: false,
  onArc: false,
  busy: false,
  balanceUsdc6: undefined,
  connect: async () => {
    throw new Error("Wallet support is not mounted on this page.");
  },
  disconnect: async () => {},
  changeWallet: async () => {},
};

const WalletContext = createContext<Wallet>(DISCONNECTED);

export function useWallet(): Wallet {
  return useContext(WalletContext);
}

/// Declining a wallet prompt is a decision, not an error, and 4001 is what every
/// injected wallet returns for it. Swallowed so a panel's error line stays empty
/// when somebody simply changes their mind; everything else - no wallet
/// installed, a provider that refused - still throws up to the caller, which is
/// what puts a readable sentence on the panel.
function isUserRejection(e: unknown): boolean {
  const code = (e as {code?: unknown} | null)?.code;
  return code === 4001 || /user rejected|user denied/i.test(String((e as Error)?.message ?? ""));
}

/**
 * Mounted once, in app/layout.tsx, around the whole body.
 *
 * The order the states arrive in, which is the part that has to be right:
 *
 *   server render   everything disconnected. Not a guess - it is the server's
 *                   actual knowledge, since nothing about a browser extension
 *                   is reachable from it.
 *   hydration       identical, because the state is initialised to those same
 *                   values rather than to a lazy read of `window`. No warning,
 *                   and no `suppressHydrationWarning` anywhere.
 *   effect          the remembered wallet is re-discovered and `eth_accounts`
 *                   answers, silently, without opening anything.
 *
 * A `useLayoutEffect` here, as components/ThemeToggle.tsx uses, would buy
 * nothing: that one repairs a DOM attribute synchronously before paint, and this
 * is waiting on a promise that cannot settle before the first frame no matter
 * which effect starts it.
 */
export function WalletProvider({children}: {children: React.ReactNode}) {
  const [wallets, setWallets] = useState<WalletChoice[]>([]);
  const [chosen, setChosen] = useState<WalletChoice | null>(null);
  const [account, setAccount] = useState<Address | null>(null);
  const [chainId, setChainId] = useState<number | null>(null);
  const [hasWallet, setHasWallet] = useState(false);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [balanceUsdc6, setBalance] = useState<bigint | null | undefined>(undefined);

  /* ------------------------------ the balance ----------------------------- */

  /// Read through OUR client, never the wallet's RPC: the wallet's Arc endpoint
  /// is the user's own configuration and has been observed failing. We only need
  /// the wallet for its address.
  ///
  /// `getBalance` rather than the obvious `balanceOf` on the USDC ERC-20, and
  /// this is not a style preference. A `balanceOf` is an `eth_call`, and on Arc
  /// `eth_call` is metered SEPARATELY from everything else - measured
  /// 2026-09-02, every endpoint refusing it at once while those same endpoints
  /// answered other methods fine, which is the entire reason lib/rpc.ts carries
  /// a trace_call fallback. `eth_getBalance` is not on that budget and returns
  /// the same number, because on Arc USDC IS the gas token: the native 18dp
  /// balance and the 6dp ERC-20 view at 0x3600... are ONE balance at exactly
  /// 1e12 scale. So this asks the cheaper, more reliable question and divides.
  const loadBalance = useCallback(async (who: Address) => {
    setBalance(undefined);
    try {
      const native18 = await publicClient().getBalance({address: who});
      setBalance(toUsdc6(native18));
    } catch {
      // null, not zero. A failed read is not a statement that the account is
      // empty, and printing "$0.00" for one is a lie about somebody's money.
      setBalance(null);
    }
  }, []);

  useEffect(() => {
    if (account) void loadBalance(account);
    else setBalance(undefined);
  }, [account, loadBalance]);

  /* ------------------------------- connect -------------------------------- */

  const connectWith = useCallback(async (w: WalletChoice) => {
    setPicking(false);
    setBusy(true);
    try {
      const wc = walletClient(w.provider);
      const [addr] = await wc.requestAddresses();
      if (!addr) throw new Error("The wallet returned no account.");
      // Switched at connect time rather than mid-trade, so a wallet on the wrong
      // network is corrected while nothing is at stake. It does NOT replace
      // ensureArc on the write paths; it just means the common case is already
      // right by the time somebody types an amount.
      await ensureArc(wc);
      setChosen(w);
      setHasWallet(true);
      rememberRdns(w.rdns);
      // WHICH wallet, never WHOSE. The rdns names the extension (io.rabby,
      // io.metamask) and is the one thing worth knowing here - it says what to
      // test against. The ADDRESS is deliberately not sent: it is a durable
      // pseudonymous identifier on a public chain, and joining it to a
      // behaviour stream in a third party is exactly the link a visitor has not
      // agreed to.
      track("wallet_connected", {wallet: w.rdns});
      setAccount(addr);
      try {
        setChainId(await wc.getChainId());
      } catch {
        // The approval landed. Failing to also learn the chain is not a failed
        // connection, and throwing here would show an error beside an account
        // that is now connected.
      }
    } finally {
      setBusy(false);
    }
  }, []);

  const connect = useCallback(async () => {
    setBusy(true);
    try {
      const found = await availableWallets();
      setWallets(found);
      if (found.length === 0) {
        // The same sentence `walletClient()` throws, so a visitor with no
        // extension reads one message rather than two different ones depending
        // on which button they happened to press.
        throw new Error("No wallet found. Install a browser wallet to trade.");
      }
      setHasWallet(true);
      const remembered = rememberedRdns();
      const prior = remembered ? found.find((w) => w.rdns === remembered) : undefined;
      if (found.length === 1 || prior) {
        await connectWith(prior ?? found[0]!);
        return;
      }
      // Several installed and no prior choice: ask. Guessing is what had the
      // sibling site talking to the wrong one of five extensions.
      setPicking(true);
    } catch (e) {
      if (!isUserRejection(e)) throw e;
    } finally {
      setBusy(false);
    }
  }, [connectWith]);

  /* ----------------------------- disconnect ------------------------------- */

  /// What this can and cannot do, stated plainly because the difference is the
  /// whole honesty of the button. `wallet_revokePermissions` is the only way to
  /// actually withdraw the origin's approval, and it is a MetaMask extension
  /// that several wallets do not implement; where it is missing the call throws
  /// and everything below still runs. So on a wallet that supports it the site
  /// is genuinely deauthorised, and on one that does not the site forgets the
  /// account while the extension keeps its own record of the grant. The user
  /// sees the same thing either way, which is what they asked for.
  ///
  /// Forgetting the CHOICE matters as much as dropping the address, and more
  /// here than on the sibling site, which has no silent mount read. Ours does.
  /// If the remembered rdns survived a disconnect, the next page load would
  /// re-discover that wallet, call `eth_accounts`, get the still-authorised
  /// address back and reconnect on its own - a disconnect that undoes itself on
  /// reload, which is worse than no button at all, because the user has been
  /// told something happened and it did not.
  const disconnect = useCallback(async () => {
    try {
      await chosen?.provider.request({
        method: "wallet_revokePermissions",
        params: [{eth_accounts: {}}],
      });
    } catch {
      // Not implemented by this wallet, or refused. The local clear below is
      // what the user sees either way.
    }
    forgetRdns();
    setChosen(null);
    setAccount(null);
    setChainId(null);
    setWallets([]);
    setBalance(undefined);
  }, [chosen]);

  const changeWallet = useCallback(async () => {
    await disconnect();
    const found = await availableWallets();
    setWallets(found);
    if (found.length === 1) await connectWith(found[0]!);
    else if (found.length > 1) setPicking(true);
  }, [disconnect, connectWith]);

  /* ------------------------- the silent mount read ------------------------ */

  /// `eth_accounts`, the SILENT one, and ONLY for a wallet the user has already
  /// chosen on a previous visit. The loud twin, `eth_requestAccounts`, would pop
  /// a prompt on every page load for every visitor - the same complaint this
  /// file exists to fix, inverted and worse.
  ///
  /// The `rememberedRdns()` gate is what makes disconnect stick across a reload.
  /// Without it this would reconnect any wallet that still has the origin
  /// authorised, which is precisely the state a disconnect leaves behind on a
  /// wallet with no `wallet_revokePermissions`.
  useEffect(() => {
    let alive = true;

    void (async () => {
      const remembered = rememberedRdns();
      const found = await availableWallets();
      if (!alive) return;
      // Recorded even when nothing was remembered, so a first-time visitor's
      // Connect button knows whether there is anything to connect TO.
      if (found.length > 0) setHasWallet(true);
      if (!remembered) return;
      const prior = found.find((w) => w.rdns === remembered);
      if (!prior) return;
      try {
        const wc = walletClient(prior.provider);
        const [addr] = await wc.getAddresses();
        if (!alive || !addr) return;
        setChosen(prior);
        setAccount(addr);
        const id = await wc.getChainId();
        if (alive) setChainId(id);
      } catch {
        // A locked wallet answers `eth_accounts` with an empty array rather than
        // an error, so this is the rarer case: a provider that refused the read
        // outright. Nothing to recover, and nothing to say.
      }
    })();

    return () => {
      alive = false;
    };
  }, []);

  /* --------------------------- the wallet's news -------------------------- */

  /// Bound to the CHOSEN provider rather than to the global, which is the whole
  /// point of the discovery above: events from the wallet the user is actually
  /// using, not from whichever extension won the load race. Re-bound when the
  /// choice changes and torn down on unmount, so a switch in MetaMask cannot
  /// leave a stale address on screen beside a Claim button.
  useEffect(() => {
    const eth: Eip1193 | undefined = chosen?.provider;
    if (!eth?.on) return;

    const onAccounts = (...a: unknown[]) => {
      const [next] = Array.isArray(a[0]) ? (a[0] as Address[]) : [];
      // An empty array is what arrives when the wallet is locked or the origin
      // is revoked. It means disconnected, and every consumer must return to its
      // connect form at once.
      setAccount(next ?? null);
    };
    const onChain = (...a: unknown[]) => {
      // Providers send this as a hex string. `parseInt` with radix 16 accepts the
      // 0x prefix, and anything unparseable becomes null rather than NaN so
      // `onArc` reads false instead of comparing against a NaN.
      const raw = a[0];
      const id = typeof raw === "string" ? Number.parseInt(raw, 16) : Number(raw);
      setChainId(Number.isFinite(id) ? id : null);
    };

    eth.on("accountsChanged", onAccounts);
    eth.on("chainChanged", onChain);

    return () => {
      // `removeListener` or `off`, whichever this provider has, called on the
      // provider so an implementation using `this` still works.
      const drop = eth.removeListener ?? eth.off;
      drop?.call(eth, "accountsChanged", onAccounts);
      drop?.call(eth, "chainChanged", onChain);
    };
  }, [chosen]);

  const value = useMemo<Wallet>(
    () => ({
      chosen,
      account,
      chainId,
      hasWallet,
      onArc: chainId === arc.id,
      busy,
      balanceUsdc6,
      connect,
      disconnect,
      changeWallet,
    }),
    [chosen, account, chainId, hasWallet, busy, balanceUsdc6, connect, disconnect, changeWallet]
  );

  return (
    <WalletContext.Provider value={value}>
      {children}
      {/* Rendered ONCE, here, rather than by each consumer: two components each
          rendering their own copy could both be open at the same time. */}
      {picking && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Choose a wallet"
          onClick={() => setPicking(false)}
          // rgb(var(--x-rgb) / a), never rgba(var(--x), a), which is not a
          // colour. The scrim is the page's own ground, so it darkens in dark
          // and lightens in light instead of being a fixed black wash.
          className="fixed inset-0 z-50 grid place-items-center p-4"
          style={{backgroundColor: "rgb(var(--page-rgb) / 0.72)"}}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[320px] rounded-card border border-line bg-card p-3"
          >
            <p className="px-2 pb-2 pt-1 text-[13px] leading-relaxed text-bone">
              You have more than one wallet. Which should Argus use?
            </p>
            {wallets.map((w) => (
              <button
                key={w.rdns}
                type="button"
                onClick={() => void connectWith(w)}
                disabled={busy}
                className="flex w-full items-center gap-3 rounded-[6px] px-2 py-2.5 text-left text-[14px] text-bone transition-colors hover:bg-nav disabled:opacity-40
                  focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi"
              >
                {w.icon ? (
                  // A plain <img>, not next/image: the source is a data: URI the
                  // extension supplied, which next/image cannot optimise and
                  // would refuse without a remotePatterns entry per wallet.
                  // Decorative, so the alt is empty and the name carries it.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={w.icon} alt="" width={20} height={20} className="shrink-0 rounded-[4px]" />
                ) : (
                  <span aria-hidden className="h-5 w-5 shrink-0 rounded-[4px] bg-line" />
                )}
                {w.name}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setPicking(false)}
              className="mt-1 w-full rounded-[6px] px-2 py-2 text-center text-[12px] text-muted transition-colors hover:text-bone
                focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </WalletContext.Provider>
  );
}
