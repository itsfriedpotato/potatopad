#!/usr/bin/env node
/**
 * THE LIVE POPULATION, AT ONE BLOCK, WITH ITS PROVENANCE.
 *
 *   ARC_RPC_URL=… node tools/remediate-live-tooling/measure-live.mjs [--at-block N]
 *
 * Read-only. No key, no broadcast, no state file.
 *
 * WHY THIS EXISTS RATHER THAN A KEEPER FLAG: the keeper answers "what should be
 * cranked", and every count in a report about it - pads, launches, widths, tax
 * ceilings - is a side effect of that. This asks the counting question directly
 * and prints, for every number, the height it was taken at and how it was
 * obtained. `outputs/LIVE_TOOLING_FIXES_2026-09-08.md` published counts (21
 * launches, six never cranked, 8 of 19 zero-tracker) that an independent audit
 * then measured differently (22, seven, 9 of 20) - not because either was wrong
 * when written, but because this is a live launchpad and neither number carried
 * a block it belonged to.
 *
 * 🔴 THE PAD SET IS A DEPLOYER NONCE WALK, NOT THE SEED FILE. The seed lists
 * six; the seventh (the pad with almost every launch) is only reachable by
 * walking `0x7d613c…6beE4`'s nonces, and reading the seed alone is how a census
 * came to be one pad short. The walk is the measurement; the seed is a cache.
 */
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";

import {SEL, ZERO, addrWord, contractAddress, decodeString, encAddr, encUint, word}
  from "../keeper/lib/abi.mjs";
import {padKind, padLaunchWidth} from "../keeper/lib/discover.mjs";
import {shape} from "../keeper/lib/lines.mjs";
import {Rpc} from "../keeper/lib/rpc.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const SEED = JSON.parse(fs.readFileSync(path.join(ROOT, "tools", "keeper", "pads.json"), "utf8"));

const argv = process.argv.slice(2);
const at = (() => {
  const i = argv.indexOf("--at-block");
  return i === -1 ? null : argv[i + 1];
})();

const url = process.env.ARC_RPC_URL;
if (!url) {
  console.error("ARC_RPC_URL is not set. See contracts-ark/.env.example.");
  process.exit(2);
}

const say = (s = "") => console.log(s);

// Selectors this file needs that `abi.mjs` does not carry.
const SEL_MAX_TAX = "0x2c597de9"; // MAX_TAX_BPS()
const SEL_STRUCT_WORDS = "0x0729d77d"; // LAUNCH_STRUCT_WORDS()

