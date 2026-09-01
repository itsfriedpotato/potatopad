import type { Metadata } from "next";
import { HookCanvas } from "@/components/hooks/HookCanvas";
import { MAX_CUT_BPS, MAX_FEE_PIPS } from "@/lib/hooks/graph";
import { SITE_NAME } from "@/lib/siteBrand";

export const metadata: Metadata = {
  title: `Hook Lab · ${SITE_NAME}`,
  description: "Wire up how your coin's pool behaves, then launch it.",
};

const DEPLOY_PRICE_ETH = "0.05";

/**
 * The Hook Lab.
 *
 * Prototype surface for the v4 hook composer. Standalone and unlinked from the
 * nav while the vocabulary is still moving: the graph model is settled and
 * tested, but the interpreter contract is not written yet, so nothing here can
 * be launched.
 */
export default function HookLabPage() {
  return (
    // Near-full-bleed on purpose: the canvas is the product, and every pixel of
    // page chrome is a pixel the graph cannot use.
    <main className="mx-auto w-full max-w-[1800px] px-3 py-5 sm:px-5">
      <header className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h1 className="font-display text-xl font-bold tracking-tight text-[#1B3158] sm:text-2xl">
          Build how your coin trades
        </h1>
        <p className="text-[12px] text-[#41464C]">
          Wire blocks together to decide what your pool does on every trade. Launch it for {DEPLOY_PRICE_ETH} ETH.
        </p>
      </header>

      {/* Three steps, because "wire blocks together" means nothing to someone who
          has never opened a node editor, and Ramp is not a word anyone guesses. */}
      <details className="group mb-3">
        <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 card-level-1 rounded-md px-2.5 py-1 text-[11px] font-semibold text-[#41464C] transition-colors hover:text-[#1B3158]">
          <span className="transition-transform group-open:rotate-90">&rsaquo;</span> How it works
        </summary>
        <section className="mt-2 grid gap-2 sm:grid-cols-3">
        {[
          {
            n: "1",
            // The three step colours mirror the block kinds on the canvas
            // (input / shape / result). All three are text-safe on white.
            tone: "text-[#2F578C]",
            head: "Start with a fact",
            body: (
              <>
                An <b className="font-semibold text-[#1B3158]">Input</b> is something true about the trade happening
                right now: how old the coin is, whether this is a buy or a sell, how long that wallet has held, how big
                the trade is.
              </>
            ),
          },
          {
            n: "2",
            tone: "text-[#41464C]",
            head: "Shape it",
            body: (
              <>
                A <b className="font-semibold text-[#1B3158]">Ramp</b> slides between two values as a number grows, so
                25% at launch can fade to 1% over 50 blocks. <b className="font-semibold text-[#1B3158]">If / Else</b>{" "}
                picks between two. The rest is ordinary arithmetic and comparisons.
              </>
            ),
          },
          {
            n: "3",
            tone: "text-[#664C88]",
            head: "Make it happen",
            body: (
              <>
                A <b className="font-semibold text-[#1B3158]">Result</b> block is where it lands. Set the fee, block the
                trade, take a cut, or award points. You can use several at once.
              </>
            ),
          },
        ].map((s) => (
          <div key={s.n} className="card-level-1 rounded-xl p-3">
            <p className={`text-[10px] font-semibold uppercase tracking-wide ${s.tone}`}>
              {s.n} &middot; {s.head}
            </p>
            <p className="mt-1.5 text-[11px] leading-relaxed text-[#41464C]">{s.body}</p>
          </div>
        ))}
        </section>
      </details>

      {/* Fills the viewport minus the site header and this page's own chrome.
          The honesty panel below is reachable by scrolling, which is the right
          trade: people work in the canvas continuously and read that panel once. */}
      <div className="h-[calc(100vh-11.5rem)] min-h-[480px]">
        <HookCanvas />
      </div>

      {/*
        This section replaced an earlier one that claimed a honeypot was
        impossible to build here. That was true when the palette only did fees.
        It is NOT true now, and leaving it up would have been the single most
        dishonest thing on the page.
      */}
      <section className="mt-5 card-level-1 rounded-xl p-4">
        <h2 className="text-[11px] font-semibold uppercase tracking-wide text-[#41464C]">
          Real power, and what we do about it
        </h2>
        <div className="mt-2.5 grid gap-4 sm:grid-cols-3">
          <div>
            <p className="text-[11px] font-semibold text-[#2F578C]">You can build a lot</p>
            <p className="mt-1 text-[11px] leading-relaxed text-[#41464C]">
              A hook runs inside every swap, so it can do far more than set a price. Change the fee, stop a trade,
              skim a cut to burn or to holders, keep score for an airdrop, roll dice. One pool gets exactly one hook,
              so wiring blocks together is the only way to combine behaviours at all.
            </p>
          </div>
          <div>
            <p className="text-[11px] font-semibold text-notable">Some of it can hurt people</p>
            <p className="mt-1 text-[11px] leading-relaxed text-[#41464C]">
              Blocking trades and taking cuts are genuinely dangerous. &ldquo;Stop everyone except the creator from
              selling&rdquo; is a honeypot, and it is only a few blocks long. We do not pretend that is unbuildable,
              because pretending would not make it untrue.
            </p>
          </div>
          <div>
            <p className="text-[11px] font-semibold text-[#664C88]">So we read it back</p>
            <p className="mt-1 text-[11px] leading-relaxed text-[#41464C]">
              Every graph is analysed and labelled before it goes anywhere, and that label follows the coin onto its
              token page. A graph that can stop a trade based on <i>who</i> is trading gets flagged as a honeypot
              shape, loudly. Fees are capped at {(MAX_FEE_PIPS / 10_000).toFixed(0)}% and cuts at{" "}
              {(MAX_CUT_BPS / 100).toFixed(0)}% by the contract, not by this editor.
            </p>
          </div>
        </div>
      </section>
    </main>
  );
}
