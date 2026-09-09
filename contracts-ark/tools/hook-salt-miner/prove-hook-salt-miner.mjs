#!/usr/bin/env node
/**
 * PROVE THE MINER AGAINST THE PORTAL, AND THEN PROVE THE PROOF CAN FAIL.
 *
 *   node tools/hook-salt-miner/prove-hook-salt-miner.mjs
 *
 * A miner that agrees with itself proves nothing, so nothing here checks the
 * JavaScript against JavaScript. Every verdict comes from
 * `ArgusV4HookedPortal` on a real Arc fork at block 19,370,000.
 *
 * ------------------------------------------------------------------------
 * WHAT IT DOES, IN ORDER
 * ------------------------------------------------------------------------
 *  1. HANDSHAKE. Runs `HookSaltMinerHandshakeTest`, which deploys the line on a
 *     fork and prints this deployment's live derivation inputs. Nothing is
 *     hardcoded: the Portal address, the splitter, and all three init code
 *     hashes come from the contract.
 *  2. MINE, in JavaScript, four salts and pick one unmined one.
 *  3. WRITE `test/fixtures/hook-salt-miner.json`.
 *  4. CROSS-CHECK. Runs `HookSaltMinerCrossCheckTest`, which puts every salt to
 *     the Portal, LAUNCHES with the good one, and refuses the four bad ones.
 *     Must be GREEN.
 *  5. DELIBERATE BREAKS. Three miners with a defect each - a too-narrow mask, a
 *     salt that is not wrapped in the caller, and a corrupted init code hash -
 *     and the cross-check must go RED for every one, at the assertion that
 *     names the drift. A cross-check that has never been shown to disagree with
 *     the Portal has not been checked against it.
 *  6. RESTORE the good fixture and re-run, so the tree is left green.
 *
 * ------------------------------------------------------------------------
 * 🔴 A RED FORK SUITE IS NOT EVIDENCE UNTIL IT IS READ
 * ------------------------------------------------------------------------
 * Cloudflare 429s and DNS failures both surface as `gas: 0` and look exactly
 * like a failing test. Step 5 needs a RED suite to succeed, which is precisely
 * the situation in which a transport failure would be mistaken for a proof. So
 * every red run is checked for `gas: 0` and for the specific assertion message
 * the break is supposed to trigger, and a red suite that does not name that
 * assertion is reported as INCONCLUSIVE rather than as a pass.
 */
import {execFileSync} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";

import {mineHookSalt, predictHookAddress, diagnose, bytesToHex, REQUIRED, ALL_MASK}
  from "./hook-salt-miner.mjs";
import {keccak256} from "./keccak256.mjs";

// 🔴 `fileURLToPath`, NOT `new URL(...).pathname`. This tree's root directory
// name contains a space and `.pathname` returns it percent-encoded, so every
// read under it fails with ENOENT.
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const FIXTURE = path.join(ROOT, "test", "fixtures", "hook-salt-miner.json");

const argv = process.argv.slice(2);
const threads = (() => {
  const i = argv.indexOf("--threads");
  return i === -1 ? null : argv[i + 1];
})();

let failures = 0;
const say = (s = "") => console.log(s);
function ok(name) {
  say(`  ok    ${name}`);
}
function bad(name, detail) {
  failures++;
  say(`  FAIL  ${name}`);
  if (detail) say(`        ${detail}`);
}

// --------------------------------------------------------------- forge --

function runForge(contract, verbosity = "-vv") {
  const args = ["test", "--match-contract", contract, verbosity];
  if (threads) args.push("--threads", threads);
  let out;
  let exit = 0;
  try {
    out = execFileSync("forge", args, {cwd: ROOT, encoding: "utf8", stdio: "pipe", maxBuffer: 1 << 28});
  } catch (e) {
    out = `${e.stdout ?? ""}${e.stderr ?? ""}`;
    exit = e.status ?? 1;
  }
  return {out, exit};
}

/**
 * Distinguish a genuine red suite from a transport failure. Returns a reason
 * string when the run is UNUSABLE, or null when its verdict can be believed.
 */
