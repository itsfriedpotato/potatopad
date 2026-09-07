#!/usr/bin/env node
/**
 * THE TEST-DOUBLE FIDELITY CENSUS.
 *
 * WHY IT EXISTS. `KEEPER.md` §9.6 promised a keeper that refuses to crank a
 * locker whose creator is that launch's own reward tracker, because in
 * `RewardMode.IN_KIND` that permanently destroys the creator's revenue. The
 * probe sent `rewardMode()`. `ArgusV4RewardTracker` declares
 * `RewardMode public mode`, so its getter is `mode()`; it has a `receive()` and
 * no `fallback()`, so the unknown selector reverted and the keeper took the
 * branch that does NOT refuse. The refusal could never fire.
 *
 * It was not missed for lack of coverage. FOUR TESTS, ONE MUTANT AND ONE HUMAN
 * REVIEW all passed, because the hand-written fake standing in for the tracker
 * answered `rewardMode()`. Every one of them was measuring a contract that does
 * not exist.
 *
 * That is the defect class. This census looks for every other instance of it.
 *
 * THE FOUR LANES, and why they are the four:
 *
 *   A1  PRODUCTION INTERFACES vs THE REAL CONTRACTS. Solidity normally makes
 *       the keeper's defect impossible: a double is reached through a declared
 *       interface and the same interface constrains the real contract. The
 *       protection is only as good as the interface, so the interface is
 *       checked against the artifact (first-party) or the deployment
 *       (third-party). An interface declaring a function the real contract
 *       lacks IS the keeper defect with the compiler's blessing.
 *   A2  `vm.etch` SUBSTITUTIONS. The one Solidity path with no type between the
 *       double and the real contract: a double's runtime code installed AT a
 *       real address. Same freedom the JavaScript fake had.
 *   A3  TYPED DOUBLES. Every compiled test-tree contract with runtime code,
 *       resolved to the slot it fills, surfaces diffed. Slot-scoped: a double's
 *       own config getters are not reachable through the slot and are not
 *       findings.
 *   B   THE KEEPER'S PROBE SURFACE. Where the original defect lived. Every
 *       `rpc.call(<role>, SEL.<x>)` in the production keeper, checked against
 *       the compiled artifacts of every contract that role can be, and against
 *       the live deployments where no artifact exists.
 *
 * WHERE EVERY FACT COMES FROM. Answerable surfaces are read from
 * `out/<source>/<Name>.json` `methodIdentifiers`, never from an interface file
 * and never from source. An interface can be as wrong as a mock; the artifact
 * is what the EVM will actually answer. Contracts this repo does not compile
 * are read off the live deployment into `onchain-cache.json`, with the block.
 *
 * USAGE
 *   node tools/census/double-fidelity.mjs              the census
 *   node tools/census/double-fidelity.mjs --json       machine-readable
 *   node tools/census/double-fidelity.mjs --self-test  THE POSITIVE CONTROL
 *
 * 🔴 RUN `--self-test` BEFORE BELIEVING A CLEAN RESULT. It plants known
 * divergences and requires the census to flag every one. A census reporting
 * zero findings without having demonstrated it can find one is worth nothing.
 */

import fs from "node:fs";
import {pathToFileURL} from "node:url";

import {loadArtifacts} from "./lib/artifacts.mjs";
import {declarations} from "./lib/sources.mjs";
import {sentByProduction, productionInterfaces} from "./lib/sent.mjs";
import {resolve, declaredIntent, SLOT_REAL, CONCRETE_REAL} from "./lib/subjects.mjs";
import {loadCache, verdict} from "./lib/onchain.mjs";
import {probeSites, ROLE_FAMILY} from "./lib/keeper-probes.mjs";
import {etchSites, ETCH_TARGET} from "./lib/etch.mjs";
// The keeper lives on the `remediate/keeper-in-kind-refusal` line and does not
// exist on the hooked branch, so lane B is loaded lazily and skipped there
// rather than failing the whole census on an import.
const HAS_KEEPER = fs.existsSync("tools/keeper/lib/abi.mjs");
const SEL = HAS_KEEPER ? (await import("../keeper/lib/abi.mjs")).SEL : {};

const argv = process.argv.slice(2);
const JSON_OUT = argv.includes("--json");

/* ------------------------------------------------------------------ input -- */

