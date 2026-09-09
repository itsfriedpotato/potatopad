#!/usr/bin/env node
/**
 * ONE - the object graph of the JOAN launch, from chain reads only.
 *
 * 🔴 THE DEPLOYED PORTAL'S `Launch` STRUCT IS 9 FIELDS, NOT THE 10 THIS
 * REPOSITORY'S SOURCE DECLARES AT HEAD. `tickBond` belongs to the bond-milestone
 * hook that DEPLOYED.md itself records as NOT YET DEPLOYED. Decoding the live
 * return against the repo's struct reads one word past the end and throws. That
 * is the first place this instrument was wrong: it trusted source over chain.
 */
import {rpc, call, hex, num, ENDPOINTS, addrOf, padAddr, padUint} from "./rpc.mjs";
import {fileURLToPath} from "node:url";
import {keccak256} from "../hook-salt-miner/keccak256.mjs";

const enc = new TextEncoder();
export const H = (b) => "0x" + [...b].map(x => x.toString(16).padStart(2, "0")).join("");
export const sig = (s) => H(keccak256(enc.encode(s)));
export const sel = (s) => sig(s).slice(0, 10);

export const PORTAL = "0x7A17Ab0106C46C0be30623F3EB7F299CC0058338";
export const LAUNCH_BLOCK = 19674581;

export const word = (d, i) => d.slice(2).slice(i * 64, (i + 1) * 64);
export const words = (d) => (d.length - 2) / 64;
export const int24 = (w) => { let v = BigInt("0x" + w.slice(-6)); if (v >= 0x800000n) v -= 0x1000000n; return v; };
export const ep = () => process.env.ARC_RPC_URL || ENDPOINTS[0];

export async function rd(to, s, dec = "raw", E = ep()) {
  try {
    const r = await call(to, sel(s), "latest", {endpoint: E});
    if (r === "0x") return "<empty return — no such function on the deployed code>";
    if (dec === "addr") return addrOf(r);
    if (dec === "uint") return BigInt(r).toString();
    if (dec === "bool") return BigInt(r) === 1n;
    if (dec === "int24") return int24(word(r, 0)).toString();
    if (dec === "str") {
      const off = Number(BigInt("0x" + word(r, 0))) / 32;
      const len = Number(BigInt("0x" + word(r, off)));
      return Buffer.from(word(r, off + 1).slice(0, len * 2), "hex").toString();
    }
    return r;
  } catch (e) { return `<REVERT: ${e.message}>`; }
}

export async function readLaunch(token, E = ep()) {
  const L = await call(PORTAL, sel("launches(address)") + padAddr(token), "latest", {endpoint: E});
  const nw = words(L);
  const g = {
    _returnedWords: nw,
    creator: addrOf("0x" + word(L, 0)),
    tickStart: int24(word(L, 1)),
    tokenIsToken0: BigInt("0x" + word(L, 2)) === 1n,
    locker: addrOf("0x" + word(L, 3)),
    hook: addrOf("0x" + word(L, 4)),
    splitter: addrOf("0x" + word(L, 5)),
    buyTaxBps: Number(BigInt("0x" + word(L, 6))),
    sellTaxBps: Number(BigInt("0x" + word(L, 7))),
    positionId: BigInt("0x" + word(L, 8)),
  };
  g.tickBond = nw >= 10 ? int24(word(L, 9)) : null;
  return g;
}

export const HOOK_FLAGS = [
  [1 << 13, "BEFORE_INITIALIZE"], [1 << 12, "AFTER_INITIALIZE"],
  [1 << 11, "BEFORE_ADD_LIQUIDITY"], [1 << 10, "AFTER_ADD_LIQUIDITY"],
  [1 << 9, "BEFORE_REMOVE_LIQUIDITY"], [1 << 8, "AFTER_REMOVE_LIQUIDITY"],
  [1 << 7, "BEFORE_SWAP"], [1 << 6, "AFTER_SWAP"],
  [1 << 5, "BEFORE_DONATE"], [1 << 4, "AFTER_DONATE"],
  [1 << 3, "BEFORE_SWAP_RETURNS_DELTA"], [1 << 2, "AFTER_SWAP_RETURNS_DELTA"],
  [1 << 1, "AFTER_ADD_LIQUIDITY_RETURNS_DELTA"], [1 << 0, "AFTER_REMOVE_LIQUIDITY_RETURNS_DELTA"],
];

