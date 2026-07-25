import { ethers, network } from "hardhat";
import * as fs from "fs";
import * as path from "path";

/**
 * Seeds the LOCAL Arc rehearsal chain with a few curve launches so the frontend
 * has something to render. Local-only by design.
 *
 *   HARDHAT_CHAIN_ID=5042002 npx hardhat node
 *   npx hardhat run scripts/deploy-univ3.ts   --network arcLocal
 *   npx hardhat run scripts/deploy-curve.ts   --network arcLocal
 *   npx hardhat run scripts/seed-arc-local.ts --network arcLocal
 *
 * Amounts are in the chain's QUOTE asset, which on Arc is USDC at 18 native
 * decimals — so parseEther is the right unit helper here despite the name.
 */
/**
 * Per-wallet buy size is bounded by the anti-snipe MAX_WALLET (2% of supply)
 * while the launch window is open. At the 2401 USDC opening FDV, 2% of 1B supply
 * is roughly 48 USDC, so anything much above that reverts with the pool's 'TF'.
 * Buys are therefore spread across several wallets rather than made large.
 */
const COINS: { name: string; symbol: string; buyPerWallet: string; wallets: number }[] = [
  { name: "Arc Potato", symbol: "ARCTATO", buyPerWallet: "20", wallets: 4 },
  { name: "Stable Spud", symbol: "SPUD", buyPerWallet: "30", wallets: 3 },
  { name: "Circle Fries", symbol: "FRIES", buyPerWallet: "4", wallets: 2 },
  { name: "Mash Money", symbol: "MASH", buyPerWallet: "0", wallets: 0 },
];

async function main() {
  if (network.name !== "arcLocal" && network.name !== "localhost") {
    throw new Error(`refusing to seed on '${network.name}' — local rehearsal only`);
  }
  const file = path.join(__dirname, `../deployments.curve.${network.name}.json`);
  const d = JSON.parse(fs.readFileSync(file, "utf8"));
  const uni = JSON.parse(
    fs.readFileSync(path.join(__dirname, `../deployments.univ3.${network.name}.json`), "utf8"),
  );
  const signers = await ethers.getSigners();
  const [deployer] = signers;
  // Distinct buyers so holder counts are not all 1.
  const buyers = signers.slice(1, 6);
  const pad = await ethers.getContractAt("PotatoCurvePad", d.curvePad);
  // Buys go through the Uniswap router, not the pad: a curve token IS a live
  // Uniswap V3 pool from block one, and a buy just walks the price up the range.
  const router = new ethers.Contract(
    uni.swapRouter,
    [
      "function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96)) payable returns (uint256)",
    ],
    deployer,
  );
  const POOL_FEE = 10_000;

  console.log(`pad:    ${d.curvePad}`);
  console.log(`router: ${uni.swapRouter}`);
  console.log(`wusdc:  ${uni.wrappedNative.address}\n`);
  for (let i = 0; i < COINS.length; i++) {
    const c = COINS[i];
    const salt = ethers.zeroPadValue(ethers.toBeHex(i + 1), 32);
    const meta = { imageURI: "", website: "", twitter: "", telegram: "" };
    const tx = await pad
      .connect(deployer)
      .createToken(c.name, c.symbol, meta, salt, { value: 0n, gasLimit: 14_000_000 });
    const rc = await tx.wait();
    // TokenCreated(address indexed token, ...) — first indexed topic after the sig.
    const created = rc!.logs.find((l: any) => l.address.toLowerCase() === d.curvePad.toLowerCase());
    const token = created ? ethers.getAddress("0x" + created.topics[1].slice(26)) : "?";
    console.log(`  ${c.symbol.padEnd(8)} ${token}`);

    if (c.wallets > 0 && token !== "?") {
      const each = ethers.parseEther(c.buyPerWallet);
      let filled = 0;
      for (const who of buyers.slice(0, c.wallets)) {
        try {
          await (
            await router
              .connect(who)
              .exactInputSingle(
                [uni.wrappedNative.address, token, POOL_FEE, who.address, each, 0, 0],
                { value: each },
              )
          ).wait();
          filled++;
        } catch {
          // A wallet-cap ('TF') hit is expected at the edges; keep the rest going
          // rather than aborting the whole seed.
        }
      }
      console.log(`           ${filled}/${c.wallets} wallets bought ${c.buyPerWallet} USDC each`);
    }
  }
  console.log(`\nseeded ${COINS.length} coins on chain ${network.config.chainId}`);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
