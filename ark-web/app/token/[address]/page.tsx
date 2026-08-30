import Link from "next/link";
import type {Metadata} from "next";

import {FeeClaimCard} from "@/components/FeeClaimCard";
import {TokenAvatar} from "@/components/TokenAvatar";
import {formatCompactUsd, formatTokenPrice} from "@/lib/arc";
import {CopyAddress} from "./CopyAddress";
import {readToken, type TokenRead} from "./chain";
import {TradePanel} from "./TradePanel";

/* ------------------------------------------------------------------------- *
 * A token The Ark launched.
 *
 * WHAT THIS FILE USED TO BE, because the shape of the fix follows from it: a
 * `const TOKEN` block, a `PRICE_SERIES` of 25 invented hourly prices, and a
 * header comment admitting both. The route is `[address]`, so those constants
 * were served under WHATEVER address a visitor typed. Requesting
 * /token/0x1111...1111, an address holding no code, returned a token called
 * "Forty Days", a $418,200 market cap, 1,247 holders, a 24h change and a full
 * price chart. The first thing an operator would have seen after paying to
 * launch was another token's invented numbers sitting under their own address.
 *
 * Every number below is now read from a contract at request time (see
 * ./chain.ts) or is absent and says so. The absences are not gaps to be filled
 * in later by whatever is cheapest; three of them are permanent facts about
 * this chain and are documented at the point where the missing thing would have
 * gone, so the next person to look does not "fix" them back into fiction.
 * ------------------------------------------------------------------------- */

const EXPLORER = "https://arc-scan.org";

const FOCUS =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi";

/// Whole tokens, from base units, so a reader can multiply the price by the
/// supply and check the market cap rather than taking it on faith.
function formatSupply(totalSupply: string, decimals: number): string | null {
  try {
    const whole = BigInt(totalSupply) / 10n ** BigInt(decimals);
    const n = Number(whole);
    // Past 1e15 the compact suffixes stop meaning anything and Number has lost
    // digits anyway, so print the exact figure.
    if (n >= 1e15) return whole.toLocaleString("en-US");
    if (n >= 1e12) return `${(n / 1e12).toFixed(n % 1e12 === 0 ? 0 : 1)}T`;
    if (n >= 1e9) return `${(n / 1e9).toFixed(n % 1e9 === 0 ? 0 : 1)}B`;
    if (n >= 1e6) return `${(n / 1e6).toFixed(n % 1e6 === 0 ? 0 : 1)}M`;
    return whole.toLocaleString("en-US");
  } catch {
    return null;
  }
}

/**
 * A token balance that is not a supply. It may be a handful of base units, and
 * a nonzero balance must never be reported as none.
 *
 * FOUR SIGNIFICANT DIGITS, wherever the first one falls. That is the whole rule,
 * and it is the rule because the alternatives both lie at one end of the range:
 * fixed decimal places print 1,247,000.0000 or 0.0000, and integer division
 * prints 0.
 *
 * formatSupply cannot do this job, at either end. It integer-divides by
 * 10^decimals, so an 18dp balance of 5e17 - half a token, a perfectly ordinary
 * tax accrual - comes back as the string "0", and 1.5 tokens comes back as "1".
 * The sentence built around either then contradicts the chain it claims to come
 * from, which is the defect this whole route was rebuilt to remove, in
 * miniature. Both were caught by rendering rather than by reading: 5e17 printed
 * "0 ALPHA" on the page before this function existed, and 1.5e18 printed "1"
 * on the first version of it.
 *
 * Above a million whole tokens the fraction genuinely is noise beside the
 * integer part, the compact suffix is what a reader wants, and formatSupply
 * already writes it - so that range is handed back to it deliberately, with the
 * truncation understood.
 */
