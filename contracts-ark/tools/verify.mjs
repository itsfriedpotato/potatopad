#!/usr/bin/env node
/**
 * Prove that a deployed Ark contract is the code in this repo.
 *
 *   node tools/verify.mjs <address> [--contract NAME] [--chain 5042] [--rpc URL]
 *   node tools/verify.mjs --emit ArkTaxToken [--dir DIR] [--address 0x..]
 *   node tools/verify.mjs --sourcify [--chain 5042]
 *   node tools/verify.mjs <address> --contract NAME --chain 5042002 --submit
 *
 *   --contract NAME  which src/ contract to compare against. Omit and every
 *                    src/ artifact is tried, which also identifies the address.
 *   --emit NAME      print the standard-json-input for NAME. With --dir, write
 *                    the whole publishable bundle there instead.
 *   --sourcify       ask Sourcify whether this chain can be verified at all.
 *   --submit         actually POST to Sourcify. Off by default, always.
 *   --out DIR        a different foundry build to compare against, so someone
 *                    who knows the deploy commit can point at that build.
 *   --rpc URL        one endpoint, used alone. No fallback: see below.
 *                    ARC_RPC_URL is treated differently: tried FIRST, then the
 *                    built-in list. It is the repo's house setting, not an
 *                    assertion about this one run.
 *   --json           machine-readable result
 *
 * Exit status: 0 matched, 1 mismatched, 2 could not tell (no code, or no node
 * would answer). 1 and 2 are different answers and must not be conflated.
 *
 * WHY THIS TOOL EXISTS, and what it deliberately is not
 *
 * It is not a wrapper around an explorer's verify endpoint, because for Arc
 * mainnet there is no such endpoint to wrap. arc-scan.org serves a Next.js 404
 * shell for `/api?module=contract&action=...` and for `/api/v2/smart-contracts/`
 * alike; it has a human /verifyContract page and nothing behind it. That page
 * submits to Sourcify, and Sourcify answers, from its own verify endpoint with
 * a fully-formed request body:
 *
 *     {"customCode":"unsupported_chain","message":"Chain 5042 not found"}
 *
 * Chain 5042002 ("Arc Testnet") IS in Sourcify's list. Chain 5042 is not. So
 * mainnet cannot be verified today by anyone, by any route, and no amount of
 * client code changes that. See VERIFICATION.md.
 *
 * What is left is the thing that actually matters, which is that a stranger can
 * check us without trusting an explorer badge: publish the exact compiler input
 * we built from, and compare the bytecode we compiled against the bytecode that
 * is on chain. That is what this does. The Sourcify check is one request, so
 * that on the day 5042 is listed this file works with no code change.
 *
 * WHAT IS COMPARED, AND WHAT IS NOT
 *
 * A solc artifact and the code on chain are never byte-identical by accident,
 * and two things legitimately differ:
 *
 *   1. The CBOR metadata trailer. solc appends a hash of the source metadata,
 *      so two builds of semantically identical code from different file paths,
 *      comments, or library versions produce different trailers. It is stripped
 *      from both sides - but only after checking the "solc" marker is really
 *      there. Reading the last two bytes as a length and chopping blind is how
 *      you manufacture a match on a contract that has no trailer at all.
 *   2. Immutables. solc leaves zeros in the artifact and the constructor writes
 *      the real values into the runtime code. Those spans are masked on both
 *      sides using the artifact's own immutableReferences, and the on-chain
 *      values are printed rather than hidden, so a reader can check them. The
 *      masking is skipped, and said to be skipped, when the two sides are
 *      different sizes: the artifact's offsets do not describe some other
 *      contract's code, and zeroing them there would just corrupt the diff.
 *
 * Both are reported, every run, with byte counts. A verdict that does not say
 * what it skipped is not a verification.
 *
 * HONEST LIMITS
 *
 *   - The immutable-masking path is UNEXERCISED against a real deployment.
 *     ArkPortal is the only contract here with immutables and it has never been
 *     deployed, so that code has never run on anything but a synthetic case.
 *     Treat its first real output with suspicion, not trust.
 *   - Immutables are printed as raw words at their byte offsets, not by name.
 *     Naming them needs the AST, which foundry does not emit under the current
 *     `extra_output`. The tool says "unnamed" rather than guessing an order.
 *   - Constructor arguments are not recovered. Runtime code is compared;
 *     creation code and its trailing ABI-encoded args are not.
 *   - A match proves the deployed code is this source. It proves nothing about
 *     whether this source is safe, or about who holds the keys.
 *
 * ARC SPECIFICS
 *
 *   - `https://arc-mainnet-rpc.baracat.meme` answers small calls but returned
 *     "tất cả upstream tạm hết sức" for every `eth_getCode` on an 11KB contract
 *     while happily serving the 45-byte clone at the same address book.
 *     `https://rpc.arc-scan.org` served all of them. So the list is tried in
 *     turn and the one that answered is printed. ARC_RPC_URL, when set, goes to
 *     the FRONT of that list rather than replacing it: it is the value every
 *     other tool in this directory reads, and a tool whose whole job is pulling
 *     11KB of bytecode must not answer UNKNOWN because one endpoint is having a
 *     bad minute. An endpoint passed with --rpc IS used alone, with no
 *     fallback, because someone naming a node on the command line is asking
 *     about that node. An RPC failure is reported as UNKNOWN and never as a
 *     mismatch.
 *   - Endpoints are printed with path and query redacted. This repo's own
 *     ARC_RPC_URL is a provider URL whose path carries an API key, and a
 *     verification run is precisely the output someone pastes into an issue.
 *   - A body starting with "<" is an HTML error page. It is a failure, never
 *     data.
 *   - Every Ark token users actually hold is an EIP-1167 clone, not the
 *     implementation. So a clone gets TWO verdicts: the 45-byte proxy runtime
 *     is exact arithmetic and either is or is not the canonical clone of some
 *     implementation, and that implementation is then verified separately. The
 *     overall verdict is the weaker of the two. A green proxy line on top of a
 *     red implementation line is not a verified token.
 *
 * No dependencies. `forge` is shelled out to for the standard-json-input, the
 * same way tools/supply-buy.mjs delegates signing to `cast`: it is already a
 * hard requirement of this repo and it is the authority on what solc was fed.
 */

