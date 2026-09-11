#!/usr/bin/env node
/**
 * verify-portal7-bytecode.mjs - every deployed byte of a Portal #7 line,
 * against this tree's `out/`.
 *
 * `verify-portal6-bytecode.mjs` re-aimed at Portal #7. Three rows are new: the
 * ArgusQuoteRouteRegistry (read off the Portal's `registry()`), the
 * ArgusUsdcConverter (read off the splitter's `converter()`) and the
 * ArgusKeeperForwarder (read off the registry's `keeper()`). All three carry
 * immutables, as do the splitter and the token now, and all are masked the way
 * the Portal and the token already were. NOT RUN against a deployment: there is
 * no Portal #7 on chain.
 *
 * THE KEEPER ROWS. The registry creates its forwarder in its constructor and has
 * no setter, so `keeper()` must be the registry's own CREATE at nonce 1. That
 * identity is its own row, checked before the bytes: a keeper at any other
 * address is a DIFFER even if its code is a forwarder's.
 *
 * WHY THIS EXISTS. DEPLOYED.md's UNRECONCILED FACT: none of the four hooked
 * Portals before #5 rebuilds byte for byte, and nobody could say so until a
 * comparator was written months later. This is that comparator, pointed at a
 * Portal #6 the moment it exists. It reads what is AT every address the Portal
 * names and compares it with what `out/` says should be there, after the only
 * two substitutions that are not a difference:
 *
 *   1. LINK SITES are filled with the library addresses read off the PORTAL'S
 *      OWN RUNTIME at those sites - and each of those addresses is then checked
 *      as a library in its own right, so a Portal linked to the wrong code fails
 *      at the library's line instead of passing on its own.
 *   2. IMMUTABLE RANGES are masked on both sides. forge zeroes them in `out/` and
 *      the chain does not. Their VALUES are the deploy script's job
 *      (`DeployPortal7.s.sol --sig "verify(address)"`), not this tool's.
 *
 * A public library's first 21 bytes are `PUSH20 <its own address>`, written at
 * deploy time. That is SPLICED rather than masked, so a library's code copied to
 * some other address fails.
 *
 * NOTHING ELSE IS MASKED. The CBOR metadata trailer is compared too, which is
 * the 64 bytes Portals #1 to #4 could never match. An IDENTICAL here means the
 * frozen tree reproduces the chain completely, not "every executable byte".
 *
 * USAGE
 *   node tools/v4-hooked-deploy/verify-portal7-bytecode.mjs --rpc <url> --portal <address>
 *
 * Build the frozen tree first; this reads `out/`. One JSON-RPC request at a
 * time and never a batch: the Infura endpoint the app deploys against refuses
 * batches on Arc.
 *
 * EXIT CODES
 *   0  every contract identical
 *   1  at least one differs, or has no code
 *   2  the tool itself broke. Not a verdict about the chain.
 */

import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {keccak256} from "../lib/keccak.mjs";

const TOOL = "verify-portal7-bytecode.mjs";
const HERE = path.dirname(fileURLToPath(import.meta.url));
const CONTRACTS_DIR = path.resolve(HERE, "..", "..");

const selector = (sig) => keccak256(Buffer.from(sig, "utf8")).subarray(0, 4).toString("hex");
const keccakHex = (buf) => "0x" + keccak256(buf).toString("hex");

let RPC = null;
let nextId = 0;

/** One request per call. Never a batch - see the header. */
async function rpc(method, params) {
  const res = await fetch(RPC, {
    method: "POST",
    headers: {"content-type": "application/json"},
    body: JSON.stringify({jsonrpc: "2.0", id: ++nextId, method, params}),
  });
  const body = await res.json();
  if (body.error) throw new Error(`${method}: ${body.error.message}`);
  return body.result;
}

async function codeAt(address) {
  return Buffer.from((await rpc("eth_getCode", [address, "latest"])).slice(2), "hex");
}

/** A no-argument getter that returns one address. */
async function addressOf(target, signature) {
  const ret = await rpc("eth_call", [{to: target, data: "0x" + selector(signature)}, "latest"]);
  if (typeof ret !== "string" || ret.length !== 66) throw new Error(`${signature} on ${target} returned ${ret}`);
  return "0x" + ret.slice(26);
}

