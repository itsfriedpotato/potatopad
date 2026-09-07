/// A launch's description, looked up by the CID of its image.
///
/// WHY THIS ENDPOINT EXISTS AT ALL, AND WHY IT SHOULD NOT EXIST FOR LONG.
/// The deployed pad's `TokenMeta` is four strings - `imageURI`, `website`,
/// `twitter`, `telegram` - and there is no fifth slot. `ArgusV4Portal` has one,
/// `description`, and no v4 Portal is deployed. So a description typed on
/// /create has nowhere on chain to go, and rides the image's Pinata pin as a
/// keyvalue instead.
///
/// KEYED TO THE IMAGE CID, WHICH IS THE POINT. A token's `logo()` returns
/// `ipfs://<cid>`, so the chain already publishes the only identifier this needs
/// and there is no second index to drift out of step with the pad.
///
/// 🔴 IT IS OFF CHAIN AND WE CAN EDIT IT. Whoever holds the Pinata key can
/// change a description after launch, which is exactly what `imageURI` cannot
/// do. Callers must not present it the way they present the image. When a v4
/// Portal ships, the description belongs in the launch event, signed by the
/// creator and beyond our reach, and this route should be deleted rather than
/// kept as a fallback - two sources for one string is how they disagree.
///
/// The JWT never leaves the server. The browser asks this route, this route
/// asks Pinata.
import {NextRequest} from "next/server";

export const runtime = "nodejs";
/// Descriptions do not change, and the ones that do are ours changing them.
/// Cached hard so a token page that renders a hundred cards does not become a
/// hundred Pinata calls.
export const revalidate = 300;

/// The same bound `/create` and the upload route enforce. Re-applied because a
/// value that arrived through a third party is an input again.
const MAX_DESCRIPTION = 280;

/// Bare base58 v0 or base32 v1. Anything else is not a CID and is refused
/// before it can be interpolated into an upstream query string.
const CID = /^[A-Za-z0-9]{46,62}$/;

export async function GET(req: NextRequest) {
    const cid = (req.nextUrl.searchParams.get("cid") ?? "").trim();
    if (!CID.test(cid)) {
        return Response.json({error: "bad cid"}, {status: 400});
    }

    const jwt = process.env.PINATA_JWT;
    // NOT an error. A deployment with no pinning configured has no descriptions,
    // which is a legitimate empty answer rather than a fault, and a caller
    // rendering a card should not have to tell the two apart.
    if (!jwt) return Response.json({description: ""});

    let res: Response;
    try {
        res = await fetch(
            `https://api.pinata.cloud/data/pinList?status=pinned&hashContains=${cid}&pageLimit=1`,
            {headers: {Authorization: `Bearer ${jwt}`}},
        );
    } catch {
        return Response.json({error: "pinata unreachable"}, {status: 502});
    }

    if (!res.ok) {
        // Upstream detail goes to the log and nowhere near the response, so a
        // caller cannot probe our plan or our quota through it.
        console.error("pinata pinList failed:", res.status, (await res.text()).slice(0, 300));
        return Response.json({error: "lookup failed"}, {status: 502});
    }

    let body: {rows?: {metadata?: {keyvalues?: Record<string, unknown>}}[]} = {};
    try {
        body = (await res.json()) as typeof body;
    } catch {
        return Response.json({error: "lookup failed"}, {status: 502});
    }

    const raw = body.rows?.[0]?.metadata?.keyvalues?.description;
    const description = typeof raw === "string" ? raw.trim().slice(0, MAX_DESCRIPTION) : "";
    return Response.json({description});
}
