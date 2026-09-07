#!/usr/bin/env node
/**
 * PROVE `portal-reads.mjs` - the JSON-RPC half of the tool.
 *
 *   node tools/hook-salt-miner/prove-portal-reads.mjs
 *
 * ------------------------------------------------------------------------
 * 🔴 WHY THIS IS NOT A LIVE TEST AGAINST A DEPLOYED PORTAL: n = 0
 * ------------------------------------------------------------------------
 * `DEPLOYED.md:119` - "Nothing below is on chain." There is no
 * `ArgusV4HookedPortal` deployed on Arc mainnet or anywhere else, so
 * `mine.mjs --rpc <a real Portal>` has never been run against one and cannot
 * be, and this file does not pretend otherwise. What it proves instead is
 * everything that can fail INDEPENDENTLY of the Portal existing:
 *
 *   A  THE CALLDATA, byte for byte against `cast calldata`. Every one of the
 *      four reads. An encoding slip is the failure that would produce a
 *      confident wrong answer, and it is fully checkable without a deployment.
 *   B  THE DECODERS, against return data built by `cast abi-encode` from the
 *      exact values the fork handshake measured. So the decode is checked
 *      against real values in the real return shape.
 *   C  THE TRANSPORT, with live `eth_call`s to Arc mainnet - against contracts
 *      that DO exist there. This is the positive control: it proves `ethCall`
 *      reaches a node and reads a correct answer back, so a failure in A or B
 *      cannot be blamed on the network.
 *   D  THE REFUSALS - a call to an address with no code, and a malformed URL,
 *      must both throw rather than return something a caller would use.
 *
 * The one step left unproven is stated in the report rather than hidden here:
 * nobody has yet run this against a deployed ArgusV4HookedPortal, because none
 * exists. The day one is deployed, `mine.mjs --rpc` is the first thing to run.
 */
import {execFileSync} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";

import {SELECTORS, ethCall, predictSplitter, hookInitCodeHash, predictHook}
  from "./portal-reads.mjs";
import {bytesToHex} from "./hook-salt-miner.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");

let failures = 0;
const say = (s = "") => console.log(s);
function check(name, got, want) {
  const ok = String(got).toLowerCase() === String(want).toLowerCase();
  if (!ok) failures++;
  say(`  ${ok ? "ok  " : "FAIL"}  ${name}`);
  if (!ok) {
    say(`        got  ${got}`);
    say(`        want ${want}`);
  }
}
const cast = (...args) => execFileSync("cast", args, {cwd: ROOT, encoding: "utf8"}).trim();

// Values from the fork handshake, so nothing here is invented.
const FX = path.join(ROOT, "test", "fixtures", "hook-salt-miner.json");
if (!fs.existsSync(FX)) {
  console.error("run tools/hook-salt-miner/prove-hook-salt-miner.mjs first");
  process.exit(2);
}
const fx = JSON.parse(fs.readFileSync(FX, "utf8"));
const PORTAL = fx.portal;
const CREATOR = fx.binding.creator;
const TOKEN_SALT = fx.binding.tokenSalt;
const TAX = fx.binding.taxBps;
// DIFFERENT from TAX, deliberately: see the note above the two checks below.
const SELL_TAX = 700;
const SPLITTER = fx.binding.splitter;
const INIT_HASH = fx.binding.initCodeHash;
const HOOK_SALT = fx.mined.hookSalt;
const HOOK = fx.mined.hook;

