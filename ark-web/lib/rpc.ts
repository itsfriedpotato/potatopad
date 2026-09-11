/// The one transport every read in this app goes through.
///
/// Two problems it exists to solve, and they are unrelated to each other.
///
/// 1. WHERE THE READS GO.
///
/// `arc.rpcUrls.default` is a PUBLIC value: viem needs it in the browser, so
/// anything put there ships to every visitor. That is fine for a public
/// endpoint and wrong for a keyed one, which is why `ARC_RPC_URL` has no
/// `NEXT_PUBLIC_` prefix and is therefore readable only on the server.
///
/// The consequence, before this file existed, was that server components fell
/// back to `rpc.arc-scan.org` while `app/api/*` routes used the keyed endpoint.
/// The board read the wrong one and rendered "Could not reach the chain".
///
/// So: on the server, go straight to the keyed endpoint. In the browser, go to
/// our own same-origin `/api/rpc`, which holds the key and never returns it.
///
/// 2. `eth_call` IS METERED SEPARATELY FROM EVERYTHING ELSE.
///
/// Measured on Arc 2026-09-02: every endpoint refused `eth_call` at once, Infura
/// with "project ID exceeded quota" and arc-scan with "temporarily out of
/// capacity for eth_call", while `trace_call` on the SAME Infura endpoint
/// answered fine and returned byte-identical results. Providers bill them as
/// different methods, so one budget running dry says nothing about the other.
///
/// Every contract read in this app is an `eth_call`. Without the fallback the
/// entire site reads as "the chain is unreachable" while the chain is fine.
///
/// REVERTS ARE PRESERVED. That is the part worth getting right, because callers
/// read a throw as "this contract does not implement that method":
///
///   real call               output=<data>  trace[0].error=null       -> data
///   EOA / no code           output=0x      trace[0].error=null       -> "0x"
///   contract, bad selector  output=0x      trace[0].error="Reverted" -> throw
///
/// Returning "0x" for a revert would invert every capability check that depends
/// on one.
import {custom} from "viem";

/// Server-only. Absent in the browser bundle by construction: no NEXT_PUBLIC_.
const SERVER_RPC = process.env.ARC_RPC_URL || "https://rpc.arc-scan.org";

/// Same-origin, so the key stays on the server and CORS never applies.
const BROWSER_RPC = "/api/rpc";

export const isServer = typeof window === "undefined";

export function rpcUrl(): string {
  return isServer ? SERVER_RPC : BROWSER_RPC;
}

/// Quota or capacity, as opposed to a revert or a malformed request. Only these
/// are worth re-asking under another method name; a revert is an answer.
/// 🔴 THE BROWSER NEVER SAW THE WORD "QUOTA", SO IT NEVER FELL BACK.
///
/// This list was written against what an UPSTREAM says, and on the server that
/// is what arrives: `arcTransport` posts straight at Infura, reads
/// `{"code":-32600,"message":"project ID exceeded quota"}`, matches "quota" and
/// re-asks as `trace_call`, which Infura meters separately and answers.
///
/// The browser does not talk to Infura. It talks to `/api/rpc`, and that route
/// TRANSLATES: an upstream body carrying a quota error makes it skip to the
/// next endpoint, and when every endpoint has been skipped it answers
/// `{"code":-32603,"message":"upstream unreachable"}`. Not one term below
/// matched that, so the fallback never fired, `readContract` threw, and
/// `claimableQuote6` surfaced as "not read" - which is precisely the "-" and
/// "This wallet's parked balance has not been read" the creator screenshotted
/// while their money sat in the splitter.
///
/// MEASURED, not reasoned: of the four bodies the proxy can return, three
/// matched and "upstream unreachable" did not, and it is the one a spent
/// `eth_call` budget actually produces. `lib/rpcEndpoints.ts` already knew
/// "unreachable" was an endpoint fault; these two lists had simply drifted, and
/// `lib/rpc.test.ts` now fails when they drift again.
///
/// WIDENING IS SAFE IN THE ONE DIRECTION THAT MATTERS. A revert says "execution
/// reverted" and matches nothing here, so reverts are still answers rather than
/// retries - which is the property the whole file is built around.
export const isBudgetError = (m: unknown) =>
  /quota|out of capacity|exceeded|rate limit|too many|capacity|not serve|unreachable|upstream|forbidden|unauthorized|project id|timeout|fetch failed|econnreset|service unavailable|bad gateway|html, not json/i.test(
    String(m ?? "")
  );

type JsonRpcResponse = {
  result?: unknown;
  error?: {code?: number; message?: string};
};

async function post(url: string, body: unknown): Promise<JsonRpcResponse> {
  const res = await fetch(url, {
    method: "POST",
    headers: {"content-type": "application/json"},
    body: JSON.stringify(body),
    cache: "no-store",
  });
  const text = await res.text();
  // An endpoint under load answers with an HTML error page, and `res.json()` on
  // that throws something that reads like a network fault. Name it instead.
  if (text.trimStart().startsWith("<")) {
    throw new Error("rpc: endpoint returned HTML, not JSON (rate limited or down)");
  }
  return JSON.parse(text) as JsonRpcResponse;
}

/// `eth_call` re-asked as `trace_call`, with revert semantics preserved.
async function traceCall(url: string, params: readonly unknown[]): Promise<string> {
  const body = await post(url, {
    jsonrpc: "2.0",
    id: 1,
    method: "trace_call",
    // params[0] is the call object and params[1] the block tag, the same shape
    // eth_call takes, so the trace type is the only addition.
    params: [params[0], ["trace"], params[1] ?? "latest"],
  });
  if (body.error) throw new Error(`trace_call: ${body.error.message}`);
  const result = body.result as {output?: string; trace?: {error?: string}[]; error?: string} | undefined;
  const traceError = result?.trace?.[0]?.error ?? result?.error ?? null;
  if (traceError) {
    const e = new Error(`execution reverted (${traceError})`) as Error & {reverted?: boolean};
    e.reverted = true;
    throw e;
  }
  return result?.output ?? "0x";
}

/// A viem transport. `custom()` rather than `http()` because the fallback has to
/// see the JSON-RPC error BEFORE viem turns it into an exception class.
///
/// The cast on `request` is not laziness. viem types an EIP-1193 request
/// function as generic over its own return type so that a typed client can
/// narrow it; a hand-written transport cannot satisfy that generic without
/// re-deriving viem's whole RpcSchema, and the honest shape of this function
/// really is "give me a method and params, get back whatever the node said".
export function arcTransport() {
  const url = rpcUrl();
  const request = async ({method, params}: {method: string; params?: unknown}) => {
    const body = await post(url, {jsonrpc: "2.0", id: 1, method, params});
    if (body.error) {
      // The one substitution. A spent eth_call budget does not mean the node
      // cannot execute the call, only that it will not do it under that name.
      if (method === "eth_call" && isBudgetError(body.error.message)) {
        return await traceCall(url, (params ?? []) as readonly unknown[]);
      }
      const e = new Error(`${method}: ${body.error.message}`) as Error & {code?: number};
      e.code = body.error.code;
      throw e;
    }
    return body.result;
  };
  return custom({request: request as Parameters<typeof custom>[0]["request"]});
}
