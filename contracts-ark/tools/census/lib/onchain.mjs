/**
 * THE REAL SURFACE OF A CONTRACT THIS REPO DOES NOT COMPILE.
 *
 * Uniswap's v3 and v4 deployments, Permit2 and Arc's `0x3600` USDC precompile
 * have no artifact in `out/`, so "what does the real one answer" has to be
 * asked of the chain. Two methods, and they fail differently:
 *
 *   PUSH4  the 4 bytes appearing in the deployed runtime code. `test/utils/
 *          ArcV4.sol` already records why this is WEAKER THAN IT LOOKS -
 *          `isValidSignature(bytes32,bytes)` 0x1626ba7e is present in the
 *          PositionManager's bytecode as the ERC-1271 magic RETURN value and
 *          calling it still reverts. So a PUSH4 hit is evidence of a constant,
 *          not proof of a function.
 *   CALL   `eth_call` with the bare selector. Answers settle it; reverts do
 *          not, because a function that exists can revert on bad arguments and
 *          most of these take arguments.
 *
 * Used together they bracket the answer, and this census only ever leans on the
 * direction where both are strong: ABSENT from the bytecode AND reverting is
 * good evidence the contract does not have the function. That is the direction
 * the defect class needs - proving a double answers something the real contract
 * does not.
 *
 * Results are cached to disk so a census re-run is reproducible without the
 * network, and every cached row carries the block it was read at.
 */

import fs from "node:fs";
import path from "node:path";

import {zeroCalldata} from "./encode.mjs";

export const CACHE = path.join("tools", "census", "onchain-cache.json");

export function loadCache() {
    if (!fs.existsSync(CACHE)) return {chainId: null, block: null, contracts: {}};
    return JSON.parse(fs.readFileSync(CACHE, "utf8"));
}

