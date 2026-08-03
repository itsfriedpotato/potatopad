/**
 * One-shot local environment for clicking through "Give the Poor Mode" in the
 * browser (localhost:3000/create) — the production rehearsal without mainnet.
 *
 * Deploys, on a fresh `npx hardhat node`:
 *   WETH9 + Uniswap V3 factory + NPM, PoorRegistry (keeper = account #0),
 *   both token factories, the curve pad WITH poor mode, SwapRouter02 + QuoterV2
 *   (what the site's TradeWidget talks to), then prints the exact
 *   web/.env.local block and the MetaMask setup.
 *
 * Usage:
 *   terminal 1:  npx hardhat node
 *   terminal 2:  npx hardhat run scripts/local-poor-env.ts --network localhost
 */
import { ethers } from "hardhat";

import FactoryArtifact from "@uniswap/v3-core/artifacts/contracts/UniswapV3Factory.sol/UniswapV3Factory.json";
import NPMArtifact from "@uniswap/v3-periphery/artifacts/contracts/NonfungiblePositionManager.sol/NonfungiblePositionManager.json";
import RouterArtifact from "./vendor/SwapRouter02.json";
import QuoterArtifact from "@uniswap/v3-periphery/artifacts/contracts/lens/QuoterV2.sol/QuoterV2.json";

const TOTAL_SUPPLY = ethers.parseEther("1000000000");
const MAX_WALLET = TOTAL_SUPPLY / 50n;
const START_FDV = ethers.parseEther("1.3");
const BOND_FDV = ethers.parseEther("23");
const ANTI_SNIPE = 10; // short locally — the window passes in seconds

async function main() {
  const [deployer] = await ethers.getSigners();

  // ── Uniswap stack ──
  const weth = await (await ethers.getContractFactory("WETH9")).deploy();
  const v3Factory = await (await ethers.getContractFactoryFromArtifact(FactoryArtifact)).deploy();
  const npm = await (
    await ethers.getContractFactoryFromArtifact(NPMArtifact)
  ).deploy(v3Factory.target, weth.target, ethers.ZeroAddress);

  // ── registry + factories + curve pad (same wiring as deploy-curve.ts) ──
  const registry = await (await ethers.getContractFactory("PoorRegistry")).deploy(deployer.address);
  const nonce = await deployer.getNonce();
  const padAddr = ethers.getCreateAddress({ from: deployer.address, nonce: nonce + 2 });
  const lockerAddr = ethers.getCreateAddress({ from: padAddr, nonce: 1 });
  const tokenFactory = await (await ethers.getContractFactory("PotatoTokenFactory")).deploy(
    padAddr, npm.target, lockerAddr, weth.target, TOTAL_SUPPLY, MAX_WALLET, ANTI_SNIPE,
  );
  const poorFactory = await (await ethers.getContractFactory("PotatoPoorTokenFactory")).deploy(
    padAddr, npm.target, lockerAddr, weth.target, registry.target, TOTAL_SUPPLY, MAX_WALLET, ANTI_SNIPE,
  );
  const pad = await (
    await ethers.getContractFactory("PotatoCurvePad")
  ).deploy(
    deployer.address, START_FDV, BOND_FDV, ANTI_SNIPE,
    v3Factory.target, npm.target, weth.target,
    deployer.address, [], registry.target, tokenFactory.target, poorFactory.target,
  );
  const locker = await pad.locker();

  // ── router + quoter (in-app trading in the UI) ──
  const router = await new ethers.ContractFactory(
    RouterArtifact.abi,
    RouterArtifact.bytecode,
    deployer,
  ).deploy(ethers.ZeroAddress, v3Factory.target, npm.target, weth.target);
  await router.waitForDeployment();
  const quoter = await (
    await ethers.getContractFactoryFromArtifact(QuoterArtifact)
  ).deploy(v3Factory.target, weth.target);
  await quoter.waitForDeployment();

  const line = "─".repeat(66);
  console.log(`\n${line}`);
  console.log("  LOCAL POOR-MODE ENV READY");
  console.log(line);
  console.log("\n  paste into web/.env.local:\n");
  console.log(`NEXT_PUBLIC_CURVE_PAD_ADDRESS_LOCALHOST=${pad.target}`);
  console.log(`NEXT_PUBLIC_WETH_ADDRESS_LOCALHOST=${weth.target}`);
  console.log(`NEXT_PUBLIC_SWAP_ROUTER_LOCALHOST=${router.target}`);
  console.log(`NEXT_PUBLIC_QUOTER_LOCALHOST=${quoter.target}`);
  console.log(`\n  poor registry (for the optional local keeper run):`);
  console.log(`  ${registry.target}`);
  console.log(`\n  then:  cd web && npm run dev   →   http://localhost:3000/create`);
  console.log(`\n  MetaMask:`);
  console.log(`    network   Localhost 8545 · RPC http://127.0.0.1:8545 · chain id 31337`);
  console.log(`    import key (account #0, funded 10,000 ETH):`);
  console.log(`    0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80`);
  console.log(`\n  Launch on /create with "Give the Poor" selected — the launch tx`);
  console.log(`  goes through the real UI exactly like production.`);
  console.log(line);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
