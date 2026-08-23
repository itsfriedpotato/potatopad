import { ethers, network } from "hardhat";
import * as fs from "fs";
import * as path from "path";
import { gasOverrides, gasNote } from "./lib/bigBlockGas";

/**
 * Launches a holder-rewards token on stock.fun.
 *
 * The whole supply is minted into ONE HyperSwap position at the 1% tier and
 * handed to the locker, which has no path to withdraw it. Every swap pays that
 * position, and {PotatoRewardToken} credits holders continuously from the pool's
 * `feeGrowth` — so a holder earns from other people's volume second by second,
 * without anyone harvesting, and claims whenever they like.
 *
 * `CREATOR_BPS` is the creator's cut of TOTAL fees, and holders receive the rest
 * of the creator half (the treasury keeps its own half regardless). So 0 sends
 * the entire creator side to holders, which is the right setting for proving the
 * mechanism: it maximises what a buyer can actually see.
 *
 * A dev buy is worth including on the first launch. It is the only path where
 * the pad touches a pool directly, so it is the one thing that exercises
 * `hyperswapV3SwapCallback` in production — the rename that would otherwise
 * revert here and nowhere else.
 *
 * Env:
 *   NAME, SYMBOL   token identity            (default "test" / "TEST")
 *   CREATOR_BPS    creator cut of total fees (default 0, i.e. all to holders)
 *   DEV_BUY        HYPE spent buying at launch (default 0.02; capped by MAX_WALLET)
 *   DEV_BUY_PCT    ...or a target % of supply, quoted against the opening price.
 *                  Takes precedence over DEV_BUY. Above MAX_WALLET (2%) the
 *                  launch reverts with DevBuyExceedsCap.
 *   IMAGE          image URI
 *
 * Run: npx hardhat run scripts/launch-stockfun.ts --network hyperEvm
 */

async function main() {
  const net = await ethers.provider.getNetwork();
  if (net.chainId !== 999n) throw new Error(`expected chainId 999, got ${net.chainId}`);

  const file = path.join(__dirname, "..", `deployments.stockfun.${network.name}.json`);
  if (!fs.existsSync(file)) throw new Error(`no deployment at ${file} — run deploy-stockfun.ts first`);
  const dep = JSON.parse(fs.readFileSync(file, "utf8"));

  const [signer] = await ethers.getSigners();
  const bigBlocks = await ethers.provider.send("eth_usingBigBlocks", [signer.address]);
  if (!bigBlocks) {
    throw new Error(
      `${signer.address} has big blocks OFF. A launch creates a pool (~4.6M gas) and\n` +
        `  cannot be included in a 3M small block. Run scripts/enable-big-blocks.ts first.`,
    );
  }

  const name = process.env.NAME || "test";
  const symbol = process.env.SYMBOL || "TEST";
  const creatorBps = Number(process.env.CREATOR_BPS ?? 0);
  const pad = await ethers.getContractAt("StockFunPad", dep.pad, signer);
  const [openFdv, bondFdv] = await Promise.all([pad.actualStartFdv(), pad.actualTopFdv()]);

  /* A dev buy is denominated in HYPE, but "give me 1.5% of supply" is the
     question people actually ask — and the answer changes with the curve's
     opening price, so it cannot be a fixed number. Quoted here against the pool
     the launch is ABOUT to open at, which is deterministic: the pad always
     initialises at actualStartFdv, so the price is known before the pool exists. */
  let devBuy = ethers.parseEther(process.env.DEV_BUY || "0.02");
  if (process.env.DEV_BUY_PCT) {
    const pct = Number(process.env.DEV_BUY_PCT);
    if (!(pct > 0)) throw new Error(`DEV_BUY_PCT must be positive, got ${process.env.DEV_BUY_PCT}`);
    if (pct >= 2) {
      throw new Error(
        `DEV_BUY_PCT ${pct}% is at or above the 2% MAX_WALLET anti-snipe cap; the launch would revert.`,
      );
    }
    // Along a constant-liquidity curve the cost of the first `pct` of supply is
    // very close to pct x openFdv. Rounded UP a touch so the quote does not land
    // just short of the target on the tick it sits on.
    devBuy = (openFdv * BigInt(Math.round(pct * 10_000)) * 102n) / (1_000_000n * 100n);
    console.log(`dev buy   : targeting ${pct}% of supply`);
  }


  console.log(`pad       : ${dep.pad}`);
  console.log(`creator   : ${signer.address}  (${ethers.formatEther(await ethers.provider.getBalance(signer.address))} HYPE)`);
  console.log(`launching : ${name} (${symbol})`);
  console.log(`curve     : opens ${ethers.formatEther(openFdv)} HYPE -> bonds ${ethers.formatEther(bondFdv)} HYPE`);
  console.log(`fee split : treasury 50%, creator ${creatorBps / 100}%, holders ${(5000 - creatorBps) / 100}%`);
  console.log(`dev buy   : ${ethers.formatEther(devBuy)} HYPE\n`);

  const meta = { imageURI: process.env.IMAGE || "", website: "", twitter: "", telegram: "" };
  const tx = await pad.createRewardToken(name, symbol, meta, ethers.ZeroHash, creatorBps, {
    value: devBuy,
    ...(await gasOverrides(signer.address)),
  });
  console.log(`sent ${tx.hash}, waiting...`);
  const rc = await tx.wait();

  let token = "";
  let pool = "";
  for (const log of rc!.logs) {
    try {
      const parsed = pad.interface.parseLog(log as any);
      if (parsed?.name === "TokenCreated") {
        token = parsed.args.token;
        pool = parsed.args.pool;
      }
    } catch { /* not one of ours */ }
  }
  if (!token) throw new Error("launch receipt carried no TokenCreated event");

  const reward = await ethers.getContractAt("PotatoRewardToken", token);
  const [bal, eligible, pending] = await Promise.all([
    reward.balanceOf(signer.address),
    reward.eligibleSupply(),
    reward.pendingRewards(signer.address),
  ]);

  console.log(`\n  token      : ${token}`);
  console.log(`  pool       : ${pool}`);
  console.log(`  gas used   : ${rc!.gasUsed}`);
  console.log(`  dev bought : ${ethers.formatEther(bal)} ${symbol}`);
  console.log(`  eligible   : ${ethers.formatEther(eligible)} ${symbol} (circulating; the locked LP never earns)`);
  console.log(`  pending    : ${ethers.formatEther(pending)} HYPE already accrued to the dev buy`);
  console.log(`\n  explorer   : https://hyperevmscan.io/token/${token}`);
  console.log(`  pool       : https://hyperevmscan.io/address/${pool}`);
  console.log(`  chart      : https://www.geckoterminal.com/hyperevm/pools/${pool}`);
  console.log(`  trade      : https://app.hyperswap.exchange/#/swap?outputCurrency=${token}`);

  const out = { ...dep, testToken: token, testPool: pool, launchBlock: rc!.blockNumber };
  fs.writeFileSync(file, JSON.stringify(out, null, 2));
}

main().catch((e) => {
  console.error(String(e.message ?? e).slice(0, 600));
  process.exitCode = 1;
});
