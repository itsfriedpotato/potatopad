/// The board card's corner badge, which used to be a hardcoded USDC coin.
///
/// TWO THINGS ARE UNDER TEST AND THEY PULL IN OPPOSITE DIRECTIONS, which is why
/// this file exists rather than a reviewer eyeballing a diff:
///
///   1. A USDC-quoted launch must render EXACTLY what the board served before
///      the badge existed. 147 of today's 148 launches are USDC, so anything
///      else is a visual regression across the whole board to ship a feature
///      that shows on one row.
///   2. A launch quoted in something else must say so, and must never be able
///      to fall back to claiming dollars.
///
/// The first is asserted against a literal transcribed from the old markup, not
/// against the component's own output, because a test that renders the thing
/// twice cannot catch the thing changing.
import assert from "node:assert/strict";
import {existsSync, readFileSync, statSync} from "node:fs";
import {dirname, join} from "node:path";
import {describe, it} from "node:test";
import {fileURLToPath} from "node:url";
import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";

import {ARGUS_TOKEN} from "../lib/arc";
import {QUOTE_BADGE_PX, QuoteBadge, knownQuote, quoteLabelIsSymbol, quoteName} from "./QuoteBadge";
import {isUsdcQuote} from "../lib/quoteListing";
import {USDC_6} from "../lib/v4";

const HERE = dirname(fileURLToPath(import.meta.url));
const APP_ROOT = join(HERE, "..");

/// A quote address the registry has never heard of. Deliberately a real one:
/// this is the ARGUS/USDC v3 pool, which is an address that exists, is not a
/// quote asset, and will not be added to the registry by accident.
const STRANGER = "0x6A3bAcAa6493734c1Ac221EBF42CF530A96C1e02";

const render = (quote: string, className?: string) =>
  renderToStaticMarkup(createElement(QuoteBadge, className === undefined ? {quote} : {quote, className}));

/// Source with every comment removed.
///
/// 🔴 THE SOURCE ASSERTIONS BELOW ARE WORTHLESS WITHOUT THIS, and the first
/// draft proved it by failing on itself: this codebase's comments quote the
/// code they are about, so "the hardcoded /quote/usdc.png is gone" matched the
/// comment SAYING it is gone, and "the badge is not a client component" matched
/// the comment explaining why it is not. A test that reads prose is a test that
/// passes or fails on how a sentence was phrased.
///
/// JSX comments first, because `{/* ... */}` is a block comment wrapped in
/// braces and stripping the block leaves stray `{}` in the markup. Line
/// comments are anchored to the start of a line so `https://` survives.
function codeOnly(source: string): string {
  return source
    .replace(/\{\s*\/\*[\s\S]*?\*\/\s*\}/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^[ \t]*\/\/.*$/gm, "");
}

/* -------------------------------------------------------------------------- */

describe("a USDC launch renders what the board served before the badge existed", () => {
  /// 🔴 TRANSCRIBED FROM THE MARKUP THE OLD app/page.tsx PRODUCED, byte for
  /// byte, attribute order included. React emits attributes in JSX prop order,
  /// so this pins the prop order too: reordering them inside the component is a
  /// diff no human would flag and this fails on it.
  const BEFORE =
    '<img src="/quote/usdc.png" alt="USDC" width="18" height="18" loading="lazy"' +
    ' title="Quoted in USDC" class="mt-0.5 h-[18px] w-[18px] shrink-0 rounded-full"/>';

  it("is identical, including the class string the card passes", () => {
    assert.equal(render(USDC_6, "mt-0.5"), BEFORE);
  });

  it("is identical for a checksummed address, because a record comes back checksummed", () => {
    // lib/board.ts decodes word 10 straight out of the launch record, which is
    // checksummed, while the constant here is lowercase in the middle. A
    // case-sensitive registry lookup would send every USDC row to the monogram
    // disc, which is the one failure that would look deliberate.
    const checksummed = "0x3600000000000000000000000000000000000000";
    assert.equal(render(checksummed, "mt-0.5"), BEFORE);
    assert.equal(render(USDC_6.toUpperCase().replace("0X", "0x"), "mt-0.5"), BEFORE);
  });

  it("leaves no leading space when no positioning class is passed", () => {
    // The list view passes nothing. ` class=" h-[18px]..."` would still paint
    // correctly, which is exactly why it would survive review.
    assert.ok(
      render(USDC_6).includes('class="h-[18px] w-[18px] shrink-0 rounded-full"'),
      render(USDC_6)
    );
  });
});