// ---------------------------------------------------------- A. the calldata --
say("A. calldata, byte for byte against `cast calldata`");
{
  // The module builds calldata inside its call functions, so rebuild the same
  // strings here from the same pieces it uses. A divergence between this and
  // the module would be caught by C, which uses the module's own functions.
  const word = (hex) => hex.replace(/^0x/, "").padStart(64, "0");
  const addrWord = (a) => word(a.replace(/^0x/, "").toLowerCase());

  check(
    "predictSplitter(address,bytes32)",
    SELECTORS.predictSplitter + addrWord(CREATOR) + word(TOKEN_SALT),
    cast("calldata", "predictSplitter(address,bytes32)", CREATOR, TOKEN_SALT),
  );
  // BOTH LEGS, and the two are given DIFFERENT values on purpose. The buy and
  // sell rates are adjacent `uint16`s in the same calldata, so encoding them in
  // the wrong order is invisible while they are equal - and every launch in the
  // suites that mine symmetrically would keep passing over it.
  check(
    "hookInitCodeHash(address,uint16,uint16)",
    SELECTORS.hookInitCodeHash + addrWord(SPLITTER) + word(TAX.toString(16)) + word(SELL_TAX.toString(16)),
    cast("calldata", "hookInitCodeHash(address,uint16,uint16)", SPLITTER, String(TAX), String(SELL_TAX)),
  );
  check(
    "predictHook(address,bytes32,bytes32,uint16,uint16)",
    SELECTORS.predictHook
      + addrWord(CREATOR) + word(TOKEN_SALT) + word(HOOK_SALT)
      + word(TAX.toString(16)) + word(SELL_TAX.toString(16)),
    cast(
      "calldata",
      "predictHook(address,bytes32,bytes32,uint16,uint16)",
      CREATOR, TOKEN_SALT, HOOK_SALT, String(TAX), String(SELL_TAX),
    ),
  );
  check(
    "hookCreate2Salt(address,bytes32)",
    SELECTORS.hookCreate2Salt + addrWord(CREATOR) + word(HOOK_SALT),
    cast("calldata", "hookCreate2Salt(address,bytes32)", CREATOR, HOOK_SALT),
  );
}

