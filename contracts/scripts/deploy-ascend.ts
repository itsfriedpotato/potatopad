import { ethers, network } from "hardhat";
import * as fs from "fs";
import * as path from "path";

import { verifyOnBlockscout } from "./lib/verify";

/**
 * Deploys {HigherCurvePad} — the bonding-curve launcher targeting up.'s
 * Slipstream engine — plus its token factories and the fee locker its
 * constructor creates.
 *
 * This is the up. counterpart to `scripts/deploy-curve.ts` (Uniswap V3). The two
 * pads coexist: deploying this one does not retire the Uniswap pad, and every
 * token already launched there keeps trading exactly as before. Which pad the
 * frontend sends NEW launches to is a separate switch,
 * NEXT_PUBLIC_CURVE_PAD_DEX_ROBINHOOD, and the address env var below.
 *
 * ## Why this script refuses to run almost everywhere
 *
 * up. exists on Robinhood Chain and nowhere else, and there is no source
 * available to stand a Slipstream stack up locally the way `deploy-univ3.ts`
 * does for Uniswap. So there is no local or testnet path: this targets Robinhood
 * mainnet, or a fork of it. Anything else is a misconfiguration, not a scenario
 * worth supporting.
 *
 * ## The pre-flight is not optional
 *
 * Slipstream keys pools by TICK SPACING, and the spacing -> fee table is a
 * property of the deployed factory rather than of the protocol. On up. the 1%
 * tier is spacing 2000; the 200 that means 1% on Uniswap V3 means 0.3% here.
 * Getting that wrong produces a pad that works perfectly and earns 70% less,
 * forever, with no error to notice. The pad's constructor asserts the mapping
 * itself, and this script checks it before spending gas, so the failure is a
 * clear message rather than a revert.
 *
 * Env overrides:
 *   TREASURY           fee recipient          (default: PotatoPad treasury)
 *   OWNER              blacklist admin        (default: TREASURY)
 *   START_FDV          opening FDV in ETH     (default 1.3, matching the live pad)
 *   BOND_FDV           bond FDV in ETH        (default 23, matching the live pad)
 *   BUY_FEE_BPS        higher.fm's own buy-side fee, in bps (default 100 = 1%,
 *                      capped at HigherFeeRouter.MAX_FEE_BPS = 300). Set 0 to
 *                      deploy the router inert and turn the fee on later.
 *   SKIP_FEE_ROUTER=1  do not deploy the fee router at all
 *
 * MIND THE GRID. Tick bounds snap to multiples of 2000 here against 200 on
 * Uniswap, so the FDVs you ask for move further than you may expect: 1.3 / 23
 * lands on 1.383 / 22.74. The script prints both the target and the actual, and
 * the actual is what the curve really does. Adjust the targets if the snapped
 * values are not what you want; there is no finer grid available at 1%.
 *
 * Run: npx hardhat run scripts/deploy-higher.ts --network robinhoodMainnet
 */

const DEFAULT_TREASURY = "0xd3358b1F39A6a71911c6e33717D185F99d43e80d";

/**
 * The live up. deployment on Robinhood Chain (4663).
 * Source: https://up33.xyz/docs/security, each address confirmed by eth_call.
 */
const UP_ROBINHOOD = {
  clFactory: "0x1ac9dB4a2608ba45D6127B1737949b51Bb54B7F3",
  positionManager: "0x07F44c47743A2f36414A82b9F558ECFCf0EEdCEf",
  swapRouter: "0xC062b870E813fcA720f1e002c234369Ab3aB9415",
  quoter: "0x03983AB2C057a2eac211ff01738a1e49ff325B49",
  weth: "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73",
} as const;

/** up.'s 1% tier. See the pre-flight for why this is asserted, not assumed. */
const TICK_SPACING = 2000;
const EXPECTED_FEE = 10_000;

