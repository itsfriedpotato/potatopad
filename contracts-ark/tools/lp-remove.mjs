#!/usr/bin/env node
/**
 * The second half of the LP guide (§11): remove ALL of a position's liquidity,
 * collect to the owning wallet, measure what actually returns, and zero the
 * approvals afterwards. The guide's required completion of the LP test.
 *
 *   node tools/lp-remove.mjs --wallet c --position 6993            # estimate only
 *   node tools/lp-remove.mjs --wallet c --position 6993 --execute  # remove + collect
 *
 * Rehearsal minimums are zero BY THE GUIDE'S OWN RULE (§11: the composition
 * may have changed; the point is the round trip, not the price). Never reuse
 * zero minimums for a substantial withdrawal.
 *
 * The ARGUS leg is skimmed ~1% on the way out of the pool (the buy-side skim
 * hits any transfer OUT of the main pool, including a collect). That is the
 * token working as launched, and measuring it is part of the test: balances
 * are read before and after and the deltas printed.
 *
 * The wallet's key is read from the fleet file and reaches cast in argv, the
 * same trade the rest of this tooling makes. Never printed. Estimate-first:
 * without --execute this moves nothing.
 */

import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {spawnSync} from "node:child_process";

import {CHAIN_ID, USDC_SCALE, rpc, setRpc, getRpc, redactKeys, fmtUsd6} from "./supply-buy.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const FLEET = path.resolve(ROOT, ".wallet-fleet.json");
const DOTENV = path.resolve(ROOT, ".env");

const NPM = "0x39654A85A4C05127f5Fd6ED22CAeC077A0fB1377";
const USDC = "0x3600000000000000000000000000000000000000";
const DECREASE_SIG = "decreaseLiquidity((uint256,uint128,uint256,uint256,uint256))(uint256,uint256)";
const COLLECT_SIG = "collect((uint256,address,uint128,uint128))(uint256,uint256)";
const MAX128 = "340282366920938463463374607431768211455";

function loadDotEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

function cast(args, label) {
  const res = spawnSync("cast", args, {encoding: "utf8", stdio: ["ignore", "pipe", "pipe"]});
  if (res.error) throw new Error(`${label}: could not run cast: ${redactKeys(String(res.error.message))}`);
  return res;
}

