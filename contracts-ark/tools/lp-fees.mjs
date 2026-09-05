#!/usr/bin/env node
/**
 * What could this LP position collect right now? Simulated collect() from the
 * owner via eth_call, plus the positions() owed counters. Pure read: nothing
 * is broadcast. This is the honest way to read v3 fees — the amounts the pool
 * would actually pay out, not an off-chain estimate.
 *
 *   node tools/lp-fees.mjs 0xOWNER POSITION_ID
 */
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {spawnSync} from "node:child_process";

import {rpc, setRpc, redactKeys} from "./supply-buy.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DOTENV = path.resolve(HERE, "..", ".env");
const NPM = "0x39654A85A4C05127f5Fd6ED22CAeC077A0fB1377";
const MAX128 = "340282366920938463463374607431768211455";

for (const line of fs.existsSync(DOTENV) ? fs.readFileSync(DOTENV, "utf8").split(/\r?\n/) : []) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
  if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}
if (process.env.ARC_RPC_URL) setRpc(process.env.ARC_RPC_URL);

const [owner, positionId] = process.argv.slice(2);
if (!/^0x[0-9a-fA-F]{40}$/.test(owner ?? "") || !/^\d+$/.test(positionId ?? "")) {
  console.error("usage: node tools/lp-fees.mjs 0xOWNER POSITION_ID");
  process.exit(1);
}

function cast(args, label) {
  const res = spawnSync("cast", args, {encoding: "utf8", stdio: ["ignore", "pipe", "pipe"]});
  if (res.error) throw new Error(`${label}: could not run cast: ${redactKeys(String(res.error.message))}`);
  return res;
}

const pad32 = (v) => BigInt(v).toString(16).padStart(64, "0");
const word = (h, i) => BigInt("0x" + String(h).slice(2).slice(i * 64, (i + 1) * 64));

async function main() {
  const posSel = cast(["sig", "positions(uint256)"], "sig").stdout.trim();
  const pos = await rpc("eth_call", [{to: NPM, data: posSel + pad32(positionId)}, "latest"]);
  const liquidity = word(pos, 7);
  const owed0 = word(pos, 10);
  const owed1 = word(pos, 11);

  // collect() with max128 returns (amount0, amount1): owed + all pending fees.
  // Simulated from the owner; eth_call executes it and gives the exact payout.
  const collectSel = cast(
    ["calldata", "collect((uint256,address,uint128,uint128))(uint256,uint256)",
     `(${positionId},${owner},${MAX128},${MAX128})`],
    "collect calldata"
  ).stdout.trim();
  const ret = await rpc("eth_call", [{from: owner, to: NPM, data: collectSel}, "latest"]);
  const fees0 = word(ret, 0);
  const fees1 = word(ret, 1);

  const usd = (raw6) => (Number(raw6) / 1e6).toFixed(6);
  const tok = (raw18) => (Number(raw18) / 1e18).toLocaleString("en-US", {maximumFractionDigits: 2});
  console.log("");
  console.log(`  position #${positionId}   liquidity ${liquidity}`);
  console.log(`  owed (already realized):  $${usd(owed0)} USDC   ${tok(owed1)} ARGUS`);
  console.log(`  collectable now (owed + fees):`);
  console.log(`    $${usd(fees0)} USDC`);
  console.log(`    ${tok(fees1)} ARGUS`);
  console.log("");
}

main().catch((e) => {
  console.error("\n" + redactKeys(String(e.message ?? e)));
  process.exitCode = 1;
});
