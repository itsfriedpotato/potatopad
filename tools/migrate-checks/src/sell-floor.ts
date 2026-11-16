/**
 * Runbook step 6's minimum-out (ruling W3): the exact V3 output for the actual withdrawn amount, read at the block the
 * Safe signs, minus 1%. Read-only. It prints what the Safe should sign and sends nothing.
 *
 *   ARC_RPC_URL=... npx tsx src/sell-floor.ts --amount <raw KAIRO> --safe 0xSafe --migration 0xMigration --portal 0xPortal --migration-deploy-tx 0x.. [--deadline-seconds 900] [--ack-below-reference-bps N] [--json path]
 *
 * Round 8 T15: the sale has a deadline. This router's exactInputSingle has none, so the swap is wrapped in the router's own
 * multicall(deadline, [exactInputSingle]), as bundle-sell does: 15 minutes after the read block by default, an hour at most (M1.7 Q4). Past it
 * the router reverts, so a signed sale left unexecuted can't be replayed later at a moment someone else picks.
 *
 * The floor is relative to the pool at the read, so it says nothing about movement before the read. The tool therefore checks:
 *  - --migration passes every check on the deployment (src/migration-checks.ts): the audited contract, deployed by the pinned creation
 *    code, on KAIRO and its pool, within ruling V3, owned by --safe, which is the Portal's admin Safe. Those can't be overridden, so
 *    they run here, before the sale, not first at step 9;
 *  - it's in Withdrawn, with withdrawnAmount == --amount;
 *  - the head is fresh;
 *  - this sale pays at least (10,000 - 500) / 10,000 of what it would have paid at the migration's snapshot block and about an hour
 *    ago, whichever is more, or the shortfall is stated by hand. The 1% and this 5% stack: this bounds what a sell before the read
 *    can take, and doesn't remove it. A sell over an hour before the read, with the price left down, gets past the recent half.
 *
 * --recent-reference-blocks changes the hour. Shortening it weakens the check, and the output says so. It exists for proofs on a fork,
 * where mining an hour of blocks isn't practical.
 *
 * --rehearsal --amount <raw> [--block N] [--recipient 0x..] is for fixtures and measurements at old blocks. None of the checks
 * above apply, and it prints NOT FOR SIGNING.
 *
 * Exit codes: 0 ok; 1 bad input or RPC failure; 2 refused. With no ARC_RPC_URL this exits 1: a missing floor is not a skip.
 */
import { rmSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { createPublicClient, encodeFunctionData, formatUnits, getAddress, http, isAddress, parseAbi, type Address, type PublicClient } from "viem";
import { safeMessage, withRetry } from "./lib.js";
import { readPoolState } from "./pool-state.js";
import { migrationProblem, migrationSummary } from "./migration-checks.js";
import { modulesLines, ModulesRefused, requireStatedModules } from "./safe-modules.js";
import { allowedModulesFromPlanFile } from "./plan-modules.js";
import { BUNDLE_ROUTER, checkDeadlineSeconds, DEFAULT_DEADLINE_SECONDS } from "./bundle-sell-lib.js";
import { checkAgainstReference, computeFloor, FloorRefused, MAX_BELOW_REFERENCE_BPS, RECENT_REFERENCE_BLOCKS } from "./sell-floor-lib.js";
import { sellToken1 } from "./v3-math.js";

const POOL = getAddress("0xe59c7FaDA87C866cfFC9261c4E7Cb19848f0F3Db");
const MAX_HEAD_AGE_SECONDS = 600n;
const PHASE_WITHDRAWN = 2;
const MIGRATION = parseAbi(["function phase() view returns (uint8)", "function owner() view returns (address)", "function oldToken() view returns (address)", "function sourcePool() view returns (address)", "function withdrawnAmount() view returns (uint256)", "function snapshotBlock() view returns (uint64)"]);
const KAIRO = getAddress("0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA");
const USDC = getAddress("0x3600000000000000000000000000000000000000");
/** Recorded in ark-web/lib/arc.ts and argus-abi.json. Checked below against the pool's factory at the same block. */
const SWAP_ROUTER_02 = getAddress("0x53BF6B0684Ec7eF91e1387Da3D1a1769bC5A6F77");
/** exactInputSingle with seven fields, no deadline: SwapRouter02's shape. The v1 router's eight-field 0x414bf389 is not in this bytecode. */
const EXACT_INPUT_SINGLE_SELECTOR = "04e45aaf";
/** multicall(uint256 deadline, bytes[]): the router's way to give exactInputSingle a deadline (round 8 T15). */
const MULTICALL_DEADLINE_SELECTOR = "5ae401dc";
const ROUTER = parseAbi([
  "function factory() view returns (address)",
  "function getPool(address, address, uint24) view returns (address)",
  "function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params) payable returns (uint256 amountOut)",
]);
const ERC20 = parseAbi(["function approve(address spender, uint256 amount) returns (bool)", "function balanceOf(address) view returns (uint256)"]);
/** The router's alias for "the caller": what msg.sender the Safe call has. Used only when no --recipient is given. */
const RECIPIENT_MSG_SENDER = getAddress("0x0000000000000000000000000000000000000001");

async function main(): Promise<number> {
  // Before parsing, so that a refused flag can't leave an older floor behind either.
  process.argv.forEach((arg, i) => {
    const path = arg === "--json" ? process.argv[i + 1] : arg.startsWith("--json=") ? arg.slice("--json=".length) : undefined;
    if (path) rmSync(path, { force: true });
  });
  const { values } = parseArgs({
    options: {
      amount: { type: "string" },
      block: { type: "string" },
      safe: { type: "string" },
      migration: { type: "string" },
      "migration-deploy-tx": { type: "string" },
      portal: { type: "string" },
      "ack-below-reference-bps": { type: "string" },
      "recent-reference-blocks": { type: "string" },
      "deadline-seconds": { type: "string" },
      rehearsal: { type: "boolean" },
      recipient: { type: "string" },
      json: { type: "string" },
      plan: { type: "string" },
    },
  });
  const url = process.env.ARC_RPC_URL;
  if (!url) throw new Error("ARC_RPC_URL is not set, so no floor was computed");
  const rehearsal = values.rehearsal === true;
  // DD3: the signing output is the Safe's sale, so it needs the plan's allowedModules. --rehearsal names no Safe and prints NOT FOR SIGNING.
  if (rehearsal && values.plan !== undefined) throw new Error("--plan doesn't apply to --rehearsal: it names no Safe");
  for (const name of ["safe", "migration", "recipient", "portal"] as const) {
    if (values[name] !== undefined && !isAddress(values[name]!, { strict: true })) throw new Error(`--${name} must be an address, with a valid checksum if it's mixed case`);
  }
  if (values.block !== undefined && !/^\d+$/.test(values.block)) throw new Error("--block must be digits only");
  if (!values.amount || !/^\d+$/.test(values.amount)) throw new Error("--amount must be whole KAIRO base units, digits only");
  const amount = BigInt(values.amount);
  const ackText = values["ack-below-reference-bps"];
  if (ackText !== undefined && !/^\d+$/.test(ackText)) throw new Error("--ack-below-reference-bps must be digits only");
  const recentText = values["recent-reference-blocks"];
  const recentOverridden = recentText !== undefined;
  if (recentOverridden && (!/^[1-9]\d*$/.test(recentText) || rehearsal)) throw new Error("--recent-reference-blocks must be a positive number of blocks, and doesn't apply to --rehearsal");
  const recentBlocks = recentText === undefined ? RECENT_REFERENCE_BLOCKS : BigInt(recentText);
  const deadlineText = values["deadline-seconds"];
  if (deadlineText !== undefined && (!/^\d+$/.test(deadlineText) || rehearsal)) throw new Error("--deadline-seconds must be digits only, and doesn't apply to --rehearsal");
  const deadlineSeconds = deadlineText === undefined ? DEFAULT_DEADLINE_SECONDS : BigInt(deadlineText);
  checkDeadlineSeconds(deadlineSeconds);
  if (!rehearsal) {
    if (!values["migration-deploy-tx"] || !/^0x[0-9a-fA-F]{64}$/.test(values["migration-deploy-tx"])) throw new Error("--migration-deploy-tx must be the migration's deployment transaction hash, recorded at runbook step 3");
    if (!values.safe || !values.migration || !values.portal) throw new Error("--safe, --migration and --portal are required. --rehearsal gives a number at an old block that isn't for signing");
    if (values.block !== undefined || values.recipient !== undefined) throw new Error("--block and --recipient only exist with --rehearsal: a floor for signing is read at the head, and pays the Safe");
  } else if (values.safe || values.migration || values.portal || values["migration-deploy-tx"] || ackText !== undefined) throw new Error("--safe, --migration and --ack-below-reference-bps don't apply to --rehearsal");
  // Read after the input checks above, so a missing or malformed flag is exit 1 before the plan is asked for.
  const allowedModules = rehearsal ? [] : allowedModulesFromPlanFile(values.plan);
  const pool = POOL;
  const named = rehearsal ? values.recipient : values.safe;
  const recipient = named ? getAddress(named) : RECIPIENT_MSG_SENDER;
  // Below 0x100 are precompiles and the router's aliases: address(1) is its caller, and address(2) is the router itself.
  if (recipient === SWAP_ROUTER_02 || (BigInt(recipient) < 0x100n && recipient !== RECIPIENT_MSG_SENDER) || (named && recipient === RECIPIENT_MSG_SENDER)) throw new FloorRefused(`recipient ${recipient} would lose the USDC`);
  const client = createPublicClient({ transport: http(url, { retryCount: 0, timeout: 60_000 }) }) as PublicClient;

  const chainId = await withRetry(() => client.getChainId());
  if (chainId !== 5042) throw new Error(`chain id ${chainId} is not Arc mainnet 5042`);
  const headBlock = await withRetry(() => client.getBlock());
  const head = headBlock.number;
  const headAge = BigInt(Math.floor(Date.now() / 1000)) - headBlock.timestamp;
  if (!rehearsal && headAge > MAX_HEAD_AGE_SECONDS) throw new FloorRefused(`STALE_HEAD: the endpoint's head is ${headAge} seconds old, so this isn't the current block. A stale pool gives a floor for a price that's gone`);
  const blockNumber = values.block !== undefined ? BigInt(values.block) : head;
  if (blockNumber > head) throw new Error(`block ${blockNumber} is beyond the head ${head}`);
  // Tools audit round 1, L-1: rehearsal output has no deadline and no checks, so on Arc it is never printed for the head, where it
  // could be pasted into the Safe. Name an older --block.
  if (rehearsal && chainId === 5042 && blockNumber >= head) throw new FloorRefused("--rehearsal on Arc needs --block below the head: its calldata has no deadline and none of the signing checks, so it is never printed for the current block. For signing, run without --rehearsal");
  const state = await readPoolState(client, pool, blockNumber);

  // v3-math covers one direction. Selling anything but token1 here would produce a confident wrong number.
  if (getAddress(state.token1) !== KAIRO || getAddress(state.token0) !== USDC) throw new FloorRefused(`pool ${pool} is not token0 USDC / token1 KAIRO`);
  if (!state.unlocked) throw new FloorRefused("slot0.unlocked is false at this block");
  const routerFactory = await withRetry(() => client.readContract({ address: SWAP_ROUTER_02, abi: ROUTER, functionName: "factory", blockNumber }));
  if (getAddress(routerFactory) !== getAddress(state.factory)) throw new FloorRefused(`router factory ${routerFactory} is not the pool's factory ${state.factory}: its callback check would refuse this pool`);
  // The calldata names tokens and a fee, not a pool, so the router picks the pool. A floor read from any other pool is fiction.
  const routed = await withRetry(() => client.readContract({ address: routerFactory, abi: ROUTER, functionName: "getPool", args: [state.token0, state.token1, state.feePips], blockNumber }));
  if (getAddress(routed) !== pool) throw new FloorRefused(`the router would swap in ${routed}, not ${pool}`);
  let reference: { block: bigint; output: bigint; recentBlock: bigint; recentOutput: bigint; shortBps: bigint } | undefined;
  let heldLine = "";
  if (!rehearsal) {
    const migration = getAddress(values.migration!);
    const problem = await migrationProblem({ client, chainId, block: blockNumber, migration, deployTx: values["migration-deploy-tx"]!.toLowerCase() as `0x${string}`, safe: recipient, portal: getAddress(values.portal!) });
    if (problem) throw new FloorRefused(problem);
    const liveModules = await requireStatedModules(client, recipient, allowedModules, blockNumber);
    for (const l of modulesLines(recipient, liveModules)) console.log(l);
    const m = <T>(functionName: string) => withRetry(() => client.readContract({ address: migration, abi: MIGRATION, functionName: functionName as never, blockNumber }) as Promise<T>);
    const [phase, owner, oldToken, sourcePool, withdrawn, snapshotBlock] = await Promise.all([m<number>("phase"), m<Address>("owner"), m<Address>("oldToken"), m<Address>("sourcePool"), m<bigint>("withdrawnAmount"), m<bigint>("snapshotBlock")]);
    if (phase !== PHASE_WITHDRAWN) throw new FloorRefused(`the migration is in phase ${phase}. The sale comes after withdrawDeposits, in Withdrawn (${PHASE_WITHDRAWN})`);
    if (getAddress(owner) !== recipient) throw new FloorRefused(`--safe ${recipient} isn't the migration's owner ${owner}`);
    if (getAddress(oldToken) !== KAIRO || getAddress(sourcePool) !== POOL) throw new FloorRefused(`the migration sells ${oldToken} on ${sourcePool}, not KAIRO on ${POOL}`);
    if (withdrawn !== amount) throw new FloorRefused(`--amount ${amount} is not what the migration withdrew: ${withdrawn}. W3 sells the actual withdrawn amount`);
    const held = await withRetry(() => client.readContract({ address: KAIRO, abi: ERC20, functionName: "balanceOf", args: [recipient], blockNumber }));
    if (held < amount) throw new FloorRefused(`--amount ${amount} is not what ${recipient} holds at block ${blockNumber}: ${held}. W3 sells the actual withdrawn amount in one transaction`);
    heldLine = `Equals what the migration withdrew. ${recipient} holds ${held}${held === amount ? ", the same" : `, ${held - amount} more that this does not sell`}.`;
    if (snapshotBlock === 0n || snapshotBlock > blockNumber) throw new FloorRefused(`the migration's snapshot block ${snapshotBlock} can't be a reference at block ${blockNumber}`);
    const then = await readPoolState(client, pool, snapshotBlock);
    if (getAddress(then.token1) !== KAIRO || getAddress(then.token0) !== USDC) throw new FloorRefused(`pool ${pool} at the snapshot block is not token0 USDC / token1 KAIRO`);
    const output = sellToken1(then.sqrtPriceX96, then.tick, then.tickSpacing, then.liquidity, BigInt(then.feePips), then.initialized, amount).amountOut;
    if (recentBlocks >= blockNumber) throw new Error(`--recent-reference-blocks ${recentBlocks} goes back past the chain's start`);
    const recentBlock = blockNumber - recentBlocks;
    const earlier = await readPoolState(client, pool, recentBlock);
    const recentOutput = sellToken1(earlier.sqrtPriceX96, earlier.tick, earlier.tickSpacing, earlier.liquidity, BigInt(earlier.feePips), earlier.initialized, amount).amountOut;
    const now = computeFloor(state, amount).sell.amountOut;
    reference = { block: snapshotBlock, output, recentBlock, recentOutput, shortBps: checkAgainstReference(now, output > recentOutput ? output : recentOutput, ackText === undefined ? undefined : BigInt(ackText)) };
  }
  const routerCode = (await withRetry(() => client.getCode({ address: SWAP_ROUTER_02, blockNumber }))) ?? "0x";
  if (!routerCode.toLowerCase().includes(`63${EXACT_INPUT_SINGLE_SELECTOR}`)) throw new FloorRefused(`router has no exactInputSingle ${EXACT_INPUT_SINGLE_SELECTOR}`);
  if (!rehearsal && !routerCode.toLowerCase().includes(`63${MULTICALL_DEADLINE_SELECTOR}`)) throw new FloorRefused(`router has no multicall(deadline, bytes[]) ${MULTICALL_DEADLINE_SELECTOR}, so the sale can't carry a deadline`);
  // A signing read is at the head (--block is rehearsal-only), so the head's time is the clock the deadline counts from.
  const deadline = rehearsal ? null : headBlock.timestamp + deadlineSeconds;

  const floor = computeFloor(state, amount);
  const params = {
    tokenIn: KAIRO,
    tokenOut: USDC,
    fee: state.feePips,
    recipient: recipient as Address,
    amountIn: amount,
    amountOutMinimum: floor.minOut,
    sqrtPriceLimitX96: 0n,
  };
  const approveData = encodeFunctionData({ abi: ERC20, functionName: "approve", args: [SWAP_ROUTER_02, amount] });
  const innerSwapData = encodeFunctionData({ abi: ROUTER, functionName: "exactInputSingle", args: [params] });
  // Rehearsal output stays the bare swap: it is NOT FOR SIGNING, and its fixtures replay it at old blocks.
  const swapData = deadline === null ? innerSwapData : encodeFunctionData({ abi: BUNDLE_ROUTER, functionName: "multicall", args: [deadline, [innerSwapData]] });

  if (rehearsal) console.log("REHEARSAL. NOT FOR SIGNING: nothing below was checked against a migration, a holder or the current head.");
  console.log(`chain ${chainId}, block ${blockNumber}${blockNumber === head ? " (head)" : ` (${head - blockNumber} BLOCKS BEHIND THE HEAD ${head}: only the head is safe to sign from)`}, pool ${pool}`);
  console.log(`slot0: tick ${state.tick}, sqrtPriceX96 ${state.sqrtPriceX96}; liquidity ${state.liquidity}; fee ${state.feePips} pips; ${state.initialized.length} initialized ticks above`);
  console.log(`sell:            ${formatUnits(amount, 18)} KAIRO (${amount} raw). ${rehearsal ? "NOT CHECKED against any holder." : heldLine}`);
  console.log(`exact V3 output: ${formatUnits(floor.sell.amountOut, 6)} USDC (${floor.sell.amountOut} raw)`);
  console.log(`minOut:          ${formatUnits(floor.minOut, 6)} USDC (${floor.minOut} raw) = floor(output * 0.99)`);
  console.log(`average price:   ${floor.averagePrice.toPrecision(6)} USDC per KAIRO`);
  console.log(`spot:            ${floor.spot.toPrecision(6)} USDC per KAIRO`);
  console.log(`below spot:      ${(floor.discountToSpot * 100).toFixed(2)}% on average. This is the curve, not slippage: a TWAP floor would revert (W3)`);
  if (!rehearsal) for (const line of await migrationSummary({ client, chainId, block: blockNumber, migration: getAddress(values.migration!) })) console.log(line);
  if (reference) console.log(`reference:       ${formatUnits(reference.output, 6)} USDC at the migration's snapshot block ${reference.block}, ${formatUnits(reference.recentOutput, 6)} USDC at block ${reference.recentBlock}, ${recentText === undefined ? "about an hour ago" : `${recentBlocks} BLOCKS AGO, BY --recent-reference-blocks: the default is ${RECENT_REFERENCE_BLOCKS}, about an hour`}. This sale is ${reference.shortBps} bps below the higher, and the limit without a statement is ${MAX_BELOW_REFERENCE_BPS}. The 1% floor only covers movement after this read. A sell just before it can still take up to the limit, so don't sign blind: look at the pool's recent swaps.`);
  if (ackText !== undefined) console.log(`STATED BY HAND: --ack-below-reference-bps ${ackText} accepted this shortfall. Be sure of it.`);
  console.log(rehearsal ? `\nREHEARSAL CALLDATA. NOT FOR SIGNING.` : recentOverridden ? `\n--recent-reference-blocks WAS USED, SO THE RECENT CHECK WAS WEAKENED. NOT FOR SIGNING.` : `\nSAFE TRANSACTIONS, in order. Nothing has been sent. Re-run this at the block the Safe signs: the floor only holds at this block's state.`);
  console.log(`1. to ${KAIRO} (KAIRO), value 0`);
  console.log(`   approve(spender ${SWAP_ROUTER_02}, amount ${amount})`);
  console.log(`   data ${approveData}`);
  console.log(`2. to ${SWAP_ROUTER_02} (SwapRouter02), value 0`);
  const swapText = `exactInputSingle((tokenIn ${KAIRO}, tokenOut ${USDC}, fee ${state.feePips}, recipient ${recipient}, amountIn ${amount}, amountOutMinimum ${floor.minOut}, sqrtPriceLimitX96 0))`;
  console.log(deadline === null ? `   ${swapText}` : `   multicall(deadline ${deadline}, [${swapText}])`);
  console.log(`   data ${swapData}`);
  if (!named) console.log(`   recipient ${RECIPIENT_MSG_SENDER} is the router's alias for its caller.`);
  console.log(`\nWHY THE ROUTER, not pool.swap: pool.swap has no minimum-out and collects payment through a callback on its caller, so it would need a contract that implements the callback and enforces the floor. The router has both.`);
  console.log(`WHY sqrtPriceLimitX96 = 0: the router reads it as "no limit". amountOutMinimum is the protection. A real limit would add a way to fail quietly: a swap that stops at the limit takes only part of the input and can still clear the minimum, leaving KAIRO in the Safe and needing a second sale.`);
  if (deadline === null) console.log(`NO DEADLINE in rehearsal output, which isn't for signing. A signing run wraps the swap in the router's multicall(deadline, ...).`);
  else console.log(`DEADLINE ${deadline}: ${deadlineSeconds} s after this block${deadlineSeconds > DEFAULT_DEADLINE_SECONDS ? `, LONGER THAN THE DEFAULT ${DEFAULT_DEADLINE_SECONDS} s: the wider the window, the more a price rise can be taken` : ""}. Past it the router reverts the sale. Until then anyone holding the signed transaction can execute it, even after it reverts once, at a moment they choose: sign privately and execute at once.`);

  if (values.json) {
    writeFileSync(
      values.json,
      `${JSON.stringify(
        {
          block: Number(blockNumber),
          blocksBehindHead: Number(head - blockNumber),
          rehearsal,
          readAt: new Date().toISOString(),
          chainId,
          recentReferenceOverridden: recentOverridden,
          statedByHand: { belowReferenceBps: ackText ?? null },
          amountCheckedAgainstHolder: !rehearsal,
          referenceBlock: reference ? Number(reference.block) : null,
          referenceOutput: reference ? reference.output.toString() : null,
          recentReferenceBlock: reference ? Number(reference.recentBlock) : null,
          recentReferenceOutput: reference ? reference.recentOutput.toString() : null,
          belowReferenceBps: reference ? Number(reference.shortBps) : null,
          pool,
          router: SWAP_ROUTER_02,
          amount: amount.toString(),
          expectedUsdcOut: floor.sell.amountOut.toString(),
          minOut: floor.minOut.toString(),
          fee: state.feePips,
          recipient,
          sqrtPriceLimitX96: "0",
          deadline: deadline === null ? null : deadline.toString(),
          deadlineSeconds: deadline === null ? null : deadlineSeconds.toString(),
          approveData,
          swapData,
          innerSwapData,
        },
        null,
        2,
      )}\n`,
    );
  }
  return 0;
}

main().then(
  (code) => process.exit(code),
  (error) => {
    if (error instanceof FloorRefused || error instanceof ModulesRefused) {
      console.error(`REFUSED: ${safeMessage(error)}`);
      process.exit(2);
    }
    console.error(`ERROR: ${safeMessage(error)}`);
    process.exit(1);
  },
);
