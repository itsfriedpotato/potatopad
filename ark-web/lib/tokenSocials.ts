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

/// Empty string means "the creator left it blank", and it is reported as null
/// so a caller cannot render an empty link. Whitespace is treated the same way.
function clean(v: string): string | null {
  const t = v.trim();
  return t === "" ? null : t;
}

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
    const head = Number(BigInt(await rpc<string>("eth_blockNumber", [])));
    let hi = head;
    const floor = fromBlock !== undefined ? Math.max(0, fromBlock - PAGE) : Math.max(0, head - PAGE * MAX_PAGES);

    while (hi > floor) {
      const lo = Math.max(floor, hi - PAGE + 1);
      const logs = await rpc<{data: string}[]>("eth_getLogs", [
        {
          fromBlock: `0x${lo.toString(16)}`,
          toBlock: `0x${hi.toString(16)}`,
          // The TOKEN in topic 1. Without it this is every launch on the chain.
          topics: [HOOKED_TOKEN_CREATED, pad(token)],
        },
      ]);
      if (logs.length > 0) {
        const d = decodeAbiParameters(BODY, logs[0].data as `0x${string}`);
        return {website: clean(d[4]), twitter: clean(d[5]), telegram: clean(d[6])};
      }
      hi = lo - 1;
    }
    return NO_SOCIALS;
  } catch {
    // An RPC that was busy is not a token without socials, but at the render
    // site the two look the same and that is the correct trade: nothing is
    // shown either way, and nothing is claimed either way.
    return NO_SOCIALS;
  }
}
