import { ethers } from "hardhat";
import * as fs from "fs";
import * as path from "path";

/**
 * Treasury-share tool: set the treasury's cut of a coin's future WETH fees, so
 * a specific dev keeps more (e.g. treasury 10% => the dev keeps 90%).
 *
 * Owner-only: the signer MUST be the curve pad's owner (the treasury wallet by
 * default). Standard launches only (reward tokens are skipped). Future-only:
 * fees accrued so far are paid out at the current split first.
 *
 * Two ways to point it:
 *
 *   # one specific coin
 *   TOKEN=0xcoin  TREASURY_BPS=1000 \
 *     npx hardhat run scripts/set-treasury-share.ts --network robinhoodMainnet
 *
 *   # EVERY coin a dev has launched on the curve pad
 *   DEV=0xdev     TREASURY_BPS=1000 \
 *     npx hardhat run scripts/set-treasury-share.ts --network robinhoodMainnet
 *
 * TREASURY_BPS is the TREASURY's share in basis points: 1000 = 10% treasury /
 * 90% dev. 5000 (the default) is 50/50. 0 = dev keeps everything.
 *
 * NOTE: this sets EXISTING coins. A dev's FUTURE launches don't inherit the rate
 * automatically — re-run after they launch a new one.
 */

const DEPLOY = JSON.parse(
  fs.readFileSync(path.join(__dirname, "..", "deployments.curve.robinhoodMainnet.json"), "utf8"),
) as { curvePad: string; deployBlock?: number };

const PAD_ABI = [
  "function owner() view returns (address)",
  "function locker() view returns (address)",
  "function curves(address) view returns (address creator,address pool,uint256 positionId,bool bonded)",
  "event TokenCreated(address indexed token, address indexed creator, string name, string symbol, address pool, string imageURI, string website, string twitter, string telegram)",
];
const LOCKER_ABI = [
  "function treasuryShareBps(uint256) view returns (uint256)",
  "function rewardConfig(uint256) view returns (address token, uint16 creatorBps)",
  "function setTreasuryShare(uint256 tokenId, uint16 treasuryBps)",
];

async function main() {
  const token = process.env.TOKEN;
  const dev = process.env.DEV;
  const bps = Number(process.env.TREASURY_BPS);
  if (!token && !dev) throw new Error("set TOKEN=0x... (one coin) or DEV=0x... (all a dev's coins)");
  if (token && dev) throw new Error("set only ONE of TOKEN or DEV");
  if (!Number.isInteger(bps) || bps < 0 || bps > 10_000) {
    throw new Error("set TREASURY_BPS to an integer 0..10000 (1000 = 10% treasury / 90% dev)");
  }

  const [signer] = await ethers.getSigners();
  const pad = await ethers.getContractAt(PAD_ABI, DEPLOY.curvePad);
  const owner: string = await pad.owner();
  if ((await signer.getAddress()).toLowerCase() !== owner.toLowerCase()) {
    throw new Error(`signer ${await signer.getAddress()} is not the pad owner ${owner}`);
  }
  const locker = await ethers.getContractAt(LOCKER_ABI, await pad.locker(), signer);

  // Resolve the target coin list.
  let tokens: string[];
  if (token) {
    if (!/^0x[0-9a-fA-F]{40}$/.test(token)) throw new Error("bad TOKEN address");
    tokens = [token];
  } else {
    if (!/^0x[0-9a-fA-F]{40}$/.test(dev!)) throw new Error("bad DEV address");
    // creator is topic[2] of TokenCreated — filter directly.
    const logs = await pad.queryFilter(pad.filters.TokenCreated(null, dev), DEPLOY.deployBlock ?? 0);
    tokens = logs.map((l: any) => l.args.token as string);
    console.log(`dev ${dev} launched ${tokens.length} coin(s) on the curve pad`);
    if (tokens.length === 0) return;
  }

  console.log(`setting treasury share to ${bps} bps (${bps / 100}% treasury / ${100 - bps / 100}% dev)\n`);

  for (const t of tokens) {
    const c = await pad.curves(t);
    if (c.creator === ethers.ZeroAddress) {
      console.log(`  ${t}  SKIP (not a curve-pad launch)`);
      continue;
    }
    const posId: bigint = c.positionId;
    const rc = await locker.rewardConfig(posId);
    if (rc.token !== ethers.ZeroAddress) {
      console.log(`  ${t}  SKIP (holder-rewards coin; its split is locked)`);
      continue;
    }
    const before = await locker.treasuryShareBps(posId);
    if (Number(before) === bps) {
      console.log(`  ${t}  already ${bps} bps, unchanged`);
      continue;
    }
    const tx = await locker.setTreasuryShare(posId, bps);
    await tx.wait();
    console.log(`  ${t}  ${before} -> ${bps} bps  (${tx.hash})`);
  }
  console.log("\ndone.");
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
