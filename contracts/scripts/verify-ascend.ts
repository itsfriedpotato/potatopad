import { ethers, network } from "hardhat";
import * as fs from "fs";
import * as path from "path";

import { verifyOnBlockscout } from "./lib/verify";

/**
 * Re-runs Blockscout source verification for a higher.fm deploy.
 *
 * `deploy-higher.ts` verifies as its last step, but that step is best-effort by
 * design: it must never be able to undo a good deploy, so it swallows failures.
 * The cost of that choice is that a deploy can succeed while leaving unverified
 * contracts behind, which is exactly what happened. This script is the retry, and
 * it is safe to run as many times as needed.
 *
 * Everything comes from the deployment JSON the deploy wrote, so the constructor
 * arguments are the ones actually used rather than re-derived from env vars that
 * may have changed since. That matters: Blockscout matches on the ABI-encoded
 * args, so a single wrong value produces a partial match or an outright failure.
 *
 * Sends NO transactions.
 *
 *   npx hardhat run scripts/verify-higher.ts --network robinhoodMainnet
 */

const TOTAL_SUPPLY = ethers.parseEther("1000000000");

async function main() {
  const file = path.join(__dirname, `../deployments.higher.${network.name}.json`);
  if (!fs.existsSync(file)) {
    throw new Error(
      `No deployment file at ${file}. Run scripts/deploy-higher.ts first, or pass the ` +
        `right --network (this one is '${network.name}').`,
    );
  }
  const d = JSON.parse(fs.readFileSync(file, "utf8"));
  const startFdv = BigInt(d.startFdv);
  const bondFdv = BigInt(d.bondFdv);

  console.log(`network:  ${network.name}`);
  console.log(`pad:      ${d.curvePad}`);
  console.log(`locker:   ${d.locker}\n`);

  // Order mirrors the deploy so a partial run is easy to reason about.
  await verifyOnBlockscout(d.tokenFactory, "contracts/HigherTokenFactory.sol:HigherTokenFactory", [
    d.curvePad, d.positionManager, d.locker, d.weth, TOTAL_SUPPLY,
  ]);
  await verifyOnBlockscout(d.curvePad, "contracts/HigherCurvePad.sol:HigherCurvePad", [
    d.treasury, startFdv, bondFdv, d.clFactory, d.positionManager, d.weth,
    d.owner, d.bannedSeed, d.tokenFactory,
  ]);
  await verifyOnBlockscout(d.locker, "contracts/HigherFeeLocker.sol:HigherFeeLocker", [
    d.positionManager, d.weth, d.treasury,
  ]);
  if (d.feeRouter) {
    await verifyOnBlockscout(d.feeRouter, "contracts/HigherFeeRouter.sol:HigherFeeRouter", [
      // The fee router takes up.'s SwapRouter, which the pad does not record
      // because it never calls it. Read it back off the contract so this cannot
      // drift from what was deployed.
      await (await ethers.getContractAt("HigherFeeRouter", d.feeRouter)).upRouter(),
      d.weth, d.treasury, d.buyFeeBps, d.owner,
    ]);
  }

  console.log(
    `\nCheck each one at ${
      network.name === "robinhoodMainnet" ? "https://robinhoodchain.blockscout.com/address/" : ""
    }<address>?tab=contract — a verified contract shows its source, not just bytecode.`,
  );
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
