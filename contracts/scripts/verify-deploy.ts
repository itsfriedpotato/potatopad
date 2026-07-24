import { ethers, network } from "hardhat";
import * as fs from "fs";
import * as path from "path";

import { CANONICAL } from "./lib/canonical";

/**
 * Read-only post-deploy check: confirms the deployed pads and their fee locker
 * are on chain and wired to the right Uniswap V3 stack and the 1% pool tier.
 * No transactions are sent.
 *
 *   npx hardhat run scripts/verify-deploy.ts --network robinhoodMainnet
 *   npx hardhat run scripts/verify-deploy.ts --network arcTestnet
 *
 * This used to read `deployments.robinhoodMainnet.json` by literal filename and
 * compare against hardcoded Robinhood addresses, so it was unusable on any other
 * chain. It now derives both from the active network, and covers PotatoCurvePad
 * (the PRIMARY launcher) as well as the legacy PotatoPad — checking only the
 * legacy pad would have passed while saying nothing about an Arc deploy, since
 * only the curve pad is deployed there.
 *
 * Whichever deployment files exist for the network are checked; missing ones are
 * skipped rather than treated as failures.
 */

type Checks = Record<string, boolean>;

function readDeployment(file: string): any | null {
  const p = path.join(__dirname, "..", file);
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf8")) : null;
}

function report(title: string, lines: string[], checks: Checks): boolean {
  console.log(`\n=== ${title} ===`);
  for (const l of lines) console.log(l);
  console.log("");
  let ok = true;
  for (const [k, v] of Object.entries(checks)) {
    console.log(`${v ? "OK  " : "FAIL"} ${k}`);
    if (!v) ok = false;
  }
  return ok;
}

async function verifyCurvePad(d: any, expected: { npm: string; weth: string }): Promise<boolean> {
  const pad = await ethers.getContractAt("PotatoCurvePad", d.curvePad);
  const locker = await ethers.getContractAt("PotatoFeeLocker", d.locker);

  const [treasury, lockerAddr, npm, weth, poolFee, totalSupply, startFdv, topFdv, antiSnipe] =
    await Promise.all([
      pad.treasury(), pad.locker(), pad.positionManager(), pad.weth(),
      pad.POOL_FEE(), pad.TOTAL_SUPPLY(), pad.actualStartFdv(), pad.actualTopFdv(),
      pad.antiSnipeBlocks(),
    ]);
  const [lpPad, lpNpm, lpWeth] = await Promise.all([
    locker.pad(), locker.positionManager(), locker.weth(),
  ]);

  const padCode = await ethers.provider.getCode(d.curvePad);
  const lockerCode = await ethers.provider.getCode(d.locker);

  return report(
    `PotatoCurvePad (primary) @ ${d.curvePad}`,
    [
      `pad has code:        ${padCode.length > 2}`,
      `locker has code:     ${lockerCode.length > 2}`,
      `pad.treasury         = ${treasury}`,
      `pad.locker           = ${lockerAddr}`,
      `pad.positionManager  = ${npm}`,
      `pad.weth             = ${weth}`,
      `pad.POOL_FEE         = ${poolFee.toString()} (10000 = 1% tier)`,
      `pad.actualStartFdv   = ${ethers.formatEther(startFdv)}`,
      `pad.actualTopFdv     = ${ethers.formatEther(topFdv)}`,
      `pad.antiSnipeBlocks  = ${antiSnipe.toString()}`,
      `locker.positionMgr   = ${lpNpm}`,
      `locker.weth          = ${lpWeth}`,
    ],
    {
      "pad + locker both deployed": padCode.length > 2 && lockerCode.length > 2,
      "locker <-> pad linked":
        lockerAddr.toLowerCase() === d.locker.toLowerCase() &&
        lpPad.toLowerCase() === d.curvePad.toLowerCase(),
      "pad NPM matches this network's Uniswap V3":
        npm.toLowerCase() === expected.npm.toLowerCase(),
      "pad WETH matches this network's wrapped native":
        weth.toLowerCase() === expected.weth.toLowerCase(),
      "locker agrees with pad on NPM + WETH":
        lpNpm.toLowerCase() === npm.toLowerCase() &&
        lpWeth.toLowerCase() === weth.toLowerCase(),
      "1% pool tier": poolFee.toString() === "10000",
      "supply 1B": ethers.formatUnits(totalSupply, 18) === "1000000000.0",
      "curve has a range (top > start)": topFdv > startFdv,
    },
  );
}