export function runCensus() {
    const artifacts = loadArtifacts();
    const cache = loadCache();
    const decls = declarations(["test", "src"]);
    const declByName = new Map(decls.map((d) => [d.name, d]));
    const prodIfaces = productionInterfaces(artifacts);
    const sent = sentByProduction(artifacts);
    const srcByName = new Map(artifacts.filter((a) => a.area === "src").map((a) => [a.name, a]));
    // Concrete production contracts - the things a test HARNESS extends.
    const srcConcrete = new Set(artifacts.filter((a) => a.area === "src" && a.deployedSize > 2).map((a) => a.name));
    const concreteSrcArts = artifacts.filter((a) => a.area === "src" && a.deployedSize > 2 && a.selectors.size > 0);
    const testByName = new Map();
    for (const a of artifacts.filter((x) => x.area === "test")) {
        if (!testByName.has(a.name)) testByName.set(a.name, []);
        testByName.get(a.name).push(a);
    }

    /* The keeper's selector table, as name -> signature. The SIGNATURE is what
     * is being checked - `mode()` and `rewardMode()` are two names for one
     * concept and the defect was choosing the wrong one - so it is parsed from
     * source and cross-checked against the imported table. */
    const SIGS = new Map();
    if (HAS_KEEPER) {
        const src = fs.readFileSync("tools/keeper/lib/abi.mjs", "utf8");
        const start = src.indexOf("export const SEL");
        const table = src.slice(start, src.indexOf("\n};", start));
        const re = /^\s*(\w+):\s*sig4\("([^"]+)"\)/gm;
        let m;
        while ((m = re.exec(table)) !== null) SIGS.set(m[1], m[2]);
        if (SIGS.size === 0) throw new Error("could not parse SEL out of tools/keeper/lib/abi.mjs");
        for (const name of SIGS.keys()) {
            if (!SEL[name]) throw new Error(`parsed SEL.${name} but the imported table has no such key`);
        }
    }

    /* ------------------------------------------- A1: interface fidelity -- */

    const laneA1 = [];
    for (const [iname, spec] of Object.entries(SLOT_REAL)) {
        const iface = srcByName.get(iname);
        if (!iface) continue;
        if (spec.kind === "src") {
            const real = srcByName.get(spec.names[0]);
            if (!real) {
                laneA1.push({iface: iname, against: spec.names[0], status: "NO ARTIFACT", missing: []});
                continue;
            }
            const missing = [...iface.selectors].filter(([s]) => !real.selectors.has(s)).map(([, g]) => g);
            laneA1.push({iface: iname, against: spec.names[0], via: "artifact", declared: iface.selectors.size, missing, status: missing.length ? "🔴 DIVERGES" : "faithful"});
        } else if (spec.kind === "chain") {
            if (!cache.contracts?.[spec.label]) {
                laneA1.push({iface: iname, against: spec.label, status: "NOT CACHED", missing: []});
                continue;
            }
            const rows = [...iface.selectors].map(([s, g]) => ({g, v: verdict(cache, spec.label, s)}));
            const missing = rows.filter((r) => r.v === "absent").map((r) => r.g);
            const incon = rows.filter((r) => r.v === "inconclusive").map((r) => r.g);
            // 🔴 UNKNOWN IS NOT FAITHFUL. A selector the cache never probed is a
            // question this census did not ask, and reporting it as "faithful"
            // would be the whole failure mode in one word. Refresh the cache
            // (`tools/census/refresh-onchain.mjs`) after adding an interface.
            const unknown = rows.filter((r) => r.v === "unknown").map((r) => r.g);
            const status = missing.length ? "🔴 DIVERGES" : unknown.length ? `UNVERIFIED (${unknown.length} not probed)` : "faithful";
            laneA1.push({iface: iname, against: spec.label, via: "on-chain", declared: iface.selectors.size, missing, inconclusive: incon, unknown, status});
        }
    }

    /* ---------------------------------------------- A2: etch substitution -- */

    const laneA2 = [];
    {
        const seen = new Set();
        for (const s of etchSites()) {
            const tgt = ETCH_TARGET[s.target];
            const key = `${s.target}|${s.double ?? s.payload}`;
            if (seen.has(key)) continue;
            seen.add(key);

            if (!tgt) {
                laneA2.push({target: s.target, double: s.double, status: "test-local address", note: "no real contract lives here; nothing to impersonate"});
                continue;
            }
            if (!s.double) {
                laneA2.push({target: s.target, double: s.payload, real: tgt.label, status: s.erases ? "erases code" : "raw bytes", note: tgt.note});
                continue;
            }
            const arts = testByName.get(s.double) ?? [];
            const over = [];
            const scaffold = [];
            for (const a of arts) {
                for (const [sel, sig] of a.selectors) {
                    if (verdict(cache, tgt.label, sel) !== "absent") continue;
                    // PRODUCTION-SCOPED, for the same reason lane A3 is. A
                    // selector no production code sends cannot make a test
                    // believe something false about the real contract - it is
                    // the test's own configuration handle. `ArcNativeUsdcShim`
                    // exposes `setTotalSupply(uint256)` so a fork test can pin a
                    // supply the precompile will not report under revm; calling
                    // that an impersonation would be a manufactured finding.
                    if (sent.has(sel)) over.push(sig);
                    else scaffold.push(sig);
                }
            }
            laneA2.push({
                target: s.target,
                double: s.double,
                real: tgt.label,
                note: tgt.note,
                answers: arts[0]?.selectors.size ?? 0,
                hasFallback: arts.some((a) => a.hasFallback),
                answersRealLacks: [...new Set(over)],
                scaffolding: [...new Set(scaffold)],
                status: over.length ? "answers what the real address does not" : "within the real surface",
            });
        }
    }

    /* -------------------------------------------------- A3: typed doubles -- */

    const doubles = artifacts.filter((a) => a.area === "test" && !a.isTestSuite && a.deployedSize > 2);
    const laneA3 = [];
    for (const d of doubles) {
        const sub = resolve(d, prodIfaces, declByName, srcConcrete, concreteSrcArts);
        const intent = declaredIntent(d.name);
        const spec = sub.slot ? (SLOT_REAL[sub.slot] ?? CONCRETE_REAL[sub.slot]) : null;

        // SLOT-SCOPED, and this is the correction that matters. Production can
        // only send what the slot declares, so a double's own config getters -
        // `MockNpm.token0()`, `MockV4Posm.lastCaller()` - are unreachable
        // through the slot and are not findings. A first cut compared against
        // every selector production sends ANYWHERE and reported `MockNpm` for
        // answering `token0()`, a selector production sends only to a POOL.
        let reachable = new Set();
        if (spec?.kind === "src") {
            const slotArt = srcByName.get(sub.slot);
            reachable = new Set(slotArt ? slotArt.selectors.keys() : []);
        } else if (spec?.kind === "chain") {
            const slotArt = srcByName.get(sub.slot);
            reachable = new Set(slotArt ? slotArt.selectors.keys() : []);
        }

        let extraSent = [];
        let missing = [];
        const typeDiff = [];
        const crossContract = [];
        const crossNote = [];
        let coverage = "n/a";

        if (spec?.kind === "src") {
            const real = spec.names.map((n) => srcByName.get(n)).filter(Boolean);
            const answers = new Set();
            for (const a of real) for (const s of a.selectors.keys()) answers.add(s);
            extraSent = [...d.selectors].filter(([s]) => reachable.has(s) && !answers.has(s)).map(([, g]) => g);
            const slotArt = srcByName.get(sub.slot);
            if (slotArt) missing = [...slotArt.selectors].filter(([s]) => !d.selectors.has(s)).map(([, g]) => g);
            for (const [sel, sig] of d.selectors) {
                for (const a of real) {
                    if (!a.selectors.has(sel)) continue;
                    const dOut = shapeOf(d, sig);
                    const rOut = shapeOf(a, sig);
                    if (dOut !== null && rOut !== null && dOut !== rOut) typeDiff.push({sig, double: dOut, real: rOut, realName: a.name});
                }
            }
            // 🔴 THE CHECK THAT GENERALISES THE KEEPER DEFECT, and the reason
            // this lane is not just the two above it.
            //
            // `extraSent` above cannot fire while lane A1 is clean: production
            // reaches a double only through a declared interface, A1 proves the
            // interface is a subset of the real contract, so anything reachable
            // at the slot is answered by the real contract too. Solidity's type
            // system closes the hole - and a check that cannot fire is exactly
            // what this program keeps shipping, so it is said here rather than
            // left for a reader to discover.
            //
            // What Solidity does NOT close is the keeper's actual mistake:
            // answering a getter that belongs to a DIFFERENT contract in the
            // same system. `rewardMode()` is real - it is `ArgusV4LaunchToken`'s
            // - and a tracker double answering it looks healthy to every check
            // that only asks "is this a real function somewhere". So: for each
            // selector the double answers, if its own subject does not have it
            // but another first-party contract does, name that contract.
            for (const [sel, sig] of d.selectors) {
                if (answers.has(sel)) continue;
                const elsewhere = [...srcByName.values()].filter(
                    (a) => a.deployedSize > 2 && a.selectors.has(sel) && !spec.names.includes(a.name)
                );
                if (!elsewhere.length) continue;
                // REACHABILITY DECIDES WHETHER THIS IS A DEFECT OR A NOTE, and
                // the distinction was earned by getting it wrong. Scoped only
                // by "some other first-party contract has it", this check
                // reported `PreGraduationBlockToken` and `TaxShapedToken` for
                // answering `graduated()`. Both are deliberately hostile tokens
                // whose own deviation logic is `bool public graduated`, and
                // `IArgusV4LaunchToken` - the slot they fill - declares ONE
                // function, so production cannot send `graduated()` there and no
                // test can be misled by the answer. It is a name collision, not
                // an impersonation.
                //
                // Reachable at the slot, it IS the keeper defect: production
                // sends it, the double answers, the real contract cannot.
                const row = {sig, onto: elsewhere.map((a) => a.name)};
                if (reachable.has(sel)) crossContract.push(row);
                else crossNote.push(row);
            }
            coverage = "artifact";
        } else if (spec?.kind === "chain" && cache.contracts?.[spec.label]) {
            extraSent = [...d.selectors].filter(([s]) => reachable.has(s) && verdict(cache, spec.label, s) === "absent").map(([, g]) => g);
            const slotArt = srcByName.get(sub.slot);
            if (slotArt) missing = [...slotArt.selectors].filter(([s]) => !d.selectors.has(s)).map(([, g]) => g);
            coverage = "on-chain";
        } else if (spec?.kind === "class") {
            coverage = "class (no single real contract)";
        }

        const productionReachable = [...d.selectors.keys()].some((s) => sent.has(s));

        // THE VERDICT IS CAPPED BY THE EVIDENCE FOR THE SUBJECT.
        //
        // A divergence only means "this double lies about the real contract" if
        // we know which real contract it stands for. Under INHERIT (the compiler
        // checked it) or a strong SLOT match, that is known and a divergence is
        // ACCIDENTAL. Under SLOT-WEAK it is not: `DirectCustody` in
        // `SpikeV4Custody.t.sol` matched `ArgusV4FeeLocker` on `collect()` and
        // was reported for returning `(int128,int128)` instead of
        // `(uint256,uint256)` - but it is a SPIKE exploring whether a contract
        // can hold a v4 position directly, not a stand-in for the locker, and
        // `int128` is v4's own BalanceDelta. Reporting that to a client as a
        // defect would have been a manufactured finding.
        //
        // So a weak subject yields REVIEW: printed in full, excluded from the
        // headline count, and left for a human - rather than either buried or
        // over-claimed.
        const diverges = extraSent.length || typeDiff.length || crossContract.length;
        const strongSubject = sub.signal === "INHERIT" || sub.signal === "SLOT";
        let klass;
        if (sub.role === "harness") klass = "HARNESS";
        else if (diverges) klass = intent ? "DELIBERATE" : strongSubject ? "ACCIDENTAL" : "REVIEW";
        else if (missing.length) klass = "INCOMPLETE";
        else klass = "CLEAN";

        laneA3.push({
            name: d.name, source: d.source, answers: d.selectors.size,
            subject: sub.slot, signal: sub.signal, signalDetail: sub.detail,
            coverage, intent, productionReachable, role: sub.role ?? "double",
            extraSent, typeDiff, crossContract, crossNote, missing, hasFallback: d.hasFallback, klass,
        });
    }

    function shapeOf(art, sig) {
        const canon = (i) => (i.type.startsWith("tuple") ? `(${(i.components ?? []).map(canon).join(",")})${i.type.slice(5)}` : i.type);
        for (const e of art.abi) {
            if (e.type !== "function") continue;
            if (`${e.name}(${(e.inputs ?? []).map(canon).join(",")})` === sig) return (e.outputs ?? []).map(canon).join(",");
        }
        return null;
    }

    /* --------------------------------------------------------- B: keeper -- */

    const laneB = [];
    if (HAS_KEEPER) {
        const seen = new Set();
        for (const s of probeSites()) {
            const key = `${s.target}:${s.sel}`;
            if (seen.has(key)) continue;
            seen.add(key);

            const role = ROLE_FAMILY[s.target];
            const sig = SIGS.get(s.sel);
            if (!role) {
                laneB.push({target: s.target, sel: s.sel, sig, verdict: "🔴 UNMAPPED ROLE", answeredBy: []});
                continue;
            }
            const answeredBy = role.family.filter((n) => {
                const a = srcByName.get(n);
                return a && [...a.selectors.values()].includes(sig);
            });

            let v = answeredBy.length ? "OK" : null;
            let chainNote = null;
            if (!v && role.chain) {
                const hits = role.chain.filter((l) => cache.contracts?.[l] && verdict(cache, l, SEL[s.sel]) === "present");
                if (hits.length) {
                    v = "OK (live deployment)";
                    chainNote = hits.join(", ");
                }
            }
            if (!v) v = "🔴 NO REAL CONTRACT ANSWERS IT";
            laneB.push({target: s.target, role: role.note, sel: s.sel, sig, verdict: v, answeredBy, chainNote});
        }
    }

    const summary = {
        interfacesChecked: laneA1.length,
        interfacesDiverging: laneA1.filter((r) => r.status.startsWith("🔴")).length,
        interfacesUnverified: laneA1.filter((r) => r.status.startsWith("UNVERIFIED")).length,
        etchSubstitutions: laneA2.length,
        etchOverAnswering: laneA2.filter((r) => r.answersRealLacks?.length).length,
        doublesExamined: laneA3.length,
        productionReachable: laneA3.filter((r) => r.productionReachable).length,
        accidental: laneA3.filter((r) => r.klass === "ACCIDENTAL").length,
        deliberate: laneA3.filter((r) => r.klass === "DELIBERATE").length,
        review: laneA3.filter((r) => r.klass === "REVIEW").length,
        harnesses: laneA3.filter((r) => r.klass === "HARNESS").length,
        incomplete: laneA3.filter((r) => r.klass === "INCOMPLETE").length,
        clean: laneA3.filter((r) => r.klass === "CLEAN").length,
        unresolved: laneA3.filter((r) => r.signal === "UNRESOLVED").length,
        keeperProbes: laneB.length,
        keeperBad: laneB.filter((r) => String(r.verdict).startsWith("🔴")).length,
    };
    // The headline. `etchOverAnswering` belongs here and was missing from the
    // first version: an etched double answering what the real address does not
    // is the type-system bypass, i.e. the closest Solidity analogue of the
    // defect that caused this census, and leaving it out of the total would
    // have let lane A2 fire while the summary line said zero.
    summary.findings =
        summary.interfacesDiverging + summary.etchOverAnswering + summary.accidental + summary.keeperBad;

    return {summary, laneA1, laneA2, laneA3, laneB, cache};
}

