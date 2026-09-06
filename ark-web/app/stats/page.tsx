import type {Metadata} from "next";
import Link from "next/link";

import {
  nothingToReport,
  padFigures,
  readPadStats,
  type BurnedRow,
  type Figure,
} from "@/lib/padStats";
import {formatCompactUsd} from "@/lib/arc";
import {TokenAvatar} from "@/components/TokenAvatar";

export const metadata: Metadata = {
  title: "Stats",
  description: "Every figure Argus can read off the chain, and the ones it cannot.",
};

/// The pad's aggregate figures, on their own route.
///
/// A SERVER COMPONENT, no client half. Every figure is a chain read the server
/// is already positioned to make, so a fetch-on-mount would move the same reads
/// somewhere slower and hand the reader a grid of spinners on the way.
///
/// A PAGE INVITES MORE TRUST THAN A ROW DID, which is the whole reason this file
/// is shaped the way it is. Four numbers under a board are read as a summary;
/// seven numbers under a heading are read as a report, and a report is expected
/// to be complete. So one thing here is load-bearing and it is not decorative:
/// EVERY FIGURE CARRIES A LINE SAYING WHAT IT ACTUALLY COUNTED. This site
/// shipped a fabricated 24h change and holder count once, and those hints are
/// what stands between this page and doing it again.
///
/// The page used to end with a "What is not here, and why" section - two
/// paragraphs, one on why nothing counts traders and one on why volume is a
/// window rather than a lifetime. It was removed on request on 2026-09-04. Both
/// facts still hold and both now live on the figures themselves, in `padFigures`
/// and at length in the header of lib/padStats.ts. If a figure ever needs a
/// caveat longer than its hint, the honest move is to bring that section back,
/// not to ship the figure without the caveat.
export default async function StatsPage() {
  const stats = await readPadStats();

  return (
    <main className="mx-auto max-w-[1180px] px-4 pb-16 pt-8 sm:px-10">
      <h1 className="font-display text-[30px] leading-none tracking-[-0.01em] text-cream sm:text-[36px]">
        Stats
      </h1>
      <p className="mt-3 max-w-[68ch] text-[13px] leading-relaxed text-muted">
        Every launch Argus has made, read off the Portal and the pools at the moment you loaded this
        page. There is no indexer on Arc and no third-party data here: each figure below is either a
        contract read or a fold over Uniswap Swap logs, and anything that could not be read says so
        rather than showing a zero.
      </p>

      {stats === null ? (
        // Unreadable is NOT empty, and this is the same distinction app/page.tsx
        // draws for the board. An RPC timeout is not evidence about the pad.
        <p className="mt-8 rounded-[8px] border border-line bg-nav px-5 py-4 text-[13px] leading-relaxed text-muted">
          Could not read every Portal, so there are no pad-wide figures to show. Every number on this
          page is a total, and a total that quietly leaves one Portal out is a smaller number printed
          with the confidence of a correct one - so the page declines instead. This says nothing about
          how many tokens have launched, how much has traded, or what is in the pools.
        </p>
      ) : (
        <StatsBody figures={padFigures(stats)} burned={stats.burnedByToken} />
      )}
    </main>
  );
}

