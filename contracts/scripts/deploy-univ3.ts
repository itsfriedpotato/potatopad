import { ethers, network } from "hardhat";
import * as fs from "fs";
import * as path from "path";

import FactoryArtifact from "@uniswap/v3-core/artifacts/contracts/UniswapV3Factory.sol/UniswapV3Factory.json";
import NPMArtifact from "@uniswap/v3-periphery/artifacts/contracts/NonfungiblePositionManager.sol/NonfungiblePositionManager.json";
import QuoterV2Artifact from "@uniswap/v3-periphery/artifacts/contracts/lens/QuoterV2.sol/QuoterV2.json";
import SwapRouter02Artifact from "./vendor/SwapRouter02.json";

/**
 * Bootstraps a complete Uniswap V3 stack on a chain that has none, plus a
 * wrapped-native token to pair against.
 *
 * WHY THIS EXISTS
 * ---------------
 * PotatoPad's pads are Uniswap V3 contracts: they call factory.createPool,
 * IUniswapV3Pool.swap with their own callback, and the NFT position manager. A
 * chain without V3 cannot host a launch at all.
 *
 * Arc ships no Uniswap. Verified on Arc testnet (chainId 5042002): the canonical
 * v3 factory, NPM, SwapRouter02 and Quoter all return empty code, and so does the
 * canonical v4 PoolManager. A third-party v3 fork does exist there, but its
 * factory owner can call setFeeProtocol and divert up to 25% of the swap fees
 * that are our creator/treasury revenue, so we deploy our own.
 *
 * Robinhood testnet (46630) is in the same position and this script works there
 * too.
 *
 * WHAT IT DEPLOYS
 * ---------------
 *   WrappedNative        wraps the chain's gas token 1:1 (the "WETH" slot)
 *   UniswapV3Factory     v3-core
 *   NonfungiblePositionManager  v3-periphery, what PotatoFeeLocker holds
 *   SwapRouter02         frontend in-app trading (vendored artifact)
 *   QuoterV2             frontend price quotes
 *
 * NOTE the deployed pools have no external liquidity or routing: no aggregator
 * or other frontend indexes this deployment, so the in-app trade widget is the
 * only venue for tokens launched against it.
 *
 * Env overrides:
 *   WRAPPED_NAME    wrapped-native token name    (default: chain-derived)
 *   WRAPPED_SYMBOL  wrapped-native token symbol  (default: chain-derived)
 *
 * Run: npx hardhat run scripts/deploy-univ3.ts --network arcTestnet
 */

/**
 * Sensible wrapped-native naming per chain. Arc's gas token is USDC, so calling
 * its wrapper "WETH" would be actively misleading in every wallet and explorer.
 */
const WRAPPED_DEFAULTS: Record<number, { name: string; symbol: string }> = {
  5042002: { name: "Wrapped USDC", symbol: "WUSDC" },
  46630: { name: "Wrapped Ether", symbol: "WETH" },
};

// The pad hardcodes the 1% tier protocol-wide (POOL_FEE_TIER in web/lib/config.ts
// and POOL_FEE in the pads). A factory without it enabled cannot host a launch.
const REQUIRED_FEE_TIER = 10_000;