import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {spawnSync} from "node:child_process";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// ------------------------------------------------------------- constants ---

const CHAINS = {
  5042: {
    name: "Arc mainnet",
    // Ordered by observed reliability for eth_getCode on large contracts, which
    // is the opposite of the order you would pick for anything else. See the
    // header: baracat is the house default and fails exactly this call.
    rpcs: ["https://rpc.arc-scan.org", "https://arc-mainnet-rpc.baracat.meme"],
    explorer: "https://arc-scan.org",
  },
  5042002: {
    name: "Arc testnet",
    // Not invented and not from this repo, which has never held one: this is
    // the endpoint ethereum-lists/chains publishes for 5042002, and it was
    // checked once - eth_chainId returns 0x4cef52, which is 5042002. Override
    // with --rpc if it moves.
    rpcs: ["https://rpc.testnet.arc.network"],
    explorer: "https://testnet.arcscan.app",
  },
};

const SOURCIFY = "https://sourcify.dev/server";

// EIP-1167 as OpenZeppelin's Clones library emits it: 45 bytes, the middle 20
// of which are the implementation. Nothing else about a clone is variable, so
// this is an exact comparison and not a heuristic.
const CLONE_HEAD = "363d3d373d3d3d363d73";
const CLONE_TAIL = "5af43d82803e903d91602b57fd5bf3";

// CBOR trailer, last bytes: text(4) "solc" bytes(3) <major><minor><patch>.
// Present since solc 0.8 unless appendCBOR is turned off.
const SOLC_MARKER = /64736f6c6343[0-9a-f]{6}$/;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// -------------------------------------------------------------------- rpc --

let rpcId = 0;
let rpcUsed = null;
const rpcTried = [];

/**
 * One JSON-RPC call across a list of endpoints.
 *
 * Each endpoint gets its own retries, because the Arc public nodes fail
 * transiently under any load; then the next endpoint is tried, because at least
 * one of them fails this particular method deterministically. Returning null is
 * not an option: the caller must be able to tell "no code at this address" from
 * "nobody would tell me", and only one of those is a finding.
 */
async function rpc(endpoints, method, params) {
  let last = null;
  for (const url of endpoints) {
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: {"content-type": "application/json"},
          body: JSON.stringify({jsonrpc: "2.0", id: ++rpcId, method, params}),
        });
        const text = await res.text();
        if (text.trimStart().startsWith("<")) throw new Error(`HTML error page (HTTP ${res.status})`);
        const body = JSON.parse(text);
        if (body.error) throw new Error(body.error.message);
        rpcUsed = url;
        if (!rpcTried.includes(url)) rpcTried.push(url);
        return body.result;
      } catch (e) {
        last = e;
        await sleep(250 * 2 ** attempt); // 250ms, 500, 1s, 2s
      }
    }
    if (!rpcTried.includes(url)) rpcTried.push(url);
  }
  throw new Error(`${method} failed on every endpoint. Last error: ${last && last.message}`);
}

// -------------------------------------------------------------- artifacts --

// Artifacts skipped by loadArtifacts because their src/ file no longer exists.
// Reported, never silently swallowed: see the guard in loadArtifacts.
const staleArtifacts = [];

/**
 * Every artifact in out/ whose compilation target is a file in src/.
 *
 * Restricted to src/ on purpose. out/ also holds forge-std, OpenZeppelin and
 * the test helpers, and matching a deployed address against a test mock would
 * be a confidently wrong answer rather than no answer.
 */
function loadArtifacts(outDir) {
  const found = [];
  staleArtifacts.length = 0;
  let dirs;
  try {
    dirs = fs.readdirSync(outDir, {withFileTypes: true});
  } catch {
    throw new Error(
      `no build output at ${outDir}\n` + `Run: cd ${ROOT} && forge build`
    );
  }
  for (const d of dirs) {
    if (!d.isDirectory()) continue;
    for (const f of fs.readdirSync(path.join(outDir, d.name))) {
      if (!f.endsWith(".json")) continue;
      let j;
      try {
        j = JSON.parse(fs.readFileSync(path.join(outDir, d.name, f), "utf8"));
      } catch {
        continue;
      }
      const target = j?.metadata?.settings?.compilationTarget;
      if (!target) continue;
      const [sourcePath, name] = Object.entries(target)[0];
      if (!sourcePath.startsWith("src/")) continue;
      // forge does not prune out/ when a source file is deleted or renamed, so
      // a build of a file that is no longer in src/ survives every later
      // `forge build` and can win a comparison outright. That reports "this is
      // the code in this repo" about source the repo does not contain, which is
      // the one answer a verification tool must never give. Dropped, and said
      // out loud rather than dropped quietly.
      if (!fs.existsSync(path.join(ROOT, sourcePath))) {
        staleArtifacts.push(`${name} (${sourcePath})`);
        continue;
      }
      const runtime = (j.deployedBytecode?.object || "").replace(/^0x/, "");
      if (!runtime) continue;
      found.push({
        name,
        sourcePath,
        identifier: `${sourcePath}:${name}`,
        runtime,
        immutableReferences: j.deployedBytecode.immutableReferences || {},
        selectors: Object.values(j.methodIdentifiers || {}),
        compiler: j.metadata.compiler.version,
        settings: j.metadata.settings,
      });
    }
  }
  found.sort((a, b) => a.name.localeCompare(b.name));
  return found;
}

