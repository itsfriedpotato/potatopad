/**
 * What R-7 pays for a given old-token amount, and the two minimums to send with it. Read-only: it reads both live pools at
 * one block and computes, and nothing is sent anywhere. This is what the holder page uses.
 *
 *   ARC_RPC_URL=... npx tsx src/late-quote.ts --migration 0x.. --amount <raw old token> [--block N] [--slippage-bps 100] [--json path]
 *
 * The slippage margin is required in effect and defaulted in the open: AR-11 says a late claimer can be sandwiched within
 * their own minimums, so the margin is printed, and it is the page's job to show it. A number is only right at the block it
 * was read: re-quote right before sending, and send a near deadline.
 *
 * With --block the numbers are for that block, and the output says how far it is behind the head. On Arc a stale head is refused either way,
 * unless --rehearsal marks the output NOT FOR SENDING (tools audit round 2, L-4).
 *
 * HH3: with --holder <addr> --snapshot <proofs.json> --checkpoint <checkpoint proofs.json> (one per eligibility root, in index order), it
 * also holds --amount to the late claim's limit, exactly as the contract and the page do (src/eligibility.ts): min(snapshot balance, every
 * checkpoint amount) less deposited + lateDeposited, each file checked against the migration's on-chain roots. Over it is LATE_LIMIT.
 * Without --holder the quote is for the amount only, as before. With no eligibility root on chain, a --holder quote is NO_ELIGIBILITY_ROOT.
 *
 * Exit codes: 0 quoted; 1 bad input or RPC failure; 2 refused (wrong phase, one of the swaps would revert, or over the late-claim limit).
 */
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { createPublicClient, encodeFunctionData, formatUnits, getAddress, http, isAddress, parseAbi, type PublicClient } from "viem";
import { safeMessage, withRetry } from "./lib.js";
import { checkCheckpointAgainstChain, checkpointEntry, ELIGIBILITY_ABI, EligibilityRefused, lateAvailable, lateLimitOf, parseCheckpoint } from "./eligibility.js";
import { parseSnapshot, proofVerifies, standardLeaf } from "./open-check-lib.js";
import { DEFAULT_SLIPPAGE_BPS, LATE_MIGRATION_ABI, LateQuoteRefused, quoteLateClaim, staleHeadProblem } from "./late-quote-lib.js";

export { readV4Pool } from "./late-quote-lib.js";

const ERC20 = parseAbi(["function decimals() view returns (uint8)", "function symbol() view returns (string)"]);
const MAX_BLOCKS_BEHIND = 5n;

