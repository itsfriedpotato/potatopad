#!/usr/bin/env node
/**
 * THREE — IS THE DEPLOYED BOND HOOK THE ONE IN THIS TREE?
 *
 * The pin this compares against is the DEPLOYED hook's creation-code keccak, and
 * it was read off the chain by part (A) below rather than copied out of
 * DEPLOYED.md - see CHAIN_PINNED_HASH for why that distinction matters and what
 * it cost. Answering the question needs BYTES, and there are two independent
 * ways to get them, so this tool does both.
 *
 * (A) FROM THE CHAIN, WITH NO COMPILER. `ArgusV4HookedPortal` splices
 *     `type(ArgusV4TaxHook).creationCode` into its own runtime at ITS compile
 *     time, and publishes `hookInitCodeHash(splitter, buy, sell)` =
 *     keccak(creationCode ‖ abi.encode(9 args)). So the deployed creation code is
 *     a contiguous blob inside the Portal's runtime, and a candidate slice can be
 *     CHECKED rather than guessed: hash it with the args and compare against what
 *     the Portal itself answers. The extraction is therefore self-validating —
 *     a wrong offset or a wrong length simply fails to reproduce the Portal's
 *     own hash, and there is no way to "nearly" pass.
 *
 *     The blob is anchored by its tail: creation code ends with the runtime code,
 *     whose final metadata bytes are identical in the Portal's copy and in the
 *     deployed hook's `eth_getCode` (metadata carries no immutables). Find that
 *     tail, then sweep the length.
 *
 * (B) FROM THE TREE, WITH A COMPILER. `forge build` of `ArgusV4TaxHook` at HEAD
 *     gives `bytecode.object`; keccak of that is the number DEPLOYED.md forecast.
 *     Run only if the dependency set is present — this repo gitignores `lib/`, so
 *     `@openzeppelin/*` may be absent, and a hash from a DIFFERENT dependency set
 *     is not a comparison, it is a coincidence generator: solc appends a metadata
 *     hash covering every source in the compilation unit, so a different OZ
 *     version changes the creation code even when this repo's own bytes do not.
 *     If it cannot be built, this tool SAYS SO rather than reporting (A) as if it
 *     answered (B).
 */
