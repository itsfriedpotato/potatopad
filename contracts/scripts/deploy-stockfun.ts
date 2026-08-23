import { ethers, network } from "hardhat";
import * as fs from "fs";
import * as path from "path";
import { gasOverrides, gasNote } from "./lib/bigBlockGas";

/**
 * Deploys stock.fun — {StockFunPad} plus its token factories and fee locker —
 * onto HyperEVM against HyperSwap V3.
 *
 * ## Read this before running it
 *
 * Three of the four deploys exceed HyperEVM's 3M small-block gas cap on their
 * own (PotatoTokenFactory ~3.61M, PotatoPoorTokenFactory ~3.10M, StockFunPad
 * ~5M). They are only includable in a BIG block, and eligibility is a per-address
 * HyperCore flag that no EVM transaction can request. If the deployer does not
 * have it, these transactions are not rejected — they simply never land.
 *
 * So this refuses to start without it. `scripts/enable-big-blocks.ts` sets it,
 * and note the flag needs the address to exist on HyperCore first: an EVM
 * balance is not an account, and a fresh wallet returns role "missing" until it
 * has received a deposit there.
 *
 * Gas is not the constraint — the whole deploy is roughly 0.01 HYPE.
 *
 * Env, in precedence order:
 *   STOCKFUN_TREASURY -> TREASURY -> the deployer   fee recipient
 *   STOCKFUN_OWNER    -> OWNER    -> treasury       blacklist admin
 *
 * The STOCKFUN_ prefix exists so this pad can be pointed somewhere else without
 * touching potato.fm or higher.fm. Those read the bare TREASURY / OWNER from the
 * same .env, so changing one for stock.fun would silently move the next
 * Robinhood deploy's fees as well.
 *   START_FDV_USD  opening FDV in DOLLARS (default 2500)
 *   BOND_FDV_USD   bond FDV in DOLLARS    (default 41000)
 *   START_FDV / BOND_FDV  raw HYPE overrides, skipping the conversion
 *
 * ## Why the targets are in dollars
 *
 * The pad stores FDV in the QUOTE ASSET and it is immutable once constructed.
 * Copying potato.fm's "1.383" here opened coins at ~$102 rather than ~$2,600,
 * because that number is denominated in ETH at ~$1,880 and this pad quotes in
 * HYPE at ~$78. Same figure, a twentieth of the market cap.
 *
 * Taking the target in dollars and converting at deploy time removes the whole
 * class of mistake: the intent ("open around $2.5k") is stated in the unit the
 * intent is actually in, and the HYPE figure is derived. It also means a pad
 * deployed when HYPE is $78 and one deployed when HYPE is $150 open at the same
 * market cap rather than drifting apart by a factor of two.
 *
 * The conversion is a DEPLOY-TIME snapshot, not an oracle. Nothing re-prices
 * afterwards, so a large move in HYPE still means a new pad.
 *
 * Run: npx hardhat run scripts/deploy-stockfun.ts --network hyperEvm
 */

const HS = {
  factory: "0xb1c0fa0b789320044a6f623cfe5ebda9562602e3",
  positionManager: "0x6eDA206207c09e5428F281761DdC0D300851fBC8",
  swapRouter: "0x4e2960a8cd19b467b82d26d83facb0fae26b094d",
  weth: "0x5555555555555555555555555555555555555555", // WHYPE
} as const;

/* What holders get paid in, and the router that can actually trade it.
   Deliberately NOT a HyperSwap address: wNVDAx has no HyperSwap pool at any fee
   tier, and its liquidity lives on Kittenswap (Algebra Integral) and nest. */
const REFLECTED = process.env.REFLECTED || "0xa8ddb5cd96b5222afe198316e9a57caa642850d5"; // wNVDAx
const REFLECTED_ROUTER = process.env.REFLECTED_ROUTER || "0x4e73e421480a7e0c24fb3c11019254ede194f736";

const POOL_FEE = 10_000;
const EXPECTED_TICK_SPACING = 200n;
const TOTAL_SUPPLY = ethers.parseEther("1000000000");
const ANTI_SNIPE_BLOCKS = 20n;

/**
 * Turns a dollar target into a HYPE amount, or passes a raw HYPE override through.
 *
 * Fails LOUDLY when the price is unavailable rather than falling back to a
 * hardcoded rate. A wrong rate here does not error — it silently deploys a pad
 * whose coins open at the wrong market cap, permanently, and that is precisely
 * the failure this function exists to prevent.
 */