const main = async () => {
  const probe = new Rpc(url);
  const head = await probe.headBlockNumber();
  const pin = at === null ? head : BigInt(at);
  const rpc = new Rpc(url, {blockTag: pin});

  say(`ENDPOINT   ${rpc.safeUrl}`);
  say(`CHAIN HEAD ${head}`);
  say(`READ AT    ${pin}${pin === head ? "  (the head at start; the chain moves under a long run)" : `  (pinned, ${head - pin} blocks behind head)`}`);
  say();

  // ------------------------------------------------------------ archive --
  // 🔴 A PINNED RUN IS WORTHLESS IF THE ENDPOINT SILENTLY SERVES `latest`.
  // Two reads of the same slot at two heights must DISAGREE somewhere, or this
  // whole file is measuring the head under a different name. The bond pad's
  // `tokenCount()` is the cheapest such witness on this chain.
  const BOND = "0xa36c443a797771df82533b8b4a86f0affd970862";
  const WITNESS = 19_700_000n; // after the bond pad exists; empty returndata below it
  const old = new Rpc(url, {blockTag: WITNESS});
  const a = await rpc.call(BOND, SEL.tokenCount);
  const b = await old.call(BOND, SEL.tokenCount);
  // A short return is NOT a zero. Below the pad's deployment height `eth_call`
  // answers `0x`, which `BigInt` would refuse and a careless read would call 0.
  const num = (r) => (r.ok && r.ret.length >= 66 ? word(r.ret, 0) : null);
  const aN = num(a);
  const bN = num(b);
  say("ARCHIVE CONTROL - does this endpoint actually serve historical state?");
  say(`  tokenCount() on ${BOND}`);
  say(`    at ${pin}        ${aN}`);
  say(`    at ${WITNESS}         ${bN}`);
  if (aN === null || bN === null) {
    say("  *** COULD NOT MEASURE: one of the two reads did not answer. Everything below is at `latest`-or-unknown.");
  } else if (aN === bN) {
    say("  *** THE TWO HEIGHTS AGREE. That is either a genuinely static count or an endpoint");
    say("      ignoring the block tag. Treat every pinned number below as UNPROVEN.");
  } else {
    say("  the two heights disagree, so the block tag is honoured and the pin is real.");
  }
  say();

  // --------------------------------------------------------- population --
  const deployer = SEED.deployers[0];
  const nonce = await rpc.nonce(deployer);
  say(`POPULATION - deployer ${deployer}, nonce ${nonce} at block ${pin}`);
  say("  every CREATE address for nonces 0..nonce-1, kept if it answers tokenCount()");

  const pads = [];
  for (let i = 0; i < nonce; i++) {
    // The walk is ~400 addresses at the endpoint's measured 5 req/s, so it
    // prints where it is. A silent instrument that takes ten minutes is
    // indistinguishable from a hung one.
    if (i % 50 === 0) process.stderr.write(`    nonce ${i}/${nonce}, ${pads.length} pads so far\n`);
    const addr = contractAddress(deployer, i);
    const k = await padKind(rpc, addr);
    // 🔴 `not-a-pad` IS A STRING AND EVERY STRING IS TRUTHY. The first version of
    // this loop tested `if (!k.kind) continue`, which is never true - `padKind`
    // returns `{kind: "not-a-pad"}` for a refusal, not a null - so the walk
    // counted 150 "pads" in its first 150 nonces. Caught by the progress line,
    // which is the only reason this file has one.
    if (!k.kind || k.kind === "not-a-pad") continue;
    const w = await padLaunchWidth(rpc, addr);
    const tc = await rpc.call(addr, SEL.tokenCount);
    const code = await rpc.code(addr);
    const mt = await rpc.call(addr, SEL_MAX_TAX);
    const sw = await rpc.call(addr, SEL_STRUCT_WORDS);
    pads.push({
      addr,
      nonce: i,
      kind: k.kind,
      width: w.ok ? w.words : null,
      tokenCount: num(tc) === null ? null : Number(num(tc)),
      codeLen: (code.length - 2) / 2,
      maxTaxBps: num(mt) === null ? null : Number(num(mt)),
      structWords: num(sw) === null ? null : Number(num(sw)),
    });
  }

  say();
  say("  pad                                         nonce  kind       width  tokens  codeLen  MAX_TAX_BPS  LAUNCH_STRUCT_WORDS");
  let total = 0;
  for (const p of pads) {
    total += p.tokenCount ?? 0;
    say(
      `  ${p.addr}  ${String(p.nonce).padStart(5)}  ${p.kind.padEnd(9)}  ${String(p.width).padStart(5)}  ` +
      `${String(p.tokenCount).padStart(6)}  ${String(p.codeLen).padStart(7)}  ${String(p.maxTaxBps ?? "revert").padStart(11)}  ` +
      `${String(p.structWords ?? "revert").padStart(19)}`
    );
  }
  say(`  PADS ${pads.length}   LAUNCHES ${total}`);
  say();

  // Seed coverage, so "the seed is a cache" is a measurement and not a slogan.
  const seeded = new Set(SEED.pads.map((s) => s.toLowerCase()));
  const missing = pads.filter((p) => !seeded.has(p.addr.toLowerCase()));
  say(`  in tools/keeper/pads.json: ${pads.length - missing.length} of ${pads.length}`);
  for (const m of missing) say(`  NOT SEEDED: ${m.addr} (nonce ${m.nonce}, ${m.tokenCount} launches)`);
  say();

  // ------------------------------------------------------------ decode --
  // Every launch, decoded at its own pad's width, with the two quantities the
  // decode bound checks: the tax legs and the hook's permission bits.
  say("LAUNCHES, decoded at each pad's own width");
  const rows = [];
  for (const p of pads) {
    if (!p.tokenCount) continue;
    const S = shape(p.kind, p.width);
    for (let i = 0; i < p.tokenCount; i++) {
      const g = await rpc.call(p.addr, SEL.getTokens + encUint(i) + encUint(1));
      if (!g.ok || g.ret.length < 2 + 64 * 3) continue;
      const token = addrWord(g.ret, 2);
      const r = await rpc.call(p.addr, SEL.launches + encAddr(token));
      if (!r.ok) continue;
      const sym = await rpc.call(token, SEL.symbol);
      const row = {
        pad: p.addr,
        token,
        symbol: sym.ok ? decodeString(sym.ret) : "?",
        kind: p.kind,
        width: (r.ret.length - 2) / 64,
      };
      if (S.hookWord !== null) {
        const h = addrWord(r.ret, S.hookWord);
        row.hook = h === ZERO ? null : h;
        row.hookBits = h === ZERO ? null : "0x" + (BigInt(h) & 0x3fffn).toString(16).padStart(4, "0");
      }
      if (S.buyTaxWord !== null) row.buy = word(r.ret, S.buyTaxWord);
      if (S.sellTaxWord !== null) row.sell = word(r.ret, S.sellTaxWord);
      rows.push(row);
    }
  }
  const hooked = rows.filter((r) => r.kind === "v4hooked");
  const bits = new Map();
  for (const r of hooked) bits.set(r.hookBits, (bits.get(r.hookBits) ?? 0) + 1);
  say(`  ${rows.length} launches read`);
  say(`  hooked launches ${hooked.length}; their hook low-14-bit values: ${[...bits].map(([k, v]) => `${k} x${v}`).join(", ")}`);
  const overTax = hooked.filter((r) => r.buy > 1000n || r.sell > 1000n);
  say(`  hooked launches with a tax leg over MAX_TAX_BPS (1000): ${overTax.length}`);
  say();
  say("  pad          symbol      width  hook bits  buy  sell");
  for (const r of rows) {
    say(
      `  ${r.pad.slice(0, 10)}   ${(r.symbol ?? "?").padEnd(10)}  ${String(r.width).padStart(5)}  ` +
      `${String(r.hookBits ?? "-").padStart(9)}  ${String(r.buy ?? "-").padStart(4)} ${String(r.sell ?? "-").padStart(5)}`
    );
  }
  say();
  say(`RPC ${rpc.calls + probe.calls + old.calls} calls, ${rpc.rateLimited + old.rateLimited} rate-limited, ` +
      `${rpc.transportFailures + old.transportFailures} transport failures`);
};

main().catch((e) => {
  console.error(`*** COULD NOT MEASURE: ${e.message}`);
  process.exit(1);
});