/* ------------------------------------------------------------- reporting -- */

function report(r) {
    const {summary: s, laneA1, laneA2, laneA3, laneB, cache} = r;
    const line = "=".repeat(100);
    console.log(line);
    console.log("TEST-DOUBLE FIDELITY CENSUS");
    console.log(line);
    console.log(`on-chain cache: block ${cache.block ? BigInt(cache.block) : "NONE"} chain ${cache.chainId ? BigInt(cache.chainId) : "?"} read ${cache.readAt ?? "-"}`);
    console.log("");

    console.log(`LANE A1 - production interfaces vs the real contracts  (${s.interfacesChecked} checked, ${s.interfacesDiverging} diverging)`);
    for (const x of laneA1) {
        console.log(`   ${x.status === "faithful" ? "  " : x.status.startsWith("🔴") ? "🔴" : " ?"} ${x.iface.padEnd(28)} vs ${String(x.against).padEnd(24)} ${String(x.declared ?? "?").padStart(2)} declared  ${x.status}${x.missing.length ? "  NOT ON REAL: " + x.missing.join(", ") : ""}${x.unknown?.length ? "  NOT PROBED: " + x.unknown.join(", ") : ""}`);
    }
    console.log("");

    console.log(`LANE A2 - vm.etch substitutions  (${s.etchSubstitutions} distinct, ${s.etchOverAnswering} over-answering)`);
    for (const x of laneA2.filter((y) => y.real)) {
        const mark = x.answersRealLacks?.length ? "🔴" : "  ";
        console.log(`   ${mark} ${String(x.double).padEnd(22)} etched over ${String(x.real).padEnd(24)} ${x.status}${x.answersRealLacks?.length ? ": " + x.answersRealLacks.join(", ") : ""}${x.scaffolding?.length ? `  [test-only handles: ${x.scaffolding.join(", ")}]` : ""}`);
    }
    const local = laneA2.filter((y) => !y.real).length;
    console.log(`      (${local} further etch sites target test-local addresses, where no real contract is being impersonated)`);
    console.log("");

    console.log(`LANE A3 - typed doubles  (${s.doublesExamined} examined, ${s.productionReachable} production-reachable)`);
    for (const k of ["ACCIDENTAL", "REVIEW", "DELIBERATE", "INCOMPLETE", "CLEAN", "HARNESS"]) {
        console.log(`   ${k.padEnd(11)} ${String(laneA3.filter((x) => x.klass === k).length).padStart(4)}`);
    }
    console.log(`   subject UNRESOLVED: ${s.unresolved} (of which ${laneA3.filter((x) => x.signal === "UNRESOLVED" && x.productionReachable).length} are production-reachable)`);
    const notes = laneA3.filter((y) => y.crossNote?.length && y.klass !== "HARNESS");
    if (notes.length) {
        console.log(`   name collisions with another first-party contract, NOT reachable at the double's own slot (${notes.length}):`);
        for (const x of notes) {
            for (const c of x.crossNote) console.log(`      ${x.name} answers ${c.sig} (also on ${c.onto.join("/")}) - unreachable at ${x.subject}, so no test rests on it`);
        }
    }
    for (const x of laneA3.filter((y) => y.klass === "REVIEW")) {
        console.log(`    ? ${x.name} (${x.source}) best-guess subject ${x.subject} [${x.signal}] - divergence below, subject attribution WEAK`);
        for (const t of x.typeDiff) console.log(`        ${t.sig} returns (${t.double}); ${t.realName} returns (${t.real})`);
        for (const c of x.crossContract) console.log(`        answers ${c.sig}, also on ${c.onto.join("/")}`);
        if (x.extraSent.length) console.log(`        answers, best-guess subject does not: ${x.extraSent.join(", ")}`);
    }
    for (const x of laneA3.filter((y) => y.klass === "ACCIDENTAL")) {
        console.log(`   🔴 ${x.name} (${x.source}) stands for ${x.subject} [${x.signal}]`);
        if (x.extraSent.length) console.log(`        answers, real does not: ${x.extraSent.join(", ")}`);
        for (const t of x.typeDiff) console.log(`        type differs on ${t.sig}: double (${t.double}) vs ${t.realName} (${t.real})`);
        for (const c of x.crossContract) console.log(`        answers ${c.sig}, which its subject lacks and ${c.onto.join("/")} has`);
    }
    console.log("");

    console.log(`LANE B - the keeper's probe surface  (${s.keeperProbes} probes, ${s.keeperBad} with no real answerer)`);
    if (!laneB.length) console.log("      NOT APPLICABLE on this branch - tools/keeper does not exist here");
    for (const x of laneB) {
        const mark = String(x.verdict).startsWith("🔴") ? "🔴" : "  ";
        console.log(`   ${mark} ${String(x.target).padEnd(12)} ${String(x.sig ?? x.sel).padEnd(34)} ${String(x.verdict).padEnd(24)} ${x.answeredBy.join(", ")}${x.chainNote ? ` [live: ${x.chainNote}]` : ""}`);
    }
    console.log("");
    console.log(line);
    console.log(`FINDINGS: ${s.findings}   (interfaces ${s.interfacesDiverging} + etch over-answering ${s.etchOverAnswering} + accidental doubles ${s.accidental} + keeper probes ${s.keeperBad})`);
    console.log(line);
}

// ONLY WHEN RUN DIRECTLY. `self-test.mjs` imports `runCensus` and would
// otherwise trip this block on import - and `process.exit` inside it killed the
// self-test mid-run, printing a full clean census that looked like a pass.
// `fileURLToPath` semantics, not `.pathname`: this tree lives under a directory
// with a space in its name.
const isEntry = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isEntry) {
    const r = runCensus();
    if (JSON_OUT) console.log(JSON.stringify({summary: r.summary, laneA1: r.laneA1, laneA2: r.laneA2, laneA3: r.laneA3, laneB: r.laneB}, null, 2));
    else report(r);
    process.exit(r.summary.findings === 0 ? 0 : 1);
}