export function saveCache(c) {
    fs.writeFileSync(CACHE, `${JSON.stringify(c, null, 2)}\n`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * One RPC call, with backoff.
 *
 * 🔴 A 429 IS NOT A RESULT. This endpoint rate-limits, and a transport denial
 * that reaches the caller as an exception is indistinguishable, in a summary,
 * from "the contract does not have that function" - which is the exact reading
 * this census must never get wrong, since absence is the direction it draws
 * conclusions in. So a 429 or a 5xx is retried with backoff and, if it still
 * will not answer, thrown by a path that says TRANSPORT rather than returning
 * anything a verdict could be built on.
 */
async function rpc(url, method, params, tries = 6) {
    let waitMs = 400;
    for (let i = 0; i < tries; i++) {
        let r;
        try {
            r = await fetch(url, {
                method: "POST",
                headers: {"content-type": "application/json"},
                body: JSON.stringify({jsonrpc: "2.0", id: 1, method, params}),
            });
        } catch (e) {
            if (i === tries - 1) throw new Error(`TRANSPORT ${method}: ${e.message}`);
            await sleep(waitMs);
            waitMs *= 2;
            continue;
        }
        if (r.status === 429 || r.status >= 500) {
            if (i === tries - 1) throw new Error(`TRANSPORT ${method}: HTTP ${r.status} after ${tries} tries`);
            await sleep(waitMs);
            waitMs *= 2;
            continue;
        }
        if (!r.ok) throw new Error(`TRANSPORT ${method}: HTTP ${r.status}`);
        const j = await r.json();
        if (j.error && method !== "eth_call") throw new Error(`${method}: ${j.error.message}`);
        return j;
    }
    throw new Error(`TRANSPORT ${method}: exhausted retries`);
}

/** PUSH4 <sel> - how solc emits a dispatcher comparison. */
export const hasPush4 = (code, sel) => code.includes(`63${sel.slice(2).toLowerCase()}`);

/**
 * Refresh the cache for `addresses` against `selectors`.
 * @param {string} url  Arc RPC
 * @param {Record<string,string>} addresses  label -> address
 * @param {Map<string,string>} selectors     selector -> signature
 */
export async function refresh(url, addresses, selectors, paceMs = 60) {
    const chainId = (await rpc(url, "eth_chainId", [])).result;
    const block = (await rpc(url, "eth_blockNumber", [])).result;
    const cache = {chainId, block, readAt: new Date().toISOString(), contracts: {}};

    for (const [label, address] of Object.entries(addresses)) {
        const code = (await rpc(url, "eth_getCode", [address, "latest"])).result ?? "0x";

        // 🔴 A PROXY HIDES ITS DISPATCHER. `0x3600` is a proxy, so scanning its
        // own runtime code for PUSH4 finds nothing and would report every ERC-20
        // function as absent. Follow EIP-1967 and scan the implementation too.
        const implSlot = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";
        const raw = (await rpc(url, "eth_getStorageAt", [address, implSlot, "latest"])).result ?? "0x";
        const implAddr = raw.length === 66 && !/^0x0{64}$/.test(raw) ? `0x${raw.slice(26)}` : null;
        const implCode = implAddr ? ((await rpc(url, "eth_getCode", [implAddr, "latest"])).result ?? "0x") : "0x";

        const row = {
            address,
            codeBytes: (code.length - 2) / 2,
            implementation: implAddr,
            implBytes: (implCode.length - 2) / 2,
            selectors: {},
        };

        // A SHAPED NEGATIVE CONTROL, one per argument arity seen below. What a
        // call to a function this contract certainly does NOT have looks like -
        // so a revert can be compared against it instead of guessed at.
        const controlOf = async (sig) => {
            const shaped = sig.replace(/^[^(]+/, "censusNoSuchFunction");
            const res = await rpc(url, "eth_call", [{to: address, data: zeroCalldata("0xdeadbe01", shaped)}, "latest"]);
            await sleep(paceMs);
            return {revert: res.error?.message ?? null, revertData: res.error?.data ?? null, answers: !res.error};
        };
        const controlCache = new Map();

        for (const [sel, sig] of selectors) {
            const push4 = hasPush4(code, sel) || hasPush4(implCode, sel);
            // A WELL-FORMED call, arguments zeroed. See lib/encode.mjs for why a
            // bare selector is not an acceptable probe.
            const res = await rpc(url, "eth_call", [{to: address, data: zeroCalldata(sel, sig)}, "latest"]);
            row.selectors[sel] = {
                sig,
                push4,
                answers: !res.error,
                revert: res.error ? (res.error.message ?? "reverted") : null,
                revertData: res.error?.data ?? null,
            };

            // Only needed when the call did not answer: is this revert the same
            // one a definitely-absent function produces?
            if (res.error) {
                const shape = sig.slice(sig.indexOf("("));
                if (!controlCache.has(shape)) controlCache.set(shape, await controlOf(sig));
                const ctl = controlCache.get(shape);
                row.selectors[sel].sameAsAbsentControl =
                    !ctl.answers && ctl.revert === row.selectors[sel].revert && ctl.revertData === row.selectors[sel].revertData;
            }
            await sleep(paceMs);
        }
        cache.contracts[label] = row;
    }
    return cache;
}

/**
 * The verdict for one (contract, selector), from cache.
 *
 *   "present"  - it answers, or the 4 bytes are in a dispatcher (proxy
 *                implementation included)
 *   "absent"   - not in either bytecode AND a well-formed zero-argument call
 *                reverts. The direction this census draws conclusions in, and
 *                the one both methods are strong in together.
 *   "unknown"  - not cached
 */
export function verdict(cache, label, sel) {
    const c = cache.contracts?.[label];
    const row = c?.selectors?.[sel];
    if (!row) return "unknown";
    if (row.answers) return "present";
    if (row.push4) return "present"; // weak, and never used to claim absence

    // IS THE BYTECODE CHANNEL EVEN ALIVE ON THIS CONTRACT? On `0x3600` it is
    // not: the proxy forwards by a scheme that leaves no PUSH4 dispatcher and
    // the EIP-1967 slot is empty, so PUSH4 is false for every selector
    // INCLUDING the ones the contract demonstrably answers. Letting a blind
    // channel vote "absent" is how `balanceOf` got reported as missing from
    // USDC on the first run of this instrument.
    const push4Alive = Object.values(c.selectors).some((r) => r.push4 && r.answers);

    if (push4Alive) return "absent"; // both channels agree, and both can see

    // Only the call channel spoke. A zero-argument call to a function that DOES
    // exist can revert on its arguments - `transfer(0x0, 0)` is rejected by
    // every sane ERC-20 - so a revert alone proves nothing. Unless it is
    // byte-identical to the revert a function known to be absent produces.
    if (row.sameAsAbsentControl === true) return "absent";
    return "inconclusive";
}
