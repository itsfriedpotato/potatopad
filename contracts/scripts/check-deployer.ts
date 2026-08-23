import { ethers, network } from "hardhat";

/**
 * Checks whether a wallet can actually deploy or launch on HyperEVM, before you
 * need it to.
 *
 * There are three prerequisites and only one of them is obvious. Funding is the
 * obvious one and the cheapest — the whole deploy is about 0.01 HYPE. The other
 * two fail in ways that look like nothing happening:
 *
 *   HYPERCORE ACCOUNT. Holding HYPE on the EVM side does not create one. A fresh
 *   wallet returns role "missing" to the L1, and any account-level action is
 *   rejected with "User or API Wallet does not exist". Fixed by sending a little
 *   HYPE to the system address 0x2222…2222, which credits HyperCore spot.
 *
 *   BIG BLOCKS. Three of the four deploys, and every launch, exceed the 3M
 *   small-block gas cap. Without the flag those transactions are not rejected —
 *   they are simply never includable, so the deploy hangs rather than errors.
 *   Needs the HyperCore account above to exist first.
 *
 * Run for the configured signer:
 *   npx hardhat run scripts/check-deployer.ts --network hyperEvm
 * Or for any address, without needing its key:
 *   ADDRESS=0x... npx hardhat run scripts/check-deployer.ts --network hyperEvm
 */

const SYSTEM_HYPE_BRIDGE = "0x2222222222222222222222222222222222222222";
/** Enough for a full deploy plus a launch, with room to spare. */
const RECOMMENDED_HYPE = 0.5;

async function main() {
  const net = await ethers.provider.getNetwork();
  if (net.chainId !== 999n) throw new Error(`expected chainId 999, got ${net.chainId}`);

  let address = process.env.ADDRESS;
  if (!address) {
    const [signer] = await ethers.getSigners();
    if (!signer) {
      throw new Error(
        "no signer configured and no ADDRESS given.\n" +
          "  Set HYPER_DEPLOYER_PRIVATE_KEY (or DEPLOYER_PRIVATE_KEY) in contracts/.env,\n" +
          "  or pass ADDRESS=0x... to check a wallet whose key you do not have here.",
      );
    }
    address = signer.address;
  }
  address = ethers.getAddress(address);
  console.log(`checking ${address} on ${network.name}\n`);

  const problems: string[] = [];

  // 1. gas
  const bal = await ethers.provider.getBalance(address);
  const hype = Number(ethers.formatEther(bal));
  if (hype >= RECOMMENDED_HYPE) {
    console.log(`  ok    funded                ${hype} HYPE`);
  } else if (hype > 0) {
    console.log(`  warn  funded                ${hype} HYPE (recommend >= ${RECOMMENDED_HYPE})`);
  } else {
    console.log(`  FAIL  funded                0 HYPE`);
    problems.push("send it some HYPE on HyperEVM");
  }

  // 2. HyperCore account
  const role = await fetch("https://api.hyperliquid.xyz/info", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ type: "userRole", user: address.toLowerCase() }),
  }).then((r) => r.json()).then((d: any) => d?.role).catch(() => null);
  if (role && role !== "missing") {
    console.log(`  ok    HyperCore account     role "${role}"`);
  } else {
    console.log(`  FAIL  HyperCore account     role "${role ?? "unknown"}"`);
    problems.push(
      `create one by sending ~0.1 HYPE from this wallet to ${SYSTEM_HYPE_BRIDGE} on HyperEVM ` +
        `(the HYPE system bridge — it credits HyperCore spot). Recoverable afterwards.`,
    );
  }

  // 3. big blocks
  const big = await ethers.provider.send("eth_usingBigBlocks", [address]);
  if (big) {
    console.log(`  ok    big blocks            enabled`);
  } else {
    console.log(`  FAIL  big blocks            disabled`);
    problems.push(
      "enable them: npx hardhat run scripts/enable-big-blocks.ts --network hyperEvm " +
        "(needs this wallet's key in .env, and the HyperCore account above)",
    );
  }

  console.log(
    problems.length
      ? `\nNOT READY:\n  - ${problems.join("\n  - ")}`
      : "\nready to deploy and launch.",
  );
  if (problems.length) process.exitCode = 1;
}

main().catch((e) => {
  console.error(String(e.message ?? e).slice(0, 500));
  process.exitCode = 1;
});
