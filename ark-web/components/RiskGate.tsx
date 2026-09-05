"use client";

import Link from "next/link";
import {usePathname} from "next/navigation";
import {useEffect, useRef, useState} from "react";

/// Versioned on purpose. Bumping the suffix re-prompts every visitor, which is
/// the only way to collect a fresh acknowledgment when the terms change
/// materially. The value stored is the acceptance timestamp rather than a bare
/// flag, so "accepted this version, on this date" stays answerable later.
const ACK_KEY = "ark:risk:v1";

/// Never gated. Someone has to be able to read the full text BEFORE accepting
/// it, and a risk notice that hides its own terms behind acceptance is worth
/// nothing.
const OPEN_ROUTES = new Set(["/terms", "/privacy"]);

const FOCUS =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi";

/// Tab stops inside the panel. Requeried on every Tab rather than collected
/// once: Continue is disabled until the box is ticked, and a disabled button is
/// not focusable, so a list taken at mount would permanently omit the one
/// control this dialog exists to reach.
const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * First-visit risk gate.
 *
 * State machine, in the order a visitor meets it:
 *
 *   server render        nothing. needsAck starts false, so there is no gate in
 *                        the HTML that could vanish on hydration.
 *   first client paint   nothing, same reason.
 *   after mount effect   key present in localStorage -> stays closed.
 *                        key absent                 -> opens.
 *                        localStorage throws        -> opens.
 *   exempt route         stays closed regardless, and opens when the visitor
 *                        navigates back to a gated one.
 *
 * Failing open on a risk notice is the wrong direction, so every storage
 * failure counts as "not yet acknowledged". The cost is that a visitor in a
 * locked-down browser sees the gate on every visit, which is the harmless half
 * of the trade.
 */
