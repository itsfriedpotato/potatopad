/**
 * The hashes of the transactions this page sent, kept in this browser so "View transaction" (U16) is still there after a reload. The
 * contract stores no hash, so on another device, or for a transaction sent elsewhere, there is no link.
 *
 * A kept hash is only ever a link to the explorer, and only the resolver decides whether a finished state is shown at all: that is
 * read from the chain, never from here. What is read back is held to the shape of a transaction hash; anything else is dropped.
 */
import type { Address, Hex } from "viem";
import type { Session } from "./view";

const KEYS: ReadonlyArray<keyof Session> = ["depositTx", "claimTx", "lateTx", "refundTx", "burnTx"];
const HASH = /^0x[0-9a-fA-F]{64}$/;

type Store = Pick<Storage, "getItem" | "setItem">;

export const sentKey = (migration: Address, account: Address) => `argus-migrate:sent:${migration.toLowerCase()}:${account.toLowerCase()}`;

/** This browser's storage, or null where there is none or it is closed (private modes, a server render). */
export function browserStore(): Store | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** The hashes kept for one account on one migration. Never throws; a damaged entry reads as empty. */
export function loadSent(store: Store | null, migration: Address, account: Address): Session {
  if (!store) return {};
  try {
    const raw = store.getItem(sentKey(migration, account));
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return {};
    const out: Session = {};
    for (const key of KEYS) {
      const value = (parsed as Record<string, unknown>)[key];
      if (typeof value === "string" && HASH.test(value)) out[key] = value as Hex;
    }
    return out;
  } catch {
    return {};
  }
}

/** Keep one account's hashes. Never throws: a full or closed storage only means no link after a reload. */
export function saveSent(store: Store | null, migration: Address, account: Address, session: Session): void {
  if (!store) return;
  try {
    store.setItem(sentKey(migration, account), JSON.stringify(session));
  } catch {
    // nothing to do: the link is a convenience
  }
}
