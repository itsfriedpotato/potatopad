import { ethers } from "hardhat";
import * as fs from "fs";
import * as path from "path";

/**
 * Fee-redirect tool: send a coin's FUTURE creator-fee stream to a new wallet
 * (e.g. hand a dev their fees).
 *
 * Owner-only: the signer MUST be the curve pad's owner (the treasury wallet by
 * default) — the same gate as set-treasury-share.ts.
 *
 * Future-only: fees accrued so far are collected and paid to the CURRENT creator
 * first (the redirect can never claw back already-earned fees), then every new
 * fee lands with `to`.
 *
 * Rewards coins: this redirects the CREATOR's cut ONLY. The holder-rewards stream
 * is protected on-chain and is never touched by a redirect. (Unlike
 * set-treasury-share, which is locked for rewards coins, redirectFees works.)
 *
 * Reset: TO=0x0000000000000000000000000000000000000000 sends the stream back to
 * the original creator.
 *
 * The signer must be the OWNER (your treasury wallet). hardhat's robinhoodMainnet
 * is configured with the DEPLOYER key, so set OWNER_PRIVATE_KEY to sign as the
 * owner for this run without touching the deployer config (the key stays local):
 *   OWNER_PRIVATE_KEY=0x<treasury>  TOKEN=0xcoin  TO=0xdev \
 *     npx hardhat run scripts/redirect-fees.ts --network robinhoodMainnet
 */

const DEPLOY = JSON.parse(
  fs.readFileSync(path.join(__dirname, "..", "deployments.curve.robinhoodMainnet.json"), "utf8"),
) as { curvePad: string };

const PAD_ABI = [
  "function owner() view returns (address)",
  "function locker() view returns (address)",
  "function curves(address) view returns (address creator,address pool,uint256 positionId,bool bonded)",
];
const LOCKER_ABI = ["function redirectFees(uint256 tokenId, address to)"];

async function main() {
  const token = process.env.TOKEN;
  const to = process.env.TO;
  if (!token || !/^0x[0-9a-fA-F]{40}$/.test(token)) throw new Error("set TOKEN=0x... (the coin)");
  if (!to || !/^0x[0-9a-fA-F]{40}$/.test(to)) {
    throw new Error("set TO=0x... (the new recipient; the zero address resets to the creator)");
  }

  // redirectFees is OWNER-only (your treasury wallet), but hardhat's
  // robinhoodMainnet signs with the DEPLOYER key. OWNER_PRIVATE_KEY lets you sign
  // as the owner for this run without changing the deployer config.
  const [defaultSigner] = await ethers.getSigners();
  const signer = process.env.OWNER_PRIVATE_KEY
    ? new ethers.Wallet(process.env.OWNER_PRIVATE_KEY, ethers.provider)
    : defaultSigner;
  // Defaults to the current curve pad. Set PAD=0x... to target a LEGACY pad
  // (older launches live on their own pad + locker, e.g. Blue Chip on 0x94085E…).
  const padAddr = process.env.PAD || DEPLOY.curvePad;
  const pad = await ethers.getContractAt(PAD_ABI, padAddr);
  const owner: string = await pad.owner();
  if ((await signer.getAddress()).toLowerCase() !== owner.toLowerCase()) {
    throw new Error(`signer ${await signer.getAddress()} is not the pad owner ${owner}`);
  }
  const locker = await ethers.getContractAt(LOCKER_ABI, await pad.locker(), signer);

  const c = await pad.curves(token);
  if (c.creator === ethers.ZeroAddress) {
    throw new Error(`${token} is not a launch on this pad (${padAddr})`);
  }
  const posId: bigint = c.positionId;

  console.log(`redirect: ${token}`);
  console.log(`  position:        ${posId}`);
  console.log(`  current creator: ${c.creator}  (gets fees accrued so far, paid first)`);
  console.log(`  new recipient:   ${to}  (gets all fees from here on)\n`);

  const tx = await locker.redirectFees(posId, to);
  console.log(`sent: ${tx.hash}`);
  const rc = await tx.wait();
  console.log(`confirmed in block ${rc?.blockNumber}. Future creator fees now go to ${to}.`);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
