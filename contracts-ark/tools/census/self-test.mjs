#!/usr/bin/env node
/**
 * THE POSITIVE CONTROL.
 *
 * 🔴 A CENSUS THAT REPORTS ZERO FINDINGS WITHOUT HAVING DEMONSTRATED IT CAN
 * FIND ONE IS WORTH NOTHING. This program has shipped instruments that could
 * not fail - a PARITY gate asserting `0+0===0`, a REPLAY gate hashing an empty
 * list against itself, a conformance runner hardcoded to `{censusPoolSet:[]}`
 * that printed "not run" for every manifest and always would have. The census
 * this file guards was written to catch a fake that vouched for a dead
 * instrument, so it does not get to be one.
 *
 * Three divergences are PLANTED, each in a different lane, and the census must
 * flag every one. Then they are removed and the census must go clean again -
 * because a plant that stays flagged after removal proves the detector is stuck
 * on, which is its own kind of dead.
 *
 *   P1  LANE B - THE ORIGINAL DEFECT, RESTORED. `plan.mjs` probes the creator
 *       with `rewardMode()` instead of `mode()`. This is the literal pre-fix
 *       line, and it is the case the whole census exists for.
 *   P2  LANE A1 + A3 - an interface declaring a function the real contract does
 *       not have, implemented on a double. Production would send it, the double
 *       would answer, the real contract would revert.
 *   P3  LANE A2 - a double etched over the real `0x3600` answering `token0()`,
 *       which real USDC does not have.
 *
 * MUTATES THE TREE TRANSIENTLY, in the house style of `make prove`, and
 * restores in a `finally`. The run ends by asserting `git status` is as clean as
 * it found it; if it is not, it says so loudly rather than exiting green.
 *
 *   node tools/census/self-test.mjs
 */

import {execFileSync} from "node:child_process";
import fs from "node:fs";

const REBUILD = !process.argv.includes("--no-build");

const PLANTS = [
    {
        id: "P1",
        lane: "B",
        file: "tools/keeper/lib/plan.mjs",
        needsBuild: false,
        from: "rpc.call(creator, SEL.trackerMode)",
        to: "rpc.call(creator, SEL.rewardMode)",
        expect: (r) =>
            r.laneB.some((x) => x.target === "creator" && x.sig === "rewardMode()" && String(x.verdict).startsWith("🔴")),
        describe: "THE ORIGINAL DEFECT - the keeper probes the creator with rewardMode(), which no tracker answers",
    },
    {
        id: "P2",
        lane: "A1",
        file: "src/ArgusTaxToken.sol",
        needsBuild: true,
        // `IArgusDividendTrackerSync` is chosen because NOTHING declares
        // `is IArgusDividendTrackerSync` - the real tracker merely happens to
        // have `syncPool()`. Widening an interface that the real contract
        // formally implements would make that contract abstract and break the
        // build instead of producing the divergence being tested for.
        from: "interface IArgusDividendTrackerSync {\n    function syncPool() external;\n}",
        to: "interface IArgusDividendTrackerSync {\n    function syncPool() external;\n\n    function censusPlantedGetter() external view returns (uint256);\n}",
        expect: (r) =>
            r.laneA1.some((x) => x.iface === "IArgusDividendTrackerSync" && x.missing.includes("censusPlantedGetter()")),
        describe: "a production interface declares a getter the real ArgusDividendTracker does not have",
    },
    {
        id: "P3",
        lane: "A2",
        file: "test/unit/ArgusV4FeeLocker.t.sol",
        needsBuild: true,
        from: "contract MockArcUsdc {\n    IVmDeal internal constant VM",
        to: "contract MockArcUsdc {\n    function token0() external pure returns (address) {\n        return address(0);\n    }\n\n    IVmDeal internal constant VM",
        expect: (r) =>
            r.laneA2.some((x) => x.double === "MockArcUsdc" && (x.answersRealLacks ?? []).includes("token0()")),
        describe: "a double etched over the real 0x3600 answers token0(), which live USDC does not have",
    },
    {
        id: "P4",
        lane: "A3",
        file: "test/utils/ArgusV4LaunchTokenMock.sol",
        needsBuild: true,
        // The SAME SELECTOR as the original defect, diverging on RETURN TYPE
        // rather than on existence: `ArgusV4LaunchToken.rewardMode()` returns
        // `uint8`. A test reading an address out of it would be measuring a
        // contract that does not exist just as surely.
        from: "contract ArgusV4LaunchTokenMock is IArgusV4LaunchToken {",
        to: "contract ArgusV4LaunchTokenMock is IArgusV4LaunchToken {\n    function rewardMode() external pure returns (address) {\n        return address(0);\n    }\n",
        expect: (r) =>
            r.laneA3.some(
                (x) => x.name === "ArgusV4LaunchTokenMock" && (x.typeDiff ?? []).some((t) => t.sig === "rewardMode()")
            ),
        describe: "a launch-token double returns address from rewardMode(); the real token returns uint8",
    },
];

const originals = new Map();
const dirtyBefore = execFileSync("git", ["status", "--porcelain"], {encoding: "utf8"});