async function main() {
  const [deployer] = await ethers.getSigners();
  const chainId = Number((await ethers.provider.getNetwork()).chainId);
  const fallback = WRAPPED_DEFAULTS[chainId] ?? { name: "Wrapped Ether", symbol: "WETH" };
  const wrappedName = process.env.WRAPPED_NAME || fallback.name;
  const wrappedSymbol = process.env.WRAPPED_SYMBOL || fallback.symbol;

  console.log(`network:  ${network.name} (chainId ${chainId})`);
  console.log(`deployer: ${deployer.address}`);
  console.log(`balance:  ${ethers.formatEther(await ethers.provider.getBalance(deployer.address))}`);
  console.log(`wrapped:  ${wrappedName} (${wrappedSymbol})\n`);

  // 1. Wrapped native. Everything downstream takes its address, so it goes first.
  const wrapped = await (
    await ethers.getContractFactory("WrappedNative")
  ).deploy(wrappedName, wrappedSymbol);
  await wrapped.waitForDeployment();
  const weth = wrapped.target as string;
  console.log(`WrappedNative:              ${weth}`);

  // 2. v3-core factory. Ships with the 0.05% / 0.30% / 1% tiers already enabled.
  const factoryC = await (await ethers.getContractFactoryFromArtifact(FactoryArtifact)).deploy();
  await factoryC.waitForDeployment();
  const factory = factoryC.target as string;
  console.log(`UniswapV3Factory:           ${factory}`);

  // 3. NonfungiblePositionManager(_factory, _WETH9, _tokenDescriptor). The
  //    descriptor only renders NFT SVG art; zero is fine and avoids pulling in
  //    the NFTDescriptor library and its linked bytecode.
  const npmC = await (
    await ethers.getContractFactoryFromArtifact(NPMArtifact)
  ).deploy(factory, weth, ethers.ZeroAddress);
  await npmC.waitForDeployment();
  const npm = npmC.target as string;
  console.log(`NonfungiblePositionManager: ${npm}`);

  // 4. SwapRouter02(_factoryV2, factoryV3, _positionManager, _WETH9) — no V2 here,
  //    so zero. The vendored JSON isn't a full hardhat artifact, so build the
  //    contract factory straight from its abi + bytecode.
  const routerC = await new ethers.ContractFactory(
    SwapRouter02Artifact.abi,
    SwapRouter02Artifact.bytecode,
    deployer,
  ).deploy(ethers.ZeroAddress, factory, npm, weth);
  await routerC.waitForDeployment();
  const swapRouter = routerC.target as string;
  console.log(`SwapRouter02:               ${swapRouter}`);

  // 5. QuoterV2(_factory, _WETH9).
  const quoterC = await (
    await ethers.getContractFactoryFromArtifact(QuoterV2Artifact)
  ).deploy(factory, weth);
  await quoterC.waitForDeployment();
  const quoter = quoterC.target as string;
  console.log(`QuoterV2:                   ${quoter}\n`);

  // Verify the stack is self-consistent before anyone deploys a pad against it.
  // A half-wired periphery fails much later and much more confusingly, inside a
  // launch transaction.
  const factoryRead = new ethers.Contract(
    factory,
    ["function feeAmountTickSpacing(uint24) view returns (int24)", "function owner() view returns (address)"],
    deployer,
  );
  const tickSpacing = await factoryRead.feeAmountTickSpacing(REQUIRED_FEE_TIER);
  if (tickSpacing === 0n) {
    throw new Error(`factory has no ${REQUIRED_FEE_TIER} fee tier enabled; the pad hardcodes it`);
  }
  const npmRead = new ethers.Contract(
    npm,
    ["function factory() view returns (address)", "function WETH9() view returns (address)"],
    deployer,
  );
  const [npmFactory, npmWeth] = await Promise.all([npmRead.factory(), npmRead.WETH9()]);
  if (npmFactory.toLowerCase() !== factory.toLowerCase()) {
    throw new Error(`NPM.factory() ${npmFactory} != deployed factory ${factory}`);
  }
  if (npmWeth.toLowerCase() !== weth.toLowerCase()) {
    throw new Error(`NPM.WETH9() ${npmWeth} != deployed wrapped native ${weth}`);
  }
  const factoryOwner = await factoryRead.owner();
  console.log(`checks: 1% tier tickSpacing=${tickSpacing}, NPM wiring OK`);
  console.log(`factory owner: ${factoryOwner} (us — nobody else can setFeeProtocol on our pools)\n`);

  const out = {
    network: network.name,
    chainId,
    deployer: deployer.address,
    wrappedNative: { address: weth, name: wrappedName, symbol: wrappedSymbol },
    v3Factory: factory,
    positionManager: npm,
    swapRouter,
    quoter,
    feeTier: REQUIRED_FEE_TIER,
  };
  const file = path.join(__dirname, `../deployments.univ3.${network.name}.json`);
  fs.writeFileSync(file, JSON.stringify(out, null, 2));
  console.log(`wrote ${file}`);

  console.log(`\n── export these before running deploy-curve.ts ──`);
  console.log(`  ARC_V3_FACTORY=${factory}`);
  console.log(`  ARC_V3_NPM=${npm}`);
  console.log(`  ARC_WRAPPED_NATIVE=${weth}`);
  console.log(`\n── then into web/.env ──`);
  console.log(`  (swapRouter and quoter go in the web/lib/config.ts CHAINS entry)`);
  console.log(`  swapRouter: "${swapRouter}"`);
  console.log(`  quoter:     "${quoter}"`);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
