#!/usr/bin/env node
/**
 * The integrator bundle: every ABI and address needed to read the v4 hooked
 * line, in one file, GENERATED from the compiled artifacts.
 *
 *   node tools/abi-bundle.mjs [--out FILE] [--verify] [--rpc URL]
 *
 * WHY THIS IS GENERATED AND NOT WRITTEN. `argus-abi.json` is the v3 line's
 * bundle and it was assembled by hand. Hand-assembled ABIs rot in one
 * direction only: the contract gains a function, the file does not, and the
 * integrator reading the file concludes the function does not exist. Nothing
 * errors. This reads `out/`, so the bundle cannot describe a contract that was
 * not compiled and cannot omit a function that was.
 *
 * WHAT `--verify` ACTUALLY PROVES, because "verified" is a word that gets used
 * loosely. It is READ-ONLY (`eth_call` and `eth_getCode`, nothing else) and it
 * checks five things:
 *
 *   1. ADDRESS PROVENANCE. Every address below is re-read FROM THE PORTAL
 *      rather than compared against a constant in this file. `tokenImpl` is
 *      whatever `Portal.tokenImpl()` says it is. A typo here fails; it does not
 *      silently ship. The two addresses the Portal does not know - the reward
 *      registry and the tracker implementation - are read from `tokenImpl`,
 *      which is the only contract that holds them.
 *
 *   2. THE ARTIFACT IS THE DEPLOYED BUILD. Compares each artifact's
 *      `deployedBytecode` against `eth_getCode`, allowing differences ONLY at
 *      byte ranges the artifact itself declares as `immutableReferences` or
 *      `linkReferences`. Anything else differing means `out/` was rebuilt from
 *      source that is not what is on chain, which is the failure this whole
 *      file exists to prevent.
 *
 *   3. EVERY SELECTOR RESOLVES. Each function selector and event topic0 in the
 *      emitted ABI is searched for in the deployed runtime. A missing one means
 *      the ABI advertises something the chain cannot answer.
 *
 *   4. THE NUMBERS, which are the one block here that is typed rather than
 *      derived and therefore the one block that can be wrong while the other
 *      three pass. `treasuryBps`, `devBuyMaxBps`, `MAX_TAX_BPS`,
 *      `DEV_BUY_MAX_TICK_MOVE`, `LAUNCH_STRUCT_WORDS`, `timelockDelay` and
 *      `MAX_TIMELOCK_DELAY` are re-read from the Portal, and every quote the
 *      bundle calls approved must answer `quoteApproved` true.
 *
 *   5. EVERY PORTAL IN `portals`, not only the current one. Each deploy block
 *      is bisected (no code at the block before, code at the block) and each
 *      `LAUNCH_STRUCT_WORDS()` answer, reverts included, is asked rather than
 *      trusted. Those are the two numbers an indexer builds its log walk and
 *      its decoder from, and until Portal #6 both were typed by hand.
 *
 *   6. THE PORTAL #5 LINE, under the keys bundle v1 gave it. Checks 1 to 3 are
 *      asked of Portal #5 for `CONTRACTS_5` exactly as v1 asked them, its own
 *      linked libraries included, and the `ArgusV4LaunchConfig` artifact is
 *      checked against #5's registry as well as #6's.
 *
 * WHAT IS STILL ONLY TRANSCRIBED, said plainly because "verified" should not be
 * read as covering it:
 *
 *   - The snipe schedule. `SNIPE_WINDOW`, `SNIPE_START_BPS` and `SNIPE_SHIFTS`
 *     are `internal` with no getter, and `currentSnipeTaxBps()` answers 0
 *     outside the three-second window, which is every block anyone will ever
 *     call it in. The bundle flags this with
 *     `constants.snipeTaxBpsNotVerifiableOnChain`.
 *   - The COMPLETENESS of `quote.approved`. Each entry is checked, but
 *     `quoteApproved` is a mapping and cannot be listed, so a quote approved on
 *     chain and missing here passes. The live set rebuilds from `QuoteApproved`
 *     and `QuoteRevoked` logs on the Portal from its deploy block.
 *
 * TWO KNOWN AND CORRECT EXCEPTIONS to (3), both handled rather than skipped:
 *
 *   - `DevBuy`'s topic0 is absent from the Portal's own runtime because
 *     `ArgusV4DevBuyERC20` is an EXTERNAL library and the event is emitted from
 *     inside it. The check looks in the linked libraries too before reporting a
 *     miss.
 *   - A selector that STARTS WITH A ZERO BYTE is not in the runtime as four
 *     bytes. solc pushes the shortest constant, so `quoteApproved(address)`,
 *     `0x00913ab0`, is `PUSH3 913ab0` in Portal #6's dispatcher. The first
 *     `--verify` of #6 reported it missing from a Portal that answers it. The
 *     check now also looks for that shortest PUSH, opcode included.
 */

import {readFileSync, writeFileSync, mkdirSync} from "node:fs";
import {dirname, join, resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {keccak_256} from "./lib/keccak.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..");

const DEFAULT_OUT = resolve(ROOT, "..", "ark-web", "public", "argus-v4.json");
const DEFAULT_RPC = "https://rpc.arc-scan.org";

// Parsed HERE rather than at the foot of the file, because `--artifacts` has to
// be known before the first artifact is read.
const argv = process.argv.slice(2);
const flag = (n, d) => {
  const i = argv.indexOf(n);
  return i >= 0 ? argv[i + 1] : d;
};

/**
 * Where the compiled artifacts are read from.
 *
 * `--artifacts DIR` EXISTS FOR ONE SITUATION AND IT IS THE ONE THIS FILE IS
 * BEING EDITED IN: Portal #7 lives on a branch this tree does not carry, so
 * `out/` here has no ArgusV4Portal7.json to read. Pointed at that branch's
 * `out/`, this generates the same bundle it will generate by default once #7
 * lands - the ABIs come from the compiler either way, never from a hand-written
 * copy. Omit it and nothing changes.
 */
const OUT_DIR = resolve(flag("--artifacts", join(ROOT, "out")));

/**
 * Portal #7's deploy output, read from the SITE's copy rather than restated
 * here: `ark-web/lib/portal7.deploy.json` is where an operator fills the
 * addresses in, and a second transcription is a second thing to get wrong. Every
 * field is null until #7 is deployed, which is what `deployed` below reads.
 */
const PORTAL7 = JSON.parse(
  readFileSync(resolve(ROOT, "..", "ark-web", "lib", "portal7.deploy.json"), "utf8")
);
const PORTAL7_DEPLOYED = typeof PORTAL7.portal === "string";

/** The Portal every new launch goes to. Step 3 finds the libraries off its artifact. */
const PORTAL = "ArgusV4Portal6";

/**
 * The contracts an integrator needs, and deliberately not every contract in
 * `src/`. Libraries, test doubles and the v3 line are excluded: a bundle that
 * ships everything makes the reader work out which seven of thirty matter.
 *
 * THE CURRENT PORTAL'S SET. The Portal #5 line sits beside it in `CONTRACTS_5`,
 * under its v1 names. Older Portals are in `portals` with the shape of their
 * launch record; their implementations are not re-verified here.
 *
 * `at` is where a canonical instance lives, and its ROLE differs by contract.
 * For the Portal and the registry it is THE address - there is one, and calls
 * go to it. For the token, locker, splitter and tracker it is the
 * IMPLEMENTATION behind per-launch EIP-1167 clones, so the ABI applies to every
 * clone and the address is only there to be verified against. For the hook
 * there is no implementation at all: each launch CREATE2-deploys its own, so
 * `at` is one live example and `perLaunch` says so.
 *
 * `decodes` names the Portals whose launches an ABI reads, on each key that
 * has a counterpart in the other line. It is a key of its own because the v1
 * entries must keep their v1 content, `note` included.
 */