import {fileURLToPath} from "node:url";
import {execFileSync} from "node:child_process";
import {existsSync, readFileSync, writeFileSync, mkdirSync} from "node:fs";
import {dirname, join} from "node:path";
import {rpc, call, addrOf, padAddr, padUint, num, ENDPOINTS} from "../measure-joan/rpc.mjs";
import {sel, word} from "../measure-joan/graph.mjs";
import {keccak256} from "../hook-salt-miner/keccak256.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..");
/**
 * THE DEPLOYED HOOK'S CREATION CODE, PINNED FROM A CHAIN MEASUREMENT.
 *
 * 🔴 THIS CONSTANT USED TO BE COPIED OUT OF `DEPLOYED.md`, AND IT WENT STALE
 * WITHOUT ANYTHING GOING RED. The old value was `0x9c0e9a3e…` at 6,109 bytes,
 * taken from a `DEPLOYED.md` block written under a heading that said the hook was
 * NOT YET DEPLOYED. That is a FORECAST, which is the weakest thing a pin can be
 * made of: it was never re-derived from anything after it was written down, and
 * `DEPLOYED.md` has since been rewritten to record `0x20806181…` at 6,078. A
 * constant whose only provenance is a sentence in a document goes stale the day
 * the document is edited, and nothing in this repository reads the document.
 *
 * WHERE THE NUMBER BELOW COMES FROM, AND WHY IT IS NOT A DOCUMENT. Part (A) of
 * this file extracts the deployed creation code from `ArgusV4HookedPortal`'s own
 * runtime and CHECKS the slice rather than trusting it: it hashes the candidate
 * with the nine constructor args and requires the result to equal what
 * `hookInitCodeHash(splitter, buy, sell)` answers on chain. A wrong offset or a
 * wrong length fails that, and there is no way to nearly pass it.
 *
 *   measured 2026-09-08 on https://rpc.arc-scan.org, UNPINNED - this tool reads
 *           `latest` on every call, so 19,883,343 is the head the run STARTED
 *           at and is not a height the reading belongs to. That is honest here
 *           and would not be for a count: the deployed bytes of a contract do
 *           not change while a run is in flight, and the extraction below is
 *           checked against the same Portal it was taken from.
 *   pad     0xa36c443a797771df82533b8b4a86f0affd970862   (the bond line)
 *   hook    0xe6d9817363fc91cd15eb0e9ceeba038913e12044
 *   Portal.hookInitCodeHash(0xfe1373cd…, 300, 300)
 *           = 0x6dc7fcda6de61471b443584f70620eae0f80f012081a65c4285fe8a148151e0d
 *   slice   [18,161 .. 24,239) of the Portal runtime, 6,078 bytes, and that
 *           slice reproduces the hash above with the nine args appended
 *
 * AND IT DESCRIBES ALL NINETEEN LAUNCHES ON THAT PAD, NOT ONLY THE PROBE. The
 * sweep below reports ONE distinct (runtime length, metadata tail) pair across
 * 19 hooks - 5,175 bytes, tail …736f6c63430008180033 - so there is exactly one
 * hook code behind that pad and the probe is not a sample of a mixed set.
 *
 * SECOND DERIVATION, FROM A COMPILER RATHER THAN FROM THE CHAIN: `arc-chain` at
 * `f8957e0` builds `ArgusV4TaxHook` to 6,078 bytes hashing to the same value,
 * under OZ 5.6.1 / solc 0.8.24 / cancun / runs=200. Two routes to the number,
 * one of which never touched the chain.
 *
 * `DEPLOYED.md` on `arc-chain` now records the same hash and the same length and
 * `HookCreationCodePin.t.sol` there pins the TREE to it. Both are CORROBORATION
 * and neither is the source: the source is the run above, and if they ever
 * disagree again it is the document that has to be re-derived.
 *
 * 🔴 IT IS A PIN ON ONE PAD, WHICH IS THE HALF A BARE CONSTANT CANNOT SAY. Four
 * hooked pads are live and they do not all carry the same hook revision, so this
 * number describes `0xa36c443a…` and nothing else. `PAD=` overrides the pad this
 * tool reads and does NOT override the pin, so a different reading under `PAD=`
 * is the expected answer for another line rather than a regression - which is
 * why the verdict below names the pad it just read.
 *
 * WHAT A RED HERE MEANS. This pins the CHAIN, not the tree: a later run that
 * extracts a different hash from that pad has found a different hook deployed
 * behind it, which is a fact about the chain and not about a build. The tree is
 * pinned by `HookCreationCodePin.t.sol`, and part (B) below is where the two are
 * put beside each other.
 */
export const CHAIN_PINNED_HASH = "0x20806181287d15cdaffed9d21305db8ee98fdcbfe3c8bb252884e912d3db85ae";
export const CHAIN_PINNED_LEN = 6078;
export const CHAIN_PINNED_PAD = "0xa36c443a797771df82533b8b4a86f0affd970862";

const bytes = (h) => Uint8Array.from(h.replace(/^0x/, "").match(/../g).map(x => parseInt(x, 16)));
const H = (b) => "0x" + [...b].map(x => x.toString(16).padStart(2, "0")).join("");
const kec = (h) => H(keccak256(bytes(h)));

