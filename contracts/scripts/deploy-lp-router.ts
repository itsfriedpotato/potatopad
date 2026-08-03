import { ethers, network } from "hardhat";
import * as fs from "fs";
import * as path from "path";

import { verifyOnBlockscout } from "./lib/verify";

/**
 * Deploys {PotatoLPRouter} — the immutable, non-owning fee router in front of the
 * Uniswap v3 NonfungiblePositionManager that PotatoPad's LP terminal routes adds,
 * removes and fee-claims through. It skims a disclosed platform fee (feeBps, hard-
 * capped at 10%) on the WETH/ETH side and pays it to the treasury, minting/returning
 * everything else directly to the user. treasury and feeBps are immutable.
 *
 * Defaults are Robinhood Chain mainnet's live Uniswap v3 stack + PotatoPad treasury,
 * so a bare `--network robinhoodMainnet` reproduces the intended production wiring.
 * Every value is env-overridable for other chains.
 *
 *   NPM        Uniswap v3 NonfungiblePositionManager (default: Robinhood)
 *   WETH       wrapped native paired against (default: Robinhood WETH9)
 *   TREASURY   fee recipient                 (default: PotatoPad treasury)
 *   FEE_BPS    platform fee in basis points  (default: 100 = 1%; must be ≤ 1000)
 *
 * Run: npx hardhat run scripts/deploy-lp-router.ts --network robinhoodMainnet
 */
const DEFAULTS = {
  npm: "0x73991a25C818Bf1f1128dEAaB1492D45638DE0D3",
  weth: "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73",
  treasury: "0xd3358b1F39A6a71911c6e33717D185F99d43e80d",
  feeBps: 100,
};

async function main() {
  const [deployer] = await ethers.getSigners();
  const npm = process.env.NPM || DEFAULTS.npm;
  const weth = process.env.WETH || DEFAULTS.weth;
  const treasury = process.env.TREASURY || DEFAULTS.treasury;
  const feeBps = Number(process.env.FEE_BPS ?? DEFAULTS.feeBps);

  if (!Number.isInteger(feeBps) || feeBps < 0 || feeBps > 1000) {
    throw new Error(`FEE_BPS must be an integer in [0, 1000] (≤ 10%); got ${process.env.FEE_BPS}`);
  }
  for (const [k, v] of Object.entries({ npm, weth, treasury })) {
    if (!ethers.isAddress(v)) throw new Error(`${k} is not a valid address: ${v}`);
  }

  console.log(`network:  ${network.name} (chainId ${(await ethers.provider.getNetwork()).chainId})`);
  console.log(`deployer: ${deployer.address}`);
  console.log(`balance:  ${ethers.formatEther(await ethers.provider.getBalance(deployer.address))}`);
  console.log(`NPM:      ${npm}`);
  console.log(`WETH:     ${weth}`);
  console.log(`treasury: ${treasury}`);
  console.log(`feeBps:   ${feeBps} (${feeBps / 100}%)\n`);

  const router = await (await ethers.getContractFactory("PotatoLPRouter")).deploy(npm, weth, treasury, feeBps);
  await router.waitForDeployment();
  const address = router.target as string;
  const deployBlock = (await router.deploymentTransaction()?.wait())?.blockNumber ?? 0;

  // Read the immutables back and assert they match what we intended — a wrong
  // constructor arg bakes into an immutable contract with no way to fix it.
  const [onNpm, onWeth, onTreasury, onFee] = await Promise.all([
    router.npm(),
    router.weth(),
    router.treasury(),
    router.feeBps(),
  ]);
  const eq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  if (!eq(onNpm, npm) || !eq(onWeth, weth) || !eq(onTreasury, treasury) || Number(onFee) !== feeBps) {
    throw new Error(
      `on-chain immutables mismatch: npm=${onNpm} weth=${onWeth} treasury=${onTreasury} feeBps=${onFee}`,
    );
  }

  console.log(`PotatoLPRouter: ${address}`);
  console.log(`deploy block:   ${deployBlock}`);
  console.log(`immutables verified: npm/weth/treasury/feeBps all match\n`);
  console.log(`Set this before building the frontend:`);
  console.log(`  NEXT_PUBLIC_LP_ROUTER_ADDRESS_${(network.name || "").toUpperCase()}=${address}`);

  const out = {
    network: network.name,
    lpRouter: address,
    deployBlock,
    npm,
    weth,
    treasury,
    feeBps,
    maxPositions: Number(await router.MAX_POSITIONS()),
  };
  const file = path.join(__dirname, `../deployments.lprouter.${network.name}.json`);
  fs.writeFileSync(file, JSON.stringify(out, null, 2));
  console.log(`\nwrote ${file}`);

  // Best-effort self-verify on the chain's Blockscout (never throws; skipped on
  // local chains). Passes the exact constructor args for a full-match verify.
  const isLocal = network.name === "hardhat" || network.name === "localhost";
  if (!isLocal) {
    console.log(`\nverifying on ${network.name} Blockscout (best-effort)...`);
    await verifyOnBlockscout(address, "contracts/PotatoLPRouter.sol:PotatoLPRouter", [npm, weth, treasury, feeBps]);
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
