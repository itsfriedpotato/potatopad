/**
 * Fork E2E smoke for the web app's ADD LP card (web/components/LiquidityCard.tsx).
 *
 * Verifies — against the REAL Robinhood mainnet NPM and a real live pool, on a
 * local hardhat fork — the exact ABI encodings the card uses:
 *
 *   swap ETH → token (get pair tokens the way a user would)
 *   approve(NPM, tokenAmount)
 *   NPM multicall([mint, refundETH]) { value }   ← the one-tx add
 *   NPM positions(id) / tokenOfOwnerByIndex      ← the position list
 *   NPM collect static-call + real tx            ← the fee claim
 *
 * Run:
 *   FORK_URL=https://rpc.mainnet.chain.robinhood.com npx hardhat run scripts/test-lp-mint.ts
 */
import { ethers, network } from "hardhat";
import * as fs from "fs";
import * as path from "path";

const DEPLOY = JSON.parse(
  fs.readFileSync(
    path.join(__dirname, "..", "deployments.curve.robinhoodMainnet.json"),
    "utf8",
  ),
) as { curvePad: string; positionManager: string; weth: string; deployBlock: number };

const ROUTER = "0xcaf681a66d020601342297493863e78c959e5cb2"; // SwapRouter02
const POOL_FEE = 10_000; // 1% — the tier every PotatoPad pool launches into
const FULL_RANGE = { tickLower: -887200, tickUpper: 887200 }; // spacing 200 bounds
const SLIPPAGE_BPS = 500n;
const Q192 = 2n ** 192n;
const MAX_UINT128 = 2n ** 128n - 1n;

// Same ABI fragments as web/lib/lp.ts (plus the reads this script needs).
const NPM_ABI = [
  "function mint((address token0, address token1, uint24 fee, int24 tickLower, int24 tickUpper, uint256 amount0Desired, uint256 amount1Desired, uint256 amount0Min, uint256 amount1Min, address recipient, uint256 deadline) params) payable returns (uint256 tokenId, uint128 liquidity, uint256 amount0, uint256 amount1)",
  "function multicall(bytes[] data) payable returns (bytes[] results)",
  "function refundETH() payable",
  "function balanceOf(address owner) view returns (uint256)",
  "function tokenOfOwnerByIndex(address owner, uint256 index) view returns (uint256)",
  "function positions(uint256 tokenId) view returns (uint96 nonce, address operator, address token0, address token1, uint24 fee, int24 tickLower, int24 tickUpper, uint128 liquidity, uint256 feeGrowthInside0LastX128, uint256 feeGrowthInside1LastX128, uint128 tokensOwed0, uint128 tokensOwed1)",
  "function collect((uint256 tokenId, address recipient, uint128 amount0Max, uint128 amount1Max) params) payable returns (uint256 amount0, uint256 amount1)",
];
const POOL_ABI = [
  "function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16, uint16, uint16, uint8, bool)",
  "function token0() view returns (address)",
];
const ERC20_ABI = [
  "function approve(address spender, uint256 amount) returns (bool)",
  "function balanceOf(address account) view returns (uint256)",
  "function symbol() view returns (string)",
];
const ROUTER_ABI = [
  "function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params) payable returns (uint256 amountOut)",
];

/** Mirror of web/lib/lp.ts tokenForWeth — exact bigint pair quote. */
function tokenForWeth(wethWei: bigint, sqrtPriceX96: bigint, wethIsToken0: boolean): bigint {
  if (sqrtPriceX96 === 0n) return 0n;
  return wethIsToken0
    ? (wethWei * sqrtPriceX96 * sqrtPriceX96) / Q192
    : (wethWei * Q192) / (sqrtPriceX96 * sqrtPriceX96);
}

let failures = 0;
function check(label: string, ok: boolean, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures++;
}

