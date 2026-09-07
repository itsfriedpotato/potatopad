/**
 * LANE A2 - SUBSTITUTION BY `vm.etch`, WHICH THE TYPE SYSTEM CANNOT SEE.
 *
 * Solidity normally protects this repo from the defect this census hunts: a
 * double reaches production through a DECLARED interface, and the same
 * interface constrains the real contract, so the two cannot drift apart without
 * the compiler noticing. `lib/subjects.mjs` and lane A1 lean on exactly that.
 *
 * `vm.etch` removes the protection. It installs a double's runtime code AT A
 * REAL ADDRESS, so the double stands in for a specific deployed contract with
 * no type relating them at all - which is the same freedom the JavaScript fake
 * had when it answered `rewardMode()` for a contract that has no `rewardMode()`.
 *
 * So every etch site is enumerated and the double's surface is compared against
 * whatever really lives at that address.
 */

import fs from "node:fs";
import {walkSol, decomment} from "./sources.mjs";

/** Address expressions in this tree, mapped to the cache label for the real thing. */
export const ETCH_TARGET = {
    "ArgusUnits.USDC": {label: "USDC_3600", note: "Arc's ERC-20 view onto native USDC"},
    NATIVE: {label: "ARC_NATIVE_PRECOMPILE", note: "Arc's native-balance precompile"},
    NATIVE_PRECOMPILE: {label: "ARC_NATIVE_PRECOMPILE", note: "Arc's native-balance precompile"},
    BLOCKLIST: {label: "ARC_BLOCKLIST_PRECOMPILE", note: "Arc's sanctions blocklist precompile"},
};

/**
 * `vm.etch(<target>, address(new <Double>()).code)` and the `""` / variable
 * forms. The `""` form DELETES code and is recorded but never diffed: erasing a
 * contract is not impersonating one.
 */
export function etchSites(dirs = ["test"]) {
    const sites = [];
    for (const dir of dirs) {
        if (!fs.existsSync(dir)) continue;
        for (const file of walkSol(dir)) {
            const raw = fs.readFileSync(file, "utf8");
            const src = decomment(raw);
            // BOTH CASINGS. `test/utils/Fixtures.sol` - which installs the two
            // Arc precompile shims, the most consequential substitutions in the
            // tree - reaches the cheatcode through a `Vm private constant VM`,
            // so a scanner looking only for `vm.etch` misses exactly the sites
            // that matter most.
            const marks = [];
            for (const kw of ["vm.etch(", "VM.etch("]) {
                let k = 0;
                for (;;) {
                    const at = src.indexOf(kw, k);
                    if (at === -1) break;
                    marks.push(at + kw.length);
                    k = at + kw.length;
                }
            }
            marks.sort((a, b) => a - b);

            for (const i of marks) {
                const at = i - 8;
                // BALANCED SCAN, not a regex. The payload is
                // `address(new MockArcUsdc()).code` - three nested parens - and a
                // `[^)]*?` pattern stops at the first one, which silently dropped
                // every etch of a freshly constructed double. That is five of the
                // eleven sites in this tree, including both mocks installed over
                // the real USDC address, i.e. exactly the substitutions this lane
                // exists to find.
                let depth = 1;
                let j = i;
                while (j < src.length && depth > 0) {
                    if (src[j] === "(") depth++;
                    else if (src[j] === ")") depth--;
                    j++;
                }
                const inner = src.slice(i, j - 1);
                const comma = splitTop(inner);
                if (comma.length < 2) continue;
                const target = comma[0].trim();
                const payload = comma.slice(1).join(",").trim();
                let dbl = /address\(new\s+([A-Za-z0-9_]+)\(\)\)\.code/.exec(payload);
                // `VM.etch(NATIVE, address(native).code)` where `native` was
                // built a few lines up. Resolve the variable back to the type it
                // was constructed from, in the same file.
                if (!dbl) {
                    const v = /address\(([A-Za-z_]\w*)\)\.code/.exec(payload);
                    if (v) {
                        const asg = new RegExp(`\\b${v[1]}\\s*=\\s*new\\s+([A-Za-z0-9_]+)\\(`).exec(src);
                        if (asg) dbl = [null, asg[1]];
                    }
                }
                sites.push({
                    file,
                    line: raw.slice(0, at).split("\n").length,
                    target,
                    double: dbl ? dbl[1] : null,
                    payload,
                    erases: payload === '""' || payload === "''",
                });
            }
        }
    }
    return sites;
}

/** Split on top-level commas only. */
function splitTop(s) {
    const out = [];
    let depth = 0;
    let cur = "";
    for (const ch of s) {
        if (ch === "(" || ch === "[") depth++;
        if (ch === ")" || ch === "]") depth--;
        if (ch === "," && depth === 0) {
            out.push(cur);
            cur = "";
        } else cur += ch;
    }
    out.push(cur);
    return out;
}