async function resolveFdvs(): Promise<{ startFdv: bigint; bondFdv: bigint; hypeUsd: number | null }> {
  const rawStart = process.env.START_FDV;
  const rawBond = process.env.BOND_FDV;
  if (rawStart && rawBond) {
    return { startFdv: ethers.parseEther(rawStart), bondFdv: ethers.parseEther(rawBond), hypeUsd: null };
  }

  const startUsd = Number(process.env.START_FDV_USD || 2500);
  const bondUsd = Number(process.env.BOND_FDV_USD || 41000);
  if (!(startUsd > 0) || !(bondUsd > startUsd)) {
    throw new Error(`bad USD targets: open ${startUsd}, bond ${bondUsd}`);
  }

  const hypeUsd = await hypePrice();
  if (!hypeUsd) {
    throw new Error(
      "could not price HYPE, and refusing to guess. " +
        "Pass explicit HYPE amounts instead: START_FDV=32 BOND_FDV=526",
    );
  }
  // parseEther on a fixed-point string keeps this exact rather than routing a
  // token amount through a float.
  const toHype = (usdTarget: number) => ethers.parseEther((usdTarget / hypeUsd).toFixed(18));
  return { startFdv: toHype(startUsd), bondFdv: toHype(bondUsd), hypeUsd };
}

/** Relay first: it is a price oracle rather than an indexer of this chain, so a
 *  busy minute on HyperEVM does not rate-limit it the way GeckoTerminal does. */
async function hypePrice(): Promise<number | null> {
  const relay = await fetch(
    "https://api.relay.link/currencies/token/price?address=0x0000000000000000000000000000000000000000&chainId=999",
  ).then((r) => (r.ok ? r.json() : null)).then((d: any) => Number(d?.price) || 0).catch(() => 0);
  if (relay > 0) return relay;

  const gt = await fetch(
    `https://api.geckoterminal.com/api/v2/networks/hyperevm/tokens/${HS.weth}`,
  ).then((r) => (r.ok ? r.json() : null))
    .then((d: any) => Number(d?.data?.attributes?.price_usd) || 0).catch(() => 0);
  return gt > 0 ? gt : null;
}

