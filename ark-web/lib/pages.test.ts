import {before, test, type TestContext} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

import {createPublicClient, http, parseAbi} from "viem";

// Deliberately NOT importing formatCompactUsd or formatTokenPrice. Every
// figure below is compared against arithmetic done in this file: importing the
// renderers to build the expected values is what made the numeric assertions
// unable to fail. See the "figures, by value" block.
import {arc, ARGUS_PORTALS} from "./arc.js";

/* ------------------------------------------------------------------------- *
 * Every route, loaded from a running dev server, asserted on what came back.
 *
 * WHY THIS FILE EXISTS. app/token/[address] once shipped a `const TOKEN` and a
 * `PRICE_SERIES` of 25 invented hourly prices at the top of the file. The route
 * is `[address]`, so it served those constants under ANY address: requesting
 * /token/0x1111...1111, which holds no code, returned a token called "Forty
 * Days", a $418,200 market cap, 1,247 holders and a price chart. It compiled,
 * it typechecked, and it looked right on screen. Nothing in the repo could tell
 * the difference between that page and a working one, because nothing in the
 * repo ever loaded it.
 *
 * So the unit under test here is the RESPONSE, not a component. Every
 * assertion below is a claim about bytes a browser would receive.
 *
 * WHAT IT DELIBERATELY DOES NOT DO. No browser driver. There is no CI in this
 * repo to run one, an un-run test is worse than no test, and the class of
 * defect being defended against is visible in the server HTML anyway: a
 * fabricated market cap is fabricated before a single line of JavaScript runs.
 *
 * RUNNING IT
 *   terminal 1:  npm run dev        (ark-web, port 3100)
 *   terminal 2:  npx tsx --test lib/pages.test.ts
 *
 * With no server, every test SKIPS with the command to start one. A suite that
 * fails loudly when a hand-started server is absent gets deleted by the third
 * person who trips over it, and then the coverage goes with it.
 *
 * Do NOT run `next build` while these are running. The build rewrites .next
 * underneath the dev server, which then serves a page or two without their
 * metadata, and the failure that comes back is "every route carries a real
 * <title>" - a real-looking red with nothing behind it. Observed, not feared.
 *
 * READ-ONLY, ALWAYS. GET requests and view calls. Nothing here signs, sends or
 * broadcasts anything.
 * ------------------------------------------------------------------------- */

const BASE = process.env.ARGUS_TEST_BASE_URL ?? "http://127.0.0.1:3100";

/// Set by the `before` hook when the server does not answer. Non-null means
/// every test skips with this text.
let SKIP: string | null = null;

/// Dev-server first hits COMPILE the route, and /tokens serializes 544 rows.
/// A default 10s would report a slow compile as a broken page.
const FETCH_TIMEOUT_MS = 120_000;

/// One fetch per path for the whole run. Several tests read the same page and
/// re-requesting would triple the wall clock for no extra coverage.
const cache = new Map<string, Promise<{status: number; html: string}>>();

function get(path: string): Promise<{status: number; html: string}> {
  let hit = cache.get(path);
  if (!hit) {
    hit = (async () => {
      const res = await fetch(`${BASE}${path}`, {
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        // Ask for the document, not the RSC payload. Next serves a different
        // body on an `rsc: 1` header and every assertion here is about the
        // HTML a browser is handed on a cold navigation.
        headers: {accept: "text/html"},
      });
      return {status: res.status, html: await res.text()};
    })();
    cache.set(path, hit);
  }
  return hit;
}

/* ------------------------------- extraction ------------------------------- */

/// Named entities React emits into text. Decoded AFTER the tags come out, never
/// before, or a decoded `&lt;` would turn back into something the tag stripper
/// eats.
const ENTITY: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&#x27;": "'",
  "&nbsp;": " ",
  "&middot;": "·",
  "&rsquo;": "’",
  "&lsquo;": "‘",
  "&ldquo;": "“",
  "&rdquo;": "”",
};

/**
 * What a reader can actually see IN THE PAGE BODY.
 *
 * <head> comes out first, and that is not tidiness. Every step below strips
 * tags but KEEPS their text, and `<title>` is text: without this line the page
 * title is prepended to every result, so any assertion phrased as
 * `v.includes("...")` is satisfied by the title alone and never looks at the
 * body at all.
 *
 * That is not hypothetical. Mutation-tested twice, and it survived both:
 *   - app/not-found.tsx `<h1>You missed the boat.</h1>` changed to "Page not
 *     found." -> the 404 test stayed GREEN, matching metadata.title.
 *   - app/token/[address] `<Shell title="Not an Argus launch">` changed to
 *     "Nothing to see here" -> tokenPageState still answered "not-a-launch",
 *     because it was reading `<title>Not an Argus launch - Argus</title>`.
 * The second one matters most: tokenPageState is what the board cross-check
 * classifies with, so the whole page body could have been replaced and this
 * file would have agreed the site was fine.
 *
 * Scripts go next. Next inlines the whole RSC flight payload into `<script>`
 * tags, and that payload legitimately contains the string "undefined" on every
 * page in the app, 22 times on the board and 580 times on /tokens. A grep for
 * "undefined" over raw HTML is therefore red on a perfectly clean page and
 * green on nothing, which is the definition of an assertion that cannot fail
 * usefully.
 *
 * Comments go before tags because React writes `<!-- -->` separators between
 * adjacent text nodes: without stripping them, "block <!-- -->18,184,571"
 * never matches /block 18,184,571/.
 */
