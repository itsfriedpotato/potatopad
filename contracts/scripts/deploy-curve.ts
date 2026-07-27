import { ethers, network } from "hardhat";
import * as fs from "fs";
import * as path from "path";

import FactoryArtifact from "@uniswap/v3-core/artifacts/contracts/UniswapV3Factory.sol/UniswapV3Factory.json";
import NPMArtifact from "@uniswap/v3-periphery/artifacts/contracts/NonfungiblePositionManager.sol/NonfungiblePositionManager.json";
import QuoterV2Artifact from "@uniswap/v3-periphery/artifacts/contracts/lens/QuoterV2.sol/QuoterV2.json";
import SwapRouter02Artifact from "./vendor/SwapRouter02.json";
import { requireV3Stack } from "./lib/canonical";
import { verifyOnBlockscout } from "./lib/verify";

/**
 * Deploys {PotatoCurvePad} — the bonding-curve launcher — and the fee locker it
 * creates in its constructor.
 *
 * `scripts/deploy.ts` deploys the LEGACY direct-to-Uniswap pad; this is its
 * counterpart. Without it the curve pad has no deploy path at all, even though
 * web/.env.example designates it the PRIMARY launcher.
 *
 * The constructor also takes the blacklist admin (`owner_`) and the seed word
 * list (`initialBannedWords_`), so the anti-vampire shield is live from block one
 * rather than something to remember afterwards.
 *
 * Env overrides:
 *   TREASURY           fee recipient               (default: PotatoPad treasury)
 *   OWNER              blacklist admin             (default: TREASURY)
 *   START_FDV          opening FDV, in the chain's QUOTE asset   (default: per
 *                      chain, see FDV_DEFAULTS — Robinhood is 1.3 ETH, matching
 *                      the live pad, so the deploy reproduces production economics
 *                      with NO override needed)
 *   BOND_FDV           bond-price FDV, same units                (default: per
 *                      chain — Robinhood 23 ETH)
 *   ANTI_SNIPE_BLOCKS  max-wallet (2%) window      (default: per-chain, see
 *                      ANTI_SNIPE_DEFAULTS — it is a duration in blocks and
 *                      MUST track the chain's block time)
 *
 * START_FDV_ETH / BOND_FDV_ETH remain accepted as the historical aliases. The
 * units are the chain's quote asset, not necessarily ETH: on Arc the gas and
 * quote token is USDC, so "3" there means 3 USDC, not 3 ETH. When porting a
 * chain's economics, convert by USD VALUE rather than copying the number across.
 *
 * Run: npx hardhat run scripts/deploy-curve.ts --network robinhoodMainnet
 *      npx hardhat run scripts/deploy-curve.ts --network arcTestnet
 *
 * On a chain with no Uniswap V3 (Arc), run scripts/deploy-univ3.ts FIRST and
 * export the addresses it prints.
 */
const DEFAULT_TREASURY = "0xd3358b1F39A6a71911c6e33717D185F99d43e80d";

// Seed the on-chain anti-vampire blacklist with the curated "ancient" runners'
// names AND symbols (they differ). Owner-updatable post-deploy via setBanned().
//
// These are Robinhood-chain tokens specifically, so the seed is applied only
// there — banning "GameStop" on Arc would block a legitimate launch for no
// reason. Other chains start with an empty list and can be seeded post-deploy.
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

/**
 * Per-chain anti-snipe window, in BLOCKS.
 *
 * This is baked immutably into every token the pad ever launches
 * (PotatoToken.antiSnipeDeadlineBlock), so a wrong value here cannot be fixed
 * later without redeploying the pad. It is a duration, so it MUST be recomputed
 * from each chain's block time:
 *
 *   Robinhood  ~0.1s blocks  -> 1200 blocks ~= 2 min
 *   Arc        ~0.48s blocks ->  250 blocks ~= 2 min
 *
 * Using Robinhood's 1200 on Arc would give a 9.6-minute window instead of 2.
 */
/**
 * Hardhat network name -> the suffix used by the frontend's NEXT_PUBLIC_*_<SUFFIX>
 * env vars (see web/lib/config.ts). Without an entry, the uppercased network name
 * is used, which would give the unwieldy `..._ARCTESTNET`.
 */
const ENV_SUFFIX: Record<string, string> = {
  robinhoodMainnet: "ROBINHOOD",
  arcTestnet: "ARC",
  arcLocal: "ARC", // local rehearsal writes the same var the real deploy does
  arcMainnet: "ARC_MAINNET",
};