const PORTALS_6 = "Portal #6 0xa5628a11c412596e1f63b75a2c0284f843c549d6";
const PORTALS_4_5 =
  "Portal #4 0xa36c443a797771df82533b8b4a86f0affd970862 and Portal #5 0x07a688a001f416cc433c68ff56aa26bc5131cc6e";

const CONTRACTS = [
  // Portal #6's set, deployed 2026-09-11 (UTC) at block 20,240,260. Every
  // address here except the hook is re-read off the Portal by `--verify`.
  {
    name: "ArgusV4Portal6",
    role: "singleton",
    at: "0xA5628A11c412596E1f63b75a2C0284F843C549d6",
    decodes: `Launches on ${PORTALS_6}. Portal #4 and #5 launches: ArgusV4HookedPortal.`,
  },
  // A NEW registry, not Portal #5's `0x71555a06…`. A creator's reward mode is
  // read from the registry of the Portal they launch on.
  {name: "ArgusV4LaunchConfig", role: "singleton", at: "0x8Bf56C35faEA89D81E8eEe45c2FfB3994148A840"},
  {
    name: "ArgusV4LaunchToken6",
    role: "implementation",
    at: "0x84d4704d8A62a47c3F0A19Ab4642Bf77ad0e9C1f",
    decodes: `Launches on ${PORTALS_6}. Portal #4 and #5 launches: ArgusV4LaunchToken.`,
  },
  // REUSED FROM PORTAL #5, not redeployed: #6's `lockerImpl()` answers #5's
  // implementation, and step 2 finds it identical to this tree.
  {name: "ArgusV4HookedLocker", role: "implementation", at: "0xb2eD8112Db1bc11F7e7AB7969C2a9d1f819Cfc6A"},
  {
    name: "ArgusV4HookedSplitter6",
    role: "implementation",
    at: "0x6c8f50b8895d5a22c97E611B8F9678a09d045B16",
    decodes: `Launches on ${PORTALS_6}. Portal #4 and #5 launches: ArgusV4HookedSplitter.`,
  },
  {
    name: "ArgusV4RewardTracker6",
    role: "implementation",
    at: "0x3F50eC8966dd9B9C9120A419B6F839f692D83470",
    decodes: `Launches on ${PORTALS_6}. Portal #4 and #5 launches: ArgusV4RewardTracker.`,
  },
  // 🔴 A PORTAL #4 HOOK, ON PURPOSE, AND IT IS STILL THE RIGHT CHECK. The hook
  // is perLaunch: it is CREATE2'd when somebody launches, and Portal #6 had no
  // launch when this was written (`tokenCount()` 0 at block 20,242,094), so
  // there is no #6 hook to put here. Verifying against a #4 instance is not a
  // compromise, because the hook's CREATION CODE DID NOT MOVE across #4, #5
  // and #6: keccak 0x20806181287d15cdaffed9d21305db8ee98fdcbfe3c8bb252884e912d3db85ae
  // at 6,078 bytes, which is what #6's own hook store `0x562F486C…` holds
  // behind its STOP byte and what `freeze-portal6.json` records. Replace this
  // with a #6 hook after the first launch anyway, so the address and the
  // Portal agree.
  {name: "ArgusV4TaxHook", role: "perLaunch", at: "0xe6D9817363fc91cD15Eb0e9CeeBa038913e12044"},
];

/** Which Portal getter re-derives each address, for `--verify`. */
const FROM_PORTAL = {
  tokenImpl: "ArgusV4LaunchToken6",
  lockerImpl: "ArgusV4HookedLocker",
  splitterImpl: "ArgusV4HookedSplitter6",
};

/**
 * 🔴 THE PORTAL #5 LINE, UNDER THE KEYS BUNDLE v1 GAVE IT. v2 first shipped
 * these four renamed to their #6 counterparts, and partners had parsed v1
 * hours before. They still index #4 and #5 launches, and those decode with
 * THESE ABIs - a ten-word `launches()`, the older token and splitter - not
 * #6's. So each v1 key holds its v1 content, verified against Portal #5 as v1
 * verified it, and the #6 set sits beside it under its own name. Never alias
 * one line's key to the other's ABI.
 *
 * #4 READS WITH THESE TOO, MEASURED RATHER THAN ASSUMED. Its token and tracker
 * are this build byte for byte. Its Portal and splitter are not, but every
 * event they declare (source `2419510`, per DEPLOYED.md) is in these ABIs, and
 * what #4's runtimes lack is surface #5 added: the admin and timelock entries
 * and `HookCodeStored` on the Portal (`DevBuy` is there, in its linked
 * library), `claim(address)` and `Accrued` on the splitter. `--verify` does not
 * re-check #4; this was measured once, against chain, on 2026-09-11 (UTC).
 */
const PORTAL_5 = "ArgusV4HookedPortal";
const CONTRACTS_5 = [
  {
    name: "ArgusV4HookedPortal",
    role: "singleton",
    at: "0x07a688a001f416cC433c68Ff56Aa26bC5131Cc6E",
    decodes:
      `Launches on ${PORTALS_4_5}. #4 has no admin, timelock or HookCodeStored entries. ` +
      "Portal #6 launches: ArgusV4Portal6.",
  },
  {
    name: "ArgusV4LaunchToken",
    role: "implementation",
    at: "0xf55478e0f8ba603c79F5aA36E74Ed4829F0C18C1",
    decodes: `Launches on ${PORTALS_4_5}, the same build on both. Portal #6 launches: ArgusV4LaunchToken6.`,
  },
  {
    name: "ArgusV4HookedSplitter",
    role: "implementation",
    at: "0x05e9a405657D5Ec4EAE423170cdf7f07aD7844df",
    decodes:
      `Launches on ${PORTALS_4_5}. #4's splitter has no claim(address) and no Accrued. ` +
      "Portal #6 launches: ArgusV4HookedSplitter6.",
  },
  {
    name: "ArgusV4RewardTracker",
    role: "implementation",
    at: "0x9c7799E6cA7f7fa1A7E7A2A30c17549670448731",
    decodes: `Launches on ${PORTALS_4_5}, the same build on both. Portal #6 launches: ArgusV4RewardTracker6.`,
  },
];

/** The same re-derivation, asked of Portal #5. #5 and #6 clone one locker. */
const FROM_PORTAL_5 = {
  tokenImpl: "ArgusV4LaunchToken",
  lockerImpl: "ArgusV4HookedLocker",
  splitterImpl: "ArgusV4HookedSplitter",
};

/**
 * Portal #5's reward registry, which v1's `ArgusV4LaunchConfig` pointed at. It
 * is not a key of its own: the registry is one build deployed once per Portal,
 * and that key now carries #6's. `--verify` checks the artifact against this
 * one too, so the one ABI is proven to read both.
 */
const LAUNCH_CONFIG_5 = "0x71555a0674529A2BF7288193047Aa1E06D267157";