async function main() {
  const net = await ethers.provider.getNetwork();
  if (net.chainId !== 999n) throw new Error(`expected chainId 999, got ${net.chainId}`);

  const [deployer] = await ethers.getSigners();
  if (!deployer) throw new Error("no signer — set DEPLOYER_PRIVATE_KEY in contracts/.env");

  // --- the two gates -------------------------------------------------------
  const bigBlocks = await ethers.provider.send("eth_usingBigBlocks", [deployer.address]);
  if (!bigBlocks) {
    throw new Error(
      `${deployer.address} does not have big blocks enabled.\n` +
        `  Three of these deploys exceed the 3M small-block cap and would never be included.\n` +
        `  Run: npx hardhat run scripts/enable-big-blocks.ts --network hyperEvm`,
    );
  }
  const spacing = await new ethers.Contract(
    HS.factory,
    ["function feeAmountTickSpacing(uint24) view returns (int24)"],
    ethers.provider,
  ).feeAmountTickSpacing(POOL_FEE);
  if (spacing !== EXPECTED_TICK_SPACING) {
    throw new Error(`fee ${POOL_FEE} maps to spacing ${spacing}, expected ${EXPECTED_TICK_SPACING}`);
  }

  const treasury = process.env.STOCKFUN_TREASURY || process.env.TREASURY || deployer.address;
  const owner = process.env.STOCKFUN_OWNER || process.env.OWNER || treasury;
  const { startFdv, bondFdv, hypeUsd } = await resolveFdvs();
  const maxWallet = TOTAL_SUPPLY / 50n;

  const bal = await ethers.provider.getBalance(deployer.address);
  console.log(`network   : ${network.name} (999)`);
  console.log(`deployer  : ${deployer.address}  (${ethers.formatEther(bal)} HYPE, big blocks ON)`);
  console.log(`treasury  : ${treasury}`);
  console.log(`owner     : ${owner}`);
  const usd = (v: bigint) => hypeUsd ? ` ($${(Number(ethers.formatEther(v)) * hypeUsd).toFixed(0)})` : "";
  console.log(`curve     : open ${ethers.formatEther(startFdv)} HYPE${usd(startFdv)} -> bond ${ethers.formatEther(bondFdv)} HYPE${usd(bondFdv)}`);
  if (hypeUsd) console.log(`            converted at HYPE = $${hypeUsd}`);
  console.log(`venue     : HyperSwap V3, fee ${POOL_FEE} (spacing ${spacing})\n`);

  // The pad is the deployer's FOURTH transaction from here (registry,
  // tokenFactory, poorFactory, pad), and the locker is the pad's first CREATE.
  const nonce = await deployer.getNonce();
  const padAddr = ethers.getCreateAddress({ from: deployer.address, nonce: nonce + 3 });
  const lockerAddr = ethers.getCreateAddress({ from: padAddr, nonce: 1 });

  const registry = await (await ethers.getContractFactory("PoorRegistry")).deploy(owner, await gasOverrides(deployer.address));
  await registry.waitForDeployment();
  console.log(`PoorRegistry           ${await registry.getAddress()}`);

  const tokenFactory = await (await ethers.getContractFactory("StockFunTokenFactory")).deploy(
    padAddr, HS.positionManager, lockerAddr, HS.weth, TOTAL_SUPPLY, maxWallet, ANTI_SNIPE_BLOCKS,
    REFLECTED, REFLECTED_ROUTER, await gasOverrides(deployer.address),
  );
  await tokenFactory.waitForDeployment();
  console.log(`StockFunTokenFactory   ${await tokenFactory.getAddress()}`);

  const poorFactory = await (await ethers.getContractFactory("PotatoPoorTokenFactory")).deploy(
    padAddr, HS.positionManager, lockerAddr, HS.weth, await registry.getAddress(),
    TOTAL_SUPPLY, maxWallet, ANTI_SNIPE_BLOCKS, await gasOverrides(deployer.address),
  );
  await poorFactory.waitForDeployment();
  console.log(`PotatoPoorTokenFactory ${await poorFactory.getAddress()}`);

  const pad = await (await ethers.getContractFactory("StockFunPad")).deploy(
    treasury, startFdv, bondFdv, ANTI_SNIPE_BLOCKS,
    HS.factory, HS.positionManager, HS.weth, owner, [],
    await registry.getAddress(), await tokenFactory.getAddress(), await poorFactory.getAddress(),
    await gasOverrides(deployer.address),
  );
  await pad.waitForDeployment();
  const padAddress = await pad.getAddress();
  if (padAddress.toLowerCase() !== padAddr.toLowerCase()) {
    throw new Error(`pad landed at ${padAddress}, predicted ${padAddr} — factories point at the wrong pad`);
  }
  console.log(`StockFunPad            ${padAddress}`);
  console.log(`StockFunFeeLocker      ${await pad.locker()}`);

  const [actualStart, actualTop] = await Promise.all([pad.actualStartFdv(), pad.actualTopFdv()]);
  const deployBlock = (await pad.deploymentTransaction()?.wait())?.blockNumber ?? 0;
  console.log(`\nACTUAL open FDV : ${ethers.formatEther(actualStart)} HYPE (asked ${ethers.formatEther(startFdv)})`);
  console.log(`ACTUAL bond FDV : ${ethers.formatEther(actualTop)} HYPE (asked ${ethers.formatEther(bondFdv)})`);
  console.log(`deploy block    : ${deployBlock}`);

  const out = {
    network: network.name,
    chainId: 999,
    venue: "hyperswap",
    pad: padAddress,
    locker: await pad.locker(),
    tokenFactory: await tokenFactory.getAddress(),
    reflected: REFLECTED,
    reflectedRouter: REFLECTED_ROUTER,
    poorTokenFactory: await poorFactory.getAddress(),
    poorRegistry: await registry.getAddress(),
    deployBlock,
    treasury,
    owner,
    poolFee: POOL_FEE,
    tickSpacing: Number(spacing),
    actualStartFdv: actualStart.toString(),
    actualTopFdv: actualTop.toString(),
    ...HS,
  };
  const file = path.join(__dirname, "..", `deployments.stockfun.${network.name}.json`);
  fs.writeFileSync(file, JSON.stringify(out, null, 2));
  console.log(`\nwrote ${file}`);
  console.log(`\nLaunch a token:  PAD=${padAddress} npx hardhat run scripts/launch-stockfun.ts --network hyperEvm`);
}

main().catch((e) => {
  console.error(String(e.message ?? e).slice(0, 600));
  process.exitCode = 1;
});