const ANTI_SNIPE_DEFAULTS: Record<string, string> = {
  robinhoodMainnet: "1200",
  robinhoodTestnet: "1200",
  arcTestnet: "250",
  arcLocal: "250", // local rehearsal of the Arc deploy — same value as the real one
  // Arc mainnet: 250 assumes mainnet keeps testnet's ~0.48s blocks. RE-CHECK
  // against the live chain before deploying — this value is immutable per token.
  arcMainnet: "250",
};
const ANTI_SNIPE_FALLBACK = "1200";

/**
 * Per-chain FDV bounds (open → bond), in the chain's QUOTE asset. These ARE the
 * production economics — the deploy should reproduce the live pad by default, so
 * nobody has to remember to pass START_FDV/BOND_FDV and risk shipping the wrong
 * curve (a 3/75 fat-finger already caused one redeploy). Env still overrides.
 *
 *   Robinhood: open 1.3 ETH (~$2.5k) → bond 23 ETH (~$44k) — matches 0x006238.
 */
const FDV_DEFAULTS: Record<string, { start: string; bond: string }> = {
  robinhoodMainnet: { start: "1.3", bond: "23" },
  robinhoodTestnet: { start: "1.3", bond: "23" },
};
const FDV_FALLBACK = { start: "3", bond: "75" };

