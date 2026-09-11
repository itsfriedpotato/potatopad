/// Mines the hook salt a v4 launch cannot go without.
///
/// WHY THIS EXISTS. `ArgusV4HookedPortal.launch()` takes `hookSalt` as a
/// caller-supplied parameter, and the hook's constructor refuses to exist at an
/// address whose low 14 bits are not `0x2044`. A launch with an unmined salt
/// reverts twice over, so **nothing launches on the hooked line without this
/// call**. It is not an optimisation.
///
/// WHY ON THE SERVER RATHER THAN IN THE BROWSER, which is the real decision
/// here. Three reasons, in the order they decided it:
///
///   1. 🔴 THIS REPOSITORY HAS ALREADY LOST A WEB WORKER SILENTLY. Workers have
///      shipped as raw `.ts` with the build passing and the worker never
///      starting. The median mine is ~70ms and the tail is unbounded, so it
///      cannot run on the main thread, which leaves a Worker - and a miner that
///      never starts is a launch that never happens, with nothing on screen to
///      say why.
///   2. IT REUSES THE REFERENCE IMPLEMENTATION RATHER THAN PORTING IT.
///      `contracts-ark/tools/hook-salt-miner/` is dependency-free, cross-checked
///      against the Portal on a fork, and carries nine failure diagnoses. A port
///      is a second copy of a derivation that must agree with the contract
///      exactly, and the handoff's own warning is that a miner which rebuilds
///      rather than reads produces salts the Portal rejects for a reason no
///      error message can explain.
///   3. THE THREE READS NEED AN RPC ANYWAY, and this app already keys its
///      endpoint server-side.
///
/// WHAT IT DOES NOT DO. It does not sign, send, or hold anything. It answers a
/// question about addresses. The salt it returns is wrapped with the caller's
/// address by the contract itself, so publishing it here changes nothing: a raw
/// salt in the mempool would let somebody take the address first, and
/// `keccak256(abi.encode(msg.sender, hookSalt))` is what makes that useless.
import {NextRequest} from "next/server";

// 🔴 A COPY, AND THE COPY IS PINNED. The first version imported straight out of
// `contracts-ark/tools/hook-salt-miner/`, which is where the reference
// implementation lives and where it should be read from. Turbopack refuses to
// resolve outside the app root, so the choice was a copy or a browser port, and
// a port is a second implementation of a derivation that must agree with the
// contract exactly.
//
// A copy is a second implementation too, which is the whole objection to it. The
// difference is that a copy can be PROVEN identical, and `lib/hookSalt.test.ts`
// does exactly that: it hashes these three files against the originals and goes
// red the moment they differ. Two copies that agree only while somebody
// remembers is the failure; two copies with a test between them is a mirror.
import {diagnose, mineHookSalt, REQUIRED} from "@/lib/hookSalt/hook-salt-miner.mjs";
import {ARC_RPCS, withArcRpc} from "@/lib/rpcEndpoints";
import {
    hookInitCodeHash,
    hookInitCodeHashQuoted,
    predictHook,
    predictHookQuoted,
    predictSplitter,
} from "@/lib/hookSalt/portal-reads.mjs";
import {rateLimited, tooMany} from "@/lib/apiGuard";

export const runtime = "nodejs";
/// Never cached. The answer depends on chain state (`predictSplitter` walks the
/// nonce sequence) and on a random search origin, so two identical requests
/// legitimately differ and a cached salt could be one somebody already took.
export const dynamic = "force-dynamic";

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const BYTES32 = /^0x[0-9a-fA-F]{64}$/;

/// The mean is 16,384 and the median ~11,357, but the distribution is geometric
/// so the tail has no bound. This is a refusal, not a budget: a request that has
/// not landed in 2,000,000 tries is a wrong `initCodeHash` far more often than it
/// is bad luck, and the caller is better served by being told to re-read than by
/// waiting.
const MAX_TRIES = 2_000_000;

