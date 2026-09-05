#!/usr/bin/env node
/**
 * Launch day as one command: preflight, launch on the ArgusPortal, buy. In that
 * order, each step gated on the last, and a dry run of everything until
 * --execute is given.
 *
 *   node tools/launch.mjs --fdv 3000 --target 40 --wallets 15
 *   node tools/launch.mjs --fdv 3000 --target 40 --wallets 15 --execute --max-usdc 2300
 *
 * THE LAUNCH IS ArgusPortal.launch, AND NOTHING ELSE
 *
 * The Portal's own docblock: "Single-sided, no seed. The whole supply is
 * minted as ONE Uniswap v3 position placed entirely above the opening price,
 * so it consumes zero quote asset... the pool IS the bonding curve." There is
 * no seed: --fdv IS startFdvUsdc6, the opening valuation, given directly, and
 * the launch costs gas only (measured 6.44–6.63M gas; cents at Arc prices).
 *
 * tools/deploy-ark-token.mjs is a DIFFERENT path and is not used here. Its own
 * header says so: on that path the deployer holds the token's portal role
 * forever, there is no ArgusFeeLocker, and the launch never appears in the
 * Portal's tokenCount()/allTokens() — which is what the board and the keeper's
 * discovery read. It also charges a seed the Portal does not charge.
 *
 * WHAT THIS SEQUENCES — existing tools as subprocesses, so every refusal they
 * have stays in force, plus the one call that has no tool of its own:
 *
 *   1. tools/wallets.mjs --require-funded --buy-tax-bps ... — the fleet must
 *      already hold each wallet's buy plus its gas buffer for THIS
 *      fdv/target/count, priced WITH this launch's buy tax. The fleet was
 *      funded with the tax unknown, so at 1% the funded amounts are about 1%
 *      short; this names exactly who is short and by how much, before
 *      anything moves. It also re-derives every fleet address from its key —
 *      supply-buy.mjs --execute never checks that a key controls the address
 *      the spec names, and a key/env mix-up buys from the wrong wallet while
 *      reading as a successful campaign.
 *   2. ArgusPortal.launch(...) via cast — simulated first (eth_call, from the
 *      same sender as the broadcast, because the salt grind keys off
 *      msg.sender), with the returned address cross-checked against
 *      predictToken(). The signature is cast's human-readable form and the
 *      struct field order in it IS calldata order: swapping two same-typed
 *      fields encodes fine and launches the wrong token, and the simulation
 *      is the check that catches it, not a review of the string.
 *   3. tools/supply-buy.mjs --execute across the fleet — re-quotes each wallet
 *      against the live pool, keys loaded from the fleet file into
 *      ARK_BUY_KEY_A..Z.
 *
 * WHAT THIS REFUSES ON, rather than warns about:
 *
 *   - the fleet not holding each wallet's taxed buy plus its gas buffer for
 *     this exact fdv/target/count — named per wallet, before anything moves
 *   - --bond-fdv at or below --fdv (launch reverts InvalidConfig), taxes out
 *     of range, or a deployer who cannot cover launch gas
 *   - the launch simulation reverting (that IS the launch failing), or the
 *     simulated address disagreeing with predictToken()
 *   - ARK_DEPLOYER_KEY controlling a different address than
 *     ARK_DEPLOYER_ADDRESS names
 *
 * KEYS: the launch is signed by ARK_DEPLOYER_KEY (env or .env), which reaches
 * cast in argv — the same trade supply-buy.mjs and wallets.mjs make, stated
 * here rather than hidden. The fleet file is read for the buy keys, which go
 * to the buy child's environment as ARK_BUY_KEY_A.. and nowhere else. Nothing
 * here prints a key; errors go through redactKeys.
 */

import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {spawnSync} from "node:child_process";
import {randomBytes} from "node:crypto";