function transportSuspect(out) {
  if (/gas:\s*0\b/.test(out)) return "a test reported `gas: 0` - the fork RPC did not answer";
  if (/cf-ray/i.test(out)) return "a Cloudflare `cf-ray` header appeared in the output";
  if (/429|Too Many Requests/i.test(out)) return "the endpoint returned 429";
  if (/error sending request|dns error|failed to get chain id/i.test(out)) return "an RPC transport error";
  return null;
}

// ----------------------------------------------------- 1. the handshake --

say("1. HANDSHAKE - ask the deployed Portal for this fork's derivation inputs");
const hs = runForge("HookSaltMinerHandshakeTest");
{
  const suspect = transportSuspect(hs.out);
  if (suspect) {
    say(`\nABORT: ${suspect}`);
    say("Re-run with --threads 2. Nothing was written.");
    process.exit(2);
  }
  if (hs.exit !== 0) {
    say(hs.out.split("\n").slice(-40).join("\n"));
    say("\nABORT: the handshake suite is red. Nothing was written.");
    process.exit(2);
  }
}

const H = {};
for (const line of hs.out.split("\n")) {
  const m = line.match(/HSM:([A-Za-z.]+)=(\S+)/);
  if (m) H[m[1]] = m[2];
}
if (H.end !== "1") {
  say("ABORT: the handshake output was truncated - no HSM:end marker.");
  process.exit(2);
}
for (const k of [
  "portal", "creator", "stranger", "tokenSalt", "taxBps", "splitter", "initCodeHash",
  "wrongCaller.creator", "wrongCaller.splitter", "wrongCaller.initCodeHash",
  "wrongTax.taxBps", "wrongTax.initCodeHash",
  "wrongTokenSalt.tokenSalt", "wrongTokenSalt.splitter", "wrongTokenSalt.initCodeHash",
  // The two halves of the init code. Written into the fixture so
  // `test/HookFixtureBinding.t.sol` can re-derive `binding.initCodeHash` from
  // this tree's compiled hook with NO RPC - which is the check that was missing
  // when 87138d9 moved the hook and left this file describing the old one.
  "hookCreationCodeHash", "hookCreationCodeLen", "hookConstructorArgs",
  // The Portal's own deployment inputs. `test/HookFixtureBinding.t.sol` stands a
  // Portal up from these with no RPC and re-derives every salt in this file
  // through the tree's own `hookCreate2Salt` / `hookInitCodeHash` /
  // `predictSplitter`. Without them the offline test can only check the
  // fixture's bookkeeping, and an audit showed twice that the bookkeeping can be
  // made consistent while every mined address is dead.
  "portalArgs.poolManager", "portalArgs.positionManager", "portalArgs.stateView",
  "portalArgs.tokenImpl", "portalArgs.lockerImpl", "portalArgs.splitterImpl",
  "portalArgs.quoteAsset", "portalArgs.treasury", "portalArgs.treasuryBps",
  "portalArgs.devBuyMaxBps",
  "allMask", "required",
]) {
  if (H[k] === undefined) {
    say(`ABORT: the handshake did not print ${k}`);
    process.exit(2);
  }
}
say(`  portal        ${H.portal}`);
say(`  creator       ${H.creator}`);
say(`  tokenSalt     ${H.tokenSalt}`);
say(`  taxBps        ${H.taxBps}`);
say(`  splitter      ${H.splitter}`);
say(`  initCodeHash  ${H.initCodeHash}`);
say(`  hook code     ${H.hookCreationCodeHash}  (${H.hookCreationCodeLen} bytes)`);

// The constants the JavaScript hardcodes must be the ones the CONTRACT reports.
// This is the only place either number is checked against its source.
say("\n1b. the flag constants, read off the contract rather than off a brief");
if (Number(H.allMask) === ALL_MASK) ok(`ALL_MASK  ${H.allMask} (0x${ALL_MASK.toString(16)})`);
else bad("ALL_MASK", `contract says ${H.allMask}, miner has ${ALL_MASK}`);
if (Number(H.required) === REQUIRED) ok(`REQUIRED  ${H.required} (0x${REQUIRED.toString(16)})`);
else bad("REQUIRED", `contract says ${H.required}, miner has ${REQUIRED}`);