// ---------------------------------------------------------- normalisation --

/**
 * Split the CBOR metadata trailer off runtime code, but only if it is really
 * there. Anything less than certain leaves the code whole and says why: a
 * blind chop of "the last N bytes" on a contract compiled with appendCBOR off
 * removes real instructions from both sides and can turn a mismatch green.
 */
function splitMetadata(code) {
  if (code.length < 8) return {core: code, meta: "", stripped: false, why: "too short to carry a trailer"};
  const n = parseInt(code.slice(-4), 16);
  if (!Number.isFinite(n) || n < 2 || (n + 2) * 2 > code.length) {
    return {core: code, meta: "", stripped: false, why: "trailing length word is not a plausible CBOR length"};
  }
  const meta = code.slice(code.length - 4 - n * 2, code.length - 4);
  if (!SOLC_MARKER.test(meta)) {
    return {core: code, meta: "", stripped: false, why: 'no "solc" marker where the trailer should end'};
  }
  return {core: code.slice(0, code.length - 4 - n * 2), meta, stripped: true, why: ""};
}

/** Base58btc, for turning the metadata multihash into a fetchable IPFS CID. */
function base58(bytes) {
  const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  let n = 0n;
  for (const b of bytes) n = n * 256n + BigInt(b);
  let out = "";
  while (n > 0n) {
    out = ALPHABET[Number(n % 58n)] + out;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    out = "1" + out;
  }
  return out;
}

/**
 * The IPFS CID inside a metadata trailer, or null if it carries a bzzr hash
 * instead. `69706673` is the ASCII "ipfs" (the CBOR text(4) marker `64` sits
 * immediately before it and is not matched), `5822` is bytes(34), and those 34
 * bytes are the sha2-256 multihash. Printing it as a CID matters: it is how a
 * third party fetches the exact metadata JSON solc produced for the code that
 * is actually on chain, without asking us for anything.
 */
function metadataCid(meta) {
  const m = /697066735822(1220[0-9a-f]{64})/.exec(meta);
  if (!m) return null;
  return base58(Buffer.from(m[1], "hex"));
}

/**
 * Zero out every immutable span, on both the artifact and the on-chain code,
 * using offsets solc itself recorded. Returns the on-chain words too: an
 * immutable that is masked and never shown is a hole in the verification, and
 * printing the value at least lets a reader check it against what the
 * constructor was supposed to receive.
 *
 * NOTE: never run against a real deployment. ArkPortal is the only contract in
 * src/ with immutables and it has never been deployed.
 */
function maskImmutables(code, refs) {
  const spans = [];
  for (const [astId, list] of Object.entries(refs || {})) {
    for (const s of list) spans.push({astId, start: s.start, length: s.length});
  }
  if (spans.length === 0) return {code, spans: [], values: []};
  spans.sort((a, b) => a.start - b.start);
  const bytes = Buffer.from(code, "hex");
  const values = [];
  for (const s of spans) {
    if (s.start + s.length > bytes.length) {
      return {code, spans, values, error: `immutable span ${s.start}+${s.length} runs past ${bytes.length} bytes`};
    }
    values.push({...s, value: bytes.subarray(s.start, s.start + s.length).toString("hex")});
    bytes.fill(0, s.start, s.start + s.length);
  }
  return {code: bytes.toString("hex"), spans, values};
}

/** The implementation an EIP-1167 clone points at, or null if this is not one. */
function minimalProxyTarget(code) {
  if (code.length !== 90) return null;
  if (!code.startsWith(CLONE_HEAD) || !code.endsWith(CLONE_TAIL)) return null;
  return "0x" + code.slice(20, 60);
}

/**
 * How much of a contract's external ABI is present in a blob of code, as a
 * fraction of its selectors found as PUSH4 operands in the dispatcher.
 *
 * This IDENTIFIES, it does not verify. Its whole job is to answer "which of our
 * contracts is this, roughly" when the caller did not say, so that a mismatch
 * report names something useful. Ranking by shared leading bytes does not work:
 * every solc dispatcher opens with the same 11-byte prologue, so all nine
 * artifacts tie at 11 and the "closest" one is whichever sorted first.
 */
function abiCoverage(artifact, code) {
  // A library or a constants file has no external ABI, so it has nothing to
  // find and must sort BELOW a real contract that scored zero, not level with
  // it. Returning 0 for both put a 32-byte library above the actual answer.
  if (artifact.selectors.length === 0) return -1;
  let hits = 0;
  for (const sel of artifact.selectors) if (code.includes("63" + sel)) hits++;
  return hits / artifact.selectors.length;
}

/** First differing byte, for a mismatch report that points somewhere. */
function firstDiff(a, b) {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i += 2) if (a[i] !== b[i] || a[i + 1] !== b[i + 1]) return i / 2;
  return a.length === b.length ? -1 : n / 2;
}

// -------------------------------------------------------------- comparison --

/**
 * Compare one artifact against one blob of on-chain runtime code.
 *
 * Three verdicts. Two of them are Sourcify's own status values, so the words
 * mean on an explorer what they mean here. Checked against Sourcify APIv2's
 * OpenAPI 2.1.0 document, where the status enum is exactly
 * ["match", "exact_match", null]:
 *
 *   exact_match  the executable code AND the metadata trailer are ours. Only
 *                immutable slots may differ, holding what the constructor wrote
 *   match        identical executable code, different metadata trailer. The
 *                sources differed somewhere the compiler recorded and the
 *                bytecode does not show: a path, a comment, a dependency
 *   mismatch     the executable code differs. This is OUR word for Sourcify's
 *                null, because a CLI printing "VERDICT: NULL" reads as a bug
 */
