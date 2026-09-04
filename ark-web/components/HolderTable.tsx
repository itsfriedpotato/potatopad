"use client";

import {useEffect, useState} from "react";

type Holder = {address: string; balance: string; shareBps: number; isPool: boolean};

type State =
  | {kind: "loading"}
  | {kind: "error"; reason: string}
  | {
      kind: "ok";
      holders: Holder[];
      holderCount: number;
      accountedBps: number;
      walkComplete: boolean;
    };

const FOCUS =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi";

const short = (a: string) => (a.length > 10 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a);

/// Top holders of one token.
///
/// Every balance shown is a live `balanceOf` read through Multicall3, so the
/// NUMBERS are exact. What can be incomplete is the SET: candidates come from a
/// bounded walk of Transfer logs, so an address whose only transfers are older
/// than the walk is missing entirely. `accountedBps` is what makes that legible,
/// and it is rendered rather than hidden, because a "top holders" table that
/// silently covers a quarter of the supply is a ranking of the wrong thing.
export function HolderTable({token, symbol}: {token: string; symbol: string}) {
  const [state, setState] = useState<State>({kind: "loading"});

  useEffect(() => {
    let alive = true;
    // Distinguishes OUR deadline firing from React tearing the component down,
    // which are the same AbortError and must not read the same to a user.
    let unmounting = false;
    const ctrl = new AbortController();

    // A DEADLINE. This route reads the chain live: it walks 80 pages of Transfer
    // logs and then reads every candidate's balance through Multicall3, which is
    // about 10 seconds on a good day and unbounded on a bad one. Without this,
    // one stalled endpoint leaves the panel saying "Reading balances..." forever,
    // which is indistinguishable from a token nobody holds.
    const deadline = setTimeout(() => ctrl.abort(), 45_000);

    (async () => {
      try {
        const res = await fetch(`/api/holders?token=${token}&limit=25`, {signal: ctrl.signal});
        const body = await res.json();
        if (!alive) return;
        if (body.error) {
          setState({kind: "error", reason: String(body.error)});
          return;
        }
        setState({
          kind: "ok",
          holders: body.holders ?? [],
          holderCount: body.holderCount ?? 0,
          accountedBps: body.accountedBps ?? 0,
          walkComplete: body.walkComplete === true,
        });
      } catch (err) {
        if (!alive) return;
        // An abort here is either our own deadline or the component unmounting.
        // The first is worth saying out loud; the second has nobody to say it to.
        if (err instanceof DOMException && err.name === "AbortError") {
          if (!unmounting) {
            setState({
              kind: "error",
              reason: "reading holders took longer than 45 seconds, so it was stopped",
            });
          }
          return;
        }
        setState({kind: "error", reason: "the holder list did not answer"});
      } finally {
        clearTimeout(deadline);
      }
    })();

    return () => {
      alive = false;
      unmounting = true;
      clearTimeout(deadline);
      ctrl.abort();
    };
  }, [token]);

  return (
    <section className="rounded-card border border-line bg-card p-6">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="font-display text-[19px] leading-none text-bone">Holders</h2>
        {state.kind === "ok" && (
          <span className="text-[10px] uppercase tracking-[0.09em] text-gold-lo">
            {state.walkComplete ? `${state.holderCount} holders` : `${state.holderCount}+ found`}
          </span>
        )}
      </div>

      {state.kind === "loading" && (
        <div className="mt-5">
          <p className="text-[12px] text-muted">Reading balances from the chain…</p>
          {/* Named, because the wait is real and unexplained waiting reads as a
              hang. Arc has no indexer, so this walks Transfer logs and then asks
              the chain for every balance rather than trusting a replay. */}
          <p className="mt-1.5 max-w-[52ch] text-[11px] leading-relaxed text-muted/60">
            Arc has no indexer, so this reads every holder&apos;s balance directly. It
            usually takes about ten seconds.
          </p>
        </div>
      )}

      {state.kind === "error" && (
        <p role="alert" className="mt-5 text-[12px] leading-relaxed text-loss">
          {state.reason}.
        </p>
      )}

      {state.kind === "ok" && state.holders.length === 0 && (
        <p className="mt-5 text-[12px] leading-relaxed text-muted">
          No holders found with a balance above zero.
        </p>
      )}

      {state.kind === "ok" && state.holders.length > 0 && (
        <>
          {/* 240, and it was 380, which is the width of the COLUMN this card
              sits in on the token page - `lg:grid-cols-[1fr_380px]`. The floor
              was set to the column and the card's own `p-6` was never subtracted
              from it, so the table was 34px wider than the box holding it and
              the Share column was permanently scrolled off the right edge:
              measured at a 1440px viewport, card 380 (2px of border, 48 of
              padding), scroller 346, table 380. The reader saw values reading
              "7." and a header reading "SH", on a card with visible empty space,
              which is why it read as a rendering fault rather than as something
              to scroll.

              The new figure is the narrowest the three columns fit on ONE line
              rather than a rounder number: measured by squeezing the scroller,
              the row wraps at 230px and stops wrapping at 232, with the Pool
              badge present on the widest row. Every cell here is fixed-length by
              construction - `short()` gives eleven characters whatever the
              address, a share cannot pass "100.00%" and the rank cannot pass 25
              - so that boundary does not move with the data. 240 keeps eight
              pixels of slack for a font that falls back, fits 346 with room to
              spare, and at a 320px viewport, where the grid has collapsed and
              the scroller is 239, it overflows by a single pixel and the
              scroller absorbs it. The min-width is not removable: below 232 the
              address wraps under its own badge, and scrolling a table is better
              than folding one. */}
          <div className="mt-5 -mx-2 overflow-x-auto">
            <table className="w-full min-w-[240px] border-collapse text-[12px]">
              <thead>
                <tr className="text-[10px] uppercase tracking-[0.09em] text-gold-lo">
                  <th className="px-2 pb-2 text-left font-normal">#</th>
                  <th className="px-2 pb-2 text-left font-normal">Address</th>
                  <th className="px-2 pb-2 text-right font-normal">Share</th>
                </tr>
              </thead>
              <tbody>
                {state.holders.map((h, i) => (
                  <tr key={h.address} className="border-t border-line/60">
                    <td className="px-2 py-2 tabular-nums text-muted/60">{i + 1}</td>
                    <td className="px-2 py-2">
                      <a
                        href={`https://arc-scan.org/address/${h.address}`}
                        target="_blank"
                        rel="noreferrer noopener"
                        className={`text-gold-lo transition-colors hover:text-gold-hi ${FOCUS}`}
                      >
                        {short(h.address)}
                      </a>
                      {/* Labelled, not filtered. Dropping the pool would make
                          every percentage below stop adding up to anything a
                          reader could check. */}
                      {h.isPool && (
                        <span className="ml-2 rounded-[3px] border border-line px-1.5 py-0.5 text-[9px] uppercase tracking-[0.08em] text-muted/70">
                          Pool
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-2 text-right tabular-nums text-bone">
                      {(h.shareBps / 100).toFixed(2)}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <p className="mt-4 text-[10px] leading-relaxed text-muted/60">
            Balances are read live from the chain, so each figure is exact. The list is
            built from recent transfers, so it accounts for{" "}
            <span className="text-muted">{(state.accountedBps / 100).toFixed(1)}%</span> of
            supply
            {state.walkComplete
              ? ", which is all of it."
              : `. Holders whose last ${symbol} transfer is older than the window this scanned are not listed, so read this as the largest holders found rather than a definitive top 25.`}
          </p>
        </>
      )}
    </section>
  );
}