import {CHAIN_ID, USDC_SCALE, ceilDiv, rpc, setRpc, getRpc, fmtUsd6, redactKeys} from "./supply-buy.mjs";
import {equalShares, weightedShares} from "./wallets.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const WALLETS = path.join(HERE, "wallets.mjs");
const SUPPLY_BUY = path.join(HERE, "supply-buy.mjs");
const DEFAULT_FLEET = path.resolve(ROOT, ".wallet-fleet.json");
const DOTENV = path.resolve(ROOT, ".env");

// The Portal a NEW launch goes through, on Arc mainnet (chain 5042), as recorded
// in DEPLOYED.md.
//
// SINGULAR ON PURPOSE, and it is the counterpart to the LIST that ark-web reads
// from. A Portal cannot be replaced, so the site has to read every Portal ever
// deployed or earlier launches fall off the board; a launch, by contrast, goes
// to exactly one address and must never iterate. This is that one address, and
// it must stay equal to `ARK_LAUNCH_PORTAL` in ark-web/lib/arc.ts - the first
// entry of ARK_PORTALS there. Deploying a new Portal is therefore two edits made
// together: prepend it to that array, and replace the line below. Doing only the
// first launches through the old pad; doing only the second launches into a
// Portal the site does not read, and the token appears nowhere.
// The LAUNCH Portal - where a new token goes - which must stay equal to index 0
// of DEPLOYED_PORTALS in ark-web/lib/arc.ts. If the two ever disagree, a token
// launched from this CLI lands on a Portal the site does not launch through,
// and nothing on chain objects.
//
// Deployed 2026-09-04. The previous one, 0x0F1C7Cb26D6cD36BD4189E41947658b39437587A,
// still holds ARGUS and is still read by the site; it is simply no longer where
// new launches go.
const PORTAL = "0xBed9880A0ba12722ba4b8791c0B6F8c74338246C";

// Struct field orders mirror ArgusPortal.sol's LaunchParams / TaxConfig /
// TokenMeta declarations exactly. See the header: the simulation, not a
// review of this string, is the check that catches a field swap.
const LAUNCH_SIG =
  "launch((string,string,uint256,uint256,uint256,(uint16,uint16,uint16,uint16,uint16,address,uint32,uint96)),(string,string,string,string),bytes32)";

// Measured gas for launch() with no dev buy: 6.44–6.63M (AUDIT-MAINNET.md).
// 6.63M at the same x4 safety multiple the rest of this tooling uses.
const LAUNCH_GAS = 6_630_000n;

// -------------------------------------------------------------- dotenv ----

/** .env carries ARC_RPC_URL, ARK_DEPLOYER_ADDRESS and ARK_DEPLOYER_KEY.
 *  Existing environment wins over the file. Values are never printed. */
function loadDotEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (!m) continue;
    if (process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

// -------------------------------------------------------------- cast ------

function requireCast() {
  const res = spawnSync("cast", ["--version"], {encoding: "utf8", stdio: ["ignore", "pipe", "pipe"]});
  if (res.error || res.status !== 0) {
    throw new Error(
      "could not run `cast`. Foundry installs it to ~/.foundry/bin, which is not always on PATH; " +
        "add it, or run from a shell where `cast --version` works."
    );
  }
}

/** One cast call. The key, when one is passed in args, is argv and nothing
 *  else; every error this throws goes through redactKeys. */
function cast(args, label) {
  const res = spawnSync("cast", args, {encoding: "utf8", stdio: ["ignore", "pipe", "pipe"]});
  if (res.error) throw new Error(`${label}: could not run cast: ${redactKeys(String(res.error.message))}`);
  return res;
}

/** Derive the address a key controls, with cast rather than reimplemented key
 *  maths. Used for the one check that matters: the key you set must control
 *  the address you named. */
function addressOfKey(key, label) {
  const res = cast(["wallet", "address", "--private-key", key], label);
  if (res.status !== 0) {
    throw new Error(`${label}: could not derive the address: ${redactKeys(String(res.stderr)).slice(0, 200)}`);
  }
  return res.stdout.trim().toLowerCase();
}

// ------------------------------------------------------------- helpers ----

/** A child of one of the two tools. Output captured; the caller prints what
 *  matters (a tail on failure, a verdict line on success). */
function run(file, args, opts = {}) {
  const res = spawnSync("node", [file, ...args], {
    encoding: "utf8",
    env: opts.env ?? process.env,
    stdio: opts.stdio ?? ["ignore", "pipe", "pipe"],
  });
  if (res.error) throw new Error(`could not run node ${path.basename(file)}: ${res.error.message}`);
  return res;
}

/** The first address in a cast output, lowercased. cast call prints a decoded
 *  return for a typed signature; being liberal about the shape costs nothing
 *  because the value is cross-checked, not trusted. */
/** An address out of a 32-byte ABI word, as `eth_call` returns it. */
function addrFromWord(ret, label) {
  const h = String(ret ?? "");
  if (!/^0x[0-9a-fA-F]{64}$/.test(h)) {
    throw new Error(`${label}: expected one 32-byte word, got ${redactKeys(h.slice(0, 80))}`);
  }
  return ("0x" + h.slice(-40)).toLowerCase();
}

/** `value` for an eth_call object: hex, and omitted-as-0x0 when there is none. */
const hexWei = (v) => "0x" + (v ?? 0n).toString(16);

function parseAddress(out, label) {
  const m = /0x[0-9a-fA-F]{40}/.exec(out);
  if (!m) throw new Error(`${label}: no address in cast output: ${redactKeys(out.slice(0, 120))}`);
  return m[0].toLowerCase();
}

function usage() {
  console.error(
    [
      "usage: (dry run by default: every preflight runs, nothing is broadcast)",
      "  node tools/launch.mjs --fdv 3000 --target 40 --wallets 15",
      "  node tools/launch.mjs --fdv 3000 --target 40 --wallets 15 --execute --max-usdc 2300",
      "",
      "required:",
      "  --fdv N          the opening FDV in dollars, e.g. 3000. This is startFdvUsdc6,",
      "                   the ArgusPortal.launch parameter, given directly. There is no seed.",
      "  --target P       percent of supply the fleet buys (its --target from wallets.mjs).",
      "  --wallets N      the fleet size (its --wallets from wallets.mjs).",
      "  --weights W,W,.. per-wallet share ratios instead of --wallets: one entry per",
      "                   wallet, matching how the fleet was funded. For an uneven fleet",
      "                   (e.g. fifteen 40s and a 45). The buy spec must match the funded",
      "                   shares exactly or some wallet is under- or over-funded mid-run.",
      "",
      "with --execute:",
      "  --max-usdc N     cumulative dollar ceiling for the buy. Required by it.",
      "                   The launch itself is gas-only; the ceiling is the buy's.",
      "",
      "options:",
      "  --dev-buy N      dollars of msg.value spent buying INSIDE launch(), before the",
      "                   pool is reachable by anyone else. Untaxed (the Portal is exempt),",
      "                   deterministic (nothing can move the price mid-transaction), and",
      "                   refunded if the pool cannot take it all. Tokens go to the DEPLOYER.",
      "  --slippage-bps N floor on tokens received, forwarded to supply-buy.mjs's buy",
      "  --buy-delay N    forwarded: seconds between wallets (supply-buy defaults to 1)",
      "  --best-effort    forwarded: a wallet that cannot afford its row buys what it CAN",
      "                   and the run continues, instead of throwing and stranding the",
      "                   rest of the fleet after earlier wallets have already paid.",
      "                   (its own default is 500). Lower is a stronger guarantee that a",
      "                   wallet lands the supply it paid for.",
      "  --bond-fdv N     bondFdvUsdc6, dollars (default 45000, the /create default)",
      "  --supply N       total supply, whole tokens (default 1000000000)",
      "  --name S         token name (default \"Argus\")",
      "  --symbol S       token symbol (default \"ARGUS\")",
      "  --buy-tax-bps N  buy tax in bps (default 100 = 1%). The preflight prices the fleet's plan",
      "                   WITH this tax and refuses when the fleet can't cover the taxed buy.",
      "  --sell-tax-bps N   sell tax in bps (default 100 = 1%)",
      "  --creator 0x..     creatorWallet: who the tax stream goes to (default: the deployer)",
      "  --deployer 0x..    the launching address (default ARK_DEPLOYER_ADDRESS from env or .env)",
      "  --image-uri S      TokenMeta image (default empty)",
      "  --website S --twitter S --telegram S   TokenMeta strings (default empty)",
      "  --file PATH      fleet file (default ../.wallet-fleet.json beside this tool)",
      "  --rpc URL        (default $ARC_RPC_URL, then the tools' built-ins)",
      "",
      "dry run prints the exact launch calldata and the buy command. --execute runs them.",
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
    // A flag with no value, or followed by another flag, is a missing value:
    // null, which the checks below refuse on.
    return v && !v.startsWith("--") ? v : null;
  };
  const has = (n) => args.includes(n);

  if (has("--help") || has("-h")) usage();

  loadDotEnv(DOTENV);
  if (process.env.ARC_RPC_URL) setRpc(process.env.ARC_RPC_URL);

  const fdv = Number(flag("--fdv", ""));
  if (!(fdv > 0)) throw new Error("--fdv N is required: startFdvUsdc6, the opening valuation in dollars");
  // 45000, tracking the /create default. It was 69000 until 2026-09-04. The
  // number reads bigger than it is: the curve is sqrt-shaped, so an FDV target
  // runs about 5x ahead of the money that reaches it, and $69,000 FDV measured
  // out at roughly $13,300 of net buying on the live pool. $45,000 is about
  // $10,100. If this ever disagrees with BOND_FDV_USDC6 in ark-web's
  // app/create/page.tsx, the disagreement is the bug - a token launched from
  // the CLI would carry a different milestone from one launched through the
  // site, and nothing on chain would object.
  const bondFdv = Number(flag("--bond-fdv", "45000"));
  if (!(bondFdv > fdv)) {
    throw new Error(
      `--bond-fdv must be above --fdv (launch reverts InvalidConfig otherwise): got ${bondFdv} against ${fdv}`
    );
  }
  const target = Number(flag("--target", ""));
  if (!(target > 0) || target > 100) usage();
  // --weights 40,...,40,45 states the fleet's shares AND its size: one entry per
  // wallet, ratios not percent. It exists for fleets funded unevenly (the
  // top-up wallet holding a bigger slice); the buy spec must match the funded
  // shares exactly or some wallet is under- or over-funded mid-run.
  const weightsArg = flag("--weights", null);
  const weights = weightsArg
    ? weightsArg.split(",").map((x) => {
        const n = Number(x.trim());
        if (!Number.isFinite(n) || n <= 0) throw new Error(`--weights entry "${x.trim()}" is not a positive number`);
        return n;
      })
    : null;
  if (weights && has("--wallets")) {
    throw new Error("give --weights or --wallets, not both: the weight list already sets the count");
  }
  const count = weights ? weights.length : Number(flag("--wallets", ""));
  if (weights === null && !(Number.isInteger(count) && count > 0)) usage();
  if (count > 26) {
    throw new Error(`${count} wallets is past 26: supply-buy.mjs's key env vars are ARK_BUY_KEY_A..Z and the letters run out at 26.`);
  }
  const supplyWhole = Number(flag("--supply", "1000000000"));
  if (!(supplyWhole > 0)) throw new Error("--supply must be a positive token count, whole tokens");

  const buyTaxBps = Number(flag("--buy-tax-bps", "100"));
  const sellTaxBps = Number(flag("--sell-tax-bps", "100"));
  for (const [n, v] of [["--buy-tax-bps", buyTaxBps], ["--sell-tax-bps", sellTaxBps]]) {
    if (!(Number.isInteger(v) && v >= 0 && v <= 1000)) throw new Error(`${n} must be a whole number 0..1000 (got ${v})`);
  }

  const name = flag("--name", "Argus");
  const symbol = flag("--symbol", "ARGUS");
  const imageURI = flag("--image-uri", "");
  const website = flag("--website", "");
  const twitter = flag("--twitter", "");
  const telegram = flag("--telegram", "");
  for (const [what, s] of [["name", name], ["symbol", symbol], ["image-uri", imageURI], ["website", website], ["twitter", twitter], ["telegram", telegram]]) {
    // These strings go INSIDE a cast tuple argument, where a quote or comma
    // would break the parse and land them in the wrong field.
    if (/[",\\]/.test(s)) throw new Error(`--${what} contains a quote, comma or backslash, which would corrupt the launch calldata`);
  }

  const deployer = (flag("--deployer", process.env.ARK_DEPLOYER_ADDRESS ?? "") ?? "").toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(deployer)) {
    throw new Error("no deployer address: set ARK_DEPLOYER_ADDRESS in .env or pass --deployer 0x..");
  }
  const creator = (flag("--creator", deployer) ?? "").toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(creator)) throw new Error(`--creator is not an address`);

  const execute = has("--execute");
  const maxUsdc = Number(flag("--max-usdc", ""));
  if (execute && !(maxUsdc > 0)) {
    throw new Error("--execute needs --max-usdc N: the cumulative dollar ceiling for the buy");
  }

  // The dev buy rides INSIDE launch(), as msg.value, and that is the whole
  // point of it: the pool is created and bought in ONE transaction, so there is
  // no block and no mempool gap in which anyone can buy first. Not a race won —
  // a race that cannot be entered. The Portal is `isExempt` on the token, so
  // this leg pays no buy tax, and `_devBuy` refunds whatever the pool did not
  // take rather than keeping it.
  const devBuy = Number(flag("--dev-buy", "0"));
  if (!Number.isFinite(devBuy) || devBuy < 0) {
    throw new Error("--dev-buy must be a non-negative dollar amount");
  }
  const devBuy6 = BigInt(Math.round(devBuy * 1e6));
  const devBuyWei = devBuy6 * USDC_SCALE;

  // Forwarded to supply-buy.mjs, which otherwise silently uses its own 500 bps
  // default. That default is a floor on tokens RECEIVED, so it is the guarantee
  // that a wallet gets the supply it paid for; leaving it unstated is how a
  // campaign quietly lands less than it planned.
  // Forwarded to the buy. A launch cannot be undone, so the failure that
  // matters most is a campaign stopping halfway with the token already live.
  const bestEffort = has("--best-effort");
  const buyDelay = flag("--buy-delay", null);
  const slippageBps = flag("--slippage-bps", null);
  if (slippageBps !== null && !(Number(slippageBps) >= 0 && Number(slippageBps) < 10_000)) {
    throw new Error("--slippage-bps must be between 0 and 9999");
  }

  const fleetFile = path.resolve(flag("--file", DEFAULT_FLEET));
  if (!fs.existsSync(fleetFile)) throw new Error(`no fleet file at ${fleetFile}`);
  const fleet = JSON.parse(fs.readFileSync(fleetFile, "utf8"));
  if (!Array.isArray(fleet.wallets) || fleet.wallets.length < count) {
    throw new Error(`${fleetFile} holds fewer than the ${count} wallets this launch buys with`);
  }

  requireCast();

  const chainId = Number(BigInt(await rpc("eth_chainId", [])));
  if (chainId !== CHAIN_ID) {
    throw new Error(`RPC ${getRpc()} is chain ${chainId}, not Arc mainnet ${CHAIN_ID}`);
  }

  const L = console.log;
  L("");
  L(`  LAUNCH PREFLIGHT   ArgusPortal ${PORTAL.slice(0, 10)}…   chain ${CHAIN_ID}`);
  L(`  ${name} ($${symbol})   supply ${supplyWhole.toLocaleString("en-US")}`);
  L(
    `  open $${fdv.toLocaleString("en-US")}   bond $${bondFdv.toLocaleString("en-US")}   ` +
      `tax ${(buyTaxBps / 100).toFixed(2)}% buy / ${(sellTaxBps / 100).toFixed(2)}% sell, 100% to creator ${creator.slice(0, 10)}…`
  );
  L("");

  // ---- 1. the fleet must be funded FOR THIS LAUNCH --------------------------
  //
  // The fleet was funded against a plan with the buy tax UNKNOWN (a planned
  // launch has no currentTaxes() to read, so wallets.mjs did not gross up the
  // rows). Here the tax is known — it is the flag above — so the gate prices
  // the plan WITH it via wallets.mjs's own --buy-tax-bps override. At 1% the
  // fleet funded for 0% is short by about that 1%, and the refusal names each
  // wallet and its shortfall rather than discovering it as a mid-buy revert.
  const fw = run(WALLETS, [
    "--plan-fdv", String(fdv), "--supply", String(supplyWhole),
    "--target", String(target),
    ...(weights ? ["--weights", weightsArg] : ["--wallets", String(count)]),
    "--buy-tax-bps", String(buyTaxBps),
    "--require-funded",
    ...(fleetFile === DEFAULT_FLEET ? [] : ["--file", fleetFile]),
  ]);
  if (fw.status !== 0) {
    process.stdout.write(fw.stdout.slice(-1500));
    process.stderr.write(fw.stderr.slice(-400));
    throw new Error(
      "the fleet is not funded for this plan WITH this buy tax. Top up the named wallets " +
        "(wallets.mjs --fund tops up), or lower --target, and re-run."
    );
  }
  L(`  1. fleet     FUNDED — ${count} wallets cover the taxed buy plus gas buffers`);

  // ---- 2. the launch costs gas only -----------------------------------------
  const gasPrice = BigInt(await rpc("eth_gasPrice", []));
  const launchGas6 = ceilDiv(LAUNCH_GAS * gasPrice * 4n, USDC_SCALE);
  const gasNeed6 = launchGas6 > 1_000_000n ? launchGas6 : 1_000_000n; // floored at $1
  const needTotal6 = gasNeed6 + devBuy6;
  const deployerBal6 = BigInt(await rpc("eth_getBalance", [deployer, "latest"])) / USDC_SCALE;
  if (deployerBal6 < needTotal6) {
    throw new Error(
      `deployer holds ${fmtUsd6(deployerBal6)} and this launch needs ${fmtUsd6(needTotal6, 4)}: ` +
        `${fmtUsd6(gasNeed6, 4)} of gas (6.63M gas at ${gasPrice} wei, x4, floored at $1)` +
        (devBuy6 > 0n ? ` plus ${fmtUsd6(devBuy6)} of dev buy` : "") +
        `. A Portal launch has no seed — gas is the whole cost when there is no dev buy.`
    );
  }
  if (devBuy6 > 0n) {
    L(`  2. deployer  holds ${fmtUsd6(deployerBal6)} — ${fmtUsd6(gasNeed6, 4)} gas + ${fmtUsd6(devBuy6)} DEV BUY, no seed`);
    L(`               the dev buy executes INSIDE launch(), so nobody can buy before it.`);
  } else {
    L(`  2. deployer  holds ${fmtUsd6(deployerBal6)} — the launch costs ${fmtUsd6(gasNeed6, 4)} of gas and NO seed`);
  }

  // ---- 3. the launch, simulated, from the sender that will broadcast --------
  const startFdv6 = BigInt(Math.round(fdv * 1e6)).toString();
  const bondFdv6 = BigInt(Math.round(bondFdv * 1e6)).toString();
  const supply18 = (BigInt(Math.round(supplyWhole)) * 10n ** 18n).toString();
  const params =
    `("${name}","${symbol}",${supply18},${startFdv6},${bondFdv6},` +
    `(${buyTaxBps},${sellTaxBps},10000,0,0,${creator},0,0))`;
  const meta = `("${imageURI}","${website}","${twitter}","${telegram}")`;
  const salt = "0x" + randomBytes(32).toString("hex");

  // ENCODE with cast (offline, no RPC), CALL through the shimmed `rpc()`.
  //
  // `cast call` opens its own socket and asks for `eth_call` by name, so it
  // never sees supply-buy.mjs's fallback and dies the moment a provider meters
  // that method out — which is exactly what happened on 2026-09-02, when every
  // endpoint refused `eth_call` while `trace_call` on the same Infura endpoint
  // answered fine. Splitting encoding from transport is what lets the preflight
  // survive that: `cast calldata` touches no network at all.
  const simData = cast(["calldata", LAUNCH_SIG, params, meta, salt], "launch calldata");
  if (simData.status !== 0) {
    throw new Error(`could not encode the launch calldata: ${redactKeys(String(simData.stderr)).slice(0, 200)}`);
  }
  const launchData = String(simData.stdout).trim();

  let simulated = null;
  try {
    const ret = await rpc("eth_call", [
      {from: deployer, to: PORTAL, data: launchData, value: hexWei(devBuyWei)},
      "latest",
    ]);
    simulated = addrFromWord(ret, "launch simulation");
  } catch (e) {
    const err = redactKeys(String(e?.message ?? e));
    // A revert here IS the answer: the launch would fail, so refuse.
    if (e?.reverted || /revert|InvalidConfig|TickRange|LaunchGriefed|PoolMispriced|DevBuy/i.test(err)) {
      throw new Error(`the launch simulation reverted — the launch would fail. ${err.slice(0, 300)}`);
    }
    L(`  3. simulate  UNAVAILABLE (${err.slice(0, 120).trim()}). predictToken() still applies;`);
    L(`               the launch is not simulated and its reverts are not pre-checked.`);
  }

  const predData = cast(["calldata", "predictToken(address,bytes32)", deployer, salt], "predictToken calldata");
  if (predData.status !== 0) {
    throw new Error(`could not encode predictToken calldata: ${redactKeys(String(predData.stderr)).slice(0, 200)}`);
  }
  let predicted;
  try {
    predicted = addrFromWord(
      await rpc("eth_call", [{to: PORTAL, data: String(predData.stdout).trim()}, "latest"]),
      "predictToken"
    );
  } catch (e) {
    throw new Error(`predictToken failed: ${redactKeys(String(e?.message ?? e)).slice(0, 200)}`);
  }
  if (simulated && simulated !== predicted) {
    throw new Error(
      `the simulation returns token ${simulated} but predictToken() says ${predicted}. The salt grind or the ` +
        `sender is not what this script thinks it is; refusing to launch.`
    );
  }
  L(`  3. simulate  ${simulated ? "clean" : "skipped"} — token will be ${predicted}`);

  // ---- dry run stops here ---------------------------------------------------
  L("");
  if (!execute) {
    L(`  DRY RUN COMPLETE. Nothing was broadcast. The two steps, as this script runs them:`);
    L(`    cast send ${PORTAL} "launch(...)" "${params}" "${meta}" <salt> \\`);
    // The printed value MUST be the one the send uses. A dry run that shows
    // `--value 0` while --dev-buy is set would be describing a different
    // transaction from the one it is about to broadcast.
    L(
      `      --value ${devBuyWei.toString()} --private-key "$ARK_DEPLOYER_KEY"   # ` +
        (devBuyWei > 0n
          ? `${fmtUsd6(devBuy6)} dev buy INSIDE launch(), no seed`
          : `gas only, no seed`)
    );
    L(`    node tools/supply-buy.mjs --token ${predicted} --target ${target} --wallets <spec from fleet> \\`);
    L(`      --execute --max-usdc ${maxUsdc > 0 ? maxUsdc : "N"}`);
    L("");
    L(`  Run it for real: same command plus --execute --max-usdc N.`);
    L(`  Non-interactive: cast signs with $ARK_DEPLOYER_KEY from .env; no password prompt.`);
    L("");
    return;
  }

  // ---- 4. launch -------------------------------------------------------------
  const key = process.env.ARK_DEPLOYER_KEY;
  if (!key) {
    throw new Error("--execute needs ARK_DEPLOYER_KEY in the environment (or .env). It signs the launch; it is never printed.");
  }
  const keyAddr = addressOfKey(key, "deployer key");
  if (keyAddr !== deployer) {
    throw new Error(
      `ARK_DEPLOYER_KEY controls ${keyAddr}, but the deployer named is ${deployer}. ` +
        `Refusing to launch from a wallet you did not name.`
    );
  }
  L("");
  L(`  LAUNCHING ${name} ($${symbol}) at $${fdv.toLocaleString("en-US")} FDV — gas only, no seed.`);
  const send = cast(
    ["send", PORTAL, LAUNCH_SIG, params, meta, salt, "--value", devBuyWei.toString(),
     "--rpc-url", getRpc(), "--private-key", key, "--json"],
    "launch"
  );
  if (send.status !== 0) {
    throw new Error(`launch failed: ${redactKeys(String(send.stderr ?? send.stdout)).slice(0, 400)}`);
  }
  let receipt;
  try {
    receipt = JSON.parse(send.stdout);
  } catch {
    throw new Error(`launch did not return a receipt: ${redactKeys(send.stdout.slice(0, 200))}`);
  }
  if (receipt.status && BigInt(receipt.status) !== 1n) {
    throw new Error(`launch reverted (${receipt.transactionHash})`);
  }
  // The receipt is not the verification — code at the predicted address is.
  const code = await rpc("eth_getCode", [predicted, "latest"]);
  if (!code || code === "0x") {
    throw new Error(
      `launch mined (${receipt.transactionHash}) but ${predicted} has no code. Check the transaction ` +
        `before running the buy by hand.`
    );
  }
  const token = predicted;
  L(`  launched:  ${token}   tx ${receipt.transactionHash}`);

  // ---- 5. buy ----------------------------------------------------------------
  //
  // Keys go from the fleet file to the child's environment and nowhere else;
  // supply-buy.mjs prints them as "$ARK_BUY_KEY_A". The wallets.mjs gate above
  // already proved every key controls its listed address.
  const bps = weights ? weightedShares(weights) : equalShares(count);
  const spec = fleet.wallets.slice(0, count).map((w, i) => `${w.address}:${bps[i]}`).join(",");
  const buyEnv = {...process.env};
  fleet.wallets.slice(0, count).forEach((w, i) => {
    buyEnv[`ARK_BUY_KEY_${String.fromCharCode(65 + i)}`] = w.privateKey;
  });
  L(`  BUYING ${target}% across ${count} wallets. Ceiling $${maxUsdc}.`);
  const buy = run(
    SUPPLY_BUY,
    ["--token", token, "--target", String(target), "--wallets", spec,
     "--execute", "--max-usdc", String(maxUsdc),
     ...(slippageBps !== null ? ["--slippage-bps", String(slippageBps)] : []),
     ...(bestEffort ? ["--best-effort"] : []),
     ...(buyDelay !== null ? ["--buy-delay", String(buyDelay)] : [])],
    {env: buyEnv, stdio: ["ignore", "inherit", "inherit"]}
  );
  if (buy.status !== 0) {
    throw new Error(
      `the buy failed (exit ${buy.status}). It may be partial: earlier wallets' buys cannot be undone. ` +
        `Run --check before re-running anything.`
    );
  }
  L("");
  L(`  VERIFYING`);
  run(SUPPLY_BUY, ["--token", token, "--target", String(target), "--wallets", spec, "--check"],
      {stdio: ["ignore", "inherit", "inherit"]});
  L(`  done. node tools/holders.mjs ${token} for the distribution.`);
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
    // exitCode, not process.exit: a hard exit on win32 with fetch sockets
    // still draining trips a libuv assertion AFTER the error is printed, which
    // reads like a crash in the middle of a launch.
    process.exitCode = 1;
  });
}