describe("the size constant and the Tailwind classes cannot drift apart", () => {
  /// 🔴 THE FAILURE THIS WATCHES FOR IS SILENT. Tailwind finds arbitrary-value
  /// utilities by scanning source text for the literal class, so `h-[18px]`
  /// has to be written out while the width/height attributes are computed from
  /// QUOTE_BADGE_PX. Two spellings of one number is two numbers, and the one
  /// that moved would paint a badge at its intrinsic size with no error
  /// anywhere.
  it("draws the box at QUOTE_BADGE_PX in both the attributes and the class", () => {
    const html = render(USDC_6);
    assert.ok(html.includes(`width="${QUOTE_BADGE_PX}"`), html);
    assert.ok(html.includes(`height="${QUOTE_BADGE_PX}"`), html);
    assert.ok(html.includes(`h-[${QUOTE_BADGE_PX}px] w-[${QUOTE_BADGE_PX}px]`), html);
  });

  it("sizes the fallback disc from the same constant", () => {
    const html = render(STRANGER);
    assert.ok(html.includes(`width:${QUOTE_BADGE_PX}px;height:${QUOTE_BADGE_PX}px`), html);
  });
});

describe("a launch quoted in ARGUS says ARGUS", () => {
  /// The live case, not a hypothetical. `quoteApproved(ARGUS)` on Portal #6
  /// (0xA5628A11) is true and BABYARGUS's record carries ARGUS in word 10, both
  /// read on chain 2026-09-13.
  const html = render(ARGUS_TOKEN, "mt-0.5");

  it("draws ARGUS's own mark and never the dollar coin", () => {
    assert.ok(html.includes('src="/quote/argus.png"'), html);
    assert.ok(!html.includes("usdc"), "a non-USDC quote must not reach for the USDC art");
    assert.ok(!html.includes("USDC"), "and must not say USDC anywhere");
  });

  it("names the quote in the alt text and the tooltip", () => {
    assert.ok(html.includes('alt="ARGUS"'), html);
    assert.ok(html.includes('title="Quoted in ARGUS"'), html);
  });

  it("ships the art it points at, at the size the USDC coin already is", () => {
    // A registry entry naming a file that is not in the build is a broken image
    // on every row that quote reaches, and nothing about it fails at compile
    // time. Every registry logo is checked, not just this one.
    for (const address of [USDC_6, ARGUS_TOKEN]) {
      const logo = knownQuote(address)?.logo;
      assert.ok(logo, `${address} should have a mark`);
      const file = join(APP_ROOT, "public", logo!);
      assert.ok(existsSync(file), `${logo} is in the registry but not in public/`);
      // The on-chain original is a 1.11MB PNG. Shipping that for an 18px badge
      // is the mistake this bound exists to catch.
      assert.ok(statSync(file).size < 40_000, `${logo} is too heavy for a badge`);
    }
  });
});

describe("a quote the registry has never been told about", () => {
  const html = render(STRANGER);

  it("does not silently claim USDC", () => {
    assert.ok(!html.includes("USDC"), html);
    assert.ok(!html.includes("usdc.png"), html);
  });

  it("renders no image at all, so there is nothing to break", () => {
    assert.ok(!html.includes("<img"), html);
  });

  it("keeps the fact announced, which is why alt=\"\" was refused in the first place", () => {
    assert.ok(html.includes('role="img"'), html);
    assert.ok(html.includes(`aria-label="${quoteName(STRANGER)}"`), html);
    assert.ok(!html.includes('aria-hidden="true" role'), "the disc itself is never hidden");
  });

  it("shows a question mark rather than the first two characters of an address", () => {
    // `monogram` of a shortened address is "0X", which reads as a ticker.
    assert.ok(html.includes(">?</span>"), html);
    assert.ok(!html.includes(">0X<"), html);
  });

  it("labels it by its own address, shortened and unmistakable", () => {
    assert.equal(quoteName(STRANGER), "0x6A3b...1e02");
    assert.equal(knownQuote(STRANGER), null);
  });

  it("takes a tint from lib/logo.ts rather than a colour of its own", () => {
    assert.match(html, /background:var\(--tint-[1-6]\)/, html);
    assert.ok(html.includes("text-[var(--tint-ink)]"), "the ink token is what makes it legible in light");
  });
});