function formatTokenAmount(base: string, decimals: number): string | null {
  let v: bigint;
  try {
    v = BigInt(base);
  } catch {
    return null;
  }
  if (v < 0n) return null;
  // Genuinely nothing. Handled here rather than left to the digit loop below,
  // which would otherwise walk all the way to `decimals` and write "0.000...0".
  // Callers that must not print a zero at all check for it themselves.
  if (v === 0n) return "0";

  const unit = 10n ** BigInt(decimals);
  const whole = v / unit;

  if (whole >= 1_000_000n) return formatSupply(base, decimals);
  // A thousand or more whole tokens already carries four digits, and a fraction
  // beside them is precision the reader has no use for.
  if (whole >= 1_000n) return whole.toLocaleString("en-US");

  if (whole >= 1n) {
    // 1 to 999. Spend what the integer part leaves of the four digits on the
    // fraction: 1.500, 12.34, 123.4.
    const fracDp = 4 - whole.toString().length;
    const scaled = (v * 10n ** BigInt(fracDp)) / unit;
    const s = scaled.toString().padStart(fracDp + 1, "0");
    // Trailing zeros dropped, so 1.5 does not print as 1.500. A remainder too
    // small to reach the last of the four digits drops out here, which is what
    // "four significant digits" means and is not the same as the truncation
    // above: the magnitude survives.
    const frac = s.slice(-fracDp).replace(/0+$/, "");
    const int = BigInt(s.slice(0, -fracDp)).toLocaleString("en-US");
    return frac ? `${int}.${frac}` : int;
  }

  // Under one whole token. Four digits from the first non-zero, the way
  // {formatTokenPrice} handles the same problem.
  let lead = 0;
  let rest = v;
  while (rest * 10n < unit && lead < decimals) {
    rest *= 10n;
    lead++;
  }
  // `|| "0"` keeps the result from ending in a bare ".": the four digits are
  // trimmed of trailing zeros, and 1000 trims to "1", but an all-zero run can
  // only happen for v == 0n, which returned above.
  const digits = ((rest * 10_000n) / unit)
    .toString()
    .padStart(4, "0")
    .slice(0, 4)
    .replace(/0+$/, "");
  return `0.${"0".repeat(lead)}${digits || "0"}`;
}

/// Written the way components/TokenIndex.tsx writes a fee, so no two pages on
/// this site can disagree about what a fee tier is called. Checked against
/// components/TokenIndex.tsx:854, which is the same expression character for
/// character.
const formatFee = (fee: number) => `${(fee / 10_000).toFixed(fee % 10_000 === 0 ? 0 : 2)}%`;

/**
 * Which side of its tax expiry this token is on, or that we cannot tell.
 *
 * currentTaxes() returns (0, 0) for TWO different reasons and the page has to
 * name the right one. The window may have passed; or the rates may simply be
 * zero while the window is still open, which is reachable both by launching at
 * zero (TaxConfig allows 0..1000 on either side) and by a creator calling
 * reduceTaxes(0, 0) early, since that setter is down-only.
 *
 * Deciding this needs the chain's clock, so nothing here is inferred from the
 * server's. "unknown" is a real answer and the caller must have a true sentence
 * for it rather than falling through to one side.
 *
 * An unread taxExpiry reports "unknown" even when the rates are nonzero and the
 * window is therefore demonstrably still open. That is deliberate slack, not an
 * oversight: the caller's nonzero branch says nothing about a window unless the
 * answer is "open", so it tolerates "unknown" without printing anything false.
 */
function taxWindow(
  taxExpiry: string | null,
  chainTime: string | null
): "none" | "open" | "closed" | "unknown" {
  if (taxExpiry === null) return "unknown";
  if (taxExpiry === "0") return "none";
  if (chainTime === null) return "unknown";
  try {
    return BigInt(chainTime) >= BigInt(taxExpiry) ? "closed" : "open";
  } catch {
    return "unknown";
  }
}

/* --------------------------------- pieces --------------------------------- */

function Eyebrow({children}: {children: React.ReactNode}) {
  return <span className="text-[10px] uppercase tracking-[0.09em] text-gold-lo">{children}</span>;
}

/// min-w-0 and break-words on every stat, because of one of them: Supply
/// carries a creator-chosen ticker, and a grid item defaults to min-width:auto
/// and refuses to shrink below its longest unbreakable run.
function Stat({label, value}: {label: string; value: string}) {
  return (
    <div className="min-w-0">
      <Eyebrow>{label}</Eyebrow>
      <p className="mt-1.5 break-words text-[19px] tabular-nums text-bone">{value}</p>
    </div>
  );
}

