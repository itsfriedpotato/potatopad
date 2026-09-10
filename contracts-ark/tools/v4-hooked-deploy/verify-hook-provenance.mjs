#!/usr/bin/env node
/**
 * verify-hook-provenance.mjs
 *
 * Re-derive the HOOK PROVENANCE block that `script/DeployArgusV4Hooked.s.sol`
 * prints, from this repository's committed source, and refuse it if any link in
 * the chain does not hold.
 *
 * ---------------------------------------------------------------------------
 * 🔴 WHY THIS FILE EXISTS: IT WAS CITED BEFORE IT WAS WRITTEN.
 * ---------------------------------------------------------------------------
 * `_reportHookProvenance`'s natspec has said, since the deploy script was
 * written, that "tools/v4-hooked-deploy/verify-hook-provenance.mjs re-derives
 * the hash below from the recorded settings and the committed source". The path
 * did not exist. So the one instrument named as the check on the deploy's only
 * permanent record was a sentence.
 *
 * ---------------------------------------------------------------------------
 * WHAT THE HASH IS AND WHY NOTHING ELSE CAN CHECK IT
 * ---------------------------------------------------------------------------
 * `ArgusV4HookedPortal._deployHook` CREATE2s every launch's hook from
 * `type(ArgusV4TaxHook).creationCode`. A pool's `PoolKey` names its hook
 * forever, so that bytecode fixes every hook address every set of launch inputs
 * can ever produce, and a creator mines their `hookSalt` against it off chain.
 * `DEPLOYED.md` records the keccak of those bytes and, on Arc, that record is
 * the ONLY provenance the deployment will ever have: arc-scan verifies through
 * Sourcify, and Sourcify lists Arc testnet (5042002), not mainnet (5042).
 *
 * The deploy script cannot check its own build. `_assertHookProvenance`
 * compares the deployed Portal against `type(ArgusV4TaxHook).creationCode` as
 * compiled IN THE SAME PROCESS, so both sides move together under any build
 * change and the equality holds. `_refuseLinkedLibraryOverride` (P0) closes the
 * one build change that is invisible on chain, the `--libraries` map. Neither
 * can answer the question this tool answers: are the bytes that hash to the
 * recorded value the bytes this repository's COMMITTED source compiles to.
 *
 * ---------------------------------------------------------------------------
 * THE CHAIN OF CUSTODY, AND CHECK 3 IS THE HINGE
 * ---------------------------------------------------------------------------
 *   committed source  -> (5) -> working tree
 *   working tree      -> (4) -> the per-source keccaks in the metadata
 *   metadata string   -> (3) -> the IPFS multihash inside the creation code
 *   creation code     -> (1) -> the printed hash
 *
 * 🔴 CHECK 3 IS WHAT MAKES 4, 5, 6 AND 7 BINDING RATHER THAN DECORATIVE. The
 * artifact's `rawMetadata` is a JSON string sitting in a file that anybody can
 * edit; on its own, reading settings out of it proves nothing about the
 * bytecode beside it. But solc appends a CBOR trailer to the creation code
 * carrying an IPFS CIDv0 of that exact string, so recomputing the CID from
 * `rawMetadata` and finding it inside the bytecode proves the string is the
 * preimage the BYTES commit to. Everything read out of it afterwards - the
 * compiler version, the optimizer, the empty library map, the per-source
 * keccaks - is then a statement about the deployed bytecode.
 *
 * The CID is a dag-pb node wrapping a unixfs File, sha256'd. That is
 * implemented below rather than approximated, and it reproduces this tree's
 * trailer exactly; see {ipfsCidV0Digest}.
 *
 * ---------------------------------------------------------------------------
 * 🔴 WHAT THIS DOES NOT PROVE, STATED PLAINLY
 * ---------------------------------------------------------------------------
 *   - It does not prove the hook's SOURCE is correct. It proves the bytes are
 *     the bytes this tree produces.
 *   - It does not pin a hook ADDRESS. There is no infrastructure-time hook
 *     address to pin; the hook is per launch. See the deploy script's header.
 *   - The default mode does not recompile. It shows that the artifact is
 *     internally consistent and that its recorded source hashes match the files
 *     on disk. `--rebuild` is the mode that literally re-derives, and it is the
 *     only one that would catch a compiler that no longer produces these bytes
 *     from these sources.
 *   - `lib/` is INSTALLED WITH --no-git and gitignored in this repository, so
 *     the vendored OpenZeppelin sources are not committed at all. Check 5
 *     reports them as a separate count rather than pretending to compare them.
 *     A run whose only uncompared sources are under `lib/` is the normal state,
 *     not a pass with an asterisk hidden in it.
 *   - `--portal` reads the linked library addresses back out of a deployed
 *     Portal's runtime over RPC. 🔴 IT HAS NEVER RUN AGAINST A LIVE NODE. The
 *     machine this was written on has no route to Arc. Its offset arithmetic
 *     and all four of its verdicts were exercised against a synthetic node
 *     serving a spliced copy of this tree's own `deployedBytecode`: agreeing
 *     addresses PASS, an unfilled zero placeholder FAILS, three sites holding
 *     two different addresses FAIL, and an unreachable endpoint FAILS. What is
 *     untested is Arc's `eth_getCode` itself.
 *
 *     That exercise found a real trap worth writing down: the Portal's
 *     `deployedBytecode.object` in the artifact is UNLINKED, carrying
 *     `__$<34 hex>$__` placeholders. `Buffer.from(s, "hex")` stops silently at
 *     the first `_`, which yields a 2,660-byte "runtime" instead of 17,594 and
 *     reads as a Portal whose link sites are past the end of its own code.
 *     Nothing here parses that field, and nothing should.
 *
 * ---------------------------------------------------------------------------
 * USAGE
 * ---------------------------------------------------------------------------
 *   node tools/v4-hooked-deploy/verify-hook-provenance.mjs
 *   node tools/v4-hooked-deploy/verify-hook-provenance.mjs --hash 0x2080...
 *   node tools/v4-hooked-deploy/verify-hook-provenance.mjs --rebuild
 *   node tools/v4-hooked-deploy/verify-hook-provenance.mjs \
 *     --portal 0x... --rpc-url $ARC_RPC_URL
 *
 *   --hash 0x<32 bytes>  The hash the deploy printed, or the one in
 *                        DEPLOYED.md. WITHOUT IT the tool derives and prints
 *                        the hash but asserts nothing about it, which is the
 *                        mode for "what would this tree deploy". WITH it, a
 *                        mismatch is a failure.
 *   --rebuild            Recompile into out-verify-provenance/ and require the
 *                        fresh creation code to be byte-identical. The repo's
 *                        own out/ and cache/ are not written to, and that is
 *                        asserted rather than assumed.
 *   --portal 0x<addr>    Read a deployed Portal's runtime and check the linked
 *                        library addresses at the artifact's own recorded
 *                        offsets. Needs --rpc-url. UNEXERCISED, see above.
 *   --json               Machine-readable result on stdout instead of a report.
 *
 * Exit 0 when every check that ran passed; 1 when any failed; 2 on a usage or
 * environment error (missing artifact, git absent, forge absent).
 */

