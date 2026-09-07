/// The two limits every chain-reading route needs, in one place.
///
/// 🔴 WHY THIS EXISTS. A security audit of this app found that four routes -
/// `/api/holders`, `/api/trades`, `/api/candles`, `/api/hook-salt` - had no rate
/// limiting of any kind, and that the worst of them turns ONE unauthenticated
/// HTTP request into roughly EIGHTY `eth_getLogs` calls against our keyed
/// upstream:
///
///     app/api/holders/route.ts  MAX_PAGES = 80, LOG_CONCURRENCY = 4
///
/// The `limit` parameter does not help - it trims the rows returned, not the
/// walk. So a loop over `GET /api/holders?token=<anything>` spends our RPC quota
/// at no cost to the caller, and the first symptom is the whole site failing to
/// read the chain. That is not hypothetical here: this app's Infura key was
/// quota-exhausted during development and every page that reads Arc went down
/// with it.
///
/// `/api/upload` already had both limits and is where this shape comes from;
/// `/api/live-prices` solves the same problem a better way, by sharing one
/// refresher behind `ensureFresh()` so N callers are not N walks. Where a route
/// can be made to share, prefer that. This is the backstop for the ones that
/// cannot.

const WINDOW_MS = 60_000;

/// 🔴 THE GLOBAL CAP IS THE ONE THAT ACTUALLY PROTECTS THE KEY. A per-IP limit
/// is a courtesy: the client controls the only identifier we have, so a caller
/// who wants more simply varies it. The global cap is what bounds the bill, and
/// it is deliberately the cheaper check so it runs first.
const DEFAULT_GLOBAL_PER_WINDOW = 300;
const DEFAULT_PER_IP_PER_WINDOW = 60;

const globalHits = new Map<string, number[]>();
const ipHits = new Map<string, Map<string, number[]>>();

function sweep(list: number[], now: number): number[] {
    return list.filter((t) => now - t < WINDOW_MS);
}

/// The caller's address, as well as it can be known.
///
/// 🔴 THE **LAST** ENTRY OF `x-forwarded-for`, NOT THE FIRST, and the audit
/// reproduced why. The header is a comma-separated chain that each proxy
/// APPENDS to, so the entries a client sent arrive first and the ones our own
/// infrastructure added arrive last. Reading `[0]` reads whatever the client
/// wrote. Measured against this app: with a bucket already exhausted at
/// `9.9.9.9`, a request carrying `x-forwarded-for: 10.0.0.3, 9.9.9.9` was
/// served 200 - the limiter saw `10.0.0.3` and ignored the real address sitting
/// right beside it.
///
/// Taking the last entry is not proof against a client that sends no header at
/// all on a platform that does not add one, which is why the global cap above
/// exists and does not depend on this function being right.
export function callerKey(req: Request): string {
    const xff = req.headers.get("x-forwarded-for");
    if (xff) {
        const parts = xff.split(",").map((s) => s.trim()).filter(Boolean);
        if (parts.length > 0) return parts[parts.length - 1];
    }
    return req.headers.get("x-real-ip") || "unknown";
}

/// True when this request should be refused. `bucket` names the route so one
/// busy endpoint cannot exhaust another's allowance.
export function rateLimited(
    bucket: string,
    req: Request,
    opts: {globalPerWindow?: number; perIpPerWindow?: number} = {},
): boolean {
    const now = Date.now();
    const globalMax = opts.globalPerWindow ?? DEFAULT_GLOBAL_PER_WINDOW;
    const ipMax = opts.perIpPerWindow ?? DEFAULT_PER_IP_PER_WINDOW;

    const g = sweep(globalHits.get(bucket) ?? [], now);
    g.push(now);
    globalHits.set(bucket, g);
    if (g.length > globalMax) return true;

    let perIp = ipHits.get(bucket);
    if (!perIp) {
        perIp = new Map();
        ipHits.set(bucket, perIp);
    }
    const key = callerKey(req);
    const recent = sweep(perIp.get(key) ?? [], now);
    recent.push(now);
    perIp.set(key, recent);

    // Bounded, so a caller varying the header cannot grow this map without end.
    // That is the same reason the global cap runs first: this map is a
    // convenience, not a defence.
    if (perIp.size > 5_000) {
        for (const [k, v] of perIp) if (v.every((t) => now - t >= WINDOW_MS)) perIp.delete(k);
    }
    return recent.length > ipMax;
}

/// The refusal, shaped for a JSON route.
export function tooMany(): Response {
    return Response.json({error: "rate limited"}, {status: 429});
}