function Card({className = "", children}: {className?: string; children: React.ReactNode}) {
  return <section className={`rounded-card border border-line bg-card p-6 ${className}`}>{children}</section>;
}

function OutLink({href, children}: {href: string; children: React.ReactNode}) {
  return (
    <a href={href} target="_blank" rel="noreferrer noopener"
       className={`inline-flex items-center gap-1 text-[12px] text-muted transition-colors hover:text-gold-hi ${FOCUS}`}>
      {children}
      <span aria-hidden>&#8599;</span>
    </a>
  );
}

function Shell({title, children}: {title: string; children: React.ReactNode}) {
  return (
    <main className="mx-auto max-w-[1180px] px-4 sm:px-10 py-12">
      <h1 className="font-display text-[34px] leading-tight text-bone">{title}</h1>
      {children}
    </main>
  );
}

/* -------------------------------- metadata -------------------------------- */

// Next 16: route params arrive as a Promise, in generateMetadata as well as in
// the page. readToken is cache()d, so this and the render share one read pass.
export async function generateMetadata({params}: {params: Promise<{address: string}>}): Promise<Metadata> {
  const {address} = await params;
  const read = await readToken(address);

  // noindex on every miss. This route answers 200 for any well-formed address
  // because a page cannot set a 404 status while rendering its own body, and
  // notFound() would serve app/not-found.tsx, whose copy asserts the page does
  // not exist. That is a claim about the token and it must not be made here.
  // The cost is a soft 404 over an unbounded URL space, which is what noindex
  // is for. Titles differ per miss: "could not read" against a typo would be a
  // statement about a token nobody asked for.
  const robots = {index: false, follow: false};
  switch (read.kind) {
    case "bad-address":
      return {title: "Not an address · The Ark", description: "That is not a contract address on Arc.", robots};
    case "unreadable":
      return {title: "Could not read this token · The Ark", description: "The chain read failed.", robots};
    case "not-a-launch":
      return {
        title: "Not an Ark launch · The Ark",
        description: "The Ark Portal has no record of launching this token.",
        robots,
      };
    default: {
      const symbol = read.symbol || "?";
      const name = read.name || symbol;
      return {
        // Plenty of tokens name themselves after their ticker, and
        // "Architects ($Architects)" reads as a bug rather than a title.
        title: `${name === symbol ? name : `${name} ($${symbol})`} · The Ark`,
        description: `${name}, launched on The Ark. Price, market cap, liquidity and taxes, read from Arc.`,
      };
    }
  }
}

/* ------------------------------ absent states ----------------------------- */

function NotAnAddress() {
  return (
    <Shell title="Not an address">
      <p className="mt-5 max-w-[68ch] text-[14px] leading-relaxed text-muted">
        That is not a contract address. An Arc address is 0x followed by 40 hexadecimal characters.
      </p>
      <p className="mt-10">
        <Link href="/launches"
              className={`inline-block rounded-[6px] bg-gold px-[22px] py-[11px] text-[14px] font-medium text-gold-on transition-colors hover:bg-gold-hi ${FOCUS}`}>
          Browse the launches
        </Link>
      </p>
    </Shell>
  );
}

/// The read failed. NOT rendered as zeros, and this is the whole reason the
/// state exists: a page showing $0 market cap and no liquidity would be making
/// two confident measurements out of a network timeout.
function Unreadable({address}: {address: string}) {
  return (
    <Shell title="Could not read this token">
      <div className="mt-4">
        <CopyAddress address={address} />
      </div>
      <p className="mt-5 max-w-[68ch] text-[14px] leading-relaxed text-muted">
        We could not reach Arc to read this address, so there is nothing to show. This is a
        statement about our connection to the chain and about nothing else: it is not a finding
        that the token is missing, empty or worthless. Reloading is worth a try.
      </p>
      <p className="mt-6">
        <OutLink href={`${EXPLORER}/token/${address}`}>Look it up on Arcscan</OutLink>
      </p>
    </Shell>
  );
}

