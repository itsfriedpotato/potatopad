#!/usr/bin/env node
/**
 * Add a small v3 LP position to a launched Argus token, from a fleet wallet.
 *
 *   node tools/lp-add.mjs --wallet c --usdc 25 --range 288400:887200           # estimate only
 *   node tools/lp-add.mjs --wallet c --usdc 25 --range 288400:887200 --execute # actually mint
 *
 * WHY THIS EXISTS: the token taxes transfers INTO the main pool (the sell
 * surcharge), so an LP mint pays 1% extra from the sender's remaining ARGUS
 * balance on top of what the position manager pulls. A fee-exempt address
 * would skip that — which is exactly why this must run from an ORDINARY fleet
 * wallet: if an ordinary wallet's mint reverts, third-party LPing is blocked
 * and that is a launch defect, not a UX problem.
 *
 * THE ORDER OF OPERATIONS IS THE SAFETY, and it is deliberate:
 *
 *   1. slot0 is read and the token-side amount is computed FRESH — the paste-
 *      ready amounts in the guide were priced at one tick and the tick moves;
 *   2. approvals go out for exactly the desired amounts;
 *   3. `cast estimate` (eth_estimateGas, which EXECUTES the call) is the
 *      pre-flight — eth_call is quota-metered on the current RPC, but estimate
 *      catches a revert just as well. If the token blocks ordinary LP adds,
 *      it fails HERE, before any money moves;
 *   4. only then the mint is broadcast, and the position is verified back:
 *      ownerOf and positions() are read and printed.
 *
 * The wallet's key is read from the fleet file and reaches cast in argv, the
 * same trade the rest of this tooling makes. It is never printed. Nothing
 * here touches the dev wallet.
 *
 * Default is ESTIMATE ONLY: approvals are also skipped without --execute, so
 * a bare run is a pure read-plus-simulate and moves nothing at all.
 */

import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {spawnSync} from "node:child_process";

import {CHAIN_ID, USDC_SCALE, rpc, setRpc, getRpc, readPool, findPool, readToken, redactKeys, fmtUsd6} from "./supply-buy.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const FLEET = path.resolve(ROOT, ".wallet-fleet.json");
const DOTENV = path.resolve(ROOT, ".env");

const NPM = "0x39654A85A4C05127f5Fd6ED22CAeC077A0fB1377"; // NonfungiblePositionManager on Arc
const USDC = "0x3600000000000000000000000000000000000000"; // native USDC's 6dp facade
const MINT_SIG =
  "mint((address,address,uint24,int24,int24,uint256,uint256,uint256,uint256,address,uint256))(uint256,uint128,uint256,uint256)";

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

