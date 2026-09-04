import type {Metadata} from "next";
import {GraduatedSeal} from "@/components/GraduatedSeal";
import {ProgressBar} from "@/components/ProgressBar";
import {formatCompactUsd} from "@/lib/arc";

export const metadata: Metadata = {
  title: "Launches | Argus",
  description: "Every token launched on Argus, boarding and graduated.",
};

/// PLACEHOLDER DATA. Nothing here is read from a contract yet.
///
/// The shape is deliberately what a real read would hand back, so swapping in
/// the live source is a change of source and nothing else: market cap arrives
/// as 6-decimal USDC (the ERC-20 view Uniswap quotes against, see lib/arc.ts),
/// change and curve fill arrive as integer basis points rather than floats,
/// and tax rates arrive as the bps the launch config stores.
type LaunchStatus = "BOARDING" | "GRADUATED";

type Launch = {
  address: `0x${string}`;
  ticker: string;
  name: string;
  marketCapUsdc6: bigint;
  /// Traded value over the last 24h, both sides, in the 6dp USDC view. Derivable
  /// on-chain from the pool's Swap events without an indexer, which matters here
  /// because GeckoTerminal does not index Arc.
  volume24hUsdc6: bigint;
  change24hBps: number;
  /// 0 to 10000. Reads 10000 on anything GRADUATED.
  boardingBps: number;
  status: LaunchStatus;
  buyTaxBps: number;
  sellTaxBps: number;
  launchedAt: number;
};

const LAUNCHES: readonly Launch[] = [
  {
    address: "0x7a70b4c1f0a2d3e4b5c6d7e8f9a0b1c2d3e4f5a6",
    ticker: "ARARAT",
    name: "Mount Ararat",
    marketCapUsdc6: 12_430_000_000_000n,
    volume24hUsdc6: 4226200000000n,
    change24hBps: 811,
    boardingBps: 10_000,
    status: "GRADUATED",
    buyTaxBps: 500,
    sellTaxBps: 500,
    launchedAt: 1_753_142_400,
  },
  {
    address: "0x7a70c9d8e7f6a5b4c3d2e1f0a9b8c7d6e5f4a3b2",
    ticker: "PEPEA",
    name: "Pepe Aboard",
    marketCapUsdc6: 4_180_000_000_000n,
    volume24hUsdc6: 877800000000n,
    change24hBps: 2_712,
    boardingBps: 10_000,
    status: "GRADUATED",
    buyTaxBps: 300,
    sellTaxBps: 300,
    launchedAt: 1_754_006_400,
  },
  {
    address: "0x7a70f1e2d3c4b5a6978869554433221100ffeedd",
    ticker: "SWOLE",
    name: "Swole Doge",
    marketCapUsdc6: 1_940_000_000_000n,
    volume24hUsdc6: 1008800000000n,
    change24hBps: -643,
    boardingBps: 10_000,
    status: "GRADUATED",
    buyTaxBps: 0,
    sellTaxBps: 0,
    launchedAt: 1_754_611_200,
  },
  {
    address: "0x7a70a1b2c3d4e5f60718293a4b5c6d7e8f901234",
    ticker: "WOJAK",
    name: "Wojak’s Regret",
    marketCapUsdc6: 612_400_000_000n,
    volume24hUsdc6: 73488000000n,
    change24hBps: 1_456,
    boardingBps: 7_840,
    status: "BOARDING",
    buyTaxBps: 400,
    sellTaxBps: 600,
    launchedAt: 1_755_820_800,
  },
  {
    address: "0x7a70bb11cc22dd33ee44ff5566778899aabbccdd",
    ticker: "DOVE",
    name: "Olive Branch",
    marketCapUsdc6: 288_900_000_000n,
    volume24hUsdc6: 182007000000n,
    change24hBps: 372,
    boardingBps: 5_120,
    status: "BOARDING",
    buyTaxBps: 200,
    sellTaxBps: 200,
    launchedAt: 1_756_080_000,
  },
  {
    address: "0x7a70112233445566778899aabbccddeeff001122",
    ticker: "GRUMPY",
    name: "No.",
    marketCapUsdc6: 94_600_000_000n,
    volume24hUsdc6: 7568000000n,
    change24hBps: -1_208,
    boardingBps: 2_360,
    status: "BOARDING",
    buyTaxBps: 500,
    sellTaxBps: 0,
    launchedAt: 1_756_252_800,
  },
  {
    address: "0x7a70deadbeef00112233445566778899aabbccde",
    ticker: "PUNK",
    name: "Punk in the Doorway",
    marketCapUsdc6: 41_200_000_000n,
    volume24hUsdc6: 37492000000n,
    change24hBps: 5_904,
    boardingBps: 1_180,
    status: "BOARDING",
    buyTaxBps: 100,
    sellTaxBps: 100,
    launchedAt: 1_756_339_200,
  },
  {
    address: "0x7a7099887766554433221100ffeeddccbbaa9988",
    ticker: "FLOOD",
    name: "Forty Days",
    marketCapUsdc6: 8_700_000_000n,
    volume24hUsdc6: 2349000000n,
    change24hBps: -217,
    boardingBps: 290,
    status: "BOARDING",
    buyTaxBps: 0,
    sellTaxBps: 800,
    launchedAt: 1_756_425_600,
  },
];

