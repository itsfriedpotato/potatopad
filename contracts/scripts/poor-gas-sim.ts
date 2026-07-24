import { ethers } from "hardhat";
import FactoryArtifact from "@uniswap/v3-core/artifacts/contracts/UniswapV3Factory.sol/UniswapV3Factory.json";
import NPMArtifact from "@uniswap/v3-periphery/artifacts/contracts/NonfungiblePositionManager.sol/NonfungiblePositionManager.json";
import RouterArtifact from "@uniswap/v3-periphery/artifacts/contracts/SwapRouter.sol/SwapRouter.json";

/**
 * On-chain load sim for "Give the Poor Mode": does per-buy gas stay flat as the
 * crowd grows? Measures gas for buys of a PLAIN token vs a POOR token (both a
 * default-tier buyer and a POOR-tier buyer), across many distinct wallets, and
 * prints whether cost grows with holder count.
 *
 *   npx hardhat run scripts/poor-gas-sim.ts   (local hardhat, no network flag)
 */

const E = 10n ** 18n;
const TOTAL_SUPPLY = 1_000_000_000n * E;
const MAX_WALLET = TOTAL_SUPPLY / 50n;
const POOL_FEE = 10_000;
const START_FDV = 3n * E;
const BOND_FDV = 75n * E;
const ANTI_SNIPE = 5;
const NO_META = { imageURI: "", website: "", twitter: "", telegram: "" };
const salt = (s: string) => ethers.id(s);

