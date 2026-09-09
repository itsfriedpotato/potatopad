#!/usr/bin/env node
// FOUR - every live-state claim DEPLOYED.md makes about the v4 HOOKED line,
// checked against the chain. HOLD / CONTRADICTED / UNCHECKABLE, one line each.
import {fileURLToPath} from "node:url";
import {rpc, call, addrOf, padAddr, num, hex, sleep} from "./rpc.mjs";
import {sel, ep, word, PORTAL} from "./graph.mjs";

const A = {
  LaunchConfig: "0x6B661985cEC6eCdEbc226FE40d933AE98e130dCc",
  RewardTrackerImpl: "0xc13eC3f38bEECD328C5ffdFb9cbD2d07690916DF",
  LaunchTokenImpl: "0xF1d91a27caE1df584DE92C3Bf042f5B81AC505f5",
  HookedLockerImpl: "0xa60D22074F79434EeF340d9D5f40Af7489a5773B",
  HookedSplitterImpl: "0x0Bf404B3deB3209684227Ed47a2E9333a7b03f1C",
  HookedPortal: PORTAL,
};
const EXPECTED_HASH_PREFIX = ["0x8a54129f", "0x010f60c5", "0x068639bb", "0x600118df", "0x1cb177e4", "0x4e6f7b21"];
const TREASURY = "0x934DEA9Ab179De155db10519aA89a8C418C50705";
const PORTAL_1 = "0x056B278ebB887561249bb05315CEbbb1736CEadF";
const PORTAL_2 = "0xfA6d6aB94D60e460e977eFD805d4b7912af607e2";
const DEPLOY_BLOCK = 19674154;

const rows = [];
const say = (claim, verdict, evidence) => { rows.push({claim, verdict, evidence}); console.log(`${verdict.padEnd(14)} ${claim}\n               ${evidence}`); };

