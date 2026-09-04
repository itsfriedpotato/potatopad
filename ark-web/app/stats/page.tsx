import type {Metadata} from "next";
import Link from "next/link";

import {nothingToReport, padFigures, readPadStats, type Figure} from "@/lib/padStats";

export const metadata: Metadata = {
  title: "Stats | Argus",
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
/// eight numbers under a heading are read as a report, and a report is expected
/// to be complete. So two things are load-bearing here and neither is decorative:
/// every figure carries a line saying what it actually counted, and the page ends
/// by naming what it cannot count. This site shipped a fabricated 24h change and
/// holder count once. The gap note below exists so the next person does not fill
/// this one the same way.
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
        <StatsBody figures={padFigures(stats)} windowHours={stats.windowHours} />
      )}
    </main>
  );
}

function StatsBody({figures, windowHours}: {figures: Figure[]; windowHours: number}) {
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
      <dl className="mt-8 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {figures.map((f) => (
          <div key={f.label} className="rounded-card border border-line bg-card p-4">
            {/* text-gold, NOT text-gold-lo. gold-lo is #7C3AED in both themes by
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
            <p className="mt-2 text-[11px] leading-relaxed text-muted">{f.hint}</p>
          </div>
        ))}
      </dl>

      <section className="mt-10 rounded-[8px] border border-line bg-nav px-5 py-5">
        <h2 className="font-display text-[17px] text-bone">What is not here, and why</h2>
        <p className="mt-3 max-w-[76ch] text-[13px] leading-relaxed text-muted">
          <span className="text-bone">There is no trader count.</span> A Uniswap swap names the
          address that called the pool, and on Arc that address is usually a router rather than a
          person. Sampled on one pad pool on 3 September 2026, a day of 436 swaps carried four
          distinct callers, and three of the four were the Portal and the two Uniswap routers.
          Counting those would report a handful of contracts as the pad{"'"}s audience. The real
          payer is the transaction sender, which is one extra chain read per swap and cannot be
          batched on the endpoint this site uses, so it is an offline job rather than something a
          page can do while you wait. Until it exists,{" "}
          <span className="text-bone">Swaps</span> above counts events, which is exactly what it
          says and nothing more.
        </p>
        <p className="mt-3 max-w-[76ch] text-[13px] leading-relaxed text-muted">
          <span className="text-bone">Volume is {windowHours} hours, not all time.</span> Arc caps a
          log query at 10,000 blocks and mines about 170,000 blocks a day, so a lifetime total costs
          a request for every 9,000 blocks the pad has existed and grows every day. A rolling window
          costs the same twenty requests forever, so it is the figure that stays true. It is labelled
          on the number itself rather than down here, because a footnote is not where a reader looks
          before believing a total.
        </p>
        {/* THE BURN CAVEAT GOES HERE, IN THE READER'S WORDS. The figure's own
            hint carries the short form - these tokens still count in the market
            cap - because that is the sentence someone needs before they do the
            subtraction. This is the long form: why "burned" is a place rather
            than an event on this pad, and why the figure is a dollar total and
            its percentage a share of the cap. A comment in the source would
            protect the next agent and nobody reading the page. */}
        <p className="mt-3 max-w-[76ch] text-[13px] leading-relaxed text-muted">
          <span className="text-bone">Burned tokens have not left the supply.</span> A launch{"'"}s
          tax is burned by sending it to 0x
          {"\u2026"}dEaD, an address nobody holds the keys to, rather than by destroying it - so the
          tokens are out of circulation but{" "}
          <span className="text-bone">still inside the total supply</span>, and the market cap above
          still prices every one of them. Do not subtract one figure from the other. The total is in
          dollars because this page covers every launch at once and token counts from different
          launches are different units: adding one coin{"'"}s millions to another{"'"}s would produce
          a number that looks reasonable and means nothing. For the same reason the percentage is a
          share of the market cap above, not of any one coin{"'"}s supply. Each coin{"'"}s own burn,
          in its own tokens and against its own supply, is on its token page.
        </p>
      </section>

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