function StatsBody({figures, burned}: {figures: Figure[]; burned: BurnedRow[]}) {
  if (nothingToReport(figures)) {
    // The strip this page grew out of returned null here, because a band that
    // spends a strip of the page announcing an absence is worse than no band. A
    // ROUTE cannot return null - it has to answer 200 with something - so the
    // equivalent is a sentence rather than a grid of zeros. Seven zeros would
    // read as a broken page; one sentence reads as a young one.
    return (
      <p className="mt-8 rounded-[8px] border border-line bg-nav px-5 py-4 text-[13px] leading-relaxed text-muted">
        Every Portal is readable and nothing has happened on any of them yet: no launches, nothing in
        the pools and nothing traded. When that changes these figures fill in on their own, read from the chain.
      </p>
    );
  }

  return (
    <>
      {/* FOUR ACROSS, because there are eight figures. At three the last row
          held a single card next to two card-widths of nothing, which reads as
          a figure that failed to load rather than as the end of the list.
          Dropping Liquidity and adding the two all-time figures is what made
          the count divide. */}
      <dl className="mt-8 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {figures.map((f) => (
          <div key={f.label} title={f.hint} className="rounded-card border border-line bg-card p-4">
            {/* text-gold, never gold-lo as ink. gold-lo is #7C3AED in both themes by
                contract and measures 2.53:1 on the card ground, which fails AA
                badly at this size; gold is 5.29:1 on card. */}
            <dt className="text-[10px] uppercase tracking-[0.09em] text-gold">{f.label}</dt>
            <dd className="mt-2 font-display text-[28px] font-light leading-none tabular-nums text-cream">
              {/* A dash, not a zero. The two mean different things and only one
                  of them is a claim about the pad. */}
              {f.known ?? "-"}
            </dd>
            {/* What this figure actually counted. On a page of seven numbers
                this is the difference between a report and an assertion. */}
            {/* THE CAVEAT MOVED TO HOVER, and it is still here rather than
                deleted. Under every figure it turned a grid of eight numbers
                into eight paragraphs, which is what made the page hard to
                read. But the lines are not decoration - "Swap events, not
                people" is what stops 1,104 being read as 1,104 traders - so
                they become the card's title and its accessible description
                instead of vanishing. A pointer gets them; a screen reader
                always gets them. */}
            <span className="sr-only">{f.hint}</span>
          </div>
        ))}
      </dl>

      {/* BURNED, AS A SECTION. It was one card carrying one pad-wide dollar
          total, which answers a question nobody asks: the burn belongs to a
          TOKEN, and "$6.3K across the pad" cannot tell you whether that came
          off one launch or every launch.

          Absent entirely when nothing has burned, rather than rendering a
          heading over an empty table. A pad with no burns is not a pad with a
          broken burn section. */}
      {burned.length > 0 && (
        <section className="mt-10">
          <h2 className="font-display text-[20px] leading-none text-bone">Burned</h2>
          {/* THE ONE SENTENCE THAT SURVIVED the hints being moved to hover, and
              it survived because it is not a caveat about how the figure was
              read - it is what the figure MEANS. These tokens went to an
              address; nothing was destroyed and the market cap still counts
              every one of them, so a reader who subtracts this from a cap gets
              a wrong number. That is worth a line on screen. */}
          <p className="mt-2 max-w-[62ch] text-[12px] leading-relaxed text-muted">
            $ARGUS sitting at the burn address, priced by its own pool. It was sent there, not
            destroyed, so the supply is unchanged and the market cap still counts it. Other
            launches{"'"} burns are their own, and are on their own pages.
          </p>

          <ul className="mt-4 grid gap-2">
            {burned.map((b) => (
              <li
                key={b.address}
                className="flex items-center gap-3 rounded-card border border-line bg-card px-4 py-3"
              >
                <TokenAvatar src={b.logo} symbol={b.symbol} address={b.address} size={24} />
                <span className="min-w-0 flex-1 truncate text-[13px] text-bone">${b.symbol}</span>
                {/* The share first and the dollars second: a percentage of a
                    token's own supply is the comparable figure between two
                    launches, where the dollar value moves with a price that
                    has nothing to do with how much was burned. */}
                {b.supplySharePct !== null && (
                  <span className="shrink-0 text-[12px] tabular-nums text-muted">
                    {b.supplySharePct}% of supply
                  </span>
                )}
                <span className="shrink-0 text-[14px] tabular-nums text-bone">
                  {formatCompactUsd(b.valueUsdc6)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <p className="mt-6 text-[12px] text-muted">
        Per-token figures, including each pool{"'"}s own price and curve progress, are on{" "}
        <Link
          href="/"
          className="text-gold underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi"
        >
          the board
        </Link>
        .
      </p>
    </>
  );
}