/**
 * 🔴 PORTAL #7's CONTRACTS, WHICH ARE PUBLISHED BEFORE THEY ARE DEPLOYED.
 *
 * The ABIs are real - they come out of the compiler like every other entry
 * here - and the ADDRESSES are whatever `ark-web/lib/portal7.deploy.json` says,
 * which is null until deploy day. That is why they go under their own top-level
 * `portal7` key instead of into `contracts`: every value in `contracts` carries
 * an address, and a null one there would reach a partner's parser as an address
 * it could lowercase. A reader can see what #7 will look like; nobody can
 * mistake it for something they can call today.
 *
 * `key` names the field in that file each address comes from, so the bundle
 * cannot carry an address the site does not have.
 */
const CONTRACTS_7 = [
  {
    name: "ArgusV4Portal7",
    role: "singleton",
    key: "portal",
    decodes:
      "Launches on Portal #7. The SAME eleven-word record as Portal #6, and word 10 is still the pool's PAIRING quote - not the payout asset. Tell #7 from #6 by registry(), which answers on #7 and reverts on #6.",
  },
  {
    name: "ArgusV4LaunchToken7",
    role: "implementation",
    key: "tokenImpl",
    decodes:
      "Launches on Portal #7. quoteAsset() still answers the pairing; the payout asset is the tenth initialize argument and is readable from the tracker's payoutAsset().",
  },
  {
    name: "ArgusV4HookedSplitter7",
    role: "implementation",
    key: "splitterImpl",
    decodes:
      "Launches on Portal #7. Adds converts(), a third claim bucket claimableUsdc6(address), and a claim(address) that returns THREE words - the selector is #6's, so a two-word decode still reads the first two.",
  },
  {name: "ArgusQuoteRouteRegistry", role: "singleton", key: "registry"},
  {name: "ArgusUsdcConverter", role: "singleton", key: "converter"},
  {name: "ArgusKeeperForwarder", role: "singleton", key: "forwarder"},
];

// --------------------------------------------------------------- signatures --

/** Canonical signature: tuples flattened to their component list, arrays kept. */
function sigOf(item) {
  const t = (x) =>
    x.type.startsWith("tuple") ? `(${(x.components ?? []).map(t).join(",")})${x.type.slice(5)}` : x.type;
  return `${item.name}(${(item.inputs ?? []).map(t).join(",")})`;
}

const topic0 = (item) => `0x${keccak_256(sigOf(item))}`;
const selector = (item) => `0x${keccak_256(sigOf(item)).slice(0, 8)}`;

// ------------------------------------------------------------------ reading --

function artifact(name) {
  try {
    return JSON.parse(readFileSync(join(OUT_DIR, `${name}.sol`, `${name}.json`), "utf8"));
  } catch (e) {
    throw new Error(`no compiled artifact for ${name}. Run \`forge build\` first. (${e.message})`);
  }
}

// ------------------------------------------------------------------- verify --

async function rpc(url, method, params) {
  const r = await fetch(url, {
    method: "POST",
    headers: {"content-type": "application/json"},
    // 🔴 NOT BATCHED. Arc refuses JSON-RPC batches outright
    // (`-32600 batch disabled for this project`), so one call is one request.
    body: JSON.stringify({jsonrpc: "2.0", id: 1, method, params}),
  });
  const j = await r.json();
  if (j.error) throw new Error(`${method}: ${j.error.message}`);
  return j.result;
}

// Memoized: steps 2 and 3 read the same runtimes, and arc-scan rate limits a
// run that asks for each one twice.
const codeCache = new Map();
const getCode = (url, a, block = "latest") => {
  const k = `${url} ${a.toLowerCase()} ${block}`;
  if (!codeCache.has(k)) codeCache.set(k, rpc(url, "eth_getCode", [a, block]));
  return codeCache.get(k);
};
const call = (url, to, data) => rpc(url, "eth_call", [{to, data}, "latest"]);
const addrAt = (hex) => `0x${hex.slice(-40)}`;
const hexBlock = (n) => `0x${n.toString(16)}`;

/**
 * An `eth_call` that answers null for "no usable answer". Arc endpoints report
 * a missing selector two ways - an `execution reverted` error, or a bare `0x`
 * with `trace[0].error == "Reverted"` - and both mean the same thing. Anything
 * else still throws: a dropped connection is not a revert, and treating it as
 * one would pass a Portal that is supposed to revert.
 */
async function tryCall(url, to, data) {
  try {
    const r = await call(url, to, data);
    return r === "0x" ? null : r;
  } catch (e) {
    if (/revert/i.test(e.message)) return null;
    throw e;
  }
}

/**
 * Bytes where the artifact is ALLOWED to differ from the chain: immutables,
 * which are written at construction, and library link placeholders, which the
 * deployer fills in. Both are declared by the artifact itself, so this is the
 * compiler's own account of what is not fixed at compile time rather than a
 * tolerance invented here.
 */
function mutableBytes(deployed) {
  const ok = new Set();
  const add = (start, length) => {
    for (let b = start; b < start + length; b++) ok.add(b);
  };
  for (const refs of Object.values(deployed.immutableReferences ?? {})) {
    for (const r of refs) add(r.start, r.length);
  }
  for (const file of Object.values(deployed.linkReferences ?? {})) {
    for (const sites of Object.values(file)) {
      for (const r of sites) add(r.start, r.length);
    }
  }
  return ok;
}

