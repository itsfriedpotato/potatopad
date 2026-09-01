import { ethers, network } from "hardhat";
import * as fs from "fs";
import * as path from "path";

/**
 * Launches a token on a deployed higher.fm pad. This is the self-test: it does
 * exactly what the website will do, before the website is pointed at anything.
 *
 * The pad address comes from the deployment JSON, so this cannot be aimed at a
 * stale pad by forgetting to update a constant.
 *
 * Env:
 *   NAME       token name                         (default "Higher Test")
 *   SYMBOL     token symbol                       (default "HITEST")
 *   DEV_BUY    ETH to spend buying at launch      (default 0)
 *   PAD        override the pad address
 *
 * MIND THE DEV BUY. During the anti-snipe window (300 blocks, ~30s at Robinhood's
 * 0.1s blocks) no wallet may hold more than 2% of supply, and the pad reverts the
 * WHOLE launch if the dev buy breaks that. At the ~1.383 ETH opening FDV that cap
 * is roughly 0.028 ETH before price impact, so anything above ~0.02 will fail.
 * Leave DEV_BUY at 0 for a first smoke test.
 *
 * PowerShell:
 *   $env:NAME = "Higher Test"; $env:SYMBOL = "HITEST"
 *   npx hardhat run scripts/launch-higher.ts --network robinhoodMainnet
 */

async function main() {
  const [signer] = await ethers.getSigners();

  const file = path.join(__dirname, `../deployments.higher.${network.name}.json`);
  let padAddr = process.env.PAD ?? "";
  let deployment: Record<string, string> = {};
  if (!padAddr) {
    if (!fs.existsSync(file)) {
      throw new Error(`No deployment file at ${file}. Deploy first, or set PAD=0x...`);
    }
    deployment = JSON.parse(fs.readFileSync(file, "utf8"));
    padAddr = deployment.curvePad;
  }

  const name = process.env.NAME ?? "Higher Test";
  const symbol = process.env.SYMBOL ?? "HITEST";
  const devBuy = ethers.parseEther(process.env.DEV_BUY ?? "0");

  // On a FORK, step off the fork block before reading. A call at the fork block
  // is historical execution, which Hardhat refuses without a hardfork activation
  // history for the forked chain. Real networks report their own id and skip this.
  const chainId = Number((await ethers.provider.getNetwork()).chainId);
  if (chainId !== 4663) {
    console.log(`(chainId ${chainId}, treating as a fork rehearsal)`);
    await ethers.provider.send("evm_mine", []);
  }

  const pad = await ethers.getContractAt("HigherCurvePad", padAddr);

  // Fail before spending gas rather than after. A pad address that is actually a
  // different contract would otherwise revert deep inside with nothing useful.
  if ((await ethers.provider.getCode(padAddr)) === "0x") {
    throw new Error(`No contract at ${padAddr} on ${network.name}`);
  }
  const [tickSpacing, openFdv, bondFdv] = await Promise.all([
    pad.TICK_SPACING(),
    pad.actualStartFdv(),
    pad.actualTopFdv(),
  ]);

  console.log(`network:   ${network.name}`);
  console.log(`pad:       ${padAddr}  (tick spacing ${tickSpacing})`);
  console.log(`creator:   ${signer.address}`);
  console.log(`balance:   ${ethers.formatEther(await ethers.provider.getBalance(signer.address))} ETH`);
  console.log(
    `curve:     opens ${ethers.formatEther(openFdv)} ETH -> bonds ${ethers.formatEther(bondFdv)} ETH`,
  );
  console.log(`launching: ${name} (${symbol}), devBuy=${ethers.formatEther(devBuy)} ETH\n`);

  const meta = {
    imageURI: process.env.IMAGE ?? "",
    website: process.env.WEBSITE ?? "https://higher.fm",
    twitter: process.env.TWITTER ?? "",
    telegram: process.env.TELEGRAM ?? "",
  };
  // Fresh entropy per launch: the pad derives the token's CREATE2 address from
  // it, so reusing a salt just makes the pad grind past an occupied address.
  const salt = ethers.hexlify(ethers.randomBytes(32));

  const tx = await pad.createToken(name, symbol, meta, salt, { value: devBuy });

  console.log(`sent ${tx.hash}, waiting...`);
  const rc = await tx.wait();

  let token = "";
  let pool = "";
  for (const log of rc!.logs) {
    try {
      const p = pad.interface.parseLog(log as never);
      if (p?.name === "TokenCreated") {
        token = p.args.token as string;
        pool = p.args.pool as string;
      }
    } catch {
      /* logs from up.'s factory/pool/NPM, which this ABI cannot decode */
    }
  }
  if (!token) throw new Error("launch mined but emitted no TokenCreated");

  const info = await pad.curves(token);
  const explorer = "https://robinhoodchain.blockscout.com";

  console.log(`\n  token:     ${token}`);
  console.log(`  pool:      ${pool}`);
  console.log(`  positionId ${info.positionId}  (held by the locker, forever)`);
  console.log(`  gas used   ${rc!.gasUsed}`);
  console.log(`\n  explorer:  ${explorer}/token/${token}`);
  console.log(`  pool:      ${explorer}/address/${pool}`);
  console.log(`  trade:     https://up33.xyz/trade?outputCurrency=${token}`);
  console.log(`  chart:     https://www.geckoterminal.com/robinhood/pools/${pool}`);
  console.log(
    `\n  GeckoTerminal indexes up. as 'up-v3' but takes a few minutes and some ` +
      `volume before a brand new pool appears. An empty chart right after launch is normal.`,
  );
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
