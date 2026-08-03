/**
 * Hands the PoorRegistry over to the dedicated keeper wallet.
 * Needed because deploy-curve.ts was run WITHOUT POOR_KEEPER set, so the
 * registry was deployed with the deployer as owner. One cheap tx; the registry
 * address (and everything pointing at it) stays the same — syncTier reads
 * owner() live, so the new keeper works immediately everywhere.
 *
 * Env:
 *   POOR_REGISTRY  default: the deployed 0x0f2E34b92A7A1B369581E1031Cd685c260df3296
 *   POOR_KEEPER    default: the intended keeper 0x0292903D72b8dbc973E8F8b3d0621C822cba836a
 *
 * Run: npx hardhat run scripts/transfer-registry-owner.ts --network robinhoodMainnet
 */
import { ethers } from "hardhat";

const REGISTRY = process.env.POOR_REGISTRY ?? "0x0f2E34b92A7A1B369581E1031Cd685c260df3296";
const KEEPER = process.env.POOR_KEEPER ?? "0x0292903D72b8dbc973E8F8b3d0621C822cba836a";

async function main() {
  const [deployer] = await ethers.getSigners();
  const registry = await ethers.getContractAt("PoorRegistry", REGISTRY);
  const before = await registry.owner();
  console.log(`registry: ${REGISTRY}`);
  console.log(`owner now: ${before}`);
  if (before.toLowerCase() !== deployer.address.toLowerCase()) {
    throw new Error(`signer ${deployer.address} is not the registry owner — nothing to do`);
  }
  if (before.toLowerCase() === KEEPER.toLowerCase()) {
    console.log("already owned by the keeper — nothing to do");
    return;
  }
  const tx = await registry.transferOwnership(KEEPER);
  await tx.wait();
  const after = await registry.owner();
  console.log(`owner after: ${after}`);
  if (after.toLowerCase() !== KEEPER.toLowerCase()) throw new Error("transfer failed");
  console.log(`\nRegistry ownership transferred to the keeper wallet.`);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
