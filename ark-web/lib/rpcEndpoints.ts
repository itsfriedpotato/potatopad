/// The Arc endpoints, in the order they should be tried, and one helper that
/// actually tries them.
///
/// 🔴 WHY THIS EXISTS: A PRIVATE ENDPOINT IS THE ONE THAT RUNS OUT. `ARC_RPC_URL`
/// is an Infura URL carrying a key, and Infura answers a quota-exhausted project
/// with a normal-looking JSON-RPC error:
///
///     {"error": {"code": -32600, "message": "project ID exceeded quota"}}
///
/// That is a 200 response with a well-formed body, so nothing that only checks
/// the transport notices. It reached the front end as "could not reach Arc to
/// read the Portal" on `/api/hook-salt`, which is a launch that cannot happen
/// for a reason the message does not name.
///
/// `app/api/holders/route.ts` had already worked this out and carries the same
/// ordered list inline. This module is that list, lifted, so a route added later
/// gets the fallback by importing rather than by remembering.
///
/// ORDER IS LOAD-BEARING, and the reason is measured rather than assumed.
/// `holders/route.ts` records it: rpc.arc-scan.org returns 35 of 48 requests bad
/// at concurrency 8 and 39 of 48 at concurrency 16, so it must never take
/// parallel fan-out and is LAST. The private endpoint is first when set, and the
/// good public one sits between them so a quota wall does not drop straight onto
/// the worst node.

/// Every Arc endpoint this app will talk to, best first.
/// 🔴 `https://arc-mainnet-rpc.baracat.meme` WAS THE MIDDLE ENTRY AND IS GONE.
/// Measured 2026-09-12: 502 Bad Gateway to every request, from a laptop and from
/// Railway, repeatedly across an afternoon. It was placed second so a quota wall
/// on the private endpoint would not drop straight onto the worst node, and that
/// reasoning was right - but a host that answers nothing serves it no better
/// than having no middle entry at all, and worse than that, because every
/// fallback now pays its timeout first. The ordering note below still holds for
/// the two that remain: arc-scan must never take parallel fan-out and is LAST.
///
/// Restore it, or a replacement, only with a probe showing an eth_call served.
export const ARC_RPCS: readonly string[] = [
    process.env.ARC_RPC_URL,
    "https://rpc.arc-scan.org",
].filter(Boolean) as string[];

/// A JSON-RPC error that means "this endpoint is not going to serve us", as
/// opposed to one that means "your request was wrong".
///
/// 🔴 THE DISTINCTION IS THE WHOLE POINT. Falling back on a quota wall is right;
/// falling back on `execution reverted` is not, because every endpoint will
/// return the same revert and trying three of them turns one honest answer into
/// three round trips and the same answer. Worse, a revert is frequently the
/// CORRECT result - `predictSplitter` on a codeless address is supposed to
/// revert - so retrying it elsewhere hides nothing and costs time.
/// EXPORTED so `lib/rpc.test.ts` can hold it against the browser's own
/// {isBudgetError}. The two answer the same question on opposite sides of
/// `/api/rpc` and they had drifted: this one knew "unreachable" was an endpoint
/// fault and the browser's did not, which is the whole of why a creator's
/// parked-balance read died in the browser while the identical read succeeded
/// here. Neither list is the bug; the disagreement is.
export function isEndpointFault(message: string): boolean {
    const m = message.toLowerCase();
    return (
        m.includes("quota") ||
        m.includes("rate limit") ||
        m.includes("too many requests") ||
        m.includes("forbidden") ||
        m.includes("unauthorized") ||
        m.includes("project id") ||
        m.includes("capacity") ||
        m.includes("timeout") ||
        m.includes("unreachable") ||
        m.includes("fetch failed") ||
        m.includes("econnreset") ||
        m.includes("service unavailable") ||
        m.includes("bad gateway") ||
        m.includes("html, not json")
    );
}

/// Run `fn` against each endpoint until one answers.
///
/// Returns the first success. If every endpoint faults, the LAST error is
/// thrown, because by then the caller wants to know the chain is unreachable
/// rather than which of three nodes said so first. If an endpoint returns a
/// non-endpoint error - a revert, a bad argument - it is thrown IMMEDIATELY and
/// the remaining endpoints are not tried: that answer is the chain's, not the
/// node's, and asking a second node would produce the same one.
export async function withArcRpc<T>(fn: (rpcUrl: string) => Promise<T>): Promise<T> {
    if (ARC_RPCS.length === 0) throw new Error("no Arc RPC configured on this deployment");

    let last: unknown;
    for (const url of ARC_RPCS) {
        try {
            return await fn(url);
        } catch (e) {
            const message = (e as Error)?.message ?? String(e);
            if (!isEndpointFault(message)) throw e;
            last = e;
        }
    }
    throw last instanceof Error ? last : new Error("every Arc endpoint failed");
}

/// Which endpoint a failure came from, for a log line. Never returned to a
/// caller: `ARC_RPC_URL` carries an API key.
export function redactRpc(url: string): string {
    return url.replace(/(\/v3\/|\/rpc\/|[?&]key=)[^/?&]+/gi, "$1<redacted>");
}