async function main(): Promise<number> {
  // Before parsing, so that a refused flag can't leave older numbers behind either.
  process.argv.forEach((arg, i) => {
    const path = arg === "--json" ? process.argv[i + 1] : arg.startsWith("--json=") ? arg.slice("--json=".length) : undefined;
    if (path) rmSync(path, { force: true });
  });
  const { values } = parseArgs({ options: { rehearsal: { type: "boolean" }, migration: { type: "string" }, amount: { type: "string" }, block: { type: "string" }, "slippage-bps": { type: "string" }, json: { type: "string" }, holder: { type: "string" }, snapshot: { type: "string" }, checkpoint: { type: "string", multiple: true } } });
  const url = process.env.ARC_RPC_URL;
  if (!url) throw new Error("ARC_RPC_URL is not set, so nothing was read");
  if (!values.migration || !isAddress(values.migration, { strict: true })) throw new Error("--migration must be an address, with a valid checksum if it's mixed case");
  if (!values.amount || !/^\d+$/.test(values.amount) || BigInt(values.amount) === 0n) throw new Error("--amount must be a positive whole number of base units, digits only");
  const slippageText = values["slippage-bps"];
  if (slippageText !== undefined && !/^\d+$/.test(slippageText)) throw new Error("--slippage-bps must be digits only");
  const slippageBps = slippageText === undefined ? DEFAULT_SLIPPAGE_BPS : Number(slippageText);
  if (slippageBps >= 10_000) throw new Error("--slippage-bps must be below 10,000");
  if (values.block !== undefined && !/^\d+$/.test(values.block)) throw new Error("--block must be digits only");
  const migration = getAddress(values.migration);
  const amount = BigInt(values.amount);

  const client = createPublicClient({ transport: http(url, { retryCount: 0, timeout: 60_000 }) }) as PublicClient;
  const chainId = await withRetry(() => client.getChainId());
  if (chainId !== 5042 && chainId !== 31337) throw new Error(`chain id ${chainId} is neither Arc mainnet 5042 nor local 31337`);
  const headBlock = await withRetry(() => client.getBlock());
  const blockNumber = values.block === undefined ? headBlock.number : BigInt(values.block);
  if (blockNumber > headBlock.number) throw new Error(`block ${blockNumber} is beyond the head ${headBlock.number}`);
  if (headBlock.number - blockNumber > MAX_BLOCKS_BEHIND && !values.rehearsal) throw new LateQuoteRefused(`block ${blockNumber} is ${headBlock.number - blockNumber} blocks behind the head. Minimums from an old block protect little. --rehearsal gives the numbers, marked not for sending`);
  const headAge = BigInt(Math.floor(Date.now() / 1000)) - headBlock.timestamp;
  const stale = staleHeadProblem({ chainId, headAge, rehearsal: values.rehearsal === true });
  if (stale) throw new LateQuoteRefused(stale);
  // HH3: the late claim's limit, when the holder is named. The same rule as the contract's _lateLimit and the page's lib/eligibility.ts.
  let limitLine: string | null = null;
  if (values.holder !== undefined) {
    if (!isAddress(values.holder, { strict: true })) throw new Error("--holder must be an address, with a valid checksum if it's mixed case");
    if (!values.snapshot) throw new Error("--holder needs --snapshot <the snapshot's proofs.json> and one --checkpoint per eligibility root");
    const holder = getAddress(values.holder);
    const mm = <T>(abi: readonly unknown[], functionName: string, args: readonly unknown[] = []) => withRetry(() => client.readContract({ address: migration, abi: abi as never, functionName: functionName as never, args: args as never, blockNumber }) as Promise<T>);
    const VIEWS = parseAbi(["function merkleRoot() view returns (bytes32)", "function snapshotBlock() view returns (uint64)", "function oldToken() view returns (address)", "function deposited(address) view returns (uint256)", "function lateDeposited(address) view returns (uint256)"]);
    const [merkleRoot, snapshotBlock, oldTokenAddr, count, dep, late] = await Promise.all([mm<`0x${string}`>(VIEWS, "merkleRoot"), mm<bigint>(VIEWS, "snapshotBlock"), mm<`0x${string}`>(VIEWS, "oldToken"), mm<bigint>(ELIGIBILITY_ABI, "eligibilityRootCount"), mm<bigint>(VIEWS, "deposited", [holder]), mm<bigint>(VIEWS, "lateDeposited", [holder])]);
    if (count === 0n) throw new LateQuoteRefused("NO_ELIGIBILITY_ROOT: the migration has no eligibility root yet, so it refuses every late claim. Late claims open after the team publishes the pre-sale balance check");
    const files = values.checkpoint ?? [];
    if (BigInt(files.length) !== count) throw new LateQuoteRefused(`the migration has ${count} eligibility root${count === 1n ? "" : "s"} and ${files.length} --checkpoint file${files.length === 1 ? " was" : "s were"} given: one per root, in index order`);
    const snap = parseSnapshot(readFileSync(values.snapshot, "utf8"));
    if (BigInt(snap.root) !== BigInt(merkleRoot)) throw new LateQuoteRefused(`--snapshot's root isn't the migration's ${merkleRoot}`);
    const entry = snap.holders.find((h) => getAddress(h.address) === holder);
    if (!entry || !proofVerifies(merkleRoot, standardLeaf(holder, entry.balance), entry.proof)) throw new LateQuoteRefused(`${holder} isn't in the snapshot, so it can't late-claim`);
    const amounts: bigint[] = [];
    for (let i = 0; i < files.length; i++) {
      const c = parseCheckpoint(readFileSync(files[i], "utf8"));
      if (c.rootIndex !== BigInt(i)) throw new LateQuoteRefused(`--checkpoint ${files[i]} is for root ${c.rootIndex}, not ${i}`);
      const [root, checkpointBlock] = await mm<readonly [`0x${string}`, bigint]>(ELIGIBILITY_ABI, "eligibilityRoots", [BigInt(i)]);
      checkCheckpointAgainstChain(c, { chainId, migration, oldToken: getAddress(oldTokenAddr), merkleRoot, snapshotBlock, onChain: { root, checkpointBlock } });
      const e = checkpointEntry(c, holder);
      if (!e) throw new LateQuoteRefused(`${holder} has no leaf in checkpoint ${i}, and every snapshot address has one: that isn't the published file`);
      amounts.push(e.amount);
    }
    const limit = lateLimitOf(entry.balance, amounts);
    const available = lateAvailable(limit, dep + late);
    if (amount > available) throw new LateQuoteRefused(`LATE_LIMIT: ${holder} can late-claim up to ${limit} raw (min of its snapshot ${entry.balance} and its ${amounts.length} checkpoint amount${amounts.length === 1 ? "" : "s"}), has deposited ${dep + late}, so ${available} is left, and --amount is ${amount}`);
    limitLine = `limit     ${holder} can late-claim up to ${limit} raw (snapshot ${entry.balance}, checkpoints ${amounts.join(", ")}); ${dep + late} already deposited, ${available} left`;
  }
  const q = await quoteLateClaim(client, { chainId, migration, amount, blockNumber, slippageBps });
  const { oldToken, newToken, quoteToken, sourcePool, latePenaltyBps, buyTaxBps } = q;
  const quote = q;
  const v3 = { feePips: q.feePips };
  const [oldDecimals, oldSymbol, newDecimals, newSymbol, quoteDecimals] = await Promise.all([
    withRetry(() => client.readContract({ address: oldToken, abi: ERC20, functionName: "decimals", blockNumber })),
    withRetry(() => client.readContract({ address: oldToken, abi: ERC20, functionName: "symbol", blockNumber })),
    withRetry(() => client.readContract({ address: newToken, abi: ERC20, functionName: "decimals", blockNumber })),
    withRetry(() => client.readContract({ address: newToken, abi: ERC20, functionName: "symbol", blockNumber })),
    withRetry(() => client.readContract({ address: quoteToken, abi: ERC20, functionName: "decimals", blockNumber })),
  ]);
  const old = (v: bigint) => `${formatUnits(v, oldDecimals)} ${oldSymbol}`;
  const usd = (v: bigint) => `${formatUnits(v, quoteDecimals)} USDC`;
  const fresh = (v: bigint) => `${formatUnits(v, newDecimals)} ${newSymbol}`;
  if (values.rehearsal) console.log("REHEARSAL. NOT FOR SENDING.");
  if (chainId === 31337) console.log("CHAIN 31337. NOT FOR SENDING.");
  console.log(`block ${blockNumber}${blockNumber === headBlock.number ? " (head)" : ` (${headBlock.number - blockNumber} BLOCKS BEHIND THE HEAD ${headBlock.number}: these numbers are old)`}, migration ${migration}`);
  if (limitLine) console.log(limitLine);
  console.log(`sell      ${old(amount)} on ${sourcePool}: ${usd(quote.usdcOut)} (the pool's own ${v3.feePips / 10_000}% fee is inside this)`);
  console.log(`buy tax   ${usd(quote.tax)} at ${buyTaxBps} bps${quote.surcharge === 0n ? "; the launch's surcharge window is over" : `, plus a ${usd(quote.surcharge)} launch surcharge: the 3-second window is still live`}`);
  console.log(`buy       ${usd(quote.netIn)} into the pool: ${fresh(quote.newGross)}`);
  console.log(`payout    ${fresh(quote.payout)} (${10_000 - latePenaltyBps} of 10,000, floored)`);
  console.log(`penalty   ${fresh(quote.penalty)} stays in the contract and burns at day 90`);
  console.log(`\nWith a ${slippageBps} bps margin on each swap:`);
  console.log(`minUsdcOut ${quote.minUsdcOut}`);
  console.log(`minNewOut  ${quote.minNewOut}`);
  console.log(`\nThese are right at this block. Re-quote right before sending, with a near deadline. A claim can be sandwiched inside these minimums (AR-11), so a wider margin costs more when someone does.`);

  if (values.json) {
    writeFileSync(values.json, `${JSON.stringify({ rehearsal: values.rehearsal === true, chainId, block: blockNumber.toString(), blocksBehindHead: (headBlock.number - blockNumber).toString(), migration, amount: amount.toString(), slippageBps, usdcOut: quote.usdcOut.toString(), tax: quote.tax.toString(), surcharge: quote.surcharge.toString(), netIn: quote.netIn.toString(), newGross: quote.newGross.toString(), payout: quote.payout.toString(), penalty: quote.penalty.toString(), minUsdcOut: quote.minUsdcOut.toString(), minNewOut: quote.minNewOut.toString(), selector: encodeFunctionData({ abi: LATE_MIGRATION_ABI, functionName: "lateDepositAndClaim", args: [0n, 0n, [], [], 0n, 0n, 0n] }).slice(0, 10) }, null, 2)}\n`);
  }
  return 0;
}

main()
  .then(
    (code) => code,
    (error) => {
      if (error instanceof LateQuoteRefused || error instanceof EligibilityRefused) {
        console.error(`REFUSED: ${error.message}`);
        return 2;
      }
      console.error(`ERROR: ${safeMessage(error)}`);
      return 1;
    },
  )
  .then((code) => process.exit(code));