function compare(artifact, onchain) {
  // The offsets come from the artifact, so they only describe the on-chain code
  // if the two are the same length. When they are not, this is already a
  // mismatch and masking the deployed side would zero out unrelated
  // instructions and print meaningless "immutable values". Skip it and say so.
  const sameSize = artifact.runtime.length === onchain.length;
  const artMask = maskImmutables(artifact.runtime, artifact.immutableReferences);
  const chainMask = sameSize
    ? maskImmutables(onchain, artifact.immutableReferences)
    : {code: onchain, spans: [], values: []};
  const artSplit = splitMetadata(artMask.code);
  const chainSplit = splitMetadata(chainMask.code);

  const same = artSplit.core === chainSplit.core;
  // Raw byte equality is the WRONG test for exactness. A contract with
  // immutables can never be raw-equal to its artifact: solc leaves zeros there
  // and the constructor writes the real values in. Filled immutable slots are
  // the expected state of correct code, so exactness is "same executable core
  // AND same metadata trailer", and it is the trailer alone that separates
  // exact_match from match.
  const sameTrailer = artSplit.meta === chainSplit.meta;
  return {
    verdict: !same ? "mismatch" : sameTrailer ? "exact_match" : "match",
    exact: same && sameTrailer,
    sameTrailer,
    artifactBytes: artifact.runtime.length / 2,
    onchainBytes: onchain.length / 2,
    comparedBytes: chainSplit.core.length / 2,
    artifactComparedBytes: artSplit.core.length / 2,
    trailer: {
      artifact: artSplit,
      onchain: chainSplit,
      artifactCid: artSplit.stripped ? metadataCid(artSplit.meta) : null,
      onchainCid: chainSplit.stripped ? metadataCid(chainSplit.meta) : null,
    },
    immutables: {
      count: artMask.spans.length,
      spans: artMask.spans,
      maskedOnChain: sameSize,
      onchainValues: chainMask.values,
      error: artMask.error || chainMask.error || null,
    },
    diffAt: same ? -1 : firstDiff(artSplit.core, chainSplit.core),
    cores: {artifact: artSplit.core, onchain: chainSplit.core},
  };
}

// --------------------------------------------------------------- sourcify --

/**
 * Is this chain verifiable at all? One request, asked once per run.
 *
 * Gated on the chain LIST, not on a submit attempt: Sourcify validates the
 * request body before the chain, so a 400 about a missing field on an
 * unsupported chain says nothing about chain support, and a run that guessed
 * from that would be wrong in both directions.
 */
async function sourcifyChain(chainId) {
  const res = await fetch(`${SOURCIFY}/chains`);
  const text = await res.text();
  if (text.trimStart().startsWith("<")) throw new Error("Sourcify returned an HTML page, not the chain list");
  const chains = JSON.parse(text);
  const hit = chains.find((c) => Number(c.chainId) === Number(chainId));
  return {total: chains.length, listed: !!hit, supported: !!(hit && hit.supported), entry: hit || null};
}

/** Already verified there? Only meaningful on a listed chain. */
async function sourcifyLookup(chainId, address) {
  try {
    const res = await fetch(`${SOURCIFY}/v2/contract/${chainId}/${address}`);
    const body = JSON.parse(await res.text());
    if (res.status === 200) return body;
    return null;
  } catch {
    return null;
  }
}

/**
 * The exact request body Sourcify's v2 verify endpoint wants. Emitted whether
 * or not the chain is supported, because the file is the deliverable: it is
 * what a third party or a future explorer consumes, and for chain 5042002 it
 * can be POSTed today.
 */
function sourcifyBody(stdJson, artifact) {
  return {
    stdJsonInput: stdJson,
    compilerVersion: artifact.compiler,
    contractIdentifier: artifact.identifier,
  };
}

