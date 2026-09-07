/**
 * Source-level facts the artifacts cannot carry: what a contract INHERITS, and
 * where a double is HANDED to production code.
 *
 * Everything decided here is a routing question - which real contract is this
 * double standing in for - and never a surface question. Surfaces come from
 * `artifacts.mjs`. Keeping the two apart is deliberate: source text is where
 * the mistakes live, so it is allowed to tell us where to look and never what
 * we found.
 */

import fs from "node:fs";
import path from "node:path";

/** Strip comments and strings so a regex over the rest means what it looks like. */
export function decomment(src) {
    return src
        .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
        .replace(/\/\/[^\n]*/g, (m) => " ".repeat(m.length))
        .replace(/"(?:[^"\\\n]|\\.)*"/g, (m) => " ".repeat(m.length));
}

export function walkSol(dir, acc = []) {
    for (const e of fs.readdirSync(dir, {withFileTypes: true})) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walkSol(p, acc);
        else if (e.name.endsWith(".sol")) acc.push(p);
    }
    return acc;
}

/**
 * Every contract/interface/library declaration in a tree, with the bases it
 * names and the byte span of its body. The span lets a substitution site be
 * attributed to the contract it appears inside.
 */
export function declarations(dirs) {
    const out = [];
    for (const dir of dirs) {
        if (!fs.existsSync(dir)) continue;
        for (const file of walkSol(dir)) {
            const raw = fs.readFileSync(file, "utf8");
            const src = decomment(raw);
            const re = /\b(?:abstract\s+)?(contract|interface|library)\s+([A-Za-z_]\w*)\s*(is\s+([^{]*))?\{/g;
            let m;
            while ((m = re.exec(src)) !== null) {
                const bases = (m[4] ?? "")
                    .split(",")
                    .map((s) => s.trim().replace(/\(.*$/, "").trim())
                    .filter(Boolean);
                out.push({
                    kind: m[1],
                    name: m[2],
                    bases,
                    file,
                    line: raw.slice(0, m.index).split("\n").length,
                    bodyStart: re.lastIndex,
                });
            }
        }
    }
    return out;
}

/**
 * SUBSTITUTION SITES: `SomeType(address(x))` and `SomeType(x)` where the
 * argument names a double.
 *
 * This is the strongest routing signal in the tree and the reason it is worth
 * parsing source at all. When a test writes
 *
 *     locker.initialize(IV4PositionManager(address(posm)), ...)
 *
 * it has said, in the code and not in a comment, exactly which slot the double
 * is filling and therefore which real contract it is impersonating. A name is
 * a guess about that; a cast is the test's own answer.
 */
export function castSites(dirs) {
    const sites = [];
    for (const dir of dirs) {
        if (!fs.existsSync(dir)) continue;
        for (const file of walkSol(dir)) {
            const raw = fs.readFileSync(file, "utf8");
            const src = decomment(raw);

            // `IFace(address(expr))`
            const re = /\b([A-Z]\w*)\s*\(\s*address\s*\(\s*([A-Za-z_]\w*)\s*\)\s*\)/g;
            let m;
            while ((m = re.exec(src)) !== null) {
                sites.push({
                    castTo: m[1],
                    arg: m[2],
                    file,
                    line: raw.slice(0, m.index).split("\n").length,
                });
            }
        }
    }
    return sites;
}

/**
 * Variable declarations `T name;` and `T name = new D(...)` / `T name = D(...)`,
 * used to resolve a cast's argument back to the double that produced it.
 */
export function varTypes(dirs) {
    const vars = [];
    for (const dir of dirs) {
        if (!fs.existsSync(dir)) continue;
        for (const file of walkSol(dir)) {
            const src = decomment(fs.readFileSync(file, "utf8"));
            const re =
                /\b([A-Z]\w*)\s+(?:internal\s+|public\s+|private\s+|memory\s+|storage\s+)*([a-zA-Z_]\w*)\s*(?:;|=\s*new\s+([A-Z]\w*))/g;
            let m;
            while ((m = re.exec(src)) !== null) {
                vars.push({declaredType: m[1], name: m[2], newed: m[3] ?? null, file});
            }
        }
    }
    return vars;
}

/** `new D(` occurrences, per file - proof a double is actually instantiated. */
export function instantiations(dirs) {
    const hits = new Map();
    for (const dir of dirs) {
        if (!fs.existsSync(dir)) continue;
        for (const file of walkSol(dir)) {
            const src = decomment(fs.readFileSync(file, "utf8"));
            const re = /\bnew\s+([A-Z]\w*)\s*[({]/g;
            let m;
            while ((m = re.exec(src)) !== null) {
                if (!hits.has(m[1])) hits.set(m[1], new Set());
                hits.get(m[1]).add(file);
            }
        }
    }
    return hits;
}
