"use client";

import {useCallback, useEffect, useState} from "react";
import type {Address} from "viem";

import {AUTH_DOMAIN, buildMessage, subjectFor} from "@/lib/auth/message";
import {walletClient} from "@/lib/swap";
import {useWallet} from "@/lib/wallet";

/**
 * THE ONE SIGNATURE, SHARED BY EVERYTHING THAT NEEDS IT.
 *
 * 🔴 A CONNECTED WALLET IS NOT A SESSION, AND CONFLATING THEM IS THE BUG THIS
 * HOOK EXISTS TO STOP HAPPENING TWICE. `useWallet()` says which address this
 * browser has unlocked; the session cookie says the SERVER has been shown a
 * signature from it. The first costs a click in an extension and proves nothing
 * to us. The second is the only thing `app/api/profile` and `app/api/auth/x`
 * accept.
 *
 * The Connect X button shipped without this and answered "Sign in with your
 * wallet first" to somebody whose wallet was plainly connected in the nav.
 * Nothing was wrong with the route: the caller had simply never opened a
 * session, because only the save path knew it had to.
 *
 * IDEMPOTENT, so a caller may `await ensureSession()` before every request
 * without thinking about it. It costs a wallet dialog exactly once per browser
 * per week, and after that returns before touching the network.
 */

/// What the panel and the X button both need. `sessionFor` is null while the
/// first read is in flight AND when there is genuinely no session; the two are
/// not distinguished because nothing acts on the difference. `ensureSession`
/// resolves the question either way.
export type WalletSession = {
  /// The address the server says this browser is, lowercase, or null.
  sessionFor: string | null;
  /// Open one if there is not one already. Throws with a message worth showing.
  ensureSession: () => Promise<void>;
};

export function useWalletSession(): WalletSession {
  const {account, chosen} = useWallet();
  const [sessionFor, setSessionFor] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    fetch("/api/profile/session", {cache: "no-store"})
      .then((r) => r.json())
      .then((b: {address?: string | null}) => {
        if (live) setSessionFor(b.address ?? null);
      })
      // A failed read is not "no session", it is "we do not know", and the
      // difference costs one avoidable wallet prompt rather than a wrong write:
      // `ensureSession` asks for a signature it may not have needed, and the
      // route mints a session that replaces the one already there.
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  const ensureSession = useCallback(async () => {
    if (!account) throw new Error("Connect a wallet first.");
    // Lowercased on both sides. `chooseWriteAuth` normalises server side and
    // GET /api/profile/session always answers lowercase, so a checksummed
    // account here must not be allowed to look like a different wallet.
    if (sessionFor && sessionFor.toLowerCase() === account.toLowerCase()) return;

    const who = account as Address;
    const res = await fetch(`/api/profile/nonce?address=${who}`, {cache: "no-store"});
    const issued = (await res.json().catch(() => ({}))) as {nonce?: string; error?: string};
    if (!res.ok || !issued.nonce) throw new Error(issued.error || "Could not start sign in.");

    const issuedAt = new Date().toISOString();
    // Built by `buildMessage` here and rebuilt by it on the route, which is the
    // whole reason the two ends agree about what was signed.
    const message = buildMessage({
      domain: AUTH_DOMAIN,
      address: who,
      action: "session",
      subject: subjectFor.session({address: who}),
      nonce: issued.nonce,
      issuedAt,
    });
    const signature = await walletClient(chosen?.provider).signMessage({account: who, message});

    const opened = await fetch("/api/profile/session", {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({address: who, nonce: issued.nonce, issuedAt, signature}),
    });
    const body = (await opened.json().catch(() => ({}))) as {address?: string; error?: string};
    if (!opened.ok) throw new Error(body.error || "Could not sign in.");
    setSessionFor(body.address ?? who.toLowerCase());
  }, [account, chosen, sessionFor]);

  return {sessionFor, ensureSession};
}
