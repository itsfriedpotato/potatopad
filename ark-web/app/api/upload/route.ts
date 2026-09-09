/// Pins a launch image to IPFS via Pinata and hands back an `ipfs://<cid>` URI.
///
/// That URI is what goes on chain. The Portal writes it into the token's own
/// storage and the token answers `logo()` with it, so the picture is
/// content-addressed and permanent, and there is no database anywhere in the
/// path: the file lives on IPFS, the pointer lives in the contract.
///
/// WHY `ipfs://` AND NOT A RESOLVED GATEWAY URL
///
/// A gateway is an operator, not a fact. Baking `https://gateway.pinata.cloud/`
/// into a token's storage would freeze one company into data that outlives every
/// choice we make today, and the indexer already handles the bare form: 31 of
/// the 32 Arc tokens that answer `logo()` return a naked `ipfs://` URI naming no
/// gateway at all (see the measurement above `IPFS_GATEWAY` in
/// contracts-ark/tools/arc-tokens.mjs).
///
/// The value returned here is checked against that reader end to end:
///   - `normaliseUri()` rewrites `ipfs://CID` to `IPFS_GATEWAY + CID`, and
///     IPFS_GATEWAY is `https://gateway.pinata.cloud/ipfs/` (arc-tokens.mjs:362)
///   - `publicHttpUrl()` accepts it: https, a multi-label public host, nothing
///     matching PRIVATE_HOST, far short of MAX_URI_CHARS
///   - `imageUrl()` adds https-only, which it already is
///   - TokenAvatar's `usableSrc()` accepts it, and gateway.pinata.cloud is in
///     both OPTIMIZED_HOSTS and next.config.js `images.remotePatterns`
///
/// So the assumed gateway is gateway.pinata.cloud, and it is assumed in exactly
/// one place, which is not this file. Pinning to Pinata and resolving through
/// Pinata's own gateway also means a FRESH pin is servable immediately, which is
/// why there is no cache pre-warm here. The sibling app warms one, because its
/// /api/img proxy tries ipfs.io first and a minutes-old CID has not propagated
/// there yet. ark-web has no such proxy and does not need the warm.
///
/// Requires a SERVER-ONLY `PINATA_JWT`. It is read from the environment inside
/// the handler, never bundled, never returned, and never logged.

/// Module state below (the rate-limit counters) is only a limit if the process
/// is reused between requests, which is the same reason web/app/api/img pins
/// itself here. Never edge.
export const runtime = "nodejs";

/// Matches the textarea's own `maxLength` on /create. Enforced again here
/// because a `maxLength` is a courtesy to a person typing and not a bound on
/// what arrives at an endpoint.
const MAX_DESCRIPTION = 280;

const MAX_BYTES = 10 * 1024 * 1024;

/// Content-Length is the whole multipart envelope, not the file, so the early
/// check gets slack for the boundary, the headers and the field names. A 10MB
/// file arrives as slightly more than 10MB on the wire and must not 413 on that.
const ENVELOPE_SLACK = 16 * 1024;

/// No image/svg+xml, and the reason is our own renderer rather than a general
/// opinion about SVG.
///
/// next/image refuses to optimise an SVG unless `images.dangerouslyAllowSVG` is
/// set (image-optimizer.js throws a 400, "image type is not allowed"), and
/// ark-web's next.config.js leaves it at the default false. The escape hatch
/// does not apply either: next/image only auto-unoptimises when the src ends in
/// ".svg", and a gateway URL is `/ipfs/Qm...` with no extension. TokenAvatar
/// hands Pinata URLs to the loader because gateway.pinata.cloud is an
/// OPTIMIZED_HOST, so an SVG we pinned would 400 in the loader and paint as a
/// monogram on our own board.
///
/// That is a consequence of a config file this route does not own, not a law. A
/// future reader who wants SVG needs `dangerouslyAllowSVG` plus the
/// `contentSecurityPolicy` and `contentDispositionType` that Next documents
/// alongside it, and then this set can grow.
///
/// GIF stays, and animation survives the whole path: Pinata pins the bytes as
/// they arrive, and next/image passes animated types through unoptimised rather
/// than flattening them to a first frame.
const ALLOWED_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

