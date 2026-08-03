import { ethers } from "hardhat";

/**
 * Sweep uncollected trading fees on EVERY PotatoPad token, across all pads.
 *
 * Trading fees accrue inside each token's locked Uniswap V3 position and are only
 * realized when someone calls `collect(positionId)` on that pad's PotatoFeeLocker.
 * `collect()` is permissionless and its payouts do NOT depend on msg.sender: it
 * pulls the fees to the locker, then auto-pushes the treasury's 50% to the
 * treasury wallet, streams the holders' slice (reward tokens), credits the
 * creator's share as a claimable balance, and burns the launched-token side. So
 * ANY funded wallet can run this and the money still lands with the right parties.
 *
 * This script enumerates every position (scanning `TokenCreated` on each pad),
 * previews the WETH about to be realized, then collects them in batched
 * Multicall3 transactions (allowFailure, so one bad position never blocks the
 * rest). The treasury share is swept automatically; creators then claim their
 * half via the site's Harvest card or `claim(WETH)`.
 *
 * Usage (the account signs + pays gas; it need NOT be the treasury):
 *   DRY_RUN=1  npx hardhat run scripts/collect-all-fees.ts --network robinhoodMainnet   # preview only
 *   COLLECTOR_PRIVATE_KEY=0x<funded>  npx hardhat run scripts/collect-all-fees.ts --network robinhoodMainnet
 *
 * robinhoodMainnet signs with DEPLOYER_PRIVATE_KEY by default; COLLECTOR_PRIVATE_KEY
 * overrides it if you want to sweep from a different funded wallet.
 */

const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11";
const WETH = "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73";
const TREASURY = "0xd3358b1F39A6a71911c6e33717D185F99d43e80d";

// Every pad that ever launched a token, with its position getter kind.
const PADS: { kind: "curve" | "direct"; address: string }[] = [
  { kind: "curve", address: "0xbE2aCD9044516399aa4C697c299571664fBe9d4B" },
  { kind: "curve", address: "0x1651056D39141717179581fF5305b0EF45C68241" },
  { kind: "curve", address: "0x00623884A6F2F2D07F805264D39b1c19e0F3194a" },
  { kind: "curve", address: "0x94085E08B91dA3cB974c14FE6d51B20a014b6069" },
  { kind: "direct", address: "0x88eB8F4aC925C0a6b5501da0eb7E202a036EA338" },
  { kind: "direct", address: "0xe26e17B552A3f0361b0546443FFe58F7cF509001" },
  { kind: "direct", address: "0x67225AC6ba037aA220F68e5aAA2b49Be4B0863E8" },
  { kind: "direct", address: "0x12A075A946c790F05a23d2DcEa70B207DB23D91F" },
  { kind: "direct", address: "0xc12723c251dABcBe10c4F44060A6AE6b5E96a79d" },
];

const CURVE_ABI = [
  "function curves(address) view returns (address creator, address pool, uint256 positionId, bool bonded)",
  "function locker() view returns (address)",
];
const DIRECT_ABI = [
  "function tokens(address) view returns (address creator, address pool, uint256 lpTokenId)",
  "function locker() view returns (address)",
];
const LOCKER_ABI = ["function collect(uint256) returns (uint256 amount0, uint256 amount1)"];
const MC3_ABI = [
  "function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[] returnData)",
];
const TOKEN_CREATED_TOPIC = ethers.id(
  "TokenCreated(address,address,string,string,address,string,string,string,string)",
);

async function main() {
  const provider = ethers.provider;
  const signer = process.env.COLLECTOR_PRIVATE_KEY
    ? new ethers.Wallet(process.env.COLLECTOR_PRIVATE_KEY, provider)
    : (await ethers.getSigners())[0];
  if (!signer) throw new Error("No signer. Set DEPLOYER_PRIVATE_KEY or COLLECTOR_PRIVATE_KEY.");
  const me = await signer.getAddress();
  console.log(`Signer:   ${me}  (${ethers.formatEther(await provider.getBalance(me))} ETH for gas)`);
  console.log(`Treasury: ${TREASURY}  (receives its 50% automatically)\n`);

  // 1) Enumerate every locked position across all pads.
  const lockerIface = new ethers.Interface(LOCKER_ABI);
  const positions: { locker: string; positionId: bigint; token: string }[] = [];
  for (const { kind, address } of PADS) {
    const pad = new ethers.Contract(address, kind === "curve" ? CURVE_ABI : DIRECT_ABI, provider);
    let locker: string;
    try {
      locker = await pad.locker();
    } catch {
      console.log(`  ${address} (${kind}): no locker() — skipped`);
      continue;
    }
    const logs = await provider
      .getLogs({ address, topics: [TOKEN_CREATED_TOPIC], fromBlock: 0, toBlock: "latest" })
      .catch(() => [] as { topics: string[] }[]);
    let n = 0;
    for (const log of logs) {
      const token = ethers.getAddress("0x" + log.topics[1].slice(26));
      try {
        const info = kind === "curve" ? await pad.curves(token) : await pad.tokens(token);
        const pid = info[2] as bigint;
        if (pid !== 0n) {
          positions.push({ locker, positionId: pid, token });
          n++;
        }
      } catch {
        /* not this pad's token / unresolvable — skip */
      }
    }
    console.log(`  ${address} (${kind}): locker ${locker}, ${n} positions`);
  }
  // Dedupe by locker + positionId (a token maps to one position).
  const seen = new Set<string>();
  const uniq = positions.filter((p) => {
    const k = `${p.locker.toLowerCase()}:${p.positionId}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  console.log(`\n${uniq.length} unique positions.`);

  // 2) Preview: statically simulate each collect to sum the WETH about to land.
  let totalWeth = 0n;
  let withFees = 0;
  for (const p of uniq) {
    try {
      const res = await provider.call({
        to: p.locker,
        from: me,
        data: lockerIface.encodeFunctionData("collect", [p.positionId]),
      });
      const [a0, a1] = lockerIface.decodeFunctionResult("collect", res);
      const w =
        BigInt(p.token.toLowerCase()) < BigInt(WETH.toLowerCase()) ? (a1 as bigint) : (a0 as bigint);
      if (w > 0n) {
        totalWeth += w;
        withFees++;
      }
    } catch {
      /* skip un-simulatable */
    }
  }
  console.log(
    `Realizable now: ${ethers.formatEther(totalWeth)} WETH across ${withFees} positions ` +
      `(treasury ~${ethers.formatEther(totalWeth / 2n)} WETH).`,
  );

  if (process.env.DRY_RUN === "1") {
    console.log("\nDRY_RUN=1 — nothing sent.");
    return;
  }

  // 3) Execute: batched collect via Multicall3 (allowFailure so one revert never
  // blocks the batch). Chunked to stay well under any block gas limit.
  const mc3 = new ethers.Contract(MULTICALL3, MC3_ABI, signer);
  const calls = uniq.map((p) => ({
    target: p.locker,
    allowFailure: true,
    callData: lockerIface.encodeFunctionData("collect", [p.positionId]),
  }));
  const CHUNK = 25;
  for (let i = 0; i < calls.length; i += CHUNK) {
    const batch = calls.slice(i, i + CHUNK);
    const tx = await mc3.aggregate3(batch);
    const rcpt = await tx.wait();
    console.log(`Batch ${Math.floor(i / CHUNK) + 1}: ${batch.length} positions -> ${tx.hash} (block ${rcpt?.blockNumber})`);
  }
  console.log("\nDone. Treasury share was auto-forwarded; creator halves are now claimable.");
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
