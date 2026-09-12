import {decodeAbiParameters, parseAbiParameters, type Address} from "viem";

import {rpcUrl} from "@/lib/rpc";

/// The socials a creator typed at launch, read back off the launch event.
///
/// 🔴 THEY ARE IN A LOG AND NOWHERE ELSE, WHICH IS WHY THIS MODULE EXISTS.
/// `V4TokenMeta` carries `website`, `twitter` and `telegram` into `launch()`
/// and the Portal emits them in `TokenCreated` - it does NOT store them. That
/// was a deliberate call when the struct was designed: socials have no explorer
/// convention, so unlike `imageURI` (which explorers staticcall for, and which
/// therefore also goes into the token) there is nothing to gain from paying for
/// storage. The consequence is that reading them is a LOG SEARCH, not a call,
/// and log searches on Arc are capped and can miss.
///
/// So every failure here returns nulls rather than throwing. A social bar is
/// decoration; a token page that 500s because an RPC was busy is not.
export type TokenSocials = {website: string | null; twitter: string | null; telegram: string | null};

export const NO_SOCIALS: TokenSocials = {website: null, twitter: null, telegram: null};

/// `TokenCreated(address indexed token, address indexed creator, string name,
///  string symbol, bytes32 poolId, string imageURI, string website,
///  string twitter, string telegram)` - the HOOKED line's shape.
///
/// Verified against the live chain rather than derived: the launch of CURVE
/// 0xa4824d19 emits this topic from Portal 0xa36c443A carrying 544 bytes, and
/// it decodes to ("Curve", "CURVE", 0xf4cfc8be…, "ipfs://Qma8Nw…", "", "", "").
/// That token was launched with the social fields left blank, which is also the
/// reason empty strings are the expected case here and not a sign of a bad read.
const HOOKED_TOKEN_CREATED =
  "0x1d8917231579f8ce39407f0d616f36f357b07329b0ce5164d0754ac15145ce0a";

/// The LEGACY line's `TokenCreated`, which this module used to refuse.
///
/// 🔴 THE REFUSAL WAS RIGHT ABOUT THE RISK AND WRONG ABOUT THE REMEDY. The note
/// below used to say feeding legacy data to the hooked parameter list "would not
/// throw - it would return whichever strings happened to line up", and dropped
/// the event entirely. But the two signatures differ in ONE slot and it is a
/// static one:
///
///   legacy  TokenCreated(address,address,string,string,address,string,string,string,string)
///   hooked  TokenCreated(address,address,string,string,bytes32,string,string,string,string)
///
/// `address` and `bytes32` both occupy exactly one 32-byte word, so every string
/// offset after them is IDENTICAL and the four strings decode correctly from
/// either. Only slot 3 differs, and this module never reads slot 3. Decoding it
/// as `bytes32` rather than `address` is also the safer of the two, because
/// `address` rejects a word with a dirty upper 12 bytes and `bytes32` accepts
/// anything - so one parameter list serves both shapes without a second decode.
///
/// The consequence of the refusal was that EVERY legacy-Portal launch reported
/// no socials at all, permanently, which is indistinguishable on screen from a
/// creator who left the fields blank.
const LEGACY_TOKEN_CREATED =
  "0x875522b092d9e19a1de359e4bd218090d582fa521c9733889acf1a5ff1941255";

const TOKEN_CREATED_TOPICS = [LEGACY_TOKEN_CREATED, HOOKED_TOKEN_CREATED];

/// 🔴 THE LEGACY LINE'S `TokenCreated` IS A DIFFERENT EVENT WITH A DIFFERENT
/// BODY, and it is deliberately NOT decoded here. Its topic is
/// 0x875522b0…, it predates `poolId`, and feeding its data to the parameter
/// list below would not throw - it would return whichever strings happened to
/// line up. `lib/launchDates.ts` matches both topics because it only wants the
/// BLOCK, which is in the log envelope and identical either way. This module
/// wants the body, so it asks for one shape and reports nothing for the other.
const BODY = parseAbiParameters(
  "string name, string symbol, bytes32 poolId, string imageURI, string website, string twitter, string telegram"
);