async function sourcifySubmit(chainId, address, body) {
  const res = await fetch(`${SOURCIFY}/v2/verify/${chainId}/${address}`, {
    method: "POST",
    headers: {"content-type": "application/json"},
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {}
  return {status: res.status, body: parsed, raw: text.slice(0, 400)};
}

// ------------------------------------------------------------ standard json --

/**
 * The standard-json-input forge would hand an explorer.
 *
 * Read from forge rather than reassembled from the artifact metadata, which
 * carries source HASHES but not source CONTENT: rebuilding the input by reading
 * files off disk would silently publish whatever the working tree happens to
 * hold. forge resolves the same import graph solc was given. Settings are read
 * out of it afterwards and printed, never hardcoded, so a change to
 * foundry.toml shows up here instead of being contradicted by a comment.
 */
function standardJson(identifier, address) {
  const r = spawnSync(
    "forge",
    ["verify-contract", "--show-standard-json-input", address || "0x0000000000000000000000000000000000000000", identifier],
    {cwd: ROOT, encoding: "utf8", maxBuffer: 256 * 1024 * 1024}
  );
  if (r.error || r.status !== 0) {
    throw new Error(
      `forge could not produce the standard-json-input for ${identifier}\n` +
        (r.stderr || r.error?.message || "").trim()
    );
  }
  return JSON.parse(r.stdout);
}

// ----------------------------------------------------------------- output --

const b = (n) => `${n} bytes`;

/**
 * An endpoint, in a form that is safe to paste anywhere.
 *
 * This repo's own ARC_RPC_URL is a provider URL whose PATH is an API key, and
 * every line this tool prints is meant to be handed to a stranger as evidence.
 * Host and port are what a reader needs in order to repeat the call against the
 * same node; the path and query are not, so they are replaced rather than
 * shown. An unparseable value is not printed at all: the one thing worse than
 * hiding an endpoint is echoing a secret because URL() did not like it.
 */
function redactRpc(url) {
  if (!url) return String(url);
  let u;
  try {
    u = new URL(url);
  } catch {
    return "<unparseable endpoint, not printed>";
  }
  const carriesMore = (u.pathname && u.pathname !== "/") || u.search || u.username || u.password;
  return u.origin + (carriesMore ? "/<redacted>" : "");
}

function printSettings(std, artifact) {
  const s = std.settings;
  console.log(`  COMPILER INPUT  ${artifact.identifier}`);
  console.log(`    solc            ${artifact.compiler}`);
  console.log(`    optimizer       ${s.optimizer.enabled ? `enabled, ${s.optimizer.runs} runs` : "disabled"}`);
  console.log(`    evm version     ${s.evmVersion}`);
  console.log(`    via-ir          ${s.viaIR ? "yes" : "no"}`);
  console.log(`    metadata hash   ${s.metadata?.bytecodeHash}, CBOR ${s.metadata?.appendCBOR === false ? "not appended" : "appended"}`);
  console.log(`    sources         ${Object.keys(std.sources).length} files`);
  console.log(`    libraries       ${Object.keys(s.libraries || {}).length === 0 ? "none (nothing to link)" : JSON.stringify(s.libraries)}`);
  for (const r of s.remappings || []) console.log(`    remapping       ${r}`);
}

function printComparison(c) {
  console.log("");
  console.log("  NORMALISATION   what is compared, and what is not");
  const t = c.trailer;
  if (t.onchain.stripped && t.artifact.stripped) {
    console.log(`    CBOR trailer    stripped from both: ${b(t.onchain.meta.length / 2)} on chain, ${b(t.artifact.meta.length / 2)} local`);
    if (t.onchainCid) console.log(`      on chain      ipfs ${t.onchainCid}`);
    if (t.artifactCid) console.log(`      local         ipfs ${t.artifactCid}`);
  } else {
    // Reported per side, because it is decided per side. "full bytes compared,
    // including any trailer" was wrong in the one-sided case, which is the
    // common one: a local build always carries a trailer, so what actually
    // happens is that the local side IS stripped and the deployed side is not.
    // The two compared sizes further down are then sizes of unlike things,
    // and saying so is the entire point of printing this section at all.
    console.log("    CBOR trailer    NOT stripped from both sides:");
    console.log(
      `      on chain      ${t.onchain.stripped ? `stripped, ${b(t.onchain.meta.length / 2)}` : `left in place. ${t.onchain.why}`}`
    );
    console.log(
      `      local         ${t.artifact.stripped ? `stripped, ${b(t.artifact.meta.length / 2)}` : `left in place. ${t.artifact.why}`}`
    );
    console.log("                    Whatever was left in place was compared as code.");
  }
  if (c.immutables.count === 0) {
    console.log("    immutables      none in this contract, nothing masked");
  } else if (!c.immutables.maskedOnChain) {
    console.log(`    immutables      ${c.immutables.count} span(s) in the local build, NOT masked on either`);
    console.log("                    side: the two are different sizes, so the artifact's");
    console.log("                    offsets do not describe the deployed code. Full bytes");
    console.log("                    compared. This is a mismatch regardless.");
  } else {
    const bytes = c.immutables.spans.reduce((s, x) => s + x.length, 0);
    console.log(`    immutables      ${c.immutables.count} span(s) masked on both sides, ${bytes} bytes not compared`);
    console.log("                    UNEXERCISED CODE PATH: no contract with immutables");
    console.log("                    has ever been deployed from this repo. Check these.");
    for (const v of c.immutables.onchainValues) {
      console.log(`      @${String(v.start).padStart(6)}  0x${v.value}`);
    }
    console.log("                    (unnamed: naming them needs the AST, which is not built)");
    if (c.immutables.error) console.log(`      !! ${c.immutables.error}`);
  }
  console.log(`    compared        ${b(c.comparedBytes)} on chain vs ${b(c.artifactComparedBytes)} local`);
  console.log("");

  if (c.verdict === "exact_match") {
    console.log("  VERDICT: EXACT MATCH");
    if (c.immutables.count === 0 || !c.immutables.maskedOnChain) {
      console.log("    Every byte of the deployed runtime code, metadata trailer included,");
      console.log("    is what this repo compiles. Nothing was skipped.");
    } else {
      console.log("    The executable code and the metadata trailer are what this repo");
      console.log("    compiles. The only bytes that differ are the immutable slots, which");
      console.log("    hold what the constructor wrote and are listed above. That is the");
      console.log("    expected state of a correctly deployed contract, not a gap.");
    }
  } else if (c.verdict === "match") {
    console.log('  VERDICT: MATCH (Sourcify\'s "match": code yes, metadata no)');
    console.log("    The executable code is identical. The metadata trailers are not, so");
    console.log("    the sources fed to solc differed somewhere the compiler recorded: a");
    console.log("    file path, a comment, a dependency version. The deployed contract");
    console.log("    behaves as this source says. It was not built from this exact tree.");
  } else {
    console.log("  VERDICT: MISMATCH");
    console.log(`    The deployed code is not this contract as currently built.`);
    console.log(`    Sizes differ by ${Math.abs(c.comparedBytes - c.artifactComparedBytes)} bytes.`);
    if (c.diffAt >= 0) {
      const i = c.diffAt * 2;
      const w = (s) => s.slice(Math.max(0, i - 12), i + 48);
      console.log(`    First difference at byte ${c.diffAt}:`);
      console.log(`      on chain  ...${w(c.cores.onchain)}...`);
      console.log(`      local     ...${w(c.cores.artifact)}...`);
    }
    console.log("");
    console.log("    This is not by itself evidence of anything wrong. The usual cause is");
    console.log("    that the source moved on after the deploy. To resolve it, build at the");
    console.log("    commit the address was deployed from and re-run with --out on that");
    console.log("    build's output. If nobody knows which commit that was, the contract");
    console.log("    cannot be verified against this repo at all, and that is the finding.");
  }
}

// ------------------------------------------------------------------- main --

function usage() {
  console.error(
    [
      "usage:",
      "  node tools/verify.mjs <address> [--contract NAME] [--chain ID] [--rpc URL] [--out DIR] [--json]",
      "  node tools/verify.mjs --emit NAME [--dir DIR] [--address 0x..] [--chain ID]",
      "  node tools/verify.mjs --sourcify [--chain ID]",
      "",
      "  --submit  POST to Sourcify. Never happens without it.",
    ].join("\n")
  );
  process.exit(1);
}

async function main() {
  const args = process.argv.slice(2);
  const flag = (name, dflt) => {
    const i = args.indexOf(name);
    return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : dflt;
  };
  const has = (name) => args.includes(name);

  const chainId = Number(flag("--chain", "5042"));
  const chain = CHAINS[chainId] || {name: `chain ${chainId}`, rpcs: [], explorer: null};
  const outDir = path.resolve(ROOT, flag("--out", "out"));
  const asJson = has("--json");
  const address = (args.find((a) => /^0x[0-9a-fA-F]{40}$/.test(a)) || flag("--address", "")).toLowerCase();

  // An endpoint named on the command line is used ALONE. Falling back to the
  // built-in list would answer a question the caller did not ask: someone who
  // passes --rpc is usually checking that specific node, and quietly reading a
  // different one turns "this node disagrees" into a green result.
  //
  // ARC_RPC_URL is not that. It is the repo-wide default the other tools in
  // this directory read, and nobody exporting it is making a claim about this
  // one run. So it goes to the front of the built-in list instead of replacing
  // it: used alone it would hand this tool the same single point of failure the
  // built-in ordering exists to route around, and the header records that the
  // house endpoint is the one that fails eth_getCode on an 11KB contract. Any
  // fallback is announced in the output, never hidden.
  const explicitRpc = flag("--rpc", "");
  const envRpc = (process.env.ARC_RPC_URL || "").trim();
  const rpcs = explicitRpc
    ? [explicitRpc]
    : envRpc
    ? [envRpc, ...chain.rpcs.filter((u) => u !== envRpc)]
    : [...chain.rpcs];

  // ---- --sourcify: is this chain verifiable yet, by anyone --------------

  if (has("--sourcify") && !address) {
    const s = await sourcifyChain(chainId);
    console.log("");
    console.log(`  SOURCIFY  chain ${chainId} (${chain.name})`);
    console.log(`    chains listed   ${s.total}`);
    console.log(`    this chain      ${s.listed ? (s.supported ? "listed and supported" : "listed but NOT supported") : "NOT LISTED"}`);
    if (!s.listed) {
      console.log("");
      console.log("    Nothing can be verified on this chain, by us or by anyone, until");
      console.log("    Sourcify adds it. arc-scan.org verifies through Sourcify, so the");
      console.log("    explorer's own /verifyContract page cannot succeed either.");
      console.log("    See VERIFICATION.md for who unblocks this and how.");
    }
    console.log("");
    return;
  }

  // ---- --emit: the publishable compiler input ---------------------------

  const emitName = flag("--emit", null);
  if (emitName) {
    const artifacts = loadArtifacts(outDir);
    const artifact = artifacts.find((a) => a.name === emitName);
    if (!artifact) {
      console.error(`no src/ contract named ${emitName}. Have: ${artifacts.map((a) => a.name).join(", ")}`);
      process.exit(1);
    }
    const std = standardJson(artifact.identifier, address);
    const dir = flag("--dir", null);
    if (!dir) {
      // 180KB of JSON, so `| head` is the natural way to look at it and an
      // EPIPE stack trace on the closed pipe is just noise. Scoped to this
      // branch because this is the only output large enough to be piped into
      // something that closes early; nothing else here needs the handler.
      process.stdout.on("error", (e) => {
        if (e.code !== "EPIPE") throw e;
      });
      process.stdout.write(JSON.stringify(std));
      return;
    }
    const target = path.resolve(process.cwd(), dir);
    fs.mkdirSync(target, {recursive: true});
    const body = sourcifyBody(std, artifact);
    fs.writeFileSync(path.join(target, "standard-json-input.json"), JSON.stringify(std, null, 2));
    fs.writeFileSync(path.join(target, "sourcify-request.json"), JSON.stringify(body, null, 2));
    const addrForCurl = address || "<ADDRESS>";
    fs.writeFileSync(
      path.join(target, "README.txt"),
      [
        `${artifact.identifier}`,
        `solc ${artifact.compiler}`,
        `optimizer ${std.settings.optimizer.enabled ? `on, ${std.settings.optimizer.runs} runs` : "off"}`,
        `evm version ${std.settings.evmVersion}`,
        `metadata bytecodeHash ${std.settings.metadata?.bytecodeHash}`,
        `sources ${Object.keys(std.sources).length}`,
        "",
        "Rebuild and compare:",
        `  cd contracts-ark && forge build`,
        `  node tools/verify.mjs ${addrForCurl} --contract ${artifact.name} --chain ${chainId}`,
        "",
        "Submit to Sourcify (only on a chain Sourcify lists; 5042002 yes, 5042 no):",
        `  curl -X POST ${SOURCIFY}/v2/verify/${chainId}/${addrForCurl} \\`,
        `    -H 'content-type: application/json' \\`,
        `    --data-binary @sourcify-request.json`,
        "",
      ].join("\n")
    );
    console.log("");
    printSettings(std, artifact);
    console.log("");
    console.log(`  WROTE  ${target}`);
    console.log("    standard-json-input.json   the exact input solc was given");
    console.log("    sourcify-request.json      ready to POST, chain permitting");
    console.log("    README.txt                 the recipe, in the bundle");
    console.log("");
    return;
  }

  if (!address) usage();

  // ---- the comparison ---------------------------------------------------

  if (rpcs.length === 0) {
    console.error(
      `no RPC for chain ${chainId}. This repo has never held a ${chain.name} URL and\n` +
        `will not invent one. Pass --rpc URL or set ARC_RPC_URL.`
    );
    process.exit(1);
  }

  const artifacts = loadArtifacts(outDir);
  const wanted = flag("--contract", null);
  // Checked before the first RPC call: a typo'd name is a typo whether or not
  // the chain answers, and there is no reason to read 11KB of bytecode to find
  // that out.
  if (wanted && !artifacts.some((a) => a.name === wanted)) {
    console.error(`no src/ contract named ${wanted}. Have: ${artifacts.map((a) => a.name).join(", ")}`);
    process.exitCode = 1;
    return;
  }

  let onchain;
  try {
    const code = await rpc(rpcs, "eth_getCode", [address, "latest"]);
    onchain = (code || "0x").replace(/^0x/, "");
  } catch (e) {
    console.log("");
    console.log(`  VERDICT: UNKNOWN. Could not read code at ${address}.`);
    console.log(`  ${e.message}`);
    console.log("  This is an RPC failure, not a mismatch. Nothing was compared.");
    console.log("");
    process.exitCode = 2;
    return;
  }

  console.log("");
  console.log("  ARK CONTRACT VERIFICATION");
  console.log(`    address         ${address}`);
  console.log(`    chain           ${chainId} (${chain.name})`);
  console.log(`    rpc             ${redactRpc(rpcUsed)}`);
  if (rpcTried.length > 1) {
    console.log(
      `                    (tried and failed: ${rpcTried
        .filter((u) => u !== rpcUsed)
        .map(redactRpc)
        .join(", ")})`
    );
  }
  console.log(`    build           ${outDir}`);
  if (staleArtifacts.length) {
    console.log(`    stale artifacts ${staleArtifacts.length} ignored: ${staleArtifacts.join(", ")}`);
    console.log("                    out/ holds a build of a src/ file that is no longer");
    console.log("                    there. Not compared against. forge clean && forge build");
  }

  if (onchain === "") {
    console.log("");
    console.log("  VERDICT: NO CODE. This address holds no bytecode: an EOA, a contract");
    console.log("  that has not been deployed yet, or one that selfdestructed.");
    console.log("");
    process.exitCode = 2;
    return;
  }
  console.log(`    runtime code    ${b(onchain.length / 2)}`);

  // Stage one: is this a clone? Every Ark token a holder owns is.
  const impl = minimalProxyTarget(onchain);
  const results = [];
  if (impl) {
    console.log("");
    console.log("  STAGE 1  proxy");
    console.log("    shape           EIP-1167 minimal proxy, 45 bytes, byte-exact");
    console.log(`    implementation  ${impl}`);
    console.log("    VERDICT: EXACT MATCH for the canonical clone of that implementation.");
    console.log("    This says NOTHING about the implementation. That is stage 2, and the");
    console.log("    overall verdict is whichever of the two is weaker.");
    results.push({stage: "proxy", verdict: "exact_match", implementation: impl});
    try {
      const code = await rpc(rpcs, "eth_getCode", [impl, "latest"]);
      onchain = (code || "0x").replace(/^0x/, "");
    } catch (e) {
      console.log("");
      console.log(`  STAGE 2  UNKNOWN. Could not read the implementation: ${e.message}`);
      console.log("  OVERALL: UNKNOWN. A verified proxy over unread code is not a");
      console.log("  verified token.");
      console.log("");
      process.exitCode = 2;
      return;
    }
    if (onchain === "") {
      console.log("");
      console.log("  STAGE 2: the implementation holds NO CODE. Every call through this");
      console.log("  proxy will revert. This is a broken token, not a verified one.");
      console.log("");
      process.exitCode = 2;
      return;
    }
    console.log("");
    console.log("  STAGE 2  implementation");
    console.log(`    runtime code    ${b(onchain.length / 2)}`);
  }

  // Stage two: which of our contracts is it, and does it match?
  const candidates = wanted ? artifacts.filter((a) => a.name === wanted) : artifacts;
  const scored = candidates.map((a) => ({artifact: a, cmp: compare(a, onchain)}));
  const winner =
    scored.find((s) => s.cmp.verdict === "exact_match") ||
    scored.find((s) => s.cmp.verdict === "match") ||
    (wanted ? scored[0] : null);

  if (!winner) {
    // Nothing matched and the caller did not say what to expect. Rank by how
    // much of each contract's ABI the deployed code answers, and label it for
    // what it is: an identification, not a result. A contract whose selectors
    // are all present is almost certainly an older build of that contract, but
    // "almost certainly" is not verification and must not be printed as if it
    // were.
    console.log("");
    console.log("  VERDICT: MISMATCH. No contract in src/ compiles to this code.");
    console.log(`    Tried all ${scored.length} src/ artifacts in ${outDir}.`);
    const ranked = scored
      .map((s) => ({
        name: s.artifact.name,
        coverage: abiCoverage(s.artifact, onchain),
        selectors: s.artifact.selectors.length,
        size: s.cmp.artifactComparedBytes,
      }))
      .sort((a, b) => b.coverage - a.coverage)
      .slice(0, 3);
    console.log("    Ranked by how much of each ABI the deployed code answers. This");
    console.log("    identifies the contract; it does not verify it:");
    for (const r of ranked) {
      console.log(
        `      ${r.name.padEnd(20)} ${(r.coverage * 100).toFixed(0).padStart(3)}% of ${String(r.selectors).padStart(2)} selectors, ` +
          `${b(r.size)} local vs ${b(onchain.length / 2)} on chain`
      );
    }
    console.log("");
    console.log(`    Re-run with --contract ${ranked[0]?.name || "NAME"} for a precise diff.`);
    console.log("");
    if (asJson) console.log(JSON.stringify({address, chainId, verdict: "mismatch", stages: results, ranked}, null, 2));
    process.exitCode = 1;
    return;
  }

  const {artifact, cmp} = winner;
  const std = standardJson(artifact.identifier, address);
  console.log("");
  printSettings(std, artifact);
  console.log(`    local runtime   ${b(cmp.artifactBytes)}`);
  printComparison(cmp);

  results.push({stage: "implementation", verdict: cmp.verdict, contract: artifact.identifier});
  const overall = results.some((r) => r.verdict === "mismatch")
    ? "mismatch"
    : results.some((r) => r.verdict === "match")
    ? "match"
    : "exact_match";
  if (impl) {
    console.log("");
    console.log(`  OVERALL (proxy + implementation): ${overall.toUpperCase().replace("_", " ")}`);
  }

  // The verdict is settled HERE, before anything else can go wrong. Everything
  // below is about publishing, not about deciding, and this line used to sit
  // underneath it: an unreachable Sourcify returned early, skipped this
  // assignment and the --json block with it, and a MISMATCH exited 0, which the
  // header documents as "matched".
  process.exitCode = overall === "mismatch" ? 1 : 0;

  // ---- Sourcify: can we publish this anywhere -------------------------

  console.log("");
  let s = null;
  try {
    s = await sourcifyChain(chainId);
  } catch (e) {
    console.log(`  SOURCIFY  could not reach the chain list: ${e.message}`);
    console.log("    That is a fact about Sourcify, not about this contract. The");
    console.log("    comparison above stands on its own and the verdict is unchanged.");
  }

  if (s) {
    // What was actually compared against source is the implementation, so that
    // is what a submission has to name. Submitting the implementation's sources
    // under the proxy's address would be a false claim about a different
    // contract, and Sourcify would be right to reject it.
    const subject = impl || address;

    console.log(`  SOURCIFY  ${s.total} chains listed`);
    if (!s.supported) {
      console.log(`    chain ${chainId} is ${s.listed ? "listed but not supported" : "NOT LISTED"}. Nothing can be submitted.`);
      if (chainId === 5042) {
        // Quoted, not paraphrased, because it was observed on 2026-08-30. Not
        // printed for other chain ids: this tool does not invent a response it
        // did not receive.
        // Present tense would be a lie: THIS run posted nothing. It gates on
        // GET /chains and never submits without --submit. So the line is dated,
        // and reads as the record of an observation rather than as a reply.
        console.log("    Its own verify endpoint answered this, to a fully-formed body,");
        console.log("    when that was checked by hand on 2026-08-30:");
        console.log('      {"customCode":"unsupported_chain","message":"Chain 5042 not found"}');
      } else {
        console.log("    Its verify endpoint refuses unlisted chains by name as well.");
      }
      console.log("    This is blocked upstream. See VERIFICATION.md.");
      if (chainId !== 5042002) {
        console.log("    Chain 5042002 (Arc testnet) IS supported: the same bytecode deployed");
        console.log("    there can be verified today. Emit the bundle with:");
        console.log(`      node tools/verify.mjs --emit ${artifact.name} --dir ./verification --chain 5042002 --address <testnet address>`);
      }
    } else {
      if (impl) console.log(`    subject is the implementation ${impl}, not the proxy.`);
      const existing = await sourcifyLookup(chainId, subject);
      if (existing && existing.match) {
        console.log(`    already verified: ${existing.match}, at ${existing.verifiedAt}`);
      } else if (!has("--submit")) {
        console.log(`    chain ${chainId} IS supported and ${subject} is not verified.`);
        console.log("    Nothing was submitted. Re-run with --submit to publish.");
      } else if (overall === "mismatch") {
        console.log("    REFUSING to submit: the local build does not match the deployed");
        console.log("    code. Submitting would just be rejected, slower.");
      } else {
        const r = await sourcifySubmit(chainId, subject, sourcifyBody(std, artifact));
        console.log(`    submitted: HTTP ${r.status} ${r.raw}`);
      }
    }
  }
  console.log("");

  if (asJson) {
    console.log(
      JSON.stringify(
        {
          address,
          chainId,
          rpc: redactRpc(rpcUsed),
          contract: artifact.identifier,
          compiler: artifact.compiler,
          stages: results,
          verdict: overall,
          comparedBytes: cmp.comparedBytes,
          skipped: {
            metadataTrailerBytes: cmp.trailer.onchain.stripped ? cmp.trailer.onchain.meta.length / 2 + 2 : 0,
            // Only what was ACTUALLY skipped. When the two sides are different
            // sizes nothing is masked, and claiming N skipped spans here would
            // overstate the gap the printed report correctly disclaims.
            immutableSpans: cmp.immutables.maskedOnChain ? cmp.immutables.count : 0,
          },
          // null, not false: "Sourcify would not answer" is not "Sourcify says
          // no", and a consumer that cannot tell them apart will publish the
          // wrong reason for the missing tick.
          sourcify: s ? {chainListed: s.listed, chainSupported: s.supported} : null,
        },
        null,
        2
      )
    );
  }
}

// process.exitCode rather than process.exit(), throughout. Calling exit() while
// an HTTP connection is still open aborts node with a libuv assertion on
// Windows, which looks exactly like a crash in this tool and is not one.
main().catch((e) => {
  console.error("\n" + String(e.message ?? e));
  process.exitCode = 1;
});
