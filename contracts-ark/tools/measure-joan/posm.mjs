#!/usr/bin/env node
// POSM #180 custody + pool state, from chain reads.
import {fileURLToPath} from "node:url";
import {rpc, call, addrOf, padAddr, padUint} from "./rpc.mjs";
import {sel, PORTAL, word, int24, ep, rd} from "./graph.mjs";

const TOKEN = "0x247d016816e4ccbb2f7c4d510843c6a3b1dd8ef7";
const LOCKER = "0x1ae36338981ab85027a337e89845336c12d81aeb";
const HOOK = "0x586824bff783d6e27122c155295a890f223b2044";
const PM = "0x8366a39cc670b4001a1121b8f6a443a643e40951";
const POOLID = "0x9dda2914b122c5761b3ae2f884726a24c743152cbd350ea2c7c2768b6616dc37";

async function main() {
  const E = ep();
  const posm = addrOf(await call(PORTAL, sel("positionManager()"), "latest", {endpoint: E}));
  console.log(`## POSITION MANAGER (Portal immutable)`);
  console.log(`  Portal.positionManager()   ${posm}   [eth_call ${sel("positionManager()")}]`);
  const c = await rpc("eth_getCode", [posm, "latest"], {endpoint: E});
  console.log(`  code size                  ${(c.length - 2) / 2} bytes`);
  console.log();

  console.log(`## POSM #180 CUSTODY`);
  const owner = addrOf(await call(posm, sel("ownerOf(uint256)") + padUint(180), "latest", {endpoint: E}));
  console.log(`  ownerOf(180)               ${owner}   [eth_call ${sel("ownerOf(uint256)")}]`);
  console.log(`  launches().locker          ${LOCKER}`);
  console.log(`  MATCH                      ${owner.toLowerCase() === LOCKER.toLowerCase() ? "YES — the locker holds the position" : "NO"}`);
  const liq = await call(posm, sel("getPositionLiquidity(uint256)") + padUint(180), "latest", {endpoint: E});
  console.log(`  getPositionLiquidity(180)  ${BigInt(liq)}   [eth_call ${sel("getPositionLiquidity(uint256)")}]`);

  // getPoolAndPositionInfo(uint256) -> (PoolKey, uint256 info)
  const gp = await call(posm, sel("getPoolAndPositionInfo(uint256)") + padUint(180), "latest", {endpoint: E});
  const key = {
    currency0: addrOf("0x" + word(gp, 0)),
    currency1: addrOf("0x" + word(gp, 1)),
    fee: Number(BigInt("0x" + word(gp, 2))),
    tickSpacing: Number(int24(word(gp, 3))),
    hooks: addrOf("0x" + word(gp, 4)),
  };
  const info = BigInt("0x" + word(gp, 5));
  console.log(`  getPoolAndPositionInfo(180) [eth_call ${sel("getPoolAndPositionInfo(uint256)")}]`);
  for (const [k, v] of Object.entries(key)) console.log(`     key.${k.padEnd(12)} ${v}`);
  // PositionInfo packing (v4-periphery): [ poolId 25 bytes | tickUpper int24 | tickLower int24 | hasSubscriber uint8 ]
  const tickLower = Number(BigInt.asIntN(24, (info >> 8n) & 0xffffffn));
  const tickUpper = Number(BigInt.asIntN(24, (info >> 32n) & 0xffffffn));
  console.log(`     info raw          0x${info.toString(16)}`);
  console.log(`     tickLower         ${tickLower}`);
  console.log(`     tickUpper         ${tickUpper}`);
  console.log(`     poolId(upper 25B) 0x${(info >> 56n).toString(16)}`);
  console.log(`     poolIdFor() said  ${POOLID}`);
  console.log();

  console.log(`## POOL STATE — StateView / PoolManager extsload`);
  // slot0 via PoolManager extsload: pools[poolId] slot = keccak(poolId . POOLS_SLOT(6))
  const {keccak256} = await import("../hook-salt-miner/keccak256.mjs");
  const hexToBytes = (h) => Uint8Array.from(h.replace(/^0x/, "").match(/../g).map(x => parseInt(x, 16)));
  const H = (b) => "0x" + [...b].map(x => x.toString(16).padStart(2, "0")).join("");
  const POOLS_SLOT = 6n;
  const pre = hexToBytes(POOLID.slice(2) + POOLS_SLOT.toString(16).padStart(64, "0"));
  const base = H(keccak256(pre));
  const slot0 = await call(PM, sel("extsload(bytes32)") + base.slice(2), "latest", {endpoint: E});
  console.log(`  pools[poolId] base slot    ${base}   (keccak(poolId . uint256(6)))`);
  console.log(`  extsload(slot0)            ${slot0}   [eth_call ${sel("extsload(bytes32)")}]`);
  const s0 = BigInt(slot0);
  if (s0 === 0n) {
    console.log(`  !! slot0 is ZERO at POOLS_SLOT=6 — either the pool is uninitialised or the slot constant is wrong for this deployment.`);
  } else {
    const sqrtP = s0 & ((1n << 160n) - 1n);
    const tick = BigInt.asIntN(24, (s0 >> 160n) & 0xffffffn);
    const protoFee = (s0 >> 184n) & 0xffffffn;
    const lpFee = (s0 >> 208n) & 0xffffffn;
    console.log(`     sqrtPriceX96      ${sqrtP}`);
    console.log(`     tick              ${tick}`);
    console.log(`     protocolFee       ${protoFee}`);
    console.log(`     lpFee             ${lpFee}`);
  }
  const liqSlot = "0x" + (BigInt(base) + 3n).toString(16).padStart(64, "0");
  const pl = await call(PM, sel("extsload(bytes32)") + liqSlot.slice(2), "latest", {endpoint: E});
  console.log(`  extsload(base+3) liquidity ${BigInt(pl)}`);
  console.log();

  console.log(`## BALANCES`);
  for (const [nm, holder] of [["PoolManager", PM], ["locker", LOCKER], ["splitter", "0x96192b3f93333d82cecf174b4ea2766fd7f670e3"],
                              ["hook", HOOK], ["creator", "0xec57c01609cd12813f473e8cbef0e704b2a9fa62"],
                              ["dEaD", "0x000000000000000000000000000000000000dEaD"], ["Portal", PORTAL]]) {
    const b = await call(TOKEN, sel("balanceOf(address)") + padAddr(holder), "latest", {endpoint: E});
    const v = BigInt(b);
    console.log(`  JOAN @ ${nm.padEnd(12)} ${(Number(v) / 1e18).toLocaleString("en-US", {maximumFractionDigits: 6}).padStart(20)}   (${v} wei)`);
  }
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main().catch(e => { console.error("FAILED:", e.message, e.body ?? ""); process.exit(1); });
