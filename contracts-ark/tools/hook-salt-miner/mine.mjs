#!/usr/bin/env node
/**
 * Mine a hook salt for one launch, and check it against the Portal.
 *
 *   node tools/hook-salt-miner/mine.mjs \
 *     --rpc $ARC_RPC_URL \
 *     --portal 0x<ArgusV4HookedPortal> \
 *     --creator 0x<the wallet that will send launch()> \
 *     --token-salt 0x<32 bytes> \
 *     --tax-bps 500
 *
 * Offline, when you already have the init code hash:
 *
 *   node tools/hook-salt-miner/mine.mjs --portal 0x.. --creator 0x.. \
 *     --init-code-hash 0x.. [--start 0x..]
 *
 * 🔴 WITH `--rpc` THE RESULT IS CONFIRMED AGAINST `predictHook` ON CHAIN BEFORE
 * IT IS PRINTED. That is the whole discipline of this tool: the miner's own
 * arithmetic is never the last word. Without `--rpc` nothing confirms it, and
 * the tool says so in its output rather than letting the omission be silent.
 *
 * Exit codes: 0 mined and confirmed · 1 mined but the Portal disagrees (a bug,
 * do not use the salt) · 2 bad arguments or the RPC would not answer.
 */
import process from "node:process";

import {mineHookSalt, predictHookAddress, REQUIRED, ALL_MASK} from "./hook-salt-miner.mjs";
import {
  readMiningInputs,
  readMiningInputsQuoted,
  predictHook as rpcPredictHook,
  predictHookQuoted as rpcPredictHookQuoted,
} from "./portal-reads.mjs";

const argv = process.argv.slice(2);
function opt(name, dflt = undefined) {
  const i = argv.indexOf(name);
  if (i === -1) return dflt;
  const v = argv[i + 1];
  if (v === undefined || v.startsWith("--")) die(`${name} needs a value`);
  return v;
}
const flag = (name) => argv.includes(name);
function die(msg) {
  console.error(`error: ${msg}`);
  console.error("run with --help for usage");
  process.exit(2);
}

if (flag("--help") || argv.length === 0) {
  console.log(
    [
      "mine a hook salt for ArgusV4HookedPortal.launch() or ArgusV4Portal6.launch()",
      "",
      "  --portal 0x..          required, the ArgusV4HookedPortal address",
      "  --creator 0x..         required, the wallet that will SEND launch()",
      "",
      "  --rpc URL              read the derivation inputs from chain and confirm the result",
      "  --token-salt 0x..      required with --rpc, the token salt you will pass to launch()",
      "  --tax-bps N            required with --rpc, the tax you will pass to launch()",
      "  --quote 0x..           Portal #6 only: the quoteAsset launch() will send (Arc USDC is 0x3600...0000)",
      "",
      "  --init-code-hash 0x..  instead of --rpc, if you already have it",
      "  --start 0x..           pin the search origin, for a reproducible result",
      "  --max-tries N          default 2000000",
      "  --json                 print only a JSON object",
      "  --quiet                no progress",
      "",
      "the salt is valid for exactly one (portal, creator, tokenSalt, taxBps), and on Portal #6 one quote.",
    ].join("\n"),
  );
  process.exit(0);
}

const portal = opt("--portal") ?? die("--portal is required");
const creator = opt("--creator") ?? die("--creator is required");
const rpc = opt("--rpc");
const json = flag("--json");
const quiet = flag("--quiet") || json;
const log = (...a) => {
  if (!json) console.error(...a);
};

let initCodeHash = opt("--init-code-hash");
let splitter = null;
let tokenSalt = opt("--token-salt");
let taxBps = opt("--tax-bps");
// The sell leg. Defaults to the buy leg so a single --tax-bps keeps working for
// a symmetric launch, which is what every existing invocation means.
let sellTaxBps = opt("--sell-tax-bps");
// PORTAL #6 ONLY. Its hook's init code carries the launch's quote asset, so the
// hash is read with it and a salt mined without it is a salt for another hook.
// Absent, the three-argument reads every older hooked Portal answers.
const quote = opt("--quote");