/// `launches(token).creator == 0`. That mapping is the Portal's own record and
/// the only authority on what The Ark launched.
///
/// What is deliberately NOT here: any claim that the token does not exist, and
/// every word about locked LP, fee vaults or taxes. Those describe contracts we
/// deployed. Printing them beside somebody else's token would tell a visitor
/// that its liquidity can never be pulled, which we do not know and which is
/// unlikely to be true.
function NotAnArkLaunch({address}: {address: string}) {
  return (
    <Shell title="Not an Ark launch">
      <div className="mt-4">
        <CopyAddress address={address} />
      </div>
      <p className="mt-5 max-w-[72ch] text-[14px] leading-relaxed text-muted">
        The Ark Portal has no record of launching this token, so this page has nothing to say about
        it. That is a fact about our launch records rather than about the address, which may well
        hold a perfectly real token that started somewhere else.
      </p>
      <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3">
        <Link href={`/arc-token/${address}`}
              className={`inline-block rounded-[6px] bg-gold px-[22px] py-[11px] text-[14px] font-medium text-gold-on transition-colors hover:bg-gold-hi ${FOCUS}`}>
          See it as an Arc token
        </Link>
        <OutLink href={`${EXPLORER}/token/${address}`}>Arcscan</OutLink>
      </div>
    </Shell>
  );
}

/* ---------------------------------- page ---------------------------------- */

export default async function TokenPage({params}: {params: Promise<{address: string}>}) {
  const {address} = await params;
  const read = await readToken(address);

  if (read.kind === "bad-address") return <NotAnAddress />;
  if (read.kind === "unreadable") return <Unreadable address={address} />;
  if (read.kind === "not-a-launch") return <NotAnArkLaunch address={read.address} />;

  return <ArkLaunch read={read} />;
}

