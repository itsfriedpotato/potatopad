"use client";

import {useState} from "react";

import {useWallet} from "@/lib/wallet";
import {SESSION_PROMISE, SESSION_WAITING, useWalletSession} from "@/lib/profile/useSession";

/**
 * THE "CONNECT X" CONTROL, AND ONLY WHEN THERE IS SOMETHING TO CONNECT.
 *
 * 🔴 THIS COMPONENT IS THE OWNER'S HALF ONLY. A profile that HAS a linked
 * handle renders its badge on the server, in page.tsx, because a verified handle
 * is public and needs no wallet, no javascript and no client bundle to show. All
 * that is left for the client is the button, which nobody but the owner can use,
 * and which therefore cannot be decided on a server that has no session.
 *
 * It links rather than proving anything. `app/api/auth/x` authorises the caller
 * from the session cookie and runs the OAuth exchange; a button that navigated
 * somewhere with an address in the query would be a request anybody could forge.
 */

/// Which leg is running, because the two look nothing alike to the person
/// watching and one label cannot describe both.
///
/// 🔴 THE BUG THIS TYPE EXISTS TO PREVENT. `busy` was a boolean set BEFORE
/// `ensureSession()`, so the page behind an open wallet dialog read
/// "Opening X...". Somebody staring at a signature request on a page that claims
/// to be opening X concludes the signature IS the X step, and a wallet heading it
/// "Unknown Signature Type" completes the picture: a free `personal_sign` reads
/// as a transaction they are being charged for. It was reported in exactly those
/// words.
type Phase = null | "signing" | "opening";

export function XConnect({address, ready}: {address: string; ready: boolean}) {
  const {account} = useWallet();
  const {willPrompt, ensureSession} = useWalletSession();
  const [phase, setPhase] = useState<Phase>(null);
  const [error, setError] = useState("");

  const isOwner = account !== null && account.toLowerCase() === address.toLowerCase();
  if (!isOwner) return null;

  /// Whether a wallet dialog is actually coming, which is the only thing that
  /// makes the warning below true. `ensureSession` returns without touching the
  /// wallet when the session is already this account's, so announcing a
  /// signature there would describe a prompt that never opens.
  ///
  /// 🔴 THE HOOK'S OWN COMPARISON, not a second copy of it. This was computed
  /// here and again in ./EditProfile.tsx, and the two spellings had already
  /// drifted: one tested `!sessionFor` and so went quiet after a WALLET SWITCH,
  /// which is precisely when a prompt is coming. `willPrompt` is derived beside
  /// the early return it predicts, so a caller cannot promise silence and then
  /// interrupt.
  ///
  /// It stays true while the first session read is in flight, because
  /// `sessionFor` does not distinguish "not read yet" from "no session". That
  /// erring is deliberate: a warning that appears and resolves is a flicker, a
  /// missing one is the surprise being fixed here.
  const needsSignature = willPrompt;

  // 🔴 AN ENABLED BUTTON THAT 404s IS WORSE THAN A DISABLED ONE. Without X
  // credentials the route cannot start an OAuth flow, and a live looking button
  // that fails on click reads as an outage rather than as a feature that is not
  // switched on. The server decides, because the credentials are the server's;
  // this turns itself on the day they land, with nothing to remember.
  if (!ready) {
    return (
      <span className="inline-flex items-center gap-2">
        <button
          type="button"
          disabled
          className="inline-flex items-center gap-1.5 rounded-[5px] border border-line bg-nav px-2.5 py-1.5
            text-[12px] text-muted opacity-60"
        >
          <XGlyph />
          Connect X
        </button>
        <span className="text-[12px] text-muted">Not set up yet.</span>
      </span>
    );
  }

  async function connect() {
    // The label starts on the leg that is about to run, never on the one after
    // it. Straight to "opening" when the session is already open, so a user who
    // signed last week is not told to check a wallet that stays shut.
    setPhase(needsSignature ? "signing" : "opening");
    setError("");
    try {
      // 🔴 OPEN A SESSION FIRST. This shipped without it and told somebody whose
      // wallet was connected in the nav to "sign in with your wallet first",
      // which is a true sentence about a fact they could not see: a connected
      // wallet is a browser state and a session is a server one. The route was
      // right to refuse; the caller had never asked for the thing it wanted.
      await ensureSession();
      // The signature is done and the flow is genuinely leaving for X now. This
      // is the earliest honest moment for that label.
      setPhase("opening");
      const res = await fetch("/api/auth/x", {cache: "no-store"});
      const body = (await res.json().catch(() => ({}))) as {url?: string; error?: string};
      if (!res.ok || !body.url) throw new Error(body.error || "Could not start.");
      window.location.href = body.url;
    } catch (e) {
      // 🔴 The button stops spinning on the failure path only. On the success
      // path the page is navigating away, and clearing it would flash the idle
      // label for the moment before the browser leaves.
      // Declining the wallet prompt is a decision, not a failure, and every
      // injected wallet reports it as a rejection. The button goes quiet rather
      // than showing an error for something the user chose.
      const msg = e instanceof Error ? e.message : "";
      setError(/user rejected|denied|rejected the request/i.test(msg) ? "" : msg || "Could not start.");
      setPhase(null);
    }
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
      <button
        type="button"
        onClick={() => void connect()}
        disabled={phase !== null}
        className="inline-flex items-center gap-1.5 rounded-[5px] border border-line bg-nav px-2.5 py-1.5
          text-[12px] text-muted transition-colors hover:border-gold-lo hover:text-bone disabled:opacity-40
          focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi"
      >
        <XGlyph />
        {phase === "signing" ? SESSION_WAITING : phase === "opening" ? "Opening X..." : "Connect X"}
      </button>
      {/* 🔴 SAID BEFORE THE CLICK, NOT AFTER IT. The prompt cannot be removed:
          the route binds an X handle to a wallet, so the server has to know the
          caller controls that wallet, or anyone could link their X account to
          somebody else's address. What it can stop being is a SURPRISE. "No
          transaction" carries the whole load, because the report was "it opens a
          trx? thats confusing" and a wallet heading it "Unknown Signature Type"
          says nothing to contradict that.
          🔴 ONE CONSTANT, NOT TWO MATCHING LITERALS. It is the SAME signature
          opening the SAME session, so a user who signs here does not sign again
          to save, and two spellings of one promise read as two different
          prompts. It was kept in step by a comment asking the next reader to be
          careful; it is now `SESSION_PROMISE`, beside the hook that owns the
          session. */}
      {error ? (
        <span className="text-[12px] text-loss">{error}</span>
      ) : needsSignature && phase === null ? (
        <span className="text-[12px] text-muted">{SESSION_PROMISE}</span>
      ) : null}
    </span>
  );
}

/// The X mark, inline rather than a file: it is 14px, it is one path, and a
/// network request for it would cost more than the markup does.
export function XGlyph() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
    </svg>
  );
}
