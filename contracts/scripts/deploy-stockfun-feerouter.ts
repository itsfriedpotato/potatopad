import { ethers, network } from "hardhat";
import * as fs from "fs";
import * as path from "path";

/**
 * Deploys {StockFunFeeRouter} — the launchpad's own cut, charged on buys.
 *
 * Independent of the pad by design: it holds no pad state and the pad holds no
 * reference to it, so it can be added, replaced or removed without redeploying
 * anything else. That also means a pad shipped without one is not broken, just
 * un-monetised on the buy side.
 *
 * This is NOT the pool's 1% swap fee. That belongs to the pool, accrues to the
 * locked position on every trade anywhere, and is split with holders by the
 * locker. This one is charged on the ETH going in, only on buys routed through
 * this contract — a trade made directly on HyperSwap or via an aggregator pays
 * it nothing.
 *
 * Env: BUY_FEE_BPS (default 100 = 1%, hard-capped at MAX_FEE_BPS = 300)
 *      TREASURY / OWNER default to the pad's own.
 */
async function main() {
  const file = path.join(__dirname, "..", `deployments.stockfun.${network.name}.json`);
  const dep = JSON.parse(fs.readFileSync(file, "utf8"));
  const [deployer] = await ethers.getSigners();

  const treasury = process.env.STOCKFUN_TREASURY || process.env.TREASURY || dep.treasury;
  const owner = process.env.STOCKFUN_OWNER || process.env.OWNER || treasury;
  const bps = Number(process.env.BUY_FEE_BPS ?? 100);

  console.log(`deployer  : ${deployer.address}`);
  console.log(`swapRouter: ${dep.swapRouter}`);
  console.log(`treasury  : ${treasury}`);
  console.log(`buy fee   : ${bps} bps (${bps / 100}%)`);

  const r = await (await ethers.getContractFactory("StockFunFeeRouter")).deploy(
    dep.swapRouter, dep.weth, treasury, bps, owner,
  );
  await r.waitForDeployment();
  const addr = await r.getAddress();

  // Read back rather than trust the constructor: a router pointed at the wrong
  // WETH or recipient fails silently on every buy.
  const [onBps, onRecipient, onWeth] = await Promise.all([r.buyFeeBps(), r.feeRecipient(), r.weth()]);
  console.log(`\nStockFunFeeRouter ${addr}`);
  console.log(`  reads back      ${onBps} bps -> ${onRecipient}`);
  console.log(`  weth            ${onWeth}`);
  if (Number(onBps) !== bps || onRecipient.toLowerCase() !== treasury.toLowerCase()) {
    throw new Error("router does not read back its configured fee/recipient");
  }
  const [fee, swapIn] = await r.previewFee(ethers.parseEther("1"));
  console.log(`  previewFee(1)   fee ${ethers.formatEther(fee)} / swaps ${ethers.formatEther(swapIn)}`);

  dep.feeRouter = addr;
  dep.buyFeeBps = bps;
  fs.writeFileSync(file, JSON.stringify(dep, null, 2));
  console.log(`\nwrote ${file}`);
}

main().catch((e) => { console.error(String(e.message ?? e).slice(0, 400)); process.exitCode = 1; });