if (rpc) {
  if (tokenSalt === undefined) die("--token-salt is required with --rpc");
  if (taxBps === undefined) die("--tax-bps is required with --rpc");
  log(`reading the derivation inputs from ${rpc}`);
  try {
    const buy = Number(taxBps);
    const sell = Number(sellTaxBps === undefined ? taxBps : sellTaxBps);
    const got =
      quote === undefined
        ? await readMiningInputs(rpc, portal, creator, tokenSalt, buy, sell)
        : await readMiningInputsQuoted(rpc, portal, creator, tokenSalt, buy, sell, quote);
    splitter = got.splitter;
    if (initCodeHash !== undefined && initCodeHash.toLowerCase() !== got.initCodeHash.toLowerCase()) {
      die(
        `--init-code-hash ${initCodeHash} disagrees with the Portal, which says ${got.initCodeHash}. ` +
          `Trust the Portal - drop the flag.`,
      );
    }
    initCodeHash = got.initCodeHash;
    log(`  splitter      ${splitter}`);
    log(`  initCodeHash  ${initCodeHash}`);
  } catch (e) {
    die(`the RPC would not answer: ${e.message}`);
  }
} else if (initCodeHash === undefined) {
  die("give either --rpc (with --token-salt and --tax-bps) or --init-code-hash");
}

log(
  `mining for 0x${REQUIRED.toString(16)} in the low 14 bits (mask 0x${ALL_MASK.toString(16)}); ` +
    `mean 16384 tries, the tail is unbounded`,
);

const result = mineHookSalt(
  {portal, creator, initCodeHash},
  {
    start: opt("--start"),
    maxTries: Number(opt("--max-tries", 2_000_000)),
    onProgress: quiet ? undefined : ({tries, ms}) => process.stderr.write(`  ${tries} tries, ${ms} ms\r`),
  },
);
if (!quiet) process.stderr.write(" ".repeat(40) + "\r");
log(`found in ${result.tries} tries, ${result.ms} ms`);

// -------------------------------------------------------- the cross-check --
let confirmed = null;
if (rpc) {
  try {
    // BOTH legs, which this call used to leave out: with no sell leg the
    // encoder threw on `BigInt(undefined)` and every run fell through to the
    // "could not confirm" warning below.
    const buy = Number(taxBps);
    const sell = Number(sellTaxBps === undefined ? taxBps : sellTaxBps);
    const p =
      quote === undefined
        ? await rpcPredictHook(rpc, portal, creator, tokenSalt, result.hookSalt, buy, sell)
        : await rpcPredictHookQuoted(rpc, portal, creator, tokenSalt, result.hookSalt, buy, sell, quote);
    confirmed = p;
    if (p.hook.toLowerCase() !== result.hook.toLowerCase()) {
      console.error(
        `\n🔴 THE PORTAL DISAGREES.\n` +
          `   this miner says   ${result.hook}\n` +
          `   predictHook says  ${p.hook}\n` +
          `   Do NOT use this salt. The derivation in this tool has drifted from the contract.`,
      );
      process.exit(1);
    }
    if (!p.valid) {
      console.error(
        `\n🔴 THE PORTAL REFUSES THE ADDRESS: mask 0x${p.mask.toString(16)}, wants 0x${REQUIRED.toString(16)}.`,
      );
      process.exit(1);
    }
    log(`confirmed by predictHook on chain: ${p.hook}, valid`);
  } catch (e) {
    console.error(`\nwarning: could not confirm against the Portal (${e.message}). The salt below is UNCHECKED.`);
  }
} else {
  log("NOT CONFIRMED - no --rpc was given, so nothing checked this against the Portal.");
}

const out = {
  portal,
  creator,
  tokenSalt: tokenSalt ?? null,
  taxBps: taxBps === undefined ? null : Number(taxBps),
  quote: quote ?? null,
  splitter,
  initCodeHash,
  hookSalt: result.hookSalt,
  hook: result.hook,
  tries: result.tries,
  ms: result.ms,
  confirmedOnChain: confirmed !== null,
};

if (json) {
  console.log(JSON.stringify(out, null, 2));
} else {
  console.log();
  console.log(`hookSalt  ${out.hookSalt}`);
  console.log(`hook      ${out.hook}`);
  console.log();
  console.log("pass hookSalt as the FOURTH argument to launch(p, meta, salt, hookSalt),");
  console.log("from this wallet, with this token salt and this taxBps. It is valid for no other.");
}