function artifact(name) {
  const file = path.join(CONTRACTS_DIR, "out", `${name}.sol`, `${name}.json`);
  if (!fs.existsSync(file)) throw new Error(`no artifact for ${name}: run 'forge build' on the frozen tree first`);
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function linkSites(a) {
  const sites = [];
  for (const libs of Object.values(a.deployedBytecode.linkReferences || {})) {
    for (const [lib, refs] of Object.entries(libs)) {
      for (const r of refs) sites.push({lib, start: r.start, length: r.length});
    }
  }
  return sites;
}

const immutableRanges = (a) => Object.values(a.deployedBytecode.immutableReferences || {}).flat();

/** A contract deployer's CREATE address at a nonce below 0x80: rlp([addr, n]). */
function createAddress(deployer, nonce) {
  const rlp = Buffer.concat([Buffer.from([0xd6, 0x94]), Buffer.from(deployer.slice(2), "hex"), Buffer.from([nonce])]);
  return "0x" + keccak256(rlp).subarray(12).toString("hex");
}

/** `out/`'s runtime with every link site filled from `links` (library -> address). */
function expectedRuntime(a, links = {}) {
  let body = a.deployedBytecode.object.slice(2);
  for (const s of linkSites(a)) {
    const addr = links[s.lib];
    if (!addr) throw new Error(`no address to fill ${s.lib}'s link site at ${s.start}`);
    body = body.slice(0, 2 * s.start) + addr.slice(2).toLowerCase() + body.slice(2 * (s.start + s.length));
  }
  if (body.includes("__$")) throw new Error("an unfilled link placeholder remains");
  return Buffer.from(body, "hex");
}

/** A public library's runtime, `PUSH20 <its own address>` spliced into bytes 1-20. */
function expectedLibraryRuntime(a, address) {
  const buf = expectedRuntime(a);
  if (buf[0] !== 0x73) throw new Error("not a public library: its runtime does not begin PUSH20");
  Buffer.from(address.slice(2), "hex").copy(buf, 1);
  return buf;
}

/** Mask `ranges` on both sides, then compare every remaining byte. */
function compare(onChain, expected, ranges = []) {
  const a = Buffer.from(onChain);
  const b = Buffer.from(expected);
  for (const r of ranges) {
    a.fill(0, r.start, r.start + r.length);
    b.fill(0, r.start, r.start + r.length);
  }
  if (a.length !== b.length) return {identical: false, why: `length ${a.length} on chain, ${b.length} in out/`};
  const diffs = [];
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) diffs.push(i);
  if (!diffs.length) return {identical: true};
  return {identical: false, why: `${diffs.length} byte(s) differ, first at offset ${diffs.slice(0, 6).join(", ")}`};
}