// -------------------------------------------------------- 2. the mining --

say("\n2. MINE, in JavaScript, against those inputs");

function mine(label, {creator, initCodeHash}, opts = {}) {
  const r = mineHookSalt({portal: H.portal, creator, initCodeHash}, opts);
  say(`  ${label.padEnd(16)} ${r.hookSalt}  ->  ${r.hook}  (${r.tries} tries, ${r.ms} ms)`);
  return r;
}

const good = mine("happy path", {creator: H.creator, initCodeHash: H.initCodeHash});
const wrongCaller = mine("wrong caller", {
  creator: H["wrongCaller.creator"],
  initCodeHash: H["wrongCaller.initCodeHash"],
});
const wrongTax = mine("wrong taxBps", {
  creator: H.creator,
  initCodeHash: H["wrongTax.initCodeHash"],
});
const wrongTokenSalt = mine("wrong tokenSalt", {
  creator: H.creator,
  initCodeHash: H["wrongTokenSalt.initCodeHash"],
});

// An unmined salt. Drawn at random and CHECKED to miss - at p = 2**-14 it
// essentially always does, but "essentially always" is not a control.
let unmined;
for (let i = 0; ; i++) {
  const cand = bytesToHex(keccak256(new TextEncoder().encode(`unmined-${i}`)));
  const p = predictHookAddress({
    portal: H.portal, creator: H.creator, hookSalt: cand, initCodeHash: H.initCodeHash,
  });
  if (!p.valid) {
    unmined = {hookSalt: cand, hook: p.hook, mask: p.mask};
    break;
  }
}
say(`  ${"unmined".padEnd(16)} ${unmined.hookSalt}  ->  ${unmined.hook}  (mask 0x${unmined.mask.toString(16)}, misses)`);

// --------------------------------------------------- 3. write the fixture --

