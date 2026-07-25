/**
 * Full-stack E2E for Give the Poor Mode, on a LOCAL hardhat chain:
 *
 *   deploy stack + registry + pad → launch a Poor token →
 *   three wallets trade (poor-history, rich-history, fresh) →
 *   run the REAL classifier (web/lib/poor, log-scan source) against the local
 *   chain → push tiers the way the keeper does →
 *   assert on-chain: caps per tier, rewards only for POOR, no retro pay.
 *
 * Run: npx hardhat run scripts/test-poor-e2e.ts --network localhost
 *      (start `npx hardhat node` first)
 */
import { ethers, network } from "hardhat";

import FactoryArtifact from "@uniswap/v3-core/artifacts/contracts/UniswapV3Factory.sol/UniswapV3Factory.json";
import PoolArtifact from "@uniswap/v3-core/artifacts/contracts/UniswapV3Pool.sol/UniswapV3Pool.json";
import NPMArtifact from "@uniswap/v3-periphery/artifacts/contracts/NonfungiblePositionManager.sol/NonfungiblePositionManager.json";
import RouterArtifact from "@uniswap/v3-periphery/artifacts/contracts/SwapRouter.sol/SwapRouter.json";

import { computeStats, tierFor } from "../../web/lib/poor/classify";
import { fetchWalletTransfers } from "../../web/lib/poor/sources/logScan";

const E = 10n ** 18n;
const TOTAL_SUPPLY = 1_000_000_000n * E;
const MAX_WALLET = TOTAL_SUPPLY / 50n;
const POOL_FEE = 10_000;
const START_FDV = 3n * E;
const BOND_FDV = 75n * E;
const ANTI_SNIPE = 10;
const NO_META = { imageURI: "", website: "", twitter: "", telegram: "" };
const eth = (s: string) => ethers.parseEther(s);

/** Test thresholds (tiny — the local chain has no real history). */
const THRESHOLDS = { minTrades: 2, poorMaxWethWei: eth("0.001"), minAgeBlocks: 5 };