async function verifyLegacyPad(d: any, expected: { npm: string; weth: string }): Promise<boolean> {
  const pad = await ethers.getContractAt("PotatoPad", d.pad);
  const locker = await ethers.getContractAt("PotatoFeeLocker", d.locker);

  const [treasury, graduationEth, lockerAddr, totalSupply, curveSupply, poolFee] =
    await Promise.all([
      pad.treasury(), pad.graduationEth(), pad.locker(),
      pad.TOTAL_SUPPLY(), pad.CURVE_SUPPLY(), pad.POOL_FEE(),
    ]);
  const [lpPad, lpNpm, lpWeth] = await Promise.all([
    locker.pad(), locker.positionManager(), locker.weth(),
  ]);

  return report(
    `PotatoPad (legacy, read-only) @ ${d.pad}`,
    [
      `pad.treasury       = ${treasury}`,
      `pad.graduationEth  = ${ethers.formatEther(graduationEth)}`,
      `pad.locker         = ${lockerAddr}`,
      `pad.POOL_FEE       = ${poolFee.toString()}`,
      `locker.positionMgr = ${lpNpm}`,
      `locker.weth        = ${lpWeth}`,
    ],
    {
      "locker <-> pad linked":
        lockerAddr.toLowerCase() === d.locker.toLowerCase() &&
        lpPad.toLowerCase() === d.pad.toLowerCase(),
      "NPM matches this network's Uniswap V3": lpNpm.toLowerCase() === expected.npm.toLowerCase(),
      "WETH matches this network's wrapped native":
        lpWeth.toLowerCase() === expected.weth.toLowerCase(),
      "1% pool tier": poolFee.toString() === "10000",
      "supply 1B / curve 800M":
        ethers.formatUnits(totalSupply, 18) === "1000000000.0" &&
        ethers.formatUnits(curveSupply, 18) === "800000000.0",
    },
  );
}

async function main() {
  const net = network.name;
  const stack = CANONICAL[net];
  if (!stack || !stack.npm || !stack.weth) {
    throw new Error(
      `no Uniswap V3 stack configured for '${net}' — nothing to verify against.\n` +
        `  See scripts/lib/canonical.ts.`,
    );
  }
  console.log(`network: ${net}`);
  console.log(`expected NPM:  ${stack.npm}`);
  console.log(`expected WETH: ${stack.weth}`);

  const curve = readDeployment(`deployments.curve.${net}.json`);
  const legacy = readDeployment(`deployments.${net}.json`);

  if (!curve && !legacy) {
    throw new Error(
      `no deployment files found for '${net}'.\n` +
        `  Expected deployments.curve.${net}.json and/or deployments.${net}.json`,
    );
  }

  let allOk = true;
  if (curve) allOk = (await verifyCurvePad(curve, stack)) && allOk;
  else console.log(`\n(no deployments.curve.${net}.json — skipping curve pad)`);
  if (legacy) allOk = (await verifyLegacyPad(legacy, stack)) && allOk;
  else console.log(`\n(no deployments.${net}.json — skipping legacy pad)`);

  console.log(
    `\n${allOk ? "ALL CHECKS PASSED - deploy is correctly wired" : "SOME CHECKS FAILED - investigate before launching tokens"}`,
  );
  if (!allOk) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