function visible(html: string): string {
  return html
    .replace(/<head\b[^>]*>[\s\S]*?<\/head>/i, " ")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<[^>]+>/g, " ")
    // React escapes `<` on the way out, so formatCompactUsd's sub-dollar
    // output reaches the browser as "&lt;$1". Undecoded, a search for "<$1"
    // matches nothing and a search for "$0.00" would not know the difference.
    .replace(/&(?:amp|lt|gt|quot|#39|#x27|nbsp|middot|rsquo|lsquo|ldquo|rdquo);/g, (e) => ENTITY[e])
    .replace(/\s+/g, " ")
    .trim();
}

/// URL-bearing attribute values. `visible()` throws these away with the rest of
/// the tag, and a broken href is exactly where a stray value lands: a row whose
/// address failed to read links to /token/undefined, which renders "Not an
/// address" and looks like the visitor mistyped.
function urlAttributes(html: string): string[] {
  return [...html.matchAll(/\b(?:href|src|srcSet|action|content)="([^"]*)"/g)].map((m) => m[1]);
}

/* ---------------------------- figures, by value --------------------------- *
 * Everything below exists because the string form of these checks cannot fail.
 *
 * The assertions here used to read `v.includes(formatCompactUsd(BigInt(x)))`:
 * ask the formatter what it prints, then check the page printed it. Both sides
 * are the same function on the same input, so a defect inside the function
 * moves them together and the assertion certifies it. Mutation-tested, against
 * the exact class of error the chain facts warn about:
 *
 *   lib/arc.ts  formatTokenPrice  10n**24n -> 10n**22n   (every price 100x)
 *     -> "/tokens prices the top row by value, so a 1e12 slip cannot pass" GREEN
 *     -> "/arc-token renders the index's own numbers"                      GREEN
 *   lib/arc.ts  formatCompactUsd  / 1e6 -> / 1e5         (every cap 10x)
 *     -> both GREEN again.
 *
 * Only the band check further down went red, and only because it parses the
 * price back OUT of the HTML. So that is what these do: pull the figure the
 * page printed, and compare it against arithmetic done here, in this file,
 * from the index integer. formatCompactUsd has no other test anywhere in the
 * repo, so this is its only coverage.
 * -------------------------------------------------------------------------- */

/// A dollar figure as a number, in any form this site prints one: "$2.0M",
/// "$75.6K", "$1,234", "$0.002024". Null when the text carries no figure.
function parseUsd(text: string): number | null {
  const m = text.match(/\$([\d,]+(?:\.\d+)?)\s*([KMBT])?/);
  if (!m) return null;
  const mult: Record<string, number> = {K: 1e3, M: 1e6, B: 1e9, T: 1e12};
  return Number(m[1].replace(/,/g, "")) * (m[2] ? mult[m[2]] : 1);
}

/// A rendered market cap or liquidity figure against the index's own integer.
///
/// The tolerance is the formatter's resolution rather than slack. Compact form
/// carries one decimal, so "$1.0M" is anything from $0.95M to $1.05M, and the
/// whole-dollar branch rounds. Six percent covers both, and leaves the 10x
/// mutation above 894 percentage points outside it.
function assertUsd(shown: string, usdc6: bigint, what: string) {
  const truth = Number(usdc6) / 1e6;
  // "<$1" is a real answer, not a stand-in: below a dollar, two decimals would
  // round a live value to $0.00 and read as broken. It carries no figure to
  // compare, so what is checked is that the page was right to say it.
  if (/<\s*\$1\b/.test(shown)) {
    assert.ok(truth > 0 && truth < 1, `${what} rendered "<$1" for $${truth}`);
    return;
  }
  const n = parseUsd(shown);
  assert.ok(n !== null, `${what}: no dollar figure in "${shown.slice(0, 90)}"`);
  assert.ok(
    Math.abs(n! - truth) <= Math.max(0.51, truth * 0.06),
    `${what} renders $${n} where the index holds $${truth}. On Arc the 18dp ` +
      `native and the 6dp ERC-20 view of USDC are one balance 1e12 apart, so a ` +
      `scale slip here is a plausible-looking number and nothing else catches it.`,
  );
}

/// A rendered token price against the index's `priceUsdc6X18` (USDC 6dp-units
/// per whole token, scaled by 1e18: divide by 1e24 for dollars).
///
/// Two percent. formatTokenPrice truncates rather than rounds, to two decimals
/// above a dollar and four significant digits below one, so the widest real
/// error is under one percent at a price just over $1.
function assertPrice(shown: string, priceUsdc6X18: bigint, what: string) {
  const truth = Number(priceUsdc6X18) / 1e24;
  if (truth === 0) {
    assert.ok(!/\$/.test(shown), `${what} printed a price for an unpriced token`);
    return;
  }
  const n = parseUsd(shown);
  assert.ok(n !== null, `${what}: no price in "${shown.slice(0, 90)}"`);
  assert.ok(
    Math.abs(n! - truth) <= truth * 0.02,
    `${what} renders $${n} where the index holds $${truth}`,
  );
}

/// "Market cap $2.0M" -> "$2.0M". The stat lists on /arc-token print the label
/// immediately before the value, so the label is what anchors the figure to a
/// column; a bare search for the next "$" would read whichever number came
/// first on the page.
function labelledUsd(v: string, label: string): string | null {
  return v.match(new RegExp(`${label}\\s+(<?\\s*\\$[\\d,.]+\\s*[KMBT]?)`))?.[1] ?? null;
}

/// The visible cells of the /tokens row for one address, taken from the served
/// table rather than from the array behind it. Every row links to its own
/// /arc-token page, which is what identifies the row.
function indexRowCells(html: string, address: string): string[] | null {
  const needle = `/arc-token/${address}`.toLowerCase();
  const row = (html.match(/<tr\b[\s\S]*?<\/tr>/gi) ?? []).find((r) =>
    r.toLowerCase().includes(needle),
  );
  return row ? (row.match(/<td\b[\s\S]*?<\/td>/gi) ?? []).map(visible) : null;
}

/// Absent-state headings on /token/[address]. The route answers 200 for every
/// well-formed address, so the STATUS says nothing about what it decided; the
/// h1 is the only signal, and each of these four means something different.
type TokenPageState = "ok" | "not-a-launch" | "not-an-address" | "unreadable";

function tokenPageState(html: string): TokenPageState {
  const v = visible(html);
  if (v.includes("Not an Argus launch")) return "not-a-launch";
  if (v.includes("Not an address")) return "not-an-address";
  if (v.includes("Could not read this token")) return "unreadable";
  return "ok";
}

/* --------------------------------- fixtures -------------------------------- */

/// The Arc-wide token index, the same file app/tokens and app/arc-token read.
/// Expected strings are computed FROM it rather than pasted, so regenerating
/// the index does not turn this file red for a reason that is not a defect.
type IndexToken = {
  address: string;
  name: string;
  symbol: string;
  decimals: number;
  totalSupply: string;
  priceUsdc6X18: string;
  marketCapUsdc6: string;
  liquidityUsdc6: string;
  pool: string;
  fee: number;
};
type ArcIndex = {
  generatedAtBlock: string;
  poolsScanned: number;
  totalPriced?: number;
  minLiquidityUsdc6?: string;
  tokens: IndexToken[];
};

function loadIndex(): ArcIndex | null {
  try {
    return JSON.parse(
      readFileSync(new URL("../public/arc-tokens.json", import.meta.url), "utf8"),
    ) as ArcIndex;
  } catch {
    return null;
  }
}

const INDEX = loadIndex();

/// Rows per page in components/TokenIndex. Duplicated rather than exported,
/// on purpose: importing the constant would make the pagination test agree
/// with the component by construction and assert nothing.
const ROWS_PER_PAGE = 50;

/// An address that holds no code, so no read can ever succeed against it. The
/// literal URL from the original defect.
const NOWHERE = "0x1111111111111111111111111111111111111111";

/// Every route this site serves, and the status each must answer with.
const ROUTES: {path: string; status: number; what: string}[] = [
  {path: "/", status: 200, what: "the board"},
  {path: "/tokens", status: 200, what: "the Arc token index"},
  {path: "/create", status: 200, what: "the launch form"},
  {path: "/docs", status: 200, what: "the docs"},
  {path: "/stats", status: 200, what: "the pad-wide stats"},
  {path: "/terms", status: 200, what: "the terms"},
  {path: "/privacy", status: 200, what: "the privacy notice"},
  {path: `/token/${NOWHERE}`, status: 200, what: "an Argus token page"},
  {path: `/arc-token/${NOWHERE}`, status: 200, what: "an indexed Arc token page"},
  {path: "/no-such-page-at-all-xyz", status: 404, what: "the 404"},
];

/// What the two blanket sweeps run over: every route, PLUS the busiest data
/// page on the site. ROUTES points both token routes at NOWHERE, which renders
/// an absent state with no figures on it at all, so sweeping only ROUTES would
/// check for stray numbers on the two pages that print none. The top index row
/// prints a price, a market cap, a liquidity figure, a supply, a fee tier and
/// creator-supplied text, which is where a stand-in would actually surface.
/// Taken by position rather than by symbol so a reordered index still resolves.
const SWEPT: string[] = [
  ...ROUTES.map((r) => r.path),
  ...(INDEX?.tokens[0] ? [`/arc-token/${INDEX.tokens[0].address}`] : []),
];

before(async () => {
  try {
    const res = await fetch(`${BASE}/`, {signal: AbortSignal.timeout(15_000)});
    if (!res.ok) SKIP = `dev server at ${BASE} answered ${res.status} on /, not 200`;
    else await res.text();
  } catch (err) {
    SKIP =
      `no dev server at ${BASE}. Start one with "npm run dev" in ark-web ` +
      `(port 3100), or set ARGUS_TEST_BASE_URL. (${(err as Error).message})`;
  }
  // Warm every route in parallel so the dev server's on-demand compiles happen
  // once, concurrently, instead of serially inside whichever test got there
  // first and then reads as that test being slow.
  if (!SKIP) await Promise.allSettled(SWEPT.map((path) => get(path)));
});

/* ------------- 0. claims read off the source, with no server --------------- *
 * 🔴 THE TWO ASSERTIONS IN THIS FILE THAT MUST NOT SKIP. Everything else here
 * needs a dev server. These read source off disk, so they also run in the
 * no-server invocation this repo's `npm test` uses - which is where they are
 * needed, because neither defect is visible in ONE page's HTML.
 * -------------------------------------------------------------------------- */

test("the board's hero folds graduation with the same function /stats uses", () => {
  // On 2026-09-11 the hero read GRADUATED 3 and /stats read GRADUATED 2 for the
  // same board, because each folded its own count: the hero counted every row
  // carrying the flag, /stats counted only launches that could bond. Seeing it
  // takes two pages side by side, which no fetch in this file does.
  const src = readFileSync(new URL("../app/page.tsx", import.meta.url), "utf8");
  assert.ok(
    /graduationFrom\(entries\)/.test(src),
    "app/page.tsx no longer calls graduationFrom, so the hero is folding its own count again",
  );
  assert.ok(
    !/filter\(\s*\(e\)\s*=>\s*e\.graduated\s*\)/.test(src),
    "app/page.tsx counts graduated rows inline again, which counts launches that can never bond",
  );
});

test("the daily bars say on screen that today is not among them", () => {
  // The bars are complete UTC days and the grid above them is a rolling 24
  // hours, so on a busy day they are far apart with nothing saying why.
  // Measured 2026-09-11 at head block 20,387,561: VOLUME 24H $443.3K over a
  // newest bar of $54.8K, where the window was $442.5K of the day IN PROGRESS
  // plus a tail of the day before. Both figures were right.
  const src = readFileSync(new URL("../app/stats/page.tsx", import.meta.url), "utf8");
  // JSX comments come out FIRST. The comment above that sentence explains the
  // change by quoting the measurement, so a regex over raw source finds the
  // explanation before it finds the sentence a reader actually sees - which is
  // exactly how this assertion failed on its first run.
  const code = src.replace(/\{\/\*[\s\S]*?\*\/\}/g, " ");
  // The sentence moved off the per-chart caption and onto the section, so it is
  // said ONCE for both charts rather than twice. It also now carries the other
  // half of the reconciliation - that the cards above are a rolling window -
  // which is the part that makes the gap explicable rather than merely
  // disclosed.
  const caption = code.match(/The 24h figures above[^<{]*/)?.[0] ?? "";
  assert.ok(caption.length > 0, "the daily bars lost the sentence reconciling them with the cards");
  assert.ok(
    /rolling window/i.test(caption),
    `the sentence does not say the cards are a rolling window: "${caption}"`,
  );
  assert.ok(
    /today is not here yet/i.test(caption),
    `the sentence does not say today is excluded: "${caption}"`,
  );
});

/* ------------------------------ 0. it answers ----------------------------- */

test("every route answers with its own status, and none 500s", async (t: TestContext) => {
  if (SKIP) return t.skip(SKIP);

  for (const route of ROUTES) {
    const {status} = await get(route.path);
    assert.equal(status, route.status, `${route.path} (${route.what}) answered ${status}`);
  }
});

test("every route carries a real <title>", async (t: TestContext) => {
  if (SKIP) return t.skip(SKIP);

  for (const route of ROUTES) {
    const {html} = await get(route.path);
    const title = html.match(/<title>([^<]*)<\/title>/)?.[1] ?? "";
    // A page that lost its metadata renders the layout default or an empty
    // tag, and both look fine on screen while every share of the link is
    // untitled.
    assert.ok(title.trim().length > 0, `${route.path} served an empty <title>`);
    assert.ok(
      !/undefined|NaN|\[object/.test(title),
      `${route.path} title is "${title}"`,
    );

    // The head/body separation that every other assertion in this file rests
    // on, stated as an invariant so a later edit to visible() cannot quietly
    // undo it. It held for a while and then did not: `<title>` is text, so
    // before the <head> strip the title was the FIRST thing in visible(), and
    // any `v.includes("...")` matching it passed without reading the body.
    // Mutation-tested - the 404's <h1> was replaced and this file stayed green
    // off metadata.title alone.
    //
    // Checked per route rather than once, because the strip is one non-global
    // lazy match: a route that somehow served two </head> would end it early
    // and leak the rest of the head straight back in.
    assert.equal(
      (html.match(/<\/head>/gi) ?? []).length,
      1,
      `${route.path} served ${(html.match(/<\/head>/gi) ?? []).length} </head> tags; ` +
        `visible() strips one lazily and would leak <head> text into the body`,
    );
    assert.ok(
      !visible(html).startsWith(title.trim()),
      `${route.path}: visible() begins with the page title, so it is returning ` +
        `<head> text and every includes() assertion in this file can pass on ` +
        `metadata while the body renders anything at all`,
    );
  }
});

/* ------------- 1. the defect this file was written to make loud ------------ */

test("an address that does not exist gets no numbers at all", async (t: TestContext) => {
  if (SKIP) return t.skip(SKIP);

  const {status, html} = await get(`/token/${NOWHERE}`);
  const v = visible(html);

  assert.equal(status, 200);
  assert.equal(
    tokenPageState(html),
    "not-a-launch",
    "the Portal has no launch record for 0x1111..., so this must be the not-a-launch state",
  );

  // The literal fabrications. Named one by one because each was on screen.
  for (const invented of ["Forty Days", "FORTY", "FLOOD", "1,247", "418,200"]) {
    assert.ok(
      !v.includes(invented),
      `/token/${NOWHERE} rendered "${invented}". That is another token's ` +
        `invented data served under an address that holds no code.`,
    );
  }

  // No chart, by any means of drawing one. The old page drew 25 invented
  // hourly prices here.
  assert.ok(!/<canvas\b/i.test(html), "a canvas on a page with nothing to plot");
  assert.ok(
    !/<(?:polyline|path)\b[^>]*\bclass="[^"]*chart/i.test(html),
    "an SVG chart on a page with nothing to plot",
  );

  // And no measurements of any kind. This is the assertion that survives a
  // rename: whatever the labels are called, a page about an address we cannot
  // read must not print a cap, a liquidity figure or a 24h move.
  for (const label of ["Market cap", "Liquidity", "24h", "Holders", "Supply"]) {
    assert.ok(
      !v.includes(label),
      `/token/${NOWHERE} rendered a "${label}" stat for an address with no code`,
    );
  }
});

test("a /token miss is noindex, because it answers 200 over an unbounded URL space", async (t: TestContext) => {
  if (SKIP) return t.skip(SKIP);

  // app/token/[address]/page.tsx justifies answering 200 for any well-formed
  // address by pointing at this tag. A comment claiming behaviour the code
  // lacks is this repo's most common defect, so the claim is checked. The tag
  // lives in <head>, which visible() discards, hence the raw match.
  for (const path of [`/token/${NOWHERE}`, "/token/not-an-address"]) {
    const {html} = await get(path);
    const robots = html.match(/<meta name="robots" content="([^"]*)"/)?.[1] ?? "";
    assert.match(
      robots,
      /noindex/,
      `${path} answers 200 with robots="${robots}". Without noindex this route ` +
        `offers a search engine an infinite supply of soft-404s.`,
    );
  }
});

test("a malformed address is told so, and is not read as a token", async (t: TestContext) => {
  if (SKIP) return t.skip(SKIP);

  const {status, html} = await get("/token/0xdeadbeef");
  assert.equal(status, 200);
  assert.equal(tokenPageState(html), "not-an-address");
  assert.match(visible(html), /0x followed by 40 hexadecimal characters/);
});

test("THE BOARD MUST NOT INVENT TOKENS: every card on / links to a real launch", async (t: TestContext) => {
  if (SKIP) return t.skip(SKIP);

  const {html} = await get("/");
  const links = [...new Set(urlAttributes(html).filter((h) => /^\/token\/0x/i.test(h)))];

  // How many launches the Portal actually has. Read-only view call, and it is
  // what makes the empty branch below an assertion rather than a shrug. That
  // branch used to rest entirely on matching the page's own copy, and prose is
  // how a check quietly stops checking: reword the empty state and the match
  // becomes a no-op that still reports green. The chain cannot be reworded.
  //
  // Summed across EVERY Portal, because the board is. A Portal cannot be
  // replaced - it has no owner and no upgrade path - so a second one is deployed
  // beside the first and the first keeps launching nothing while its tokens go
  // on trading. Reading only the newest here would assert the board against a
  // number that leaves earlier launches out, and the assertion would then pass
  // on precisely the bug it exists to catch.
  //
  // ANY Portal failing gives up the whole verdict rather than summing the rest:
  // a short expected total compared against a short board agrees for the wrong
  // reason.
  let launched: number | null = 0;
  const client = createPublicClient({chain: arc, transport: http()});
  for (const portal of ARGUS_PORTALS) {
    try {
      launched += Number(
        await client.readContract({
          address: portal,
          abi: parseAbi(["function tokenCount() view returns (uint256)"]),
          functionName: "tokenCount",
        }),
      );
    } catch {
      launched = null;
      break;
    }
  }

  // No verdict is available when we cannot read a Portal either: the board is
  // entitled to render "could not reach the chain", and this run cannot tell
  // that apart from a board that lost its cards. Skipping says so; asserting
  // either way here would be guessing.
  if (launched === null) {
    return t.skip(
      `could not read tokenCount() on all of ${ARGUS_PORTALS.join(", ")}; no verdict possible`,
    );
  }

  // The load-bearing assertion of the empty case, and the one no wording can
  // satisfy: the board and the chain must agree about whether anything has
  // launched. Ten invented cards fail this at tokenCount 0, which is the
  // original defect, and a blank board fails it the moment a real launch
  // exists, which is the defect that fixing the first one could introduce.
  assert.equal(
    links.length === 0,
    launched === 0,
    launched === 0
      ? `ArgusPortal has launched nothing and the board still shows ${links.length} token cards`
      : `ArgusPortal reports ${launched} launches and the board shows no token cards at all`,
  );

  // Zero cards is a PASS, not a failure, and getting that backwards was the
  // test's own bug. It was written while the board served ten invented tokens,
  // so "no links" could only mean the page had broken. Now the board reads the
  // Portal, which has launched nothing, and an empty board is the correct and
  // honest render.
  //
  // The assertion that matters is not "there are cards" but "no card is
  // invented", and that holds vacuously at zero. What must NOT hold vacuously is
  // the page saying something: an empty board with no explanation looks like a
  // failed fetch, so the empty state is asserted instead.
  if (links.length === 0) {
    // visible(), not the raw html. The same copy also sits in the RSC flight
    // payload inside a <script>, so matching the raw document would pass on a
    // page that had the sentence in its data and nothing on screen.
    const v = visible(html);
    // Secondary, and prose, so it is deliberately NOT what this branch rests
    // on - the chain agreement above is. Kept because an empty board with no
    // explanation reads as a failed fetch, and there is no structural signal
    // over HTTP for "the page explained itself".
    assert.match(
      v,
      /No launches yet|Could not reach the chain/,
      "the board showed no tokens AND did not say why, which reads as a broken page",
    );
    // And the actual defect, stated directly rather than left to the link
    // check: a board with nothing on it prints no money. The page this file
    // was written against showed ten market caps under exactly these
    // conditions. `$FLOOD` does not match; `$1.3M` does.
    const money = v.match(/\$\s?[\d,]+(?:\.\d+)?\s?[KMBT]?\b/);
    assert.equal(
      money,
      null,
      `the board has no tokens on it and still printed the figure "${money?.[0]}"`,
    );
    // Deliberately loud about what this does NOT cover. The Portal has launched
    // nothing, so the cross-check below - the only assertion in this file that
    // no wording can satisfy - has never run. It starts running by itself on
    // the first launch, and until then the board's card rendering is untested.
    return t.diagnostic(
      "board is empty (the Portal has no launches), so the card cross-check did not run",
    );
  }

  // The cross-check, and the reason this is the strongest assertion in the
  // file: it matches no copy and can be satisfied by no wording. It asks the
  // site whether it agrees with itself. /token/[address] resolves through
  // ArgusPortal.launches(), which is the only authority on what Argus
  // launched, so a card whose own link renders "Not an Argus launch" is a card
  // for a token that does not exist.
  const states = await Promise.all(
    links.map(async (href) => [href, tokenPageState((await get(href)).html)] as const),
  );
  const invented = states.filter(([, s]) => s === "not-a-launch");
  const unread = states.filter(([, s]) => s === "unreadable");

  assert.equal(
    unread.length,
    0,
    `the chain read failed for ${unread.length} of ${links.length} board links, so ` +
      `this run cannot tell invented tokens from real ones. Check the Arc RPC.`,
  );
  assert.deepEqual(
    invented.map(([h]) => h),
    [],
    `${invented.length} of ${links.length} tokens on the board do not exist: ` +
      `their own /token pages answer "Not an Argus launch". app/page.tsx serves ` +
      `BOARD_TOKENS, a hardcoded array, which is the same defect /token was ` +
      `rebuilt to remove. Fix: read the board from ArgusPortal.allTokens().`,
  );
});

test("a market cap that cannot be checked says on the page that it is invented", async (t: TestContext) => {
  if (SKIP) return t.skip(SKIP);

  // The rule, and it has to be stated carefully or it turns into a test that
  // breaks the day the site starts working: a page may print market caps if
  // either they can be checked, meaning every token it links to resolves to a
  // real Argus launch, or it admits in the served HTML that they are made up.
  // What it may not do is print confident dollar figures that are neither.
  //
  // /launches used to be the page this caught: it printed invented market caps
  // and admitted so in the served HTML. THE ROUTE IS DELETED NOW - it never read
  // a contract - so the only page left that prints money figures is the board,
  // which reads the Portal.
  const DISCLOSED = /placeholder|made up|not wired|no contracts are wired|example data/i;

  // Counted, because both `continue`s below are exits that assert nothing, and
  // a rule that quietly stops applying to every page it names is the same
  // defect as a rule that never held.
  //
  // WHAT THAT COUNT NOW MEANS HAS INVERTED, and the assertion at the bottom
  // inverted with it. While /launches existed, `held` had to be non-zero or the
  // test was measuring nothing. With it gone, the board is the only page here
  // and it is expected to take the second exit - real figures, every token link
  // resolving to a real launch - so `held` SHOULD be zero. A non-zero count now
  // means the board is printing caps that lead nowhere, which is the actual
  // defect this was written for.
  let held = 0;

  for (const path of ["/"]) {
    const {html} = await get(path);
    const v = visible(html);

    // Only pages that actually print money figures are held to this.
    if (!(/Market ?cap/i.test(v) && /\$[\d,.]+[KMBT]?\b/.test(v))) continue;

    const links = [...new Set(urlAttributes(html).filter((h) => /^\/token\/0x/i.test(h)))];
    const states = await Promise.all(
      links.map(async (href) => tokenPageState((await get(href)).html)),
    );
    // Backed by the chain: nothing to disclose. This branch is what keeps the
    // assertion alive after the board is wired up, instead of demanding the
    // word "placeholder" on a page of real prices.
    if (links.length > 0 && states.every((s) => s === "ok")) continue;

    held++;
    assert.match(
      v,
      DISCLOSED,
      `${path} prints market caps that lead nowhere real and does not say so. ` +
        `${links.length} token links, ${states.filter((s) => s === "ok").length} of ` +
        `which resolve to an Argus launch.`,
    );
  }

  assert.equal(
    held,
    0,
    "the board printed market caps whose token links do not resolve to real Argus " +
      "launches, and did not disclose it. That is the exact shape /launches used to " +
      "have before it was deleted.",
  );
});

/* --------------- 2. the index states its own limits, in words -------------- */

test("/tokens names its liquidity floor, its denominator and its as-of block", async (t: TestContext) => {
  if (SKIP) return t.skip(SKIP);
  if (!INDEX) return t.skip("public/arc-tokens.json is missing; run npm run index:arc");

  const v = visible((await get("/tokens")).html);

  // The floor. Without it the table sorts fabrications to the very top: the
  // unfiltered scan led with a token priced off $1.64 of liquidity.
  const floor = INDEX.minLiquidityUsdc6
    ? `$${(Number(BigInt(INDEX.minLiquidityUsdc6)) / 1e6).toLocaleString("en-US")}`
    : "$100";
  assert.ok(
    v.includes(`pools holding at least ${floor}`),
    `/tokens does not state its ${floor} liquidity floor`,
  );

  // The denominator. 544 rows out of 5,527 priced is a very different claim
  // from 544 rows, and only one of them is true.
  if (INDEX.totalPriced) {
    assert.ok(
      v.includes(`of ${INDEX.totalPriced.toLocaleString("en-US")} priced`),
      `/tokens shows ${INDEX.tokens.length} tokens without saying it is out of ` +
        `${INDEX.totalPriced}, which reads as the whole chain`,
    );
  }

  // The as-of block. A market-cap table with no as-of block reads as live, and
  // this one is a periodic scan.
  const block = Number(INDEX.generatedAtBlock).toLocaleString("en-US");
  assert.ok(v.includes(`block ${block}`), `/tokens does not state the block it was scanned at`);

  // NOT asserted: "indexed 3h ago". components/IndexAge is a client component
  // returning null until mounted, so it is absent from the server HTML by
  // design and an assertion on it could never pass over HTTP.
});

test("/tokens prices the top row by value, so a 1e12 slip cannot pass", async (t: TestContext) => {
  if (SKIP) return t.skip(SKIP);
  if (!INDEX || INDEX.tokens.length === 0) return t.skip("no index to compare against");

  const {html} = await get("/tokens");
  const top = INDEX.tokens[0];

  // Columns are read by position, so a reorder must fail here with a message
  // that says so rather than silently comparing the cap against the liquidity.
  //
  // 🔴 PINNED WHOLE, NOT `slice(0, 5)`, AND THAT IS THE FIX RATHER THAN THE
  // WORDING. This expected ["#", "Token", "Price", "Market cap", "Liquidity"]
  // as the first five. Two columns, `24h` and `Last 24h`, were later INSERTED
  // between Price and Market cap. The slice saw that and went red, correctly,
  // but a window that stops before the columns the cell reads below use is not
  // much of a guard. Pinning every header means a column added ANYWHERE fails
  // here, which is what the message already claims this line does.
  const headers = (html.match(/<th\b[\s\S]*?<\/th>/gi) ?? []).map(visible);
  assert.deepEqual(
    headers,
    ["#", "Token", "Price", "24h", "Last 24h", "Market cap", "Liquidity", "24h volume"],
    "the /tokens columns moved; the cell indices below are now pointing at the wrong figures",
  );

  const cells = indexRowCells(html, top.address);
  assert.ok(cells, `/tokens has no row for ${top.symbol}, the largest token in the index`);

  // On Arc the gas token IS USDC: native at 18dp and the ERC-20 view at 6dp
  // are one balance exactly 1e12 apart. Rendering the wrong one turns $2 into
  // $2,000,000 and looks entirely plausible, so it is caught by VALUE.
  //
  // What "by value" has to mean, and did not: the figure is parsed back out of
  // the served table and compared against arithmetic done in this file. The
  // previous version compared the page against `formatTokenPrice(input)` and
  // `formatCompactUsd(input)`, the same functions the page renders with, so
  // both sides moved together. Mutating formatTokenPrice's scale by 100x and
  // formatCompactUsd's by 10x each left this test GREEN.
  assertPrice(cells![2], BigInt(top.priceUsdc6X18), `${top.symbol} price on /tokens`);
  assertUsd(cells![5], BigInt(top.marketCapUsdc6), `${top.symbol} market cap on /tokens`);
  assertUsd(cells![6], BigInt(top.liquidityUsdc6), `${top.symbol} liquidity on /tokens`);
});

/* ---------------- 5. pagination states the total, not implies it ----------- */

test("/tokens states its true total rather than leaving it to be inferred", async (t: TestContext) => {
  if (SKIP) return t.skip(SKIP);
  if (!INDEX) return t.skip("public/arc-tokens.json is missing; run npm run index:arc");

  const v = visible((await get("/tokens")).html);
  const total = INDEX.tokens.length;
  const lastPage = Math.ceil(total / ROWS_PER_PAGE);

  // An earlier build shipped the top 300 of 543 and said so. Once a table
  // paginates, a stated cap turns into a confident lie: "page 6 of 6" with 243
  // rows missing and a search box that quietly cannot find them.
  const stated = v.match(/([\d,]+) tokens · showing ([\d,]+)-([\d,]+)/);
  assert.ok(stated, "/tokens does not print a 'N tokens · showing X-Y' summary");

  const [, statedTotal, from, to] = stated;
  // The one comparison that matters, and it catches an inferred total whether
  // or not the inference happens to land on a round number. An earlier build
  // shipped the top 300 of 543 and said so in the UI; once a table paginates,
  // a stated cap stops being a limit and becomes a confident lie, "page 6 of
  // 6" with 243 rows missing and a search box that quietly cannot find them.
  assert.equal(
    statedTotal,
    total.toLocaleString("en-US"),
    `/tokens says ${statedTotal} tokens; the index holds ${total}`,
  );
  assert.equal(from, "1");
  assert.equal(
    Number(to.replace(/,/g, "")),
    Math.min(ROWS_PER_PAGE, total),
    "page 1 does not end where a page of rows ends",
  );

  // Deliberately NOT asserted: that the stated total differs from lastPage x
  // ROWS_PER_PAGE. It does today, 544 against 550, and it would read as proof
  // the number was counted rather than inferred. But one index in fifty lands
  // on an exact multiple of the page size, and on that scan a page behaving
  // perfectly would fail. The equality above already catches an inferred
  // total, round number or not.
  assert.ok(
    v.includes(`page 1 of ${lastPage}`),
    `/tokens does not say "page 1 of ${lastPage}" for ${total} rows`,
  );

  // Every row reaches the browser, not a top slice. The last page has to be
  // reachable for the count above to mean anything. Scoped to the strip
  // between Prev and Next: `v.includes("11")` would be satisfied by any price
  // on the page and would assert nothing at all.
  const strip = v.match(/\bPrev\b(.*?)\bNext\b/)?.[1] ?? "";
  assert.ok(
    strip.split(/\s+/).includes(String(lastPage)),
    `the pagination strip is "${strip.trim()}" and offers no way to reach page ${lastPage}`,
  );
});

/* --------- 3. the risk gate cannot hide the documents it points at --------- */

test("/terms and /privacy are served in full, gate or no gate", async (t: TestContext) => {
  if (SKIP) return t.skip(SKIP);

  const terms = visible((await get("/terms")).html);
  assert.match(terms, /Argus is software, not a broker, a bank, or an adviser/);
  assert.match(terms, /We never take custody/);
  assert.match(terms, /Anyone can launch here/);
  assert.ok(terms.length > 2_000, `/terms served only ${terms.length} characters of text`);

  const privacy = visible((await get("/privacy")).html);
  assert.match(privacy, /no sign-up, no password/);
  assert.match(privacy, /ark:risk/);
  // 🔴 THE PAGE MUST NAME WHAT THE APP ACTUALLY SETS. It said "We set no
  // cookies of our own" while profiles shipped two, which is the kind of
  // untruth a privacy page exists to not tell. These pin the disclosure to the
  // cookie names in lib/auth/session.ts and lib/profile/x.ts, so deleting the
  // paragraph or renaming a cookie without updating the page fails here.
  assert.match(privacy, /argus_session/);
  assert.match(privacy, /argus_x_link/);
  assert.doesNotMatch(privacy, /set no cookies/);
  assert.ok(privacy.length > 1_500, `/privacy served only ${privacy.length} characters of text`);
});

test("the risk gate exempts the two routes it links to", async (t: TestContext) => {
  if (SKIP) return t.skip(SKIP);

  // The gate is a client-side overlay: it is absent from every server render
  // by design, so HTTP cannot observe whether it would cover /terms. The
  // exemption set is the thing that decides, so the exemption set is what is
  // checked. A consent dialog whose own Terms link opens a blurred, scroll-
  // locked page behind the dialog is a dialog nobody can read before accepting.
  const src = readFileSync(new URL("../components/RiskGate.tsx", import.meta.url), "utf8");
  const open = src.match(/OPEN_ROUTES\s*=\s*new Set\(\[([^\]]*)\]\)/)?.[1] ?? "";
  for (const route of ["/terms", "/privacy"]) {
    assert.ok(
      open.includes(`"${route}"`),
      `RiskGate.OPEN_ROUTES does not exempt ${route}, so the gate covers the ` +
        `document its own checkbox asks the visitor to accept`,
    );
  }
});