export function RiskGate() {
  const pathname = usePathname();
  const [needsAck, setNeedsAck] = useState(false);
  const [checked, setChecked] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const restoreTo = useRef<HTMLElement | null>(null);

  useEffect(() => {
    try {
      // The property access sits inside the try, not just the read: Safari in
      // private mode can throw on touching window.localStorage at all.
      if (!window.localStorage.getItem(ACK_KEY)) setNeedsAck(true);
    } catch {
      setNeedsAck(true);
    }
  }, []);

  const open = needsAck && !OPEN_ROUTES.has(pathname);

  // Move focus in, lock the page behind it, and hand focus back on the way out.
  useEffect(() => {
    if (!open) return;
    restoreTo.current = document.activeElement as HTMLElement | null;
    panelRef.current?.focus();

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    return () => {
      document.body.style.overflow = prevOverflow;
      restoreTo.current?.focus?.();
    };
  }, [open]);

  // The trap. Note what is NOT here: no Escape handler, deliberately. Escape on
  // a consent dialog would let a stray keypress stand in for acceptance, and a
  // plain div has no built-in dismiss to suppress. A native <dialog> opened
  // with showModal() would, and would need its cancel event prevented.
  useEffect(() => {
    if (!open) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Tab") return;
      const panel = panelRef.current;
      if (!panel) return;

      const items = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (items.length === 0) {
        e.preventDefault();
        panel.focus();
        return;
      }

      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;

      // The panel itself takes initial focus and is excluded from the cycle by
      // its tabindex of -1, so it needs handling explicitly: without this,
      // Shift+Tab from the panel walks straight out into the browser chrome.
      if (active === panel || !panel.contains(active)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
        return;
      }
      if (e.shiftKey && active === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };

    // Capture phase, so the trap sees the key before anything inside the panel
    // can act on it.
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [open]);

  if (!open) return null;

  function accept() {
    if (!checked) return;
    try {
      window.localStorage.setItem(ACK_KEY, new Date().toISOString());
    } catch {
      // Storage refused the write. Nothing to do: the gate closes for this
      // session and returns on the next visit, which is the safe direction.
    }
    setNeedsAck(false);
  }

  return (
    // Placement is done with AUTO MARGINS on the panel, not `items-end
    // sm:items-center` on this container, and the difference is not cosmetic.
    // Background scroll is locked while this is open and the overlay is the only
    // scrollable thing left, so a panel taller than the viewport has to be
    // scrollable HERE or the overflow is simply unreachable. Cross-axis
    // centering puts the overflow at both ends and a scroll container cannot
    // reach the top one, so on any viewport shorter than the panel it would cut
    // off the heading and the risk copy while leaving Continue on screen: a risk
    // notice acceptable without being readable. Auto margins collapse to zero
    // once the item overflows, so the panel starts at the top and scrolls down
    // instead.
    //
    // The auto margin also suppresses the row container's default
    // `align-items: stretch`, which would otherwise pull the card to full
    // viewport height.
    <div className="fixed inset-0 z-50 flex justify-center overflow-y-auto bg-page/90 p-4 backdrop-blur-sm">
      <div
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="risk-title"
        aria-describedby="risk-body"
        // The one colour on this panel that does NOT flip with the theme. The
        // backdrop above is `bg-page/90` and inverts with the page, but a
        // shadow is an absence of light rather than a brand colour: a pale
        // shadow on a white ground is not a light-theme shadow, it is no shadow.
        // `--shadow` stays black in both and only drops its alpha, hard enough
        // to read on near-black and soft enough not to smear on white.
        className="mt-auto w-full max-w-[460px] rounded-card border border-gold-lo/40 bg-card p-6
                   outline-none shadow-[0_24px_60px_var(--shadow)] sm:my-auto sm:p-7"
      >
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-gold">
          Before you board
        </p>
        {/* "A few things to know", not "Risk notice". Every fact below is unchanged -
            self-custody, irreversibility, volatility, no vetting, no advice -
            and none of it is softened, because a disclosure that stops
            disclosing is worse than a blunt one. What changed is the register:
            the old title announced a warning before saying anything, so a first
            time reader met the word RISK before they met the product, and most
            of what follows is not a risk at all, it is how the thing works. */}
        <h2 id="risk-title" className="mt-2.5 font-display text-[27px] leading-[1.15] text-bone">
          A few things to know
        </h2>

        <div id="risk-body" className="mt-4 space-y-3 text-[15px] leading-[1.65] text-bone">
          <p>
            You trade from your own wallet, and it stays yours &mdash; Argus never holds your funds.
            That also means a transaction cannot be undone once your wallet signs it.
          </p>
          <p className="text-muted">
            Anyone can launch a token here. We do not approve, vet or endorse any of them, and the
            Arc tokens index also lists tokens Argus did not launch. Prices move, a token can lose
            all of its value, and nothing here is financial advice.
          </p>
        </div>

        <label className="mt-5 flex cursor-pointer items-start gap-3 rounded-[6px] border border-line bg-nav p-3.5 text-[14px] leading-[1.55] text-bone">
          <input
            type="checkbox"
            checked={checked}
            onChange={(e) => setChecked(e.target.checked)}
            className={`mt-[3px] h-4 w-4 shrink-0 accent-gold ${FOCUS}`}
          />
          <span>
            I have read and accept the{" "}
            <Link
              href="/terms"
              target="_blank"
              className={`text-gold underline underline-offset-2 hover:text-gold-hi ${FOCUS}`}
            >
              Terms
            </Link>{" "}
            and the{" "}
            <Link
              href="/privacy"
              target="_blank"
              className={`text-gold underline underline-offset-2 hover:text-gold-hi ${FOCUS}`}
            >
              Privacy notice
            </Link>
            .
          </span>
        </label>

        <button
          type="button"
          onClick={accept}
          disabled={!checked}
          className={`mt-5 w-full rounded-[6px] bg-gold px-[22px] py-[11px] text-[14px] font-medium text-gold-on
                      transition-colors hover:bg-gold-hi disabled:cursor-not-allowed disabled:opacity-40
                      disabled:hover:bg-gold ${FOCUS}`}
        >
          Continue
        </button>
      </div>
    </div>
  );
}
