#!/usr/bin/env node
/**
 * Full picture of an LP position right now: underlying token amounts the
 * liquidity would burn to (simulated decreaseLiquidity of the full liquidity),
 * plus collectable fees (simulated collect). Pure read; nothing broadcast.
 *
 *   node tools/lp-position.mjs 0xOWNER POSITION_ID POOL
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

const [owner, positionId, poolAddr] = process.argv.slice(2);
if (!/^0x[0-9a-fA-F]{40}$/.test(owner ?? "") || !/^\d+$/.test(positionId ?? "") || !/^0x[0-9a-fA-F]{40}$/.test(poolAddr ?? "")) {
  console.error("usage: node tools/lp-position.mjs 0xOWNER POSITION_ID POOL");
  process.exit(1);
}

function cast(args, label) {
  const res = spawnSync("cast", args, {encoding: "utf8", stdio: ["ignore", "pipe", "pipe"]});
  if (res.error) throw new Error(`${label}: could not run cast: ${redactKeys(String(res.error.message))}`);
  return res;
}
const pad32 = (v) => BigInt(v).toString(16).padStart(64, "0");
const word = (h, i) => BigInt("0x" + String(h).slice(2).slice(i * 64, (i + 1) * 64));
const tok = (raw18) => (Number(raw18) / 1e18).toLocaleString("en-US", {maximumFractionDigits: 0});
const usd = (raw6) => (Number(raw6) / 1e6).toFixed(2);

async function main() {
  const posSel = cast(["sig", "positions(uint256)"], "sig").stdout.trim();
  const pos = await rpc("eth_call", [{to: NPM, data: posSel + pad32(positionId)}, "latest"]);
  const liquidity = word(pos, 7);

  // What the full liquidity would burn to right now: simulated decrease of ALL of it.
  const decSel = cast(
    ["calldata", "decreaseLiquidity((uint256,uint128,uint256,uint256,uint256))(uint256,uint256)",
     `(${positionId},${liquidity},0,0,${Math.floor(Date.now() / 1000) + 600})`],
    "decrease calldata"
  ).stdout.trim();
  const dec = await rpc("eth_call", [{from: owner, to: NPM, data: decSel}, "latest"]);
  const under0 = word(dec, 0);
  const under1 = word(dec, 1);

  // Collectable fees on top.
  const colSel = cast(
    ["calldata", "collect((uint256,address,uint128,uint128))(uint256,uint256)",
     `(${positionId},${owner},${MAX128},${MAX128})`],
    "collect calldata"
  ).stdout.trim();
  const col = await rpc("eth_call", [{from: owner, to: NPM, data: colSel}, "latest"]);
  const fees0 = word(col, 0);
  const fees1 = word(col, 1);

  // Spot and depth.
  const slot0 = await rpc("eth_call", [{to: poolAddr, data: "0x3850c7bd"}, "latest"]);
  const tickRaw = BigInt("0x" + slot0.slice(2).slice(64, 128));
  const tick = tickRaw > 2n ** 255n ? tickRaw - 2n ** 256n : tickRaw;
  const price = 1e12 / Math.pow(1.0001, Number(tick));
  const poolUsdc = await rpc("eth_call", [{to: "0x3600000000000000000000000000000000000000", data: "0x70a08231" + poolAddr.slice(2).padStart(64, "0")}, "latest"]);
  const poolTok = await rpc("eth_call", [{to: "0xece5ca8bf9220718e5727754026757512212cb3c", data: "0x70a08231" + poolAddr.slice(2).padStart(64, "0")}, "latest"]);

  console.log("");
  console.log(`  spot $${price.toExponential(4)}  (FDV $${Math.round(price * 1e9).toLocaleString("en-US")})   tick ${tick}`);
  console.log(`  pool depth: $${(Number(BigInt(poolUsdc) / 10n ** 6n)).toLocaleString("en-US")} USDC + ${(Number(BigInt(poolTok) / 10n ** 18n)).toLocaleString("en-US")} ARGUS`);
  console.log("");
  console.log(`  position #${positionId}   liquidity ${liquidity}`);
  console.log(`  underlying now: $${usd(under0)} USDC + ${tok(under1)} ARGUS`);
  console.log(`  fees claimable: $${usd(fees0)} USDC + ${tok(fees1)} ARGUS`);
  const totalUsd = Number(under0) / 1e6 + (Number(under1) / 1e18) * price;
  const feesUsd = Number(fees0) / 1e6 + (Number(fees1) / 1e18) * price;
  console.log(`  position value ≈ $${totalUsd.toFixed(2)}   fees value ≈ $${feesUsd.toFixed(2)}`);
  console.log("");
}

main().catch((e) => {
  console.error("\n" + redactKeys(String(e.message ?? e)));
  process.exitCode = 1;
});
