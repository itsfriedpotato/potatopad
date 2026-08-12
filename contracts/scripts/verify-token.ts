import { ethers, network } from "hardhat";
import * as fs from "fs";
import * as path from "path";

import { verifyOnBlockscout } from "./lib/verify";

/**
 * Verifies a LAUNCHED token as {HigherToken}.
 *
 * Why this is not optional. Blockscout auto-matches new bytecode against
 * already-verified contracts, and a launch token matched potato.fm's
 * {PotatoToken} — so higher.fm coins showed up on the explorer under a
 * different product's name, with a PARTIAL match. That is the one thing a buyer
 * checks before trusting a launch, and it was quietly saying "this came from
 * somewhere else". Verifying explicitly replaces it with a full match under the
 * real name.
 *
 * Constructor args are reconstructed from the chain rather than guessed: name
 * and symbol from the token, the rest from the factory that deployed it, so
 * this cannot drift from what was actually deployed.
 *
 * Env:
 *   TOKEN   required, the launched token address.
 *
 * Run: TOKEN=0x... npx hardhat run scripts/verify-token.ts --network robinhoodMainnet
 */

async function main() {
  const token = process.env.TOKEN;
  if (!token || !ethers.isAddress(token)) throw new Error("set TOKEN=0x... to a launched token address");

  const file = path.join(__dirname, "..", `deployments.higher.${network.name}.json`);
  if (!fs.existsSync(file)) throw new Error(`no deployment file at ${file}`);
  const dep = JSON.parse(fs.readFileSync(file, "utf8"));

  const erc = new ethers.Contract(
    token,
    ["function name() view returns (string)", "function symbol() view returns (string)", "function totalSupply() view returns (uint256)"],
    ethers.provider,
  );
  const factory = new ethers.Contract(
    dep.tokenFactory,
    [
      "function pad() view returns (address)",
      "function locker() view returns (address)",
      "function positionManager() view returns (address)",
      "function totalSupply() view returns (uint256)",
    ],
    ethers.provider,
  );

  const [name, symbol] = await Promise.all([erc.name(), erc.symbol()]);
  const [pad, locker, npm, supply] = await Promise.all([
    factory.pad(), factory.locker(), factory.positionManager(), factory.totalSupply(),
  ]);

  // Must match HigherTokenFactory._initCode exactly, including the two sentinels
  // that encode "no cap": anything else produces a constructor-args mismatch and
  // a failed verify rather than a wrong one.
  const NO_MAX_WALLET = ethers.MaxUint256;
  const NO_ANTI_SNIPE_WINDOW = 0n;
  const args = [name, symbol, supply, pad, npm, locker, NO_MAX_WALLET, NO_ANTI_SNIPE_WINDOW];

  console.log(`token:   ${token}`);
  console.log(`name:    ${name} (${symbol})`);
  console.log(`supply:  ${ethers.formatUnits(supply, 18)}`);
  console.log(`pad:     ${pad}`);
  console.log(`locker:  ${locker}`);
  console.log(`npm:     ${npm}`);
  console.log(`maxWallet / antiSnipe: MAX_UINT256 / 0  (no cap)`);

  const onChainSupply = await erc.totalSupply();
  if (onChainSupply !== supply) {
    throw new Error(`supply mismatch: token says ${onChainSupply}, factory says ${supply}`);
  }

  console.log("\nverifying on Blockscout...");
  await verifyOnBlockscout(token, "contracts/HigherToken.sol:HigherToken", args);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
