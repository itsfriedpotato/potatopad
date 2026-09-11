import type {Metadata} from "next";
import Link from "next/link";

import {
  nothingToReport,
  padFigures,
  readPadStats,
  type BurnedRow,
  type DailyBucket,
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
        Every launch Argus has made, read off the Portals and their pools at the moment you loaded
        this page. There is no indexer on Arc and no third-party data here: each figure below is
        either a contract read or a fold over Uniswap Swap logs - v3 and v4 alike, which are
        different events read different ways - and anything that could not be read says so rather
        than showing a zero.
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
        <StatsBody figures={padFigures(stats)} burned={stats.burnedByToken} daily={stats.daily} />
      )}
    </main>
  );
}

/// One metric, one bar per completed UTC day, newest on the right.
///
/// SCALED TO ITS OWN MAXIMUM, with no y-axis. The tallest bar is that metric's
/// best day and every other bar is read against it; putting numbers up the side
/// would invite reading a value off a 96px column when the figure that matters
/// is already printed in the corner. The tallest day is labelled, so the scale
/// is stated once rather than implied by a grid.
///
/// THE NEWEST BAR IS HIGHLIGHTED, which is the one thing a reader is looking
/// for - it is the most recent complete day and the number in the corner.
///
/// A ZERO DAY DRAWS A HAIRLINE rather than nothing. A day the pad did not trade
/// is a fact, and a gap in a row of bars reads as missing data.
function DailyChart({
  title,
  daily,
  value,
  format,
}: {
  title: string;
  daily: DailyBucket[];
  value: (b: DailyBucket) => bigint;
  format: (v: bigint) => string;
}) {
  const vals = daily.map(value);
  const max = vals.reduce((a, b) => (b > a ? b : a), 0n);
  const latest = vals[vals.length - 1] ?? 0n;
  const day = (sec: number) =>
    new Date(sec * 1000).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    });

  return (
    <div className="rounded-card border border-line bg-card p-4">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-[10px] uppercase tracking-[0.09em] text-gold">{title}</h3>
        <span className="text-[15px] tabular-nums text-cream">{format(latest)}</span>
      </div>
      {/* 🔴 IT SAYS TODAY IS MISSING, because the bars and the grid above are
          eight hours apart on a busy day and nothing said why. Measured on
          2026-09-11: the grid read "Volume, 24h $437.1K" over a newest bar of
          $54.8K, and the reason is entirely that the 24h window is $435.5K of
          TODAY plus a $2.1K tail of the day before, while the bars stop at
          midnight. "Complete UTC days" was true and nobody reads it as "so the
          big number above is not on this chart". */}
      <p className="mt-1 text-[10px] text-muted">
        Complete UTC days, so today is not here yet. Latest{" "}
        {day(daily[daily.length - 1].dayStartSec)}, peak {format(max)}.
      </p>

      {/* 🔴 TALLER AND NARROWER, AND THE HEIGHT IS THE POINT. At 96px with
          seven days the bars were wide slabs and a good day looked like a
          slightly taller slab: the shape carried almost none of the growth the
          numbers show. Height is what a bar chart encodes with, so giving it
          more room is giving the data more room, not decoration.

          The width cap does the other half. `flex-1` alone spreads seven bars
          across the full card, so each is far wider than it is tall and the
          series reads as a block. Capped and centred, the bars stay bars at
          seven days and still fill the space at thirty. */}
      <div className="mt-4 flex h-[160px] items-end gap-[6px]">
        {daily.map((b, i) => {
          const v = value(b);
          // Percentages against a bigint max, kept in bigint until the last
          // step: these are 6dp dollar amounts and a busy day can pass 2^53.
          const pct = max === 0n ? 0 : Number((v * 1000n) / max) / 10;
          const newest = i === daily.length - 1;
          return (
            <div
              key={b.dayStartSec}
              title={`${day(b.dayStartSec)} UTC: ${format(v)}`}
              className="group/bar flex h-full flex-1 items-end justify-center"
            >
              <div
                className={`w-full max-w-[34px] rounded-[3px] transition-colors ${
                  // 🔴 ONE COLOUR AT TWO OPACITIES, NOT TWO COLOURS. This was
                  // `gold` for the newest bar and `gold-lo` for the rest, which
                  // reads as a highlight in dark - where `gold` is the LIGHTER
                  // of the two - and inverts in light, where it is the darker.
                  // Worse, in light the pair sits about 1.2 apart: too close to
                  // look deliberate, far enough to look like a mistake, which
                  // is exactly how it was reported.
                  //
                  // Opacity holds the relationship in both themes because it is
                  // a relationship rather than a second value: the newest bar is
                  // always the solid one and the rest are always the same hue
                  // stepped back from it, whichever way round the palette runs.
                  // 🔴 /75, NOT /45, AND IT WAS MEASURED IN DARK. At /45 the
                  // older bars blended to rgb(103,92,146) over the dark card and
                  // measured 2.06:1, under the 3:1 a non-text mark needs. The
                  // newest bar was fine at 4.51:1, which is how it passed a look
                  // in light and shipped: the eye checks the bright one.
                  //
                  // Opacity over a card is not a colour. It resolves against
                  // `--card`, which differs per theme, so one number cannot be
                  // assumed to hold in both and has to be read off the rendered
                  // pixels in each.
                  newest ? "bg-gold" : "bg-gold/75 group-hover/bar:bg-gold"
                }`}
                // A hairline for a zero day. min-height cannot do this: the
                // element also has to be able to be exactly 100%.
                style={{height: `${Math.max(1.5, pct)}%`}}
              />
            </div>
          );
        })}
      </div>

      {/* Ends only. A label under every bar is unreadable at this width, and the
          two that matter are where the window starts and where it stops. */}
      <div className="mt-2 flex justify-between text-[10px] tabular-nums text-muted">
        <span>{day(daily[0].dayStartSec)}</span>
        <span>{day(daily[daily.length - 1].dayStartSec)}</span>
      </div>
    </div>
  );
}

function StatsBody({
  figures,
  burned,
  daily,
}: {
  figures: Figure[];
  burned: BurnedRow[];
  daily: DailyBucket[];
}) {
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
            {/* text-gold, never gold-lo as ink. gold-lo is solved to carry a
                BORDER at 3:1 and measures 3.10:1 on the card ground, which still
                fails AA badly at this size; gold is 4.62:1 on card. */}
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

      {/* BY DAY, and only complete ones. The grid above answers "how much"; this
          answers "which way", which no single figure can. Both charts come out
          of the SAME swap array the 24h and all-time figures were folded from,
          so nothing here can disagree with a number above it, and it costs no
          extra request - the walk already reaches the pad's genesis.

          TWO CHARTS RATHER THAN ONE with two series. Volume is dollars and
          swaps are a count; drawn on one axis the smaller one is a flat line
          against the larger, and drawn on two axes a reader is invited to
          compare two shapes that share no scale.

          Absent below two days, because a bar chart of one bar is a rectangle.
          The pad is days old, so this fills in on its own. */}
      {daily.length >= 2 && (
        <section className="mt-10 grid gap-3 sm:grid-cols-2">
          <DailyChart
            title="Volume"
            daily={daily}
            value={(b) => b.volumeUsdc6}
            format={(v) => formatCompactUsd(v)}
          />
          <DailyChart
            title="Swaps"
            daily={daily}
            value={(b) => BigInt(b.swapCount)}
            format={(v) => Number(v).toLocaleString("en-US")}
          />
        </section>
      )}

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
