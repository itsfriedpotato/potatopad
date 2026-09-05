"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { SITE_NAME } from "@/lib/siteBrand";

// Bump the version to re-prompt every visitor (e.g. if the terms materially change).
// The prefix is historical and deliberately NOT rebranded: it is a localStorage
// key, invisible to users, and renaming it would re-prompt every existing visitor.
const ACCEPT_KEY = "potatopad:disclaimer:v1";

/**
 * The modal scrim. A 75%-black wash under a blur was right on a near-black page;
 * on white it would black out the whole site behind the dialog, so it is a light
 * protocol-navy veil instead, and the blur is gone (depth here is the card's own
 * 1px rule, per design/DESIGN.md 3).
 */
const SCRIM =
  "fixed inset-0 z-[100] flex items-center justify-center bg-[rgba(27,49,88,0.35)] p-4";

/**
 * First-visit risk gate. A new visitor must tick the acknowledgment box and press
 * Continue before using the site. The choice is remembered in localStorage, so it
 * only shows once per browser. The /terms page is never gated, so the full
 * disclaimers are always readable.
 */
export function DisclaimerGate() {
  const pathname = usePathname();
  const [accepted, setAccepted] = useState(true); // assume accepted until we check (avoids SSR flash)
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    let has = false;
    try {
      has = !!window.localStorage.getItem(ACCEPT_KEY);
    } catch {
      has = false; // storage blocked — better to show the gate than skip it
    }
    setAccepted(has);
  }, []);

  const visible = !accepted && pathname !== "/terms";

  // Lock background scroll while the gate is open.
  useEffect(() => {
    if (!visible) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [visible]);

  if (!visible) return null;

  function accept() {
    if (!checked) return;
    try {
      window.localStorage.setItem(ACCEPT_KEY, new Date().toISOString());
    } catch {
      // ignore — they'll just see it again next visit
    }
    setAccepted(true);
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="disclaimer-title"
      className={SCRIM}
    >
      <div className="card w-full max-w-md p-6">
        <div className="flex items-center gap-2 text-[#664C88]">
          <AlertTriangle className="h-5 w-5" aria-hidden />
          <h2 id="disclaimer-title" className="font-display text-lg font-bold text-[#1B3158]">
            Before you continue
          </h2>
        </div>

        <div className="mt-3 space-y-2 text-sm leading-relaxed text-[#41464C]">
          <p>
            Anyone can launch a token on {SITE_NAME}, and the coins here are made by third
            parties, so we don&apos;t vet or endorse any of them.
          </p>
          <p>
            Crypto is volatile and nothing here is financial advice, so only trade what you can
            afford to lose.
          </p>
        </div>

        <label className="mt-4 flex cursor-pointer items-start gap-2.5 rounded-lg border border-[#D5E0E7] bg-[#F4F6F8] p-3 text-sm text-[#41464C]">
          <input
            type="checkbox"
            checked={checked}
            onChange={(e) => setChecked(e.target.checked)}
            className="mt-0.5 h-4 w-4 shrink-0 accent-[#664C88]"
          />
          <span>
            I have read and agree to the{" "}
            <Link
              href="/terms"
              target="_blank"
              className="text-[#2F578C] underline underline-offset-2 hover:text-[#1B3158]"
            >
              Terms &amp; Disclaimers
            </Link>
            .
          </span>
        </label>

        <button
          type="button"
          onClick={accept}
          disabled={!checked}
          className="btn-primary mt-4 w-full justify-center disabled:cursor-not-allowed disabled:opacity-40"
        >
          Continue
        </button>
      </div>
    </div>
  );
}
