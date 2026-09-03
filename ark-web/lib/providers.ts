/// Wallet discovery, EIP-6963.
///
/// THE BUG THIS FIXES, and it is not ours yet only because nobody with two
/// extensions has complained here. `window.ethereum` is a single slot and every
/// injected wallet writes to it, so with more than one installed the page talks
/// to whichever won the race at load rather than the one the user is looking
/// at. The sibling Argus site hit exactly this: a user connected one address in
/// MetaMask and the panel stayed pinned to a different one, and no amount of
/// `accountsChanged` or `wallet_requestPermissions` could move it, because
/// those were being sent to a different wallet entirely.
///
/// EIP-6963 is the standard answer. Instead of reading a global, the page
/// dispatches `eip6963:requestProvider` and every installed wallet answers with
/// its own `eip6963:announceProvider` carrying its identity and its provider
/// object. The page then holds a LIST and the user picks, which is the only
/// correct model once more than one wallet exists.
///
/// `window.ethereum` stays as the last resort, for a wallet too old to announce.

export interface Eip1193 {
  request: (args: {method: string; params?: unknown}) => Promise<unknown>;
  on?: (event: string, handler: (...a: unknown[]) => void) => void;
  removeListener?: (event: string, handler: (...a: unknown[]) => void) => void;
  off?: (event: string, handler: (...a: unknown[]) => void) => void;
}

export interface WalletChoice {
  /// Stable per install, from the wallet itself.
  uuid: string;
  name: string;
  /// A data: URI the wallet supplies. Rendered at 20px, never trusted as a link.
  icon: string;
  /// Reverse-DNS id, e.g. "io.metamask". What we persist.
  rdns: string;
  provider: Eip1193;
}

interface AnnounceEvent extends Event {
  detail?: {
    info?: {uuid?: string; name?: string; icon?: string; rdns?: string};
    provider?: Eip1193;
  };
}

/// Remembered across visits so a returning visitor is not asked every time.
/// Namespaced the way `ark:theme` is; the sibling site's key is its own.
const PICK_KEY = "ark:wallet-rdns";

export function rememberedRdns(): string | null {
  try {
    return window.localStorage.getItem(PICK_KEY);
  } catch {
    // Safari in a private window throws on touching localStorage at all, so the
    // property access is inside the try and not just the call.
    return null;
  }
}

export function rememberRdns(rdns: string): void {
  try {
    window.localStorage.setItem(PICK_KEY, rdns);
  } catch {
    // Private window. The choice just is not remembered.
  }
}

/// Forget the chosen wallet, so the next Connect asks again.
///
/// Disconnecting HAS to clear this, and for two reasons here rather than the
/// one the sibling site has. Theirs: otherwise the next Connect silently reuses
/// the same wallet, which is indistinguishable from the button not working.
/// Ours as well: this key is what gates the silent `eth_accounts` read on
/// mount, so leaving it behind means a disconnect that survives until the next
/// reload and then quietly undoes itself. See lib/wallet.tsx.
export function forgetRdns(): void {
  try {
    window.localStorage.removeItem(PICK_KEY);
  } catch {
    // Private window; nothing was stored to remove.
  }
}

/// Every wallet that answers, collected over a short window.
///
/// Announcements are events, not a registry, so there is no moment at which the
/// list is known to be complete: a wallet that initialises late simply answers
/// late. 350ms is long enough for extensions already running and short enough
/// that Connect does not feel stalled. The listener is removed afterwards so a
/// late arrival cannot mutate a list the UI has already rendered.
export function discoverWallets(timeoutMs = 350): Promise<WalletChoice[]> {
  if (typeof window === "undefined") return Promise.resolve([]);

  return new Promise((resolve) => {
    const found = new Map<string, WalletChoice>();

    const onAnnounce = (e: Event) => {
      const {detail} = e as AnnounceEvent;
      const info = detail?.info;
      const provider = detail?.provider;
      if (!info?.rdns || !provider || typeof provider.request !== "function") return;
      // Keyed on rdns, not uuid: a wallet that announces twice is one wallet,
      // and a duplicated row in a picker is indistinguishable from two installs.
      found.set(info.rdns, {
        uuid: info.uuid ?? info.rdns,
        name: info.name ?? info.rdns,
        icon: info.icon ?? "",
        rdns: info.rdns,
        provider,
      });
    };

    window.addEventListener("eip6963:announceProvider", onAnnounce);
    window.dispatchEvent(new Event("eip6963:requestProvider"));

    window.setTimeout(() => {
      window.removeEventListener("eip6963:announceProvider", onAnnounce);
      resolve([...found.values()]);
    }, timeoutMs);
  });
}

/// The legacy fallback, used only when nothing announced.
///
/// `window.ethereum.providers` is the pre-6963 convention some wallets still
/// populate when they detect a collision. It is checked BEFORE the bare global
/// for the same reason 6963 exists: the array knows there is more than one, the
/// global does not.
export function legacyWallets(): WalletChoice[] {
  if (typeof window === "undefined") return [];
  const eth = (window as {ethereum?: Eip1193 & {providers?: Eip1193[]}}).ethereum;
  if (!eth) return [];

  const list = Array.isArray(eth.providers) && eth.providers.length > 0 ? eth.providers : [eth];
  return list.map((provider, i) => {
    const p = provider as Eip1193 & {isMetaMask?: boolean; isRabby?: boolean; isPhantom?: boolean};
    // Rabby before MetaMask: Rabby sets isMetaMask too, for compatibility with
    // sites that sniff for it, so testing MetaMask first mislabels every Rabby.
    const name = p.isRabby
      ? "Rabby"
      : p.isPhantom
        ? "Phantom"
        : p.isMetaMask
          ? "MetaMask"
          : "Injected wallet";
    return {uuid: `legacy-${i}`, name, icon: "", rdns: `legacy:${name}:${i}`, provider};
  });
}

/// Discovery, with the legacy path only when the standard one found nothing.
export async function availableWallets(): Promise<WalletChoice[]> {
  const announced = await discoverWallets();
  return announced.length > 0 ? announced : legacyWallets();
}
