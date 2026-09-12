#!/usr/bin/env node
/**
 * Every token on Arc, by market cap. We are the indexer.
 *
 *   node tools/arc-tokens.mjs [--out FILE] [--rpc URL] [--full] [--top N]
 *                            [--min-liquidity USD] [--skip-metadata] [--skip-volume]
 *
 * Arc has no token API and GeckoTerminal does not index it, so a "top tokens"
 * list has to be built from chain state. Uniswap's factory emits PoolCreated for
 * every pool ever made, which is the closest thing to a registry that exists:
 * a token nobody has ever made a market for is not a token anyone can buy.
 *
 * The full history is ~16.2M blocks from the factory's deploy at 1,948,019,
 * which is ~1,620 paged requests at Arc's 10,000-block eth_getLogs cap. So the
 * scan is RESUMABLE and INCREMENTAL: the first run is slow, every later run
 * reads only new blocks from a stored cursor. A partial run is not wasted, which
 * matters because the public RPC drops requests under sustained load.
 *
 * Market cap is totalSupply x price, priced off the pool's own sqrtPriceX96.
 * Two things make that less obvious here than elsewhere:
 *
 *   - The quote token is USDC's 6-decimal ERC-20 view at 0x3600, while listed
 *     tokens are almost always 18dp, so every price crosses a 1e12 scale.
 *   - Token ordering is not fixed. 0x3600 sits ~21% up the address space, so
 *     roughly one token in five sorts BELOW it and the price inverts. Getting
 *     this backwards produces a number that looks plausible and is wrong by the
 *     price squared, so both branches are handled and the inverted one is the
 *     branch that gets checked first when a figure looks odd.
 *
 * A market cap is only as real as the liquidity behind it, so depth is carried
 * alongside and a caller can filter on it. A token with a $40M cap and $3 of
 * liquidity is not a $40M token; it is a rounding error with a big number
 * attached, and the output says so rather than ranking it first.
 *
 * Then 24h volume, from Uniswap's Swap event read chain-wide by topic. Depth says
 * what is parked in a pool; volume says whether anyone is trading it, and the two
 * disagree often enough that a list carrying only one of them misleads.
 *
 * Last comes presentation metadata: logo(), tokenURI(), metadataURI(), and the
 * JSON those name - or, for a handful of tokens, return inline - giving each row
 * an image, a description and social links.
 * That pass runs AFTER the liquidity floor, over the ~550 tokens that actually
 * ship rather than all 5,500 priced ones, and it is the only part of this tool
 * that talks to hosts the chain does not control. Everything it touches is
 * deployer-supplied text, so it is written to distrust every value it reads.
 */

import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";

const FACTORY = "0xf0db7b58379503491d857db50ac9ece64c653918";
const FACTORY_DEPLOY_BLOCK = 1_948_019n; // bisected on eth_getCode
const USDC = "0x3600000000000000000000000000000000000000";
const POOL_CREATED = "0x783cca1c0412dd0d695e784568c96da2e9c22ff989357a2e8b1d9b2b4e6b7118";
const MAX_SPAN = 10_000n;
const Q96 = 1n << 96n;

let RPC = process.env.ARC_RPC_URL || "https://rpc.arc-scan.org";

/// Endpoints tried in order, rotating on each retry.
///
/// Measured on this chain: with NO per-request timeout the p50 is 78-88ms and
/// the p95 is about 10 SECONDS, because the failure mode is a STALL rather than
/// an error. A retry-on-error loop never fires against a stall, since the
/// request does eventually succeed, so the run just crawls. Aborting at 2s and
/// retrying on the OTHER endpoint took a measured 6.6 pages/s to 36-56 pages/s.
///
/// Order matters. rpc.arc-scan.org returned 35 of 48 requests bad at concurrency
/// 8 and 39 of 48 at concurrency 16: it cannot take parallel fan-out and is last
/// on purpose. An Infura key in ARC_RPC_URL goes first when present, and its
/// quota exhausting is exactly why the other two must still be here.
/// arc-mainnet-rpc.baracat.meme removed 2026-09-12: 502 to every request, from
/// two networks, repeatedly. Rotating onto a dead host on each retry spends the
/// retry budget without ever asking a node that could answer.
let RPC_POOL = [
  process.env.ARC_RPC_URL,
  "https://rpc.arc-scan.org",
].filter(Boolean);

/// Hard deadline per REQUEST, not per run. See RPC_POOL: this is the whole fix.
const REQUEST_TIMEOUT_MS = 2000;
let rpcId = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/// Retry counters, reported at the end of a run.
///
/// Rate limiting used to be invisible here: the catch-all below swallowed the
/// 429 and retried on a 250/500/1000/2000/4000ms ladder, so a throttled run
/// looked like a slow chain rather than a throttled client. The difference
/// matters - one is fixed by waiting, the other by changing endpoint - and
/// nothing on screen distinguished them. A run that is being throttled should
/// say so.
export const rpcStats = {calls: 0, retries: 0, rateLimited: 0};

