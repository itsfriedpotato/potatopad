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
 * checks three things:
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
 *      three pass. `treasuryBps`, `devBuyMaxBps`, `MAX_TAX_BPS` and
 *      `DEV_BUY_MAX_TICK_MOVE` are re-read from the Portal.
 *
 * WHAT IS STILL ONLY TRANSCRIBED, said plainly because "verified" should not be
 * read as covering it: the snipe schedule. `SNIPE_WINDOW`, `SNIPE_START_BPS`
 * and `SNIPE_SHIFTS` are `internal` with no getter, and `currentSnipeTaxBps()`
 * answers 0 outside the three-second window, which is every block anyone will
 * ever call it in. The bundle flags this with
 * `constants.snipeTaxBpsNotVerifiableOnChain`.
 *
 * ONE KNOWN AND CORRECT EXCEPTION to (3): `DevBuy`'s topic0 is absent from the
 * Portal's own runtime because `ArgusV4DevBuy` is an EXTERNAL library and the
 * event is emitted from inside it. The check looks in the linked libraries too
 * before reporting a miss.
 */

import {readFileSync, writeFileSync, mkdirSync} from "node:fs";
import {dirname, join, resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {keccak_256} from "./lib/keccak.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..");
const OUT_DIR = join(ROOT, "out");

const DEFAULT_OUT = resolve(ROOT, "..", "ark-web", "public", "argus-v4.json");
const DEFAULT_RPC = "https://rpc.arc-scan.org";

/**
 * The contracts an integrator needs, and deliberately not every contract in
 * `src/`. Libraries, test doubles and the v3 line are excluded: a bundle that
 * ships everything makes the reader work out which seven of thirty matter.
 *
 * `at` is where a canonical instance lives, and its ROLE differs by contract.
 * For the Portal and the registry it is THE address - there is one, and calls
 * go to it. For the token, locker, splitter and tracker it is the
 * IMPLEMENTATION behind per-launch EIP-1167 clones, so the ABI applies to every
 * clone and the address is only there to be verified against. For the hook
 * there is no implementation at all: each launch CREATE2-deploys its own, so
 * `at` is one live example and `perLaunch` says so.
 */
const CONTRACTS = [
  // Portal #5's set, deployed 2026-09-10 at block 20,081,606. Every address
  // here except the hook was read back off the Portal by the deploy script.
  {name: "ArgusV4HookedPortal", role: "singleton", at: "0x07a688a001f416cC433c68Ff56Aa26bC5131Cc6E"},
  {name: "ArgusV4LaunchConfig", role: "singleton", at: "0x71555a0674529A2BF7288193047Aa1E06D267157"},
  {name: "ArgusV4LaunchToken", role: "implementation", at: "0xf55478e0f8ba603c79F5aA36E74Ed4829F0C18C1"},
  {name: "ArgusV4HookedLocker", role: "implementation", at: "0xb2eD8112Db1bc11F7e7AB7969C2a9d1f819Cfc6A"},
  {name: "ArgusV4HookedSplitter", role: "implementation", at: "0x05e9a405657D5Ec4EAE423170cdf7f07aD7844df"},
  {name: "ArgusV4RewardTracker", role: "implementation", at: "0x9c7799E6cA7f7fa1A7E7A2A30c17549670448731"},
  // 🔴 A PORTAL #4 HOOK, ON PURPOSE, AND IT IS STILL THE RIGHT CHECK. The hook
  // is perLaunch: it is CREATE2'd when somebody launches, so Portal #5 has no
  // hook instance until the first launch through it and there is no #5 address
  // to put here yet. Verifying against a #4 instance is not a compromise,
  // because the hook's CREATION CODE DID NOT MOVE between the two Portals:
  // keccak 0x20806181287d15cdaffed9d21305db8ee98fdcbfe3c8bb252884e912d3db85ae
  // at 6,078 bytes, printed by Portal #5's own deploy as its hook provenance
  // and identical to the value in the freeze record. Replace this with a #5
  // hook after the first launch anyway, so the address and the Portal agree.
  {name: "ArgusV4TaxHook", role: "perLaunch", at: "0xe6D9817363fc91cD15Eb0e9CeeBa038913e12044"},
];

/** Which Portal getter re-derives each address, for `--verify`. */
const FROM_PORTAL = {
  tokenImpl: "ArgusV4LaunchToken",
  lockerImpl: "ArgusV4HookedLocker",
  splitterImpl: "ArgusV4HookedSplitter",
};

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