async function verify(url, bundle) {
  const problems = [];
  const note = (s) => console.log(`  ${s}`);

  console.log(`\nverifying against ${url}`);

  const chainId = Number(await rpc(url, "eth_chainId", []));
  if (chainId !== bundle.chain.chainId) problems.push(`chainId ${chainId} != ${bundle.chain.chainId}`);
  note(`chainId ${chainId}`);

  // 1. Provenance: ask the Portal, do not trust this file.
  const portal = bundle.addresses.portal;
  for (const [getter, name] of Object.entries(FROM_PORTAL)) {
    const got = addrAt(await call(url, portal, selector({name: getter, inputs: []})));
    const want = bundle.contracts[name].address.toLowerCase();
    if (got !== want) problems.push(`Portal.${getter}() = ${got}, bundle says ${want}`);
    else note(`Portal.${getter}() agrees`);
  }
  const tokenImpl = bundle.contracts[FROM_PORTAL.tokenImpl].address;
  for (const [getter, key] of [
    ["launchConfig", "launchConfig"],
    ["trackerImpl", "rewardTrackerImpl"],
  ]) {
    const got = addrAt(await call(url, tokenImpl, selector({name: getter, inputs: []})));
    const want = (bundle.addresses[key] ?? "").toLowerCase();
    if (got !== want) problems.push(`tokenImpl.${getter}() = ${got}, bundle says ${want}`);
    else note(`tokenImpl.${getter}() agrees`);
  }
  // `defaultQuoteAsset()`, not `quoteAsset()`: #6 renamed the getter when the
  // quote became per launch, and `quoteAsset()` no longer exists on the Portal.
  // `addresses.quoteAsset` is kept for readers of the earlier bundle and is
  // checked against the same getter, so the two cannot drift apart.
  for (const [getter, key] of [
    ["poolManager", "poolManager"],
    ["stateView", "stateView"],
    ["positionManager", "positionManager"],
    ["defaultQuoteAsset", "defaultQuoteAsset"],
    ["defaultQuoteAsset", "quoteAsset"],
    ["treasury", "treasury"],
    ["admin", "admin"],
  ]) {
    const got = addrAt(await call(url, portal, selector({name: getter, inputs: []})));
    const want = (bundle.addresses[key] ?? "").toLowerCase();
    if (got !== want) problems.push(`Portal.${getter}() = ${got}, bundle says addresses.${key} ${want}`);
    else note(`Portal.${getter}() agrees with addresses.${key}`);
  }

  // 1a. The Portal #5 line under its v1 keys, asked of Portal #5 as v1 asked.
  const portal5 = bundle.contracts[PORTAL_5].address;
  for (const [getter, name] of Object.entries(FROM_PORTAL_5)) {
    const got = addrAt(await call(url, portal5, selector({name: getter, inputs: []})));
    const want = bundle.contracts[name].address.toLowerCase();
    if (got !== want) problems.push(`Portal #5.${getter}() = ${got}, bundle says ${name} ${want}`);
    else note(`Portal #5.${getter}() agrees with ${name}`);
  }
  const tokenImpl5 = bundle.contracts[FROM_PORTAL_5.tokenImpl].address;
  for (const [getter, want] of [
    ["launchConfig", LAUNCH_CONFIG_5.toLowerCase()],
    ["trackerImpl", bundle.contracts.ArgusV4RewardTracker.address],
  ]) {
    const got = addrAt(await call(url, tokenImpl5, selector({name: getter, inputs: []})));
    if (got !== want) problems.push(`#5 tokenImpl.${getter}() = ${got}, bundle says ${want}`);
    else note(`#5 tokenImpl.${getter}() agrees`);
  }

  // 1b. The numbers. These are the one block of this file that is TYPED rather
  //     than derived, so they are the one block that can be wrong while every
  //     other check passes. Redeploy the Portal at a different treasuryBps and
  //     without this the bundle ships the old figure under "all checks passed".
  for (const [fn, key, type] of [
    ["treasuryBps", "treasuryBps", "uint16"],
    ["devBuyMaxBps", "devBuyMaxBps", "uint16"],
    ["MAX_TAX_BPS", "MAX_TAX_BPS", "uint16"],
    ["DEV_BUY_MAX_TICK_MOVE", "DEV_BUY_MAX_TICK_MOVE", "int24"],
    ["LAUNCH_STRUCT_WORDS", "LAUNCH_STRUCT_WORDS", "uint8"],
    // A RATCHET, and the one number here that can move without a redeploy. If
    // this fails, the admin raised it: regenerate, and the docs' "4 hours"
    // needs the same edit.
    ["timelockDelay", "timelockDelaySeconds", "uint32"],
    ["MAX_TIMELOCK_DELAY", "maxTimelockDelaySeconds", "uint32"],
  ]) {
    const raw = await call(url, portal, selector({name: fn, inputs: []}));
    // int24 comes back sign-extended; these are all small positives, so a plain
    // BigInt of the word is right and a negative would fail the compare loudly.
    const got = Number(BigInt(raw));
    const want = bundle.constants[key];
    if (got !== want) problems.push(`Portal.${fn}() = ${got} (${type}), bundle says ${want}`);
    else note(`Portal.${fn}() = ${got}`);
  }
  // 🔴 NOT CHECKED, AND NAMED SO NOBODY ASSUMES THEY WERE. SNIPE_WINDOW,
  //    SNIPE_START_BPS and SNIPE_SHIFTS are `internal` constants on the hook
  //    with no getter, so `snipeWindowSeconds`, `snipeTaxBpsByElapsedSecond` and
  //    `snipeTaxRecipient` cannot be read from chain. They are transcribed from
  //    `src/ArgusV4TaxHook.sol` and the tier array is the evaluation of
  //    `SNIPE_START_BPS >> ((elapsed * SNIPE_SHIFTS) / SNIPE_WINDOW)`, integer
  //    division included, not a reading of the prose beside it.
  //    `currentSnipeTaxBps()` IS public, but it answers 0 outside the window,
  //    which is every block after a launch's first three seconds, so it cannot
  //    confirm the schedule either.
  note("snipe schedule NOT verifiable on chain (internal constants); transcribed from source");

  // 1c. Every quote the bundle calls approved is approved. NOT the converse -
  //     see the header: a mapping cannot be listed.
  const approvedSel = selector({name: "quoteApproved", inputs: [{type: "address"}]});
  for (const q of bundle.quote.approved) {
    const raw = await call(url, portal, `${approvedSel}${q.slice(2).toLowerCase().padStart(64, "0")}`);
    if (BigInt(raw) !== 1n) problems.push(`Portal.quoteApproved(${q}) is false, bundle lists it as approved`);
    else note(`Portal.quoteApproved(${q}) = true`);
  }

  // 1d. EVERY PORTAL. The deploy block is the floor an indexer's log walk starts
  //     from, and a floor that is too late returns a smaller total rather than an
  //     error, so it is bisected here. The discriminator's answer is what picks
  //     the decoder, so it is asked, and a Portal that should revert must.
  const wordsSel = selector({name: "LAUNCH_STRUCT_WORDS", inputs: []});
  for (const p of bundle.portals) {
    const before = await getCode(url, p.address, hexBlock(p.deployBlock - 1));
    const at = await getCode(url, p.address, hexBlock(p.deployBlock));
    if (before !== "0x" || at === "0x") problems.push(`${p.address}: not created in block ${p.deployBlock}`);
    else note(`${p.address} created in block ${p.deployBlock}`);

    const raw = await tryCall(url, p.address, wordsSel);
    const got = raw === null ? null : Number(BigInt(raw));
    const want = p.launchStructWordsAnswer;
    if (got !== want) {
      problems.push(`${p.address}.LAUNCH_STRUCT_WORDS() = ${got ?? "reverts"}, bundle says ${want ?? "reverts"}`);
    } else note(`${p.address}.LAUNCH_STRUCT_WORDS() ${got ?? "reverts"}`);
  }

  // 2. The artifact is the deployed build. The registry is checked at #5's
  //    address as well as #6's: one key, one ABI, for both.
  for (const c of [
    ...CONTRACTS,
    ...CONTRACTS_5,
    {name: "ArgusV4LaunchConfig", at: LAUNCH_CONFIG_5, label: "ArgusV4LaunchConfig at #5's registry"},
  ]) {
    const label = c.label ?? c.name;
    const dep = artifact(c.name).deployedBytecode;
    const art = dep.object.replace(/^0x/, "").toLowerCase();
    const chain = (await getCode(url, c.at)).replace(/^0x/, "").toLowerCase();
    if (art.length !== chain.length) {
      problems.push(`${label}: ${art.length / 2} bytes compiled, ${chain.length / 2} on chain`);
      continue;
    }
    const ok = mutableBytes(dep);
    const bad = new Set();
    for (let i = 0; i < art.length; i++) if (art[i] !== chain[i] && !ok.has(i >> 1)) bad.add(i >> 1);
    if (bad.size) problems.push(`${label}: ${bad.size} bytes differ outside immutables and links`);
    else note(`${label} is the deployed build (${art.length / 2} bytes)`);
  }

  // 3. Every selector resolves. Libraries count: an external library's code is
  //    where its own emits and internals live. Each line searches ITS OWN
  //    Portal's libraries, read off that Portal's artifact and runtime: #5's
  //    `DevBuy` is emitted from a different library than #6's.
  const libsOf = async (name, at) => {
    const libs = [];
    const code = (await getCode(url, at)).replace(/^0x/, "");
    for (const file of Object.values(artifact(name).deployedBytecode.linkReferences ?? {})) {
      for (const sites of Object.values(file)) {
        const lib = `0x${code.slice(sites[0].start * 2, (sites[0].start + 20) * 2)}`;
        libs.push((await getCode(url, lib)).toLowerCase());
      }
    }
    return libs;
  };
  // The constant as solc writes it: the whole value, or, when it starts with
  // zero bytes, the shortest PUSH that holds it. See the header.
  const present = (h, hex) => {
    const body = hex.replace(/^(00)+/, "");
    if (body.length === hex.length) return h.includes(hex);
    return h.includes(`${(0x5f + body.length / 2).toString(16)}${body}`);
  };
  for (const [line, libs] of [
    [CONTRACTS, await libsOf(PORTAL, portal)],
    [CONTRACTS_5, await libsOf(PORTAL_5, portal5)],
  ]) {
    for (const c of line) {
      const chain = (await getCode(url, c.at)).toLowerCase();
      const haystack = [chain, ...libs];
      const abi = bundle.contracts[c.name].abi;
      const miss = [];
      for (const i of abi.filter((x) => x.type === "function")) {
        if (!haystack.some((h) => present(h, selector(i).slice(2)))) miss.push(sigOf(i));
      }
      for (const i of abi.filter((x) => x.type === "event")) {
        if (!haystack.some((h) => present(h, topic0(i).slice(2)))) miss.push(`event ${sigOf(i)}`);
      }
      if (miss.length) problems.push(`${c.name}: not found on chain: ${miss.join(", ")}`);
      else note(`${c.name}: all selectors resolve`);
    }
  }

  // 7. PORTAL #7, ONLY ONCE IT IS DEPLOYED. Until then there is nothing on
  //    chain to check and the bundle says so; checking would be asserting
  //    against null addresses. The three asked here are the three the site's
  //    behaviour turns on: the discriminator, the record width, and that the
  //    Portal names the registry the bundle publishes.
  if (bundle.portal7.deployed) {
    const p7 = bundle.portal7.addresses.portal;
    const registrySel = selector({name: "registry", inputs: []});
    const got = addrAt(await call(url, p7, registrySel));
    const want = (bundle.portal7.addresses.registry ?? "").toLowerCase();
    if (got !== want) problems.push(`Portal #7.registry() = ${got}, bundle says ${want}`);
    else note(`Portal #7.registry() agrees`);

    const words = await tryCall(url, p7, wordsSel);
    if (words === null || Number(BigInt(words)) !== 11) {
      problems.push(`Portal #7.LAUNCH_STRUCT_WORDS() = ${words === null ? "reverts" : Number(BigInt(words))}, expected 11`);
    } else note(`Portal #7.LAUNCH_STRUCT_WORDS() = 11`);

    // THE CONTROL FOR THE DISCRIMINATOR, and it is the half that would fail
    // silently: if Portal #6 ever answered registry(), every #6 launch would be
    // read as a #7 one and the site would ask its splitter for a bucket it does
    // not have.
    if ((await tryCall(url, portal, registrySel)) !== null) {
      problems.push("Portal #6 answers registry(), so it can no longer be told apart from Portal #7");
    } else note("Portal #6 still reverts on registry(), which is what separates the two");

    for (const [name, c] of Object.entries(bundle.portal7.contracts)) {
      if (!c.address) problems.push(`portal7 says deployed but ${name} has no address`);
    }
  } else {
    note("Portal #7 is not deployed; its ABIs are published with null addresses and nothing was asked of chain");
  }

  console.log("");
  if (problems.length) {
    for (const p of problems) console.error(`FAIL  ${p}`);
    return false;
  }
  console.log("all checks passed");
  return true;
}

