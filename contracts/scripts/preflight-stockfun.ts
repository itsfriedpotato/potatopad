import { ethers, network } from "hardhat";

/**
 * Proves HyperSwap is shaped the way stock.fun assumes, and spends nothing.
 *
 * Every constant below was verified on-chain before a line of the pad was
 * written. This script exists so that stays true: it re-proves each one against
 * whatever RPC you are pointed at, and exits non-zero if any has moved. A pad
 * deployed against a mis-read venue works perfectly and earns the wrong fee
 * forever, with nothing to notice — that failure mode is the whole reason this
 * file is a gate rather than a comment.
 *
 * The checks are ordered by how expensive the mistake would be:
 *
 *   1. FEE KEYING. HyperSwap keys pools by `fee`, like Uniswap. Velodrome's
 *      Slipstream keys them by `tickSpacing` instead, and higher.fm needed a
 *      whole forked pad because of it. `tickSpacingToFee` MUST revert here — if
 *      it ever answers, this is not the venue this pad was built for.
 *   2. THE 1% TIER. 10000 -> spacing 200. On Slipstream, 200 means 0.3% and the
 *      1% tier is spacing 2000. Same number, 70% less revenue.
 *   3. SLOT0 ARITY. Uniswap returns 7 fields, Slipstream 6. Decoding one with
 *      the other's shape reverts at best and silently misreads at worst.
 *   4. ROUTER GENERATION. HyperSwap ships the ORIGINAL SwapRouter (deadline
 *      inside the params struct), not SwapRouter02. Frontend swap-building
 *      differs, and getting it wrong breaks every trade.
 *
 * Run: npx hardhat run scripts/preflight-stockfun.ts --network hyperEvm
 */

// --- verified on HyperEVM mainnet, 2026-08-23 -------------------------------
const HYPERSWAP = {
  factory: "0xb1c0fa0b789320044a6f623cfe5ebda9562602e3",
  swapRouter: "0x4e2960a8cd19b467b82d26d83facb0fae26b094d",
  positionManager: "0x6eDA206207c09e5428F281761DdC0D300851fBC8",
  whype: "0x5555555555555555555555555555555555555555",
  /** A live 0.3% USDC/WHYPE pool, used only as a real target for the slot0 decode. */
  samplePool: "0xe712d505572b3f84c1b4deb99e1beab9dd0e23c9",
};

/** The tier stock.fun launches into: 1%, which on this factory is spacing 200. */
const POOL_FEE = 10_000;
const EXPECTED_TICK_SPACING = 200;

/** Canonical Uniswap V3 tiers. A fork that has edited this table is not a drop-in. */
const EXPECTED_TIERS: Record<number, number> = { 100: 1, 500: 10, 3000: 60, 10000: 200 };

const problems: string[] = [];
const fail = (msg: string) => problems.push(msg);
const ok = (label: string, detail: string) => console.log(`  ok    ${label.padEnd(34)} ${detail}`);
const bad = (label: string, detail: string) => {
  console.log(`  FAIL  ${label.padEnd(34)} ${detail}`);
  fail(`${label}: ${detail}`);
};

