#!/usr/bin/env node
// Insert a real function into a Solidity contract, so a positive control
// perturbs CODE rather than a comment.
//
// 🔴 WHY THIS EXISTS. Both of this gate's positive controls used to append
//    `// audit positive control` to the end of the file. Under a whole-object
//    hash that "fired", because solc's CBOR trailer digests the source text and
//    a comment moves it. It was proving that the metadata digest is sensitive to
//    source text, which is not the property the gate claims.
//
//    Once the hash was narrowed to the executable region on 2026-09-07, control
//    one went red immediately and correctly - a comment does not change an
//    opcode. Control two kept "firing" for a worse reason: the hook it compares
//    against had genuinely moved for other work, so the two sides differed
//    whether or not the perturbation did anything. A control that passes because
//    of something other than what it perturbs is not a control.
//
//    A function added to the contract body changes the dispatcher and the code
//    region, so both controls now fail if and only if the hash is blind.
//
// Appending after the final brace would put the function OUTSIDE the contract,
// where it compiles as a free function on 0.8.24 and leaves the contract's own
// bytecode untouched - the same false pass in a new costume. It goes in before
// the last closing brace of the file.
import {readFileSync, writeFileSync} from "node:fs";

const path = process.argv[2];
if (!path) {
    console.error("usage: perturb-code.mjs <file.sol>");
    process.exit(2);
}

const src = readFileSync(path, "utf8");
const at = src.lastIndexOf("}");
if (at === -1) {
    console.error(`*** ${path} has no closing brace to insert before`);
    process.exit(2);
}

const fn = "\n    function auditPositiveControl() external pure returns (uint256) {\n"
    + "        return 0xC0FFEE;\n"
    + "    }\n";

writeFileSync(path, src.slice(0, at) + fn + src.slice(at), "utf8");
process.stdout.write(`perturbed ${path}\n`);
