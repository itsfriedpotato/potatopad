/**
 * LOCAL-ONLY setup for the poor-keeper OPERATIONAL E2E.
 *
 * Adapted from scripts/test-poor-e2e.ts: deploys the full stack (WETH, Uniswap
 * V3 factory/NPM/router, PoorRegistry(deployer=keeper), both factories,
 * PotatoCurvePad with poor mode), launches ONE poor token, and trades the exact
 * same three-wallet history (alice=net loser -> POOR, bob=free-bag winner ->
 * NONE, fresh=below trade floor) plus a churner.
 *
 * It DELIBERATELY does NOT classify or push any tiers — that is the ACTUAL
 * keeper's job (web/scripts/poor-keeper.mts). This script only builds the world
 * and records the addresses.
 *
 * The ONE local-specific trick: the keeper hardcodes the mainnet WETH address
 *   0x0bd7d308f8e1639fab988df18a8011f41eacad73
 * and its log-scan classifier matches each pool Swap's ETH leg against it. On a
 * normal local deploy WETH lands at a random address, so the keeper would decode
 * ZERO eth legs and classify everyone trades=0. We therefore place a fully
 * functional WETH9 at that exact address via hardhat_setCode (+ copy storage
 * slots 0-2 so name/symbol/decimals read correctly) and wire the whole stack to
 * it. This is a SETUP-side cheatcode, NOT a change to keeper logic.
 *
 * Run: npx hardhat run scripts/local-poor-keeper-setup.ts --network localhost
 *      (start `npx hardhat node` first). Writes addresses to $SETUP_OUT (json).
 */
import { writeFileSync } from "fs";
import { ethers, network } from "hardhat";

import FactoryArtifact from "@uniswap/v3-core/artifacts/contracts/UniswapV3Factory.sol/UniswapV3Factory.json";
import NPMArtifact from "@uniswap/v3-periphery/artifacts/contracts/NonfungiblePositionManager.sol/NonfungiblePositionManager.json";
import RouterArtifact from "@uniswap/v3-periphery/artifacts/contracts/SwapRouter.sol/SwapRouter.json";

const E = 10n ** 18n;
const TOTAL_SUPPLY = 1_000_000_000n * E;
const MAX_WALLET = TOTAL_SUPPLY / 50n;
const POOL_FEE = 10_000;
const START_FDV = 3n * E;
const BOND_FDV = 75n * E;
const ANTI_SNIPE = 10;
const NO_META = { imageURI: "", website: "", twitter: "", telegram: "" };
const eth = (s: string) => ethers.parseEther(s);

// The keeper's hardcoded mainnet WETH (web/scripts/poor-keeper.mts + lib/poor/classify.ts).
const KEEPER_WETH = "0x0bd7d308f8e1639fab988df18a8011f41eacad73";

async function buy(buyer: any, tokenAddr: string, value: bigint, router: any, weth: string) {
  const deadline = (await ethers.provider.getBlock("latest"))!.timestamp + 600;
  return router.connect(buyer).exactInputSingle(
    {
      tokenIn: weth, tokenOut: tokenAddr, fee: POOL_FEE, recipient: buyer.address,
      deadline, amountIn: value, amountOutMinimum: 0, sqrtPriceLimitX96: 0,
    },
    { value },
  );
}

async function sellAll(seller: any, token: any, tokenAddr: string, router: any, weth: string) {
  const bal = await token.balanceOf(seller.address);
  if (bal === 0n) return;
  await token.connect(seller).approve(router.target, bal);
  const deadline = (await ethers.provider.getBlock("latest"))!.timestamp + 600;
  await router.connect(seller).exactInputSingle(
    {
      tokenIn: tokenAddr, tokenOut: weth, fee: POOL_FEE, recipient: seller.address,
      deadline, amountIn: bal, amountOutMinimum: 0, sqrtPriceLimitX96: 0,
    },
  );
}

