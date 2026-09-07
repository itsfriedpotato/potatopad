#!/usr/bin/env node
/**
 * Refresh `tools/census/onchain-cache.json` - the real surfaces of the
 * contracts this repo does not compile.
 *
 * Separate from the census itself and committed as data, so the census runs
 * offline and reproducibly, and so a reviewer can see the block every reading
 * was taken at rather than trusting a number in prose.
 *
 *   ARC_RPC_URL=... node tools/census/refresh-onchain.mjs
 */

import fs from "node:fs";
import {loadArtifacts} from "./lib/artifacts.mjs";
import {refresh, saveCache} from "./lib/onchain.mjs";
import {SLOT_REAL} from "./lib/subjects.mjs";

/** Read the address book out of the repo's own constants rather than retyping it. */
function addressBook() {
    const grab = (file) => {
        const src = fs.readFileSync(file, "utf8");
        const out = {};
        const re = /address\s+internal\s+constant\s+(\w+)\s*=\s*(0x[0-9a-fA-F]{40})/g;
        let m;
        while ((m = re.exec(src)) !== null) out[m[1]] = m[2];
        return out;
    };
    const v3 = grab("test/utils/Arc.sol");
    const v4 = grab("test/utils/ArcV4.sol");
    // The live pads, from the keeper's own seed file. Needed because a pad role
    // can be a contract this repo does not compile - `ArkPortal` is deployed,
    // retired and NOT in `src/`, so `arkFeeBps()` has no local artifact and can
    // only be cleared against the deployment.
    const padFile = "tools/keeper/pads.json";
    const pads = fs.existsSync(padFile) ? JSON.parse(fs.readFileSync(padFile, "utf8")).pads : [];
    return {
        ...(pads.length ? {ARGUS_PAD: pads[0], ARK_PAD: pads[1], UNLISTED_PAD: pads[2]} : {}),
        // Arc's two modelled precompiles, and the first unmodelled one. The
        // shim in test/utils/Fixtures.sol is etched over NATIVE, not over
        // `0x3600`, so this is the address its fidelity is actually about.
        ARC_NATIVE_PRECOMPILE: "0x1800000000000000000000000000000000000000",
        ARC_BLOCKLIST_PRECOMPILE: "0x1800000000000000000000000000000000000001",
        ARC_FIRST_UNMODELLED: "0x1800000000000000000000000000000000000002",
        V3_FACTORY: v3.V3_FACTORY,
        NPM: v3.NPM,
        REF_POOL: v3.REF_POOL,
        SWAP_ROUTER_02: v3.SWAP_ROUTER_02,
        UNIVERSAL_ROUTER: v3.UNIVERSAL_ROUTER,
        USDC_3600: v3.USDC,
        V4_POOL_MANAGER: v4.POOL_MANAGER,
        V4_POSITION_MANAGER: v4.POSITION_MANAGER,
        V4_STATE_VIEW: v4.STATE_VIEW,
        PERMIT2: v4.PERMIT2,
    };
}

const url = process.env.ARC_RPC_URL;
if (!url) {
    console.error("ARC_RPC_URL is not set. This script reads real deployments; it has no offline mode.");
    process.exit(2);
}

const artifacts = loadArtifacts();

// Everything worth asking the chain about: every selector any production slot
// backed by a deployment declares, plus everything the shim answers, plus the
// two negative controls.
const selectors = new Map();
const chainSlots = new Set(
    Object.entries(SLOT_REAL)
        .filter(([, v]) => v.kind === "chain")
        .map(([k]) => k)
);
for (const a of artifacts) {
    const relevant =
        (a.area === "src" && chainSlots.has(a.name)) ||
        (a.area === "test" && ["ArcNativeUsdcShim", "ArcPrecompiles"].includes(a.name));
    if (!relevant) continue;
    for (const [sel, sig] of a.selectors) selectors.set(sel, sig);
}

// Every ERC-20 selector, so the shim can be compared against the real 0x3600
// across the whole standard surface rather than only where it already agrees.
for (const a of artifacts) {
    if (a.area === "lib" && ["IERC20", "IERC20Metadata"].includes(a.name)) {
        for (const [sel, sig] of a.selectors) selectors.set(sel, sig);
    }
}

// EVERY SELECTOR THE KEEPER SENDS. A role can be a contract this repo does not
// compile - `ArkPortal` is deployed and retired and lives in no `src/` file -
// so `arkFeeBps()` can only be cleared, or convicted, against the deployment.
// The keeper lives on the `remediate/keeper-in-kind-refusal` line only. On the
// hooked branch there is no keeper and no lane B, so this block is skipped
// rather than crashing a census that has plenty else to measure.
if (fs.existsSync("tools/keeper/lib/abi.mjs")) {
    const {SEL} = await import("../keeper/lib/abi.mjs");
    const src = fs.readFileSync("tools/keeper/lib/abi.mjs", "utf8");
    const start = src.indexOf("export const SEL");
    const table = src.slice(start, src.indexOf("\n};", start));
    const re = /^\s*(\w+):\s*sig4\("([^"]+)"\)/gm;
    let m;
    while ((m = re.exec(table)) !== null) selectors.set(SEL[m[1]], m[2]);
}

// NEGATIVE CONTROLS. If either of these comes back "present" on any contract,
// the instrument is finding functions that cannot exist and the run is void.
selectors.set("0x3b6f2457", "thisFunctionCannotExist(uint256)");
selectors.set("0xdeadbe01", "censusNegativeControl()");

console.error(`probing ${Object.keys(addressBook()).length} contracts x ${selectors.size} selectors ...`);
const cache = await refresh(url, addressBook(), selectors);
saveCache(cache);
console.error(`wrote tools/census/onchain-cache.json at block ${BigInt(cache.block)} chain ${BigInt(cache.chainId)}`);

// Control check, printed loudly.
let bad = 0;
for (const [label, row] of Object.entries(cache.contracts)) {
    for (const nc of ["0x3b6f2457", "0xdeadbe01"]) {
        const r = row.selectors[nc];
        if (r?.answers || r?.push4) {
            console.error(`🔴 NEGATIVE CONTROL FIRED: ${label} appears to have ${r.sig}`);
            bad++;
        }
    }
}
console.error(bad === 0 ? "negative controls: clean on every contract" : `negative controls: ${bad} FIRED - readings are not trustworthy`);
process.exit(bad === 0 ? 0 : 1);