describe("what the two views agree about", () => {
  /// The card wears the badge on every row; the list row wears it only when the
  /// quote is not the default, because a table has no corner and a column of 147
  /// identical "USDC" pills carries no information. What must hold is that
  /// neither view can go quiet about a non-default quote, and that both get the
  /// mark from this one component.
  ///
  /// Asserted against app/page.tsx's SOURCE because a page module cannot be
  /// imported here: Next refuses a page with extra exports, so TokenCard and
  /// TokenListRow cannot be exported for a test to render. See the same note in
  /// app/token/[address]/NotListed.tsx.
  const page = codeOnly(readFileSync(join(APP_ROOT, "app", "page.tsx"), "utf8"));

  it("draws both marks with QuoteBadge, so the coin and the disc cannot drift", () => {
    const uses = page.match(/<QuoteBadge\b/g) ?? [];
    assert.equal(uses.length, 2, "one in the card, one in the list row");
  });

  it("passes the launch's own quote, never a constant", () => {
    assert.ok(!page.includes("/quote/usdc.png"), "the hardcoded coin is gone from the page");
    assert.ok(!page.includes("QUOTE_SYMBOL"), "and so is the constant it printed");
    for (const use of page.match(/<QuoteBadge[^>]*>/g) ?? []) {
      assert.ok(use.includes("quote={token.quoteAsset}"), use);
    }
  });

  it("gates the list row on the shared predicate rather than its own comparison", () => {
    assert.ok(page.includes("!isUsdcQuote(token.quoteAsset)"), "the row shows the pill only off USDC");
    assert.equal(isUsdcQuote(USDC_6), true);
    assert.equal(isUsdcQuote(ARGUS_TOKEN), false);
  });

  /// 🔴 THE LABEL TREATMENT IS CONDITIONAL AND NOTHING ELSE ENFORCES IT.
  /// `uppercase` on a pill is right for a ticker and turns an address label
  /// into "0X6A3B...1E02", a capital X in a hex prefix. The fix is a ternary
  /// inside a className array, which is exactly the shape somebody tidies back
  /// into a template literal - and that tidy-up drops the branch with nothing
  /// failing. It was found by looking at a rendered pill, and a screenshot is
  /// not something the next change gets for free.
  it("uppercases a symbol label and leaves an address label alone", () => {
    assert.ok(
      page.includes('quoteLabelIsSymbol(token.quoteAsset) ? "uppercase" : "normal-case"'),
      "the row must not uppercase an address into a capital X"
    );
    assert.equal(quoteLabelIsSymbol(ARGUS_TOKEN), true);
    assert.equal(quoteLabelIsSymbol(USDC_6), true);
    assert.equal(quoteLabelIsSymbol(STRANGER), false);
    // Both spellings have to survive `uppercase` being applied or not, so the
    // label itself is checked rather than only the class that styles it.
    assert.equal(quoteName(STRANGER).toUpperCase(), "0X6A3B...1E02");
    assert.equal(quoteName(STRANGER), "0x6A3b...1e02");
  });
});

describe("house rules", () => {
  it("keeps to plain punctuation in everything it renders", () => {
    const dashes = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);
    for (const quote of [USDC_6, ARGUS_TOKEN, STRANGER]) {
      assert.ok(!dashes.test(render(quote)), `no en or em dashes for ${quote}`);
    }
  });

  it("stays a server component, because every mark it draws is a local file", () => {
    const source = codeOnly(readFileSync(join(HERE, "QuoteBadge.tsx"), "utf8"));
    assert.ok(!source.includes('"use client"'), "the badge must not enter the client bundle");
    assert.ok(!/logo:\s*"https?:/.test(source), "a remote mark would need the error handling it does not have");
  });
});
