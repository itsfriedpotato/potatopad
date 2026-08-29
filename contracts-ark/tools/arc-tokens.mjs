#!/usr/bin/env node
/**
 * Every token on Arc, by market cap. We are the indexer.
 *
 *   node tools/arc-tokens.mjs [--out FILE] [--rpc URL] [--full] [--top N]
 *                            [--min-liquidity USD] [--skip-metadata]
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
 * Last comes presentation metadata: logo(), tokenURI(), and the JSON a tokenURI
 * points at, giving each row an image, a description and social links. That pass
 * runs AFTER the liquidity floor, over the ~550 tokens that actually ship rather
 * than all 5,500 priced ones, and it is the only part of this tool that talks to
 * hosts the chain does not control. Everything it touches is deployer-supplied
 * text, so it is written to distrust every value it reads.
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
    const res = await fetch(RPC, {
      method: "POST",
      headers: {"content-type": "application/json"},
      body: JSON.stringify({jsonrpc: "2.0", id: ++rpcId, method, params}),
    });
    const body = await res.json();
    if (body.error) {
      const err = new Error(`${method}: ${body.error.message}`);
      // -32005 is the JSON-RPC "limit exceeded" code, and the node hands back
      // the wait it actually wants. Honour it instead of guessing a backoff.
      if (body.error.code === -32005 || res.status === 429) {
        err.retryAfterMs = (body.error.data?.retry_after_seconds ?? 1) * 1000;
      }
      throw err;
    }
    return body.result;
  } catch (e) {
    if (attempt >= 5) throw e;
    rpcStats.retries++;
    if (e.retryAfterMs) rpcStats.rateLimited++;
    await sleep(e.retryAfterMs ?? 250 * 2 ** attempt);
    return rpc(method, params, attempt + 1);
  }
}

const call = (to, data) => rpc("eth_call", [{to, data}, "latest"]);
const hex = (n) => "0x" + n.toString(16);
const wordAddr = (w) => "0x" + w.slice(-40).toLowerCase();

function decodeString(ret) {
  // Tolerant on purpose: a token with a broken name should still be listed with
  // its address, not drop out of the index.
  try {
    const b = Buffer.from(ret.slice(2), "hex");
    if (b.length === 32) return b.toString("utf8").replace(/\0+$/, ""); // bytes32 name
    const off = Number(BigInt("0x" + b.subarray(0, 32).toString("hex")));
    const len = Number(BigInt("0x" + b.subarray(off, off + 32).toString("hex")));
    return b.subarray(off + 32, off + 32 + len).toString("utf8").replace(/[^\x20-\x7e]/g, "");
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
function usdcPerTokenX18(sqrtP, usdcIsToken0, tokenDecimals) {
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

// Both are NO-ARGUMENT selectors. 0x3c130d90 is `tokenURI()`, NOT ERC-721's
// `tokenURI(uint256)` (0xc87b56dd) - Arc's launchpads put one document on the
// contract itself rather than one per NFT id. Do not "correct" these.
const SEL_LOGO = "0xfb7f21eb";      // logo() -> string, an image URI directly
const SEL_TOKEN_URI = "0x3c130d90"; // tokenURI() -> string, a URL to a JSON doc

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
    // into two, then four. Over 1,086 calls that is thousands of extra requests
    // aimed at the endpoint that just asked us to slow down. Give the chunk up
    // and let the count below say so.
    if (e?.retryAfterMs) {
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
// Token metadata: logo(), tokenURI(), and the JSON a tokenURI points at.
//
// Coverage is measured, not assumed: across all 543 shipped tokens, 32 answer
// logo() and 325 answer tokenURI(), 357 in total. So roughly a third of the
// index has no image and never will, and the renderer needs a monogram fallback
// rather than this pass needing to try harder.
//
// Everything below this line is DEPLOYER-CONTROLLED input: the URIs, the hosts
// they point at, the JSON those hosts return, and every string inside it. A
// hostile or merely dead host must not stall the run, blow up memory, or get a
// `javascript:` URL into someone else's page.
// ---------------------------------------------------------------------------

// Pinata is the gateway this chain's own metadata already points at most often
// (13 of the 46 non-Railway image hosts), so those CIDs are demonstrably pinned
// somewhere it can serve them. A gateway nobody here uses may simply not hold
// the block, and an unresolvable CID renders exactly like a broken image.
const IPFS_GATEWAY = "https://gateway.pinata.cloud/ipfs/";

// 10s, and the number is measured rather than picked. This was 5s, which sat
// right on top of gateway.pinata.cloud's real latency: timing one CID six times
// gave 4.8s, 5.8s, 6.0s, 6.3s, 4.9s, 4.9s, so a 5s deadline failed roughly half
// its attempts on that host. The symptom was the worst kind - a token's image
// present in one run and absent in the next, for no reason visible in the diff.
// Only slow and dead hosts pay this, and eight of them are in flight at once.
const META_TIMEOUT_MS = 10_000;
const META_MAX_BYTES = 256 * 1024;
const META_MAX_REDIRECTS = 3;
const META_CONCURRENCY = 8;
const MAX_DESCRIPTION = 400;
const MAX_URI_CHARS = 2048;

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
 */
