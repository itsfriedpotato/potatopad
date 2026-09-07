/// Same-origin JSON-RPC proxy, so the browser can read Arc without ever seeing
/// the keyed endpoint.
///
/// `ARC_RPC_URL` carries an API key. Putting it in `NEXT_PUBLIC_ARC_RPC_URL`
/// would ship that key to every visitor, and the alternative the app used before
/// this route existed was worse in a quieter way: the browser fell back to a
/// public endpoint that refuses `eth_call`, so the site rendered "could not
/// reach the chain" while the chain was fine.
///
/// WHAT THIS IS NOT. It is not the hardened multi-chain proxy in the sibling
/// app: no round-robin pool, no per-chain cache, no read cache. It is one
/// upstream and an allowlist. That is deliberate, because the failure this route
/// must not have is complexity hiding a relayed transaction, and the failure it
/// can afford is being slower than a pool.
///
/// THE ALLOWLIST IS THE POINT. An open proxy to a keyed endpoint is somebody
/// else's free RPC, and worse, `eth_sendRawTransaction` through it would relay
/// transactions with our key paying for the privilege of being blamed. So the
/// list is what a READER needs and nothing else, and it is an allowlist rather
/// than a denylist because a denylist is a promise to have thought of every
/// method a provider will add later.
export const runtime = "nodejs";

import {ARC_RPCS, redactRpc} from "@/lib/rpcEndpoints";

/// " + RED + " EVERY ENDPOINT, IN ORDER, NOT ONE. This was a single upstream, and
/// when its quota ran out the proxy returned "upstream unreachable" for every
/// call the whole site makes. The list and the reason it is ordered live in
/// `lib/rpcEndpoints.ts`.
const UPSTREAMS = ARC_RPCS;

/// Reads only. `trace_call` is here because it is what `eth_call` falls back to
/// when a provider meters the two separately; see lib/rpc.ts.
const ALLOWED = new Set([
  "eth_call",
  "trace_call",
  "eth_chainId",
  "eth_blockNumber",
  "eth_getBalance",
  "eth_getCode",
  "eth_getStorageAt",
  "eth_getLogs",
  "eth_getBlockByNumber",
  "eth_getTransactionByHash",
  "eth_getTransactionReceipt",
  "eth_getTransactionCount",
  "eth_gasPrice",
  "eth_estimateGas",
  "eth_feeHistory",
  "eth_maxPriorityFeePerGas",
  "net_version",
  "web3_clientVersion",
]);

/// Coarse per-IP window. The header is client-settable, so this is a courtesy
/// limit on honest traffic rather than a defence; the allowlist is the defence.
const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 600;
const hits = new Map<string, number[]>();

function rateLimited(ip: string): boolean {
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 5000) {
    for (const [k, v] of hits) if (v.every((t) => now - t >= WINDOW_MS)) hits.delete(k);
  }
  return recent.length > MAX_PER_WINDOW;
}

const bad = (id: unknown, code: number, message: string, status = 200) =>
  Response.json({jsonrpc: "2.0", id: id ?? null, error: {code, message}}, {status});

export async function POST(req: Request) {
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip") ||
    "unknown";
  if (rateLimited(ip)) return bad(null, -32005, "rate limited", 429);

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return bad(null, -32700, "parse error", 400);
  }

  // viem batches. One bad method in a batch rejects the batch rather than
  // letting the rest through, because a partially-honoured batch is harder for a
  // caller to reason about than a refused one.
  const calls = Array.isArray(body) ? body : [body];
  if (calls.length === 0) return bad(null, -32600, "empty request", 400);
  if (calls.length > 50) return bad(null, -32600, "batch too large", 400);
  for (const c of calls) {
    const method = (c as {method?: unknown})?.method;
    if (typeof method !== "string") return bad(null, -32600, "invalid request", 400);
    if (!ALLOWED.has(method)) {
      return bad((c as {id?: unknown}).id, -32601, `method not supported: ${method}`);
    }
  }

  let res: Response;
  try {
    // Tried in order. An endpoint is abandoned for a TRANSPORT fault, an HTML
    // interstitial, a 5xx, or a body carrying a quota/rate-limit error - all of
    // which mean "this node will not serve us". A well-formed JSON-RPC answer,
    // INCLUDING a revert, is returned as-is: that is the chain's answer and
    // asking a second node would produce the same one.
    let text = "";
    let lastWhy = "upstream unreachable";
    for (const upstream of UPSTREAMS) {
      try {
        res = await fetch(upstream, {
          method: "POST",
          headers: {"content-type": "application/json"},
          body: JSON.stringify(body),
          cache: "no-store",
        });
      } catch {
        lastWhy = `${redactRpc(upstream)} unreachable`;
        continue;
      }
      text = await res.text();
      if (text.trimStart().startsWith("<")) {
        lastWhy = `${redactRpc(upstream)} returned HTML, not JSON`;
        continue;
      }
      if (res.status >= 500) {
        lastWhy = `${redactRpc(upstream)} answered ${res.status}`;
        continue;
      }
      if (/quota|rate limit|too many requests|project id/i.test(text)) {
        lastWhy = `${redactRpc(upstream)} is rate limited or out of quota`;
        continue;
      }
      return new Response(text, {
        status: res.status,
        headers: {"content-type": "application/json", "cache-control": "no-store"},
      });
    }
    console.error("arc rpc: every endpoint failed, last:", lastWhy);
    return bad(null, -32603, "upstream unreachable", 502);
  } catch {
    return bad(null, -32603, "upstream unreachable", 502);
  }
}