async function main(argv) {
  const args = argv.slice(2);
  const flag = (n) => {
    const i = args.indexOf(n);
    return i >= 0 ? args[i + 1] : null;
  };
  RPC = flag("--rpc");
  const portal = flag("--portal");
  if (!RPC || !portal || !/^0x[0-9a-fA-F]{40}$/.test(portal)) {
    process.stderr.write(`usage: node tools/v4-hooked-deploy/${TOOL} --rpc <url> --portal <address>\n`);
    return 2;
  }

  const chainId = parseInt(await rpc("eth_chainId", []), 16);
  const block = parseInt(await rpc("eth_blockNumber", []), 16);
  const rows = [];
  const check = async (label, name, address, expected, ranges = []) => {
    const onChain = await codeAt(address);
    const r = onChain.length ? compare(onChain, expected, ranges) : {identical: false, why: "NO CODE"};
    rows.push({label, name, address, bytes: onChain.length, masked: ranges.length, ...r});
  };

  // The libraries the Portal ACTUALLY carries, read off its own link sites.
  const portalArt = artifact("ArgusV4Portal7");
  const portalCode = await codeAt(portal);
  if (!portalCode.length) throw new Error(`no code at ${portal}`);
  const sitesByLib = {};
  for (const s of linkSites(portalArt)) {
    const at = "0x" + portalCode.subarray(s.start, s.start + s.length).toString("hex");
    (sitesByLib[s.lib] ??= []).push(at);
  }
  const links = {};
  for (const [lib, addrs] of Object.entries(sitesByLib)) {
    links[lib] = addrs[0];
    if (new Set(addrs).size !== 1) {
      rows.push({label: "link sites", name: lib, address: addrs.join(" "), bytes: 0, masked: 0, identical: false,
        why: `${addrs.length} sites name ${new Set(addrs).size} different addresses`});
    }
  }

  await check("Portal", "ArgusV4Portal7", portal, expectedRuntime(portalArt, links), immutableRanges(portalArt));
  for (const [lib, address] of Object.entries(links)) {
    await check("library", lib, address, expectedLibraryRuntime(artifact(lib), address));
  }

  const tokenImpl = await addressOf(portal, "tokenImpl()");
  const tokenArt = artifact("ArgusV4LaunchToken7");
  await check("tokenImpl", "ArgusV4LaunchToken7", tokenImpl, expectedRuntime(tokenArt), immutableRanges(tokenArt));
  await check("trackerImpl", "ArgusV4RewardTracker6", await addressOf(tokenImpl, "trackerImpl()"),
    expectedRuntime(artifact("ArgusV4RewardTracker6")));
  await check("launchConfig", "ArgusV4LaunchConfig", await addressOf(tokenImpl, "launchConfig()"),
    expectedRuntime(artifact("ArgusV4LaunchConfig")));
  await check("lockerImpl", "ArgusV4HookedLocker", await addressOf(portal, "lockerImpl()"),
    expectedRuntime(artifact("ArgusV4HookedLocker")));
  const splitterImpl = await addressOf(portal, "splitterImpl()");
  const splitterArt = artifact("ArgusV4HookedSplitter7");
  await check("splitterImpl", "ArgusV4HookedSplitter7", splitterImpl, expectedRuntime(splitterArt),
    immutableRanges(splitterArt));

  // #7's three new contracts. Each is read off the contract that names it, so a
  // Portal whose splitter names another converter shows that converter here.
  const registry = await addressOf(portal, "registry()");
  const registryArt = artifact("ArgusQuoteRouteRegistry");
  await check("registry", "ArgusQuoteRouteRegistry", registry, expectedRuntime(registryArt),
    immutableRanges(registryArt));
  const converterArt = artifact("ArgusUsdcConverter");
  await check("converter", "ArgusUsdcConverter", await addressOf(splitterImpl, "converter()"),
    expectedRuntime(converterArt), immutableRanges(converterArt));
  const keeper = await addressOf(registry, "keeper()");
  const ownForwarder = createAddress(registry, 1);
  rows.push({label: "keeper", name: "registry nonce 1", address: keeper, bytes: 0, masked: 0,
    identical: keeper.toLowerCase() === ownForwarder.toLowerCase(),
    why: `registry.keeper() is not ${ownForwarder}, the registry's own CREATE at nonce 1`});
  const forwarderArt = artifact("ArgusKeeperForwarder");
  await check("forwarder", "ArgusKeeperForwarder", keeper, expectedRuntime(forwarderArt),
    immutableRanges(forwarderArt));

  // The hook store is the constructor's only CREATE, so it sits at nonce 1. It
  // is the CURRENT store only until the admin installs another through the
  // timelock; this checks the one the Portal was born with.
  const hook = artifact("ArgusV4TaxHook");
  if (hook.bytecode.object.includes("__$")) throw new Error("ArgusV4TaxHook creation code carries link placeholders");
  const hookCreation = Buffer.from(hook.bytecode.object.slice(2), "hex");
  await check("hook store", "0x00 ++ ArgusV4TaxHook", createAddress(portal, 1),
    Buffer.concat([Buffer.from([0]), hookCreation]));

  const out = process.stdout;
  out.write(`\nPortal #7 line, deployed bytes against out/   chain ${chainId}, block ${block}\n\n`);
  for (const r of rows) {
    const verdict = r.identical ? "IDENTICAL" : `DIFFER: ${r.why}`;
    const masked = r.masked ? `  (${r.masked} immutable ranges masked)` : "";
    out.write(`${r.label.padEnd(13)} ${r.name.padEnd(23)} ${r.address} ${String(r.bytes).padStart(6)} B  ${verdict}${masked}\n`);
  }
  out.write("\nlibraries the Portal is linked to, read off its own link sites:\n");
  for (const [lib, addrs] of Object.entries(sitesByLib)) out.write(`  ${lib.padEnd(20)} ${addrs[0]}  at ${addrs.length} site(s)\n`);
  out.write(`\nhook creation code keccak, out/   ${keccakHex(hookCreation)}  (${hookCreation.length} bytes)\n`);

  const bad = rows.filter((r) => !r.identical);
  out.write(
    bad.length
      ? `\n${bad.length} of ${rows.length} DIFFER from this tree.\n`
      : `\nAll ${rows.length} identical to this tree: every byte, CBOR metadata included, immutables masked.\n`,
  );
  return bad.length ? 1 : 0;
}

// `exitCode`, not `process.exit()`: exiting while fetch's sockets are still
// closing trips a libuv assertion on Windows and turns a verdict of 0 into 127.
main(process.argv).then(
  (code) => {
    process.exitCode = code;
  },
  (e) => {
    process.stderr.write(`${TOOL} failed (a tool fault, not a verdict about the chain):\n${e.stack || e}\n`);
    process.exitCode = 2;
  },
);