import {execFileSync} from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import {keccak256} from "../lib/keccak.mjs";
import {dirFingerprint, privateArtifacts, repoOutUntouched, REPO_OUT} from "../lib/private-artifacts.mjs";

/*//////////////////////////////////////////////////////////////////////////
                        WHAT THE DEPLOY SCRIPT PROMISES
//////////////////////////////////////////////////////////////////////////*/

/// 🔴 THESE FOUR ARE THE SAME NUMBERS `DeployArgusV4Hooked` PRINTS, AND THEY
/// ARE DUPLICATED HERE ON PURPOSE. The script carries SOLC_VERSION,
/// EVM_VERSION and OPTIMIZER_RUNS as compiled constants and prints them beside
/// the hash; `test_F2` asserts them against the artifact. This file asserts the
/// same four against the artifact from OUTSIDE the compiler, so a build whose
/// settings moved fails here even if somebody edited the script's constants to
/// match. Double entry is the point; a shared source would delete it.
const EXPECT = {
  solc: "0.8.24",
  evmVersion: "cancun",
  optimizerRuns: 200,
  bytecodeHash: "ipfs",
};

const ARTIFACT = "out/ArgusV4TaxHook.sol/ArgusV4TaxHook.json";
const PORTAL_ARTIFACT = "out/ArgusV4HookedPortal.sol/ArgusV4HookedPortal.json";