/// Arc caps `eth_getLogs` at 10,000 blocks, so an unbounded search is not
/// available at any price. This walks back from head in full-width pages.
const PAGE = 10_000;
const MAX_PAGES = 40;

/// How far the CHEAP pre-walk reaches before handing over to the bisection.
///
/// 🔴 IT IS SHORT ON PURPOSE, AND 40 WAS ACTIVELY HARMFUL ONCE THE BISECTION
/// EXISTED. The walk is one round trip per 10,000 blocks and the bisection is a
/// flat ~21 for the whole chain, so any token the walk does not find pays BOTH.
/// At 40 pages that measured 33.5s for a 95-hour-old launch, against 12.7s for
/// bisecting immediately. Three pages is ~30,000 blocks, about four hours of
/// Arc: long enough that a launch someone is watching in real time is found in
/// one or two calls, short enough that being wrong costs three.
const PREWALK_PAGES = 3;

function pad(addr: Address): string {
  return `0x000000000000000000000000${addr.slice(2).toLowerCase()}`;
}

async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  const res = await fetch(rpcUrl(), {
    method: "POST",
    headers: {"content-type": "application/json"},
    body: JSON.stringify({jsonrpc: "2.0", id: 1, method, params}),
    cache: "no-store",
    signal: AbortSignal.timeout(8_000),
  });
  const text = await res.text();
  if (!res.ok || text.trimStart().startsWith("<")) throw new Error(`${method}: HTTP ${res.status}`);
  const j = JSON.parse(text) as {result?: T; error?: {message?: string}};
  if (j.error) throw new Error(j.error.message ?? "rpc error");
  if (j.result === undefined) throw new Error("no result");
  return j.result;
}

/// The block a token's code first appeared, by bisection on `eth_getCode`.
///
/// 🔴 THIS IS WHY THE WALK WAS NEVER GOING TO BE ENOUGH. Socials live in a log
/// and nowhere else, and Arc caps `eth_getLogs` at 10,000 blocks, so finding
/// them means knowing WHERE to look. Walking back from head at {PAGE} a time
/// reaches {PAGE} * {MAX_PAGES} = 400,000 blocks, which at Arc's ~0.506s is
/// about 56 hours. Every token older than two and a half days reported no
/// socials, for the whole rest of its life, with no error anywhere.
///
/// Raising MAX_PAGES is not the fix: covering 100 days would be 2,000 sequential
/// round trips inside a page render. Bisection costs about 25 for the whole
/// chain and is exact at any age. Measured on POTATO (deployed 19,757,147, ~95h
/// old and therefore out of reach of the walk): 21 calls.
///
/// Returns null when the token has no code at head, or when the endpoint will
/// not serve historical state - some will not, and a bisection on an endpoint
/// that always answers "0x" would confidently return the wrong block. The
/// sanity check is that head itself must have code; if it does not, the caller
/// falls back to the walk rather than trusting this.
async function deployBlock(token: Address, head: number): Promise<number | null> {
  const hasCode = async (b: number) => {
    const c = await rpc<string>("eth_getCode", [token, `0x${b.toString(16)}`]);
    return c !== undefined && c !== "0x" && c !== "0x0";
  };
  if (!(await hasCode(head))) return null;
  // Block 0 cannot hold this token's code, so it is a safe lower bound. If the
  // endpoint is lying and reports code everywhere, this returns 1 and the
  // single-block read below simply finds nothing, which falls back to the walk.
  let lo = 0;
  let hi = head;
  while (lo + 1 < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (await hasCode(mid)) hi = mid;
    else lo = mid;
  }
  return hi;
}