/// Signed, carets as text so they inherit the value's colour and sit on the
/// baseline. Colour is never the only carrier: the sign and the glyph both say
/// which way it went.
function Change24h({bps}: {bps: number}) {
  const pct = (Math.abs(bps) / 100).toFixed(1);
  /// Flat is its own case. A zero rendered as an up caret is a small lie, and
  /// a brand-new launch reads exactly zero for its first hour.
  if (bps === 0) return <span className="tabular-nums text-muted">0.0%</span>;
  const up = bps > 0;
  return (
    <span className={`tabular-nums ${up ? "text-gain" : "text-loss"}`}>
      <span aria-hidden className="text-[0.85em]">
        {up ? "▲" : "▼"}
      </span>{" "}
      {up ? "+" : "-"}
      {pct}%
    </span>
  );
}

/// The GRADUATED seal: a rotated, distressed rubber stamp, built rather than
/// sourced so it carries live text and scales cleanly.
///
/// Kept local to this page on purpose. A shared components/Seal.tsx is the
/// right home for it once the board page needs the 74px card variant too, and
/// lifting this out is a copy-paste; owning it here avoids two agents writing
/// the same file at once.
///
/// Always drawn in a 74 unit viewBox whatever the rendered size, because the
/// distress mask and the turbulence that feeds it both live in user space and
/// would drift out of register against a second coordinate system. Speckle
/// opacity is capped, so if the noise ever renders solid the worst case is a
/// clean seal rather than an invisible one.

function TaxChip({buyBps, sellBps}: {buyBps: number; sellBps: number}) {
  if (buyBps === 0 && sellBps === 0) {
    return (
      <span className="rounded-[3px] border border-line px-[6px] py-[2px] text-[10px] uppercase tracking-[0.09em] text-muted">
        No tax
      </span>
    );
  }
  return (
    <span
      className="rounded-[3px] border border-gold-lo px-[6px] py-[2px] text-[10px] uppercase tracking-[0.09em] text-gold"
      title={`Buy tax ${buyBps / 100}%, sell tax ${sellBps / 100}%`}
    >
      Tax {buyBps / 100} / {sellBps / 100}
    </span>
  );
}