async function main() {
  const args = process.argv.slice(2);
  const flag = (n, d) => {
    const i = args.indexOf(n);
    if (i < 0) return d;
    const v = args[i + 1];
    return v && !v.startsWith("--") ? v : null;
  };
  const has = (n) => args.includes(n);

  const walletArg = flag("--wallet", null);
  const tokenId = flag("--position", null);
  const tokenAddr = flag("--token", "0xece5ca8bf9220718e5727754026757512212cb3c");
  const execute = has("--execute");
  if (!walletArg || !tokenId || !/^\d+$/.test(tokenId)) {
    console.error("usage: node tools/lp-remove.mjs --wallet <label|0x..> --position TOKEN_ID [--token 0x..] [--execute]");
    process.exit(1);
  }

  loadDotEnv(DOTENV);
  if (process.env.ARC_RPC_URL) setRpc(process.env.ARC_RPC_URL);

  const fleet = JSON.parse(fs.readFileSync(path.resolve(flag("--file", FLEET)), "utf8"));
  const resolved = /^[a-z]$/.test(walletArg)
    ? fleet.wallets[walletArg.charCodeAt(0) - 97]?.address ?? null
    : walletArg;
  const w = fleet.wallets.find((x) => x.label === resolved || x.address === String(resolved ?? "").toLowerCase());
  if (!w) throw new Error(`${walletArg} is not in ${FLEET}`);

  const chainId = Number(BigInt(await rpc("eth_chainId", [])));
  if (chainId !== CHAIN_ID) throw new Error(`RPC ${getRpc()} is chain ${chainId}, not Arc mainnet ${CHAIN_ID}`);

  const L = console.log;
  const pad32 = (v) => BigInt(v).toString(16).padStart(64, "0");
  const word = (h, i) => "0x" + String(h).slice(2).slice(i * 64, (i + 1) * 64);

  // positions() raw: liquidity word 7, tokensOwed0 word 10, tokensOwed1 word 11.
  const posSel = cast(["sig", "positions(uint256)"], "sig").stdout.trim();
  const pos = await rpc("eth_call", [{to: NPM, data: posSel + pad32(tokenId)}, "latest"]);
  const liquidity = BigInt(word(pos, 7));
  const owed0 = BigInt(word(pos, 10));
  const owed1 = BigInt(word(pos, 11));
  const ownerSel = cast(["sig", "ownerOf(uint256)"], "sig").stdout.trim();
  const owner = "0x" + String(await rpc("eth_call", [{to: NPM, data: ownerSel + pad32(tokenId)}, "latest"])).slice(-40);
  L("");
  L(`  LP REMOVE   position #${tokenId}   owner ${owner}`);
  if (owner.toLowerCase() !== w.address) throw new Error(`position #${tokenId} is owned by ${owner}, not ${w.label} ${w.address}`);
  L(`  liquidity ${liquidity}   owed now ${owed0} / ${owed1}`);
  if (liquidity === 0n && owed0 === 0n && owed1 === 0n) {
    L(`  position is already empty. Nothing to do.`);
    return;
  }

  const balSel = "0x70a08231";
  const balOf = async (token, a) =>
    BigInt(await rpc("eth_call", [{to: token, data: balSel + a.slice(2).padStart(64, "0")}, "latest"]));
  const tokBefore = await balOf(tokenAddr, w.address);
  const usdcBefore = BigInt(await rpc("eth_getBalance", [w.address, "latest"])) / USDC_SCALE;
  L(`  before: ${fmtUsd6(usdcBefore)} USDC, ${(Number(tokBefore) / 1e18).toLocaleString("en-US")} ARGUS`);

  const deadline = Math.floor(Date.now() / 1000) + 600;
  const decreaseParams = `(${tokenId},${liquidity},0,0,${deadline})`;
  const collectParams = `(${tokenId},${w.address},${MAX128},${MAX128})`;

  // The estimate gates, in the order they will run. An estimate executes the
  // call, so a revert here means the real one would revert.
  for (const [sig, params, what] of [
    [DECREASE_SIG, decreaseParams, "decreaseLiquidity"],
    [COLLECT_SIG, collectParams, "collect"],
  ]) {
    const est = cast(["estimate", NPM, sig, params, "--from", w.address, "--rpc-url", getRpc()], `${what} estimate`);
    if (est.status !== 0) {
      L(`  ${what} ESTIMATE REVERTED: ${redactKeys(String(est.stderr ?? est.stdout)).slice(0, 300)}`);
      L(`  Do NOT push on. The position stays as it is.`);
      process.exitCode = 1;
      return;
    }
    L(`  ${what} estimate ~${est.stdout.trim()} gas — ok`);
  }
  if (!execute) {
    L(`  estimates pass. Nothing was broadcast. Re-run with --execute to remove and collect.`);
    L("");
    return;
  }

  const key = w.privateKey;
  L(`  decreasing all liquidity…`);
  const dec = cast(["send", NPM, DECREASE_SIG, decreaseParams, "--rpc-url", getRpc(), "--private-key", key, "--json"], "decreaseLiquidity");
  if (dec.status !== 0) throw new Error(`decreaseLiquidity failed: ${redactKeys(String(dec.stderr ?? dec.stdout)).slice(0, 300)}`);
  const decRc = JSON.parse(dec.stdout);
  if (decRc.status && BigInt(decRc.status) !== 1n) throw new Error(`decreaseLiquidity reverted (${decRc.transactionHash})`);
  L(`  done ${decRc.transactionHash}`);

  L(`  collecting to ${w.label}…`);
  const col = cast(["send", NPM, COLLECT_SIG, collectParams, "--rpc-url", getRpc(), "--private-key", key, "--json"], "collect");
  if (col.status !== 0) throw new Error(`collect failed: ${redactKeys(String(col.stderr ?? col.stdout)).slice(0, 300)}`);
  const colRc = JSON.parse(col.stdout);
  if (colRc.status && BigInt(colRc.status) !== 1n) throw new Error(`collect reverted (${colRc.transactionHash})`);
  L(`  done ${colRc.transactionHash}`);

  // Verify empty, measure what returned, zero the approvals (guide checklist).
  const posAfter = await rpc("eth_call", [{to: NPM, data: posSel + pad32(tokenId)}, "latest"]);
  const liqAfter = BigInt(word(posAfter, 7));
  const owed0After = BigInt(word(posAfter, 10));
  const owed1After = BigInt(word(posAfter, 11));
  const tokAfter = await balOf(tokenAddr, w.address);
  const usdcAfter = BigInt(await rpc("eth_getBalance", [w.address, "latest"])) / USDC_SCALE;

  L("");
  L(`  after: liquidity ${liqAfter}, owed ${owed0After} / ${owed1After} ${liqAfter === 0n && owed0After === 0n && owed1After === 0n ? "— fully withdrawn" : "— NOT EMPTY, inspect"}`);
  const dTok = tokAfter - tokBefore;
  const dUsdc = usdcAfter - usdcBefore;
  L(`  returned: ${(Number(dTok) / 1e18).toLocaleString("en-US")} ARGUS, $${(Number(dUsdc) / 1e6).toFixed(4)} USDC net of the gas spent on the three txs`);

  for (const [t, what] of [[USDC, "USDC"], [tokenAddr, "ARGUS"]]) {
    const z = cast(["send", t, "approve(address,uint256)", NPM, "0", "--rpc-url", getRpc(), "--private-key", key, "--json"], `${what} zero-approve`);
    if (z.status !== 0) L(`  warning: zeroing the ${what} approval failed: ${redactKeys(String(z.stderr)).slice(0, 120)}`);
  }
  L(`  approvals to the NPM zeroed. The NFT stays (empty); burning it is optional and cosmetic.`);
  L("");
}

const isMain = (() => {
  try {
    const norm = (p) => (process.platform === "win32" ? fs.realpathSync(p).toLowerCase() : fs.realpathSync(p));
    return norm(fileURLToPath(import.meta.url)) === norm(process.argv[1] ?? "");
  } catch {
    return false;
  }
})();

if (isMain) {
  main().catch((e) => {
    console.error("\n" + redactKeys(String(e.message ?? e)));
    process.exitCode = 1;
  });
}
