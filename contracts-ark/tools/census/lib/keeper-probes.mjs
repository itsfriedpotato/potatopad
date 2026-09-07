/**
 * LANE B - WHAT THE KEEPER SENDS, AND TO WHAT.
 *
 * The defect that caused this census lived here, not in Solidity: `plan.mjs`
 * sent `rewardMode()` to a reward tracker, `ArgusV4RewardTracker` has no such
 * function, and the hand-written fake in `keeper.test.mjs` answered it anyway.
 *
 * So this lane reads the PRODUCTION keeper - not its tests - for every
 * `rpc.call(<target>, SEL.<name>)`, recovers which ROLE `<target>` names, and
 * checks the selector against the compiled artifact of every contract that role
 * can actually be. A selector no contract in the role family answers is the
 * defect, exactly as it was.
 */

import fs from "node:fs";
import path from "node:path";

/**
 * Which real contracts an argument name can be pointing at.
 *
 * This is the one hand-written table in the census and it is small on purpose:
 * every entry is a variable name in `tools/keeper/lib/*.mjs` and the contracts
 * it can hold, taken from the call sites around it. A name absent here is
 * reported UNMAPPED rather than assumed.
 */
export const ROLE_FAMILY = {
    // discover.mjs walks and verifies pads
    address: {family: ["ArgusPortal", "ArgusV4Portal"], note: "a pad under verification", chain: ["ARGUS_PAD", "ARK_PAD", "UNLISTED_PAD"]},
    pad: {family: ["ArgusPortal", "ArgusV4Portal"], note: "a verified pad", chain: ["ARGUS_PAD", "ARK_PAD", "UNLISTED_PAD"]},
    "c.addr": {family: ["ArgusPortal", "ArgusV4Portal"], note: "a nonce-walk candidate", chain: ["ARGUS_PAD", "ARK_PAD", "UNLISTED_PAD"]},

    token: {family: ["ArgusTaxToken", "ArgusV4LaunchToken"], note: "a launch token, either line"},
    locker: {family: ["ArgusFeeLocker", "ArgusV4FeeLocker"], note: "a fee locker, either line"},
    tracker: {family: ["ArgusDividendTracker", "ArgusV4RewardTracker"], note: "a tracker, either line"},
    "row.tracker": {family: ["ArgusDividendTracker", "ArgusV4RewardTracker"], note: "a tracker, either line"},

    // THE ONE THAT BROKE. `creator` is an arbitrary address the keeper probes
    // to find out whether it IS a reward tracker, so the only contract it can
    // legitimately be, for these two selectors, is the v4 tracker.
    creator: {family: ["ArgusV4RewardTracker"], note: "probed to see whether the creator IS a v4 reward tracker"},
};

/** `rpc.call(x, SEL.y ...)` and `rpc.estimateGas(x, SEL.y ...)` in the keeper's production code. */
export function probeSites(dir = path.join("tools", "keeper")) {
    const files = [];
    const walk = (d) => {
        for (const e of fs.readdirSync(d, {withFileTypes: true})) {
            const p = path.join(d, e.name);
            if (e.isDirectory()) walk(p);
            // `prove-guards.mjs` is EXCLUDED and this is not tidiness. It holds the
            // mutation table, whose M26 entry is the literal pre-fix line
            // `rpc.call(creator, SEL.rewardMode)`. A scanner that reads the prover
            // as production reports the mutant as a live call site - which this one
            // did on its first run, attributing `rewardMode()` to the creator probe
            // the fix had already corrected. The record of a defect is not the defect.
            else if (e.name.endsWith(".mjs") && !e.name.endsWith(".test.mjs") && e.name !== "prove-guards.mjs") files.push(p);
        }
    };
    walk(dir);

    const sites = [];
    for (const file of files) {
        const raw = fs.readFileSync(file, "utf8");
        // Strip comments: the SEL table's own documentation names selectors it
        // is warning about, and a census that read those as call sites would
        // report the warning as the defect.
        const src = raw.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")).replace(/\/\/[^\n]*/g, "");
        const re = /rpc\.(?:call|estimateGas)\(\s*([A-Za-z_][\w.]*)\s*,\s*SEL\.(\w+)/g;
        let m;
        while ((m = re.exec(src)) !== null) {
            sites.push({file, target: m[1], sel: m[2], line: raw.slice(0, m.index).split("\n").length});
        }
        // BROADCAST CALLDATA. `planCollect`/`planDistribute`/`planSync` do not
        // `rpc.call` the selector they will eventually SEND - they put it in
        // `calldata` for `send.mjs` to broadcast. Those are still selectors the
        // keeper puts on the wire at a named role, and leaving them out would
        // have excluded `collect()`, `distribute(address[])` and
        // `syncDeposit()` - the three the keeper exists to send.
        const PLAN_ROLE = {planCollect: "locker", planDistribute: "tracker", planSync: "tracker", readOwed: "tracker"};
        let fn = null;
        for (const line of src.split("\n")) {
            const decl = /^export (?:async )?function (\w+)/.exec(line);
            if (decl) fn = decl[1];
            const cd = /(?:calldata:\s*SEL\.(\w+))|(?:const sel = .*?SEL\.(\w+)\s*:\s*SEL\.(\w+))/.exec(line);
            if (cd && fn && PLAN_ROLE[fn]) {
                for (const g of [cd[1], cd[2], cd[3]]) {
                    if (g) sites.push({file, target: PLAN_ROLE[fn], sel: g, line: 0, viaBroadcast: true});
                }
            }
        }

        // the ternary form: `const sel = kind === "v4" ? SEL.a : SEL.b` then rpc.call(t, sel)
        const tern = /SEL\.(\w+)\s*:\s*SEL\.(\w+)/g;
        while ((m = tern.exec(src)) !== null) {
            const ctx = src.slice(m.index, m.index + 600);
            const use = /rpc\.(?:call|estimateGas)\(\s*([A-Za-z_][\w.]*)\s*,\s*sel/.exec(ctx);
            const target = use ? use[1] : null;
            if (target) {
                sites.push({file, target, sel: m[1], line: raw.slice(0, m.index).split("\n").length, viaTernary: true});
                sites.push({file, target, sel: m[2], line: raw.slice(0, m.index).split("\n").length, viaTernary: true});
            }
        }
    }
    return sites;
}