function fixtureFor(mined) {
  return {
    _README:
      "Generated by tools/hook-salt-miner/prove-hook-salt-miner.mjs. Read by " +
      "test/fork/HookSaltMinerCrossCheck.t.sol AND by test/HookFixtureBinding.t.sol, which " +
      "stands a Portal up from binding.portalArgs with NO RPC and re-derives, through this " +
      "tree's own hookCreate2Salt / hookInitCodeHash / predictSplitter: binding.splitter, " +
      "binding.initCodeHash, mined.hook and all four negatives. Every salt below was mined in " +
      "JavaScript against the live derivation inputs the handshake pass printed. Do not " +
      "hand-edit. WHAT THAT SENTENCE MEANS EXACTLY, because its earlier form claimed more than " +
      "it could do: every field an on-chain launch depends on - portal, portalArgs, the whole " +
      "binding block, mined.hookSalt, mined.hook, and each negative's hookSalt and hook - is " +
      "recomputed offline and a hand edit to any of them goes red in `make test`. The prose " +
      "fields (_README, note, generatedAt, tries, ms) are not checked and editing one is not " +
      "caught, because nothing derives an address from them.",
    generatedAt: new Date().toISOString(),
    forkPin: 19370000,
    portal: H.portal,
    binding: {
      creator: H.creator,
      tokenSalt: H.tokenSalt,
      taxBps: Number(H.taxBps),
      splitter: H.splitter,
      initCodeHash: H.initCodeHash,
      // 🔴 THE OFFLINE BINDING. `initCodeHash` above is the number every salt in
      // this file was mined against, and until these three fields existed
      // NOTHING could check it without an RPC: `make verify` does not run fork
      // tests, so `87138d9` moved the hook, updated the pin and `DEPLOYED.md`,
      // and left this file describing a hook that no longer existed, with
      // everything anybody ran still green.
      //
      // `initCodeHash == keccak256(hookCreationCode ++ hookConstructorArgs)`,
      // and the left half is recomputable from this tree's compiled
      // `ArgusV4TaxHook`. `test/HookFixtureBinding.t.sol` does exactly that, in
      // `forge test` with no fork. The Portal itself asserted this equality in
      // the handshake before these values were printed, so the tail is the
      // Portal's own and not a second guess at its argument list.
      hookCreationCodeHash: H.hookCreationCodeHash,
      hookCreationCodeLen: Number(H.hookCreationCodeLen),
      hookConstructorArgs: H.hookConstructorArgs,
      // 🔴 THE DERIVATION ENVIRONMENT. Five of these ten enter the addresses in
      // this file - `portal` itself, `poolManager`, `splitterImpl`, `treasury`
      // and `quoteAsset` - and the other five are what a constructor needs to
      // accept before the Portal exists at all. With them the offline test
      // rebuilds this deployment; without them it can only re-hash the two
      // fields above, which an audit defeated with two shell commands.
      portalArgs: {
        poolManager: H["portalArgs.poolManager"],
        positionManager: H["portalArgs.positionManager"],
        stateView: H["portalArgs.stateView"],
        tokenImpl: H["portalArgs.tokenImpl"],
        lockerImpl: H["portalArgs.lockerImpl"],
        splitterImpl: H["portalArgs.splitterImpl"],
        quoteAsset: H["portalArgs.quoteAsset"],
        treasury: H["portalArgs.treasury"],
        treasuryBps: Number(H["portalArgs.treasuryBps"]),
        devBuyMaxBps: Number(H["portalArgs.devBuyMaxBps"]),
      },
    },
    mined: {
      hookSalt: mined.hookSalt,
      hook: mined.hook,
      tries: mined.tries ?? 0,
      ms: mined.ms ?? 0,
    },
    negatives: {
      unmined: {
        hookSalt: unmined.hookSalt,
        hook: unmined.hook,
        note: "never mined - the address it produces carries the wrong permission bits",
      },
      wrongCaller: {
        hookSalt: wrongCaller.hookSalt,
        hook: wrongCaller.hook,
        minedFor: H["wrongCaller.creator"],
        splitter: H["wrongCaller.splitter"],
        note:
          "a good salt, for a different wallet. The caller moves the hook TWICE: into the CREATE2 " +
          "salt via _hookCreate2Salt, and into the init code via _splitterSalt -> the splitter " +
          "constructor argument.",
      },
      wrongTax: {
        hookSalt: wrongTax.hookSalt,
        hook: wrongTax.hook,
        taxBps: Number(H["wrongTax.taxBps"]),
        note: "a good salt at a different taxBps. taxBps is a hook constructor argument.",
      },
      wrongTokenSalt: {
        hookSalt: wrongTokenSalt.hookSalt,
        hook: wrongTokenSalt.hook,
        tokenSalt: H["wrongTokenSalt.tokenSalt"],
        splitter: H["wrongTokenSalt.splitter"],
        note: "a good salt for a different token salt, which moves the splitter inside the init code.",
      },
    },
  };
}

function writeFixture(mined) {
  fs.writeFileSync(FIXTURE, JSON.stringify(fixtureFor(mined), null, 2) + "\n");
}

say(`\n3. WRITE ${path.relative(ROOT, FIXTURE)}`);
writeFixture(good);
ok("written");

// ---------------------------------------------------- 4. the cross-check --

