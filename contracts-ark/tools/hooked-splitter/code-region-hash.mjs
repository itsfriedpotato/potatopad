#!/usr/bin/env node
// Hash a forge artifact's EXECUTABLE CODE, excluding solc's metadata trailer.
//
// 🔴 WHY THIS IS NOT A WEAKENING OF THE FROZEN GATE. solc appends a CBOR block
//    whose IPFS digest is taken over the SOURCE TEXT, comments included, so any
//    natspec edit moves the whole-object hash while not one opcode changes. On
//    2026-09-07 the gate reported ArgusPortal and ArgusDividendTracker MOVED for
//    exactly that - a gas figure corrected to a band, and natspec references
//    naming functions that do not exist - both independently proven identical in
//    the code region beforehand. A gate that cannot tell a comment from an
//    opcode makes every documentation fix look like a violation, and the cost of
//    that is not a false alarm; it is that people stop reading the alarm.
//
// 🔴 AND WHY IT LIVES IN A FILE RATHER THAN IN `node -e`. The first version of
//    this was inline in the shell function. The quoting broke, `h()` returned an
//    EMPTY STRING, and every contract compared equal to every other - including
//    a hook that had genuinely moved. The gate printed 10/10 and both positive
//    controls failed, which is the only reason it was caught. An empty hash is
//    the worst possible failure for this tool: it is indistinguishable from a
//    pass. Below, an unreadable or malformed artifact returns a DISTINCT marker
//    instead, so blindness can never be mistaken for agreement.
//
// The last two bytes of the object are the big-endian length of the CBOR block,
// so the code region is everything before `len + 2` trailing bytes.
import {createHash} from "node:crypto";
import {existsSync, readFileSync} from "node:fs";

const path = process.argv[2];
if (!path) {
    process.stdout.write("NO-PATH");
    process.exit(0);
}
if (!existsSync(path)) {
    process.stdout.write("MISSING");
    process.exit(0);
}

let object;
try {
    object = JSON.parse(readFileSync(path, "utf8"))?.bytecode?.object;
} catch {
    process.stdout.write("UNPARSEABLE");
    process.exit(0);
}
if (typeof object !== "string" || object.length === 0) {
    process.stdout.write("NO-BYTECODE");
    process.exit(0);
}

const hex = object.startsWith("0x") ? object.slice(2) : object;
// A contract with no metadata, or one too short to carry a length, is hashed
// whole rather than guessed at.
let code = hex;
if (hex.length >= 4) {
    const declared = parseInt(hex.slice(-4), 16);
    const trailer = (declared + 2) * 2;
    if (Number.isFinite(declared) && declared > 0 && trailer < hex.length) {
        code = hex.slice(0, hex.length - trailer);
    }
}
if (code.length === 0) {
    process.stdout.write("EMPTY-REGION");
    process.exit(0);
}

process.stdout.write(createHash("sha256").update(code).digest("hex"));
