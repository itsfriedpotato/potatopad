/**
 * Artifact loading. Every fact about what a contract ANSWERS comes from here -
 * `out/<source>/<Name>.json`, written by `forge build` - and never from an
 * interface file or from reading the source.
 *
 * That is the whole premise of this census. The defect it exists to find was a
 * fake that answered `rewardMode()` while the contract it stood for did not,
 * and an interface declaring `rewardMode()` would have vouched for the fake
 * just as loudly as the fake vouched for itself. `methodIdentifiers` is what
 * solc actually put in the dispatcher, so it is the only artifact in the tree
 * that cannot agree with a mistake by sharing it.
 */

import fs from "node:fs";
import path from "node:path";

/** @typedef {{
 *   name: string, source: string, area: string, artifact: string,
 *   selectors: Map<string,string>, abi: any[],
 *   hasFallback: boolean, hasReceive: boolean,
 *   isTestSuite: boolean, deployedSize: number
 * }} Artifact */

const AREA = (src) =>
    src.startsWith("test/") ? "test"
    : src.startsWith("src/") ? "src"
    : src.startsWith("script/") ? "script"
    : src.startsWith("lib/") ? "lib"
    : "unknown";

/**
 * Load every compiled artifact under `outDir`.
 *
 * A missing or empty `out/` is a HARD FAILURE, never an empty census. A census
 * that reports "0 doubles examined, 0 divergences" because nothing was built
 * is the same dead instrument this round exists to correct, wearing a green
 * exit code.
 */
export function loadArtifacts(outDir = "out") {
    if (!fs.existsSync(outDir)) {
        throw new Error(
            `no ${outDir}/ directory. This census derives every surface from compiled artifacts ` +
                `and will not fall back to parsing source. Run \`forge build\` first.`
        );
    }

    /** @type {Artifact[]} */
    const all = [];
    for (const dir of fs.readdirSync(outDir)) {
        const dirPath = path.join(outDir, dir);
        if (!fs.statSync(dirPath).isDirectory()) continue;
        for (const file of fs.readdirSync(dirPath)) {
            if (!file.endsWith(".json")) continue;
            let json;
            try {
                json = JSON.parse(fs.readFileSync(path.join(dirPath, file), "utf8"));
            } catch {
                continue;
            }
            const target = json.metadata?.settings?.compilationTarget;
            if (!target) continue; // build-info and similar; no contract behind it
            const [source, name] = Object.entries(target)[0];
            const selectors = new Map(
                Object.entries(json.methodIdentifiers ?? {}).map(([sig, sel]) => [`0x${sel}`, sig])
            );
            const abi = json.abi ?? [];
            all.push({
                name,
                source,
                area: AREA(source),
                artifact: path.join(dirPath, file),
                selectors,
                abi,
                hasFallback: abi.some((e) => e.type === "fallback"),
                hasReceive: abi.some((e) => e.type === "receive"),
                isTestSuite: selectors.has("0xfa7626d4"), // IS_TEST(), forge-std's marker
                deployedSize: ((json.deployedBytecode?.object ?? "0x").length - 2) / 2,
            });
        }
    }

    if (all.length === 0) {
        throw new Error(`${outDir}/ holds no contract artifacts. Run \`forge build\`.`);
    }
    return all;
}

/** Index by contract name. A name can be ambiguous across files, so the value is a list. */
export function byName(artifacts) {
    const m = new Map();
    for (const a of artifacts) {
        if (!m.has(a.name)) m.set(a.name, []);
        m.get(a.name).push(a);
    }
    return m;
}

/** Return type of each function selector, as a canonical tuple string. */
export function returnShapes(artifact) {
    const canon = (i) =>
        i.type.startsWith("tuple") ? `(${(i.components ?? []).map(canon).join(",")})${i.type.slice(5)}` : i.type;
    const m = new Map();
    for (const e of artifact.abi) {
        if (e.type !== "function") continue;
        const sig = `${e.name}(${(e.inputs ?? []).map(canon).join(",")})`;
        m.set(sig, {
            outputs: (e.outputs ?? []).map(canon).join(","),
            mutability: e.stateMutability ?? "",
        });
    }
    return m;
}