export async function fetchMetadataDoc(url) {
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
      if (!res.ok || !res.body) return null;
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

/** A decoded string return, or null if the call did not really answer. */
function uriFromResult(r) {
  // success:true with empty returnData is a fallback function politely doing
  // nothing, which is not an implementation of these selectors. Proxies do this.
  if (!r?.success || !r.returnData || r.returnData.length <= 2) return null;
  const s = decodeString(r.returnData).trim().slice(0, MAX_URI_CHARS);
  return s || null;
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
 */
export function pickLinks(doc) {
  if (!doc || typeof doc !== "object") return null;
  const props = doc.properties && typeof doc.properties === "object" ? doc.properties : {};
  const links = {};
  const x = publicHttpUrl(props.x);
  const telegram = publicHttpUrl(props.telegram);
  const website = publicHttpUrl(doc.external_url);
  if (x) links.x = x;
  if (telegram) links.telegram = telegram;
  if (website) links.website = website;
  return Object.keys(links).length ? links : null;
}

/**
 * Attach image/description/links to each row, in place.
 *
 * Two chain reads per token, batched through Multicall3 - 1,086 calls for the
 * shipped set, which sequentially would be 1,086 round trips on an endpoint that
 * throttles. Then at most one HTTP fetch per token that answered tokenURI().
 */
export async function resolveMetadata(rows, log = () => {}) {
  if (rows.length === 0) return {withImage: 0, total: 0};

  const calls = [];
  for (const r of rows) {
    calls.push({target: r.address, allowFailure: true, callData: SEL_LOGO});
    calls.push({target: r.address, allowFailure: true, callData: SEL_TOKEN_URI});
  }
  log(`  reading logo()/tokenURI() for ${rows.length} tokens (${calls.length} calls via Multicall3)\n`);
  const results = await multicall(calls);

  // logo() is the image URI directly, so a token that answers it needs no HTTP
  // fetch at all. tokenURI() needs the document behind it.
  const queue = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const logo = imageUrl(uriFromResult(results[i * 2]));
    if (logo) row.image = logo;
    // The tokenURI itself can be ipfs://, and it is fetched by THIS process, so
    // it goes through the same host validation as anything we would render.
    const docUrl = normaliseUri(uriFromResult(results[i * 2 + 1]));
    if (docUrl) queue.push({row, docUrl});
  }

  const toFetch = queue.length;
  log(`  fetching ${toFetch} metadata documents\n`);
  let fetched = 0;
  await Promise.all(
    Array.from({length: META_CONCURRENCY}, async () => {
      while (queue.length) {
        const {row, docUrl} = queue.pop();
        // One retry, as a second line of defence only. The deadline above is what
        // actually fixes the observed instability; this catches the ordinary
        // dropped connection. Do not read it as a way to paper over a timeout
        // that is too short - a host that is reliably slower than the deadline
        // fails both attempts, which is exactly how the 5s value survived a
        // count-based check that looked green twice in a row.
        const doc = (await fetchMetadataDoc(docUrl)) ?? (await fetchMetadataDoc(docUrl));
        if (doc) {
          // logo() wins if both exist; it is the on-chain answer and cannot go
          // stale behind a host that changes what it serves.
          if (!row.image) {
            const img = imageUrl(doc.image);
            if (img) row.image = img;
          }
          const description = cleanDescription(doc.description);
          if (description) row.description = description;
          const links = pickLinks(doc);
          if (links) row.links = links;
        }
        if (++fetched % 25 === 0) log(`\r  fetched ${fetched}/${toFetch}`);
      }
    })
  );
  if (toFetch >= 25) log(`\r  fetched ${fetched}/${toFetch}\n`);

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

async function main() {
  const args = process.argv.slice(2);
  const flag = (n, d) => { const i = args.indexOf(n); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
  RPC = flag("--rpc", RPC);
  const outPath = flag("--out", "arc-tokens.json");
  const statePath = outPath.replace(/\.json$/, "") + ".cursor.json";
  const topN = Number(flag("--top", "0"));
  // The metadata pass is the only part of this tool that fetches from hosts the
  // chain does not control. --skip-metadata is the switch for when those hosts
  // are down, or when a run only needs prices.
  const skipMetadata = args.includes("--skip-metadata");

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

  rows.sort((a, b) => {
    const d = BigInt(b.marketCapUsdc6) - BigInt(a.marketCapUsdc6);
    return d > 0n ? 1 : d < 0n ? -1 : 0;
  });

  // `--top N` is applied HERE rather than at write time, so the metadata pass
  // below only resolves rows that actually ship. It also makes `--top 5` a cheap
  // way to exercise the metadata path. A production run passes no --top, so this
  // changes nothing there.
  const shipped = topN > 0 ? rows.slice(0, topN) : rows;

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
    tokens: shipped,
  };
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
  console.log("  " + "symbol".padEnd(14) + "market cap".padStart(12) + "liquidity".padStart(13) + "  token");
  console.log("  " + "-".repeat(84));
  for (const r of shipped.slice(0, 25)) {
    console.log("  " + (r.symbol || "?").slice(0, 13).padEnd(14) +
      fmt(r.marketCapUsdc6).padStart(12) + fmt(r.liquidityUsdc6).padStart(13) + "  " + r.address);
  }
}

// Only run when this file IS the program. `main()` used to be called at import
// time, which made the `export` above a trap: anything that imported a helper
// from here kicked off a 16.2M-block scan as a side effect, and the import
// itself looked harmless. Exporting from a module that runs on load is the bug.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error("\n" + String(e.message ?? e)); process.exit(1); });
}