async function main() {
  if (network.name !== "localhost" && network.name !== "hardhat") {
    throw new Error("run against a local node (--network localhost)");
  }
  const [deployer, treasury, creator, alice, bob, fresh, churner] = await ethers.getSigners();

  // ── place a functional WETH9 at the keeper's hardcoded address ──
  // Deploy a throwaway WETH9 to harvest its exact runtime code + storage, then
  // clone both onto KEEPER_WETH via hardhat cheatcodes (no deployer nonce spent).
  const tmpWeth = await (await ethers.getContractFactory("WETH9")).deploy();
  await tmpWeth.waitForDeployment();
  const wethCode = await ethers.provider.getCode(tmpWeth.target);
  await ethers.provider.send("hardhat_setCode", [KEEPER_WETH, wethCode]);
  for (const slot of [0, 1, 2]) {
    const v = await ethers.provider.getStorage(tmpWeth.target, slot);
    await ethers.provider.send("hardhat_setStorageAt", [
      KEEPER_WETH,
      "0x" + slot.toString(16),
      v,
    ]);
  }
  const weth = await ethers.getContractAt("WETH9", KEEPER_WETH);
  if ((await weth.decimals()) !== 18n) throw new Error("WETH decimals not 18 after setCode");
  if ((await ethers.provider.getCode(KEEPER_WETH)) === "0x") throw new Error("WETH code not set");

  // ── deploy Uniswap + registry + factories + pad (weth = KEEPER_WETH) ──
  const v3Factory = await (await ethers.getContractFactoryFromArtifact(FactoryArtifact)).deploy();
  const npm = await (
    await ethers.getContractFactoryFromArtifact(NPMArtifact)
  ).deploy(v3Factory.target, KEEPER_WETH, ethers.ZeroAddress);
  const router = await (
    await ethers.getContractFactoryFromArtifact(RouterArtifact)
  ).deploy(v3Factory.target, KEEPER_WETH);
  const registry = await (await ethers.getContractFactory("PoorRegistry")).deploy(deployer.address);

  const nonce = await deployer.getNonce();
  const padAddr = ethers.getCreateAddress({ from: deployer.address, nonce: nonce + 2 });
  const lockerAddr = ethers.getCreateAddress({ from: padAddr, nonce: 1 });
  const tokenFactory = await (await ethers.getContractFactory("PotatoTokenFactory")).deploy(
    padAddr, npm.target, lockerAddr, KEEPER_WETH, TOTAL_SUPPLY, MAX_WALLET, ANTI_SNIPE,
  );
  const poorFactory = await (await ethers.getContractFactory("PotatoPoorTokenFactory")).deploy(
    padAddr, npm.target, lockerAddr, KEEPER_WETH, registry.target, TOTAL_SUPPLY, MAX_WALLET, ANTI_SNIPE,
  );
  const pad = await (
    await ethers.getContractFactory("PotatoCurvePad")
  ).deploy(
    treasury.address, START_FDV, BOND_FDV, ANTI_SNIPE,
    v3Factory.target, npm.target, KEEPER_WETH,
    deployer.address, [], registry.target, tokenFactory.target, poorFactory.target,
  );
  await pad.waitForDeployment();
  if (pad.target.toString().toLowerCase() !== padAddr.toLowerCase()) {
    throw new Error(`pad address mismatch: ${pad.target} != ${padAddr}`);
  }

  // ── launch the Poor token ──
  const tokenAddr: string = await pad
    .connect(creator)
    .createPoorToken.staticCall("Sprout", "SPRT", NO_META, ethers.id("Sprout"), 0);
  await pad.connect(creator).createPoorToken("Sprout", "SPRT", NO_META, ethers.id("Sprout"), 0);
  const token = await ethers.getContractAt("PotatoPoorToken", tokenAddr);
  if ((await token.isPoorToken()) !== true) throw new Error("token is not a poor token");

  // ── history (identical to test-poor-e2e): alice loses, bob free-bags, fresh single, churner ──
  for (let i = 0; i < 3; i++) await buy(alice, tokenAddr, eth("0.01"), router, KEEPER_WETH);
  for (let i = 0; i < 2; i++) await buy(bob, tokenAddr, eth("0.005"), router, KEEPER_WETH);
  await buy(fresh, tokenAddr, eth("0.01"), router, KEEPER_WETH);
  const gift = TOTAL_SUPPLY / 200n; // 0.5% of supply, 0-cost -> reads as wealth
  await token.connect(alice).transfer(bob.address, gift);
  await buy(churner, tokenAddr, eth("0.02"), router, KEEPER_WETH);
  await sellAll(churner, token, tokenAddr, router, KEEPER_WETH);

  // age the chain past the tiny local age floor
  for (let i = 0; i < 8; i++) await ethers.provider.send("evm_mine");

  const info = await pad.curves(tokenAddr);
  const nonceAfterSetup = await deployer.getNonce();
  const head = await ethers.provider.getBlockNumber();

  const out = {
    chainId: Number((await ethers.provider.getNetwork()).chainId),
    head,
    weth: KEEPER_WETH,
    registry: registry.target.toString(),
    pad: pad.target.toString(),
    poorToken: tokenAddr,
    pool: info.pool,
    router: router.target.toString(),
    npm: npm.target.toString(),
    deployer: deployer.address,
    treasury: treasury.address,
    creator: creator.address,
    alice: alice.address,
    bob: bob.address,
    fresh: fresh.address,
    churner: churner.address,
    nonceAfterSetup,
    totalSupply: TOTAL_SUPPLY.toString(),
    poorCap: ((TOTAL_SUPPLY * 250n) / 10_000n).toString(),
  };

  console.log("\n──────── LOCAL POOR-KEEPER E2E SETUP READY ────────");
  console.log(JSON.stringify(out, null, 2));
  const outPath = process.env.SETUP_OUT;
  if (outPath) {
    writeFileSync(outPath, JSON.stringify(out, null, 2));
    console.log(`\nwrote handoff -> ${outPath}`);
  }
  console.log("\nNOTE: NO tiers pushed. The keeper must discover + classify + write them.");
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