async function main() {
  if (!network.config.forking?.enabled) {
    throw new Error("hardhat forking is opt-in — set FORK_URL (see hardhat.config.ts)");
  }
  const [eoa] = await ethers.getSigners();
  const pad = await ethers.getContractAt("PotatoCurvePad", DEPLOY.curvePad);
  const npm = new ethers.Contract(DEPLOY.positionManager, NPM_ABI, eoa);

  // Advance one local block: EDR refuses "historical" execution AT the fork
  // block on chains without a hardfork history (custom chain 4663) — the same
  // workaround scripts/prove-band-fix.ts uses.
  await network.provider.send("evm_mine");

  // The card reads the NPM from the pad — confirm that read matches deployments.
  const npmFromPad: string = await pad.positionManager();
  check(
    "pad.positionManager() matches the deployed NPM",
    npmFromPad.toLowerCase() === DEPLOY.positionManager.toLowerCase(),
    npmFromPad,
  );

  // Resolve a live curve token: LP_TEST_TOKEN env, else CHIP (a known live
  // curve token), else scan TokenCreated backwards (newest first). Candidates
  // still inside their anti-snipe window are skipped — the max-wallet cap
  // would revert the seeding buy (surfacing as the pool's 'TF').
  const latest = await ethers.provider.getBlockNumber();
  const candidates: string[] = [];
  const preferred =
    process.env.LP_TEST_TOKEN ?? "0x1e4d3243a287edb687a4cbf2a1223da54e8c835f"; // CHIP
  const prefCurve = await pad.curves(preferred).catch(() => undefined);
  if (prefCurve && (prefCurve.creator ?? prefCurve[0]) !== ethers.ZeroAddress) {
    candidates.push(preferred);
  }
  const topic = pad.interface.getEvent("TokenCreated")!.topicHash;
  const scanFloor = Math.max(DEPLOY.deployBlock, latest - 3_000_000);
  outer: for (let to = latest; to > scanFloor; to -= 49_000) {
    const from = Math.max(DEPLOY.deployBlock, to - 49_000);
    const logs = await ethers.provider.getLogs({
      address: DEPLOY.curvePad,
      topics: [topic],
      fromBlock: from,
      toBlock: to,
    });
    logs.sort((a, b) => b.blockNumber - a.blockNumber);
    for (const log of logs) {
      const ev = pad.interface.parseLog(log);
      const t = ev ? ((ev.args.token ?? ev.args[0]) as string) : undefined;
      if (t && !candidates.some((c) => c.toLowerCase() === t.toLowerCase())) candidates.push(t);
    }
    if (candidates.length >= 8) break outer; // plenty to try
  }

  const snipeAbi = ["function antiSnipeDeadlineBlock() view returns (uint256)"];
  let token: string | undefined;
  let inWindow = false;
  for (const c of candidates) {
    const deadline: bigint = await new ethers.Contract(c, snipeAbi, eoa).antiSnipeDeadlineBlock();
    if (BigInt(latest) > deadline) {
      token = c;
      break;
    }
  }
  if (!token && candidates.length > 0) {
    token = candidates[0];
    inWindow = true; // every candidate is in-window: shrink the seeding buy
  }
  if (!token) throw new Error("no curve token found (set LP_TEST_TOKEN)");

  const erc20 = new ethers.Contract(token, ERC20_ABI, eoa);
  const symbol: string = await erc20.symbol();
  console.log(`token: $${symbol} (${token})${inWindow ? " — IN anti-snipe window, tiny amounts" : ""}`);

  // Seeding/LP amounts — kept under the max-wallet cap when in-window.
  const buyEth = ethers.parseEther(inWindow ? "0.001" : "0.05");
  const lpEth = ethers.parseEther(inWindow ? "0.0004" : "0.02");

  const curve = await pad.curves(token);
  const pool = (curve.pool ?? curve[1]) as string;
  const poolC = new ethers.Contract(pool, POOL_ABI, eoa);
  const token0: string = await poolC.token0();
  const wethIsToken0 = token0.toLowerCase() === DEPLOY.weth.toLowerCase();

  // 1) Buy pair tokens the way a user would: ETH → token on SwapRouter02.
  const router = new ethers.Contract(ROUTER, ROUTER_ABI, eoa);
  const swapTx = await router.exactInputSingle(
    {
      tokenIn: DEPLOY.weth,
      tokenOut: token,
      fee: POOL_FEE,
      recipient: eoa.address,
      amountIn: buyEth,
      amountOutMinimum: 0n,
      sqrtPriceLimitX96: 0n,
    },
    { value: buyEth },
  );
  await swapTx.wait();
  const bal: bigint = await erc20.balanceOf(eoa.address);
  check("swap ETH → token on SwapRouter02", bal > 0n, `bought ${ethers.formatUnits(bal, 18)} $${symbol}`);

  // Price AFTER our buy (the mint pulls at the current ratio, mins are -5%).
  const slot0 = await poolC.slot0();
  const sqrtPriceX96 = slot0[0] as bigint;

  // 2) Add LP exactly like the card: approve → multicall([mint, refundETH]).
  const ethWei = lpEth;
  const tokenWei = tokenForWeth(ethWei, sqrtPriceX96, wethIsToken0);
  check(
    "pair quote fits the bought balance",
    bal >= tokenWei,
    `need ${ethers.formatUnits(tokenWei, 18)}, have ${ethers.formatUnits(bal, 18)}`,
  );

  const approveTx = await erc20.approve(DEPLOY.positionManager, tokenWei);
  await approveTx.wait();
  check("approve(NPM, tokenAmount)", true);

  const deadline = BigInt((await ethers.provider.getBlock("latest"))!.timestamp) + 1200n;
  const min = (x: bigint) => (x * (10_000n - SLIPPAGE_BPS)) / 10_000n;
  const params = wethIsToken0
    ? {
        token0: DEPLOY.weth,
        token1: token,
        amount0Desired: ethWei,
        amount1Desired: tokenWei,
        amount0Min: min(ethWei),
        amount1Min: min(tokenWei),
      }
    : {
        token0: token,
        token1: DEPLOY.weth,
        amount0Desired: tokenWei,
        amount1Desired: ethWei,
        amount0Min: min(tokenWei),
        amount1Min: min(ethWei),
      };
  const mintData = npm.interface.encodeFunctionData("mint", [
    {
      ...params,
      fee: POOL_FEE,
      tickLower: FULL_RANGE.tickLower,
      tickUpper: FULL_RANGE.tickUpper,
      recipient: eoa.address,
      deadline,
    },
  ]);
  const refundData = npm.interface.encodeFunctionData("refundETH");
  const before: bigint = await npm.balanceOf(eoa.address);
  const mcTx = await npm.multicall([mintData, refundData], { value: ethWei });
  await mcTx.wait();
  const after: bigint = await npm.balanceOf(eoa.address);
  check("multicall([mint, refundETH]) mints the position NFT", after === before + 1n, `balanceOf ${before} → ${after}`);

  const id: bigint = await npm.tokenOfOwnerByIndex(eoa.address, after - 1n);
  const pos = await npm.positions(id);
  check("position holds liquidity", (pos[7] as bigint) > 0n, `tokenId ${id}, liquidity ${pos[7]}`);
  check(
    "position is the 1% full-range band",
    Number(pos[4]) === POOL_FEE &&
      Number(pos[5]) === FULL_RANGE.tickLower &&
      Number(pos[6]) === FULL_RANGE.tickUpper,
    `fee=${pos[4]} ticks=[${pos[5]}, ${pos[6]}]`,
  );

  // 3) Claim fees like the card: static collect (the display read), then the tx.
  const owed = await npm.collect.staticCall({
    tokenId: id,
    recipient: eoa.address,
    amount0Max: MAX_UINT128,
    amount1Max: MAX_UINT128,
  });
  check("static collect() read works (fee display path)", owed !== undefined, `owed0=${owed[0]} owed1=${owed[1]}`);
  const collectTx = await npm.collect({
    tokenId: id,
    recipient: eoa.address,
    amount0Max: MAX_UINT128,
    amount1Max: MAX_UINT128,
  });
  await collectTx.wait();
  check("collect() tx confirms", true);

  if (failures > 0) throw new Error(`${failures} ADD LP fork check(s) failed`);
  console.log("\nAll ADD LP fork checks passed.");
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