function ArkLaunch({read}: {read: Extract<TokenRead, {kind: "ok"}>}) {
  const symbol = read.symbol || "?";
  const name = read.name || symbol;
  const pool = read.poolRead.kind === "ok" ? read.poolRead : null;
  const supply = formatSupply(read.totalSupply, read.decimals);
  const hasDividends = read.tracker !== "0x0000000000000000000000000000000000000000";
  const taxState = taxWindow(read.taxExpiry, read.chainTime);
  /// Whether anything is being charged RIGHT NOW, which is what the sentences
  /// about where the tax goes are in the present tense about.
  const taxed = read.buyTaxBps > 0 || read.sellTaxBps > 0;
  /// Null when the read failed, when the balance is genuinely zero, or when the
  /// figure will not format. All three drop the line. Zero is in that list on
  /// purpose: "0 SYMBOL of tax is sitting in the contract, waiting to be
  /// swapped" describes a pending swap-back that does not exist.
  const accruedTax =
    read.accumulatedTax === null || read.accumulatedTax === "0"
      ? null
      : formatTokenAmount(read.accumulatedTax, read.decimals);

  // The stats row the old page filled with market cap, 24h change, liquidity
  // and holders. Two of those four are gone for good and are documented at the
  // bottom of this card rather than replaced.
  const stats = [
    {
      label: "Market cap",
      // Fully diluted, and the note under the row says so. This is the live
      // price against the entire supply, which counts tokens that have never
      // moved - and an Ark launch mints the whole supply into one position on
      // day one, so that is most of them.
      value: pool?.marketCapUsdc6 ? formatCompactUsd(BigInt(pool.marketCapUsdc6)) : "Unavailable",
    },
    {
      label: "Liquidity",
      value: pool ? formatCompactUsd(BigInt(pool.liquidityUsdc6)) : "Unavailable",
    },
    {label: "Supply", value: supply ? `${supply} ${symbol}` : "Unavailable"},
    // The bond milestone is a latched flag on the launch, not a percentage, and
    // it is rendered as the two words it actually is.
    {label: "Bond milestone", value: read.bonded ? "Reached" : "Not yet reached"},
  ];

  return (
    <main className="mx-auto max-w-[1180px] px-4 sm:px-10 py-12">
      <header className="flex flex-wrap items-start gap-x-6 gap-y-8">
        {/* The address seeds the monogram tint rather than the symbol. Symbols
            are not unique and a creator picks their own. */}
        <TokenAvatar src={read.logo} symbol={symbol} size={64} address={read.address} />

        <div className="min-w-0">
          {/* break-words: the name is whatever the creator typed, and at 34px it
              does not take many characters to drag a phone into a sideways
              scroll. */}
          <h1 className="break-words font-display text-[34px] leading-none text-bone">
            {name}
            {name === symbol ? null : <span className="ml-3 text-muted">${symbol}</span>}
          </h1>
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
            <CopyAddress address={read.address} />
            <OutLink href={`${EXPLORER}/token/${read.address}`}>Arcscan</OutLink>
          </div>
        </div>

        <div className="ml-auto text-right">
          <Eyebrow>Price</Eyebrow>
          {/* formatTokenPrice, never a formatter written for an 18dp value.
              This scale is USDC-6dp-units per whole token times 1e18, so
              dollars are 1e24 down. The route's deleted PriceChart shipped a
              formatPrice that divided by 1e18, and feeding this value to that
              one renders a $0.0025 token as $2,515.01. */}
          <p className="mt-1.5 text-[30px] leading-none tabular-nums text-bone">
            {pool?.priceUsdc6X18 ? formatTokenPrice(pool.priceUsdc6X18) : "Unavailable"}
          </p>
          {/* Every figure on this page came out of one block, and the largest of
              them is right here, so this is where that is said. */}
          {read.block ? (
            <p className="mt-2 text-[11px] text-muted/70">
              block {Number(read.block).toLocaleString("en-US")}
            </p>
          ) : null}
        </div>
      </header>

      {/* Trading is shut before ArkPortal calls graduate(): the token reverts
          every transfer that touches its pool. Stated at the top rather than
          buried in the trade panel, because it changes what the price below
          means. In this Portal's lineage the two calls happen inside the launch
          transaction, so this banner is not expected to appear - which is
          exactly why it must not be assumed away. */}
      {read.graduated ? null : (
        <p className="mt-8 rounded-[8px] border border-line bg-[#1B1E24] px-5 py-4 text-[13px] leading-relaxed text-muted">
          Trading is not open yet. Until the Portal graduates this token, every transfer touching
          its pool reverts, so the price beside it is the pool&apos;s opening price and nothing has
          traded at it.
        </p>
      )}

      <div className="mt-12 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="grid gap-6">
          <Card>
            <div className="mb-5 flex items-baseline justify-between gap-4">
              <h2 className="font-display text-[19px] leading-none text-bone">Price</h2>
              <Eyebrow>One live reading</Eyebrow>
            </div>
            {/* THE CHART SLOT, KEPT AND LEFT EMPTY ON PURPOSE.
                This is where 25 invented hourly prices used to be drawn. There
                is no price history to replace them with: Arc has no indexer and
                GeckoTerminal does not cover the chain, so what this page can
                read is the pool's price right now, once. A line through a single
                point is not a smaller version of a chart - it asserts a
                steadiness that was never measured, which is the same lie the
                fabricated series told. The empty box stays so that the next
                person to open this file finds the reason rather than a gap. */}
            <div className="grid min-h-[240px] place-items-center rounded-[8px] border border-line bg-[#1B1E24] px-6 py-10 text-center">
              <div>
                <p className="text-[15px] text-bone">No price history to chart</p>
                <p className="mx-auto mt-2.5 max-w-[46ch] text-[13px] leading-relaxed text-muted">
                  Nothing indexes Arc, so the only price we can show is the one in the pool at the
                  moment you loaded this page. A chart drawn from one reading would be drawing
                  prices that never traded.
                </p>
              </div>
            </div>
          </Card>

          <Card>
            <div className="grid grid-cols-2 gap-x-6 gap-y-7 sm:grid-cols-4">
              {stats.map((s) => (
                <Stat key={s.label} label={s.label} value={s.value} />
              ))}
            </div>

            <div className="mt-7 space-y-2.5 border-t border-line pt-5 text-[13px] leading-relaxed text-muted">
              <p>
                Market cap is fully diluted: the live price against the entire supply, including
                the tokens still sitting in the launch position that have never traded. Liquidity
                is the USDC currently in the pool, which starts at nothing because an Ark launch
                opens single-sided and fills only as people buy.
              </p>
              {/* The two stats that were fabricated and are not coming back.
                  Naming them is the point: an unexplained gap is an invitation
                  to fill it, and both of these were filled once already. */}
              <p className="text-muted/70">
                No 24h change and no holder count. The first needs yesterday&apos;s price, which
                nothing on Arc records. The second means replaying every Transfer this token has
                ever emitted, which is an offline job and not something to do while a page loads.
              </p>
            </div>
          </Card>

          <div className="grid gap-6 sm:grid-cols-2">
            <Card>
              <h2 className="font-display text-[19px] leading-none text-bone">Taxes</h2>
              <div className="mt-5 flex gap-10">
                <div>
                  <Eyebrow>Buy</Eyebrow>
                  <p className="mt-1.5 text-[26px] leading-none tabular-nums text-bone">
                    {(read.buyTaxBps / 100).toFixed(read.buyTaxBps % 100 === 0 ? 0 : 2)}%
                  </p>
                </div>
                <div>
                  <Eyebrow>Sell</Eyebrow>
                  <p className="mt-1.5 text-[26px] leading-none tabular-nums text-bone">
                    {(read.sellTaxBps / 100).toFixed(read.sellTaxBps % 100 === 0 ? 0 : 2)}%
                  </p>
                </div>
              </div>

              {/* A pair of zeros has two meanings and only a reading of the
                  chain's clock separates them. "The tax window has closed" was
                  printed here for ANY token with a taxExpiry set, which is a
                  false statement about one whose creator called reduceTaxes(0,0)
                  early - verified by rendering a token whose window closes in
                  2096. The fallback below is true in all three of the remaining
                  cases (window open, no window, clock unread), so nothing has to
                  guess to pick it. */}
              {read.buyTaxBps === 0 && read.sellTaxBps === 0 ? (
                <p className="mt-6 text-[13px] leading-relaxed text-muted">
                  {taxState === "closed"
                    ? "The tax window has closed. This token now trades untaxed, and the rate can never be re-armed."
                    : "This token charges no tax on trades. An Ark launch's rates can only ever be lowered, so a zero here can never go back up."}
                </p>
              ) : (
                <p className="mt-6 text-[13px] leading-relaxed text-muted">
                  {taxState === "open"
                    ? "Read live from the token. The creator may lower these and may never raise them, and they stop for good when the tax window closes."
                    : "Read live from the token. The creator may lower these and may never raise them."}
                </p>
              )}

              {hasDividends ? (
                // Present tense only while there is a tax to take a share of.
                // With both rates at zero the sentence describes a flow that has
                // stopped, and the launch's configuration is the only part of it
                // still true.
                <p className="mt-3 text-[13px] leading-relaxed text-muted">
                  {taxed ? (
                    <>
                      Part of the tax reaches holders as <span className="text-gold">USDC</span>{" "}
                      dividends, paid out through this launch&apos;s{" "}
                      <OutLink href={`${EXPLORER}/address/${read.tracker}`}>dividend tracker</OutLink>.
                    </>
                  ) : (
                    <>
                      This launch was built to pay holders <span className="text-gold">USDC</span>{" "}
                      dividends through its{" "}
                      <OutLink href={`${EXPLORER}/address/${read.tracker}`}>dividend tracker</OutLink>.
                      No tax is being charged now, so nothing new is reaching it.
                    </>
                  )}
                </p>
              ) : (
                // Not silence. The old page told every visitor that holders are
                // paid in USDC, which is only true of a launch that configured a
                // holder share; this one did not, and leaving the sentence out
                // would let the reader carry the assumption over from the docs.
                // Worded without reference to a tax that may not be running.
                <p className="mt-3 text-[13px] leading-relaxed text-muted">
                  This launch pays no holder dividends. It was configured without a holder share,
                  so nothing from its tax is ever routed to holders.
                </p>
              )}

              {/* Denominated in TOKENS. It is the balance the token holds of
                  itself, waiting for a swap-back, and formatting it as dollars
                  would be wrong by the whole price. */}
              {accruedTax !== null ? (
                <p className="mt-3 text-[12px] leading-relaxed text-muted/70">
                  {accruedTax} {symbol} of tax is sitting in the contract, waiting to be swapped.
                  That is a token balance, not a dollar figure.
                </p>
              ) : null}
            </Card>

            {/* Resolves its own locker through the Portal and renders its own
                empty and unreadable states, so it is safe beside anything. */}
            <FeeClaimCard token={read.address} symbol={symbol} />
          </div>

          <div className="grid gap-6 sm:grid-cols-2">
            <Card>
              <h2 className="font-display text-[19px] leading-none text-bone">Pool</h2>
              {pool ? (
                <>
                  <p className="mt-3 text-[13px] leading-relaxed text-muted">
                    Every price on this page comes from this Uniswap v3 pool, quoted against USDC,
                    which is also the token Arc charges gas in.
                  </p>
                  <dl className="mt-6 grid gap-y-5">
                    <div className="min-w-0">
                      <dt>
                        <Eyebrow>Pool address</Eyebrow>
                      </dt>
                      <dd className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-2">
                        <CopyAddress address={pool.pool} />
                        {/* /address/, not /token/: a pool is a contract, and the
                            explorer's token view would show an empty page. */}
                        <OutLink href={`${EXPLORER}/address/${pool.pool}`}>Arcscan</OutLink>
                      </dd>
                    </div>
                    <div>
                      <dt>
                        <Eyebrow>Fee tier</Eyebrow>
                      </dt>
                      {/* Read from the pool's own fee(), not taken from the
                          Portal's POOL_FEE constant. The constant describes what
                          the Portal opens; this describes what is there. */}
                      <dd className="mt-1.5 text-[19px] tabular-nums text-bone">
                        {formatFee(pool.fee)}
                      </dd>
                    </div>
                  </dl>
                </>
              ) : read.poolRead.kind === "unset" ? (
                // mainPool() ANSWERED, and its answer was the zero address. The
                // "we did not manage to look" line below is false about this
                // case: we looked, and the token told us there is no pool.
                <p className="mt-3 text-[13px] leading-relaxed text-muted">
                  This token has no pool set: the token itself reports its main pool as the zero
                  address. So there is nothing to price it against, and no price, market cap or
                  liquidity figure above. We did read it; there is simply nothing there to read
                  from.
                </p>
              ) : (
                // A pool the page could not read. Not zeros: "no liquidity" and
                // "we could not look" are different findings and only one of
                // them was made.
                <p className="mt-3 text-[13px] leading-relaxed text-muted">
                  We could not read this token&apos;s pool, so there is no price, no market cap and
                  no liquidity figure above, and no way to quote a trade. Nothing here says the
                  pool is empty; we did not manage to look.
                </p>
              )}
            </Card>
          </div>
        </div>

        <aside className="lg:sticky lg:top-8">
          {pool ? (
            <TradePanel
              symbol={symbol}
              token={read.address}
              pool={pool.pool}
              fee={pool.fee}
              decimals={read.decimals}
              buyTaxBps={read.buyTaxBps}
              sellTaxBps={read.sellTaxBps}
              graduated={read.graduated}
            />
          ) : (
            <div className="rounded-card border border-line bg-card p-6">
              <h2 className="font-display text-[19px] leading-none text-bone">Trade</h2>
              <p className="mt-4 text-[13px] leading-relaxed text-muted">
                No pool to quote against, so there is nothing to price a trade from.
              </p>
            </div>
          )}
          {/* The one claim this page is entitled to make, and its limit. The
              Portal mints the launch position straight to the locker, so the
              lock is a fact about a contract we deployed. Everything else about
              the token was chosen by its creator. */}
          <p className="mt-4 text-[12px] leading-relaxed text-muted/70">
            The Ark launched this token and locked its liquidity. It did not write the name, choose
            the taxes, or vouch for whoever did.
          </p>
        </aside>
      </div>
    </main>
  );
}
