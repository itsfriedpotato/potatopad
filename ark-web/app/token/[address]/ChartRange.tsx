import Link from "next/link";
import {RANGES, type RangeKey} from "@/lib/priceSeries";
import {mergeParams, type TokenParams} from "@/lib/tokenParams";

/// The chart's range picker.
///
/// LINKS, NOT BUTTONS, and that is the design rather than a shortcut. The chart
/// is server-rendered: the walk decodes one pool's Swap logs with the pool
/// address and its decimals, none of which the browser has or should be sent.
/// Making this a client control would mean shipping that whole decode to the
/// browser to obtain a picture the server already draws. As links the range
/// lives in the URL instead, which also makes a range shareable and reloadable,
/// and lets the page cache do its job across visitors asking for the same one.
///
/// `scroll={false}` because the picker sits mid-page. Next scrolls to the top on
/// navigation by default, so without it choosing "7d" would answer by throwing
/// the reader back to the header they had scrolled past.
///
/// NO `replace`, decided rather than defaulted. Replacing keeps the history
/// tidy under repeated toggling, at the price of making Back mean "leave the
/// token page" for anyone who changed the range even once. Pushing costs a few
/// history entries nobody sees and makes Back mean "the range I was just
/// looking at", which is what a reader who waited through a 7d walk and wants
/// their 1d line again will press.
/// 🔴 `query` IS NOT OPTIONAL, AND THAT IS THE POINT. This shipped with
/// `href={`?range=${r.key}`}`, which was correct while the route had one
/// parameter and became a clobber the moment it had two: a relative href with a
/// query string REPLACES the query string, so changing the range silently
/// dropped whichever panel the reader was on. Requiring the caller to hand over
/// the current parameters makes the merge unavoidable rather than remembered -
/// a default of `{}` here would compile everywhere and reintroduce the bug at
/// the one call site that forgot.
export function ChartRange({current, query}: {current: RangeKey; query: TokenParams}) {
  return (
    // A radiogroup rather than a nav: these are one setting with three values,
    // and a screen reader announcing "3 links" says less than "6h, 1 of 3,
    // selected".
    <div role="radiogroup" aria-label="Chart range" className="flex items-center gap-1">
      {RANGES.map((r) => {
        const on = r.key === current;
        return (
          <Link
            key={r.key}
            href={mergeParams(query, {range: r.key})}
            scroll={false}
            role="radio"
            aria-checked={on}
            className={`rounded-[4px] px-2.5 py-1 text-[11px] uppercase tracking-[0.08em] transition-colors duration-150 ${
              // 🔴 `bg-gold text-gold-on`, NOT `bg-gold-lo text-gold-hi`. In
              // light mode that second pair is rgb(76,29,149) ink on
              // rgb(124,58,237) fill - dark violet on bright violet, 1.9:1 - and
              // light is the default theme, so it failed for almost every
              // reader. It reads fine in DARK, where `gold-hi` is a pale
              // lavender, which is how it survived. `gold-on` is the token that
              // exists for ink on a gold fill: white in light at 7.0:1,
              // near-black in dark. Same fix as the panel tabs, and the same
              // pair `components/BoardControls.tsx` already uses for this pill.
              on ? "bg-gold text-gold-on" : "text-muted hover:text-bone"
            }`}
          >
            {r.label}
          </Link>
        );
      })}
    </div>
  );
}