/*//////////////////////////////////////////////////////////////////////////
                                  IPFS CIDv0
//////////////////////////////////////////////////////////////////////////*/

/// @notice The 32-byte digest solc puts in the CBOR trailer for the metadata
///         string `json`.
///
/// @dev 🔴 IT IS NOT A HASH OF THE STRING, AND ASSUMING IT WAS IS THE OBVIOUS
///      WAY TO WRITE A CHECK THAT NEVER PASSES. solc records an IPFS CIDv0,
///      which is `sha256` over a dag-pb node wrapping a unixfs File node, not
///      over the bytes. So a plain `sha256(metadata)` is the right length, the
///      right shape and always wrong - the same trap `tools/lib/keccak.mjs`
///      documents for `sha3-256` against keccak.
///
///      The two wrappers, in the order they nest:
///        unixfs Data  field 1 varint  Type = 2 (File)
///                     field 2 bytes   the metadata
///                     field 3 varint  filesize
///        dag-pb PBNode field 1 bytes  that unixfs message
///                     (field 2, Links, is omitted: there are none)
///
///      SINGLE CHUNK ONLY. IPFS splits at 262,144 bytes into a linked node
///      whose CID is not this shape at all. This tree's metadata is ~41 KB, so
///      the branch has never been needed - and it REFUSES rather than returning
///      a confidently wrong digest if a future compilation unit grows past it.
///
///      Verified against this tree: reproduces the trailer of
///      `out/ArgusV4TaxHook.sol/ArgusV4TaxHook.json` byte for byte.
const UNIXFS_CHUNK = 262144;

function varint(n) {
  const out = [];
  while (n >= 0x80) {
    out.push((n & 0x7f) | 0x80);
    n = Math.floor(n / 128);
  }
  out.push(n);
  return Buffer.from(out);
}

function ipfsCidV0Digest(json) {
  const data = Buffer.from(json, "utf8");
  if (data.length > UNIXFS_CHUNK) {
    throw new Error(
      `metadata is ${data.length} bytes, past the ${UNIXFS_CHUNK}-byte unixfs chunk size: ` +
        "the CID is a multi-block DAG and this single-block derivation would be wrong"
    );
  }
  const unixfs = Buffer.concat([
    Buffer.from([0x08, 0x02]), // Type = File
    Buffer.from([0x12]),
    varint(data.length),
    data,
    Buffer.from([0x18]),
    varint(data.length), // filesize
  ]);
  const node = Buffer.concat([Buffer.from([0x0a]), varint(unixfs.length), unixfs]);
  return crypto.createHash("sha256").update(node).digest();
}

/*//////////////////////////////////////////////////////////////////////////
                               THE CBOR TRAILER
//////////////////////////////////////////////////////////////////////////*/

/// @notice Pull the ipfs multihash and the solc version out of the CBOR trailer
///         at the tail of `code`.
///
/// @dev A TARGETED EXTRACTION AND NOT A CBOR PARSER, and the difference is
///      worth stating: this looks for two exact byte sequences rather than
///      decoding a map, so a trailer carrying keys it does not know about is
///      read correctly and a malformed one fails loudly instead of being
///      creatively interpreted.
///
///      The last two bytes are the trailer's own length, big-endian, which is
///      what makes the region unambiguous. Inside it:
///        64 69706673 5822 1220 <32>  text "ipfs", 34-byte string, multihash
///                                    (0x12 = sha256, 0x20 = 32 bytes)
///        64 736f6c63 43 <3>          text "solc", 3-byte version
function readTrailer(code) {
  if (code.length < 3) throw new Error("creation code is too short to carry a metadata trailer");
  const declared = code.readUInt16BE(code.length - 2);
  const start = code.length - 2 - declared;
  if (start < 0) {
    throw new Error(`the trailer declares ${declared} bytes but the creation code is ${code.length}`);
  }
  const cbor = code.subarray(start, code.length - 2);

  const ipfsKey = Buffer.from("646970667358221220", "hex");
  const i = cbor.indexOf(ipfsKey);
  if (i < 0) {
    throw new Error(
      "no ipfs multihash in the metadata trailer: was this built with bytecode_hash = none or bzzr1?"
    );
  }
  const digest = cbor.subarray(i + ipfsKey.length, i + ipfsKey.length + 32);
  if (digest.length !== 32) throw new Error("the ipfs multihash in the trailer is truncated");

  const solcKey = Buffer.from("64736f6c6343", "hex");
  const j = cbor.indexOf(solcKey);
  if (j < 0) throw new Error("no solc version in the metadata trailer");
  const v = cbor.subarray(j + solcKey.length, j + solcKey.length + 3);
  if (v.length !== 3) throw new Error("the solc version in the trailer is truncated");

  return {declaredLength: declared, digest, solc: `${v[0]}.${v[1]}.${v[2]}`};
}