// Same seed list as the Uniswap pad: these are Robinhood-chain "ancient" runners,
// and the anti-vampire shield should be live from block one on both pads.
const ANCIENT_BANNED_ROBINHOOD = [
  "CASHCAT", "Cash Cat",
  "TENDIES",
  "JUGGERNAUT", "The Juggernaut",
  "FOX", "Robin Hood",
  "WISHBONE",
  "STONKS",
  "DFV", "DeepFuckingValue",
  "meow",
  "GME", "GameStop",
];

const CL_FACTORY_ABI = [
  "function tickSpacingToFee(int24) view returns (uint24)",
  "function getUnstakedFee(address) view returns (uint24)",
  "function defaultUnstakedFee() view returns (uint24)",
  "function unstakedFeeModule() view returns (address)",
  "function swapFeeModule() view returns (address)",
];

async function main() {
  const [deployer] = await ethers.getSigners();

  // Gate on whether up. ACTUALLY EXISTS on the chain we are pointed at, rather
  // than on its chain id.
  //
  // Chain id is only a proxy for the thing that matters, and it is a proxy that
  // breaks precisely when you need it most: a Hardhat fork of Robinhood reports
  // 31337, so a chain-id check rejects the fork rehearsal this script's own
  // instructions tell you to run. Deploying a five-contract stack with predicted
  // CREATE addresses is exactly the kind of thing that should never be run for
  // the first time against mainnet.
  //
  // Checking for code at the factory is the real invariant, and it is strictly
  // stronger: it passes on Robinhood, passes on any fork of it, and fails on
  // every chain where these hardcoded addresses would mean nothing.
  const chainId = Number((await ethers.provider.getNetwork()).chainId);
  if ((await ethers.provider.getCode(UP_ROBINHOOD.clFactory)) === "0x") {
    throw new Error(
      `No contract at up.'s CLFactory ${UP_ROBINHOOD.clFactory} on this network ` +
        `(chainId ${chainId}). up. is deployed on Robinhood Chain (4663) only. ` +
        `Run with --network robinhoodMainnet, or against a fork of it ` +
        `(FORK_URL=https://rpc.mainnet.chain.robinhood.com npx hardhat run scripts/deploy-higher.ts).`,
    );
  }
  if (chainId !== 4663) {
    console.log(
      `NOTE: chainId is ${chainId}, not 4663, but up.'s contracts are present. ` +
        `Treating this as a fork rehearsal.`,
    );
    // Step off the fork block before reading anything. A call AT the fork block is
    // treated as historical execution, and Hardhat refuses it without a hardfork
    // activation history for the forked chain. The test suites never hit this
    // because their fixtures mine, which is why the rehearsal path failed while
    // every test passed.
    await ethers.provider.send("evm_mine", []);
    console.log("");
  }

  const treasury = process.env.TREASURY || DEFAULT_TREASURY;
  const owner = process.env.OWNER || treasury;
  const startFdv = ethers.parseEther(process.env.START_FDV || "1.3");
  const bondFdv = ethers.parseEther(process.env.BOND_FDV || "23");
  const bannedSeed = ANCIENT_BANNED_ROBINHOOD;

  if (bondFdv <= startFdv) {
    throw new Error("BOND_FDV must be greater than START_FDV (the curve needs a range)");
  }

  const { clFactory, positionManager: npm, weth } = UP_ROBINHOOD;

  // ---------------------------------------------------------------- pre-flight
  const factory = new ethers.Contract(clFactory, CL_FACTORY_ABI, ethers.provider);

  const fee = Number(await factory.tickSpacingToFee(TICK_SPACING));
  if (fee !== EXPECTED_FEE) {
    throw new Error(
      `up.'s factory maps tick spacing ${TICK_SPACING} to fee ${fee}, not ${EXPECTED_FEE} (1%). ` +
        `The pad hardcodes ${TICK_SPACING} as its 1% tier and its constructor will revert. ` +
        `Do not "fix" this by changing the spacing without checking what the new one costs: ` +
        `on this factory 200 is the 0.3% tier, so the obvious substitution silently cuts fee revenue by ~70%.`,
    );
  }
  console.log(`pre-flight:  tick spacing ${TICK_SPACING} -> fee ${fee} (1%) OK`);

  // Not fatal, but worth surfacing loudly. The locked curve position is UNSTAKED
  // (staking a gauge would forward all its fees to up. voters, which is precisely
  // what the locker exists to prevent). up. can divert a slice of an unstaked
  // position's fees to the pool's gauge via `unstakedFee`. It is 0 on every pad
  // pool today because no pad pool has a gauge, but the module is replaceable and
  // the default is non-zero, so a future gauge on a pad pool would start skimming.
  const defaultUnstaked = Number(await factory.defaultUnstakedFee());
  if (defaultUnstaked !== 0) {
    console.log(
      `pre-flight:  NOTE defaultUnstakedFee is ${defaultUnstaked} (${defaultUnstaked / 10_000}%). ` +
        `Pad pools have no gauge, so their unstakedFee reads 0 and the locker keeps 100% of fees. ` +
        `If a gauge is ever created for a pad pool, that share starts going to voters instead. ` +
        `Watch it; there is no on-chain guard.`,
    );
  }
  console.log(`pre-flight:  swapFeeModule ${await factory.swapFeeModule()} (fees are DYNAMIC; quote, never assume 1%)\n`);

  console.log(`network:     ${network.name} (chainId ${chainId})`);
  console.log(`venue:       up. / Slipstream`);
  console.log(`deployer:    ${deployer.address}`);
  console.log(`treasury:    ${treasury}`);
  console.log(`owner:       ${owner}  (blacklist admin; ${bannedSeed.length} words seeded)`);
  console.log(
    `open FDV:    ${ethers.formatEther(startFdv)} ETH  ->  bond FDV: ${ethers.formatEther(bondFdv)} ETH  (TARGETS)`,
  );

  // The factories are deployed BEFORE the pad (their initcode cannot ride inside
  // it): predict the pad and its locker (the pad's first CREATE, nonce 1). The
  // pad verifies both wirings in its constructor, so a wrong prediction reverts
  // the deploy rather than producing a broken pad.
  const totalSupply = ethers.parseEther("1000000000");
  const nonce = await deployer.getNonce();
  // The pad is the deployer's SECOND transaction from here: the token factory,
  // then the pad. Dropping the poor factory moved this from +2 to +1, and a wrong
  // prediction is caught by the pad's own constructor cross-check rather than
  // producing a broken pad.
  const padAddr = ethers.getCreateAddress({ from: deployer.address, nonce: nonce + 1 });
  const lockerAddr = ethers.getCreateAddress({ from: padAddr, nonce: 1 });

  const tokenFactoryC = await (await ethers.getContractFactory("HigherTokenFactory")).deploy(
    padAddr, npm, lockerAddr, weth, totalSupply,
  );
  await tokenFactoryC.waitForDeployment();
  const pad = await (
    await ethers.getContractFactory("HigherCurvePad")
  ).deploy(
    treasury, startFdv, bondFdv, clFactory, npm, weth, owner, bannedSeed,
    tokenFactoryC.target,
  );
  await pad.waitForDeployment();

  const locker = await pad.locker();
  const [actualStart, actualTop, tickFloor, tickCeil] = await Promise.all([
    pad.actualStartFdv(), pad.actualTopFdv(), pad.tickFloor(), pad.tickCeil(),
  ]);
  const deployBlock = (await pad.deploymentTransaction()?.wait())?.blockNumber ?? 0;

  console.log(`\nHigherCurvePad: ${pad.target}`);
  console.log(`HigherFeeLocker:  ${locker}`);
  console.log(`deploy block:     ${deployBlock}`);
  // The numbers that actually govern the curve. On the 2000 grid these can sit
  // several percent from the targets, so read THESE, not what you passed in.
  console.log(
    `\nACTUAL open FDV:  ${ethers.formatEther(actualStart)} ETH  (asked ${ethers.formatEther(startFdv)})`,
  );
  console.log(
    `ACTUAL bond FDV:  ${ethers.formatEther(actualTop)} ETH  (asked ${ethers.formatEther(bondFdv)})`,
  );
  console.log(`ticks:            floor ${tickFloor}  ceil ${tickCeil}  (multiples of ${TICK_SPACING})`);

  console.log(`\nSet these before building the frontend:`);
  console.log(`  NEXT_PUBLIC_CURVE_PAD_ADDRESS_ROBINHOOD=${pad.target}`);
  console.log(`  NEXT_PUBLIC_CURVE_PAD_DEX_ROBINHOOD=slipstream   # sends NEW launches to up.`);
  console.log(`  web/lib/config.ts -> curvePadStartBlock: ${deployBlock}n`);
  console.log(
    `\n  Before flipping the DEX switch, move the OLD Uniswap curve pad into legacyPads\n` +
      `  with dex: "univ3" so its tokens keep resolving. See docs/UP_PORT.md.`,
  );

  // higher.fm's buy-side fee router. Deployed alongside the pad because it is
  // part of the same product, but deliberately INDEPENDENT of it: the pad does
  // not reference it, and buys fall back to up.'s router untouched if it is never
  // configured in the frontend. That independence is the point. The pool fee can
  // be retuned by up.'s swapFeeManager; this one cannot, because it is skimmed
  // from the input before up.'s contracts are reached.
  let feeRouter = "";
  const buyFeeBps = Number(process.env.BUY_FEE_BPS ?? "100");
  if (process.env.SKIP_FEE_ROUTER !== "1") {
    const fr = await (await ethers.getContractFactory("HigherFeeRouter")).deploy(
      UP_ROBINHOOD.swapRouter, weth, treasury, buyFeeBps, owner,
    );
    await fr.waitForDeployment();
    feeRouter = fr.target as string;
    console.log(`
HigherFeeRouter:  ${feeRouter}  (buy fee ${buyFeeBps} bps -> ${treasury})`);
    console.log(`  NEXT_PUBLIC_BUY_FEE_ROUTER_ROBINHOOD=${feeRouter}`);
  }

  const out = {
    network: network.name,
    venue: "slipstream",
    feeRouter,
    buyFeeBps,
    curvePad: pad.target,
    locker,
    deployBlock,
    treasury,
    owner,
    bannedSeed,
    startFdv: startFdv.toString(),
    bondFdv: bondFdv.toString(),
    actualStartFdv: actualStart.toString(),
    actualTopFdv: actualTop.toString(),
    tickFloor: Number(tickFloor),
    tickCeil: Number(tickCeil),
    tickSpacing: TICK_SPACING,
    clFactory,
    positionManager: npm,
    weth,
    tokenFactory: tokenFactoryC.target,
  };
  const file = path.join(__dirname, `../deployments.higher.${network.name}.json`);
  fs.writeFileSync(file, JSON.stringify(out, null, 2));
  console.log(`\nwrote ${file}`);

  // Self-verify on Blockscout, best-effort. Never throws, so a verify failure
  // cannot undo a good deploy. Args are exactly what each contract was built
  // with, so these are full-match verifications with no manual pass.
  console.log(`\nverifying on Blockscout (best-effort)...`);
  await verifyOnBlockscout(tokenFactoryC.target as string, "contracts/HigherTokenFactory.sol:HigherTokenFactory", [
    padAddr, npm, lockerAddr, weth, totalSupply,
  ]);
  await verifyOnBlockscout(pad.target as string, "contracts/HigherCurvePad.sol:HigherCurvePad", [
    treasury, startFdv, bondFdv, clFactory, npm, weth, owner, bannedSeed,
    tokenFactoryC.target,
  ]);
  await verifyOnBlockscout(locker as string, "contracts/HigherFeeLocker.sol:HigherFeeLocker", [
    npm, weth, treasury,
  ]);
  if (feeRouter) {
    await verifyOnBlockscout(feeRouter, "contracts/HigherFeeRouter.sol:HigherFeeRouter", [
      UP_ROBINHOOD.swapRouter, weth, treasury, buyFeeBps, owner,
    ]);
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
