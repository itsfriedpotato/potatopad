import { ethers, network } from "hardhat";
import * as fs from "fs";
import * as path from "path";
import { gasOverrides } from "./lib/bigBlockGas";

/**
 * Buys a stock.fun launch from many wallets in one run, to seed a distribution.
 *
 * Each wallet is given either a HYPE amount or a target percentage of supply,
 * and they execute in order. Order matters and the tool does not pretend
 * otherwise: every buy moves the price along the curve, so wallet #5 pays more
 * per token than wallet #1. Percentage targets are therefore re-quoted against
 * the LIVE pool immediately before each buy rather than planned up front from
 * the opening price — planning them in advance would systematically under-fund
 * every wallet after the first.
 *
 * ## Wallets
 *
 * Keys are read from a file, never from the command line or this source:
 *
 *   contracts/.bundle-wallets.json      (gitignored)
 *   [
 *     { "key": "0x...", "hype": "0.5" },
 *     { "key": "0x...", "pctSupply": 1.5 },
 *     { "key": "0x...", "pctSupply": 0.8, "label": "friend" }
 *   ]
 *
 * Add as many as you like. Keys are never logged — only derived addresses are.
 *
 * ## The cap that will bite you
 *
 * For `antiSnipeBlocks` after a launch, no wallet may END UP holding more than
 * MAX_WALLET (2% of supply). A percentage target above that reverts, and it
 * reverts unhelpfully: HyperSwap's TransferHelper swallows the token's custom
 * error and re-throws a bare "TF". This tool checks the cap itself and says so
 * in plain words instead.
 *
 * Env:
 *   TOKEN       the launch to buy (default: the last one in the deployments file)
 *   DIRECT=1    skip the protocol fee router and swap straight against the pool
 *   DRY_RUN=1   quote and validate everything, send nothing
 *   WALLETS     path to the wallet file
 *
 * Run: npx hardhat run scripts/bundle-buy.ts --network hyperEvm
 */

const QUOTER = "0x03A918028f22D9E1473B7959C927AD7425A45C7C";
const POOL_FEE = 10_000;

/** Attempts per wallet. Each one re-quotes; see the loop for why. */
const ATTEMPTS = 3;

/* Slippage floor, in bps off the live quote. Default 3%.
   This was 0 — meaning amountOutMinimum was 0 and every buy accepted ANY fill,
   which on a fresh thin pool is an open invitation to be sandwiched for the
   whole trade. A floor costs nothing when nothing is wrong and is the only
   thing standing between a bundle and a bot. */
const SLIPPAGE_BPS = BigInt(process.env.SLIPPAGE_BPS ?? 300);

interface WalletSpec {
  key: string;
  hype?: string;
  pctSupply?: number;
  label?: string;
}

const QUOTER_ABI = [
  "function quoteExactOutputSingle((address tokenIn,address tokenOut,uint256 amount,uint24 fee,uint160 sqrtPriceLimitX96)) returns (uint256 amountIn,uint160,uint32,uint256)",
  "function quoteExactInputSingle((address tokenIn,address tokenOut,uint256 amountIn,uint24 fee,uint160 sqrtPriceLimitX96)) returns (uint256 amountOut,uint160,uint32,uint256)",
];
const ROUTER_ABI = [
  "function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 deadline,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96)) payable returns (uint256)",
];
const TOKEN_ABI = [
  "function balanceOf(address) view returns (uint256)",
  "function totalSupply() view returns (uint256)",
  "function symbol() view returns (string)",
  "function maxWallet() view returns (uint256)",
  "function antiSnipeDeadlineBlock() view returns (uint256)",
];

function loadWallets(): WalletSpec[] {
  const file = process.env.WALLETS || path.join(__dirname, "..", ".bundle-wallets.json");
  if (!fs.existsSync(file)) {
    throw new Error(
      `no wallet file at ${file}\n` +
        `  Create it as a JSON array of { "key": "0x...", "hype": "0.5" }\n` +
        `  or { "key": "0x...", "pctSupply": 1.5 }. It is gitignored.`,
    );
  }
  const specs = JSON.parse(fs.readFileSync(file, "utf8")) as WalletSpec[];
  if (!Array.isArray(specs) || specs.length === 0) throw new Error("wallet file is empty");
  specs.forEach((w, i) => {
    if (!w.key) throw new Error(`wallet ${i}: missing "key"`);
    const hasAmount = w.hype !== undefined;
    const hasPct = w.pctSupply !== undefined;
    if (hasAmount === hasPct) {
      throw new Error(`wallet ${i}: set exactly ONE of "hype" or "pctSupply"`);
    }
  });
  return specs;
}

/** Blocks until the head advances. HyperEVM small blocks are ~1s. */
async function waitOneBlock(): Promise<void> {
  const start = await ethers.provider.getBlockNumber();
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 300));
    if ((await ethers.provider.getBlockNumber()) > start) return;
  }
}