async function main() {
  const [deployer] = await ethers.getSigners();
  const treasury = process.env.TREASURY || DEFAULT_TREASURY;
  const owner = process.env.OWNER || treasury;

  const isLocal = network.name === "hardhat" || network.name === "localhost";
  const bannedSeed = network.name.startsWith("robinhood") ? ANCIENT_BANNED_ROBINHOOD : [];

  // The FDV bounds are denominated in the chain's QUOTE asset, which is whatever
  // the wrapped native wraps: ETH on Robinhood, USDC on Arc. The historical env
  // names say _ETH; the non-suffixed aliases are preferred on a chain where the
  // quote asset is not ETH, since "START_FDV_ETH=4000" on Arc means 4000 USDC and
  // reads as nonsense. Both names accept the same 18-decimal value.
  const quoteSymbol = network.name.startsWith("arc") ? "USDC" : "ETH";
  const fdvDefault = FDV_DEFAULTS[network.name] ?? FDV_FALLBACK;
  const startFdv = ethers.parseEther(process.env.START_FDV || process.env.START_FDV_ETH || fdvDefault.start);
  const bondFdv = ethers.parseEther(process.env.BOND_FDV || process.env.BOND_FDV_ETH || fdvDefault.bond);
  const antiSnipeBlocks = BigInt(
    process.env.ANTI_SNIPE_BLOCKS || ANTI_SNIPE_DEFAULTS[network.name] || ANTI_SNIPE_FALLBACK,
  );

  if (bondFdv <= startFdv) {
    throw new Error("BOND_FDV must be greater than START_FDV (the curve needs a range)");
  }

  console.log(`network:     ${network.name}`);
  console.log(`deployer:    ${deployer.address}`);
  console.log(`treasury:    ${treasury}`);
  console.log(`owner:       ${owner}  (blacklist admin; ${bannedSeed.length} words seeded)`);
  console.log(
    `open FDV:    ${ethers.formatEther(startFdv)} ${quoteSymbol}  ->  bond FDV: ${ethers.formatEther(bondFdv)} ${quoteSymbol}`,
  );
  console.log(`anti-snipe:  ${antiSnipeBlocks} blocks (max wallet 2%)\n`);

  let factory: string, npm: string, weth: string;
  // Local only: the frontend also needs a SwapRouter02 (multicall + unwrapWETH9)
  // and a QuoterV2 for in-app trading. Deployed here so `--network localhost` is
  // a true one-shot — create AND trade a poor token in the UI with no other setup.
  let localSwapRouter = "", localQuoter = "";
  if (!isLocal) {
    // Throws with an actionable message when the network is unknown OR when its
    // stack is only half-configured (the Arc entries read from env, which would
    // otherwise surface as a confusing zero-address constructor revert).
    ({ factory, npm, weth } = requireV3Stack(network.name));
  } else {
    const wethC = await (await ethers.getContractFactory("WETH9")).deploy();
    const factoryC = await (await ethers.getContractFactoryFromArtifact(FactoryArtifact)).deploy();
    const npmC = await (
      await ethers.getContractFactoryFromArtifact(NPMArtifact)
    ).deploy(factoryC.target, wethC.target, ethers.ZeroAddress);
    [factory, npm, weth] = [factoryC.target as string, npmC.target as string, wethC.target as string];
    // SwapRouter02(_factoryV2, factoryV3, _positionManager, _WETH9) — no V2, so
    // zero. Vendored JSON isn't a full hardhat artifact, so build the factory
    // straight from its abi + bytecode.
    const routerC = await new ethers.ContractFactory(
      SwapRouter02Artifact.abi,
      SwapRouter02Artifact.bytecode,
      deployer,
    ).deploy(ethers.ZeroAddress, factory, npm, weth);
    await routerC.waitForDeployment();
    // QuoterV2(_factory, _WETH9).
    const quoterC = await (
      await ethers.getContractFactoryFromArtifact(QuoterV2Artifact)
    ).deploy(factory, weth);
    await quoterC.waitForDeployment();
    localSwapRouter = routerC.target as string;
    localQuoter = quoterC.target as string;
    console.log(`local WETH9:                      ${weth}`);
    console.log(`local UniswapV3Factory:           ${factory}`);
    console.log(`local NonfungiblePositionManager: ${npm}`);
    console.log(`local SwapRouter02:               ${localSwapRouter}`);
    console.log(`local QuoterV2:                   ${localQuoter}\n`);
  }

  // Give-the-Poor tier registry: reuse an existing one (POOR_REGISTRY) or deploy
  // a fresh one with POOR_KEEPER (default: deployer) as the tier-writing keeper.
  let poorRegistry = process.env.POOR_REGISTRY || "";
  // Track whether THIS run deployed the registry: only then do we know its keeper
  // (the ctor arg), so only then can we verify it. A reused POOR_REGISTRY is left
  // alone (it is presumably already verified from its own deploy).
  let deployedRegistry = false;
  let registryKeeper = "";
  if (poorRegistry) {
    console.log(`poorRegistry: ${poorRegistry} (existing)`);
  } else {
    const keeper = process.env.POOR_KEEPER || deployer.address;
    const reg = await (await ethers.getContractFactory("PoorRegistry")).deploy(keeper);
    await reg.waitForDeployment();
    poorRegistry = reg.target as string;
    deployedRegistry = true;
    registryKeeper = keeper;
    console.log(`poorRegistry: ${poorRegistry} (new, keeper ${keeper})`);
  }

  // The factories are deployed BEFORE the pad (their initcode can't ride inside
  // it): predict the pad (nonce+2) and its locker (the pad's first CREATE, nonce 1).
  const totalSupply = ethers.parseEther("1000000000");
  const maxWallet = totalSupply / 50n;
  const nonce = await deployer.getNonce();
  const padAddr = ethers.getCreateAddress({ from: deployer.address, nonce: nonce + 2 });
  const lockerAddr = ethers.getCreateAddress({ from: padAddr, nonce: 1 });
  const tokenFactoryC = await (await ethers.getContractFactory("PotatoTokenFactory")).deploy(
    padAddr, npm, lockerAddr, weth, totalSupply, maxWallet, antiSnipeBlocks,
  );
  await tokenFactoryC.waitForDeployment();
  const poorFactoryC = await (await ethers.getContractFactory("PotatoPoorTokenFactory")).deploy(
    padAddr, npm, lockerAddr, weth, poorRegistry, totalSupply, maxWallet, antiSnipeBlocks,
  );
  await poorFactoryC.waitForDeployment();

  const pad = await (
    await ethers.getContractFactory("PotatoCurvePad")
  ).deploy(treasury, startFdv, bondFdv, antiSnipeBlocks, factory, npm, weth, owner, bannedSeed, poorRegistry, tokenFactoryC.target, poorFactoryC.target);
  await pad.waitForDeployment();

  const locker = await pad.locker();
  const [actualStart, actualTop] = await Promise.all([pad.actualStartFdv(), pad.actualTopFdv()]);
  // The frontend needs this to know which block to start scanning launch logs from.
  const deployBlock = (await pad.deploymentTransaction()?.wait())?.blockNumber ?? 0;

  console.log(`PotatoCurvePad:  ${pad.target}`);
  console.log(`PotatoFeeLocker: ${locker}`);
  console.log(`deploy block:    ${deployBlock}`);
  console.log(
    `actual open FDV: ${ethers.formatEther(actualStart)} ${quoteSymbol}  |  bond FDV: ${ethers.formatEther(actualTop)} ${quoteSymbol}`,
  );
  if (isLocal) {
    // Everything the local UI + keeper need, ready to paste.
    console.log(`\n── paste into web/.env.local ──`);
    console.log(`NEXT_PUBLIC_CURVE_PAD_ADDRESS_LOCALHOST=${pad.target}`);
    console.log(`NEXT_PUBLIC_WETH_ADDRESS_LOCALHOST=${weth}`);
    console.log(`NEXT_PUBLIC_SWAP_ROUTER_LOCALHOST=${localSwapRouter}`);
    console.log(`NEXT_PUBLIC_QUOTER_LOCALHOST=${localQuoter}`);
    console.log(`  then in web/lib/config.ts set the localhost curvePadStartBlock: ${deployBlock}n`);
    console.log(`\n── run the keeper against this local chain ──`);
    console.log(`  CHAIN_ID=31337 RPC_URL=http://127.0.0.1:8545 \\`);
    console.log(`  POOR_REGISTRY=${poorRegistry} CURVE_PAD=${pad.target} \\`);
    console.log(`  POOR_KEEPER_PRIVATE_KEY=<the POOR_KEEPER account's private key> \\`);
    console.log(`  MIN_TRADES=1 MIN_AGE_BLOCKS=0 POOR_MAX_ETH=0.01 DRY_RUN=1 \\`);
    console.log(`  npx tsx web/scripts/poor-keeper.mts   # DRY_RUN=1 first, then drop it`);
  } else {
    console.log(`\nSet these before building the frontend:`);
    console.log(`  NEXT_PUBLIC_CURVE_PAD_ADDRESS_${ENV_SUFFIX[network.name] ?? network.name.toUpperCase()}=${pad.target}`);
    console.log(`  web/lib/config.ts -> curvePadStartBlock: ${deployBlock}n`);
  }

  const out = {
    network: network.name,
    curvePad: pad.target,
    locker,
    deployBlock,
    treasury,
    owner,
    bannedSeed,
    startFdv: startFdv.toString(),
    bondFdv: bondFdv.toString(),
    antiSnipeBlocks: antiSnipeBlocks.toString(),
    v3Factory: factory,
    positionManager: npm,
    weth,
    poorRegistry,
    tokenFactory: tokenFactoryC.target,
    poorTokenFactory: poorFactoryC.target,
  };
  const file = path.join(__dirname, `../deployments.curve.${network.name}.json`);
  fs.writeFileSync(file, JSON.stringify(out, null, 2));
  console.log(`\nwrote ${file}`);

  // Self-verify on the chain's Blockscout, best-effort. Runs LAST and never
  // throws (see verifyOnBlockscout), so a verify failure cannot undo a good
  // deploy. Skipped automatically on local chains (no explorer). We pass the
  // exact args each contract was constructed with, so these are full-match
  // verifications with no manual pass.
  if (!isLocal) {
    console.log(`\nverifying on ${network.name} Blockscout (best-effort)...`);
    await verifyOnBlockscout(tokenFactoryC.target as string, "contracts/PotatoTokenFactory.sol:PotatoTokenFactory", [
      padAddr, npm, lockerAddr, weth, totalSupply, maxWallet, antiSnipeBlocks,
    ]);
    await verifyOnBlockscout(poorFactoryC.target as string, "contracts/PotatoPoorTokenFactory.sol:PotatoPoorTokenFactory", [
      padAddr, npm, lockerAddr, weth, poorRegistry, totalSupply, maxWallet, antiSnipeBlocks,
    ]);
    await verifyOnBlockscout(pad.target as string, "contracts/PotatoCurvePad.sol:PotatoCurvePad", [
      treasury, startFdv, bondFdv, antiSnipeBlocks, factory, npm, weth, owner, bannedSeed,
      poorRegistry, tokenFactoryC.target, poorFactoryC.target,
    ]);
    await verifyOnBlockscout(locker as string, "contracts/PotatoFeeLocker.sol:PotatoFeeLocker", [
      npm, weth, treasury,
    ]);
    if (deployedRegistry) {
      await verifyOnBlockscout(poorRegistry, "contracts/PoorRegistry.sol:PoorRegistry", [registryKeeper]);
    }
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
