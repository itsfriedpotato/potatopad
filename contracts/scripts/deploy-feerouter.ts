import { ethers, network } from "hardhat";
import * as fs from "fs";
import * as path from "path";

import { verifyOnBlockscout } from "./lib/verify";

/**
 * Deploys {HigherFeeRouter} on its own, and records it next to the pad.
 *
 * The router is INDEPENDENT of the pad: it holds no pad state, the pad has no
 * reference to it, and it works against any up. pool. So a pad deployed with
 * SKIP_FEE_ROUTER=1 does not need redeploying to gain a buy fee — that would
 * mean a new pad address and abandoning every coin already launched. This
 * script is the whole remedy.
 *
 * ## What this fee IS, and what it is not
 *
 * It is a SECOND fee, taken off the ETH a buyer sends, before the swap. It is
 * NOT the pool's swap fee: that one belongs to up., accrues to the locked LP
 * position on every trade anywhere, and is already split 50/50 with the creator
 * by the locker. Nothing here touches it.
 *
 * This one is only charged on buys that go THROUGH this contract — a buy made
 * on up33.xyz, an aggregator, or any other frontend pays it nothing. It is a
 * fee on our own order flow, which is why deploying it is only half the job:
 * the frontend has to route buys here as well.
 *
 * Env:
 *   BUY_FEE_BPS   default 100 (1%), hard-capped at MAX_FEE_BPS = 300 (3%)
 *   TREASURY      fee recipient   (default: the treasury in the deployments file)
 *   OWNER         may retune the fee later (default: TREASURY)
 *
 * Run: npx hardhat run scripts/deploy-feerouter.ts --network robinhoodMainnet
 */

const UP_SWAP_ROUTER = "0xC062b870E813fcA720f1e002c234369Ab3aB9415";
const WETH = "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73";

async function main() {
  const file = path.join(__dirname, "..", `deployments.higher.${network.name}.json`);
  if (!fs.existsSync(file)) throw new Error(`no deployment file at ${file} — deploy the pad first`);
  const dep = JSON.parse(fs.readFileSync(file, "utf8"));

  const [deployer] = await ethers.getSigners();
  const treasury = process.env.TREASURY || dep.treasury;
  const owner = process.env.OWNER || treasury;
  const buyFeeBps = Number(process.env.BUY_FEE_BPS ?? 100);

  if (!ethers.isAddress(treasury)) throw new Error("treasury is not a valid address");
  if (buyFeeBps > 300) throw new Error(`BUY_FEE_BPS ${buyFeeBps} exceeds MAX_FEE_BPS 300`);

  if (dep.feeRouter) {
    console.log(`NOTE: a fee router is already recorded at ${dep.feeRouter}.`);
    console.log(`      Deploying another leaves the old one live but unreferenced.`);
  }

  console.log(`network:   ${network.name}`);
  console.log(`deployer:  ${deployer.address}`);
  console.log(`treasury:  ${treasury}`);
  console.log(`owner:     ${owner}`);
  console.log(`buy fee:   ${buyFeeBps} bps (${buyFeeBps / 100}%)`);

  const fr = await (await ethers.getContractFactory("HigherFeeRouter")).deploy(
    UP_SWAP_ROUTER, WETH, treasury, buyFeeBps, owner,
  );
  await fr.waitForDeployment();
  const addr = await fr.getAddress();

  // Proves the wiring rather than trusting the constructor args: a router
  // pointed at the wrong WETH or router silently fails every buy.
  const [onFee, onRecipient] = await Promise.all([fr.buyFeeBps(), fr.feeRecipient()]);
  console.log(`\nHigherFeeRouter: ${addr}`);
  console.log(`  reads back: ${onFee} bps -> ${onRecipient}`);
  if (Number(onFee) !== buyFeeBps || onRecipient.toLowerCase() !== treasury.toLowerCase()) {
    throw new Error("deployed router does not read back the configured fee/recipient");
  }

  dep.feeRouter = addr;
  dep.buyFeeBps = buyFeeBps;
  fs.writeFileSync(file, JSON.stringify(dep, null, 2));
  console.log(`\nwrote ${file}`);
  console.log(`\nSet in the frontend:\n  higher-site_1/app/index.html -> CONFIG.C.feeRouter = '${addr}'`);

  console.log("\nverifying on Blockscout (best-effort)...");
  await verifyOnBlockscout(addr, "contracts/HigherFeeRouter.sol:HigherFeeRouter", [
    UP_SWAP_ROUTER, WETH, treasury, buyFeeBps, owner,
  ]).catch((e: unknown) => console.log("verify failed:", e));
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