say("\n4. CROSS-CHECK - every salt above, put to the Portal on a fork");
{
  const r = runForge("HookSaltMinerCrossCheckTest");
  const suspect = transportSuspect(r.out);
  if (suspect) {
    bad("cross-check", `INCONCLUSIVE: ${suspect}. Re-run with --threads 2.`);
  } else if (r.exit !== 0) {
    bad("cross-check is RED", r.out.split("\n").filter((l) => /^\[FAIL|assertion|Error:/.test(l.trim())).slice(0, 12).join("\n        "));
  } else {
    const m = r.out.match(/(\d+) tests passed/);
    ok(`the Portal agrees with the JavaScript on every input (${m ? m[1] : "?"} tests)`);
  }
}

// -------------------------------- 4b. diagnose(), against the same four salts --

say("\n4b. diagnose() - the chain reports all four failures identically, so the");
say("    explanation has to be computed off chain. Each must be named correctly.");
{
  const now = {
    portal: H.portal,
    creator: H.creator,
    tokenSalt: H.tokenSalt,
    taxBps: Number(H.taxBps),
    initCodeHash: H.initCodeHash,
  };
  const provenance = (over) => ({...now, ...over});

  const cases = [
    [
      "the good salt",
      {...now, hookSalt: good.hookSalt},
      provenance({}),
      "OK",
    ],
    [
      "no salt at all",
      {...now, hookSalt: undefined},
      provenance({}),
      "SALT_MISSING",
    ],
    [
      "a salt with no record of what it was mined for",
      {...now, hookSalt: good.hookSalt},
      null,
      "PROVENANCE_MISSING",
    ],
    [
      "mined for another wallet",
      {...now, hookSalt: wrongCaller.hookSalt},
      provenance({creator: H["wrongCaller.creator"], initCodeHash: H["wrongCaller.initCodeHash"]}),
      "CALLER_CHANGED",
    ],
    [
      "mined at another taxBps",
      {...now, hookSalt: wrongTax.hookSalt},
      provenance({taxBps: Number(H["wrongTax.taxBps"]), initCodeHash: H["wrongTax.initCodeHash"]}),
      "TAX_BPS_CHANGED",
    ],
    [
      "mined for another token salt",
      {...now, hookSalt: wrongTokenSalt.hookSalt},
      provenance({
        tokenSalt: H["wrongTokenSalt.tokenSalt"],
        initCodeHash: H["wrongTokenSalt.initCodeHash"],
      }),
      "TOKEN_SALT_CHANGED",
    ],
    [
      "mined against another Portal",
      {...now, hookSalt: good.hookSalt},
      provenance({portal: "0x000000000000000000000000000000000000dEaD"}),
      "PORTAL_CHANGED",
    ],
    [
      "the Portal's init code hash moved under a salt whose four inputs all match",
      {...now, hookSalt: good.hookSalt},
      provenance({initCodeHash: H["wrongTax.initCodeHash"]}),
      "INIT_CODE_HASH_CHANGED",
    ],
    [
      "everything matches and the salt still misses - a miner bug, not a user error",
      {...now, hookSalt: unmined.hookSalt},
      provenance({}),
      "SALT_OFF_TARGET",
    ],
  ];

  for (const [label, nowArgs, minedFor, want] of cases) {
    const got = diagnose(nowArgs, minedFor);
    if (got.code === want) ok(`${want.padEnd(24)} ${label}`);
    else bad(label, `diagnose said ${got.code}, expected ${want}`);
  }

  // The nine codes must be distinct, or the function is not a discriminator.
  const codes = new Set(cases.map(([, , , w]) => w));
  if (codes.size === cases.length) ok(`all ${codes.size} outcomes are distinct codes`);
  else bad("diagnose", "two cases share an outcome code");
}

// ------------------------------------------------ 5. the deliberate breaks --

say("\n5. DELIBERATE BREAKS - prove the cross-check can go red");
say("   Each mines with a defect a real front end could ship, and the assertion");
say("   that must catch it is named in advance.");

/**
 * @param {string} name
 * @param {() => object} makeBrokenMine  returns {hookSalt, hook}
 * @param {RegExp} mustName  the assertion message that must appear in the red run
 */
function breakAndProve(name, makeBrokenMine, mustName) {
  say(`\n  break: ${name}`);
  let broken;
  try {
    broken = makeBrokenMine();
  } catch (e) {
    bad(name, `the broken miner threw before it could be tested: ${e.message}`);
    return;
  }
  say(`         mined ${broken.hookSalt} -> ${broken.hook}`);

  // Sanity: the break must actually produce something the Portal would refuse,
  // or the "red run" would be red for some other reason.
  const truth = predictHookAddress({
    portal: H.portal, creator: H.creator, hookSalt: broken.hookSalt, initCodeHash: H.initCodeHash,
  });
  if (truth.valid && truth.hook.toLowerCase() === broken.hook.toLowerCase()) {
    bad(name, "the broken miner produced a CORRECT answer - this is not a break");
    return;
  }
  say(`         the Portal would produce ${truth.hook} (mask 0x${truth.mask.toString(16)}), not that`);

  writeFixture(broken);
  const r = runForge("HookSaltMinerCrossCheckTest");
  const suspect = transportSuspect(r.out);

  if (suspect) {
    bad(name, `INCONCLUSIVE: ${suspect} - a transport failure is indistinguishable from the red suite this break needs. Re-run with --threads 2.`);
  } else if (r.exit === 0) {
    bad(name, "the cross-check stayed GREEN with a deliberately broken miner");
  } else if (!mustName.test(r.out)) {
    bad(name, `the suite went red but not at the expected assertion (${mustName}) - it may be red for an unrelated reason`);
  } else {
    const failed = (r.out.match(/^\[FAIL/gm) ?? []).length;
    ok(`caught: ${failed} test(s) red, including the assertion that names the drift`);
  }
}

// BREAK 1 - a mask that is two bits too narrow. A too-WIDE mask would still be
// correct (it is strictly stricter), so the dangerous direction is the narrow
// one: the miner is satisfied by the low 12 bits and never looks at
// BEFORE_INITIALIZE. Mined repeatedly until the result actually misses under
// the real 14-bit mask, which it does about three times in four.
breakAndProve(
  "a 12-bit mask instead of ALL_MASK's 14",
  () => {
    for (let i = 0; i < 64; i++) {
      const r = mineHookSalt(
        {portal: H.portal, creator: H.creator, initCodeHash: H.initCodeHash},
        {allMask: (1 << 12) - 1, required: REQUIRED & ((1 << 12) - 1)},
      );
      const t = predictHookAddress({
        portal: H.portal, creator: H.creator, hookSalt: r.hookSalt, initCodeHash: H.initCodeHash,
      });
      if (!t.valid) return r;
    }
    throw new Error("64 narrow-mask mines all landed on the real target by chance");
  },
  /does not consider the JavaScript's address valid|wrong permission bits/,
);

// BREAK 2 - the raw salt used as the CREATE2 salt, without wrapping the caller.
// 🔴 THE MOST LIKELY FRONT-END MISTAKE, and the one that also undoes the
// Portal's anti-front-running property: an unwrapped salt is portable between
// wallets, so an observer could take the address out of the mempool.
breakAndProve(
  "the caller not mixed into the salt (raw hookSalt as the CREATE2 salt)",
  () =>
    mineHookSalt(
      {portal: H.portal, creator: H.creator, initCodeHash: H.initCodeHash},
      {wrapSalt: (saltBytes) => saltBytes},
    ),
  /disagree on the address|does not consider the JavaScript's address valid/,
);

// BREAK 3 - the init code hash off by one byte, which is what a miner that
// rebuilt the hook's constructor arguments itself would produce. The Portal's
// natspec at :985 warns about exactly this.
breakAndProve(
  "an init code hash wrong in one byte",
  () => {
    const b = H.initCodeHash;
    const flipped = b.slice(0, 2) + (parseInt(b[2], 16) ^ 1).toString(16) + b.slice(3);
    return mineHookSalt({portal: H.portal, creator: H.creator, initCodeHash: flipped});
  },
  /disagree on the address|does not consider the JavaScript's address valid/,
);

// ------------------------------------------------------------ 6. restore --

say("\n6. RESTORE the good fixture and re-run");
writeFixture(good);
{
  const r = runForge("HookSaltMinerCrossCheckTest");
  const suspect = transportSuspect(r.out);
  if (suspect) bad("restore", `INCONCLUSIVE: ${suspect}`);
  else if (r.exit !== 0) bad("restore", "the tree is NOT green after restoring - fix before committing");
  else ok("green again");
}

say(`\n${failures === 0 ? "PROVER PASSED" : `PROVER FAILED: ${failures} check(s)`}`);
process.exit(failures === 0 ? 0 : 1);