// ------------------------------------------------------------------ bundle --

function build() {
  // Portal #7's ABIs, with whatever addresses the site's deploy file carries -
  // null until deploy day. Built apart from `contracts` so an undeployed
  // address can never land in a map whose every other value is callable.
  const contracts7 = {};
  for (const c of CONTRACTS_7) {
    const a = artifact(c.name);
    contracts7[c.name] = {
      address: PORTAL7[c.key] ?? null,
      role: c.role,
      ...(c.role === "implementation"
        ? {note: "EIP-1167 clone target. Each launch has its own clone; this ABI describes every one."}
        : {}),
      ...(c.decodes ? {decodes: c.decodes} : {}),
      abi: a.abi,
      events: Object.fromEntries(a.abi.filter((i) => i.type === "event").map((i) => [sigOf(i), topic0(i)])),
    };
  }

  const contracts = {};
  for (const c of [...CONTRACTS, ...CONTRACTS_5]) {
    const a = artifact(c.name);
    contracts[c.name] = {
      address: c.at.toLowerCase(),
      role: c.role,
      ...(c.role === "implementation"
        ? {note: "EIP-1167 clone target. Each launch has its own clone; this ABI describes every one."}
        : {}),
      ...(c.role === "perLaunch"
        ? {note: "One CREATE2 deployment per launch, address mined for Uniswap's permission bits. The address here is one live example; read yours from launches(token) word 4."}
        : {}),
      ...(c.decodes ? {decodes: c.decodes} : {}),
      abi: a.abi,
      events: Object.fromEntries(a.abi.filter((i) => i.type === "event").map((i) => [sigOf(i), topic0(i)])),
    };
  }

  // Read off the artifact rather than typed, so the bundle cannot say the
  // launch is payable after the Portal stopped being.
  const launchFn = artifact(PORTAL).abi.find((i) => i.type === "function" && i.name === "launch");

  /**
   * Every Portal that has ever launched a live token, newest first. Index
   * ALL of them: an old Portal is never superseded in the sense that
   * matters, because its tokens keep pointing at it forever.
   *
   * 🔴 "ALL ARE IMMUTABLE WITH NO OWNER" STOPPED BEING TRUE AT PORTAL #5.
   * The four below it have no privileged role of any kind. #5 and #6 have an
   * `admin()`. What that admin can do is bounded and is described on each
   * entry; what matters to an indexer is that it CANNOT change anything
   * about a token that has already launched.
   *
   * TWO WORD COUNTS PER PORTAL, because they are different facts.
   * `launchStructWords` is how wide `launches(token)` really is.
   * `launchStructWordsAnswer` is what `LAUNCH_STRUCT_WORDS()` says, and null
   * where it reverts. They differ on the four older Portals, and the legacy
   * pair is ten words of different types, so width alone picks the wrong
   * decoder there. `--verify` asks every Portal for the second one.
   */
  const portals = [
    {
      address: "0xa5628a11c412596e1f63b75a2c0284f843c549d6",
      line: "hooked-v4",
      current: true,
      launchStructWords: 11,
      launchStructWordsAnswer: 11,
      deployBlock: 20240260,
      note:
        "Every new launch goes here. The eleventh word of launches(token), " +
        "index 10, is the quote asset that launch trades against, chosen per " +
        "launch from the quotes " +
        "the admin has approved (every launch so far uses 0x3600 USDC). launch() is not " +
        "payable: the dev buy is pulled as an ERC-20 after an approve. The " +
        "admin, a 2-of-3 Safe, approves and revokes quotes INSTANTLY and " +
        "changes hookStore, splitterImpl and lockerImpl behind a four hour " +
        "timelock, all for FUTURE launches only. tokenImpl, treasury, " +
        "treasuryBps and devBuyMaxBps are immutable. Its reward registry is a " +
        "new LaunchConfig, addresses.launchConfig.",
    },
    {
      address: "0x07a688a001f416cc433c68ff56aa26bc5131cc6e",
      line: "hooked-v4",
      current: false,
      launchStructWords: 10,
      launchStructWordsAnswer: 10,
      deployBlock: 20081606,
      note:
        "Superseded by Portal #6. Its tokens keep pointing at it forever. Ten " +
        "words, every launch against 0x3600 USDC, and launch() is payable: the " +
        "dev buy is msg.value. The same admin and timelocked pointers as #6, " +
        "without the quote list. Its reward registry is " +
        "0x71555a0674529a2bf7288193047aa1e06d267157, not addresses.launchConfig. " +
        "Creator payouts are credited and delivered by claim(address) as on #6, " +
        "but as a NATIVE USDC send, which Arc logs from the EIP-7708 " +
        "pseudo-address rather than from 0x3600.",
    },
    {
      address: "0xa36c443a797771df82533b8b4a86f0affd970862",
      line: "hooked-v4",
      current: false,
      launchStructWords: 10,
      launchStructWordsAnswer: 10,
      deployBlock: 19690658,
      note: "Superseded by Portal #5. No privileged role. The same ten-word record as #5.",
    },
    {
      address: "0x7a17ab0106c46c0be30623f3eb7f299cc0058338",
      line: "hooked-v4",
      current: false,
      launchStructWords: 9,
      launchStructWordsAnswer: null,
      deployBlock: 19674154,
      note: "LAUNCH_STRUCT_WORDS() reverts. Same struct without tickBond; confirmed 288 bytes on chain.",
    },
    {
      address: "0xbed9880a0ba12722ba4b8791c0b6f8c74338246c",
      line: "legacy-v3",
      current: false,
      launchStructWords: 10,
      launchStructWordsAnswer: null,
      deployBlock: 19056397,
      note: "LAUNCH_STRUCT_WORDS() reverts. TEN words of DIFFERENT types in a different order, decoding.launchesLegacyV3. Word count alone will not tell this apart from a hooked ten-word Portal.",
    },
    {
      address: "0x0f1c7cb26d6cd36bd4189e41947658b39437587a",
      line: "legacy-v3",
      current: false,
      launchStructWords: 10,
      launchStructWordsAnswer: null,
      deployBlock: 18817867,
      note: "The first Portal. Launched ARGUS at 0xece5ca8bf9220718e5727754026757512212cb3c, which is a TOKEN and not a Portal.",
    },
  ];
  const answering = (n) => portals.filter((p) => p.launchStructWordsAnswer === n).map((p) => p.address);

  const launchesCurrent = [
    "address creator",
    "int24 tickStart",
    "bool tokenIsToken0",
    "address locker",
    "address hook",
    "address splitter",
    "uint16 buyTaxBps",
    "uint16 sellTaxBps",
    "uint256 positionId",
    "int24 tickBond",
    "address quoteAsset",
  ];

  return {
    name: "Argus v4 hooked line",
    description:
      "ABIs and addresses for reading Argus launches on Arc. Generated from compiled artifacts by contracts-ark/tools/abi-bundle.mjs; every address is re-read from the Portal by its --verify pass.",
    // 2 from Portal #6: `launchesCurrent` is eleven words, every `portals`
    // entry carries `launchStructWordsAnswer`, and `quote`, `launching` and
    // `payouts` are new.
    //
    // 🔴 A v1 KEY KEEPS ITS TYPE. Partners parsed v1 hours before #6 shipped,
    // and a parser comparing a string field against an address reads an array
    // in its place as "no match" and picks the wrong decoder without a sound.
    // Add a new key; never retype an old one. `answers10On` is the one this
    // nearly happened to. Never rename one either: the four v1 contract keys
    // were renamed to their #6 names and had to come back. See `CONTRACTS_5`.
    // 3 adds the `portal7` key: Portal #7's ABIs, published with null addresses
    // until it is deployed. NOTHING ELSE MOVED, and that is the rule this number
    // exists to let a parser trust - every v1 and v2 key keeps its name, its
    // type and its content, so a reader built against 2 keeps working against 3
    // and simply does not see #7.
    version: 3,
    // The Portal's deploy block doubles as the bundle's identity: a consumer
    // comparing this number against the Portal it is talking to knows whether
    // it holds the right file, and unlike a semver it cannot be bumped by
    // accident.
    portalDeployBlock: 20240260,
    generatedAt: new Date().toISOString().slice(0, 10),
    docs: "https://arguspad.io/docs",

    chain: {
      chainId: 5042,
      name: "Arc mainnet",
      rpc: DEFAULT_RPC,
      explorer: "https://arc-scan.org",
      // 🔴 The single most load-bearing fact about this chain for an
      // integrator. Native and the ERC-20 view are ONE balance, 1e12 apart.
      // These three describe the DEFAULT quote, the only one approved so far.
      // A launch's own quote is index 10 of its record; see `quote`.
      quoteIsGasToken: true,
      nativeDecimals: 18,
      quoteDecimals: 6,
      notes: [
        "USDC is the gas token AND the default quote asset. The native 18dp balance and the 0x3600 ERC-20 view at 6dp are one balance, exactly 1e12 apart.",
        "JSON-RPC batching is refused (-32600). viem batches by default; pass {batch: false}.",
        "eth_getLogs caps at 10,000 blocks per request and 20,000 results per response, refusing the whole query either way.",
        "Arc mines ~170,000 blocks a day. Every log carries blockTimestamp, so no per-block fetch is needed.",
        "Native USDC transfers emit Transfer from the EIP-7708 pseudo-address 0xffff...fffe, not from 0x3600. Indexing only 0x3600 misses roughly 60% of movements.",
      ],
    },

    addresses: {
      portal: "0xa5628a11c412596e1f63b75a2c0284f843c549d6",
      launchConfig: "0x8bf56c35faea89d81e8eee45c2ffb3994148a840",
      rewardTrackerImpl: "0x3f50ec8966dd9b9c9120a419b6f839f692d83470",
      admin: "0xf5a088fd51f93f798ad3f11e13b737ded990eeeb",
      treasury: "0x934dea9ab179de155db10519aa89a8c418c50705",
      // The DEFAULT quote, under the name the earlier bundle gave it. Equal to
      // `defaultQuoteAsset` and verified against the same getter.
      quoteAsset: "0x3600000000000000000000000000000000000000",
      defaultQuoteAsset: "0x3600000000000000000000000000000000000000",
      poolManager: "0x8366a39cc670b4001a1121b8f6a443a643e40951",
      stateView: "0xf3334192d15450cdd385c8b70e03f9a6bd9e673b",
      positionManager: "0x6049c9a0e26405c0985f9e3685c87d0ae917f82b",
      universalRouter: "0x4fca4a51ab4f23a7447b3284fbd7d73289a89fb1",
    },

    portals,

    /**
     * The one section worth reading before writing a decoder. A nine-output
     * decode of a ten-word return SUCCEEDS and drops `tickBond` silently, and
     * that bug shipped to our own front end and rendered "Unavailable" over a
     * live milestone. A ten-output decode of #6's eleven words succeeds the
     * same way and drops the quote.
     */
    decoding: {
      discriminator: {
        signature: "LAUNCH_STRUCT_WORDS()",
        selector: `0x${keccak_256("LAUNCH_STRUCT_WORDS()").slice(0, 8)}`,
        returns: "uint8",
        answers11On: answering(11)[0],
        // A STRING, as in v1: the newest Portal that answers 10. See `version`.
        answers10On: answering(10)[0],
        answers10OnNote: "Kept a single address for v1 readers. answers10OnAll lists every Portal that answers 10.",
        answers10OnAll: answering(10),
        onOlderPortals:
          "Reverts. Depending on the endpoint a missing selector comes back as an execution-reverted error or as 0x with trace[0].error == 'Reverted'. Treat either as 'no usable answer' and pick the decoder from the Portal address.",
      },
      launchesCurrent,
      // Every shape a hooked Portal returns, keyed by its width. Pick by the
      // discriminator's answer where there is one, by `portals` where it
      // reverts. Appended, never reordered: word 0..9 mean the same thing on
      // all three.
      launchesByWords: {
        11: launchesCurrent,
        10: launchesCurrent.slice(0, 10),
        9: launchesCurrent.slice(0, 9),
      },
      launchesLegacyV3: [
        "address creator",
        "int24 tickStart",
        "int24 tickBond",
        "bool tokenIsToken0",
        "bool bonded",
        "address pool",
        "address processor",
        "address tracker",
        "address locker",
        "uint256 positionId",
      ],
      // 🔴 SAY THE INDEX, NOT "WORD 11". This file has always called the hook
      // "word 4", which counts from zero, and the quote is the ELEVENTH word, so
      // "word 11" read the same way is past the end of the tuple: undefined in
      // JavaScript, and nothing throws.
      indexing: "0-based: creator 0, hook 4, splitter 5, tickBond 9, quoteAsset 10.",
      quoteWord:
        "On Portal #6 a launch's quote asset is index 10, the eleventh and last word of its record, not a constant. Build the pool key, the price and the decimals from it. Every launch on a ten- or nine-word Portal is against 0x3600 USDC.",
      bondedIsNotInTheStruct:
        "bonded() lives on the HOOK, which is word 4. Also bondTick() and bondBound(). The hook latches the flag inside afterSwap, in the same transaction as the swap that crosses tickBond. There is no bond() and no bondable() anywhere on this line.",
      poolId:
        "keccak256(abi.encode(currency0, currency1, fee, tickSpacing, hooks)), the currencies being the token and THAT LAUNCH'S quote (index 10 on #6, 0x3600 before it) in address order. THE HOOK IS PART OF THE KEY; omitting it yields a different, empty pool id. Every Argus v4 launch uses fee 10000 and tickSpacing 200. Prefer reading it from TokenCreated.poolId or hook.poolId() over rebuilding the key.",
      swapLogs: {
        emitter:
          "Swap is emitted by the PoolManager singleton, so the pool id in topic 1 is the only thing separating your token's trades from every other v4 trade on Arc. Filtering by address alone returns the whole chain. The data is SIX words: v3's five plus a trailing uint24 fee. Amounts are int128 but sign-extended across the full word, so a v3 decoder reads them correctly after truncating to five words.",
        // 🔴 THE SINGLE MOST EXPENSIVE THING AN INDEXER CAN GET WRONG HERE, and
        // it is invisible: no decode fails, every row renders, and every buy is
        // labelled a sell. We shipped this bug ourselves and it reached
        // production.
        signConvention:
          "🔴 v4 SIGNS ITS AMOUNTS FROM THE SWAPPER'S SIDE, WHICH IS THE OPPOSITE OF UNISWAP v3. On v3 a negative leg is the amount that LEFT the pool. On v4 a negative leg is what the SWAPPER PAID. So a buy of the token is `tokenAmount < 0` on v3 and `tokenAmount > 0` on v4, and a decoder shared between the two labels every trade backwards on one of them. Nothing throws and nothing looks wrong: the magnitudes are identical either way and only the side flips.",
        signConventionEvidence:
          "Measured on Arc mainnet, not read off a doc. sqrtPriceX96 is emitted INSIDE the swap log, so the direction the pool moved is knowable from the logs alone with no opinion about which token is which, and liquidity changes do not move it. Correlating sign(amount0) against that direction across consecutive swaps in one pool: v4, 48 pairs over 13 pools, 48 swapper / 0 pool. v3, 217 pairs over 67 pools, 0 swapper / 217 pool. Unanimous both ways.",
        sideRule:
          "isBuy = tokenLeg > 0 on v4. Take magnitudes with abs() for size and volume: those are identical under either convention, which is why a volume figure can look perfectly correct while every side is inverted.",
        quoteLegUnits:
          "The quote leg is in that launch's quote's own decimals, 6 for USDC. Read decimals() off the quote at index 10 rather than assuming 6.",
      },
      legacyTokenCreated: {
        note: "The legacy line's TokenCreated is a DIFFERENT event with a different body: its fifth field is `address pool`, not `bytes32 poolId`. Decoding a legacy log against the hooked parameter list does not throw; it returns whichever strings happen to line up. Match on topic0. Every hooked Portal, #6 included, emits the SAME hooked event: #6 declares the same nine inputs as #5, and this topic0 is present in both runtimes.",
        hooked: `0x${keccak_256("TokenCreated(address,address,string,string,bytes32,string,string,string,string)")}`,
        legacy: `0x${keccak_256("TokenCreated(address,address,string,string,address,string,string,string,string)")}`,
      },
      allocationIsSharesOfTheStream:
        "creatorBps / burnBps / dividendBps / liquidityBps are proportions OF THE COLLECTED STREAM, not of a trade. A launch at creatorBps 10000 with a 1% tax sends the creator all of that 1%, which is 'Creator 100%' and not 'Creator 1%'. Multiplying the shares back out by the tax rate produces numbers that look like small independent fees.",
    },

    /** Portal #6's per-launch quote, and the admin surface that governs it. */
    quote: {
      perLaunch: true,
      recordIndex: 10,
      default: "0x3600000000000000000000000000000000000000",
      // Each entry is checked by `--verify`; completeness is not. See the header.
      approved: ["0x3600000000000000000000000000000000000000"],
      approvedNote:
        "Quotes this bundle vouches for, each confirmed by quoteApproved(address) when this was generated. The live set can hold more: Rebuild the live set from QuoteApproved and QuoteRevoked logs on the Portal from its deploy block: the constructor emitted QuoteApproved for the default, so the logs alone are complete.",
      check: "quoteApproved(address) returns (bool)",
      admission: "A launch naming a quote that is not approved reverts QuoteNotApproved, whoever calls.",
      approve: "approveQuote(address), admin only. INSTANT: no queue and no timelock. Emits QuoteApproved(quote).",
      revoke:
        "revokeQuote(address), admin only, instant. Emits QuoteRevoked(quote). Refuses the default quote with DefaultQuoteNotRevocable. Reaches FUTURE launches only: a launched token keeps its quote and its pool forever.",
      units:
        "startFdvUsdc6, bondFdvUsdc6 and devBuyQuote are raw units of the launch's own quote. The Portal never rescales them, so under an 18-decimal quote they are 18-decimal amounts despite the Usdc6 names.",
    },

    launching: {
      signature: sigOf(launchFn),
      payable: launchFn.stateMutability === "payable",
      devBuy:
        "devBuyQuote, in the launch's quote's own units, is pulled from msg.sender with safeTransferFrom inside launch(). Approve the PORTAL for at least devBuyQuote on the quote token first. The pull must deliver exactly devBuyQuote or the launch reverts FeeOnTransferQuote. Whatever the swap does not spend below the 4x price ceiling is refunded in the same transaction. Zero means no dev buy and needs no approval.",
      oneConfirmation:
        "The Argus site sends the approve and the launch as one EIP-5792 wallet_sendCalls batch where the wallet supports it, and as two transactions where it does not. The launch itself is one transaction either way, so no block has the pool without the dev buy.",
    },

    payouts: {
      creator:
        "CREDITED, NOT PUSHED. distribute() credits the creator's share to claimableQuote6(creator) on the launch's splitter (index 5 of the record) and emits Accrued(creator, quote, amount). It is delivered by claim(address account): permissionless, anyone may call it, and it always pays account, never the caller. The creator claims it from the token page. The Argus keeper does NOT claim it for them: it collects fees, cranks the split, funds dividends and pays holders, and leaves the creator's share credited.",
      treasury:
        "Pushed inside distribute() as Paid(treasury, quote, amount). A failed push parks as PayFailed and is withdrawn with claim(treasury).",
      claimable:
        "claimableQuote6(account) and claimableToken18(account) are what claim(account) would pay now, in the quote's own decimals and the token's 18.",
      asset:
        "On Portal #6 claim() pays with an ERC-20 transfer of the launch's quote, so it shows as a Transfer log on that token. On Portal #5 it is a native USDC send, which Arc logs from the EIP-7708 pseudo-address 0xffff...fffe.",
    },

    constants: {
      MAX_TAX_BPS: 1000,
      taxLegsIndependent: true,
      bothTaxesZeroReverts: "ZeroTaxNotAllowed",
      allocationLegs: ["creatorBps", "burnBps", "dividendBps", "liquidityBps"],
      allocationMustTotalBps: 10000,
      allocationWrongTotalReverts: "InvalidAllocation",
      treasuryBps: 1000,
      treasuryBpsIsImmutable: true,
      treasuryAppliesTo: "the tax AND the pool's own LP fees; the locker forwards both legs to the same splitter",
      taxesAreImmutable: "There is no reduceTaxes and no owner on this line. Rates are fixed at launch permanently.",
      taxedEvents: "trades only; wallet-to-wallet transfers are untaxed",
      poolFee: 10000,
      tickSpacing: 200,
      totalSupply: "1000000000000000000000000000",
      tokenDecimals: 18,
      LAUNCH_STRUCT_WORDS: 11,
      devBuyMaxBps: 10000,
      devBuyMaxBpsNote: "10000 disables the supply cap. What bounds the opening buy is DEV_BUY_MAX_TICK_MOVE.",
      DEV_BUY_MAX_TICK_MOVE: 13863,
      devBuyPriceCeiling: "4.00x of the opening price; oversized sends are PARTIALLY FILLED AND REFUNDED, not reverted",
      timelockDelaySeconds: 14400,
      timelockDelayNote: "Pointer changes only. A one-way ratchet: it can be raised to maxTimelockDelaySeconds, never lowered. Quote approval does not wait on it.",
      maxTimelockDelaySeconds: 2592000,
      // The three below are TRANSCRIBED, not read: SNIPE_WINDOW,
      // SNIPE_START_BPS and SNIPE_SHIFTS are internal constants with no getter,
      // so `--verify` cannot confirm them. Everything else in this block is
      // checked against the Portal.
      snipeWindowSeconds: 3,
      snipeTaxBpsByElapsedSecond: [9900, 618, 19],
      snipeTaxBpsNotVerifiableOnChain: true,
      snipeTaxRecipient: "treasury",
      snipeExemptSenders: ["portal", "splitter"],
      hookFlags: "0x2044",
    },

    /**
     * PORTAL #7, WHICH IS NOT DEPLOYED WHEN `deployed` IS FALSE - and while it
     * is false every address here is null and NOTHING in it can be called.
     *
     * It is a key of its own rather than more entries in `contracts` for the
     * reason `version` gives: a v2 key keeps its type, and every value in
     * `contracts` carries an address a parser can lowercase. The ABIs are the
     * compiler's, so a reader can build against #7 before it exists; the
     * addresses arrive the day an operator fills in
     * ark-web/lib/portal7.deploy.json.
     *
     * WHAT AN INDEXER MUST KNOW ABOUT #7, AND IT IS ONE SENTENCE: its record is
     * the SAME eleven words as #6 and word 10 is still the pool's pairing
     * quote, so #7 launches decode with `launchesCurrent` unchanged - but the
     * PAYOUT asset is not in the record at all. Read it from the launch's
     * splitter (`converts()`) or its tracker (`payoutAsset()`).
     */
    portal7: {
      deployed: PORTAL7_DEPLOYED,
      note: PORTAL7_DEPLOYED
        ? "Deployed. The record is #6's eleven words; registry() tells the two apart. The payout asset is NOT in the record: read converts() on the splitter or payoutAsset() on the tracker."
        : "NOT DEPLOYED. The ABIs are generated from the compiled artifacts and the addresses are null. Nothing here can be called yet.",
      launchStructWordsAnswer: 11,
      discriminator:
        "registry() answers on Portal #7 and reverts on Portal #6. LAUNCH_STRUCT_WORDS() answers 11 on BOTH and cannot separate them.",
      launchSignature: sigOf(artifact("ArgusV4Portal7").abi.find((i) => i.type === "function" && i.name === "launch")),
      expectConvert:
        "The fourteenth launch field: 0 either, 1 must pay out in the QUOTE (the default quote or a keep-listed one), 2 must pay out in USDC (converted). A mismatch reverts PayoutAssetChanged(payout) before anything is deployed, and a value above 2 reverts ExpectConvertOutOfRange. A USDC launch takes 1, never 2.",
      addresses: Object.fromEntries(
        ["portal", "registry", "forwarder", "converter", "tokenImpl", "splitterImpl", "lockerImpl", "trackerImpl", "launchConfig"].map(
          (k) => [k, PORTAL7[k] ?? null]
        )
      ),
      deployBlock: PORTAL7.deployBlock ?? null,
      contracts: contracts7,
    },

    // Last, and deliberately so: this is the bulk of the file, and every field
    // above is what a reader needs in order to use it.
    contracts,
  };
}

// -------------------------------------------------------------------- main --

// `argv` and `flag` are parsed at the top of this file, where `--artifacts` is
// needed before the first artifact is read.
const out = resolve(flag("--out", DEFAULT_OUT));
const bundle = build();

mkdirSync(dirname(out), {recursive: true});
writeFileSync(out, `${JSON.stringify(bundle, null, 2)}\n`);
const bytes = readFileSync(out).length;
console.log(`wrote ${out} (${(bytes / 1024).toFixed(1)} KB, ${Object.keys(bundle.contracts).length} ABIs)`);

if (argv.includes("--verify")) {
  const ok = await verify(flag("--rpc", DEFAULT_RPC), bundle);
  process.exit(ok ? 0 : 1);
}