async function main() {
  const E = process.env.ARC_RPC_URL || ENDPOINTS[0];
  const PAD = process.env.PAD || "0xa36c443a797771df82533b8b4a86f0affd970862";
  console.log(`# endpoint ${E}\n# pad ${PAD}\n`);

  // --- the launch we use as the probe: first token on the pad ---
  const tc = Number(BigInt(await call(PAD, sel("tokenCount()"), "latest", {endpoint: E})));
  const page = await call(PAD, sel("getTokens(uint256,uint256)") + padUint(0) + padUint(tc), "latest", {endpoint: E});
  const token = addrOf("0x" + word(page, 2));
  const L = await call(PAD, sel("launches(address)") + padAddr(token), "latest", {endpoint: E});
  const hook = addrOf("0x" + word(L, 4));
  const splitter = addrOf("0x" + word(L, 5));
  const buy = Number(BigInt("0x" + word(L, 6))), sell = Number(BigInt("0x" + word(L, 7)));
  const poolManager = addrOf(await call(PAD, sel("poolManager()"), "latest", {endpoint: E}));
  const treasury = addrOf(await call(PAD, sel("treasury()"), "latest", {endpoint: E}));
  const quoteAsset = addrOf(await call(PAD, sel("quoteAsset()"), "latest", {endpoint: E}));
  const poolFee = BigInt(await call(PAD, sel("POOL_FEE()"), "latest", {endpoint: E}));
  const tickSpacing = BigInt(await call(PAD, sel("TICK_SPACING()"), "latest", {endpoint: E}));
  console.log(`## PROBE LAUNCH`);
  console.log(`   token ${token}   hook ${hook}   splitter ${splitter}   buy ${buy} sell ${sell}`);
  console.log(`   poolManager ${poolManager}  treasury ${treasury}  quoteAsset ${quoteAsset}  POOL_FEE ${poolFee}  TICK_SPACING ${tickSpacing}\n`);

  // Constructor args, in `_hookInitCode`'s order (ArgusV4HookedPortal.sol:1625).
  const args =
    padAddr(poolManager) + padAddr(PAD) + padAddr(splitter) + padAddr(treasury) + padAddr(quoteAsset) +
    padUint(poolFee) + padUint(tickSpacing) + padUint(buy) + padUint(sell);

  const chainHash = await call(PAD, sel("hookInitCodeHash(address,uint16,uint16)") + padAddr(splitter) + padUint(buy) + padUint(sell), "latest", {endpoint: E});
  console.log(`## (A) EXTRACT THE DEPLOYED CREATION CODE FROM THE PORTAL RUNTIME`);
  console.log(`   Portal.hookInitCodeHash(splitter,${buy},${sell}) = ${chainHash}   [eth_call ${sel("hookInitCodeHash(address,uint16,uint16)")}]`);

  const portalCode = (await rpc("eth_getCode", [PAD, "latest"], {endpoint: E})).slice(2);
  const hookRuntime = (await rpc("eth_getCode", [hook, "latest"], {endpoint: E})).slice(2);
  console.log(`   Portal runtime ${portalCode.length / 2} bytes; deployed hook runtime ${hookRuntime.length / 2} bytes`);

  // Anchor on the runtime's final 40 bytes — metadata, which carries no immutables.
  const tail = hookRuntime.slice(-80);
  const at = portalCode.indexOf(tail);
  if (at < 0) { console.log(`   🔴 could not anchor: the hook runtime's tail is not present in the Portal runtime`); process.exit(1); }
  const endNibble = at + 80;
  console.log(`   anchored: the hook runtime's last 40 bytes occur at Portal byte offset ${at / 2}; creation code ends at ${endNibble / 2}`);

  let found = null;
  for (let len = 4000; len <= 9000 && !found; len++) {
    const s = endNibble - len * 2;
    if (s < 0) continue;
    const cand = portalCode.slice(s, endNibble);
    if (kec(cand + args) === chainHash) found = {len, start: s / 2, code: cand};
  }
  if (!found) {
    console.log(`   🔴 COULD NOT MEASURE: no slice ending at the anchor reproduces the Portal's own hookInitCodeHash.`);
    process.exit(1);
  }
  const creationHash = kec(found.code);
  console.log(`   ✅ SELF-VALIDATED: slice [${found.start}..${found.start + found.len}) of the Portal runtime,`);
  console.log(`      length ${found.len} bytes, hashes WITH the 9 constructor args to exactly the value`);
  console.log(`      the Portal itself returns. That slice IS the deployed hook's creation code.`);
  console.log();
  const samePad = PAD.toLowerCase() === CHAIN_PINNED_PAD;
  console.log(`   keccak256(deployed creation code, NO args) = ${creationHash}`);
  console.log(`   chain pin, measured - see CHAIN_PINNED_HASH = ${CHAIN_PINNED_HASH}`);
  console.log(`   creation code length  read ${found.len}   pin ${CHAIN_PINNED_LEN}   delta ${found.len - CHAIN_PINNED_LEN}`);
  console.log(`   VERDICT: ${
    creationHash === CHAIN_PINNED_HASH
      ? `MATCH - the hook behind ${PAD} is the one this pin was measured from.`
      : samePad
        ? "\u{1F534} DIFFERENT, ON THE PINNED PAD - a different hook is deployed behind it than when this pin was taken. Re-derive the pin from THIS run before changing anything downstream of it."
        : `DIFFERENT, and this is not the pinned pad: the pin describes ${CHAIN_PINNED_PAD}, and ${PAD} is another hooked line, which is expected to carry its own hook revision.`
  }`);
  console.log();

  // Do all 17 launches share one hook creation code? Same question, one call each.
  console.log(`## DOES EVERY LAUNCH ON THIS PAD USE THE SAME HOOK CODE?`);
  const seen = new Map();
  for (let i = 0; i < tc; i++) {
    const t = addrOf("0x" + word(page, 2 + i));
    const l = await call(PAD, sel("launches(address)") + padAddr(t), "latest", {endpoint: E});
    const h = addrOf("0x" + word(l, 4));
    const rt = (await rpc("eth_getCode", [h, "latest"], {endpoint: E})).slice(2);
    // Immutables differ per launch, so compare the METADATA tail, which does not.
    const k = rt.slice(-80) + ":" + rt.length;
    seen.set(k, (seen.get(k) ?? 0) + 1);
  }
  console.log(`   distinct (runtime length, metadata tail) pairs across ${tc} hooks: ${seen.size}`);
  for (const [k, n] of seen) console.log(`      ${n} hooks share tail …${k.slice(60, 80)} at length ${k.split(":")[1] / 2} bytes`);
  console.log();

  // --- (B) the recompile ---
  console.log(`## (B) RECOMPILE FROM THIS TREE`);
  const oz = join(ROOT, "lib", "openzeppelin-contracts");
  if (!existsSync(oz)) {
    console.log(`   🔴 NOT RUN. \`contracts-ark/lib/\` is gitignored and holds only \`forge-std\`;`);
    console.log(`      \`@openzeppelin/contracts/*\` is absent, and \`ArgusV4TaxHook\` reaches it`);
    console.log(`      transitively through \`ArgusV4FeeLocker.sol\`. \`forge build\` fails with`);
    console.log(`      "Source @openzeppelin/contracts/token/ERC20/IERC20.sol not found".`);
    console.log(`      Installing an ARBITRARY OpenZeppelin version would compile, and would`);
    console.log(`      produce a DIFFERENT hash for a reason that has nothing to do with this`);
    console.log(`      repository's own bytes: solc appends a metadata hash covering every`);
    console.log(`      source in the compilation unit, dependencies included. A mismatch would`);
    console.log(`      then be unattributable. THIS HALF IS UNMEASURED AND SAYS SO.`);
    console.log(`      (A) above is unaffected: it compares the chain against the chain.`);
  } else {
    execFileSync("forge", ["build", "--use", "0.8.24"], {cwd: ROOT, stdio: "inherit"});
    const art = JSON.parse(readFileSync(join(ROOT, "out", "ArgusV4TaxHook.sol", "ArgusV4TaxHook.json"), "utf8"));
    const cc = art.bytecode.object;
    console.log(`   compiled creation code ${(cc.length - 2) / 2} bytes`);
    console.log(`   keccak256              ${kec(cc)}`);
    console.log(`   vs chain pin           ${CHAIN_PINNED_HASH}  ${kec(cc) === CHAIN_PINNED_HASH ? "MATCH" : "DIFFER"}`);
    console.log(`   vs DEPLOYED (chain)    ${creationHash}  ${kec(cc) === creationHash ? "MATCH" : "DIFFER"}`);
  }

  const outDir = process.env.CENSUS_OUT || join(HERE, ".out");
  mkdirSync(outDir, {recursive: true});
  writeFileSync(join(outDir, "hook-bytes.json"), JSON.stringify({
    pad: PAD, hook, splitter, buy, sell, chainHookInitCodeHash: chainHash,
    deployedCreationCode: {length: found.len, startInPortalRuntime: found.start, keccak: creationHash},
    chainPin: {keccak: CHAIN_PINNED_HASH, length: CHAIN_PINNED_LEN, pad: CHAIN_PINNED_PAD},
    match: creationHash === CHAIN_PINNED_HASH,
  }, null, 2));
  writeFileSync(join(outDir, "deployed-hook-creation.hex"), "0x" + found.code);
  console.log(`\n# wrote ${join(outDir, "hook-bytes.json")} and deployed-hook-creation.hex`);
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch(e => { console.error("COULD NOT MEASURE:", e.message); process.exit(1); });
}
