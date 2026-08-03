/**
 * Launches the first (or any) "Give the Poor Mode" token directly on-chain —
 * no frontend needed. This is step 2 of the rollout: the site stays pointed at
 * the old pad, so the token is invisible on potato.fm until the web config is
 * repointed (step 3). It IS live and tradeable on-chain from this moment.
 *
 * Env:
 *   POOR_PAD          the NEW curve pad address (from deploy-curve.ts output)  [required]
 *   TOKEN_NAME        default "Give The Poor"
 *   TOKEN_SYMBOL      default "POOR"
 *   TOKEN_IMAGE       ipfs:// image URI (default "")
 *   TOKEN_WEBSITE     default ""
 *   TOKEN_TWITTER     default ""
 *   TOKEN_TELEGRAM    default ""
 *   CREATOR_FEE_BPS   creator cut of total fees, 0-4999 (default 0 = holders
 *                     take the entire creator half — the on-brand choice)
 *   DEV_BUY_ETH       optional dev buy in ETH (default 0) — capped at 1% of
 *                     supply like every wallet in this mode; more reverts.
 *
 * Run: npx hardhat run scripts/mint-poor.ts --network robinhoodMainnet
 */
import { ethers } from "hardhat";

const PAD = process.env.POOR_PAD ?? "";
const NAME = process.env.TOKEN_NAME ?? "Give The Poor";
const SYMBOL = process.env.TOKEN_SYMBOL ?? "POOR";
const META = {
  imageURI: process.env.TOKEN_IMAGE ?? "",
  website: process.env.TOKEN_WEBSITE ?? "",
  twitter: process.env.TOKEN_TWITTER ?? "",
  telegram: process.env.TOKEN_TELEGRAM ?? "",
};
const CREATOR_FEE_BPS = Number(process.env.CREATOR_FEE_BPS ?? "0");
const DEV_BUY = ethers.parseEther(process.env.DEV_BUY_ETH ?? "0");

async function main() {
  if (!ethers.isAddress(PAD)) throw new Error("POOR_PAD is required (the NEW curve pad)");
  const [creator] = await ethers.getSigners();
  console.log(`pad:     ${PAD}`);
  console.log(`creator: ${creator.address} (${ethers.formatEther(await ethers.provider.getBalance(creator.address))} ETH)`);
  console.log(`launch:  "${NAME}" $${SYMBOL}, creatorFee ${CREATOR_FEE_BPS} bps, dev buy ${ethers.formatEther(DEV_BUY)} ETH`);

  const pad = await ethers.getContractAt("PotatoCurvePad", PAD);
  const salt = ethers.randomBytes(32);

  const tokenAddr: string = await pad
    .connect(creator)
    .createPoorToken.staticCall(NAME, SYMBOL, META, salt, CREATOR_FEE_BPS, { value: DEV_BUY });
  const tx = await pad.connect(creator).createPoorToken(NAME, SYMBOL, META, salt, CREATOR_FEE_BPS, { value: DEV_BUY });
  const rcpt = await tx.wait();
  console.log(`\ntx: ${rcpt!.hash} (block ${rcpt!.blockNumber})`);

  // Verify wiring on-chain, not just the receipt.
  const token = await ethers.getContractAt("PotatoPoorToken", tokenAddr);
  const [info, isPoor, terms, registry] = await Promise.all([
    pad.curves(tokenAddr),
    token.isPoorToken(),
    pad.rewardTerms(tokenAddr),
    token.poorRegistry(),
  ]);
  console.log(`\ntoken:      ${tokenAddr}`);
  console.log(`pool:       ${info.pool}`);
  console.log(`positionId: ${info.positionId}`);
  console.log(`isPoorToken: ${isPoor}`);
  console.log(`registry:    ${registry}`);
  console.log(`rewardTerms: enabled=${terms.enabled}, creatorFeeBps=${terms.creatorFeeBps}`);
  if (!isPoor) throw new Error("launched token is NOT a poor token — wrong pad?");
  console.log(`\nPoorTokenLaunched confirmed. The keeper will discover it from the event.`);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