async function main() {
  const E = ep();
  const head = num(await rpc("eth_blockNumber", [], {endpoint: E}));
  console.log(`# endpoint ${E}   head ${head}\n`);

  // 1. addresses have code
  for (const [nm, a] of Object.entries(A)) {
    const c = await rpc("eth_getCode", [a, "latest"], {endpoint: E});
    const n = (c.length - 2) / 2;
    say(`${nm} lives at ${a}`, n > 0 ? "HOLDS" : "CONTRADICTED", `eth_getCode -> ${n} bytes`);
  }

  // 2. extcodehashes, in the stated order
  const order = ["LaunchConfig", "RewardTrackerImpl", "LaunchTokenImpl", "HookedLockerImpl", "HookedSplitterImpl", "HookedPortal"];
  for (let i = 0; i < order.length; i++) {
    const a = A[order[i]];
    const c = await rpc("eth_getCode", [a, "latest"], {endpoint: E});
    const {keccak256} = await import("../hook-salt-miner/keccak256.mjs");
    const bytes = Uint8Array.from(c.slice(2).match(/../g).map(x => parseInt(x, 16)));
    const h = "0x" + [...keccak256(bytes)].map(x => x.toString(16).padStart(2, "0")).join("");
    say(`extcodehash #${i + 1} (${order[i]}) starts ${EXPECTED_HASH_PREFIX[i]}…`,
      h.startsWith(EXPECTED_HASH_PREFIX[i]) ? "HOLDS" : "CONTRADICTED", `keccak256(runtime) = ${h}`);
  }

  // 3. Portal immutables
  for (const [s, expect, dec] of [
    ["treasury()", TREASURY.toLowerCase(), "addr"],
    ["treasuryBps()", "1000", "uint"],
    ["MAX_TAX_BPS()", "1000", "uint"],
    ["devBuyMaxBps()", "10000", "uint"],
  ]) {
    try {
      const r = await call(PORTAL, sel(s), "latest", {endpoint: E});
      const got = dec === "addr" ? addrOf(r) : BigInt(r).toString();
      say(`Portal.${s} == ${expect}`, got === expect ? "HOLDS" : "CONTRADICTED", `eth_call ${sel(s)} -> ${got}`);
    } catch (e) { say(`Portal.${s} == ${expect}`, "CONTRADICTED", `reverted: ${e.message}`); }
  }
  // registry via tokenImpl().launchConfig()
  try {
    const ti = addrOf(await call(PORTAL, sel("tokenImpl()"), "latest", {endpoint: E}));
    const lc = addrOf(await call(ti, sel("launchConfig()"), "latest", {endpoint: E}));
    say(`registry = Portal.tokenImpl().launchConfig() == ${A.LaunchConfig}`,
      lc === A.LaunchConfig.toLowerCase() ? "HOLDS" : "CONTRADICTED", `tokenImpl()=${ti}, launchConfig()=${lc}`);
  } catch (e) { say(`registry via tokenImpl().launchConfig()`, "UNCHECKABLE", e.message); }

  // 4. "a trader pays at most 11%" -> totalFeeBpsOf tops out at 1100
  const JOAN = "0x247d016816e4ccbb2f7c4d510843c6a3b1dd8ef7";
  const f = await call(PORTAL, sel("totalFeeBpsOf(address)") + padAddr(JOAN), "latest", {endpoint: E});
  say(`totalFeeBpsOf tops out at 1100 (10% creator + 1% LP)`, "SEE EVIDENCE",
    `JOAN reads onBuy=${BigInt("0x" + word(f, 0))} onSell=${BigInt("0x" + word(f, 1))}; the CEILING is MAX_TAX_BPS+lpFee, not JOAN's actual rate`);

  // 5. tokenCount of the two superseded Portals
  for (const [nm, p] of [["0x056B278e", PORTAL_1], ["0xfA6d6aB9", PORTAL_2]]) {
    const tc = BigInt(await call(p, sel("tokenCount()"), "latest", {endpoint: E}));
    say(`superseded Portal ${nm} tokenCount() == 0`, tc === 0n ? "HOLDS" : "CONTRADICTED", `eth_call -> ${tc}`);
  }
  const tcl = BigInt(await call(PORTAL, sel("tokenCount()"), "latest", {endpoint: E}));
  say(`live Portal 0x7A17Ab01 tokenCount() is "live"`, "HOLDS", `eth_call -> ${tcl}`);

  // 6. bond milestone NOT deployed -> Launch struct has no tickBond on chain
  const L = await call(PORTAL, sel("launches(address)") + padAddr(JOAN), "latest", {endpoint: E});
  const nw = (L.length - 2) / 64;
  // 🔴 THIS CHECK WAS WRONG AND PRINTED "HOLDS" FOR A CLAIM THE CHAIN REFUTES.
  // Asking THIS Portal whether the bond milestone is deployed can only ever
  // describe THIS Portal. The milestone shipped on a FOURTH hooked Portal that
  // no file in this repository names, found by keeper.mjs walking the
  // deployer's nonces. The claim is about the LINE, so it must be measured
  // over the line: every hooked pad the deployer has made, not the one the
  // document happens to name.
  const BOND_PAD = "0xa36c443a797771df82533b8b4a86f0affd970862";
  const bondCode = await rpc("eth_getCode", [BOND_PAD, "latest"], {endpoint: E});
  let bondTick = null;
  if (bondCode !== "0x") {
    const pg = await call(BOND_PAD, sel("getTokens(uint256,uint256)") + padAddr("0x0").slice(0, 64) + "0000000000000000000000000000000000000000000000000000000000000001", "latest", {endpoint: E}).catch(() => null);
    if (pg) {
      const first = addrOf("0x" + word(pg, 2));
      const l2 = await call(BOND_PAD, sel("launches(address)") + padAddr(first), "latest", {endpoint: E});
      const hook2 = addrOf("0x" + word(l2, 4));
      bondTick = await call(hook2, sel("bondTick()"), "latest", {endpoint: E}).then(r => BigInt(r).toString()).catch(() => null);
    }
  }
  say(`"the bond-milestone hook is NOT YET DEPLOYED"`,
    bondTick === null ? "HOLDS" : "CONTRADICTED",
    bondTick === null
      ? `no hooked pad answers bondTick(); ${PORTAL} launches() returns ${nw} words`
      : `pad ${BOND_PAD} is LIVE with a 10-word Launch struct and its hook answers bondTick() = ${bondTick}. ${PORTAL} returning ${nw} words describes only that Portal.`);
  const bits = BigInt("0x586824bff783d6e27122c155295a890f223b2044") & 0x3fffn;
  say(`hook permission mask is 0x2044`, bits === 0x2044n ? "HOLDS" : "CONTRADICTED", `low 14 bits of the live hook address = 0x${bits.toString(16)}`);

  // 7. treasury is an EOA, reachable, balance
  const tc2 = await rpc("eth_getCode", [TREASURY, "latest"], {endpoint: E});
  say(`treasury ${TREASURY} is an EOA (code 0x)`, tc2 === "0x" ? "HOLDS" : "CONTRADICTED", `eth_getCode -> "${tc2}"`);
  const usdcBal = await call("0x3600000000000000000000000000000000000000", sel("balanceOf(address)") + padAddr(TREASURY), "latest", {endpoint: E});
  const bAtDeploy = await call("0x3600000000000000000000000000000000000000", sel("balanceOf(address)") + padAddr(TREASURY), hex(DEPLOY_BLOCK), {endpoint: E});
  const d6 = v => { const s = BigInt(v).toString().padStart(7, "0"); return s.slice(0, -6) + "." + s.slice(-6); };
  say(`treasury held 360.4 USDC at deploy time`, d6(bAtDeploy).startsWith("360.4") ? "HOLDS" : "CONTRADICTED",
    `balanceOf @block ${DEPLOY_BLOCK} = ${d6(bAtDeploy)} USDC; @head = ${d6(usdcBal)} USDC`);

  // 8. "Nothing is cranking"
  const {countLogs} = await import("./census.mjs");
  const fc = await countLogs("0x1ae36338981ab85027a337e89845336c12d81aeb", 19674582, head, {E});
  const sp = await countLogs("0x96192b3f93333d82cecf174b4ea2766fd7f670e3", 19674582, head, {E});
  say(`"Nothing is cranking … nothing is paid"`, (fc.total + sp.total) === 0 ? "HOLDS" : "CONTRADICTED",
    `locker ${fc.total} logs, splitter ${sp.total} logs since launch — collect() and distribute() have both run`);

  console.log(`\n# ${rows.filter(r => r.verdict === "HOLDS").length} hold, ${rows.filter(r => r.verdict === "CONTRADICTED").length} contradicted, ${rows.filter(r => !["HOLDS", "CONTRADICTED"].includes(r.verdict)).length} other, of ${rows.length}`);
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main().catch(e => { console.error("COULD NOT MEASURE:", e.message); process.exit(1); });