async function main() {
  const net = await ethers.provider.getNetwork();
  console.log(`network: ${network.name} (chainId ${net.chainId})`);
  if (net.chainId !== 999n) {
    throw new Error(`expected HyperEVM chainId 999, got ${net.chainId} — wrong --network`);
  }

  // Everything must actually be a contract. A typo'd address that happens to be
  // an EOA makes every later call return "0x", which decodes as zero rather
  // than as an error.
  for (const [label, addr] of Object.entries(HYPERSWAP)) {
    const code = await ethers.provider.getCode(addr);
    if (code === "0x") bad(`${label} has code`, `${addr} is not a contract`);
    else ok(`${label} has code`, `${addr} (${(code.length - 2) / 2}b)`);
  }

  const factory = new ethers.Contract(
    HYPERSWAP.factory,
    [
      "function feeAmountTickSpacing(uint24) view returns (int24)",
      "function getPool(address,address,uint24) view returns (address)",
    ],
    ethers.provider,
  );

  // 1 + 2. Fee keying, and the tier this pad launches into.
  for (const [feeStr, spacing] of Object.entries(EXPECTED_TIERS)) {
    const fee = Number(feeStr);
    const got = await factory.feeAmountTickSpacing(fee).then(Number, () => null);
    if (got === spacing) ok(`fee ${fee} -> spacing`, String(got));
    else bad(`fee ${fee} -> spacing`, `expected ${spacing}, got ${got}`);
  }

  // The Slipstream tell. This MUST revert; an answer means the factory is keyed
  // by tick spacing and this pad is pointed at the wrong kind of venue.
  const slipstreamProbe = new ethers.Contract(
    HYPERSWAP.factory,
    ["function tickSpacingToFee(int24) view returns (uint24)"],
    ethers.provider,
  );
  const slipstream = await slipstreamProbe.tickSpacingToFee(200).then(
    (v: bigint) => String(v),
    () => null,
  );
  if (slipstream === null) ok("tickSpacingToFee reverts", "fee-keyed, as expected");
  else bad("tickSpacingToFee reverts", `answered ${slipstream} — this factory is SPACING-keyed`);

  // 3. slot0 arity, against a real pool rather than a guess.
  const raw = await ethers.provider.call({
    to: HYPERSWAP.samplePool,
    data: ethers.id("slot0()").slice(0, 10),
  });
  const words = (raw.length - 2) / 64;
  if (words === 7) ok("slot0 field count", "7 (Uniswap shape)");
  else bad("slot0 field count", `${words} — 6 would mean Slipstream; anything else is unknown`);

  // 4. Router generation, read from the deployed bytecode rather than assumed.
  const routerCode = await ethers.provider.getCode(HYPERSWAP.swapRouter);
  const has = (sel: string) => routerCode.includes(sel.slice(2));
  const v1 = has("0x414bf389"); // exactInputSingle WITH deadline in the struct
  const v2 = has("0x04e45aaf"); // exactInputSingle WITHOUT deadline (SwapRouter02)
  if (v1 && !v2) ok("router generation", "SwapRouter01 — deadline IS in the params struct");
  else bad("router generation", `unexpected: v1=${v1} v2=${v2}`);

  // WHYPE must be what the router itself calls WETH9, or wrapping breaks.
  const routerWeth = await new ethers.Contract(
    HYPERSWAP.swapRouter,
    ["function WETH9() view returns (address)"],
    ethers.provider,
  ).WETH9().catch(() => null);
  if (routerWeth && routerWeth.toLowerCase() === HYPERSWAP.whype.toLowerCase()) {
    ok("router.WETH9() == WHYPE", routerWeth);
  } else {
    bad("router.WETH9() == WHYPE", `router says ${routerWeth}`);
  }

  // The position manager must agree about the factory it mints into, otherwise
  // the pad would open a pool on one factory and lock the position on another.
  const npmFactory = await new ethers.Contract(
    HYPERSWAP.positionManager,
    ["function factory() view returns (address)"],
    ethers.provider,
  ).factory().catch(() => null);
  if (npmFactory && npmFactory.toLowerCase() === HYPERSWAP.factory.toLowerCase()) {
    ok("positionManager.factory()", npmFactory);
  } else {
    bad("positionManager.factory()", `expected ${HYPERSWAP.factory}, got ${npmFactory}`);
  }

  console.log(`\nstock.fun launches into fee ${POOL_FEE} (spacing ${EXPECTED_TICK_SPACING}).`);
  console.log(
    problems.length
      ? `\nBLOCKED — do not deploy:\n  - ${problems.join("\n  - ")}`
      : "\nvenue confirmed. safe to deploy.",
  );
  if (problems.length) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