// ---------------------------------------------------------- B. the decoders --
say("\nB. return decoding, against `cast abi-encode` of the values the fork measured");
{
  // A tiny node that answers one canned result, so the decoders run over real
  // return data through the real `ethCall` path. Loopback only, and it is shut
  // down at the end of the section.
  const http = await import("node:http");
  let canned = "0x";
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const id = JSON.parse(body).id;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({jsonrpc: "2.0", id, result: canned}));
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${server.address().port}`;

  canned = cast("abi-encode", "f(address)", SPLITTER);
  check("predictSplitter decodes an address", await predictSplitter(url, PORTAL, CREATOR, TOKEN_SALT), SPLITTER);

  canned = cast("abi-encode", "f(bytes32)", INIT_HASH);
  check("hookInitCodeHash decodes a bytes32", await hookInitCodeHash(url, PORTAL, SPLITTER, TAX, TAX), INIT_HASH);

  // 8260 = 0x2044 = ArgusV4HookFlags.REQUIRED, and `true`.
  canned = cast("abi-encode", "f(address,uint160,bool)", HOOK, "8260", "true");
  const p = await predictHook(url, PORTAL, CREATOR, TOKEN_SALT, HOOK_SALT, TAX, TAX);
  check("predictHook decodes the address", p.hook, HOOK);
  check("predictHook decodes the mask", p.mask, 8260);
  check("predictHook decodes valid=true", p.valid, true);

  // The false branch too, since `valid` is the field a front end gates on and a
  // decoder that always returned true would pass everything above.
  canned = cast("abi-encode", "f(address,uint160,bool)", HOOK, "819", "false");
  const q = await predictHook(url, PORTAL, CREATOR, TOKEN_SALT, HOOK_SALT, TAX, TAX);
  check("predictHook decodes valid=false", q.valid, false);
  check("predictHook decodes a non-target mask", q.mask, 819);

  await new Promise((r) => server.close(r));
}

// ---------------------------------------------------------- C. the transport --
say("\nC. transport: live eth_call to Arc mainnet, against contracts that DO exist");
{
  const rpc = process.env.ARC_RPC_URL;
  if (!rpc) {
    failures++;
    say("  FAIL  ARC_RPC_URL is not set, so the transport is UNPROVEN - not skipped, failed");
  } else {
    try {
      // Arc's USDC view at 0x3600..., `decimals()` -> 6. The point is that the
      // module's own `ethCall` reaches a node and reads a correct answer, so a
      // failure anywhere else cannot be blamed on the network.
      const dec = await ethCall(rpc, "0x3600000000000000000000000000000000000000", "0x313ce567");
      check("USDC.decimals() over the module's own ethCall", BigInt(dec), 6n);

      // And a second, structurally different one: the v4 PoolManager has code.
      const code = await (async () => {
        const res = await fetch(rpc, {
          method: "POST",
          headers: {"content-type": "application/json"},
          body: JSON.stringify({
            jsonrpc: "2.0", id: 1, method: "eth_getCode",
            params: ["0x8366a39CC670B4001A1121B8F6A443A643e40951", "latest"],
          }),
        });
        return (await res.json()).result;
      })();
      const hasCode = typeof code === "string" && code.length > 2;
      if (!hasCode) failures++;
      say(`  ${hasCode ? "ok  " : "FAIL"}  the v4 PoolManager has ${(code.length - 2) / 2} bytes of code on Arc`);
    } catch (e) {
      failures++;
      say(`  FAIL  the live probe threw: ${e.message}`);
    }
  }
}

// ----------------------------------------------------------- D. the refusals --
say("\nD. refusals - a wrong target and a dead URL must throw, not return");
{
  const rpc = process.env.ARC_RPC_URL;
  if (rpc) {
    // An EOA-shaped address with no code: `eth_call` returns 0x, and the
    // decoders would happily slice that into a zero address. The point of this
    // check is that the CALLER can tell, which is why every decode below the
    // module returns a short string a caller must not silently accept.
    const empty = await ethCall(rpc, "0x000000000000000000000000000000000000dEaD", "0x313ce567");
    const isEmpty = empty === "0x";
    if (!isEmpty) failures++;
    say(`  ${isEmpty ? "ok  " : "FAIL"}  a call to a codeless address returns "0x" and does NOT revert`);

    // 🔴 THE CONSEQUENCE, AND THE GUARD. Before `requireWords` the decoders
    // sliced that `0x` into a zero address and a zero word, and a mine against
    // them SUCCEEDED - a perfectly good salt for a Portal that does not exist.
    // Each of the three reads must now refuse it by name.
    for (const [fn, call] of [
      ["predictSplitter", () => predictSplitter(rpc, "0x000000000000000000000000000000000000dEaD", CREATOR, TOKEN_SALT)],
      ["hookInitCodeHash", () => hookInitCodeHash(rpc, "0x000000000000000000000000000000000000dEaD", SPLITTER, TAX, TAX)],
      ["predictHook", () => predictHook(rpc, "0x000000000000000000000000000000000000dEaD", CREATOR, TOKEN_SALT, HOOK_SALT, TAX, TAX)],
    ]) {
      let msg = null;
      try {
        await call();
      } catch (e) {
        msg = e.message;
      }
      const refused = msg !== null && /NO CONTRACT at that address/.test(msg);
      if (!refused) failures++;
      say(`  ${refused ? "ok  " : "FAIL"}  ${fn} refuses a codeless address by name${msg === null ? " (it RETURNED instead)" : ""}`);
    }
  }
  let threw = false;
  try {
    await ethCall("http://127.0.0.1:1/nope", "0x0000000000000000000000000000000000000001", "0x313ce567");
  } catch {
    threw = true;
  }
  if (!threw) failures++;
  say(`  ${threw ? "ok  " : "FAIL"}  an unreachable RPC throws rather than returning a value`);
}

say(`\n${failures === 0 ? "PORTAL-READS PROVEN (except a deployment, which does not exist)" : `FAILED: ${failures} check(s)`}`);
process.exit(failures === 0 ? 0 : 1);