/*//////////////////////////////////////////////////////////////////////////
                                     GIT
//////////////////////////////////////////////////////////////////////////*/

/// @dev `contracts-ark` is a SUBDIRECTORY of the git repository, not its root.
///      Every path in the metadata is relative to the foundry project, so it
///      needs the prefix before `git show HEAD:` will resolve it. Getting this
///      wrong reads as "every source is untracked", which is a plausible and
///      completely wrong report.
function gitContext() {
  try {
    const prefix = execFileSync("git", ["rev-parse", "--show-prefix"], {encoding: "utf8"}).trim();
    const head = execFileSync("git", ["rev-parse", "HEAD"], {encoding: "utf8"}).trim();
    return {prefix, head};
  } catch {
    return null;
  }
}

/*//////////////////////////////////////////////////////////////////////////
                         🔴 LINE ENDINGS, AND THEY BITE
//////////////////////////////////////////////////////////////////////////*/

/// @notice `buf` with CRLF collapsed to LF.
///
/// @dev 🔴 MEASURED, NOT DEFENSIVE. Written naively - hash the file on disk,
///      compare to `metadata.sources[].keccak256` - this tool reported THREE of
///      seven sources as tampered on a clean tree, on its first run:
///
///        lib/openzeppelin-contracts/contracts/token/ERC20/IERC20.sol
///        lib/openzeppelin-contracts/contracts/utils/ReentrancyGuard.sol
///        lib/openzeppelin-contracts/contracts/utils/StorageSlot.sol
///
///      All three are CRLF on disk in this working tree; all four `src/` files
///      are LF. Hashing the LF-normalized content reproduces the recorded
///      keccak EXACTLY for all three, so what solc hashed is the normalized
///      content and what the file holds is not.
///
///      That matters more than a tidy-up: a provenance tool that cries tamper
///      on every Windows checkout is a tool whose red is ignored, which is
///      strictly worse than not having one. So the comparison is made BOTH
///      ways and the report says which sources needed normalizing, rather than
///      normalizing silently and claiming a byte-for-byte match it did not get.
function lfOnly(buf) {
  return Buffer.from(buf.toString("utf8").replace(/\r\n/g, "\n"), "utf8");
}

/// @dev Deep equality that ignores object key ORDER. `rawMetadata` is solc's
///      canonical JSON (sorted keys); `metadata` is foundry's own re-parse of
///      it, and foundry emits the keys in a different order. Comparing the two
///      with `JSON.stringify` reports a clean artifact as edited, which it did.
function canonical(v) {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === "object") {
    return Object.keys(v)
      .sort()
      .reduce((o, k) => ((o[k] = canonical(v[k])), o), {});
  }
  return v;
}