async function rpc(method, params, attempt = 0) {
  if (attempt === 0) rpcStats.calls++;
  try {
    // Rotate on every attempt so a stalled or quota-exhausted endpoint is
    // stepped over rather than retried into.
    const url = RPC_POOL[(rpcId + attempt) % RPC_POOL.length];
    const res = await fetch(url, {
      method: "POST",
      headers: {"content-type": "application/json"},
      body: JSON.stringify({jsonrpc: "2.0", id: ++rpcId, method, params}),
      // An abort is retryable and MUST NOT be mistaken for an answer.
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const body = await res.json();
    if (body.error) {
      const err = new Error(`${method}: ${body.error.message}`);
      // -32005 is the JSON-RPC "limit exceeded" code, and the node hands back
      // the wait it actually wants. Honour it instead of guessing a backoff.
      if (body.error.code === -32005 || res.status === 429) {
        // A separate flag, not `retryAfterMs` truthiness. A node that answers
        // "retry after 0 seconds" is still telling us it is throttling, and 0 is
        // falsy: the check below read that as an ordinary error, so the run was
        // throttled, retried five times with NO delay between attempts, and the
        // THROTTLED report at the end stayed silent about all of it. Hosts do
        // send 0 - gateway.pinata.cloud sends `Retry-After: 0`.
        err.rateLimited = true;
        err.retryAfterMs = (body.error.data?.retry_after_seconds ?? 1) * 1000;
      }
      throw err;
    }
    // A response carrying NEITHER result NOR error is not an answer, and it is
    // not a permanent failure either. Arc endpoints return this shape under
    // load. Returning undefined pushes it into the caller, where the per-token
    // try/catch turns a transient blip into a token dropped for the whole run:
    // that is the silent-degradation path that once published 82 tokens over
    // 545. Throwing puts it back on the retry-and-failover path, which is what
    // it actually is.
    if (body.result === undefined) {
      throw new Error(`${method}: response carried neither result nor error`);
    }
    return body.result;
  } catch (e) {
    if (attempt >= 5) throw e;
    rpcStats.retries++;
    if (e.rateLimited) rpcStats.rateLimited++;
    // The node's own figure is a FLOOR, not the whole answer. Sleeping exactly
    // what it asks means sleeping zero when it says zero, which is a busy loop
    // aimed at a node that has just asked for less traffic.
    await sleep(Math.max(e.retryAfterMs ?? 0, 250 * 2 ** attempt));
    return rpc(method, params, attempt + 1);
  }
}

const call = (to, data) => rpc("eth_call", [{to, data}, "latest"]);
const hex = (n) => "0x" + n.toString(16);
const wordAddr = (w) => "0x" + w.slice(-40).toLowerCase();

/// Everything outside printable ASCII. The default filter: names, symbols and
/// URIs are rendered into a page and read by people, and a token whose name is
/// half control codes should land as its printable part rather than as a string
/// that reformats whatever it is printed into.
const NON_PRINTABLE = /[^\x20-\x7e]/g;

/// C0 control characters only, for a string that is about to be JSON.parsed -
/// see parseMetadataUri, which decodes a whole document out of a return value.
/// JSON forbids a raw control character inside a string literal, so stripping
/// these can only repair a document, never break a valid one, while the filter
/// above would quietly delete the accented and emoji characters a description
/// legitimately contains (one of the four inline documents on Arc has one).
const CONTROL_CHARS = /[\x00-\x1f]/g;

function decodeString(ret, strip = NON_PRINTABLE) {
  // Tolerant on purpose: a token with a broken name should still be listed with
  // its address, not drop out of the index.
  try {
    const b = Buffer.from(ret.slice(2), "hex");
    if (b.length === 32) return b.toString("utf8").replace(/\0+$/, ""); // bytes32 name
    const off = Number(BigInt("0x" + b.subarray(0, 32).toString("hex")));
    const len = Number(BigInt("0x" + b.subarray(off, off + 32).toString("hex")));
    return b.subarray(off + 32, off + 32 + len).toString("utf8").replace(strip, "");
  } catch {
    return "";
  }
}

/** sqrt for BigInt. Needed because price is sqrtPriceX96 squared. */
function isqrt(n) {
  if (n < 2n) return n;
  let x = n, y = (x + 1n) / 2n;
  while (y < x) { x = y; y = (x + n / x) / 2n; }
  return x;
}

/**
 * USDC (6dp) per whole token (18dp), scaled by 1e18.
 *
 * price = (sqrtP/2^96)^2 is token1 per token0 in RAW units. Which side is which
 * decides whether we invert, and the 1e18 token unit has to be folded in.
 */
export function usdcPerTokenX18(sqrtP, usdcIsToken0, tokenDecimals) {
  if (sqrtP === 0n) return 0n;
  const unit = 10n ** BigInt(tokenDecimals);
  if (usdcIsToken0) {
    // price = token per USDC-unit; invert to get USDC per token wei, then x unit.
    return (unit * 10n ** 18n * Q96 * Q96) / (sqrtP * sqrtP);
  }
  // price = USDC-units per token wei; scale up to a whole token.
  return (sqrtP * sqrtP * unit * 10n ** 18n) / (Q96 * Q96);
}

// ---------------------------------------------------------------------------
// Multicall3
//
// JSON-RPC batching is disabled on every Arc endpoint tested, so the usual
// "send 200 eth_calls in one array" trick is not available. Multicall3 IS
// deployed at the canonical address, and aggregate3 is the only batching this
// chain offers: one eth_call carrying many, with per-call failure allowed.
// ---------------------------------------------------------------------------

const MULTICALL3 = "0xca11bde05977b3631167028862be2a173976ca11";
const AGGREGATE3 = "0x82ad56cb"; // aggregate3((address,bool,bytes)[]) -> Result{bool,bytes}[]

// All three are NO-ARGUMENT selectors. 0x3c130d90 is `tokenURI()`, NOT ERC-721's
// `tokenURI(uint256)` (0xc87b56dd) - Arc's launchpads put one document on the
// contract itself rather than one per NFT id. Do not "correct" these.
const SEL_LOGO = "0xfb7f21eb";      // logo() -> string, an image URI directly
const SEL_TOKEN_URI = "0x3c130d90"; // tokenURI() -> string, a URL to a JSON doc
const SEL_METADATA_URI = "0x03ee438c"; // metadataURI() -> string, a URL OR a JSON doc

/** Left-pad a hex value (with or without 0x) to one 32-byte ABI word. */
const pad32 = (h) => String(h).replace(/^0x/, "").toLowerCase().padStart(64, "0");

/**
 * ABI-encode aggregate3's `(address target, bool allowFailure, bytes callData)[]`.
 *
 * The layout trips people up because BOTH levels are dynamic: the array is
 * dynamic, and each tuple is dynamic too (it ends in `bytes`). So:
 *
 *   [offset to array = 0x20]
 *   [array length n]
 *   [n tuple offsets, each measured from the first word AFTER the length]
 *   [tuple 0][tuple 1]...
 *
 * and each tuple is [address][bool][offset to bytes = 0x60][len][data padded].
 */
export function encodeAggregate3(calls) {
  const tuples = calls.map(({target, allowFailure, callData}) => {
    const data = String(callData).replace(/^0x/, "");
    const len = data.length / 2;
    return (
      pad32(target) +
      pad32(allowFailure ? "1" : "0") +
      pad32("60") + // the bytes live just past this tuple's three head words
      pad32(len.toString(16)) +
      data.padEnd(Math.ceil(len / 32) * 64, "0")
    );
  });
  let at = tuples.length * 32; // the offset table itself is n words wide
  const heads = tuples.map((t) => {
    const h = pad32(at.toString(16));
    at += t.length / 2;
    return h;
  });
  return AGGREGATE3 + pad32("20") + pad32(tuples.length.toString(16)) + heads.join("") + tuples.join("");
}

/** Decode `Result{bool success, bytes returnData}[]`. */
export function decodeAggregate3(ret) {
  const b = Buffer.from(String(ret).slice(2), "hex");
  const num = (o) => {
    if (o < 0 || o + 32 > b.length) throw new Error("aggregate3: offset out of range");
    return Number(BigInt("0x" + b.subarray(o, o + 32).toString("hex")));
  };
  const base = num(0);
  const n = num(base);
  const out = [];
  for (let i = 0; i < n; i++) {
    // Read each element's own offset instead of striding by a fixed 0x40.
    // Result is a dynamic struct, so contiguity is a convention of the encoder
    // we happen to be talking to, not a rule of the ABI.
    const t = base + 32 + num(base + 32 + i * 32);
    const success = num(t) === 1;
    const d = t + num(t + 32);
    const len = num(d);
    out.push({success, returnData: "0x" + b.subarray(d + 32, d + 32 + len).toString("hex")});
  }
  return out;
}

/// Batch failures, reported by the metadata pass.
///
/// The bisect below recovers what it can, but its terminal case returns "this
/// call did not answer" - which is byte for byte what a plain ERC-20 returns for
/// logo(), and the normal case for two thirds of this index. A batch path broken
/// END TO END therefore reads as "this chain has no token metadata": a wrong
/// selector, a decoder that throws on every response, or a node that has stopped
/// answering eth_call all produce a coverage line that looks like a measurement
/// and is a failure. Only the count separates them, so the count is kept.
export const multicallStats = {bisected: 0, unanswered: 0, lastError: ""};

async function multicallChunk(calls) {
  if (calls.length === 0) return [];
  try {
    const res = decodeAggregate3(await call(MULTICALL3, encodeAggregate3(calls)));
    if (res.length !== calls.length) throw new Error(`aggregate3 returned ${res.length}/${calls.length}`);
    return res;
  } catch (e) {
    multicallStats.lastError = String(e?.message ?? e).slice(0, 120);
    // Bisecting only helps a failure that depends on the SIZE of the chunk, and
    // the gas cap is the one that does. A rate limit does not: `rpc` has already
    // spent six attempts on this call, and splitting it turns one refused request
    // into two, then four. Measured against a node that refuses everything, 16
    // calls cost 180 HTTP requests bisecting and 12 giving up, so over the
    // thousand-odd calls of a real pass this is thousands of extra requests aimed
    // at the endpoint that just asked us to slow down. Give the chunk up and let
    // the count below say so.
    if (e?.rateLimited) {
      multicallStats.unanswered += calls.length;
      return calls.map(() => ({success: false, returnData: "0x"}));
    }
    // A chunk that trips the node's eth_call gas cap must not cost every token in
    // it its metadata, so halve and retry. A single call that still fails is
    // genuinely unanswerable; it is COUNTED rather than quietly dropped, because
    // it is otherwise indistinguishable from a token that has no logo.
    if (calls.length === 1) {
      multicallStats.unanswered++;
      return [{success: false, returnData: "0x"}];
    }
    multicallStats.bisected++;
    const mid = calls.length >> 1;
    return [...(await multicallChunk(calls.slice(0, mid))), ...(await multicallChunk(calls.slice(mid)))];
  }
}

/**
 * Run many view calls through aggregate3, chunked.
 *
 * allowFailure is the caller's choice per call, but for metadata it is always
 * true: most tokens implement neither selector, so a revert is the NORMAL case
 * here. With allowFailure false one plain ERC-20 would fail the whole chunk.
 */
export async function multicall(calls, chunkSize = 150) {
  const out = [];
  for (let i = 0; i < calls.length; i += chunkSize) {
    out.push(...(await multicallChunk(calls.slice(i, i + chunkSize))));
  }
  return out;
}

// ---------------------------------------------------------------------------
// Token metadata: logo(), tokenURI(), metadataURI(), and the JSON they point at.
//
// Coverage is measured, not assumed. Over the 544 shipped tokens: 32 answer
// logo(), 325 answer tokenURI(), and no token answers both, so 357 expose a URI
// at all. 354 end up with an image.
//
// That gap of three is worth keeping straight, because it is the difference
// between two numbers that get used interchangeably and should not be. Answering
// a selector is not having a picture: one tokenURI is the string
// "https://0.0.0.0:8080/api/v1/metadata/...", and a couple of documents fetch
// cleanly and carry no usable `image`. The stderr line counts IMAGES, since an
// image is the thing the page can draw.
//
// metadataURI() is the third source, and it is where the rest of the index is.
// Measured over all 544 shipped rows rather than sampled: 56 answer it, and all
// 56 are rows with NO image today, none of the 354 that already have one. The
// three selectors are in fact EXACTLY disjoint - logo/tokenURI, logo/metadataURI
// and tokenURI/metadataURI all overlap in zero tokens - so the precedence below
// is defined for correctness and nothing currently reaches it.
//
// What those 56 are worth was measured by resolving all 190 imageless rows from
// scratch, twice: 49 then 50 gained an image, 32 then 33 a description, 34 then
// 35 a link set. The one row of spread is a single document whose host answered
// 429 on the first run, which is the same instability META_RETRY_STATUS exists
// for and the reason these are quoted as a range rather than a constant.
//
// So a full regeneration should land near 403 of 544 with an image, leaving
// roughly a QUARTER of the index with none - it will never be all of it, and the
// renderer still needs its monogram fallback.
//
// The 354 above is the artifact on disk, which predates this third source. The
// two figures describe different runs and are not in conflict.
//
// Everything below this line is DEPLOYER-CONTROLLED input: the URIs, the hosts
// they point at, the JSON those hosts return, and every string inside it. A
// hostile or merely dead host must not stall the run, blow up memory, or get a
// `javascript:` URL into someone else's page.
// ---------------------------------------------------------------------------

// Pinata is the gateway this chain's own metadata already names most often: of
// the 324 usable tokenURI documents, 15 sit somewhere other than the dominant
// Railway host, and 13 of those 15 are gateway.pinata.cloud (the other two are
// ipfs.io and thearch.fun). So these CIDs are pinned somewhere Pinata can serve
// them, which a gateway nobody on this chain uses may not be, and an
// unresolvable CID renders exactly like a broken image.
//
// This constant decides the gateway for nearly every logo() token: 31 of the 32
// logo() values are a bare ipfs:// URI naming no gateway at all.
//
// It is also the one host in this set observed answering 429; the other two
// serve too few documents to have been exercised either way. That is an argument
// for backing off (see META_RETRY_STATUS), not for picking a gateway on the
// strength of it being quieter, which would trade a known-good pin for an
// unknown one.
const IPFS_GATEWAY = "https://gateway.pinata.cloud/ipfs/";

// 10s, and the number is measured rather than picked. This was 5s, which sat
// right on top of gateway.pinata.cloud's real latency: timing one CID six times
// gave 4.8s, 5.8s, 6.0s, 6.3s, 4.9s, 4.9s, and a later timing of a served
// response came back at 4.99s. A 5s deadline therefore failed roughly half its
// attempts on that host. The symptom was the worst kind - a token's image
// present in one run and absent in the next, for no reason visible in the diff.
// Only slow and dead hosts pay this, and eight of them are in flight at once.
const META_TIMEOUT_MS = 10_000;
const META_MAX_BYTES = 256 * 1024;
const META_MAX_REDIRECTS = 3;
const META_CONCURRENCY = 8;
const MAX_DESCRIPTION = 400;
const MAX_URI_CHARS = 2048;

// The deadline above was only half of that instability. The other half is that
// gateway.pinata.cloud RATE LIMITS, and a 429 is not "this token has no
// metadata": it hosts 13 of the 324 tokenURI documents, and under sustained
// volume from one IP it answers 429 with `Retry-After: 0` (reproduced - a serial pass
// over those 13 returned 429 thirteen times, while the same 13 fetched cleanly
// once the budget had refilled). Retrying that IMMEDIATELY, which is what a bare
// second attempt does, fails again for the same reason and writes the token off.
// Symptom: coverage measured 341, 347, 354 and 354 across four runs inside
// fifteen minutes (the first over 543 tokens, the other three over 544), and
// every row that moved between them was one of those 13.
//
// So a throttling status gets real time before the next attempt, and whatever is
// still lost at the end is counted. Ordinary failures keep the old policy: one
// quick second try covers a dropped connection, and waiting past that only makes
// a dead host cost more of the run.
const META_RETRY_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);
const META_RETRY_BACKOFF_MS = 2_000;
const META_ATTEMPTS = 3;

/// Documents given up on because the host kept answering 429 or 5xx.
///
/// Reported next to the coverage line. A coverage figure that moves between runs
/// is worth nothing unless the reason is on screen beside it, and this is the
/// reason: it is the difference between "a third of Arc has no logo", which is
/// true and permanent, and "a gateway was busy", which is neither.
export const metaStats = {throttled: 0};

// Loopback, link-local, and the RFC1918 ranges. The real data contains a literal
// "0.0.0.0:8080", so this is not a hypothetical threat model.
//
// The `[^.]*` branch rejects any single-label host ("http://metadata/"). Nothing
// publicly resolvable is single-label: a real host has a dot in it, and so does
// every IPv4 literal. It also catches the empty host, and - deliberately - every
// bracketed IPv6 literal, since a token image served from a raw IPv6 address is
// not a case this index needs to support and allowing it would mean parsing the
// v6 private ranges too.
const PRIVATE_HOST =
  /^(0\.0\.0\.0|\[?::1?\]?|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|169\.254\.\d+\.\d+|[^.]*|.*\.(local|internal|localhost))$/i;

/**
 * A deployer string, only if it is a URL a stranger's browser can safely fetch.
 *
 * This is the trust boundary. A URL written into arc-tokens.json becomes an
 * `href` or a `src` in a page served to someone else, so a request THEY make -
 * which is why an internal host is rejected rather than merely noted, and why
 * link fields go through here too and not only images. A `javascript:` or
 * `data:` external_url is a live payload otherwise.
 *
 * Returns the normalised absolute URL, or null.
 */
export function publicHttpUrl(raw) {
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  if (!s || s.length > MAX_URI_CHARS) return null;
  let u;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  // The literal "0.0.0.0:8080" in this index (token "Jeremy", whose tokenURI is
  // "https://0.0.0.0:8080/api/v1/metadata/...") never reaches the checks below.
  // A URL scheme may not begin with a digit, so `new URL` throws and the catch
  // above is what rejects the bare form. Worth stating because the obvious guess
  // is that it parses as protocol "0.0.0.0:" with pathname "8080", and it does
  // not. The checks here are what catch the same host written as a real URL,
  // which is the form actually in the data: scheme first, then host.
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  // A trailing dot is the root-anchored spelling of the same name. "localhost."
  // resolves exactly where "localhost" does and a browser fetches it, but it is
  // a different STRING, and it slips past BOTH branches of PRIVATE_HOST: it
  // contains a dot so `[^.]*` misses it, and it does not end in "localhost" so
  // the suffix branch misses it too. Strip before testing, and keep the stripped
  // form so the URL that ships is the one the check approved.
  //
  // Only named hosts need this. WHATWG parsing already folds "127.0.0.1." to
  // "127.0.0.1" when it recognises an IPv4 literal, so the numeric ranges above
  // were never exposed; "localhost." and "metadata." were.
  const host = u.hostname.replace(/\.+$/, "");
  if (PRIVATE_HOST.test(host)) return null;
  u.hostname = host;
  // A literal-host check cannot stop a public hostname whose DNS resolves to
  // 10.x. Catching that needs a resolver plus a re-check at connect time, which
  // is more machinery than a static index of token images justifies.
  return u.toString();
}

/**
 * ipfs://CID -> a gateway URL; anything else passes straight to validation.
 *
 * Used for image URLs AND for the tokenURI document URL, which can itself be
 * an ipfs:// value and is fetched by this process.
 */
export function normaliseUri(raw) {
  if (typeof raw !== "string") return null;
  let s = raw.trim();
  if (!s) return null;
  if (/^ipfs:\/\//i.test(s)) {
    // Both ipfs://CID and the ipfs://ipfs/CID form appear in the wild.
    s = IPFS_GATEWAY + s.slice(7).replace(/^ipfs\//i, "").replace(/^\/+/, "");
  }
  return publicHttpUrl(s);
}

/**
 * An image URI, or null. Everything normaliseUri does, plus https.
 *
 * http is rejected HERE and only here, because an image is a SUBRESOURCE. The
 * index is served over https, so a browser blocks an http `<img>` as mixed
 * content and it can never paint; TokenAvatar knows this and drops http on its
 * own. Shipping one anyway would put a URL in the file that nothing renders and
 * add it to the "N tokens have an image" line, which is the one number anyone
 * checks this pass against. The row and the count have to mean the same thing.
 *
 * Links stay http-tolerant on purpose: a link is a navigation, not a
 * subresource, so it is not blocked, and today's data holds exactly one.
 *
 * No image in the current index is http, so this changes nothing yet. It is
 * here because the field is contracted as an https URL and the next launchpad
 * to appear on Arc gets to choose its own scheme.
 */
export function imageUrl(raw) {
  const u = normaliseUri(raw);
  return u && u.startsWith("https:") ? u : null;
}

/** Read a response body with a hard byte ceiling. Returns null if it overruns. */
export async function readCapped(body) {
  const reader = body.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      total += value.length;
      // A hostile host can stream forever, and Content-Length is its claim, not
      // a fact. Stop on bytes actually received.
      if (total > META_MAX_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  }
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * Fetch and parse a metadata document. Any failure is "no metadata", never a
 * thrown error: one dead deployer host must not cost the other 542 tokens.
 *
 * `outcome` is an optional out-parameter, set to {throttled: true} when the host
 * answered with a status that says "ask again later" rather than "there is
 * nothing here". The two are the same null to a caller that does not pass it,
 * which keeps this callable as fetchMetadataDoc(url), but they need very
 * different retries and only the caller can wait.
 */
export async function fetchMetadataDoc(url, outcome = {}) {
  // ONE deadline for the whole chain of hops, not one per hop. Per-hop timeouts
  // multiply, so three redirects would buy a slow host 20 seconds of our run.
  const signal = AbortSignal.timeout(META_TIMEOUT_MS);
  let current = url;
  try {
    for (let hop = 0; hop <= META_MAX_REDIRECTS; hop++) {
      // Redirects are followed BY HAND so every hop's host is re-validated.
      // With redirect:"follow" a public URL could bounce to 127.0.0.1 and the
      // check above would never see it. Node hands back the 3xx with Location
      // readable, unlike a browser's opaque redirect.
      const res = await fetch(current, {
        redirect: "manual",
        signal,
        headers: {accept: "application/json,*/*"},
      });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        if (!loc) return null;
        let next;
        try {
          next = publicHttpUrl(new URL(loc, current).toString()); // Location may be relative
        } catch {
          return null;
        }
        if (!next) return null;
        current = next;
        continue;
      }
      if (!res.ok) {
        if (META_RETRY_STATUS.has(res.status)) outcome.throttled = true;
        return null;
      }
      if (!res.body) return null;
      const text = await readCapped(res.body);
      if (text === null) return null;
      const doc = JSON.parse(text);
      return doc && typeof doc === "object" ? doc : null;
    }
  } catch {
    // Timeout, DNS failure, TLS failure, malformed JSON. All the same outcome.
  }
  return null;
}

/**
 * One document, retried the way the hosts in this index actually fail.
 *
 * A throttling host gets a real wait; anything else gets one quick second try
 * and is then written off. See META_RETRY_STATUS for why the distinction is not
 * cosmetic.
 */
async function fetchDoc(url) {
  for (let attempt = 0; attempt < META_ATTEMPTS; attempt++) {
    const outcome = {};
    const doc = await fetchMetadataDoc(url, outcome);
    if (doc) return doc;
    if (!outcome.throttled) {
      // Dead host, non-JSON body, oversize body, bad redirect. A second attempt
      // covers a dropped connection; a third would only make a dead host cost
      // 30 seconds of the run instead of 20.
      if (attempt >= 1) return null;
      continue;
    }
    if (attempt === META_ATTEMPTS - 1) break;
    // Jittered because all eight workers hit the same gateway and were throttled
    // within a few hundred milliseconds of each other. Backing off in lockstep
    // just spends the refilled budget on one synchronised burst and throttles
    // the lot of them again.
    await sleep(META_RETRY_BACKOFF_MS * 2 ** attempt + Math.random() * 500);
  }
  metaStats.throttled++;
  return null;
}

/** A decoded string return, or null if the call did not really answer. */
function uriFromResult(r) {
  // success:true with empty returnData is a fallback function politely doing
  // nothing, which is not an implementation of these selectors. Proxies do this.
  if (!r?.success || !r.returnData || r.returnData.length <= 2) return null;
  // Too long is REJECTED, not trimmed to fit. Slicing to MAX_URI_CHARS was the
  // obvious reading of "cap it" and it is the wrong one: it also made
  // publicHttpUrl's own `length > MAX_URI_CHARS` guard unreachable, because
  // every string reaching it had already been cut to exactly the limit. A
  // 3,000-character URI then shipped as a valid-looking 2,048-character URL
  // pointing somewhere its deployer never wrote, which this process fetches.
  // A truncated URL is not a shorter URL, it is a different one.
  const s = decodeString(r.returnData).trim();
  return s && s.length <= MAX_URI_CHARS ? s : null;
}

/**
 * A metadataURI() return, which is one of TWO USABLE shapes and both are real on
 * Arc. A third outcome, an empty string, is neither and falls out as null.
 *
 * Most answer with a URL. Some answer with the JSON DOCUMENT ITSELF, inline -
 * CUSP returns about 5,090 characters beginning `{"description":"The platform
 * token of Cusp...`. Which one it is has to be read off the string; there is
 * nothing about the token that predicts it.
 *
 * Counted over all 544 shipped rows: 56 tokens answer metadataURI(), of which 50
 * give a URL, 4 give a document inline (CUSP, BLOP, BANKAI, smoky) and 2 return
 * an empty string.
 *
 * The inline shape is why this cannot go through uriFromResult: that slices to
 * MAX_URI_CHARS, which is 2,048, and a document cut at 2,048 characters is not a
 * shorter document, it is a JSON.parse failure. EVERY one of the four exceeds
 * 2,048 - the shortest is about 3,330 characters and the longest about 9,730 -
 * so the slice would lose all four, not merely the biggest.
 *
 * Returns {doc} for the inline shape, {url} for the fetchable one, or null.
 */
export function parseMetadataUri(r) {
  if (!r?.success || !r.returnData || r.returnData.length <= 2) return null;
  // CONTROL_CHARS, not the default filter: the document goes to JSON.parse and
  // its prose is kept intact. See the constant.
  const s = decodeString(r.returnData, CONTROL_CHARS).trim();
  if (!s) return null;
  if (s.startsWith("{")) {
    // Capped like a fetched document. This is deployer-supplied bytes and
    // JSON.parse will happily build an object out of every one of them.
    //
    // Characters against a BYTE cap, deliberately loose: this string is already
    // whole in memory, bounded by whatever the node was willing to return from
    // eth_call, so the cap is a bound on what gets PARSED rather than on what
    // gets read. Multi-byte prose can therefore be up to 4x META_MAX_BYTES here,
    // which is still a megabyte and still finite.
    if (s.length > META_MAX_BYTES) return null;
    try {
      const doc = JSON.parse(s);
      return doc && typeof doc === "object" ? {doc} : null;
    } catch {
      // Malformed, or truncated by the node's eth_call return limit. It is not a
      // URL either, so there is nothing to fall back to.
      return null;
    }
  }
  // Not sliced: see uriFromResult. An over-long URI is refused, and refusing it
  // here is what lets publicHttpUrl's length guard actually reject one.
  const url = s.length <= MAX_URI_CHARS ? normaliseUri(s) : null;
  return url ? {url} : null;
}

/** Deployer-controlled prose, trimmed to something a card can hold. */
function cleanDescription(raw) {
  if (typeof raw !== "string") return null;
  const s = raw.replace(/\s+/g, " ").trim().slice(0, MAX_DESCRIPTION);
  return s || null;
}

/**
 * Social links, sanitised. Empty strings are the NORM in this data
 * ("external_url":"", "telegram":""), and a present-but-empty object reads
 * downstream as "this token has links", so the field is omitted entirely when
 * nothing survives validation.
 *
 * TWO document shapes are read here. The launchpad behind most tokenURI
 * documents nests socials under `properties` and calls the site `external_url`;
 * the documents metadataURI() leads to put `twitter`, `telegram` and `website` at
 * the top level (and `twitter` is this index's name for what the output calls
 * `x`). Where a document somehow carries both spellings the nested one wins,
 * because it is the shape every row shipped so far was built from and changing
 * those rows is not what adding a source is for.
 */
export function pickLinks(doc) {
  if (!doc || typeof doc !== "object") return null;
  const props = doc.properties && typeof doc.properties === "object" ? doc.properties : {};
  const links = {};
  // publicHttpUrl returns null for a non-string, so `??` walks past the "" and
  // null values that fill these fields without a type check at every step.
  const x = publicHttpUrl(props.x) ?? publicHttpUrl(doc.x) ?? publicHttpUrl(doc.twitter);
  const telegram = publicHttpUrl(props.telegram) ?? publicHttpUrl(doc.telegram);
  const website = publicHttpUrl(doc.external_url) ?? publicHttpUrl(doc.website);
  if (x) links.x = x;
  if (telegram) links.telegram = telegram;
  if (website) links.website = website;
  return Object.keys(links).length ? links : null;
}

/**
 * Attach image/description/links to each row, in place.
 *
 * Three chain reads per token, batched through Multicall3: about 1,630 calls for
 * today's shipped set, which sequentially would be 1,630 round trips on an
 * endpoint that throttles. Measured, the two-selector version landed 1,090 calls
 * in 8 eth_calls and 5 seconds. Then at most one HTTP fetch per token that named
 * a document.
 */
export async function resolveMetadata(rows, log = () => {}) {
  if (rows.length === 0) return {withImage: 0, total: 0};

  // Both counters are module-level and cumulative, because the run is what they
  // describe. The warnings below are about THIS pass though, and are printed
  // against this pass's denominator, so they take a delta. A second call in one
  // process otherwise reports things like "32 of 16 reads went unanswered".
  const mc0 = {...multicallStats};
  const meta0 = {...metaStats};

  const calls = [];
  for (const r of rows) {
    calls.push({target: r.address, allowFailure: true, callData: SEL_LOGO});
    calls.push({target: r.address, allowFailure: true, callData: SEL_TOKEN_URI});
    calls.push({target: r.address, allowFailure: true, callData: SEL_METADATA_URI});
  }
  log(`  reading logo()/tokenURI()/metadataURI() for ${rows.length} tokens (${calls.length} calls via Multicall3)\n`);
  const results = await multicall(calls);
  const unanswered = multicallStats.unanswered - mc0.unanswered;
  if (unanswered > 0) {
    log(
      `  WARNING: ${unanswered} of ${calls.length} chain reads went unanswered ` +
        `after ${multicallStats.bisected - mc0.bisected} chunk retries (${multicallStats.lastError}).\n` +
        `  Coverage below is a floor, not a measurement.\n`
    );
  }

  // PRECEDENCE, and it is the whole of it: logo() for the image, then the
  // tokenURI() document, then the metadataURI() document. logo() first because it
  // is an image URI held on chain, so it needs no fetch and cannot go stale behind
  // a host that changes what it serves. tokenURI() ahead of metadataURI() only
  // because it is the source every shipped row was built from; they are close to
  // disjoint in practice (see the section header), so this ordering decides
  // almost nothing and is written down so it does not have to be rediscovered.
  const queue = [];
  const found = {logo: 0, tokenUri: 0, metadataUri: 0, inline: 0};
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const logo = imageUrl(uriFromResult(results[i * 3]));
    if (logo) { row.image = logo; found.logo++; }
    // Ordered candidates. The first one that yields anything usable wins and the
    // rest are never touched, so a token with one document costs one fetch.
    const sources = [];
    // The tokenURI itself can be ipfs://, and it is fetched by THIS process, so
    // it goes through the same host validation as anything we would render.
    const docUrl = normaliseUri(uriFromResult(results[i * 3 + 1]));
    if (docUrl) { sources.push({url: docUrl}); found.tokenUri++; }
    const meta = parseMetadataUri(results[i * 3 + 2]);
    if (meta) {
      sources.push(meta);
      found.metadataUri++;
      if (meta.doc) found.inline++;
    }
    if (sources.length) queue.push({row, sources});
  }
  log(
    `  usable values: logo() ${found.logo}, tokenURI() ${found.tokenUri}, ` +
      `metadataURI() ${found.metadataUri} (${found.inline} of them a document inline, needing no fetch)\n`
  );

  const toFetch = queue.length;
  log(`  resolving ${toFetch} metadata documents\n`);
  let fetched = 0;
  /**
   * Apply one document to a row. Returns whether ANYTHING usable came out of it,
   * which is what decides whether the next source gets a turn.
   *
   * "The document loaded" is not the same as "the document answered", and the
   * difference is not hypothetical: all four inline documents carry their image
   * as a `data:` URI (webp for three, jpeg for BLOP), which imageUrl rejects and
   * this index does not ship. A token holding one of those AND a tokenURI would
   * lose a perfectly good image to a document that had nothing this pass can use.
   *
   * Falling through on a WHOLLY empty result is a partial guard, not a complete
   * one, and the limit is worth stating rather than discovering: a first document
   * that yields a description but no image still counts as used, so a second
   * document's image is still lost. Closing that would mean iterating every
   * source and merging field by field, and today it buys nothing - measured over
   * all 544 shipped rows, NO token answers two of the three selectors, so no row
   * has a second source to fall through to. Revisit it when one does.
   */
  const applyDoc = (row, doc) => {
    let used = false;
    // logo() wins for the image; see the precedence note above.
    if (!row.image) {
      const img = imageUrl(doc.image);
      if (img) { row.image = img; used = true; }
    }
    const description = cleanDescription(doc.description);
    if (description) { row.description = description; used = true; }
    const links = pickLinks(doc);
    if (links) { row.links = links; used = true; }
    return used;
  };

  await Promise.all(
    Array.from({length: META_CONCURRENCY}, async () => {
      while (queue.length) {
        const {row, sources} = queue.pop();
        for (const source of sources) {
          // An inline document is already here; a URL costs a fetch. Retries live
          // in fetchDoc, and they are not a way to paper over a deadline that is
          // too short: a host reliably slower than the deadline fails every
          // attempt, which is exactly how the 5s value survived a count-based
          // check that looked green twice in a row. Two consecutive passes
          // agreeing is a WEAK test here, because the failures cluster by host
          // and by minute, so both passes tend to agree wrongly. What caught the
          // throttling was comparing runs an hour apart.
          const doc = source.doc ?? (await fetchDoc(source.url));
          if (doc && applyDoc(row, doc)) break;
        }
        if (++fetched % 25 === 0) log(`\r  resolved ${fetched}/${toFetch}`);
      }
    })
  );
  if (toFetch >= 25) log(`\r  resolved ${fetched}/${toFetch}\n`);
  const throttled = metaStats.throttled - meta0.throttled;
  if (throttled > 0) {
    log(
      // Fetches, not tokens: a token can name two documents, so this counts
      // attempts rather than rows and has no denominator to be a fraction of.
      `  WARNING: ${throttled} document fetches given up after ${META_ATTEMPTS} attempts ` +
        `against a host answering 429 or 5xx.\n` +
        `  Those tokens named a document and this run did not get it, so the\n` +
        `  coverage line below is low by up to that many. Re-run before reading it as a\n` +
        `  property of the chain.\n`
    );
  }

  const withImage = rows.filter((r) => r.image).length;
  return {withImage, total: rows.length};
}

async function scanPools(fromBlock, toBlock, onPage, checkpoint) {
  const pools = [];
  for (let s = fromBlock; s <= toBlock; s += MAX_SPAN) {
    const e = s + MAX_SPAN - 1n > toBlock ? toBlock : s + MAX_SPAN - 1n;
    const logs = await rpc("eth_getLogs", [
      {address: FACTORY, topics: [POOL_CREATED], fromBlock: hex(s), toBlock: hex(e)},
    ]);
    for (const lg of logs) {
      const token0 = wordAddr(lg.topics[1]);
      const token1 = wordAddr(lg.topics[2]);
      const fee = parseInt(lg.topics[3], 16);
      // data is (int24 tickSpacing, address pool); the pool is the second word.
      const pool = "0x" + lg.data.slice(2).slice(64).slice(24, 64);
      pools.push({token0, token1, fee, pool, block: parseInt(lg.blockNumber, 16)});
    }
    onPage?.(e, toBlock, pools.length);
    // Checkpoint as we go, not only at the end.
    //
    // The header above claims a partial scan is not wasted. Until this existed
    // that was only true if the run FINISHED: the cursor was written once, after
    // roughly 1,620 requests, so a dropped response at request 1,600 lost
    // everything. A promise a tool makes about itself in its own comment is
    // exactly the kind nobody goes back and checks.
    if (checkpoint && pools.length > 0 && pools.length % 25 === 0) checkpoint(e, pools);
  }
  return pools;
}

// ---------------------------------------------------------------------------
// 24h volume
//
// Liquidity says what is parked in a pool. Volume says whether anyone is trading
// it, and a pool can hold six figures and not trade for a week.
//
// Uniswap v3 emits Swap from the POOL, not the factory, so there is no single
// address to page. The cheap way round that is to query by TOPIC ONLY with no
// address filter: every v3 swap on Arc, over the whole day, in ~18 requests at
// the 10,000-block getLogs cap, and the pools we care about are picked out of the
// result in memory. Measured, that is ~4,500 logs over 275 pools for a day.
// Asking each pool for its own logs is the obvious shape and the wrong one: 5,533
// USDC-quoted pools x 18 windows is close to a hundred thousand requests against
// an endpoint that throttles, to read those same 4,500 logs.
//
// Which side of a swap is USDC comes from PoolCreated, not from a guess. Token
// ordering is not fixed here (see the file header) and taking the wrong side
// gives the trade size in the wrong asset, at 18 decimals, which is a number
// nobody would notice was wrong in a column of dollar figures.
// ---------------------------------------------------------------------------

const SWAP_TOPIC = "0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67";

// 24h at Arc's ~0.506s block time, used only as the starting guess and the
// fallback: the window is re-anchored against real block timestamps below,
// because a field called volume24h has to mean 24 hours even after the chain's
// cadence drifts. Kept as the fallback for the run where a timestamp comes back
// null or goes backwards.
const BLOCKS_PER_DAY = 170_700n;

// A window that fails is halved and retried, but only this far down. See the
// call site: the reasoning is multicallChunk's, with a harder cap.
const MAX_SWAP_BISECT = 3;

// How far back the PRICE SERIES reaches, as a multiple of the volume window.
//
// Volume wants 24h because that is what the column says. A chart does not: only
// about 26 pools chain-wide trade in a given 10,000-block window, so a 24h
// series leaves nearly every token with one point or none, which is not a chart.
// Seven days costs ~120 requests instead of ~18, still about twenty seconds, and
// it is the difference between most active tokens having a line and almost none.
const SERIES_DAYS = 7n;

// Points kept per token. A chart this size cannot show more, and the index is
// committed to the repo, so the cap is about payload as much as legibility.
const MAX_SERIES_POINTS = 60;

/**
 * Thin a series to at most `max`, ACROSS ITS RANGE.
 *
 * Keeping "the last 60" is the obvious version and it is wrong: a token that
 * traded heavily for one hour would render that hour and label it a week, which
 * is a chart lying about its own x-axis rather than one that is merely coarse.
 *
 * The newest point survives exactly, always. It is where the headline price is
 * read from, and a chart whose last point disagrees with the number printed
 * above it reads as broken even when both are right.
 */
/**
 * Collapse a block-ordered point list to ONE POINT PER BLOCK, keeping the last.
 *
 * Timestamps in a shipped series are DERIVED from block height, so two swaps in
 * the same block get the same t to the digit. Any chart needs a strictly
 * increasing x axis, so a duplicate reads as the series going backwards. Up to
 * three swaps share a block on Arc and busy tokens hit it constantly: this is
 * what made NIPS ship a chart that "goes backwards", and 102 of 276 shipped
 * series had it.
 *
 * The LAST point in a block is the right one to keep. A Swap event carries the
 * pool price AFTER the trade, so the last swap in a block is that block's
 * closing price. Keeping the first would publish a price that was superseded
 * inside the same block; averaging would publish a price the pool never printed.
 *
 * Exported, and pure, because it is the whole fix. Testing it through the
 * indexer means testing it through 5,756 tokens and three rate-limited RPCs,
 * which is how a bug like this survives in the first place.
 *
 * `points` must already be ordered by block, and within a block by the order the
 * logs arrived, which is the order the chain executed them.
 */
export function collapseToBlocks(points) {
  const out = [];
  for (const pt of points) {
    if (out.length > 0 && out[out.length - 1].block === pt.block) {
      out[out.length - 1] = pt;
    } else {
      out.push(pt);
    }
  }
  return out;
}

export function thinSeries(points, max = MAX_SERIES_POINTS) {
  if (points.length <= max) return points;
  const out = [];
  const step = (points.length - 1) / (max - 1);
  for (let k = 0; k < max - 1; k++) out.push(points[Math.round(k * step)]);
  out.push(points[points.length - 1]);
  return out;
}


/**
 * sqrtPriceX96 from a Swap's data blob: the pool price immediately AFTER the
 * trade, which is what makes a replay of these logs a real price series rather
 * than a reconstruction.
 *
 * Third word, and UNSIGNED, unlike the two amounts below it. uint160 never fills
 * a 256-bit word, so a two's-complement read would never trip on real data and
 * would be wrong in exactly the way nobody finds.
 */
export function decodeSwapSqrtPrice(data) {
  const b = Buffer.from(String(data).replace(/^0x/, ""), "hex");
  if (b.length < 96) return null;
  return BigInt("0x" + b.subarray(64, 96).toString("hex"));
}


/**
 * amount0 and amount1 from a Swap's data blob, SIGNED.
 *
 * The blob is (int256 amount0, int256 amount1, uint160 sqrtPriceX96,
 * uint128 liquidity, int24 tick); only the first two words are read here.
 *
 * The sign is the whole point. In v3 the two amounts are the two directions of
 * one trade: the side paid IN is positive, the side paid OUT is negative, so the
 * pool's own balance change is what the event describes. Read as unsigned, that
 * negative side comes out around 1.16e77 rather than a few hundred dollars, so
 * this is not a bug that biases a figure, it is one that replaces it. The sign
 * check in resolveVolume24h is what proves this decode on real logs.
 */
export function decodeSwapAmounts(data) {
  const b = Buffer.from(String(data).replace(/^0x/, ""), "hex");
  if (b.length < 64) return null;
  const word = (i) => {
    const v = BigInt("0x" + b.subarray(i * 32, i * 32 + 32).toString("hex"));
    return v >= 1n << 255n ? v - (1n << 256n) : v; // two's complement
  };
  return {amount0: word(0), amount1: word(1)};
}

/** The block 24 hours back, measured off block timestamps rather than assumed. */
async function dayWindow(latest) {
  const timestampAt = async (n) => {
    try {
      const b = await rpc("eth_getBlockByNumber", [hex(n), false]);
      return b?.timestamp ? BigInt(b.timestamp) : null;
    } catch {
      return null;
    }
  };
  const guess = latest > BLOCKS_PER_DAY ? latest - BLOCKS_PER_DAY : 0n;
  const [now, then] = await Promise.all([timestampAt(latest), timestampAt(guess)]);
  let from = guess;
  if (now !== null && then !== null && now > then) {
    // Linear re-anchor from the sampled span. Clamped hard both ways: the point
    // of measuring is a few percent of drift, and a garbage timestamp must not
    // turn an 18-request pass into an 1,800-request one or shrink the window to
    // nothing. Outside the clamp the guess is the better answer.
    const span = ((latest - guess) * 86_400n) / (now - then);
    if (span >= BLOCKS_PER_DAY / 4n && span <= BLOCKS_PER_DAY * 4n) {
      from = latest > span ? latest - span : 0n;
    }
  }
  const start = from === guess ? then : await timestampAt(from);
  // Reported, not just used: "170,700 blocks" is only interpretable next to the
  // hours it actually turned out to be.
  const hours = now !== null && start !== null && now > start ? Number(now - start) / 3600 : null;
  return {from, hours};
}

async function scanSwapWindow(from, to, depth, onLog, stats) {
  try {
    const logs = await rpc("eth_getLogs", [
      {topics: [SWAP_TOPIC], fromBlock: hex(from), toBlock: hex(to)},
    ]);
    for (const lg of logs) onLog(lg);
  } catch (e) {
    // Same rule as multicallChunk: halving helps a failure that depends on the
    // SIZE of the response, and this endpoint answers an oversized eth_getLogs
    // with an HTML error page rather than an error object. It does not help a
    // rate limit, which `rpc` has already spent six attempts on.
    //
    // The depth cap matters far more here than it does there. multicallChunk
    // bisects 150 calls down to one; a 10,000-block window bisected to single
    // blocks would be 10,000 requests aimed at a node that just failed. Three
    // levels is at most 15 eth_getLogs CALLS for a window that never answers.
    //
    // Calls, not HTTP requests, and the two differ by up to six here: `rpc`
    // spends six attempts inside each one before it throws, though only a call
    // that fails every attempt costs all six. So a window that never
    // answers costs up to 90 requests and around two minutes of backoff, which
    // is the figure to compare against multicallChunk's 180 above - that comment
    // counts HTTP requests, and the file should not measure the same thing two
    // ways. It stays bounded either way; it is not free.
    if (e?.rateLimited || depth >= MAX_SWAP_BISECT || from >= to) {
      stats.blocksMissed += to - from + 1n;
      stats.lastError = String(e?.message ?? e).slice(0, 120);
      return;
    }
    const mid = from + (to - from) / 2n;
    await scanSwapWindow(from, mid, depth + 1, onLog, stats);
    await scanSwapWindow(mid + 1n, to, depth + 1, onLog, stats);
  }
}

/**
 * Attach volume24hUsdc6 to each row, in place. Returns what stderr has to say.
 *
 * `pools` is every PoolCreated record, and every USDC-quoted one is used, not
 * just the pool each token was priced from: a token trading across two fee tiers
 * traded on both, while `row.pool` names only the deepest.
 *
 * "0" on a row is a measurement - that token's pools emitted no Swap in the
 * window - and most rows carry it. The field being ABSENT means the pass did not
 * run at all. A consumer must not read those as the same thing.
 */
export async function resolveVolume24h(pools, rows, latest, log = () => {}) {
  const {from, hours} = await dayWindow(latest);

  // Pool -> which side is USDC, and pool -> the other token. Both come straight
  // off PoolCreated. The pricing pass derives the same fact the other way, as
  // BigInt(USDC) < BigInt(token), and the two agree for all 5,533 USDC-quoted
  // pools on Arc today - but the log is what the factory actually recorded and it
  // needs no assumption about how the factory orders a pair.
  const usdcIsToken0 = new Map();
  const poolToken = new Map();
  for (const p of pools) {
    if (p.token0 !== USDC && p.token1 !== USDC) continue; // unpriceable, so no dollar volume
    const pool = p.pool.toLowerCase();
    usdcIsToken0.set(pool, p.token0 === USDC);
    poolToken.set(pool, p.token0 === USDC ? p.token1 : p.token0);
  }

  const windows = Number((latest - from) / MAX_SPAN) + 1;
  log(`  scanning Swap ${from}..${latest} (${windows} request${windows === 1 ? "" : "s"})\n`);

  // The series reaches further back than the volume window and both come from
  // ONE pass: scanning twice would double ~120 requests to read the same logs.
  // Volume sums only from `from` forward; every log in the wider range gives a
  // price point.
  const seriesSpan = (latest - from) * SERIES_DAYS;
  const seriesFrom = seriesSpan < latest ? latest - seriesSpan : 0n;
  const pointsByPool = new Map(); // pool -> [{block, sqrtP}] in log order

  const perPool = new Map(); // pool -> USDC volume, 6dp
  const swapped = new Set(); // every pool that emitted a Swap, known to us or not
  // `logs` is every Swap on the chain; `decoded` is the subset that belonged to a
  // pool we know, which is the only subset signViolations can be a fraction of.
  const stats = {logs: 0, decoded: 0, blocksMissed: 0n, signViolations: 0, lastError: ""};

  const onLog = (lg) => {
    stats.logs++;
    const pool = String(lg.address).toLowerCase();
    swapped.add(pool);
    const side = usdcIsToken0.get(pool);
    // Not one of ours: a token/token pair, or a v3 fork sharing the event
    // signature. Counted below, because a pool set that matches NOTHING is a
    // matching bug and reads exactly like a quiet chain otherwise.
    if (side === undefined) return;
    const a = decodeSwapAmounts(lg.data);
    if (!a) return;
    stats.decoded++;
    // One side in, one side out. A zero side is legal (rounding), two same-signed
    // sides are not, and are what an unsigned decode produces every single time.
    if ((a.amount0 > 0n && a.amount1 > 0n) || (a.amount0 < 0n && a.amount1 < 0n)) stats.signViolations++;

    // sqrtPriceX96 is the third word of the same blob: the pool price
    // immediately AFTER this trade. Replaying it is the only real price
    // history available on Arc, there being no indexer and no GeckoTerminal
    // coverage. Verified on a live pool: the last Swap's sqrtPriceX96 equals
    // that pool's current slot0 exactly.
    const sqrtP = decodeSwapSqrtPrice(lg.data);
    if (sqrtP !== null && sqrtP > 0n) {
      let pts = pointsByPool.get(pool);
      if (!pts) pointsByPool.set(pool, (pts = []));
      pts.push({block: BigInt(lg.blockNumber), sqrtP});
    }

    // Volume stays 24h even though the scan is wider. Summing the whole
    // range here would quietly turn volume24h into volume7d.
    if (BigInt(lg.blockNumber) < from) return;
    const usdc = side ? a.amount0 : a.amount1;
    perPool.set(pool, (perPool.get(pool) ?? 0n) + (usdc < 0n ? -usdc : usdc));
  };

  for (let s = seriesFrom; s <= latest; s += MAX_SPAN) {
    const e = s + MAX_SPAN - 1n > latest ? latest : s + MAX_SPAN - 1n;
    await scanSwapWindow(s, e, 0, onLog, stats);
  }

  const byToken = new Map();
  for (const [pool, vol] of perPool) {
    const token = poolToken.get(pool);
    byToken.set(token, (byToken.get(token) ?? 0n) + vol);
  }

  let traded = 0;
  let charted = 0;
  // Tokens whose price line was stitched from more than one pool. See below.
  let multiPoolSeries = 0;
  // One clock reading for the whole pass, so every series on this run shares
  // an anchor and two tokens cannot disagree about when 'now' was.
  const nowSec = Math.floor(Date.now() / 1000);
  const secPerBlock = (hours * 3600) / Number(latest - from + 1n);
  for (const r of rows) {
    const v = byToken.get(r.address) ?? 0n;
    r.volume24hUsdc6 = v.toString();

    // One price line per token, from every pool it trades in, ordered by
    // block. Three swaps can share a block, so log arrival order breaks the
    // tie: it is the order the chain actually executed them in.
    const raw = [];
    let contributingPools = 0;
    for (const [pool, pts] of pointsByPool) {
      if (poolToken.get(pool) !== r.address) continue;
      const side = usdcIsToken0.get(pool);
      contributingPools++;
      for (const pt of pts) {
        raw.push({
          block: pt.block,
          price: usdcPerTokenX18(pt.sqrtP, side, r.decimals),
        });
      }
    }
    // Counted, not assumed. The series merges every pool the token trades in,
    // so for a token with two live pools at different prices the line is two
    // markets interleaved by block, and the headline adopted below could come
    // from the shallower one while `pool` and `liquidityUsdc6` describe the
    // deeper. Restricting the series to the priced pool is the obvious guard
    // and is worse: it deletes the chart of any token whose deepest pool is
    // quiet while a smaller one trades.
    //
    // On Arc today this is theoretical - 5,749 pools across 5,691 priced
    // tokens, and of the 26 rows this fix moved, 25 had exactly one live USDC
    // pool and the 26th held $0 in two of its three. So it is measured each
    // run instead of guarded against: if the number below stops being ~0, the
    // merge has become a real distortion and this decision needs revisiting.
    if (contributingPools > 1) multiPoolSeries++;
    raw.sort((x, y) => (x.block < y.block ? -1 : x.block > y.block ? 1 : 0));

    // ONE POINT PER BLOCK. See collapseToBlocks.
    const collapsed = collapseToBlocks(raw);
    raw.length = 0;
    raw.push(...collapsed);

    // A single point is not a chart, and shipping one invites a consumer to
    // draw a flat line that asserts a stability nothing measured. Two is the
    // floor for a line to mean anything.
    if (raw.length >= 2) {
      // Timestamps are DERIVED from block height at the window's measured
      // cadence, not fetched: a timestamp per point would be thousands of
      // calls. So the x-axis is approximate and drifts if block time varies.
      // The prices are exact; only their spacing is inferred.
      r.priceSeries = thinSeries(raw).map((pt) => ({
        t: nowSec - Number(latest - pt.block) * secPerBlock,
        p: pt.price.toString(),
      }));
      charted++;

      // ADOPT THE LAST POINT AS THE HEADLINE PRICE.
      //
      // Both numbers describe the same pool, but they are read at different
      // moments: priceUsdc6X18 came from a slot0() call in the pricing pass,
      // which finishes BEFORE this one starts, while the last point is the
      // last swap at or before `latest`. A pool price moves only on swaps, so
      // the last swap in the window is always at least as fresh as that
      // earlier read, and strictly fresher whenever the token traded between.
      //
      // Left alone the two disagree, and visibly: on the 18,317,752 index, 26
      // of 276 charted rows ended somewhere other than their own headline,
      // the worst by 23.5% (SLJ, whose slot0 was read before a swap at block
      // 18,313,995 took it from 148.22 to 113.39). A chart ending 23% away
      // from the number printed above it reads as broken even though, at the
      // moment each was taken, both were right.
      //
      // Checked before writing this rather than assumed: 25 of those 26 have
      // exactly one live USDC pool, and the 26th holds $0 in two of its three.
      // So the skew is entirely timing. Restricting the series to the priced
      // pool was the other candidate fix and was dropped: it buys nothing here
      // (this assignment is what makes the two agree) and it would DELETE the
      // chart of any token whose deepest pool is quiet while a smaller one
      // trades, which is a worse answer than a coarse line.
      //
      // Assigning rather than re-reading is deliberate. It costs no RPC call,
      // and it makes the agreement structural: there is one price now, not two
      // that have to be kept in step.
      r.priceUsdc6X18 = raw[raw.length - 1].price.toString();
      // The cap is priced off that same number or it contradicts it in turn.
      r.marketCapUsdc6 = (
        (BigInt(r.totalSupply) * raw[raw.length - 1].price) /
        10n ** BigInt(r.decimals) /
        10n ** 18n
      ).toString();
    }
    if (v > 0n) traded++;
  }

  let matched = 0;
  for (const pool of swapped) if (usdcIsToken0.has(pool)) matched++;

  if (stats.signViolations > 0) {
    log(
      `  WARNING: ${stats.signViolations} of ${stats.decoded} decoded swaps had both amounts the same sign.\n` +
        `  A v3 swap pays one side in and one out, so this means the int256 decode is wrong\n` +
        `  and every figure below is nonsense. Do not publish this run.\n`
    );
  }
  if (stats.blocksMissed > 0n) {
    log(
      `  WARNING: ${stats.blocksMissed} of ${latest - from + 1n} blocks went unread ` +
        `(${stats.lastError}).\n  Volume below is a floor, not a measurement.\n`
    );
  }

  return {
    traded,
    charted,
    multiPoolSeries,
    total: rows.length,
    fromBlock: from,
    blocks: latest - from + 1n,
    hours,
    logs: stats.logs,
    decoded: stats.decoded,
    poolsWithSwaps: swapped.size,
    matched,
    unmatched: swapped.size - matched,
    signViolations: stats.signViolations,
    blocksMissed: stats.blocksMissed,
  };
}

async function main() {
  const args = process.argv.slice(2);
  const flag = (n, d) => { const i = args.indexOf(n); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
  if (args.includes("--rpc")) {
    // An explicit --rpc means "use exactly this one", so it replaces the pool
    // rather than joining it. Silently failing over to a public endpoint after
    // the operator named one is how a run gets throttled without anyone knowing.
    RPC = flag("--rpc", RPC);
    RPC_POOL = [RPC];
  }
  const outPath = flag("--out", "arc-tokens.json");
  const statePath = outPath.replace(/\.json$/, "") + ".cursor.json";
  const topN = Number(flag("--top", "0"));
  // The metadata pass is the only part of this tool that fetches from hosts the
  // chain does not control. --skip-metadata is the switch for when those hosts
  // are down, or when a run only needs prices.
  const skipMetadata = args.includes("--skip-metadata");
  // --skip-volume drops the ~18 log requests at the end. Its real use is the
  // mirror of the above: exercising the metadata pass without waiting on them.
  const skipVolume = args.includes("--skip-volume");

  const latest = BigInt(await rpc("eth_blockNumber", []));
  const isFull = args.includes("--full");
  let prev = {cursor: null, pools: []};
  if (!isFull && fs.existsSync(statePath)) {
    prev = JSON.parse(fs.readFileSync(statePath, "utf8"));
  }

  // A --full rescan must not be able to destroy a complete index. It starts from
  // block zero with an empty pool list, so its early checkpoints hold FEWER pools
  // than the file already on disk - writing those straight to `statePath` throws
  // away a finished scan the moment a rerun reaches its first checkpoint, and the
  // damage is silent because the file still looks well-formed. So a full rescan
  // checkpoints to a sibling and only takes over the real path once it has run to
  // completion. An interrupted --full then costs its own progress and nothing else.
  const checkpointPath = isFull ? statePath + ".partial" : statePath;
  const from = prev.cursor ? BigInt(prev.cursor) + 1n : FACTORY_DEPLOY_BLOCK;

  const pages = Number((latest - from) / MAX_SPAN) + 1;
  process.stderr.write(`scanning PoolCreated ${from}..${latest} (${pages} request${pages === 1 ? "" : "s"})\n`);

  let fresh = [];
  let completed = false;
  try {
    fresh = await scanPools(
      from,
      latest,
      (e, to, n) => {
        if (pages > 5) process.stderr.write(`\r  ${e}/${to}  ${prev.pools.length + n} pools`);
      },
      (upTo, sofar) => {
        fs.writeFileSync(checkpointPath, JSON.stringify({cursor: String(upTo), pools: [...prev.pools, ...sofar]}));
      }
    );
    if (pages > 5) process.stderr.write("\n");
    completed = true;
  } catch (err) {
    // Persist what we got. A partial scan that can be resumed beats losing 1,600
    // requests of progress to one dropped response.
    process.stderr.write(`\n  scan interrupted: ${String(err.message).slice(0, 90)}\n`);
    process.stderr.write(`  keeping ${prev.pools.length} known pools; re-run to continue\n`);
  }

  const allPools = [...prev.pools, ...fresh];

  // Only a scan that reached `latest` may claim `latest`. Writing the cursor
  // unconditionally is what this used to do, and it made the line above a lie:
  // the message said "re-run to continue" while the file it wrote said the range
  // was already covered, so the rerun skipped the blocks the failure had just
  // eaten. The last checkpoint is the honest cursor after an interruption, and
  // it is already on disk - leave it alone rather than stamping it complete.
  if (completed) {
    fs.writeFileSync(statePath, JSON.stringify({cursor: String(latest), pools: allPools}));
    if (isFull && fs.existsSync(checkpointPath)) fs.unlinkSync(checkpointPath);
  }
  process.stderr.write(`  ${allPools.length} pools known${completed ? "" : " (partial)"}\n`);

  // Only USDC-quoted pools give a market cap in dollars. A token/token pool is a
  // real market but cannot be priced without a path to the quote, and inventing
  // one would produce confident nonsense.
  const quoted = allPools.filter((p) => p.token0 === USDC || p.token1 === USDC);
  process.stderr.write(`  ${quoted.length} quoted against USDC\n`);

  // One token can have several pools across fee tiers. Price from the deepest,
  // because a 1-wei pool at an absurd price would otherwise set the market cap.
  const byToken = new Map();
  for (const p of quoted) {
    const token = p.token0 === USDC ? p.token1 : p.token0;
    if (!byToken.has(token)) byToken.set(token, []);
    byToken.get(token).push(p);
  }

  process.stderr.write(`  pricing ${byToken.size} tokens\n`);
  let rows = [];
  let done = 0;

  // Priced with a bounded worker pool rather than one token at a time. Each token
  // costs four metadata reads plus three per pool, so a serial pass over several
  // thousand tokens is tens of thousands of sequential round trips and runs for
  // most of an hour. The tokens are independent, so the only reason it was serial
  // was that a `for` loop is the shortest thing to write.
  //
  // The cap is the point. Unbounded `Promise.all` over every token would open
  // thousands of concurrent requests and get the whole run rate-limited - which
  // has already cost this project a debugging session once, when a background
  // scan of mine throttled both RPCs and surfaced as five phantom test failures.
  const PRICE_CONCURRENCY = 8;
  const queue = [...byToken.entries()];

  const priceOne = async ([token, pools]) => {
    try {
      const [nameR, symR, decR, supR] = await Promise.all([
        call(token, "0x06fdde03"), call(token, "0x95d89b41"),
        call(token, "0x313ce567"), call(token, "0x18160ddd"),
      ]);
      const decimals = Number(BigInt(decR));
      const supply = BigInt(supR);

      let best = null;
      for (const p of pools) {
        // `pool.liquidity()` used to be fetched here into a `liquidity` field
        // that nothing ever read - the depth ranking and the reported figure
        // both come from `depth` below. It cost one RPC call per pool on a
        // rate-limited endpoint, several thousand times per run.
        const [slot0, usdcBal] = await Promise.all([
          call(p.pool, "0x3850c7bd"),
          call(USDC, "0x70a08231" + p.pool.slice(2).padStart(64, "0")),
        ]);
        const sqrtP = BigInt("0x" + slot0.slice(2, 66));
        const depth = BigInt(usdcBal); // 6dp USDC actually sitting in the pool
        if (!best || depth > best.depth) {
          best = {pool: p.pool, fee: p.fee, sqrtP, depth, block: p.block};
        }
      }
      if (!best || best.sqrtP === 0n) return;

      const usdcIsToken0 = BigInt(USDC) < BigInt(token);
      const priceX18 = usdcPerTokenX18(best.sqrtP, usdcIsToken0, decimals);
      const capUsdc6 = (supply * priceX18) / (10n ** BigInt(decimals)) / 10n ** 18n;

      rows.push({
        address: token,
        name: decodeString(nameR),
        symbol: decodeString(symR),
        decimals,
        totalSupply: supply.toString(),
        priceUsdc6X18: priceX18.toString(),
        marketCapUsdc6: capUsdc6.toString(),
        liquidityUsdc6: best.depth.toString(),
        pool: best.pool,
        fee: best.fee,
        // The token's FIRST pool, not the deepest one. `best` is chosen by depth
        // and its block is whenever that particular fee tier happened to be
        // created, which for a token whose deepest pool is a later tier is not
        // when the token appeared. The UI sorts "Newest" on this field, so the
        // two must not be confused.
        createdBlock: Math.min(...pools.map((p) => p.block)),
      });
    } catch {
      // A token that will not answer ERC-20 reads is not listable. Skip quietly;
      // one bad token must not abort an index of hundreds.
    }
    if (++done % 25 === 0) process.stderr.write(`\r  priced ${done}/${byToken.size}`);
  };

  await Promise.all(
    Array.from({length: PRICE_CONCURRENCY}, async () => {
      while (queue.length) await priceOne(queue.pop());
    })
  );
  process.stderr.write(`\r  priced ${done}/${byToken.size}, ${rows.length} listable\n`);

  // Market cap from a pool with nothing in it is a fabricated number, and
  // sorting descending puts the fabrications on top - the only rows anyone
  // reads. This is not hypothetical: the first full run of this index led with
  // PLT at a market cap of $768049679.7 BILLION, priced off a pool holding
  // $1.64, and the next four rows were the same thing.
  //
  // The floor is measured, not guessed. Across 5,520 priced tokens the depth
  // distribution is 985 with an empty pool, 2,045 under $1, 1,536 between $1
  // and $10 - and every fabricated cap sat below $10. $100 is a step further
  // out, and it is where the ordering stops contradicting itself: at $10 two
  // tokens holding $20 and $45 outranked tokens with a thousand times the real
  // liquidity, purely because nothing had moved their tick.
  //
  // Excluded rows are counted, not hidden. `totalPriced` keeps the honest
  // denominator so the page can say what fraction of the chain it is showing.
  const minLiquidityUsdc6 = BigInt(flag("--min-liquidity", "100")) * 1_000_000n;
  const totalPriced = rows.length;
  rows = rows.filter((r) => BigInt(r.liquidityUsdc6) >= minLiquidityUsdc6);
  process.stderr.write(
    `  ${rows.length} of ${totalPriced} clear the $${minLiquidityUsdc6 / 1_000_000n} liquidity floor\n`
  );

  // Named because it runs TWICE: here, so --top N takes the largest rows, and
  // again after the volume pass, which rewrites the field this orders by.
  const byMarketCap = (a, b) => {
    const d = BigInt(b.marketCapUsdc6) - BigInt(a.marketCapUsdc6);
    return d > 0n ? 1 : d < 0n ? -1 : 0;
  };
  rows.sort(byMarketCap);

  // `--top N` is applied HERE rather than at write time, so the metadata pass
  // below only resolves rows that actually ship. It also makes `--top 5` a cheap
  // way to exercise the metadata path. A production run passes no --top, so this
  // changes nothing there.
  const shipped = topN > 0 ? rows.slice(0, topN) : rows;

  // Volume before metadata: this is chain data and cheap, and putting it behind a
  // pass that waits on a dozen third-party hosts would mean a bad afternoon at
  // gateway.pinata.cloud delaying a figure that has nothing to do with it.
  let volume = null;
  if (skipVolume) {
    process.stderr.write("  volume: skipped (--skip-volume)\n");
  } else {
    volume = await resolveVolume24h(quoted, shipped, latest, (s) => process.stderr.write(s));
    // RE-SORT. resolveVolume24h adopts each token’s newest traded price as its
    // headline and reprices marketCapUsdc6 from it, so the ordering computed above
    // is stale for every token that traded during the pass. Ten rows shipped out
    // of order before this line existed, and the only thing that caught it was an
    // assertion on the committed file: nothing in the run itself noticed, because
    // every individual figure was correct and only their ORDER was wrong.
    shipped.sort(byMarketCap);
    const span = volume.hours === null ? `${volume.blocks} blocks` : `${volume.blocks} blocks (${volume.hours.toFixed(1)}h)`;
    process.stderr.write(`  volume: ${volume.traded} of ${volume.total} tokens traded in the last ${span}\n`);
    process.stderr.write(
      `  charted: ${volume.charted} of ${volume.total} tokens have 2+ price points over ` +
        `${SERIES_DAYS} days
`
    );
    // Printed every run, including when it is zero, because that is the point:
    // it is the standing check that a price line describes ONE market. A run
    // where this climbs is a run where the headline price and the chart may be
    // quoting different pools.
    process.stderr.write(
      `  stitched: ${volume.multiPoolSeries} of ${volume.charted} price lines came from more than one pool
`
    );
    // The second line is the check on the first. A matching bug - a case
    // mismatch, a bad slice of PoolCreated's data - produces zero traded tokens,
    // and so does a quiet day; only `unmatched` separates them, and neither
    // number means anything alone.
    //
    // A handful unmatched is the normal reading: token/token pairs, and v3 forks
    // sharing the event signature. Measured at 270 matched and 4 unmatched over a
    // full day. It climbs when the PoolCreated scan above was interrupted, since
    // the pool set then stops short of the blocks this window covers, which is
    // the one case where a low volume figure is the tool's fault rather than the
    // chain's. All of them unmatched means the two are not lining up at all.
    process.stderr.write(
      `          ${volume.logs} swaps across ${volume.poolsWithSwaps} pools, ` +
        `${volume.matched} of them USDC pools we price, ${volume.unmatched} unknown to us\n`
    );
  }

  if (skipMetadata) {
    process.stderr.write("  metadata: skipped (--skip-metadata)\n");
  } else {
    const {withImage, total} = await resolveMetadata(shipped, (s) => process.stderr.write(s));
    process.stderr.write(`  metadata: ${withImage}/${total} tokens have an image\n`);
  }

  // Reported after the metadata pass, not before it: those multicalls are RPC
  // traffic too, and a report printed above them would leave the run's last few
  // hundred calls out of the percentage. The comment on `rpcStats` promises that
  // a throttled run says so, which has to mean the whole run.
  if (rpcStats.rateLimited > 0) {
    const pct = ((rpcStats.rateLimited / Math.max(1, rpcStats.calls)) * 100).toFixed(1);
    process.stderr.write(
      `  THROTTLED: ${rpcStats.rateLimited} of ${rpcStats.calls} calls rate-limited (${pct}%).\n` +
        `  This run was slow because of the endpoint, not the chain. Try --rpc with another node.\n`
    );
  }

  const out = {
    chainId: 5042,
    generatedAtBlock: String(latest),
    // Wall-clock too, not just a block height. A reader cannot tell whether
    // block 18,170,684 was an hour ago or last week, and this artifact only
    // changes when someone regenerates it - so its age has to be legible on the
    // page rather than inferred.
    generatedAt: new Date().toISOString(),
    poolsScanned: allPools.length,
    totalPriced,
    minLiquidityUsdc6: minLiquidityUsdc6.toString(),
    // Present only when the pass ran, and it carries the window it measured
    // rather than the one it aimed at. A page labelling a column "24h" should be
    // able to check that claim instead of trusting the field name; `hours` is
    // null when the node would not give up a block timestamp.
    ...(volume
      ? {
          volume24h: {
            fromBlock: String(volume.fromBlock),
            toBlock: String(latest),
            hours: volume.hours === null ? null : Number(volume.hours.toFixed(2)),
            tokensTraded: volume.traded,
          },
        }
      : {}),
    tokens: shipped,
  };
  // DO NOT OVERWRITE A GOOD INDEX WITH A DEGRADED ONE.
  //
  // This is not hypothetical. A run on 2026-08-30 priced all 5,710 tokens and
  // published 82, because the RPC was being rate limited by another job and
  // most pool reads failed. Every individual failure was caught and skipped
  // exactly as designed, and the aggregate was a catastrophe: an index missing
  // 85% of its tokens, written straight over a good one, reported as success.
  //
  // The per-token try/catch is right and stays. What was missing is anyone
  // asking whether the TOTAL still made sense. A run that lists far fewer
  // tokens than the file it is about to replace has almost certainly degraded
  // rather than discovered that the chain shrank, so it refuses and says so.
  // --force is the escape hatch for the day a chain really does lose tokens.
  if (fs.existsSync(outPath) && !args.includes("--force")) {
    try {
      const prev = JSON.parse(fs.readFileSync(outPath, "utf8"));
      const had = Array.isArray(prev.tokens) ? prev.tokens.length : 0;
      if (had > 20 && rows.length < had * 0.6) {
        process.stderr.write(
          `
  REFUSING TO WRITE. This run lists ${rows.length} tokens; ${outPath} already holds ${had}.
` +
            `  Losing ${Math.round((1 - rows.length / had) * 100)}% of the index in one run means the reads failed,
` +
            `  not that the chain changed. The existing file is untouched.
` +
            `  Most likely cause: rate limiting. Set ARC_RPC_URL to a private endpoint and re-run.
` +
            `  If the drop is real, re-run with --force.

`
        );
        process.exitCode = 1;
        return;
      }
    } catch {
      // An unreadable previous file is not a reason to block a good run.
    }
  }
  if (volume && volume.blocksMissed > 0n) {
    // Volume and the price series are built from those blocks, so a gap here
    // means both are floors rather than measurements. Already warned about
    // above; repeated at the write because that is where it gets published.
    process.stderr.write(
      `  NOTE: writing anyway, but ${volume.blocksMissed} blocks went unread, so volume24h
` +
        `  and priceSeries are incomplete for this run.
`
    );
  }
  fs.writeFileSync(outPath, JSON.stringify(out, null, 2));
  // The count of what was WRITTEN. This used to print `rows.length`, which under
  // `--top 5` claimed 543 tokens for a file holding five.
  process.stderr.write(`\nwrote ${outPath}: ${shipped.length} tokens\n\n`);

  const fmt = (u6) => {
    const n = Number(BigInt(u6)) / 1e6;
    if (n >= 1e9) return `$${(n / 1e9).toFixed(1)}B`;
    if (n >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
    if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
    return `$${n.toFixed(2)}`;
  };
  // Volume is in the table because it is the cheapest check on the whole pass: a
  // column of dollar figures with one 1e20 in it is a wrong-side or unsigned
  // decode, visible at a glance and invisible in the JSON.
  console.log("  " + "symbol".padEnd(14) + "market cap".padStart(12) + "liquidity".padStart(13) +
    "24h vol".padStart(13) + "  token");
  console.log("  " + "-".repeat(97));
  for (const r of shipped.slice(0, 25)) {
    console.log("  " + (r.symbol || "?").slice(0, 13).padEnd(14) +
      fmt(r.marketCapUsdc6).padStart(12) + fmt(r.liquidityUsdc6).padStart(13) +
      (r.volume24hUsdc6 === undefined ? "-" : fmt(r.volume24hUsdc6)).padStart(13) + "  " + r.address);
  }
}

// Only run when this file IS the program. `main()` used to be called at import
// time, which made the `export` above a trap: anything that imported a helper
// from here kicked off a 16.2M-block scan as a side effect, and the import
// itself looked harmless. Exporting from a module that runs on load is the bug.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error("\n" + String(e.message ?? e)); process.exit(1); });
}