async function main() {
  const net = await ethers.provider.getNetwork();
  if (net.chainId !== 999n) throw new Error(`expected chainId 999, got ${net.chainId}`);

  const depFile = path.join(__dirname, "..", `deployments.stockfun.${network.name}.json`);
  const dep = JSON.parse(fs.readFileSync(depFile, "utf8"));
  const tokenAddr = ethers.getAddress(process.env.TOKEN || dep.testToken);
  const useRouter = process.env.DIRECT !== "1" && !!dep.feeRouter;
  const dryRun = process.env.DRY_RUN === "1";

  const specs = loadWallets();
  const token = new ethers.Contract(tokenAddr, TOKEN_ABI, ethers.provider);
  const quoter = new ethers.Contract(QUOTER, QUOTER_ABI, ethers.provider);
  const [symbol, supply, maxWallet, deadlineBlock] = await Promise.all([
    token.symbol(), token.totalSupply(), token.maxWallet(), token.antiSnipeDeadlineBlock(),
  ]);
  const head = await ethers.provider.getBlockNumber();
  const capped = BigInt(head) <= deadlineBlock;

  console.log(`token      : ${symbol} ${tokenAddr}`);
  console.log(`supply     : ${ethers.formatEther(supply)}`);
  console.log(`route      : ${useRouter ? `fee router ${dep.feeRouter} (1% to treasury)` : "direct to the pool"}`);
  console.log(`wallets    : ${specs.length}${dryRun ? "   [DRY RUN]" : ""}`);
  console.log(`slippage   : ${Number(SLIPPAGE_BPS) / 100}% floor on every buy`);
  if (capped) {
    console.log(
      `anti-snipe : ACTIVE until block ${deadlineBlock} (now ${head}) — ` +
        `max ${ethers.formatEther(maxWallet)} ${symbol} per wallet ` +
        `(${(Number(maxWallet) / Number(supply) * 100).toFixed(2)}% of supply)`,
    );
  } else {
    console.log(`anti-snipe : expired at block ${deadlineBlock} — no per-wallet cap`);
  }
  console.log("");

  let spentTotal = 0n;
  let boughtTotal = 0n;
  const results: string[] = [];

  for (const [i, spec] of specs.entries()) {
    const w = new ethers.Wallet(spec.key, ethers.provider);
    const label = spec.label ? `${spec.label} (${w.address.slice(0, 8)})` : w.address.slice(0, 10);
    const bal = await ethers.provider.getBalance(w.address);

    // Re-quoted here, per wallet, against the pool as it stands RIGHT NOW —
    // every earlier buy has already moved it.
    let spend: bigint;
    if (spec.hype !== undefined) {
      spend = ethers.parseEther(spec.hype);
    } else {
      const want = supply * BigInt(Math.round(spec.pctSupply! * 10_000)) / 1_000_000n;
      const quoted = await quoter.quoteExactOutputSingle.staticCall({
        tokenIn: dep.weth, tokenOut: tokenAddr, amount: want, fee: POOL_FEE, sqrtPriceLimitX96: 0n,
      }).then((r: any) => r[0] as bigint).catch(() => null);
      if (quoted === null) {
        results.push(`  ${label.padEnd(22)} SKIP   could not quote ${spec.pctSupply}% of supply`);
        continue;
      }
      // The router bills its fee on top, so gross up to still swap `quoted`.
      spend = useRouter ? (quoted * 10_000n) / (10_000n - BigInt(dep.buyFeeBps ?? 100)) : quoted;
      spend = (spend * 1005n) / 1000n; // 0.5% headroom for the tick the quote sat on
    }

    const gasReserve = ethers.parseEther("0.02");
    if (bal < spend + gasReserve) {
      results.push(
        `  ${label.padEnd(22)} SKIP   holds ${ethers.formatEther(bal)} HYPE, needs ` +
          `${ethers.formatEther(spend + gasReserve)} (buy + gas)`,
      );
      continue;
    }

    // Would this wallet breach the anti-snipe cap? Check before sending, so the
    // failure is a sentence rather than a bare "TF" from the transfer helper.
    if (capped) {
      const already = await token.balanceOf(w.address);
      const est = await quoter.quoteExactOutputSingle.staticCall({
        tokenIn: dep.weth, tokenOut: tokenAddr, amount: maxWallet, fee: POOL_FEE, sqrtPriceLimitX96: 0n,
      }).then((r: any) => r[0] as bigint).catch(() => null);
      if (est !== null && already + 1n < maxWallet && spend > est) {
        results.push(
          `  ${label.padEnd(22)} SKIP   ${ethers.formatEther(spend)} HYPE would exceed the ` +
            `${ethers.formatEther(maxWallet)} ${symbol} anti-snipe cap`,
        );
        continue;
      }
    }

    if (dryRun) {
      results.push(`  ${label.padEnd(22)} would spend ${ethers.formatEther(spend)} HYPE`);
      spentTotal += spend;
      continue;
    }

    const before: bigint = (await token.balanceOf(w.address)) as bigint;
    /* Retried with a FRESH quote, not a fresh send of the same numbers.
       A launch pool is thin and moving: every wallet ahead of this one has just
       shifted the price, and a quote that was accurate when it was taken can be
       stale by the time it lands. Re-sending identical calldata would simply
       fail the same way, so each attempt re-reads the pool. Observed live: a buy
       that reverted in a bundle succeeded unchanged seconds later. */
    let attempt = 0;
    while (attempt < ATTEMPTS) {
      attempt++;
      const deadline = (await ethers.provider.getBlock("latest"))!.timestamp + 600;

      /* Quoted fresh on every attempt, against the amount that will ACTUALLY
         reach the pool — the router bills its fee first, so quoting the gross
         figure would set a floor the swap can never clear and revert every buy
         by itself. */
      const swapIn = useRouter
        ? spend - (spend * BigInt(dep.buyFeeBps ?? 100)) / 10_000n
        : spend;
      const expected = await quoter.quoteExactInputSingle.staticCall({
        tokenIn: dep.weth, tokenOut: tokenAddr, amountIn: swapIn, fee: POOL_FEE, sqrtPriceLimitX96: 0n,
      }).then((r: any) => r[0] as bigint).catch(() => 0n);
      const minOut = expected === 0n
        ? 0n
        : (expected * (10_000n - SLIPPAGE_BPS)) / 10_000n;
    try {
      if (useRouter) {
        const r = await ethers.getContractAt("StockFunFeeRouter", dep.feeRouter, w);
        await (await r.buy(tokenAddr, POOL_FEE, minOut, deadline, w.address, {
          value: spend,
          ...(await gasOverrides(w.address)),
        })).wait();
      } else {
        const weth = new ethers.Contract(dep.weth, ["function deposit() payable", "function approve(address,uint256) returns (bool)"], w);
        await (await (weth as any).deposit({ value: spend })).wait();
        await (await (weth as any).approve(dep.swapRouter, spend)).wait();
        const router = new ethers.Contract(dep.swapRouter, ROUTER_ABI, w);
        await (await (router as any).exactInputSingle({
          tokenIn: dep.weth, tokenOut: tokenAddr, fee: POOL_FEE, recipient: w.address,
          deadline, amountIn: spend, amountOutMinimum: minOut, sqrtPriceLimitX96: 0n,
        }, await gasOverrides(w.address))).wait();
      }
      const got: bigint = ((await token.balanceOf(w.address)) as bigint) - before;
      spentTotal += spend;
      boughtTotal += got;
      results.push(
        `  ${label.padEnd(22)} ${ethers.formatEther(spend).padStart(10)} HYPE -> ` +
          `${ethers.formatEther(got).padStart(18)} ${symbol}  ` +
          `(${(Number(got) / Number(supply) * 100).toFixed(3)}% of supply)` +
          (expected > 0n ? `  fill ${(Number(got * 10_000n / expected) / 100).toFixed(1)}% of quote` : "") +
          (attempt > 1 ? `  [attempt ${attempt}]` : ""),
      );
      /* Let the node catch up before the NEXT wallet quotes.
         Sequential buys were failing their first attempt and succeeding on the
         second with identical inputs, while the same buy run alone always
         succeeded first time. The pool is correct the instant the previous buy
         confirms; the RPC serving the next quote is briefly a block behind. So
         wait for a block rather than for a timer, and the retry stops being the
         thing that makes it work. */
      await waitOneBlock();
      break;
    } catch (e: any) {
      const msg = String(e.shortMessage ?? e.message ?? e).slice(0, 90);
      if (attempt >= ATTEMPTS) {
        results.push(`  ${label.padEnd(22)} FAILED after ${attempt} attempts: ${msg}`);
        break;
      }
      // Surfaced rather than swallowed: a retry that always fixes it is hiding
      // something systematic, and the message is the only way to see which.
      console.log(`  ${label.padEnd(22)} attempt ${attempt} failed: ${msg}`);
      // Short backoff. The failure mode here is a stale read, not congestion,
      // so waiting long buys nothing — a single wallet run succeeds on the first
      // attempt every time; only back-to-back buys trip it.
      await new Promise((r) => setTimeout(r, 600));
    }
    }
    console.log(results[results.length - 1]);
  }

  if (dryRun) results.forEach((r) => console.log(r));
  console.log(`\ntotal spent  : ${ethers.formatEther(spentTotal)} HYPE`);
  if (!dryRun) {
    console.log(`total bought : ${ethers.formatEther(boughtTotal)} ${symbol} ` +
      `(${(Number(boughtTotal) / Number(supply) * 100).toFixed(3)}% of supply)`);
    if (useRouter) {
      console.log(`protocol fee : ${ethers.formatEther(spentTotal * BigInt(dep.buyFeeBps ?? 100) / 10_000n)} HYPE to treasury`);
    }
  }
}

main().catch((e) => {
  console.error(String(e.message ?? e).slice(0, 600));
  process.exitCode = 1;
});