/// The four signatures behind those four types.
///
/// This is not a defence against quota abuse. Anyone willing to prepend eight
/// bytes of PNG header defeats it, and what actually bounds abuse is the size
/// cap and the global backstop below. What it buys is that the allowlist above
/// means what it says: `Content-Type` is a claim the caller makes, so without a
/// sniff, SVG (or a zip, or an HTML page) sails through under `image/png` and
/// lands on IPFS under our pin, and the SVG reasoning above quietly stops
/// holding. Signatures only. No dimensions, no decode.
function sniffType(head: Uint8Array): string | null {
  if (head.length >= 8) {
    if (
      head[0] === 0x89 &&
      head[1] === 0x50 &&
      head[2] === 0x4e &&
      head[3] === 0x47 &&
      head[4] === 0x0d &&
      head[5] === 0x0a &&
      head[6] === 0x1a &&
      head[7] === 0x0a
    ) {
      return "image/png";
    }
  }
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) {
    return "image/jpeg";
  }
  // "GIF87a" and "GIF89a" are the only two versions that exist.
  if (head.length >= 6) {
    const tag = String.fromCharCode(...head.subarray(0, 6));
    if (tag === "GIF87a" || tag === "GIF89a") return "image/gif";
  }
  // RIFF....WEBP. The length guard is load-bearing: a 5-byte upload would read
  // past the end here and compare undefined bytes.
  if (head.length >= 12) {
    const riff = String.fromCharCode(...head.subarray(0, 4));
    const webp = String.fromCharCode(...head.subarray(8, 12));
    if (riff === "RIFF" && webp === "WEBP") return "image/webp";
  }
  return null;
}

const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 20;

/// 🔴 TWO BUDGETS, NOT ONE, AND THE SPLIT IS THE POINT. A launch image is
/// uploaded once per token and a profile avatar is uploaded as often as somebody
/// feels like changing their face. On one shared counter that churn spends the
/// budget that /create needs, and the symptom is a creator being told the
/// pinning service is unavailable in the middle of a launch because strangers
/// were cycling their pictures. `?kind=avatar` selects the second bucket;
/// anything else is a launch, so an old caller that sends no parameter keeps the
/// budget it always had.
export type UploadBucket = "launch" | "avatar";

/// NOTE, and it is not a footnote: the per-IP key comes from `x-forwarded-for` /
/// `x-real-ip`, and those are CLIENT-SETTABLE. Unless a fixed upstream proxy
/// overwrites them, a caller rotates the header once per request and this cap
/// never fires. It is a courtesy limit on honest traffic, nothing more.
///
/// The global backstop is the one that holds, because it counts requests rather
/// than callers and there is no header to rotate. Its own caveat: it is global
/// PER PROCESS, so N instances means N times this number.
const MAX_GLOBAL_PER_WINDOW: Record<UploadBucket, number> = {
  launch: Number(process.env.UPLOAD_MAX_GLOBAL_PER_WINDOW) || 200,
  avatar: Number(process.env.UPLOAD_MAX_AVATAR_PER_WINDOW) || 60,
};

const hits = new Map<UploadBucket, Map<string, number[]>>();
const globalHits = new Map<UploadBucket, number[]>();

function globalRateLimited(bucket: UploadBucket): boolean {
  const now = Date.now();
  const recent = (globalHits.get(bucket) ?? []).filter((t) => now - t < WINDOW_MS);
  recent.push(now);
  globalHits.set(bucket, recent);
  return recent.length > MAX_GLOBAL_PER_WINDOW[bucket];
}

