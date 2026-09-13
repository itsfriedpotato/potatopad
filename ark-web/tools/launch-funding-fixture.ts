// Read-only generator for the fork test's exact frontend calldata. No signing.
import {writeFileSync} from "node:fs";
import {createPublicClient, http, type Address} from "viem";
import {arc} from "../lib/arc";
import {INITIAL_LAUNCH_ASSETS} from "../lib/launchAssets";
import {fundingCall, fundingQuote, quoteUnitsForUsdc} from "../lib/quoteFunding";
import {publicClient} from "../lib/swap";
async function main() {
const pc = createPublicClient({chain: arc, transport: http(process.env.ARC_RPC_URL || "https://rpc.arc-scan.org")});
const block = await pc.getBlock();
const fixed = {readContract: (args: object) => pc.readContract({...args, blockNumber: block.number} as never), getBlock: async () => block} as unknown as ReturnType<typeof publicClient>;
const creator = "0x000000000000000000000000000000000c4ea706" as Address;
const q = await fundingQuote(fixed, INITIAL_LAUNCH_ASSETS[1], creator, 75_000_000n);
const call = fundingCall(q);
const out = {block: block.number, timestamp: block.timestamp, creator, token: q.asset.address, router: call.to, calldata: call.data,
 amountIn: q.amountIn, minimumNet: q.netMinimum, startFdv: quoteUnitsForUsdc(2_500_000000n, q.sqrtPriceX96, q.usdcFirst), bondFdv: quoteUnitsForUsdc(45_000_000000n, q.sqrtPriceX96, q.usdcFirst)};
writeFileSync('../contracts-ark/test/fixtures/launch-funding.json', JSON.stringify(out, (_key, value) => typeof value === 'bigint' ? value.toString() : value, 2)+'\n');
console.log('Pinned funding fixture at', block.number.toString());

}
main().catch(e => {console.error(e); process.exitCode = 1;});
