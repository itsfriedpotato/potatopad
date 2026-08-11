import { ethers, network } from "hardhat";

/**
 * Prints exactly what {deploy-higher.ts} is about to do, and spends nothing.
 *
 * Every value below is one a deploy bakes in permanently or derives an address
 * from, and each has a failure mode that only shows up afterwards:
 *
 *   - a treasury typo sends every future fee somewhere unrecoverable
 *   - an owner typo hands the blacklist to a stranger, or to nobody
 *   - a deployer with no gas fails halfway, leaving a token factory deployed
 *     and a pad that is not, which burns the predicted address
 *   - the wrong tick spacing produces a pad that works perfectly and earns 70%
 *     less, forever, with nothing to notice
 *
 * Run: npx hardhat run scripts/preflight-higher.ts --network robinhoodMainnet
 */

const DEFAULT_TREASURY = "0xd3358b1F39A6a71911c6e33717D185F99d43e80d";
const CL_FACTORY = "0x1ac9dB4a2608ba45D6127B1737949b51Bb54B7F3";
const TICK_SPACING = 2000;
const EXPECTED_FEE = 10_000; // 1% in hundredths of a bip

async function main() {
  const [deployer] = await ethers.getSigners();
  if (!deployer) throw new Error("no signer: set DEPLOYER_PRIVATE_KEY in contracts/.env");

  const treasury = process.env.TREASURY || DEFAULT_TREASURY;
  const owner = process.env.OWNER || treasury;
  const startFdv = process.env.START_FDV || "1.3";
  const bondFdv = process.env.BOND_FDV || "23";
  const skipRouter = process.env.SKIP_FEE_ROUTER === "1";

  const bal = await ethers.provider.getBalance(deployer.address);
  const nonce = await deployer.getNonce();
  // The pad is the deployer's SECOND transaction: the token factory goes first.
  const padAddr = ethers.getCreateAddress({ from: deployer.address, nonce: nonce + 1 });

  console.log(`network:    ${network.name} (chainId ${(await ethers.provider.getNetwork()).chainId})`);
  console.log(`deployer:   ${deployer.address}`);
  console.log(`  balance:  ${ethers.formatEther(bal)} ETH${bal === 0n ? "   <-- CANNOT DEPLOY" : ""}`);
  console.log(`  nonce:    ${nonce}`);
  console.log(`treasury:   ${treasury}${treasury === DEFAULT_TREASURY ? "   <-- DEFAULT (potato.fm's)" : ""}`);
  console.log(`owner:      ${owner}${process.env.OWNER ? "" : "   <-- defaulted to treasury"}`);
  console.log(`fdv:        open ${startFdv} ETH -> bond ${bondFdv} ETH  (snaps to the 2000 grid)`);
  console.log(`fee router: ${skipRouter ? "SKIPPED" : `deploying at ${process.env.BUY_FEE_BPS || "100"} bps`}`);
  console.log(`pad will be: ${padAddr}`);

  // The one check worth spending a call on. Spacing -> fee is a property of the
  // deployed factory, not of the protocol, so it is verified rather than assumed.
  const factory = new ethers.Contract(
    CL_FACTORY,
    ["function tickSpacingToFee(int24) view returns (uint24)"],
    ethers.provider,
  );
  const fee = await factory.tickSpacingToFee(TICK_SPACING);
  const ok = Number(fee) === EXPECTED_FEE;
  console.log(`\nup. factory: spacing ${TICK_SPACING} -> ${Number(fee) / 10_000}%  ${ok ? "OK" : "WRONG TIER, DO NOT DEPLOY"}`);

  const problems: string[] = [];
  if (bal === 0n) problems.push("deployer has no ETH");
  if (!ok) problems.push("tick spacing 2000 is not the 1% tier on this factory");
  if (!ethers.isAddress(treasury) || treasury === ethers.ZeroAddress) problems.push("treasury is not a valid address");
  if (treasury.toLowerCase() === deployer.address.toLowerCase()) {
    console.log("\nnote: treasury == deployer. Legal, but it means the hot key that signs\n      this deploy is also the address every fee accrues to.");
  }

  console.log(problems.length ? `\nBLOCKED:\n  - ${problems.join("\n  - ")}` : "\nready to deploy.");
  if (problems.length) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
