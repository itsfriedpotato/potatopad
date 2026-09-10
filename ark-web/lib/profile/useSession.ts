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

/// The promise made before the one wallet dialog, in ONE place.
///
/// 🔴 IT WAS WRITTEN TWICE, WORD FOR WORD APART. The edit panel said "Signs in
/// once. Free, no transaction." and the Connect X button said "One signature.
/// Free, not a transaction." Those are the same signature opening the same
/// session, and two spellings of one promise read as two different prompts.
/// The whole job of the sentence is to tell somebody that the dialog about to
/// open will not spend their money, so it lives beside the hook that owns the
/// thing being promised about rather than in whichever component said it first.
export const SESSION_PROMISE = "Signs in once. Free, no transaction.";

/// What a caller is shown while the session leg is running.
///
/// 🔴 SEPARATE FROM "SAVING", BECAUSE IT IS NOT SAVING. See `willPrompt`.
export const SESSION_WAITING = "Check your wallet...";

/// What the panel and the X button both need. `sessionFor` is null while the
/// first read is in flight AND when there is genuinely no session; the two are
/// not distinguished because nothing acts on the difference. `ensureSession`
/// resolves the question either way.
export type WalletSession = {
  /// The address the server says this browser is, lowercase, or null.
  sessionFor: string | null;
  /// Whether calling `ensureSession()` right now would open a wallet dialog.
  ///
  /// 🔴 NOT `!sessionFor`, AND THE DIFFERENCE IS A WALLET SWITCH. A session
  /// belonging to ANOTHER address is no session at all for this one: change
  /// account in the extension and `sessionFor` stays truthy while a prompt is
  /// very much coming. Callers were using the short test, so the warning
  /// disappeared at exactly the moment it became true.
  ///
  /// Derived from the SAME comparison `ensureSession` returns early on, and it
  /// has to be: a caller that predicts a prompt differently from the function
  /// that opens one will eventually promise silence and then interrupt.
  willPrompt: boolean;
  /// Open one if there is not one already. Throws with a message worth showing.
  ensureSession: () => Promise<void>;
};

/**
 * Would `ensureSession()` open a wallet dialog right now?
 *
 * PURE, AND EXPORTED SO IT CAN BE TESTED WITHOUT A BROWSER. It is one boolean
 * and it was wrong in two components in two different ways, which is the usual
 * fate of a comparison that is retyped at each call site instead of named once.
 *
 * 🔴 THE CASE THAT WAS MISSED IS THE WALLET SWITCH. `!sessionFor` looks
 * equivalent and is not: after a user changes account in their extension the
 * session belongs to the OLD address, `sessionFor` stays truthy, and the caller
 * concludes no prompt is coming at exactly the moment one is. The comparison
 * has to be against the account being acted for, not against mere existence.
 *
 * TRUE WHILE THE FIRST READ IS IN FLIGHT, because `sessionFor` does not
 * distinguish "not read yet" from "no session". That is deliberate and the two
 * mistakes are not equal: a warning that appears and then resolves is a
 * flicker, and a missing warning is the surprise this whole thing exists to
 * stop. Erring toward warning is the cheap direction.
 *
 * Both sides are lowercased. The route answers lowercase and a wallet hands
 * back EIP-55, so a checksummed account must not read as a different wallet.
 */
export function willPrompt(sessionFor: string | null, account: string | null): boolean {
  // No wallet at all: `ensureSession` throws "Connect a wallet first." rather
  // than opening anything, so nothing is coming and nothing should be promised.
  if (!account) return false;
  return sessionFor === null || sessionFor.toLowerCase() !== account.toLowerCase();
}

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

  return {sessionFor, willPrompt: willPrompt(sessionFor, account), ensureSession};
}
