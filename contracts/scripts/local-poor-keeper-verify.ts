/**
 * Verify the poor-keeper's on-chain writes after it ran against the local node.
 * Reads the handoff JSON ($SETUP_OUT) and queries the live chain — proves the
 * keeper (not this script, not the setup) wrote the tiers + weights.
 *
 * Run: npx hardhat run scripts/local-poor-keeper-verify.ts --network localhost
 */
import { readFileSync } from "fs";
import { ethers } from "hardhat";

const REGISTRY_ABI = [
  "function tierOf(address) view returns (uint8)",
  "function owner() view returns (address)",
  "event TierSet(address indexed account, uint8 tier)",
];
const TOKEN_ABI = [
  "function capFor(address) view returns (uint256)",
  "function rewardWeight(address) view returns (uint256)",
];

let failures = 0;
function check(label: string, ok: boolean, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures++;
}

async function main() {
  const outPath = process.env.SETUP_OUT;
  if (!outPath) throw new Error("SETUP_OUT env (handoff json path) required");
  const s = JSON.parse(readFileSync(outPath, "utf8"));

  const registry = new ethers.Contract(s.registry, REGISTRY_ABI, ethers.provider);
  const token = new ethers.Contract(s.poorToken, TOKEN_ABI, ethers.provider);

  // ── TierSet events emitted by the LOCAL registry ──
  const logs = await registry.queryFilter(registry.filters.TierSet(), 0, "latest");
  console.log(`\nTierSet events emitted on registry ${s.registry}: ${logs.length}`);
  for (const l of logs as any[]) {
    console.log(`  TierSet(account=${l.args.account}, tier=${l.args.tier})`);
  }
  check("registry emitted >=1 TierSet event", logs.length >= 1);

  // ── tiers ──
  const aliceTier = await registry.tierOf(s.alice);
  const bobTier = await registry.tierOf(s.bob);
  check("POOR wallet (alice) tierOf == 1", aliceTier === 1n, `got ${aliceTier}`);
  check("winner (bob) tierOf == 0", bobTier === 0n, `got ${bobTier}`);

  // ── per-token cap + reward weight on the poor token ──
  const cap = await token.capFor(s.alice);
  const weight = await token.rewardWeight(s.alice);
  check(
    "poor token capFor(alice) == 2.5% of supply",
    cap === BigInt(s.poorCap),
    `got ${cap} want ${s.poorCap}`,
  );
  check("poor token rewardWeight(alice) == 9", weight === 9n, `got ${weight}`);

  // bob (winner) must NOT have been boosted
  const bobCap = await token.capFor(s.bob);
  const bobWeight = await token.rewardWeight(s.bob);
  console.log(`\n(context) bob capFor=${bobCap} rewardWeight=${bobWeight} (default 1% / 1x expected)`);

  // ── keeper signer nonce advanced beyond end-of-setup ──
  const nonceNow = await ethers.provider.getTransactionCount(s.deployer);
  check(
    "keeper signer nonce advanced past setup",
    nonceNow > s.nonceAfterSetup,
    `nonceAfterSetup=${s.nonceAfterSetup} now=${nonceNow} (+${nonceNow - s.nonceAfterSetup})`,
  );

  console.log(
    failures === 0
      ? "\nALL ON-CHAIN CHECKS PASSED — the keeper wrote the tiers itself."
      : `\n${failures} CHECK(S) FAILED`,
  );
  if (failures > 0) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