function committedBytes(prefix, rel) {
  try {
    return execFileSync("git", ["show", `HEAD:${prefix}${rel.split(path.sep).join("/")}`], {
      maxBuffer: 64 * 1024 * 1024,
      // stderr discarded: an untracked path is an ANSWER here, not an error, and
      // git's "exists on disk, but not in HEAD" would otherwise print three
      // fatals above a report that says the same thing calmly.
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return null; // not tracked at HEAD
  }
}

/*//////////////////////////////////////////////////////////////////////////
                                  THE REPORT
//////////////////////////////////////////////////////////////////////////*/

const results = [];
function check(n, title, fn) {
  let ok = false;
  let detail = "";
  try {
    const r = fn();
    ok = r.ok;
    detail = r.detail;
  } catch (e) {
    ok = false;
    detail = e.message;
  }
  results.push({n, title, ok, detail});
  return ok;
}

function usage(msg) {
  console.error(`*** ${msg}`);
  console.error("");
  console.error("  node tools/v4-hooked-deploy/verify-hook-provenance.mjs [--hash 0x..] [--rebuild]");
  console.error("    [--portal 0x.. --rpc-url URL] [--json]");
  process.exit(2);
}

function parseArgs(argv) {
  const a = {hash: null, rebuild: false, portal: null, rpcUrl: process.env.ARC_RPC_URL || null, json: false};
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === "--rebuild") a.rebuild = true;
    else if (k === "--json") a.json = true;
    else if (k === "--hash") a.hash = (argv[++i] || "").toLowerCase();
    else if (k === "--portal") a.portal = (argv[++i] || "").toLowerCase();
    else if (k === "--rpc-url") a.rpcUrl = argv[++i];
    else if (k === "-h" || k === "--help") usage("usage");
    else usage(`unknown argument: ${k}`);
  }
  if (a.hash && !/^0x[0-9a-f]{64}$/.test(a.hash)) usage(`--hash is not 32 bytes of hex: ${a.hash}`);
  if (a.portal && !/^0x[0-9a-f]{40}$/.test(a.portal)) usage(`--portal is not an address: ${a.portal}`);
  if (a.portal && !a.rpcUrl) usage("--portal needs --rpc-url (or ARC_RPC_URL in the environment)");
  return a;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  if (!fs.existsSync(ARTIFACT)) {
    usage(
      `no artifact at ${ARTIFACT}. Run this from contracts-ark/ after 'forge build'. ` +
        "A missing artifact is not a failed provenance check, it is nothing to check."
    );
  }
  const artifact = JSON.parse(fs.readFileSync(ARTIFACT, "utf8"));
  const creation = Buffer.from(String(artifact.bytecode.object).replace(/^0x/, ""), "hex");
  const derived = "0x" + keccak256(creation).toString("hex");
  const raw = artifact.rawMetadata;
  // 🔴 EVERY BINDING VALUE IS READ FROM `rawMetadata`, NEVER FROM THE ARTIFACT'S
  // `metadata` OBJECT, AND THAT IS A MEASURED DISTINCTION RATHER THAN A STYLE.
  // Only `rawMetadata` is the string check 3 proves the bytecode commits to.
  // foundry's `metadata` field is its own re-parse and it is LOSSY: measured on
  // this artifact, the canonical form of `rawMetadata` is 41,079 characters and
  // the canonical form of `metadata` is 17,071, because foundry drops empty
  // `"outputs":[]` arrays from the ABI. It also strips the leading ":" from
  // every remapping. Neither difference touches what is asserted below, and
  // both are why the two are compared in check 2 field by field rather than
  // whole.
  const meta = JSON.parse(raw);
  const parsed = artifact.metadata;

  // -- 1. THE HASH ITSELF.
  check(1, "the creation-code hash", () => {
    if (!args.hash) {
      return {ok: true, detail: `derived ${derived} over ${creation.length} bytes (nothing to compare: no --hash)`};
    }
    return {
      ok: args.hash === derived,
      detail:
        args.hash === derived
          ? `${derived} over ${creation.length} bytes`
          : `expected ${args.hash}, this tree produces ${derived}`,
    };
  });

  // -- 2. THE ARTIFACT'S OWN INTERNAL CONSISTENCY.
  check(2, "the artifact's two copies of the metadata agree on what is asserted here", () => {
    const bad = [];
    const cmp = (label, a, b) => {
      if (JSON.stringify(canonical(a)) !== JSON.stringify(canonical(b))) bad.push(label);
    };
    cmp("compiler.version", meta.compiler, parsed.compiler);
    cmp("settings.evmVersion", meta.settings.evmVersion, parsed.settings.evmVersion);
    cmp("settings.optimizer", meta.settings.optimizer, parsed.settings.optimizer);
    cmp("settings.libraries", meta.settings.libraries, parsed.settings.libraries);
    cmp("settings.metadata", meta.settings.metadata, parsed.settings.metadata);
    cmp("settings.compilationTarget", meta.settings.compilationTarget, parsed.settings.compilationTarget);
    cmp("sources", meta.sources, parsed.sources);
    return {
      ok: bad.length === 0,
      detail:
        bad.length === 0
          ? "7 fields agree between rawMetadata and the artifact's parsed metadata"
          : `rawMetadata and the artifact's metadata disagree on: ${bad.join(", ")}`,
    };
  });

  // -- 3. 🔴 THE HINGE. Everything read out of rawMetadata below is a claim
  //    about the bytecode only because of this.
  const trailer = readTrailer(creation);
  check(3, "the creation code's trailer commits to that metadata", () => {
    const want = trailer.digest.toString("hex");
    const got = ipfsCidV0Digest(raw).toString("hex");
    return {
      ok: want === got,
      detail:
        want === got
          ? `ipfs multihash ${want} reproduced from ${raw.length} bytes of metadata`
          : `the trailer carries ${want}, the metadata hashes to ${got}`,
    };
  });

  // -- 4. THE COMPILER, FROM TWO PLACES THAT CANNOT BE EDITED TOGETHER.
  check(4, "the compiler is the reviewed one", () => {
    const fromMeta = String(meta.compiler.version).split("+")[0];
    const okTrailer = trailer.solc === EXPECT.solc;
    const okMeta = fromMeta === EXPECT.solc;
    return {
      ok: okTrailer && okMeta,
      detail:
        okTrailer && okMeta
          ? `solc ${EXPECT.solc}, agreeing in the bytecode trailer and in the metadata`
          : `expected ${EXPECT.solc}; trailer says ${trailer.solc}, metadata says ${fromMeta}`,
    };
  });

  // -- 5. THE SETTINGS THE DEPLOY SCRIPT PRINTS.
  check(5, "the recorded settings are the ones the deploy prints", () => {
    const s = meta.settings;
    const bad = [];
    if (s.evmVersion !== EXPECT.evmVersion) bad.push(`evmVersion ${s.evmVersion} != ${EXPECT.evmVersion}`);
    if (s.optimizer.enabled !== true) bad.push("optimizer is off");
    if (s.optimizer.runs !== EXPECT.optimizerRuns) bad.push(`runs ${s.optimizer.runs} != ${EXPECT.optimizerRuns}`);
    if (s.metadata?.bytecodeHash !== EXPECT.bytecodeHash) {
      bad.push(`bytecodeHash ${s.metadata?.bytecodeHash} != ${EXPECT.bytecodeHash}`);
    }
    return {
      ok: bad.length === 0,
      detail: bad.length === 0
        ? `evm ${s.evmVersion}, optimizer true runs=${s.optimizer.runs}, bytecodeHash ${EXPECT.bytecodeHash}`
        : bad.join("; "),
    };
  });

  // -- 6. 🔴 THE --libraries TRAP, FROM OUTSIDE THE COMPILER.
  //    The deploy script's P0 refuses this build. This says the same thing about
  //    an artifact on disk, which is the form an auditor months from now has.
  check(6, "no library map was supplied to this compilation", () => {
    const n = Object.keys(meta.settings.libraries || {}).length;
    return {
      ok: n === 0 && raw.includes('"libraries":{}'),
      detail:
        n === 0
          ? "settings.libraries is empty in both the parsed metadata and the raw string"
          : `settings.libraries names ${n} file(s): every hook address this build produces is moved`,
    };
  });

  // -- 7. THE SOURCES ON DISK ARE THE ONES THAT WERE COMPILED.
  const sources = Object.keys(meta.sources).sort();
  check(7, "every compiled source hashes to its recorded keccak", () => {
    const bad = [];
    const normalized = [];
    for (const rel of sources) {
      if (!fs.existsSync(rel)) {
        bad.push(`${rel}: absent from the working tree`);
        continue;
      }
      const buf = fs.readFileSync(rel);
      const want = meta.sources[rel].keccak256;
      const exact = "0x" + keccak256(buf).toString("hex");
      if (exact === want) continue;
      const norm = "0x" + keccak256(lfOnly(buf)).toString("hex");
      if (norm === want) normalized.push(rel);
      else bad.push(`${rel}: on disk ${exact} (LF-normalized ${norm}), metadata says ${want}`);
    }
    const exactCount = sources.length - normalized.length - bad.length;
    return {
      ok: bad.length === 0,
      detail:
        bad.length === 0
          ? `${sources.length} of ${sources.length} sources match: ${exactCount} byte-for-byte, ` +
            `${normalized.length} after CRLF->LF` +
            (normalized.length ? ` (${normalized.join(", ")})` : "")
          : bad.join("; "),
    };
  });

  // -- 8. AND THOSE FILES ARE THE COMMITTED ONES.
  const git = gitContext();
  check(8, "the working tree is the committed tree, for these sources", () => {
    if (!git) return {ok: false, detail: "git is not available or this is not a repository"};
    const differ = [];
    const untracked = [];
    for (const rel of sources) {
      const head = committedBytes(git.prefix, rel);
      if (head === null) {
        untracked.push(rel);
        continue;
      }
      // LF-normalized on BOTH sides for the reason {lfOnly} records: git stores
      // the blob with LF and a Windows checkout can hold CRLF, so a raw
      // comparison reports every file in such a tree as modified.
      if (!fs.existsSync(rel) || !lfOnly(head).equals(lfOnly(fs.readFileSync(rel)))) differ.push(rel);
    }
    const compared = sources.length - untracked.length;
    // 🔴 UNTRACKED IS REPORTED, NOT COUNTED AS A FAILURE, AND THE REASON IS IN
    // .gitignore: `lib/` is installed with --no-git and deliberately not
    // committed, so the vendored dependency sources CANNOT be compared against
    // HEAD in this repository. Calling that a failure would make every clean
    // run red and train the reader to ignore the result. What is a failure is a
    // TRACKED source that differs from HEAD.
    const outside = untracked.filter((r) => !r.startsWith("lib/"));
    const detail =
      `${compared} of ${sources.length} compared against HEAD ${git.head.slice(0, 10)}, ` +
      `${untracked.length} not tracked (${untracked.length ? untracked.join(", ") : "none"})` +
      (differ.length ? `; DIFFER FROM HEAD: ${differ.join(", ")}` : "") +
      (outside.length ? `; 🔴 untracked and NOT under lib/: ${outside.join(", ")}` : "");
    return {ok: differ.length === 0, detail};
  });

  // -- 9. OPTIONAL: THE ONE MODE THAT LITERALLY RE-DERIVES.
  if (args.rebuild) {
    check(9, "a fresh compile reproduces the same creation code", () => {
      const {OUT, ENV} = privateArtifacts("verify-provenance");
      // 🔴 THE SAFETY ASSERTION IS ON CONTENT, NOT ON MTIME, AND THE REASON IS
      // MEASURED. The first version used `repoOutUntouched`, which fingerprints
      // every path and mtime under the repo's own `out/`. It refused a
      // correct run: in the tree this was written in, other work was compiling
      // concurrently, so 692 files under `out/` moved during a three-minute
      // rebuild that never wrote one of them. Verified separately that
      // FOUNDRY_OUT does isolate the build - a controlled run wrote 684 files
      // into the private directory and ZERO into `out/`.
      //
      // So the mtime fingerprint is REPORTED and the byte comparison DECIDES.
      // What actually has to hold is that the artifact this tool read is not
      // the artifact the rebuild produced, and that `out/`'s copy is unchanged
      // across the rebuild. Both are content questions.
      const mtimeBefore = dirFingerprint(REPO_OUT);
      const sharedBefore = fs.readFileSync(ARTIFACT);
      fs.rmSync(OUT, {recursive: true, force: true});
      execFileSync("forge", ["build"], {env: ENV, stdio: "pipe", maxBuffer: 64 * 1024 * 1024});

      if (!fs.readFileSync(ARTIFACT).equals(sharedBefore)) {
        return {
          ok: false,
          detail: `the rebuild changed ${ARTIFACT} in the repository's own out/: refusing to report a result`,
        };
      }
      const freshPath = path.join(OUT, "ArgusV4TaxHook.sol/ArgusV4TaxHook.json");
      const fresh = JSON.parse(fs.readFileSync(freshPath, "utf8"));
      const freshCode = Buffer.from(String(fresh.bytecode.object).replace(/^0x/, ""), "hex");
      const same = freshCode.equals(creation);
      const churn = repoOutUntouched(mtimeBefore) ? "" : "; note: out/ mtimes moved (concurrent build in this tree)";
      return {
        ok: same,
        detail: same
          ? `${freshCode.length} bytes, byte-identical, built into ${path.basename(OUT)}/${churn}`
          : `fresh build is ${freshCode.length} bytes hashing to 0x${keccak256(freshCode).toString("hex")}${churn}`,
      };
    });
  }

  // -- 10. OPTIONAL: THE LINKED LIBRARIES, READ BACK OFF A DEPLOYED PORTAL.
  //
  //    🔴 THIS IS THE ONE THING THE DEPLOY SCRIPT CANNOT DO AND SAYS SO. P13
  //    and P13b check the identity of the code at the address THIS BUILD is
  //    linked against; they do not disassemble the Portal and read the PUSH20
  //    bytes back out, and inside a `forge script` run the two are equal by a
  //    property of the linker rather than by assertion. Off chain, with the
  //    artifact's own recorded runtime offsets and a node, they can be read.
  //
  //    🔴 NEVER RUN AGAINST A LIVE NODE. See the header: the logic was driven
  //    four ways against a synthetic node, Arc's own RPC was not.
  if (args.portal) {
    await checkPortal(args, results);
  }

  const failed = results.filter((r) => !r.ok);
  if (args.json) {
    console.log(JSON.stringify({derived, expected: args.hash, results, ok: failed.length === 0}, null, 2));
  } else {
    console.log("");
    console.log("=== ArgusV4TaxHook provenance ===");
    console.log(`artifact  ${ARTIFACT}`);
    console.log(`hash      ${derived}`);
    console.log(`bytes     ${creation.length}`);
    console.log("");
    for (const r of results) console.log(`  ${r.ok ? "PASS" : "FAIL"}  ${r.n}. ${r.title}\n        ${r.detail}`);
    console.log("");
    console.log(`${results.length - failed.length} of ${results.length} checks passed.`);
    if (failed.length) {
      console.log("");
      console.log("🔴 DO NOT RECORD THIS HASH AGAINST A DEPLOYMENT. A hook whose creation code is");
      console.log("not the committed tree's is a hook nobody can mine a salt for from this");
      console.log("repository, and on Arc there is no source verification to fall back on.");
    }
  }
  process.exit(failed.length ? 1 : 0);
}