export async function POST(req: NextRequest) {
    // 🔴 RATE LIMITED, because one request here is many upstream calls.
    // See lib/apiGuard.ts: this route had no limit of any kind, and the
    // walk behind it is paid for with our keyed RPC quota, not the
    // caller's. The global cap is what bounds the bill.
    if (rateLimited("hook-salt", req, {globalPerWindow: 60, perIpPerWindow: 10})) {
        return tooMany();
    }

    // 🔴 EVERY ENDPOINT, NOT ONE, AND THIS ROUTE IS WHY THE LIST EXISTS.
    // A launch cannot happen without a mined salt, and the private endpoint's
    // quota running out produced exactly "could not reach Arc to read the
    // Portal" here - a launch blocked for a reason the message did not name.
    if (ARC_RPCS.length === 0) {
        return Response.json({error: "no Arc RPC configured on this deployment"}, {status: 503});
    }

    let body: {
        portal?: string;
        creator?: string;
        tokenSalt?: string;
        buyTaxBps?: number;
        sellTaxBps?: number;
        quoteAsset?: string;
    };
    try {
        body = await req.json();
    } catch {
        return Response.json({error: "body is not JSON"}, {status: 400});
    }

    const {portal, creator, tokenSalt} = body;
    const buyTaxBps = Number(body.buyTaxBps);
    const sellTaxBps = Number(body.sellTaxBps);

    // Validated here rather than trusted, because every one of these goes into a
    // derivation whose only failure mode on chain is a bare `HookDeployFailed()`.
    if (!portal || !ADDRESS.test(portal)) return bad("portal is not an address");
    if (!creator || !ADDRESS.test(creator)) return bad("creator is not an address");
    if (!tokenSalt || !BYTES32.test(tokenSalt)) return bad("tokenSalt is not a bytes32");
    // PORTAL #6 ONLY. Its hook's init code carries the launch's quote, so a
    // quote here selects #6's four-argument reads, and its absence the
    // three-argument ones every older hooked Portal answers. The create page
    // sends it off the Portal's own `LAUNCH_STRUCT_WORDS()`. A wrong choice
    // cannot mine a usable salt either way: #6 has no three-argument hash and
    // #5 no four-argument one, so the mismatch reverts instead of answering.
    const quoteAsset = body.quoteAsset;
    if (quoteAsset !== undefined && (typeof quoteAsset !== "string" || !ADDRESS.test(quoteAsset))) {
        return bad("quoteAsset is not an address");
    }
    // 🔴 BOTH LEGS, VALIDATED SEPARATELY AND THEN AS A PAIR. They are
    // two independent immutables on the hook and both enter its creation code,
    // so both enter the address this mines for. A request that omits one does
    // not mine a salt for a symmetric launch - it mines for `NaN`.
    for (const [name, v] of [["buyTaxBps", buyTaxBps], ["sellTaxBps", sellTaxBps]] as const) {
        // 1000, matching `ArgusV4HookedPortal.MAX_TAX_BPS`. The ceiling is the
        // CREATOR'S cut; the pool's own 1% sits on top, so a trader pays up to
        // 11%. This was 900 and is the kind of number that has to move with the
        // contract - a stale ceiling here refuses a launch the chain accepts.
        if (!Number.isInteger(v) || v < 0 || v > 1000) {
            return bad(`${name} must be a whole number from 0 to 1000`);
        }
    }
    // The pad refuses a launch that taxes neither side. Refused here too, so the
    // caller is told why instead of paying for a reverted launch.
    if (buyTaxBps === 0 && sellTaxBps === 0) {
        return bad("a launch must tax at least one side: set a buy or a sell tax above 0");
    }

    try {
        // THE THREE READS, IN ORDER, AND THE HASH IS ASKED FOR RATHER THAN BUILT.
        // The splitter's address enters the hook's init code, so it has to be
        // read before the hash, and the hash has to come from the Portal or the
        // salt is mined against a reconstruction.
        // The three reads travel TOGETHER on one endpoint. Splitting them across
        // a fallback boundary would let the splitter come from one node and the
        // init code hash from another, and a salt mined across two views of the
        // chain is a salt for a hook neither of them would deploy.
        const {splitter, initCodeHash} = await withArcRpc(async (rpcUrl) => {
            const sp = await predictSplitter(rpcUrl, portal, creator, tokenSalt);
            return {
                splitter: sp,
                initCodeHash: quoteAsset
                    ? await hookInitCodeHashQuoted(rpcUrl, portal, sp, buyTaxBps, sellTaxBps, quoteAsset)
                    : await hookInitCodeHash(rpcUrl, portal, sp, buyTaxBps, sellTaxBps),
            };
        });

        const startedAt = Date.now();
        const mined = mineHookSalt(
            {portal, creator, initCodeHash},
            {maxTries: MAX_TRIES},
        );
        const elapsedMs = Date.now() - startedAt;

        if (!mined?.hookSalt) {
            return Response.json(
                {
                    error: "no salt found",
                    detail:
                        `Searched ${MAX_TRIES.toLocaleString()} candidates without landing on the ` +
                        "required mask. At a 1-in-16,384 target that is far more likely to be a " +
                        "stale init code hash than bad luck. Re-read the Portal and try again.",
                },
                {status: 504},
            );
        }

        // 🔴 THE PORTAL IS ASKED TO AGREE, AND THAT IS THE POINT OF THIS ROUTE
        // RATHER THAN A LIBRARY CALL. Everything above is arithmetic this
        // process did to itself; `predictHook` is the contract's own answer.
        // If they disagree, the salt is refused HERE, where the message can say
        // so, instead of on chain where all four salt mistakes revert
        // identically as a bare `HookDeployFailed()`.
        const fromPortal = await withArcRpc((rpcUrl) =>
            quoteAsset
                ? predictHookQuoted(
                      rpcUrl,
                      portal,
                      creator,
                      tokenSalt,
                      mined.hookSalt,
                      buyTaxBps,
                      sellTaxBps,
                      quoteAsset,
                  )
                : predictHook(rpcUrl, portal, creator, tokenSalt, mined.hookSalt, buyTaxBps, sellTaxBps),
        );
        // BOTH HALVES, AND THEY ANSWER DIFFERENT QUESTIONS. `valid` is the
        // Portal's own verdict on the mask, which is the check the hook's
        // constructor will make; the address comparison is whether we and the
        // Portal derived the SAME hook at all. A salt can be valid for an
        // address this process did not predict, and that is the stale-init-code
        // case, so neither check subsumes the other.
        const sameAddress =
            String(fromPortal?.hook ?? "").toLowerCase() === String(mined.hook).toLowerCase();
        const agreed = sameAddress && fromPortal?.valid === true;

        if (!agreed) {
            return Response.json(
                {
                    error: "the Portal does not agree with the mined address",
                    detail:
                        "The salt was mined against an init code hash the Portal no longer " +
                        "produces, so the launch would revert. This is what a hook change looks " +
                        "like from here. Nothing was sent.",
                    mined: mined.hook,
                    fromPortal: fromPortal?.hook,
                    portalSaysValid: fromPortal?.valid,
                    sameAddress,
                },
                {status: 409},
            );
        }

        return Response.json({
            hookSalt: mined.hookSalt,
            hook: mined.hook,
            splitter,
            initCodeHash,
            tries: mined.tries,
            elapsedMs,
            // The provenance the caller must send back with a salt. `diagnose`
            // needs it to tell "you changed the tax" from "the Portal moved",
            // and without it every failure collapses to PROVENANCE_MISSING.
            minedFor: {
                portal,
                creator,
                tokenSalt,
                buyTaxBps,
                sellTaxBps,
                ...(quoteAsset ? {quoteAsset} : {}),
                initCodeHash,
            },
            requiredMask: `0x${REQUIRED.toString(16)}`,
        });
    } catch (e) {
        // Upstream detail goes to the log, never to the caller.
        console.error("hook-salt mine failed:", (e as Error)?.message?.slice(0, 300));
        return Response.json({error: "could not reach Arc to read the Portal"}, {status: 502});
    }
}

function bad(message: string) {
    return Response.json({error: message}, {status: 400});
}

/// Re-check a salt the caller already holds, without mining.
///
/// Exists because a salt goes stale for five different reasons and they all
/// revert the same way on chain. `diagnose` names which one, off chain, before
/// the creator pays for a failed launch.
export async function PUT(req: NextRequest) {
    let body: {now?: Record<string, unknown>; minedFor?: Record<string, unknown>};
    try {
        body = await req.json();
    } catch {
        return Response.json({error: "body is not JSON"}, {status: 400});
    }
    if (!body.now) return bad("missing `now`");
    // `diagnose` answers PROVENANCE_MISSING for an absent `minedFor`, which is a
    // real and useful verdict rather than an error, so it is passed through.
    return Response.json(diagnose(body.now, (body.minedFor ?? {}) as object));
}