function usage() {
  console.error(
    [
      "usage: node tools/lp-add.mjs --wallet <label|0x..> --token 0x.. --usdc 25 --range LOWER:UPPER [--execute]",
      "",
      "  --wallet      fleet label (e.g. c) or address. Must be in the fleet file.",
      "  --token       the launched token",
      "  --usdc N      USDC side of the position, dollars. The token side is computed",
      "                fresh from slot0 at run time.",
      "  --tokens N    anchor the TOKEN leg instead (whole tokens, e.g. 50000000):",
      "                the USDC side is computed. Give exactly one of the two.",
      "  --range L:U   tick range, both divisible by the pool's 200 spacing",
      "  --min-band N  slippage band on both legs, percent (default 5)",
      "  --file PATH   wallet file (default ../.wallet-fleet.json beside this tool)",
      "  --execute     approve + mint. Without it: read and simulate only.",
    ].join("\n")
  );
  process.exit(1);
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
  if (has("--help") || has("-h")) usage();

  loadDotEnv(DOTENV);
  if (process.env.ARC_RPC_URL) setRpc(process.env.ARC_RPC_URL);

  const walletArg = flag("--wallet", null);
  const tokenAddr = flag("--token", null);
  const usdcDollars = Number(flag("--usdc", ""));
  const tokensWhole = flag("--tokens", null) !== null ? Number(flag("--tokens", "")) : null;
  const range = flag("--range", "");
  const minBand = Number(flag("--min-band", "5"));
  const execute = has("--execute");
  if (!walletArg || !tokenAddr) usage();
  // Exactly one leg is anchored; the other follows from the range geometry.
  if (!(usdcDollars > 0) && !(tokensWhole > 0)) usage();
  if (usdcDollars > 0 && tokensWhole > 0) {
    throw new Error("give --usdc or --tokens, not both: one leg is anchored, the other is computed");
  }
  if (tokensWhole !== null && !Number.isInteger(tokensWhole)) {
    throw new Error("--tokens must be a whole-token count (e.g. --tokens 50000000)");
  }
  // The guides label the fleet a, b, c… (supply-buy.mjs's inline labels); the
  // fleet file stores w01, w02, w03…. Accept both, plus a raw address.
  const m = /^(-?\d+):(-?\d+)$/.exec(range ?? "");
  if (!m) throw new Error("--range LOWER:UPPER required, e.g. --range 288400:887200");
  const [tickLower, tickUpper] = [Number(m[1]), Number(m[2])];
  if (!(tickLower < tickUpper)) throw new Error("range lower must be below upper");
  if (!(minBand > 0 && minBand < 50)) throw new Error("--min-band must be a percent between 0 and 50");

  const fleetFile = path.resolve(flag("--file", FLEET));
  const fleet = JSON.parse(fs.readFileSync(fleetFile, "utf8"));
  // The guides label the fleet a, b, c… (supply-buy.mjs's inline labels); the
  // fleet file stores w01, w02, w03…. Accept both, plus a raw address.
  const resolved = /^[a-z]$/.test(walletArg)
    ? fleet.wallets[walletArg.charCodeAt(0) - 97]?.address ?? null
    : walletArg;
  const w = fleet.wallets.find(
    (x) => x.label === resolved || x.address === String(resolved).toLowerCase()
  );
  if (!w) throw new Error(`${walletArg} is not in ${fleetFile}`);
  if (w.address === "0x7d613c6316ede9d257f3bf512777cb4ea4a6bee4") {
    throw new Error("that IS the dev wallet. The test means something only from an ordinary one.");
  }

  const chainId = Number(BigInt(await rpc("eth_chainId", [])));
  if (chainId !== CHAIN_ID) throw new Error(`RPC ${getRpc()} is chain ${chainId}, not Arc mainnet ${CHAIN_ID}`);

  const tok = await readToken(tokenAddr);
  const poolPick = await findPool(tok.address, 10_000);
  if (!poolPick) throw new Error(`no 1% USDC pool found for ${tok.address}`);
  const pool = await readPool(poolPick.pool, tok.address);

  const L = console.log;
  L("");
  L(`  LP ADD TEST   ${tok.name} ($${tok.symbol})   pool ${pool.pool.slice(0, 10)}…`);
  L(`  wallet ${w.label} ${w.address}   range [${tickLower}, ${tickUpper}]`);

  // ---- fresh amounts from slot0 --------------------------------------------
  //
  // v3, current tick inside the range: the token0 (USDC) leg covers
  // [sqrtPc, sqrtPb], the token1 (ARGUS) leg covers [sqrtPa, sqrtPc].
  const tick = Number(pool.tick);
  if (!(tick >= tickLower && tick < tickUpper)) {
    throw new Error(`the pool's tick ${tick} is outside [${tickLower}, ${tickUpper}): a mint there is one-sided until price enters. Re-range.`);
  }
  const sqrtPc = Number(pool.sqrtP) / 2 ** 96;
  const sqrtPa = Math.pow(1.0001, tickLower / 2);
  const sqrtPb = Math.pow(1.0001, tickUpper / 2);
  let amount0, amount1;
  if (tokensWhole !== null) {
    // Token-anchored: the supply share is the thing being sized; the USDC leg
    // follows from the range geometry and the live tick.
    amount1 = BigInt(tokensWhole) * 10n ** 18n;
    const Lf = Number(amount1) / (sqrtPc - sqrtPa);
    amount0 = BigInt(Math.ceil((Lf * (sqrtPb - sqrtPc)) / (sqrtPc * sqrtPb)));
  } else {
    amount0 = BigInt(Math.round(usdcDollars * 1e6));
    const Lf = (Number(amount0) * sqrtPc * sqrtPb) / (sqrtPb - sqrtPc);
    amount1 = BigInt(Math.floor(Lf * (sqrtPc - sqrtPa)));
  }
  const min0 = (amount0 * BigInt(Math.round((100 - minBand) * 100))) / 10_000n;
  const min1 = (amount1 * BigInt(Math.round((100 - minBand) * 100))) / 10_000n;

  // The token legs in pool raw units. token0 is USDC (6dp), token1 is ARGUS
  // (18dp) on every launch so far — the pool object knows the orientation, so
  // refuse rather than assume if a future launch ever flips it.
  if (pool.tokenIsToken0) throw new Error("token is token0 in this pool — this tool assumes token0 = USDC. Check the orientation before LPing.");

  // The surcharge the mint will trigger: 1% of the ARGUS leg, debited from the
  // wallet's REMAINING balance. Checked here so a too-thin wallet fails loudly.
  const usdcBal = BigInt(await rpc("eth_getBalance", [w.address, "latest"])) / USDC_SCALE;
  const tokBal = BigInt(
    await rpc("eth_call", [{to: tok.address, data: "0x70a08231" + w.address.slice(2).padStart(64, "0")}, "latest"])
  );
  const surcharge1 = amount1 / 100n;
  L(`  amounts: ${fmtUsd6(amount0)} USDC + ${(Number(amount1) / 1e18).toLocaleString("en-US")} ${tok.symbol} (+${(Number(surcharge1) / 1e18).toLocaleString("en-US")} surcharge)`);
  L(`  wallet holds ${fmtUsd6(usdcBal)} USDC and ${(Number(tokBal) / 1e18).toLocaleString("en-US")} ${tok.symbol}`);
  if (usdcBal < amount0) throw new Error(`${w.label} holds ${fmtUsd6(usdcBal)} USDC, less than the ${fmtUsd6(amount0)} leg.`);
  if (tokBal < amount1 + surcharge1) {
    throw new Error(
      `${w.label} holds ${(Number(tokBal) / 1e18).toLocaleString("en-US")} ${tok.symbol}, but the mint needs ` +
        `${(Number(amount1) / 1e18).toLocaleString("en-US")} plus the ~1% surcharge.`
    );
  }

  const deadline = Math.floor(Date.now() / 1000) + 600;
  const params =
    `(${USDC},${tok.address},${pool.fee},${tickLower},${tickUpper},` +
    `${amount0},${amount1},${min0},${min1},${w.address},${deadline})`;

  if (!execute) {
    // An estimate without approvals reverts STF on the missing allowance — which
    // says nothing about the token blocking LP adds. Read the allowances first
    // so the result is labelled honestly either way.
    const allowSel = "0xdd62ed3e"; // allowance(address,address)
    const padW = w.address.slice(2).padStart(64, "0");
    const padN = NPM.slice(2).padStart(64, "0");
    const allow0 = BigInt(await rpc("eth_call", [{to: USDC, data: allowSel + padW + padN}, "latest"]));
    const allow1 = BigInt(await rpc("eth_call", [{to: tok.address, data: allowSel + padW + padN}, "latest"]));
    const approved = allow0 >= amount0 && allow1 >= amount1;
    if (!approved) {
      L("");
      L(`  note: the mint needs NPM approved for both legs first. Without it the estimate reverts`);
      L(`  with STF on the missing allowance — that says nothing about the token. --execute approves.`);
    }
    const est = cast(
      ["estimate", NPM, MINT_SIG, params, "--from", w.address, "--rpc-url", getRpc()],
      "mint estimate"
    );
    if (est.status !== 0) {
      L("");
      if (!approved) {
        L(`  ESTIMATE REVERTED (allowances missing — expected without approvals). Not evidence of an LP block.`);
        L(`  Run with --execute to approve, estimate and mint in one go.`);
      } else {
        L(`  ESTIMATE REVERTED with approvals in place: ${redactKeys(String(est.stderr ?? est.stdout)).slice(0, 300)}`);
        L(`  The token is blocking an ordinary LP add. Do NOT push on.`);
      }
      process.exitCode = 1;
      return;
    }
    L("");
    L(`  ESTIMATE OK: ~${est.stdout.trim()} gas. The mint would succeed from this ordinary wallet.`);
    L(`  Nothing was broadcast. Re-run with --execute to do it.`);
    L("");
    return;
  }

  // ---- approve, then mint ----------------------------------------------------
  const key = w.privateKey;
  for (const [tokenAddr2, amount, what] of [[USDC, amount0, "USDC"], [tok.address, amount1, tok.symbol]]) {
    L(`  approve ${what}…`);
    const ap = cast(["send", tokenAddr2, "approve(address,uint256)", NPM, amount.toString(),
      "--rpc-url", getRpc(), "--private-key", key, "--json"], `${what} approve`);
    if (ap.status !== 0) throw new Error(`${what} approve failed: ${redactKeys(String(ap.stderr)).slice(0, 200)}`);
    const rc = JSON.parse(ap.stdout);
    if (rc.status && BigInt(rc.status) !== 1n) throw new Error(`${what} approve reverted (${rc.transactionHash})`);
  }

  const est = cast(["estimate", NPM, MINT_SIG, params, "--from", w.address, "--rpc-url", getRpc()], "mint estimate");
  if (est.status !== 0) {
    throw new Error(
      `mint estimate reverted AFTER approvals were sent: ${redactKeys(String(est.stderr ?? est.stdout)).slice(0, 300)}. ` +
        `The approvals are harmless; the mint was not broadcast.`
    );
  }
  L(`  estimate ~${est.stdout.trim()} gas — minting…`);
  const mint = cast(["send", NPM, MINT_SIG, params, "--rpc-url", getRpc(), "--private-key", key, "--json"], "mint");
  if (mint.status !== 0) throw new Error(`mint failed: ${redactKeys(String(mint.stderr ?? mint.stdout)).slice(0, 300)}`);
  const receipt = JSON.parse(mint.stdout);
  if (receipt.status && BigInt(receipt.status) !== 1n) throw new Error(`mint reverted (${receipt.transactionHash})`);
  L(`  minted. tx ${receipt.transactionHash}`);

  // ---- verify back ------------------------------------------------------------
  const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
  const nftLog = (receipt.logs ?? []).find(
    (lg) => lg.address?.toLowerCase() === NPM.toLowerCase() && lg.topics?.[0] === TRANSFER &&
      BigInt(lg.topics[1]) === 0n
  );
  if (!nftLog) throw new Error("minted but no NPM Transfer log found; check the receipt by hand");
  const tokenId = BigInt(nftLog.topics[3]);
  const ownerCall = cast(["call", NPM, `ownerOf(uint256)(address)`, tokenId.toString(), "--rpc-url", getRpc()], "ownerOf");
  const owner = ownerCall.status === 0 ? ownerCall.stdout.trim() : "(unreadable)";
  const posCall = cast(["call", NPM, "positions(uint256)", tokenId.toString(), "--rpc-url", getRpc()], "positions");
  let liquidity = "(unreadable)";
  if (posCall.status === 0) {
    // positions() returns 12 words; liquidity is word 7.
    const h = posCall.stdout.trim().replace(/^0x/, "");
    if (h.length >= 64 * 8) liquidity = BigInt("0x" + h.slice(64 * 7, 64 * 8)).toString();
  }
  L(`  position #${tokenId}  owner ${owner}  liquidity ${liquidity}`);
  L(`  owner should be ${w.address} and liquidity non-zero. The round trip (decreaseLiquidity + collect)`);
  L(`  is the second half of the guide — say the word and it runs against this tokenId.`);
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
