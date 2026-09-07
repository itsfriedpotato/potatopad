/**
 * WHAT PRODUCTION CODE SENDS.
 *
 * A double answering an extra selector is only a lie if something ASKS. This
 * module builds the set of selectors `src/` can put on the wire, and it is the
 * term that separates a harmless test-only recorder - `lastCaller()`,
 * `modifyCalls()` - from the defect this census hunts.
 *
 * Two sources, both mechanical:
 *
 *   1. Every interface DECLARED IN `src/`. Solidity can only send what the
 *      interface declares, so `methodIdentifiers` of the compiled interface is
 *      exactly the reachable set through that slot.
 *   2. The ERC-20/721 surfaces `src/` reaches through OpenZeppelin, which are
 *      compiled into `out/` from `lib/` and so are artifacts too.
 *
 * Deliberately NOT a source: any interface declared under `test/`. A test
 * inventing a signature is the thing being measured, not evidence about what
 * production sends.
 */

/** Interfaces declared in src/ - the slots production calls through. */
export function productionInterfaces(artifacts) {
    return artifacts.filter((a) => a.area === "src" && a.deployedSize <= 2 && a.selectors.size > 0);
}

/**
 * The OZ token surfaces `src/` reaches through. Named explicitly rather than
 * globbed out of `lib/`: vendoring pulls in hundreds of contracts nothing here
 * calls, and a set that large would classify every ERC-20 double in the tree as
 * production-reachable on the strength of code that is not in this build.
 */
const OZ_SURFACES = ["IERC20", "IERC20Metadata", "IERC721", "IERC1271", "IERC20Permit"];

export function ozInterfaces(artifacts) {
    return artifacts.filter((a) => a.area === "lib" && OZ_SURFACES.includes(a.name));
}

/**
 * @returns {Map<string, {sig: string, via: string[]}>} selector -> what declares it
 */
export function sentByProduction(artifacts) {
    const sent = new Map();
    for (const iface of [...productionInterfaces(artifacts), ...ozInterfaces(artifacts)]) {
        for (const [sel, sig] of iface.selectors) {
            if (!sent.has(sel)) sent.set(sel, {sig, via: []});
            sent.get(sel).via.push(iface.name);
        }
    }
    return sent;
}