async function main() {
  const [deployer, treasury, creator] = await ethers.getSigners();

  // --- real Uniswap V3 + the poor stack (mirrors the test fixture) ---
  const weth = await (await ethers.getContractFactory("WETH9")).deploy();
  const v3Factory = await (await ethers.getContractFactoryFromArtifact(FactoryArtifact)).deploy();
  const npm = await (await ethers.getContractFactoryFromArtifact(NPMArtifact)).deploy(
    v3Factory.target, weth.target, ethers.ZeroAddress,
  );
  const router = await (await ethers.getContractFactoryFromArtifact(RouterArtifact)).deploy(
    v3Factory.target, weth.target,
  );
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
  const pad = await (await ethers.getContractFactory("PotatoCurvePad")).deploy(
    treasury.address, START_FDV, BOND_FDV, ANTI_SNIPE,
    v3Factory.target, npm.target, weth.target,
    deployer.address, ["Scam"], registry.target, tokenFactory.target, poorFactory.target,
  );

  // Launch a PLAIN token and a POOR token.
  const plainAddr: string = await pad.connect(creator).createToken.staticCall("Plain", "PLN", NO_META, salt("plain"));
  await pad.connect(creator).createToken("Plain", "PLN", NO_META, salt("plain"));
  const poorAddr: string = await pad.connect(creator).createPoorToken.staticCall("Poor", "POOR", NO_META, salt("poor"), 0);
  await pad.connect(creator).createPoorToken("Poor", "POOR", NO_META, salt("poor"), 0);
  await mineN(ANTI_SNIPE + 1);

  const poolOf = async (t: string) =>
    ethers.getContractAtFromArtifact(
      (await import("@uniswap/v3-core/artifacts/contracts/UniswapV3Pool.sol/UniswapV3Pool.json")).default as any,
      (await pad.curves(t)).pool,
    );
  void poolOf;

  // Fund N throwaway trader wallets with native ETH.
  const N = 60;
  const wallets: any[] = [];
  for (let i = 0; i < N; i++) {
    const w = ethers.Wallet.createRandom().connect(ethers.provider);
    await ethers.provider.send("hardhat_setBalance", [w.address, "0x3635C9ADC5DEA00000"]); // 1000 ETH
    wallets.push(w);
  }

  // Warm up both pools with a little fee-generating volume so reward accrual
  // reads real feeGrowth (worst case for the poor path). Small, to stay under
  // the 1%/2.5% caps — caps aren't what we're measuring here.
  await buy(router, weth, deployer, plainAddr, ethers.parseEther("0.005"));
  await buy(router, weth, deployer, poorAddr, ethers.parseEther("0.005"));

  // Mark the first half of wallets POOR (tier 1) so their buys hit the settle path.
  const poorWallets = wallets.slice(0, N / 2).map((w) => w.address);
  await registry.setTiers(poorWallets, poorWallets.map(() => 1));

  console.log(`\nMeasuring gas per buy across ${N} distinct wallets (0.02 ETH each).`);
  console.log(`Bars: PLAIN token, POOR token (default-tier buyer), POOR token (POOR-tier buyer).\n`);

  const rows: { i: number; plain: bigint; poorDef: bigint; poorPoor: bigint }[] = [];
  for (let i = 0; i < N; i++) {
    const w = wallets[i];
    const amt = ethers.parseEther("0.005");
    // PLAIN buy
    const gPlain = await gasOf(buy(router, weth, w, plainAddr, amt));
    // POOR buy — wallet i is POOR for i < N/2, default otherwise
    const gPoor = await gasOf(buy(router, weth, w, poorAddr, amt));
    if (i < N / 2) rows.push({ i, plain: gPlain, poorDef: 0n, poorPoor: gPoor });
    else rows.push({ i, plain: gPlain, poorDef: gPoor, poorPoor: 0n });
  }

  const sample = [0, 4, 14, 29, 30, 44, 59].filter((i) => i < N);
  console.log("  buy#   holders    PLAIN gas    POOR gas (tier)");
  for (const i of sample) {
    const r = rows[i];
    const poorGas = i < N / 2 ? r.poorPoor : r.poorDef;
    const tier = i < N / 2 ? "POOR " : "deflt";
    console.log(
      `  ${String(i + 1).padStart(4)}   ${String(i + 1).padStart(4)}       ${fmt(r.plain)}      ${fmt(poorGas)}  (${tier})`,
    );
  }

  const plainAll = rows.map((r) => r.plain);
  const poorPoorAll = rows.filter((r) => r.poorPoor > 0n).map((r) => r.poorPoor);
  const poorDefAll = rows.filter((r) => r.poorDef > 0n).map((r) => r.poorDef);
  console.log(`\nsummary (min / max / spread — flat spread => O(1), no growth with crowd):`);
  report("PLAIN buy            ", plainAll);
  report("POOR buy, POOR tier  ", poorPoorAll);
  report("POOR buy, default    ", poorDefAll);
  const overhead = avg(poorPoorAll) - avg(plainAll);
  console.log(`\npoor-mode overhead vs plain: ~${overhead} gas/buy (the two staticcalls + settle + cap).`);
}

function fmt(g: bigint) { return g === 0n ? "     -   " : g.toString().padStart(9); }
function avg(a: bigint[]) { return a.length ? a.reduce((s, x) => s + x, 0n) / BigInt(a.length) : 0n; }
function report(label: string, a: bigint[]) {
  if (!a.length) return;
  const mn = a.reduce((m, x) => (x < m ? x : m));
  const mx = a.reduce((m, x) => (x > m ? x : m));
  console.log(`  ${label}: min ${fmt(mn)}  max ${fmt(mx)}  spread ${(mx - mn).toString()}  avg ${avg(a).toString()}`);
}
async function gasOf(txp: Promise<any>): Promise<bigint> {
  const rc = await (await txp).wait();
  return rc.gasUsed as bigint;
}
async function mineN(n: number) { for (let i = 0; i < n; i++) await ethers.provider.send("evm_mine", []); }
async function buy(router: any, weth: any, buyer: any, tokenAddr: string, value: bigint) {
  const deadline = (await ethers.provider.getBlock("latest"))!.timestamp + 600;
  return router.connect(buyer).exactInputSingle(
    { tokenIn: weth.target, tokenOut: tokenAddr, fee: POOL_FEE, recipient: buyer.address, deadline, amountIn: value, amountOutMinimum: 0, sqrtPriceLimitX96: 0 },
    { value },
  );
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