function build() {
    try {
        execFileSync("forge", ["build"], {stdio: "pipe"});
    } catch (e) {
        // A COMPILER ERROR MUST READ AS A COMPILER ERROR. Node's default
        // rendering of a failed `execFileSync` dumps the stderr as a raw byte
        // array, which buried a real "should be marked as abstract" behind two
        // screens of Uint8Array and made a broken plant look like a broken
        // census.
        const err = (e.stderr ?? Buffer.alloc(0)).toString();
        throw new Error(`forge build failed:\n${err.split("\n").slice(0, 20).join("\n")}`);
    }
}

async function census() {
    // A FRESH MODULE GRAPH EVERY TIME. The census reads `out/` and the keeper's
    // SEL table at import; a cached module would answer with the pre-plant tree
    // and the plant would look undetected for a reason that has nothing to do
    // with the census.
    const mod = await import(`./double-fidelity.mjs?t=${Date.now()}`);
    return mod.runCensus();
}

let failures = 0;
const say = (ok, msg) => {
    console.log(`${ok ? "  ok  " : "  🔴  "}${msg}`);
    if (!ok) failures++;
};

try {
    console.log("=".repeat(96));
    console.log("CENSUS SELF-TEST - the census must find what is planted, and stop finding it when it is removed");
    console.log("=".repeat(96));

    console.log("\n[0] BASELINE - the committed tree");
    const base = await census();
    say(base.summary.findings === 0, `baseline findings = ${base.summary.findings} (expected 0)`);
    for (const p of PLANTS) {
        say(!p.expect(base), `${p.id} not already flagged before planting`);
    }

    console.log("\n[1] PLANTING");
    let needBuild = false;
    for (const p of PLANTS) {
        const src = fs.readFileSync(p.file, "utf8");
        if (!src.includes(p.from)) {
            say(false, `${p.id} anchor NOT FOUND in ${p.file} - the plant could not be applied, so this lane is UNPROVEN`);
            continue;
        }
        originals.set(p.file, originals.get(p.file) ?? src);
        fs.writeFileSync(p.file, src.replace(p.from, p.to));
        needBuild ||= p.needsBuild;
        console.log(`      ${p.id} [lane ${p.lane}] ${p.describe}`);
    }
    if (needBuild && REBUILD) {
        console.log("      forge build ...");
        build();
    }

    console.log("\n[2] THE CENSUS, WITH THE PLANTS IN");
    const planted = await census();
    console.log(`      findings = ${planted.summary.findings}`);
    for (const p of PLANTS) {
        say(p.expect(planted), `${p.id} [lane ${p.lane}] FLAGGED - ${p.describe}`);
    }
    console.log("");
    printFlagged(planted);
} finally {
    console.log("\n[3] REMOVING THE PLANTS");
    for (const [file, src] of originals) fs.writeFileSync(file, src);
    if (REBUILD && originals.size) {
        console.log("      forge build ...");
        try {
            build();
        } catch {
            console.log("      🔴 rebuild after restore FAILED");
            failures++;
        }
    }
}

console.log("\n[4] THE CLEAN RUN, AFTER REMOVAL");
const after = await census();
say(after.summary.findings === 0, `findings back to ${after.summary.findings} (expected 0)`);
for (const p of PLANTS) say(!p.expect(after), `${p.id} no longer flagged`);

const dirtyAfter = execFileSync("git", ["status", "--porcelain"], {encoding: "utf8"});
say(dirtyAfter === dirtyBefore, "the working tree is exactly as the self-test found it");
if (dirtyAfter !== dirtyBefore) {
    console.log("      before:\n" + dirtyBefore);
    console.log("      after:\n" + dirtyAfter);
}

console.log("");
console.log("=".repeat(96));
console.log(failures === 0 ? "SELF-TEST PASSED - the census can find what it is looking for" : `SELF-TEST FAILED - ${failures} check(s)`);
console.log("=".repeat(96));
process.exit(failures === 0 ? 0 : 1);

function printFlagged(r) {
    console.log("      --- what the census printed with the plants in ---");
    for (const x of r.laneA1.filter((y) => y.status.startsWith("🔴"))) {
        console.log(`      A1  ${x.iface} vs ${x.against}: NOT ON REAL: ${x.missing.join(", ")}`);
    }
    for (const x of r.laneA2.filter((y) => y.answersRealLacks?.length)) {
        console.log(`      A2  ${x.double} etched over ${x.real}: answers ${x.answersRealLacks.join(", ")}`);
    }
    for (const x of r.laneA3.filter((y) => y.klass === "ACCIDENTAL")) {
        const bits = [
            ...x.extraSent.map((g) => `answers ${g}`),
            ...x.crossContract.map((c) => `answers ${c.sig} (also on ${c.onto.join("/")})`),
            ...x.typeDiff.map((t) => `${t.sig} returns (${t.double}), ${t.realName} returns (${t.real})`),
        ];
        console.log(`      A3  ${x.name} (${x.source}) stands for ${x.subject}: ${bits.join("; ")}`);
    }
    for (const x of r.laneB.filter((y) => String(y.verdict).startsWith("🔴"))) {
        console.log(`      B   ${x.target} ${x.sig}: ${x.verdict}`);
    }
}
