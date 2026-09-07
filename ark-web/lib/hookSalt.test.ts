/// The hook-salt miner in `lib/hookSalt/` is a COPY. This is what keeps it one.
///
/// WHY THERE IS A COPY AT ALL. `app/api/hook-salt/route.ts` needs the reference
/// miner that lives in `contracts-ark/tools/hook-salt-miner/`. The first version
/// imported it straight from there, which is the right thing to do and which
/// Turbopack refuses: it will not resolve a module outside the app root. That
/// left two options, a copy or a browser port, and a port is a second
/// IMPLEMENTATION of a derivation that has to agree with a contract exactly. The
/// handoff's own warning is that a miner which rebuilds rather than reads
/// produces salts the Portal rejects for a reason no error message can explain.
///
/// A copy is a second implementation too, which is the whole objection to it.
/// The difference is that a copy can be PROVEN identical and a port cannot.
///
/// 🔴 THIS IS THE SAME DEFECT CLASS AS EVERYTHING ELSE IN THIS REPOSITORY: two
/// artifacts that agree only while somebody remembers to make them agree. A
/// mutation anchor that silently stopped matching, a pin on a byte count while
/// the hash moved, a census blind to libraries whose diagnostic congratulated it
/// for being blinded. Every one of them was green while measuring nothing. The
/// answer each time was the same, and it is this: make the drift loud.
///
/// If this test is red, do not edit `lib/hookSalt/`. Edit the original in
/// `contracts-ark/tools/hook-salt-miner/`, which is where the fork
/// cross-checks and the nine failure diagnoses live, and copy it across.
import {strict as assert} from "node:assert";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {test} from "node:test";

/// Every file copied. Adding one to `lib/hookSalt/` without adding it here is
/// how the next gap opens, so the list is asserted complete below rather than
/// trusted.
const COPIED = ["hook-salt-miner.mjs", "keccak256.mjs", "portal-reads.mjs"];

const SOURCE = join(process.cwd(), "..", "contracts-ark", "tools", "hook-salt-miner");
const COPY = join(process.cwd(), "lib", "hookSalt");

/// Line endings are normalised before hashing, and that is not a loosening.
/// Git is configured `* text=auto eol=lf`, so the two files are identical in
/// history; a tool writing CRLF into one working tree would fail this for a
/// reason that has nothing to do with the miner, and that exact confusion has
/// already cost this repository a debugging session. What must not differ is a
/// byte of CODE.
function digest(path: string): string {
    const text = readFileSync(path, "utf8").replace(/\r\n/g, "\n");
    return createHash("sha256").update(text).digest("hex");
}

for (const file of COPIED) {
    test(`lib/hookSalt/${file} is byte-identical to the reference miner`, () => {
        const a = digest(join(SOURCE, file));
        const b = digest(join(COPY, file));
        assert.equal(
            b,
            a,
            `${file} has drifted from contracts-ark/tools/hook-salt-miner/. ` +
                `Edit the original and copy it across; do not edit the copy.`,
        );
    });
}

test("the copy carries every file the reference miner's runtime needs", () => {
    // Derived from the imports rather than listed, so a new `import` in the
    // reference miner fails HERE, at the seam, rather than at runtime in a
    // route where the only symptom is a launch that cannot be mined.
    const seen = new Set<string>();
    const walk = (file: string) => {
        if (seen.has(file)) return;
        seen.add(file);
        const text = readFileSync(join(SOURCE, file), "utf8");
        for (const m of text.matchAll(/from\s+"\.\/([A-Za-z0-9._-]+\.mjs)"/g)) {
            walk(m[1]);
        }
    };
    // The two the route imports directly; everything else is reached from them.
    walk("hook-salt-miner.mjs");
    walk("portal-reads.mjs");

    for (const need of seen) {
        assert.ok(
            COPIED.includes(need),
            `the reference miner reaches ${need}, which is not in the copy. ` +
                `Add it to lib/hookSalt/ and to COPIED above.`,
        );
    }
});

test("the copy contains nothing the reference miner does not", () => {
    // The other direction. A file added to `lib/hookSalt/` by hand has no
    // original to be compared against, so it would be unpinned - which is the
    // state this whole file exists to prevent.
    const {readdirSync} = require("node:fs") as typeof import("node:fs");
    const present = readdirSync(COPY).filter((f) => f.endsWith(".mjs"));
    for (const f of present) {
        assert.ok(COPIED.includes(f), `lib/hookSalt/${f} is not pinned to any original`);
    }
});

test("the copy is the real miner, not a stub", () => {
    // A control. Every assertion above is about two files AGREEING, and two
    // empty files agree perfectly. This is the one that fails if the copy is
    // hollow.
    const text = readFileSync(join(COPY, "hook-salt-miner.mjs"), "utf8");
    assert.ok(text.includes("export function mineHookSalt"), "mineHookSalt is missing");
    assert.ok(text.includes("export function diagnose"), "diagnose is missing");
    // 0x2044 is the required permission mask. If this constant is wrong the
    // miner produces addresses the hook's constructor refuses, and nothing else
    // in this file would notice.
    assert.ok(
        /REQUIRED\s*=\s*\(1 << 13\) \| \(1 << 6\) \| \(1 << 2\)/.test(text),
        "the required permission mask is not the one the hook checks",
    );
});