/// @dev Split out because it is the only async path and the only one that talks
///      to a network. Offsets come from the ARTIFACT, values come from the
///      CHAIN: hardcoding offsets would go stale the first time the Portal is
///      edited, and hardcoding values would be the echo this whole item exists
///      to remove.
async function checkPortal(args, out) {
  const portalArtifact = JSON.parse(fs.readFileSync(PORTAL_ARTIFACT, "utf8"));
  const refs = portalArtifact.deployedBytecode.linkReferences || {};

  let code;
  try {
    const res = await fetch(args.rpcUrl, {
      method: "POST",
      headers: {"content-type": "application/json"},
      body: JSON.stringify({jsonrpc: "2.0", id: 1, method: "eth_getCode", params: [args.portal, "latest"]}),
    });
    const j = await res.json();
    if (j.error) throw new Error(j.error.message);
    code = Buffer.from(String(j.result).replace(/^0x/, ""), "hex");
  } catch (e) {
    out.push({n: 10, title: "the deployed Portal's linked libraries", ok: false, detail: `RPC: ${e.message}`});
    return;
  }
  if (code.length === 0) {
    out.push({n: 10, title: "the deployed Portal's linked libraries", ok: false, detail: `no code at ${args.portal}`});
    return;
  }

  const found = [];
  const bad = [];
  for (const [file, libs] of Object.entries(refs)) {
    for (const [name, sites] of Object.entries(libs)) {
      const seen = new Set();
      for (const s of sites) {
        if (s.start + s.length > code.length) {
          bad.push(`${name}: site at ${s.start} is past the deployed runtime (${code.length} bytes)`);
          continue;
        }
        seen.add("0x" + code.subarray(s.start, s.start + s.length).toString("hex"));
      }
      if (seen.size !== 1) {
        bad.push(`${name}: ${sites.length} sites hold ${seen.size} distinct addresses: ${[...seen].join(", ")}`);
      } else {
        const addr = [...seen][0];
        if (/^0x0{40}$/.test(addr)) bad.push(`${name}: the placeholder is still ZERO in the deployed runtime`);
        else found.push(`${name} (${file}, ${sites.length} sites) -> ${addr}`);
      }
    }
  }
  out.push({
    n: 10,
    title: "the deployed Portal's linked libraries, read back at the artifact's offsets",
    ok: bad.length === 0 && found.length > 0,
    detail: bad.length ? bad.join("; ") : found.join("; "),
  });
}

main().catch((e) => {
  console.error(`*** ${e.stack || e.message}`);
  process.exit(2);
});