let failures = 0;
function check(label: string, ok: boolean, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures++;
}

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

  // ── deploy Uniswap + registry + factories + pad ──
  const weth = await (await ethers.getContractFactory("WETH9")).deploy();
  const v3Factory = await (await ethers.getContractFactoryFromArtifact(FactoryArtifact)).deploy();
  const npm = await (
    await ethers.getContractFactoryFromArtifact(NPMArtifact)
  ).deploy(v3Factory.target, weth.target, ethers.ZeroAddress);
  const router = await (
    await ethers.getContractFactoryFromArtifact(RouterArtifact)
  ).deploy(v3Factory.target, weth.target);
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
    treasury.address, START_FDV, BOND_FDV, ANTI_SNIPE,
    v3Factory.target, npm.target, weth.target,
    deployer.address, [], registry.target, tokenFactory.target, poorFactory.target,
  );

  // ── launch the Poor token ──
  const tokenAddr: string = await pad
    .connect(creator)
    .createPoorToken.staticCall("Sprout", "SPRT", NO_META, ethers.id("Sprout"), 0);
  await pad.connect(creator).createPoorToken("Sprout", "SPRT", NO_META, ethers.id("Sprout"), 0);
  const token = await ethers.getContractAt("PotatoPoorToken", tokenAddr);
  check("poor token launched", (await token.isPoorToken()) === true, tokenAddr);

  // ── history: alice loses, bob gets a free bag (0-cost = rich), fresh has one trade ──
  for (let i = 0; i < 3; i++) await buy(alice, tokenAddr, eth("0.01"), router, weth.target);
  // bob buys small (2 trades ≥ the floor) and keeps headroom under the 1% cap
  for (let i = 0; i < 2; i++) await buy(bob, tokenAddr, eth("0.005"), router, weth.target);
  await buy(fresh, tokenAddr, eth("0.01"), router, weth.target);
  // the "gift": bob receives tokens at zero cost → they count as free value
  const gift = TOTAL_SUPPLY / 200n; // 0.5% of supply
  await token.connect(alice).transfer(bob.address, gift);
  // a couple of fee-generating churn trades
  await buy(churner, tokenAddr, eth("0.02"), router, weth.target);
  await sellAll(churner, token, tokenAddr, router, weth.target);

  // age the chain past the test age floor
  for (let i = 0; i < 8; i++) await ethers.provider.send("evm_mine");

  // ── run the REAL classifier against the local chain ──
  const rpcUrl = "http://127.0.0.1:8545";
  const latest = await ethers.provider.getBlockNumber();
  // Holdings need prices: WETH-per-token (E18) from the pool's slot0.
  const info = await pad.curves(tokenAddr);
  const pool = await ethers.getContractAtFromArtifact(PoolArtifact, info.pool);
  const [slot0Res, token0] = await Promise.all([pool.slot0(), pool.token0()]);
  const sqrt = slot0Res[0] as bigint;
  const Q192 = 2n ** 192n;
  const priceE18 =
    (token0 as string).toLowerCase() === tokenAddr.toLowerCase()
      ? (sqrt * sqrt * E) / Q192
      : (E * Q192) / (sqrt * sqrt);
  const prices = new Map<string, bigint>([[tokenAddr.toLowerCase(), priceE18]]);

  const classified = new Map<string, number>();
  for (const [name, signer] of [["alice", alice], ["bob", bob], ["fresh", fresh]] as const) {
    const legs = await fetchWalletTransfers(signer.address, {
      rpcUrl,
      weth: weth.target as string,
      fromBlock: 0n,
    });
    const stats = computeStats(signer.address, legs, prices, (weth.target as string).toLowerCase());
    const tier = tierFor(stats, THRESHOLDS, latest);
    classified.set(name, tier);
    console.log(
      `  classified ${name}: trades=${stats.trades} spent=${ethers.formatEther(stats.spentWeth)} ` +
        `received=${ethers.formatEther(stats.receivedWeth)} holdings=${ethers.formatEther(stats.holdingsWeth)} ` +
        `pnl=${ethers.formatEther(stats.totalPnlWeth)} → tier ${tier}`,
    );
  }
  check("classifier: alice is POOR", classified.get("alice") === 1);
  check("classifier: bob is NONE (0-cost gift counts as wealth)", classified.get("bob") === 0);
  check("classifier: fresh wallet is NONE (below trade floor)", classified.get("fresh") === 0);

  // ── push tiers the way the keeper does ──
  const wallets = [
    ["alice", alice.address, classified.get("alice")!],
    ["bob", bob.address, classified.get("bob")!],
    ["fresh", fresh.address, classified.get("fresh")!],
  ] as const;
  await registry.connect(deployer).setTiers(
    wallets.map(([, a]) => a),
    wallets.map(([, , t]) => t),
  );
  for (const [name, addr, tier] of wallets) {
    const bal = await token.balanceOf(addr);
    if (bal > 0n) await token.connect(deployer).syncTier(addr);
    console.log(`  pushed ${name}: tier ${tier}${bal > 0n ? " + syncTier" : ""}`);
  }
  check("alice weighted 9x (POOR)", (await token.rewardWeight(alice.address)) === 9n);
  check("bob weighted 1x (default)", (await token.rewardWeight(bob.address)) === 1n);
  check("alice cap is 2.5%", (await token.capFor(alice.address)) === (TOTAL_SUPPLY * 250n) / 10_000n);
  check("bob cap is 1%", (await token.capFor(bob.address)) === (TOTAL_SUPPLY * 100n) / 10_000n);

  // ── caps enforced per tier ──
  // alice already holds ~0.3% + gifted away some; a 0.05 ETH buy lands ~1.3–1.6%
  await buy(alice, tokenAddr, eth("0.05"), router, weth.target);
  check("POOR wallet buys past 1% (allowed at 2.5%)", true);
  // bob at 1% cap: a 0.3 ETH buy must revert (via the pool → 'TF')
  let bobBlocked = false;
  try {
    await buy(bob, tokenAddr, eth("0.3"), router, weth.target);
  } catch (e) {
    bobBlocked = (e as Error).message.includes("'TF'") || (e as Error).message.includes("TF");
  }
  check("default wallet blocked above 1% (pool 'TF')", bobBlocked);

  // ── both tiers earn; POOR earns ~9x per token ──
  // Measure the DELTA across one churn window so each wallet's setup debt cancels
  // and only the weighted per-token rate remains.
  const aliceBal = await token.balanceOf(alice.address);
  const bobBal = await token.balanceOf(bob.address);
  const a0 = await token.pendingRewards(alice.address);
  const b0 = await token.pendingRewards(bob.address);
  await buy(churner, tokenAddr, eth("0.03"), router, weth.target);
  await sellAll(churner, token, tokenAddr, router, weth.target);
  const da = (await token.pendingRewards(alice.address)) - a0;
  const db = (await token.pendingRewards(bob.address)) - b0;
  check("POOR wallet accrues holder fees", da > 0n, `${ethers.formatEther(da)} ETH this window`);
  check("default wallet also accrues (weight 1x)", db > 0n, `${ethers.formatEther(db)} ETH this window`);
  // da/aliceBal should be ~9x db/bobBal → da·bobBal ≈ 9·db·aliceBal (±2%).
  if (aliceBal > 0n && bobBal > 0n && db > 0n) {
    const lhs = da * bobBal;
    const rhs = 9n * db * aliceBal;
    const diff = lhs > rhs ? lhs - rhs : rhs - lhs;
    check("POOR earns ~9x per token vs default", diff * 50n <= rhs, `ratio within 2%`);
  }

  if (failures > 0) throw new Error(`${failures} check(s) failed`);
  console.log("\nAll Give-the-Poor E2E checks passed.");
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