export default function LaunchesPage() {
  /// Sorted by market cap, boarding and graduated together in one list. Filing
  /// the small ones onto a second page would contradict the whole premise.
  const rows = [...LAUNCHES].sort((a, b) => (a.marketCapUsdc6 < b.marketCapUsdc6 ? 1 : -1));
  const graduated = rows.filter((r) => r.status === "GRADUATED").length;
  const boarding = rows.length - graduated;

  return (
    <main className="mx-auto max-w-[1180px] px-4 sm:px-10 pt-12">
      <header className="max-w-[760px]">
        <p className="font-sans text-[11px] font-semibold uppercase tracking-[0.14em] text-gold">
          The manifest
        </p>
        <h1 className="mt-3 font-display text-[44px] font-medium leading-[1.08] text-bone">
          Launches
        </h1>
        <p className="mt-4 font-display text-[20px] leading-[1.45] text-muted">
          Every token that has come aboard. {boarding} still boarding, {graduated} graduated.
        </p>
        <p className="mt-3 text-[13px] text-muted">
          Placeholder manifest. No contracts are wired to this page yet, so every number below is
          made up.
        </p>
      </header>

      {/* The table keeps its columns rather than collapsing on small screens:
          a manifest that reflows into stacked cards stops being comparable,
          which is the only reason to read it. It scrolls sideways instead.

          `relative` is load-bearing and is the whole reason this page did not
          overflow sideways. An absolutely positioned box is clipped by an
          ancestor scroller only when that scroller is its containing block, and
          a static one is not: the `sr-only` span beside each GRADUATED seal
          therefore resolved against the initial containing block, escaped this
          overflow-x entirely, and sat at x=520 whatever the viewport. The
          document measured 521px wide at 320, 360, 390 and 414 - a horizontal
          scrollbar on every phone, produced by a span nobody can see. Making
          this element the containing block puts that span back inside the
          scroller, and the document goes to 320. Measured before and after. */}
      <div className="relative mt-10 overflow-x-auto rounded-card border border-line">
        <table className="w-full min-w-[720px] border-collapse text-left">
          <thead>
            {/* Muted grey rather than gold-lo on the column labels: gold-lo
                measures under 3:1 on the page ground, and these are read, not
                decorative. */}
            <tr className="border-b border-gold-lo/25 text-[10px] uppercase tracking-[0.14em] text-muted">
              <th scope="col" className="px-5 py-3 font-semibold">
                Token
              </th>
              <th scope="col" className="px-5 py-3 text-right font-semibold">
                Market cap
              </th>
              <th scope="col" className="px-5 py-3 text-right font-semibold">
                24h volume
              </th>
              <th scope="col" className="px-5 py-3 text-right font-semibold">
                24h
              </th>
              <th scope="col" className="px-5 py-3 font-semibold">
                Status
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((t) => (
              <tr
                key={t.address}
                className="border-b border-gold-lo/15 transition-colors last:border-b-0 hover:bg-card"
              >
                <td className="px-5 py-3 align-middle">
                  <div className="flex items-baseline gap-3">
                    <span className="font-display text-[20px] font-medium leading-none text-bone">
                      ${t.ticker}
                    </span>
                    <TaxChip buyBps={t.buyTaxBps} sellBps={t.sellTaxBps} />
                  </div>
                  <div className="mt-1.5 text-[12px] text-muted">{t.name}</div>
                </td>

                <td className="px-5 py-3 text-right align-middle">
                  <span className="text-[15px] tabular-nums text-bone">
                    {formatCompactUsd(t.marketCapUsdc6)}
                  </span>
                </td>
                {/* Volume sits in muted rather than bone: it is context for the
                    market cap beside it, not a headline number of its own. */}
                <td className="px-5 py-3 text-right align-middle">
                  <span className="text-[15px] tabular-nums text-muted">
                    {formatCompactUsd(t.volume24hUsdc6)}
                  </span>
                </td>

                <td className="px-5 py-3 text-right align-middle text-[14px]">
                  <Change24h bps={t.change24hBps} />
                </td>

                <td className="px-5 py-3 align-middle">
                  {/* Fixed-height cell so a seal row and a bar row stand the
                      same height, and so the seal never hangs outside the row
                      into the horizontal scroller. */}
                  <div className="flex h-[58px] w-[196px] items-center">
                    {t.status === "GRADUATED" ? (
                      <>
                        {/* Keyed on the address, not the ticker: duplicate
                            tickers are inevitable and would collide the SVG
                            mask ids once this reads real launches. */}
                        <GraduatedSeal uid={t.address} size={56} />
                        <span className="sr-only">
                          Graduated, this token has left the bonding curve.
                        </span>
                      </>
                    ) : (
                      /// ProgressBar wants 0 to 100, the data carries bps.
                      <div className="w-full">
                        <ProgressBar label="Boarding" pct={t.boardingBps / 100} />
                      </div>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="mt-5 max-w-[760px] text-[13px] leading-[1.7] text-muted">
        A token is <span className="text-gold">BOARDING</span> until its curve is full, then{" "}
        <span className="text-gold">GRADUATED</span> and trading on Uniswap v3.{" "}
        <a href="/docs" className="text-gold hover:text-gold-hi hover:underline">
          The docs
        </a>{" "}
        explain what the tax figures mean and how dividends reach holders.
      </p>
    </main>
  );
}