/// Empty string means "the creator left it blank", and it is reported as null
/// so a caller cannot render an empty link. Whitespace is treated the same way.
function clean(v: string): string | null {
  const t = v.trim();
  return t === "" ? null : t;
}

/// 🔴 CACHED FOR THE LIFE OF THE PROCESS, AND ONLY ON A REAL ANSWER.
///
/// A `TokenCreated` log is immutable: the block it sits in cannot change and
/// neither can its body, so a resolved answer is good forever and re-deriving it
/// per request is pure waste. That matters here more than usual because the
/// bisection below costs ~25 sequential round trips.
///
/// ONLY A DECODE IS CACHED. `NO_SOCIALS` is returned for a busy RPC as well as
/// for a token whose launch genuinely carried blank fields, and those two must
/// not be conflated: caching the first would make one unlucky render permanent.
/// A token that really launched blank still caches, because that came FROM a
/// decoded log and is a fact rather than a failure.
const resolved = new Map<string, TokenSocials>();

/// Read a launch's socials. Never throws.
///
/// `fromBlock` narrows the walk when the caller already knows roughly when the
/// token launched - the board reads launch blocks for every token anyway. With
/// no hint this walks back MAX_PAGES from head and gives up, which is a real
/// limit and not a formality: a token older than 400,000 blocks reports nothing
/// rather than pretending it has no socials. Callers that care should pass the
/// hint.
export async function readTokenSocials(
  token: Address,
  fromBlock?: number
): Promise<TokenSocials> {
  try {
    const hit = resolved.get(token.toLowerCase());
    if (hit) return hit;

    const head = Number(BigInt(await rpc<string>("eth_blockNumber", [])));

    const take = (data: string): TokenSocials => {
      const d = decodeAbiParameters(BODY, data as `0x${string}`);
      const out = {website: clean(d[4]), twitter: clean(d[5]), telegram: clean(d[6])};
      resolved.set(token.toLowerCase(), out);
      return out;
    };

    let hi = head;
    const floor =
      fromBlock !== undefined
        ? Math.max(0, fromBlock - PAGE)
        : Math.max(0, head - PAGE * PREWALK_PAGES);

    while (hi > floor) {
      const lo = Math.max(floor, hi - PAGE + 1);
      const logs = await rpc<{data: string}[]>("eth_getLogs", [
        {
          fromBlock: `0x${lo.toString(16)}`,
          toBlock: `0x${hi.toString(16)}`,
          // The TOKEN in topic 1. Without it this is every launch on the chain.
          topics: [TOKEN_CREATED_TOPICS, pad(token)],
        },
      ]);
      if (logs.length > 0) return take(logs[0].data);
      hi = lo - 1;
    }

    // 🔴 THE WALK IS THE FAST PATH, NOT THE COMPLETE ONE, AND THE ORDER IS THE
    // WHOLE POINT. Most tokens anyone opens are recent, and for those the loop
    // above answers in one or two round trips - so bisecting first would have
    // made the common case twenty times slower to fix the rare one. Measured:
    // the walk answers a fresh launch in ~1 call; the bisection costs ~21 and
    // about 12s. Recent tokens keep the cheap path; old ones pay once and are
    // then cached for the life of the process.
    if (fromBlock === undefined) {
      const born = await deployBlock(token, head).catch(() => null);
      if (born !== null) {
        const at = await rpc<{data: string}[]>("eth_getLogs", [
          {
            fromBlock: `0x${born.toString(16)}`,
            toBlock: `0x${born.toString(16)}`,
            topics: [TOKEN_CREATED_TOPICS, pad(token)],
          },
        ]).catch(() => [] as {data: string}[]);
        if (at.length > 0) return take(at[0].data);
      }
    }
    return NO_SOCIALS;
  } catch {
    // An RPC that was busy is not a token without socials, but at the render
    // site the two look the same and that is the correct trade: nothing is
    // shown either way, and nothing is claimed either way.
    return NO_SOCIALS;
  }
}