/* ------- 4. no stand-in numbers and no leaked JavaScript on any route ------ */

test("no route renders NaN, undefined, Infinity or a $0.00 stand-in", async (t: TestContext) => {
  if (SKIP) return t.skip(SKIP);

  const forbidden: [string, RegExp][] = [
    ["NaN", /\bNaN\b/],
    ["undefined", /\bundefined\b/],
    ["Infinity", /\bInfinity\b/],
    ["[object Object]", /\[object \w+\]/],
    // (?!\d) matters and is not pedantry: "$0.002024" is a real Architects
    // price and contains "$0.00". Without the lookahead this assertion fires
    // on 50 correct rows of /tokens, gets suppressed as noise, and then never
    // catches the one real "$0.00" it exists for.
    ["$0.00 stand-in", /\$0\.00(?!\d)/],
  ];

  for (const path of SWEPT) {
    const v = visible((await get(path)).html);
    for (const [label, re] of forbidden) {
      const hit = v.match(re);
      assert.equal(
        hit,
        null,
        `${path} renders "${label}" to the reader: ` +
          `...${v.slice(Math.max(0, (hit?.index ?? 0) - 70), (hit?.index ?? 0) + 70)}...`,
      );
    }
  }
});

test("no route builds a link or an image URL out of a missing value", async (t: TestContext) => {
  if (SKIP) return t.skip(SKIP);

  // visible() drops attributes with the rest of the tag, and href is where a
  // missing address most often surfaces: /token/undefined answers 200 with
  // "Not an address", which blames the visitor for the site's own gap.
  for (const path of SWEPT) {
    const {html} = await get(path);
    for (const value of urlAttributes(html)) {
      assert.ok(
        !/\b(?:undefined|NaN|Infinity|null)\b|\[object/.test(value),
        `${path} emitted the URL "${value}"`,
      );
    }
  }
});

/* ------------- the indexed-token page, checked by value not shape ---------- */

test("/arc-token renders the index's own numbers, not a rescaled copy", async (t: TestContext) => {
  if (SKIP) return t.skip(SKIP);
  const row = INDEX?.tokens.find((x) => x.symbol === "Architects");
  if (!row) return t.skip("Architects is not in the current index");

  const {status, html} = await get(`/arc-token/${row.address}`);
  const v = visible(html);
  assert.equal(status, 200);

  // Each figure is found by the label printed beside it and compared as a
  // NUMBER against the index integer. Comparing against formatTokenPrice's own
  // output, which is what stood here, passed a 100x error in that formatter.
  for (const [label, value, kind] of [
    ["Price", row.priceUsdc6X18, "price"],
    ["Market cap", row.marketCapUsdc6, "usd"],
    ["Liquidity", row.liquidityUsdc6, "usd"],
  ] as const) {
    const shown = labelledUsd(v, label);
    assert.ok(shown, `/arc-token prints no "${label}" figure for ${row.symbol}`);
    if (kind === "price") assertPrice(shown!, BigInt(value), `${label} on /arc-token`);
    else assertUsd(shown!, BigInt(value), `${label} on /arc-token`);
  }

  assert.ok(
    v.includes(`block ${Number(INDEX!.generatedAtBlock).toLocaleString("en-US")}`),
    "no as-of block beside a market cap",
  );

  // The page must never imply we vouch for a token we merely scanned.
  assert.match(v, /Argus did not launch this token/);
});

test("the rendered price sits where a dollar price sits, not 1e12 away", async (t: TestContext) => {
  if (SKIP) return t.skip(SKIP);
  const row = INDEX?.tokens.find((x) => x.symbol === "Architects");
  if (!row) return t.skip("Architects is not in the current index");

  const v = visible((await get(`/arc-token/${row.address}`)).html);

  // Parsed back OUT of the page, deliberately. Comparing against the index run
  // through lib/arc would still pass if lib/arc itself carried the 1e12 error,
  // and that formatter is exactly what this is defending. The band comes from
  // a figure verified live against the Architects pool: $1 buys 489.37 at
  // $0.002024. Two orders of magnitude of slack either side, which still
  // leaves a 1e12 slip nine orders outside it.
  const printed = v.match(/Price \$([\d,.]+)/)?.[1];
  assert.ok(printed, "/arc-token printed no price at all");
  const price = Number(printed!.replace(/,/g, ""));
  assert.ok(
    price > 0.0001 && price < 0.1,
    `Architects rendered at $${printed}. A price outside $0.0001..$0.1 means the ` +
      `18dp native and 6dp ERC-20 USDC scales were crossed somewhere.`,
  );

  // An independent cross-check on the cap, computed only from numbers the page
  // itself printed: price x supply must be the market cap. 0.002024 x 1e9 is
  // $2.02M, which is what "$2.0M" says. A scale error in either figure alone
  // breaks this even if the band above still passes.
  const cap = v.match(/Market cap \$([\d.]+)([KMBT])/);
  assert.ok(cap, "/arc-token printed no market cap");
  const mult: Record<string, number> = {K: 1e3, M: 1e6, B: 1e9, T: 1e12};
  const capUsd = Number(cap![1]) * mult[cap![2]];
  const supply = Number(BigInt(row.totalSupply) / 10n ** BigInt(row.decimals));
  const ratio = capUsd / (price * supply);
  assert.ok(
    ratio > 0.95 && ratio < 1.05,
    `market cap $${capUsd} is not price $${price} x supply ${supply} ` +
      `(off by ${ratio.toFixed(3)}x)`,
  );
});

/* ------------------------- the launch form's money ------------------------ */

test("/create states the launch terms it commits the operator to", async (t: TestContext) => {
  if (SKIP) return t.skip(SKIP);

  const v = visible((await get("/create")).html);

  // WHAT THIS USED TO ASSERT, and why the removal is recorded here rather than
  // deleted quietly. A "Fixed for every launch" card stated the supply
  // (1,000,000,000), the opening valuation ($2,500), the bond milestone
  // ($69,000), the permanent tax duration, and that the launch takes no USDC
  // seed because the whole supply opens as one position above the opening
  // price. The operator asked for that card removed as noise, which is their
  // call, and this test moved rather than arguing with it.
  //
  // The cost is real and is not hidden by rewriting the assertion: those five
  // facts are now stated NOWHERE in the app - not here, not in /docs, which
  // was checked. So a creator pays gas to launch without the page ever naming
  // the supply they are minting or the valuation they are opening at. If they
  // are put back, /docs is the place, and this test should grow an assertion
  // there rather than here.
  //
  // What survives is the part /create still commits to and still shows: the
  // rates and allocation the creator actually sets, and the immutability
  // notice under them. A blank or a zero in THOSE is a number the operator
  // would discover afterwards, which is what this test was always about.
  for (const fact of ["Buy tax", "Sell tax", "Allocation", "Creator Funds Wallet"]) {
    assert.ok(v.includes(fact), `/create does not state "${fact}"`);
  }
  assert.match(v, /never changeable|cannot be changed|immutable/i);
});

/* -------------------------- the docs and the 404 -------------------------- */

test("/docs explains bonding, the trade-only tax, and the USDC gas token", async (t: TestContext) => {
  if (SKIP) return t.skip(SKIP);

  const v = visible((await get("/docs")).html);

  // 🔴 THIS TEST USED TO ASSERT /bonding curve/i AND /graduate/i, AND BOTH WERE
  // WRONG THE DAY THE HOOKED LINE SHIPPED. There is no curve to fill and
  // nothing migrates: the pool is a single-sided v4 position from block one, and
  // bonding is a flag the hook latches when the price crosses `tickBond`.
  //
  // The `graduate` assertion is the instructive one. It kept PASSING after the
  // rewrite, against the sentence "treating it as a graduation to somewhere else
  // is the most common way to read it wrongly" - a substring match cannot tell a
  // claim from its denial, so the test went green on prose that says the
  // opposite of what the test was written to protect. Assert the mechanism.
  assert.match(v, /bond/i);
  assert.match(v, /migrates nothing|no migration|nothing migrates/i);

  // The change most likely to be carried over wrongly from a v3 Argus token,
  // where the tax was in the token and every transfer paid it.
  assert.match(v, /only to trades/i);
  assert.match(v, /wallet to another is untaxed|transfers are untaxed/i);

  // The single fact most likely to be assumed away by anyone porting code from
  // the potato.fm side of this repo, where the gas token is not the quote
  // token.
  assert.match(v, /on Arc the gas token itself is USDC/i);
});

test("/docs hands integrators the generated bundle", async (t: TestContext) => {
  if (SKIP) return t.skip(SKIP);

  // The bundle is the deliverable for a terminal or an indexer, and a docs page
  // that stops linking it is a silent regression: the prose still reads fine.
  const {html} = await get("/docs");
  const hrefs = urlAttributes(html);
  for (const file of ["/argus-v4.json", "/argus-v4-example.mjs"]) {
    assert.ok(hrefs.includes(file), `/docs does not link ${file}`);
  }

  // And the file has to actually be served, not merely linked. `public/` is
  // static, so a rename that misses the docs page 404s only for the integrator.
  const bundle = await get("/argus-v4.json");
  assert.equal(bundle.status, 200);
  const parsed = JSON.parse(bundle.html);
  // Portal #6's deploy block. It read 19,690,658 through all of Portal #5,
  // whose block is 20,081,606: the bundle and this pin agreed with each other
  // and neither agreed with the Portal.
  assert.equal(parsed.portalDeployBlock, 20_240_260);
  // The trap the bundle exists to close, pinned so a regenerated bundle that
  // loses it fails here rather than in somebody's indexer. Eleven on #6, and
  // the ten-word shape older launches still return is kept beside it.
  assert.equal(parsed.decoding.launchesCurrent.length, 11);
  assert.equal(parsed.decoding.launchesCurrent.at(-1), "address quoteAsset");
  assert.equal(parsed.decoding.launchesByWords["10"].at(-1), "int24 tickBond");
  // v1 readers compare this against an address. A list here reads as "no
  // match" and picks the wrong decoder silently, so it stays a string.
  assert.equal(parsed.decoding.discriminator.answers10On, "0x07a688a001f416cc433c68ff56aa26bc5131cc6e");
  assert.ok(parsed.contracts.ArgusV4TaxHook.abi.some((i: {name?: string}) => i.name === "bonded"));
  // The four v1 contract keys hold the #5 line, which #4 and #5 launches decode
  // with. v2 first renamed them to their #6 names, and a partner still reading
  // a #5 launch lost its ABI. Each pair is kept, and the widths are what differ.
  for (const [v1Key, v6Key] of [
    ["ArgusV4HookedPortal", "ArgusV4Portal6"],
    ["ArgusV4LaunchToken", "ArgusV4LaunchToken6"],
    ["ArgusV4HookedSplitter", "ArgusV4HookedSplitter6"],
    ["ArgusV4RewardTracker", "ArgusV4RewardTracker6"],
  ]) {
    assert.ok(parsed.contracts[v1Key], `the bundle dropped the v1 key contracts.${v1Key}`);
    assert.ok(parsed.contracts[v6Key], `the bundle dropped contracts.${v6Key}`);
  }
  assert.equal(parsed.contracts.ArgusV4HookedPortal.address, "0x07a688a001f416cc433c68ff56aa26bc5131cc6e");
  const launchesWidth = (key: string) =>
    parsed.contracts[key].abi.find((i: {name?: string}) => i.name === "launches").outputs.length;
  assert.equal(launchesWidth("ArgusV4HookedPortal"), 10);
  assert.equal(launchesWidth("ArgusV4Portal6"), 11);
});

test("a path that does not exist 404s and says so", async (t: TestContext) => {
  if (SKIP) return t.skip(SKIP);

  const {status, html} = await get("/no-such-page-at-all-xyz");
  const v = visible(html);
  assert.equal(status, 404);
  assert.match(v, /Nothing here to watch/);
  // The escape routes are the only load-bearing part of a 404.
  const hrefs = urlAttributes(html);
  assert.ok(hrefs.includes("/"), "the 404 offers no way back to the board");
});

/* ---------------- the launch-day page, which nothing else covers ---------- */

test("a real Argus launch renders its own page end to end", async (t: TestContext) => {
  if (SKIP) return t.skip(SKIP);

  // Read-only. ArgusPortal.allTokens is a public array, so index 0 reverts when
  // nothing has launched.
  //
  // EVERY Portal is tried, oldest last, and the first launch found wins. The
  // token this exercises today - ARGUS - sits on the FIRST Portal, which stops
  // being the newest the moment a second one is deployed. Asking only the newest
  // would skip this test on the day the second Portal ships and go on skipping
  // it, reporting green while the one page that renders a real launch went
  // uncovered.
  let launched: string | null = null;
  const client = createPublicClient({chain: arc, transport: http()});
  for (const portal of ARGUS_PORTALS) {
    try {
      launched = await client.readContract({
        address: portal,
        abi: parseAbi(["function allTokens(uint256) view returns (address)"]),
        functionName: "allTokens",
        args: [0n],
      });
      if (launched) break;
    } catch {
      launched = null;
    }
  }

  if (!launched) {
    // Not a failure, and the message is the point: if no Portal in the list has
    // launched anything, the `ok` branch of /token/[address] - the one that
    // renders market cap, taxes, dividends and the fee-claim card, the page the
    // operator will look at on launch day - has never been rendered against a
    // real launch by anything, including this file. This test starts running by
    // itself the moment that changes.
    return t.skip(
      `no Portal in ${ARGUS_PORTALS.join(", ")} reports a launch (or the Arc RPC is ` +
        `unreachable), so the live token page cannot be exercised.`,
    );
  }

  const {status, html} = await get(`/token/${launched}`);
  const v = visible(html);
  assert.equal(status, 200);
  assert.equal(
    tokenPageState(html),
    "ok",
    `/token/${launched} is a real Argus launch but rendered an absent state`,
  );
  // "Bond milestone" is NOT in this list any more, and its removal is the point
  // rather than a casualty. The stat is now rendered only while the milestone is
  // still ahead: "Reached" stops being news the moment it is true, and it was
  // taking a fifth slot in a four-wide grid to say it. A bonded token's page
  // does not mention bonding, deliberately.
  //
  // This test skips today, so nothing here has ever run against a real launch.
  // It arms itself the moment one exists - and the first one that does, ARGUS,
  // is bonded. Asserting the old label would have failed on the very launch
  // this test was written to start guarding.
  // "Supply" is out too, and for a different reason from the bond milestone.
  // Every Argus launch mints the same 1,000,000,000, so the figure was identical
  // on every token page - and once the headline became a market cap rather than
  // a price, the cap already contained it. The burn percentage names its own
  // denominator, so nothing left on the row needs it printed alongside.
  for (const stat of ["Market cap", "Liquidity", "Burned", "Taxes"]) {
    assert.ok(v.includes(stat), `the live token page is missing its "${stat}" stat`);
  }
  // Fee claiming is half of what the operator asked to be sure about, and the
  // card resolves its own locker through the Portal.
  assert.match(v, /fees|Fees/, "no fee section on a live launch page");
  // Whatever it shows, it must not be a stand-in.
  assert.ok(!/\bundefined\b|\bNaN\b/.test(v), "the live token page rendered a missing value");
});