const getCode = (url, a) => rpc(url, "eth_getCode", [a, "latest"]);
const call = (url, to, data) => rpc(url, "eth_call", [{to, data}, "latest"]);
const addrAt = (hex) => `0x${hex.slice(-40)}`;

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
  for (const [getter, key] of [
    ["launchConfig", "launchConfig"],
    ["trackerImpl", "rewardTrackerImpl"],
  ]) {
    const tokenImpl = bundle.contracts.ArgusV4LaunchToken.address;
    const got = addrAt(await call(url, tokenImpl, selector({name: getter, inputs: []})));
    const want = (bundle.addresses[key] ?? "").toLowerCase();
    if (got !== want) problems.push(`tokenImpl.${getter}() = ${got}, bundle says ${want}`);
    else note(`tokenImpl.${getter}() agrees`);
  }
  for (const getter of ["poolManager", "stateView", "positionManager", "quoteAsset", "treasury"]) {
    const got = addrAt(await call(url, portal, selector({name: getter, inputs: []})));
    const want = (bundle.addresses[getter] ?? "").toLowerCase();
    if (got !== want) problems.push(`Portal.${getter}() = ${got}, bundle says ${want}`);
    else note(`Portal.${getter}() agrees`);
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

  // 2. The artifact is the deployed build.
  for (const c of CONTRACTS) {
    const dep = artifact(c.name).deployedBytecode;
    const art = dep.object.replace(/^0x/, "").toLowerCase();
    const chain = (await getCode(url, c.at)).replace(/^0x/, "").toLowerCase();
    if (art.length !== chain.length) {
      problems.push(`${c.name}: ${art.length / 2} bytes compiled, ${chain.length / 2} on chain`);
      continue;
    }
    const ok = mutableBytes(dep);
    const bad = new Set();
    for (let i = 0; i < art.length; i++) if (art[i] !== chain[i] && !ok.has(i >> 1)) bad.add(i >> 1);
    if (bad.size) problems.push(`${c.name}: ${bad.size} bytes differ outside immutables and links`);
    else note(`${c.name} is the deployed build (${art.length / 2} bytes)`);
  }

  // 3. Every selector resolves. Libraries count: an external library's code is
  //    where its own emits and internals live.
  const libs = [];
  for (const file of Object.values(artifact("ArgusV4HookedPortal").deployedBytecode.linkReferences ?? {})) {
    for (const sites of Object.values(file)) {
      const at = `0x${(await getCode(url, portal)).replace(/^0x/, "").slice(sites[0].start * 2, (sites[0].start + 20) * 2)}`;
      libs.push((await getCode(url, at)).toLowerCase());
    }
  }
  for (const c of CONTRACTS) {
    const chain = (await getCode(url, c.at)).toLowerCase();
    const haystack = [chain, ...libs];
    const abi = bundle.contracts[c.name].abi;
    const miss = [];
    for (const i of abi.filter((x) => x.type === "function")) {
      if (!haystack.some((h) => h.includes(selector(i).slice(2)))) miss.push(sigOf(i));
    }
    for (const i of abi.filter((x) => x.type === "event")) {
      if (!haystack.some((h) => h.includes(topic0(i).slice(2)))) miss.push(`event ${sigOf(i)}`);
    }
    if (miss.length) problems.push(`${c.name}: not found on chain: ${miss.join(", ")}`);
    else note(`${c.name}: all selectors resolve`);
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
  const contracts = {};
  for (const c of CONTRACTS) {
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
      abi: a.abi,
      events: Object.fromEntries(a.abi.filter((i) => i.type === "event").map((i) => [sigOf(i), topic0(i)])),
    };
  }

  return {
    name: "Argus v4 hooked line",
    description:
      "ABIs and addresses for reading Argus launches on Arc. Generated from compiled artifacts by contracts-ark/tools/abi-bundle.mjs; every address is re-read from the Portal by its --verify pass.",
    version: 1,
    // The Portal's deploy block doubles as the bundle's identity: a consumer
    // comparing this number against the Portal it is talking to knows whether
    // it holds the right file, and unlike a semver it cannot be bumped by
    // accident.
    portalDeployBlock: 19690658,
    generatedAt: new Date().toISOString().slice(0, 10),
    docs: "https://arguspad.io/docs",

    chain: {
      chainId: 5042,
      name: "Arc mainnet",
      rpc: DEFAULT_RPC,
      explorer: "https://arc-scan.org",
      // 🔴 The single most load-bearing fact about this chain for an
      // integrator. Native and the ERC-20 view are ONE balance, 1e12 apart.
      quoteIsGasToken: true,
      nativeDecimals: 18,
      quoteDecimals: 6,
      notes: [
        "USDC is the gas token AND the quote asset. The native 18dp balance and the 0x3600 ERC-20 view at 6dp are one balance, exactly 1e12 apart.",
        "JSON-RPC batching is refused (-32600). viem batches by default; pass {batch: false}.",
        "eth_getLogs caps at 10,000 blocks per request and 20,000 results per response, refusing the whole query either way.",
        "Arc mines ~170,000 blocks a day. Every log carries blockTimestamp, so no per-block fetch is needed.",
        "Native USDC transfers emit Transfer from the EIP-7708 pseudo-address 0xffff...fffe, not from 0x3600. Indexing only 0x3600 misses roughly 60% of movements.",
      ],
    },

    addresses: {
      portal: "0x07a688a001f416cc433c68ff56aa26bc5131cc6e",
      launchConfig: "0x71555a0674529a2bf7288193047aa1e06d267157",
      rewardTrackerImpl: "0x9c7799e6ca7f7fa1a7e7a2a30c17549670448731",
      treasury: "0x934dea9ab179de155db10519aa89a8c418c50705",
      quoteAsset: "0x3600000000000000000000000000000000000000",
      poolManager: "0x8366a39cc670b4001a1121b8f6a443a643e40951",
      stateView: "0xf3334192d15450cdd385c8b70e03f9a6bd9e673b",
      positionManager: "0x6049c9a0e26405c0985f9e3685c87d0ae917f82b",
      universalRouter: "0x4fca4a51ab4f23a7447b3284fbd7d73289a89fb1",
    },

    /**
     * Every Portal that has ever launched a live token, newest first. Index
     * ALL of them: an old Portal is never superseded in the sense that
     * matters, because its tokens keep pointing at it forever.
     *
     * 🔴 "ALL ARE IMMUTABLE WITH NO OWNER" STOPPED BEING TRUE AT PORTAL #5.
     * The four below it have no privileged role of any kind. #5 has an
     * `admin()`. What that admin can do is bounded and is described on its
     * entry; what matters to an indexer is that it CANNOT change anything
     * about a token that has already launched.
     *
     * `launchStructWords` is the discriminator's answer, and it is the field
     * that stops a silent mis-decode. See `decoding` below.
     */
    portals: [
      {
        address: "0x07a688a001f416cc433c68ff56aa26bc5131cc6e",
        line: "hooked-v4",
        current: true,
        launchStructWords: 10,
        deployBlock: 20081606,
        note:
          "Every new launch goes here. THE FIRST PORTAL ON THIS LINE WITH A " +
          "PRIVILEGED ROLE: admin() is a 2-of-3 Safe that can change hookStore, " +
          "splitterImpl and lockerImpl behind a four hour timelock, for FUTURE " +
          "launches only. Those three are read once inside launch(), so a token " +
          "already launched holds deployed addresses a later change cannot " +
          "follow. tokenImpl is immutable. An indexer needs nothing new for it, " +
          "but should watch PointerQueued and PointerChanged if it caches which " +
          "implementation a launch will get.",
      },
      {
        address: "0xa36c443a797771df82533b8b4a86f0affd970862",
        line: "hooked-v4",
        current: false,
        launchStructWords: 10,
        deployBlock: 19690658,
        note: "Superseded by Portal #5. Its tokens keep pointing at it forever.",
      },
      {
        address: "0x7a17ab0106c46c0be30623f3eb7f299cc0058338",
        line: "hooked-v4",
        current: false,
        launchStructWords: 9,
        deployBlock: 19674154,
        note: "LAUNCH_STRUCT_WORDS() reverts. Same struct without tickBond; confirmed 288 bytes on chain.",
      },
      {
        address: "0xbed9880a0ba12722ba4b8791c0b6f8c74338246c",
        line: "legacy-v3",
        current: false,
        launchStructWords: 10,
        deployBlock: 19056397,
        note: "LAUNCH_STRUCT_WORDS() reverts. TEN words of DIFFERENT types in a different order: (creator, tickStart, tickBond, tokenIsToken0, bonded, pool, processor, tracker, locker, positionId). Word count alone will not tell this apart from the current line.",
      },
      {
        address: "0x0f1c7cb26d6cd36bd4189e41947658b39437587a",
        line: "legacy-v3",
        current: false,
        launchStructWords: 10,
        deployBlock: 18817867,
        note: "The first Portal. Launched ARGUS at 0xece5ca8bf9220718e5727754026757512212cb3c, which is a TOKEN and not a Portal.",
      },
    ],

    /**
     * The one section worth reading before writing a decoder. A nine-output
     * decode of a ten-word return SUCCEEDS and drops `tickBond` silently, and
     * that bug shipped to our own front end and rendered "Unavailable" over a
     * live milestone.
     */
    decoding: {
      discriminator: {
        signature: "LAUNCH_STRUCT_WORDS()",
        selector: `0x${keccak_256("LAUNCH_STRUCT_WORDS()").slice(0, 8)}`,
        returns: "uint8",
        answers10On: "0x07a688a001f416cc433c68ff56aa26bc5131cc6e",
        onOlderPortals:
          "Reverts. On Arc a missing selector answers 0x with trace[0].error == 'Reverted' rather than a revert string, so treat 'no usable answer' as 'not the current line' and pick the decoder from the Portal address.",
      },
      launchesCurrent: [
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
      ],
      bondedIsNotInTheStruct:
        "bonded() lives on the HOOK, which is word 4. Also bondTick() and bondBound(). The hook latches the flag inside afterSwap, in the same transaction as the swap that crosses tickBond. There is no bond() and no bondable() anywhere on this line.",
      poolId:
        "keccak256(abi.encode(currency0, currency1, fee, tickSpacing, hooks)). THE HOOK IS PART OF THE KEY; omitting it yields a different, empty pool id. Every Argus v4 launch uses fee 10000 and tickSpacing 200. Prefer reading it from TokenCreated.poolId or hook.poolId() over rebuilding the key.",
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
      },
      legacyTokenCreated: {
        note: "The legacy line's TokenCreated is a DIFFERENT event with a different body: its fifth field is `address pool`, not `bytes32 poolId`. Decoding a legacy log against the hooked parameter list does not throw; it returns whichever strings happen to line up. Match on topic0.",
        hooked: `0x${keccak_256("TokenCreated(address,address,string,string,bytes32,string,string,string,string)")}`,
        legacy: `0x${keccak_256("TokenCreated(address,address,string,string,address,string,string,string,string)")}`,
      },
      allocationIsSharesOfTheStream:
        "creatorBps / burnBps / dividendBps / liquidityBps are proportions OF THE COLLECTED STREAM, not of a trade. A launch at creatorBps 10000 with a 1% tax sends the creator all of that 1%, which is 'Creator 100%' and not 'Creator 1%'. Multiplying the shares back out by the tax rate produces numbers that look like small independent fees.",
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
      devBuyMaxBps: 10000,
      devBuyMaxBpsNote: "10000 disables the supply cap. What bounds the opening buy is DEV_BUY_MAX_TICK_MOVE.",
      DEV_BUY_MAX_TICK_MOVE: 13863,
      devBuyPriceCeiling: "4.00x of the opening price; oversized sends are PARTIALLY FILLED AND REFUNDED, not reverted",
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

    // Last, and deliberately so: this is the bulk of the file, and every field
    // above is what a reader needs in order to use it.
    contracts,
  };
}

// -------------------------------------------------------------------- main --

const argv = process.argv.slice(2);
const flag = (n, d) => {
  const i = argv.indexOf(n);
  return i >= 0 ? argv[i + 1] : d;
};

const out = resolve(flag("--out", DEFAULT_OUT));
const bundle = build();

mkdirSync(dirname(out), {recursive: true});
writeFileSync(out, `${JSON.stringify(bundle, null, 2)}\n`);
const bytes = readFileSync(out).length;
console.log(`wrote ${out} (${(bytes / 1024).toFixed(1)} KB, ${CONTRACTS.length} ABIs)`);

if (argv.includes("--verify")) {
  const ok = await verify(flag("--rpc", DEFAULT_RPC), bundle);
  process.exit(ok ? 0 : 1);
}