async function main() {
  const E = ep();
  const chainId = await rpc("eth_chainId", [], {endpoint: E});
  const head = num(await rpc("eth_blockNumber", [], {endpoint: E}));
  console.log(`# ENDPOINT THAT ANSWERED: ${E}`);
  console.log(`  eth_chainId     ${chainId} = ${num(chainId)}`);
  console.log(`  eth_blockNumber ${head.toLocaleString("en-US")}`);
  console.log();

  console.log(`## POPULATION — the class before any conclusion about it`);
  const tokenCount = BigInt(await call(PORTAL, sel("tokenCount()"), "latest", {endpoint: E}));
  console.log(`  Portal ${PORTAL}`);
  console.log(`  tokenCount()            ${tokenCount}                    [eth_call ${sel("tokenCount()")} @latest]`);
  const page = await call(PORTAL, sel("getTokens(uint256,uint256)") + padUint(0) + padUint(50), "latest", {endpoint: E});
  const n = Number(BigInt("0x" + word(page, 1)));
  const tokens = [];
  for (let i = 0; i < n; i++) tokens.push(addrOf("0x" + word(page, 2 + i)));
  console.log(`  getTokens(0,50)         ${n} -> ${tokens.join(", ")}   [eth_call ${sel("getTokens(uint256,uint256)")}]`);
  console.log(`  PROVENANCE: two independent Portal reads, live, at head ${head}. n = ${n}.`);
  console.log();

  const token = tokens[0];
  const g = await readLaunch(token, E);
  console.log(`## launches(${token})   [eth_call ${sel("launches(address)")}]`);
  console.log(`  returned words          ${g._returnedWords}   <- repo source at HEAD declares 10 fields; chain returns ${g._returnedWords}`);
  for (const [k, v] of Object.entries(g)) if (k !== "_returnedWords")
    console.log(`  ${k.padEnd(22)} ${v === null ? "ABSENT ON THE DEPLOYED STRUCT" : v}`);
  console.log();

  console.log(`## TOKEN ${token}`);
  for (const [s, d] of [["name()", "str"], ["symbol()", "str"], ["decimals()", "uint"], ["totalSupply()", "uint"]])
    console.log(`  ${s.padEnd(22)} ${await rd(token, s, d, E)}   [eth_call ${sel(s)}]`);
  for (const s of ["rewardTracker()", "launchConfig()", "portal()", "hook()", "locker()", "splitter()", "poolManager()", "quoteAsset()"])
    console.log(`  ${s.padEnd(22)} ${await rd(token, s, "addr", E)}   [eth_call ${sel(s)}]`);
  console.log();

  const poolId = await call(PORTAL, sel("poolIdFor(address,address)") + padAddr(token) + padAddr(g.hook), "latest", {endpoint: E});
  console.log(`## POOL`);
  console.log(`  poolIdFor(token,hook)   ${poolId}   [eth_call ${sel("poolIdFor(address,address)")}]`);
  const fees = await call(PORTAL, sel("totalFeeBpsOf(address)") + padAddr(token), "latest", {endpoint: E});
  console.log(`  totalFeeBpsOf(token)    onBuy=${BigInt("0x" + word(fees, 0))}  onSell=${BigInt("0x" + word(fees, 1))}   [eth_call ${sel("totalFeeBpsOf(address)")}]`);
  console.log();

  console.log(`## HOOK ${g.hook}`);
  const bits = BigInt(g.hook) & 0x3fffn;
  console.log(`  low 14 address bits     0x${bits.toString(16).padStart(4, "0")} (${bits})`);
  const set = HOOK_FLAGS.filter(([m]) => bits & BigInt(m)).map(([, nm]) => nm);
  for (const nm of set) console.log(`    SET   ${nm}`);
  if (!set.length) console.log(`    (none set)`);
  const hcode = await rpc("eth_getCode", [g.hook, "latest"], {endpoint: E});
  console.log(`  runtime code size       ${(hcode.length - 2) / 2} bytes`);
  console.log();

  for (const [nm, a] of [["locker", g.locker], ["splitter", g.splitter], ["token", token]]) {
    const c = await rpc("eth_getCode", [a, "latest"], {endpoint: E});
    console.log(`  ${nm.padEnd(10)} ${a}  code ${(c.length - 2) / 2} bytes`);
  }
  console.log();
  console.log("JSON " + JSON.stringify({endpoint: E, head, token, poolId, ...Object.fromEntries(Object.entries(g).map(([k, v]) => [k, typeof v === "bigint" ? v.toString() : v]))}));
}
// 🔴 fileURLToPath, NEVER `file://${argv[1]}` — this tree sits under a directory
// with a SPACE in its name, so import.meta.url is percent-encoded (`Agent%20Mac`)
// and a string compare silently never matches. The whole script then no-ops.
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main().catch(e => { console.error("MEASUREMENT FAILED:", e.message, e.body ?? ""); process.exit(1); });