function rateLimited(bucket: UploadBucket, ip: string): boolean {
  const now = Date.now();
  let perIp = hits.get(bucket);
  if (!perIp) {
    perIp = new Map();
    hits.set(bucket, perIp);
  }
  const recent = (perIp.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  recent.push(now);
  perIp.set(ip, recent);
  // Rotated headers make this map the memory leak, so sweep it when it grows.
  if (perIp.size > 5000) {
    for (const [k, v] of perIp) if (v.every((t) => now - t >= WINDOW_MS)) perIp.delete(k);
  }
  return recent.length > MAX_PER_WINDOW;
}

export async function POST(req: Request) {
  // Before the counters, deliberately. ark-web has no env file today, so this is
  // the branch every request takes right now, and charging it against the global
  // budget would let someone probing an unconfigured route lock out the first
  // real upload after the JWT lands.
  const jwt = process.env.PINATA_JWT;
  if (!jwt) {
    // Names the variable, carries no value. There is nothing to leak here
    // because there is nothing set.
    return Response.json(
      {error: "image upload not configured (PINATA_JWT missing)"},
      {status: 501},
    );
  }

  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip") ||
    "unknown";
  // Read from the QUERY and not the form, because the limit has to be decided
  // before `req.formData()` buffers the whole body, which is the one thing this
  // route refuses to do for a caller it is about to reject.
  const bucket: UploadBucket =
    new URL(req.url).searchParams.get("kind") === "avatar" ? "avatar" : "launch";
  // Backstop first, then the soft per-IP cap.
  if (globalRateLimited(bucket) || rateLimited(bucket, ip)) {
    return Response.json({error: "rate limited"}, {status: 429});
  }

  // `req.formData()` buffers the ENTIRE body before `file.size` exists, and the
  // App Router has no body limit to fall back on (`bodyParser.sizeLimit` is the
  // Pages router, `serverActions.bodySizeLimit` is Server Actions). So a
  // gigabyte would be held in memory purely to be rejected on the next line.
  //
  // This is a fast path, not a bound. The header is absent under chunked
  // encoding and a liar can send a small one, which is why the real check below
  // stays exactly where it was.
  const declared = Number(req.headers.get("content-length") ?? NaN);
  if (Number.isFinite(declared) && declared > MAX_BYTES + ENVELOPE_SLACK) {
    return Response.json({error: "file too large (max 10 MB)"}, {status: 413});
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return Response.json({error: "expected multipart form-data"}, {status: 400});
  }

  const file = form.get("file");
  if (!(file instanceof File)) {
    return Response.json({error: "no file provided"}, {status: 400});
  }
  if (file.size === 0) {
    return Response.json({error: "empty file"}, {status: 400});
  }
  if (file.size > MAX_BYTES) {
    return Response.json({error: "file too large (max 10 MB)"}, {status: 413});
  }
  // A MISSING type is rejected too. An empty Content-Type would otherwise slip
  // any blob past a `Set.has` check.
  if (!file.type || !ALLOWED_TYPES.has(file.type)) {
    return Response.json({error: "unsupported or missing image type"}, {status: 415});
  }

  const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const sniffed = sniffType(head);
  if (!sniffed || !ALLOWED_TYPES.has(sniffed)) {
    return Response.json({error: "file is not a png, jpeg, gif or webp"}, {status: 415});
  }

  const pinataForm = new FormData();
  pinataForm.append("file", file, file.name || "image");

  // THE DESCRIPTION RIDES THE IMAGE PIN, and it rides it because there is
  // nowhere else for it to go. The deployed pad's `TokenMeta` is four strings -
  // imageURI, website, twitter, telegram - and there is no fifth slot. The v4
  // Portal has one, and no v4 Portal is deployed.
  //
  // Keyed to the image CID rather than to the token address ON PURPOSE: the CID
  // is what the chain already knows. A token's `logo()` returns `ipfs://<cid>`,
  // so anything that can read the token can find this without a second index to
  // keep in step with the pad.
  //
  // 🔴 THIS IS OFF CHAIN AND IT IS MUTABLE BY WHOEVER HOLDS THE PINATA KEY,
  // which is us. It is not a promise the way `imageURI` is a promise. The UI
  // must never present it as written into the token, and when a v4 Portal ships
  // the description belongs in the launch event instead, where it is signed by
  // the creator and nobody can edit it afterwards. This is a place to keep it
  // until then, not the answer.
  const description = (form.get("description") ?? "").toString().trim().slice(0, MAX_DESCRIPTION);
  if (description) {
    pinataForm.append(
      "pinataMetadata",
      JSON.stringify({name: file.name || "image", keyvalues: {description}}),
    );
  }

  // The legacy pinning endpoint, on purpose. It takes the same JWT, it is the
  // path already proven in production by the sibling app, and the v3 upload
  // endpoint answers a different shape (`data.cid` rather than `IpfsHash`) that
  // cannot be verified here without a JWT to try it against.
  let res: Response;
  try {
    res = await fetch("https://api.pinata.cloud/pinning/pinFileToIPFS", {
      method: "POST",
      headers: {Authorization: `Bearer ${jwt}`},
      body: pinataForm,
    });
  } catch {
    return Response.json({error: "pinata unreachable"}, {status: 502});
  }

  if (!res.ok) {
    // Upstream detail goes to the server log and nowhere near the response, so a
    // caller cannot probe our plan, our quota or our account through it. The
    // body is Pinata's own error text, which never echoes the Authorization
    // header, and it is truncated so a hostile or broken upstream cannot flood
    // the log.
    console.error("pinata upload failed:", res.status, (await res.text()).slice(0, 300));
    return Response.json({error: "image pinning failed"}, {status: 502});
  }

  // `res.ok` is not a promise that the body is JSON. A 200 carrying an HTML
  // interstitial - a proxy, a CDN error page, a captive portal on the way out -
  // makes this throw, and an uncaught throw hands the answer to the framework:
  // 500, with a stack in the log and nothing the caller can act on. That would
  // be the one dishonest status this route returns, because every other failure
  // here is a deliberate one the create page knows how to explain. It is an
  // upstream failure like the others, so it gets the same 502 and the same
  // message, which is exactly true of it: no CID came back.
  let data: {IpfsHash?: string};
  try {
    data = (await res.json()) as {IpfsHash?: string};
  } catch {
    return Response.json({error: "no CID returned by pinata"}, {status: 502});
  }
  if (!data.IpfsHash) {
    return Response.json({error: "no CID returned by pinata"}, {status: 502});
  }

  return Response.json({uri: `ipfs://${data.IpfsHash}`, cid: data.IpfsHash});
}
