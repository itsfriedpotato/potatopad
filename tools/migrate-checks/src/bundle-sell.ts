/**
 * AA2: runbook steps 5 and 6 as one Safe MultiSend batch: withdrawDeposits(safe), the approval and the sale, on sell-floor's path and
 * floor: 1% below what the pool pays at the read block. It reads what's withdrawable, prints the batch, and runs it through the Safe's
 * real execTransaction on a local fork. Read-only: every send goes to the local fork.
 *
 *   ARC_RPC_URL=... npx tsx src/bundle-sell.ts --migration 0x.. --safe 0x.. --portal 0x.. --migration-deploy-tx 0x.. [--block N] [--floor-bps 100] [--deadline-seconds 3600] [--multi-send 0x..] [--ack-safe-kairo <raw>] [--builder-json path] [--flat-json path] [--json path]
 *   ... the same, plus --verify-tx <file>, to check a batch someone else proposed: flat, or a builder export with --safe-tx-gas N. It takes the file's floor, deadline and safeTxGas, and judges them at this block. [--ack-batch-sells-less <raw>] if someone sent the migration KAIRO since the proposal.
 *
 * M1.10 R9-04 (M's ruling, 2026-11-18): the 5% check against the snapshot block and an hour earlier is gone, with
 * --ack-below-reference-bps and --recent-reference-blocks, which are now refused as unknown options.
 *
 * M1.10 R9-09: the batch carries safeTxGas, ceil(1.2x) the gas its execTransaction used on the fork. Then a sale that fails inside uses
 * the Safe's nonce (ExecutionFailure) and its signatures are spent: re-sign. With safeTxGas 0 a failed batch reverted whole, left the
 * nonce unused, and anyone could replay it until its deadline.
 *
 * Exit codes: 0 ok; 1 bad input or RPC failure; 2 refused, with a named reason; 3 the simulation disagreed.
 * With no ARC_RPC_URL this exits 1: a missing check must not look like a pass.
 */
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { createPublicClient, decodeFunctionData, formatUnits, getAddress, http, isAddress, keccak256, parseAbi, type Address, type Hex, type PublicClient } from "viem";
import { bundleCall, bundleLegs, BundleRefused, BundleSimFailed, checkAtomic, checkBundleEnd, checkBundleIsSale, checkDeadlineSeconds, checkGivenAmount, checkGivenTerms, checkLaunchReady, checkSafeTxGas, decodeGivenBundle, parseGivenBundle, checkMultiSend, checkWithdrawable, DEFAULT_DEADLINE_SECONDS, floorBpsFrom, floorFor, MAX_FLOOR_BPS, MAX_SELLS_LESS_BPS, namedMultiSend, projectedDevBuy, refuseFloorFlags, statedSafeTxGas } from "./bundle-sell-lib.js";
import { openingBuyCurve } from "./launch-curve.js";
import { execThroughSafe, ForkFailed, startFork, stopFork } from "./fork-sim.js";
import { headAgeSeconds, isHeadStale } from "./head-age.js";
import { safeMessage, withRetry } from "./lib.js";
import { migrationProblem, migrationSummary } from "./migration-checks.js";
import { modulesLines, ModulesRefused, requireStatedModules } from "./safe-modules.js";
import { planFromFile } from "./plan-modules.js";
import { checkFeeBpsFlag, FeeRefused, feeHeadline, feeLine, feeOf, feePercent } from "./fee.js";
import { decodeMultiSendLegs } from "./own-launch.js";
import { readPoolState } from "./pool-state.js";
import { readSafeTxHash, SAFE_ABI, safeExecutionOutcome, safeTxGasFromMeasured, SafeTxGasRefused, txBuilderJson } from "./safe-tx.js";
import { MIN_SAFE_SUPPLY_BPS } from "./step10-plan.js";
import { computeFloor, FloorRefused } from "./sell-floor-lib.js";
import { sellToken1 } from "./v3-math.js";

const POOL = getAddress("0xe59c7FaDA87C866cfFC9261c4E7Cb19848f0F3Db");
const KAIRO = getAddress("0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA");
const USDC = getAddress("0x3600000000000000000000000000000000000000");
/** sell-floor's router: recorded in ark-web/lib/arc.ts and argus-abi.json, and checked below against the pool's factory. */
const SWAP_ROUTER_02 = getAddress("0x53BF6B0684Ec7eF91e1387Da3D1a1769bC5A6F77");
const EXACT_INPUT_SINGLE_SELECTOR = "04e45aaf";
/** multicall(uint256 deadline, bytes[]): the router's way to give exactInputSingle a deadline. */
const MULTICALL_DEADLINE_SELECTOR = "5ae401dc";
/** --block may be this far behind the head: about a minute on Arc. */
const MAX_BLOCKS_BEHIND = 120n;
const MIGRATION = parseAbi(["function phase() view returns (uint8)", "function depositEnd() view returns (uint256)", "function totalDeposited() view returns (uint256)", "function withdrawnAmount() view returns (uint256)"]);
const ERC20 = parseAbi(["function balanceOf(address) view returns (uint256)", "function allowance(address,address) view returns (uint256)"]);
const LINE_READS = parseAbi(["function wired() view returns (bool)", "function lineControl() view returns (address)", "function launchesPaused() view returns (bool)"]);
const PORTAL_TERMS = parseAbi(["function previewTerms(address,uint16,uint16,uint16[4]) view returns (bytes32 hash, uint256 seedAmountNow, uint16 treasuryBps, uint256 launchFee, uint256 priceUsed)"]);
const ROUTER_READS = parseAbi(["function factory() view returns (address)", "function getPool(address, address, uint24) view returns (address)"]);

async function main(): Promise<number> {
  // Before parsing, so that a refused flag can't leave an older batch behind.
  process.argv.forEach((arg, i) => {
    const path = ["--json", "--builder-json", "--flat-json"].includes(arg) ? process.argv[i + 1] : ["--json=", "--builder-json=", "--flat-json="].map((p) => (arg.startsWith(p) ? arg.slice(p.length) : undefined)).find((v) => v !== undefined);
    if (path) rmSync(path, { force: true });
  });
  refuseFloorFlags(process.argv.slice(2));
  const { values } = parseArgs({ options: { migration: { type: "string" }, safe: { type: "string" }, portal: { type: "string" }, "migration-deploy-tx": { type: "string" }, block: { type: "string" }, "floor-bps": { type: "string" }, "deadline-seconds": { type: "string" }, "multi-send": { type: "string" }, "ack-safe-kairo": { type: "string" }, "ack-batch-sells-less": { type: "string" }, "builder-json": { type: "string" }, "flat-json": { type: "string" }, "verify-tx": { type: "string" }, "safe-tx-gas": { type: "string" }, json: { type: "string" }, plan: { type: "string" }, "fee-bps": { type: "string" } } });
  const url = process.env.ARC_RPC_URL;
  if (!url) throw new Error("ARC_RPC_URL is not set, so nothing was checked. Do not sign");
  for (const name of ["migration", "safe", "portal"] as const) if (!values[name] || !isAddress(values[name]!, { strict: true })) throw new Error(`--${name} must be an address, with a valid checksum if it's mixed case`);
  // DD3 and HH1: the plan's allowedModules and its feeBps (the fee step 7 takes, which this batch's dev-buy projection allows for).
  const { allowedModules, fee } = planFromFile(values.plan, [["--safe", getAddress(values.safe!)], ["--migration", getAddress(values.migration!)], ["--portal", getAddress(values.portal!)]]);
  checkFeeBpsFlag(fee.feeBps, values["fee-bps"]); // HH2's anti-stale guard
  console.log(feeHeadline(fee.feeBps)); // HH2: the first line
  if (values["multi-send"] !== undefined && !isAddress(values["multi-send"], { strict: true })) throw new Error("--multi-send must be an address, with a valid checksum if it's mixed case");
  if (!values["migration-deploy-tx"] || !/^0x[0-9a-fA-F]{64}$/.test(values["migration-deploy-tx"])) throw new Error("--migration-deploy-tx must be the migration's deployment transaction hash, recorded at runbook step 3");
  for (const name of ["block", "floor-bps", "deadline-seconds", "ack-safe-kairo", "ack-batch-sells-less", "safe-tx-gas"] as const) if (values[name] !== undefined && !/^\d+$/.test(values[name]!)) throw new Error(`--${name} must be digits only`);
  const floorBps = floorBpsFrom(values["floor-bps"] === undefined ? undefined : BigInt(values["floor-bps"]));
  const deadlineSeconds = values["deadline-seconds"] === undefined ? DEFAULT_DEADLINE_SECONDS : BigInt(values["deadline-seconds"]);
  checkDeadlineSeconds(deadlineSeconds);
  if (values["verify-tx"] !== undefined && (values["deadline-seconds"] !== undefined || values["floor-bps"] !== undefined)) throw new Error("--verify-tx takes the floor and the deadline from the file");
  const ackKairo = values["ack-safe-kairo"] === undefined ? undefined : BigInt(values["ack-safe-kairo"]);
  const ackSellsLess = values["ack-batch-sells-less"] === undefined ? undefined : BigInt(values["ack-batch-sells-less"]);
  if (ackSellsLess !== undefined && values["verify-tx"] === undefined) throw new BundleRefused("VERIFY_MISMATCH", "--ack-batch-sells-less is only for --verify-tx. A batch built here sells the migration's whole balance");
  const safeTxGasFlag = values["safe-tx-gas"] === undefined ? undefined : BigInt(values["safe-tx-gas"]);
  if (safeTxGasFlag !== undefined && values["verify-tx"] === undefined) throw new Error("--safe-tx-gas is only for --verify-tx with a Transaction Builder file. A batch built here measures its own");
  const migration = getAddress(values.migration!);
  const safe = getAddress(values.safe!);
  const portal = getAddress(values.portal!);

  const client = createPublicClient({ transport: http(url, { retryCount: 0, timeout: 60_000 }) }) as PublicClient;
  const chainId = await withRetry(() => client.getChainId());
  if (chainId !== 5042) throw new Error(`chain id ${chainId} is not Arc mainnet 5042`);
  const headBlock = await withRetry(() => client.getBlock());
  const headAge = headAgeSeconds(headBlock.timestamp);
  if (isHeadStale(headAge)) throw new BundleRefused("STALE", `the endpoint's head is ${headAge} seconds old, so this isn't the current block`);
  const block = values.block === undefined ? headBlock.number : BigInt(values.block);
  if (block > headBlock.number) throw new Error(`block ${block} is beyond the head ${headBlock.number}`);
  if (headBlock.number - block > MAX_BLOCKS_BEHIND) throw new BundleRefused("STALE", `block ${block} is ${headBlock.number - block} behind the head, and the limit is ${MAX_BLOCKS_BEHIND}`);
  const readBlock = block === headBlock.number ? headBlock : await withRetry(() => client.getBlock({ blockNumber: block }));

  // ---- the deployment and where the migration is. Wrong owner, wrong code, wrong Portal: all of these stop it here.
  const problem = await migrationProblem({ client, chainId, block, migration, deployTx: values["migration-deploy-tx"]!.toLowerCase() as Hex, safe, portal });
  if (problem) throw new BundleRefused("MIGRATION", problem);
  const threshold = await withRetry(() => client.readContract({ address: safe, abi: SAFE_ABI, functionName: "getThreshold", blockNumber: block })).catch(() => 0n);
  if (threshold === 0n) throw new BundleRefused("NOT_A_SAFE", `${safe} doesn't answer getThreshold, so it isn't a Safe. A MultiSend batch needs a Safe`);
  const liveModules = await requireStatedModules(client, safe, allowedModules, block);
  for (const l of modulesLines(safe, liveModules)) console.log(l);
  console.log(feeLine(fee));
  const m = <T>(functionName: string) => withRetry(() => client.readContract({ address: migration, abi: MIGRATION, functionName: functionName as never, blockNumber: block }) as Promise<T>);
  const bal = (token: Address, who: Address) => withRetry(() => client.readContract({ address: token, abi: ERC20, functionName: "balanceOf", args: [who], blockNumber: block }));
  const [phase, depositEnd, totalDeposited, withdrawable, safeKairo, safeUsdc] = await Promise.all([m<number>("phase"), m<bigint>("depositEnd"), m<bigint>("totalDeposited"), bal(KAIRO, migration), bal(KAIRO, safe), bal(USDC, safe)]);
  checkWithdrawable({ phase, depositEnd, blockTimestamp: readBlock.timestamp, withdrawable, totalDeposited });
  const line = <T>(address: Address, functionName: string) => withRetry(() => client.readContract({ address, abi: LINE_READS, functionName: functionName as never, blockNumber: block }) as Promise<T>);
  checkLaunchReady({ wired: await line<boolean>(portal, "wired"), launchesPaused: await line<boolean>(await line<Address>(portal, "lineControl"), "launchesPaused") });
  if (safeKairo !== (ackKairo ?? 0n)) throw new BundleRefused("SAFE_HOLDS_KAIRO", `the Safe holds ${safeKairo} KAIRO before the batch. The batch sells exactly what's withdrawn, because plan-step10 holds the sale to that, so this would stay. If it's a stranger's dust, state it exactly with --ack-safe-kairo ${safeKairo}`);

  // ---- the MultiSend
  const given = values["verify-tx"] === undefined ? null : parseGivenBundle(readFileSync(values["verify-tx"], "utf8"), { chainId, safe });
  // R9-09: before anything is simulated, so a builder file with no --safe-tx-gas stops here.
  const givenSafeTxGas = given ? statedSafeTxGas(given.safeTxGas, safeTxGasFlag) : null;
  const version = await withRetry(() => client.readContract({ address: safe, abi: SAFE_ABI, functionName: "VERSION", blockNumber: block }));
  // R10-08: a flat file names its MultiSend; a builder export doesn't, so --multi-send may name the one the Safe app picked.
  const named = namedMultiSend(given?.multiSend ?? null, values["multi-send"] === undefined ? undefined : getAddress(values["multi-send"]), version);
  const multiSendCode = await withRetry(() => client.getCode({ address: named, blockNumber: block }));
  const multiSend = checkMultiSend(named, multiSendCode, keccak256);

  // ---- the pool and the floor: sell-floor's path and math
  const state = await readPoolState(client, POOL, block);
  if (getAddress(state.token1) !== KAIRO || getAddress(state.token0) !== USDC) throw new BundleRefused("POOL", `pool ${POOL} is not token0 USDC / token1 KAIRO`);
  if (!state.unlocked) throw new BundleRefused("POOL", "slot0.unlocked is false at this block");
  const routerFactory = await withRetry(() => client.readContract({ address: SWAP_ROUTER_02, abi: ROUTER_READS, functionName: "factory", blockNumber: block }));
  if (getAddress(routerFactory) !== getAddress(state.factory)) throw new BundleRefused("POOL", `router factory ${routerFactory} is not the pool's factory ${state.factory}`);
  const routed = await withRetry(() => client.readContract({ address: routerFactory, abi: ROUTER_READS, functionName: "getPool", args: [state.token0, state.token1, state.feePips], blockNumber: block }));
  if (getAddress(routed) !== POOL) throw new BundleRefused("POOL", `the router would swap in ${routed}, not ${POOL}`);
  const routerCode = (await withRetry(() => client.getCode({ address: SWAP_ROUTER_02, blockNumber: block }))) ?? "0x";
  for (const selector of [EXACT_INPUT_SINGLE_SELECTOR, MULTICALL_DEADLINE_SELECTOR]) if (!routerCode.toLowerCase().includes(`63${selector}`)) throw new BundleRefused("POOL", `the router has no function ${selector}`);

  const read = given ? decodeGivenBundle(given.legs, { migration, safe, kairo: KAIRO, usdc: USDC, router: SWAP_ROUTER_02, fee: state.feePips }) : null;
  if (read) checkGivenAmount({ amount: read.amount, withdrawable, totalDeposited, stated: ackSellsLess });
  const amount = read?.amount ?? withdrawable;
  const unsold = withdrawable - amount;
  const floor = computeFloor(state, amount);
  let minOut = floorFor(floor.sell.amountOut, floorBps);

  // ---- what this sale can buy at step 8. Cancel is the alternative, and it's gone once this runs.
  const [, seed, , launchFee, price] = await withRetry(() => client.readContract({ address: portal, abi: PORTAL_TERMS, functionName: "previewTerms", args: [USDC, 100, 100, [10_000, 0, 0, 0]], blockNumber: block }));
  const devBuy = projectedDevBuy(floor.sell.amountOut, fee.feeBps, seed, launchFee);
  if (price !== 10n ** 18n) throw new BundleRefused("LAUNCH_NOT_READY", `the Portal prices USDC at ${price}, not 1e18. check-launch would refuse the launch, and cancel() would be gone`);
  if (devBuy <= 0n) throw new BundleRefused("NOTHING_TO_WITHDRAW", `this sale pays ${floor.sell.amountOut} raw USDC, which ${fee.feeBps === 0n ? "with no migration fee" : `after the ${feePercent(fee.feeBps)} migration fee`} doesn't cover the launch's seed ${seed} and fee ${launchFee}. There could be no launch, and cancel() would be gone: this is the cancel path`);
  const projectedBps = devBuy > 0n ? (openingBuyCurve({ token: "0xFFfFfFffFFfffFFfFFfFFFFFffFFFffffFfFFFfF", quote: USDC, priceUsd: price, decimals: 6, seed, openingBuy: devBuy, buyTaxBps: 100 }).tokensOut * 10_000n) / 10n ** 27n : 0n;

  // ---- the batch, read back from its own bytes before anything relies on it
  let deadline = readBlock.timestamp + deadlineSeconds;
  if (read) {
    // R10-09: the floor against the read block's pool (and the head's, below), the deadline against the head's time.
    checkGivenTerms({ minOut: read.minOut, deadline: read.deadline, output: floor.sell.amountOut, headTimestamp: headBlock.timestamp });
    ({ minOut, deadline } = read);
  }
  // BB1: --block is for reading through a race, not for a floor from a lower price. Against the head, this is still W3's.
  if (block !== headBlock.number) {
    const atHead = await readPoolState(client, POOL, headBlock.number);
    const headOut = sellToken1(atHead.sqrtPriceX96, atHead.tick, atHead.tickSpacing, atHead.liquidity, BigInt(atHead.feePips), atHead.initialized, amount).amountOut;
    if (minOut < floorFor(headOut, MAX_FLOOR_BPS)) throw new BundleRefused("FLOOR_TOO_WIDE", `minOut is ${minOut}, read at block ${block}. The pool pays ${headOut} at the head ${headBlock.number}, so W3's floor is ${floorFor(headOut, MAX_FLOOR_BPS)}. Re-run at the head`);
  }
  const legs = bundleLegs({ migration, safe, kairo: KAIRO, usdc: USDC, router: SWAP_ROUTER_02, fee: state.feePips, amount, minOut, deadline });
  const unmeasured = bundleCall(named, legs);
  if (given?.data && given.data.toLowerCase() !== unmeasured.data.toLowerCase()) throw new BundleRefused("VERIFY_MISMATCH", "the file's data decodes to the right legs, but isn't this tool's encoding of them, so the Safe would hash something else. Have it rebuilt with bundle-sell");
  const packed = decodeFunctionData({ abi: parseAbi(["function multiSend(bytes transactions) payable"]), data: unmeasured.data }).args[0];
  const readBack = decodeMultiSendLegs(packed);
  if (!readBack || readBack.length !== legs.length || readBack.some((l, i) => l.operation !== 0 || l.value !== 0n || l.to !== legs[i].to || l.data !== legs[i].data)) throw new Error("the MultiSend bytes don't read back as the three legs: this is a bug in this tool. Do not sign");
  // R10-09: a file for another nonce is refused before anything is simulated, as sell-floor does.
  const nonce = await withRetry(() => client.readContract({ address: safe, abi: SAFE_ABI, functionName: "nonce", blockNumber: block }));
  if (given?.nonce !== null && given?.nonce !== undefined && given.nonce !== nonce) throw new BundleRefused("VERIFY_MISMATCH", `the batch's Safe nonce is ${given.nonce}, and the Safe is at ${nonce}`);

  // ---- the simulation, through the Safe's real execTransaction
  const fork = await startFork(url, block, chainId);
  const f = fork.client;
  const fm = <T>(functionName: string) => f.readContract({ address: migration, abi: MIGRATION, functionName: functionName as never }) as Promise<T>;
  const fb = (token: Address, who: Address) => f.readContract({ address: token, abi: ERC20, functionName: "balanceOf", args: [who] });
  const fnonce = () => f.readContract({ address: safe, abi: SAFE_ABI, functionName: "nonce" });
  const saved = await fork.snapshot();
  // R9-09: the proposer measures the batch's execTransaction once with safeTxGas 0, and signs ceil(1.2x) that. A verifier takes the file's.
  let safeTxGas: bigint;
  let proposerGas: bigint | null = null;
  if (givenSafeTxGas === null) {
    const measuring = await execThroughSafe(fork.rpc, f, safe, unmeasured);
    if (safeExecutionOutcome(measuring.receipt, safe) !== "success") throw new BundleSimFailed("SIM_REVERTED", `the batch didn't succeed on the fork, in the Safe's real execTransaction (gas used ${measuring.receipt.gasUsed}). Do not sign`);
    proposerGas = measuring.receipt.gasUsed;
    try {
      safeTxGas = safeTxGasFromMeasured(proposerGas);
    } catch (error) {
      if (error instanceof SafeTxGasRefused) throw new BundleRefused("SAFE_TX_GAS", error.message);
      throw error;
    }
    await fork.revert(saved);
  } else safeTxGas = givenSafeTxGas;
  const call = bundleCall(named, legs, safeTxGas);
  const saved2 = await fork.snapshot();
  // Then the failure, with the batch's own safeTxGas. One raw unit above what the pool pays must fail inside, use the nonce, and move nothing.
  const tooHigh = bundleCall(named, bundleLegs({ migration, safe, kairo: KAIRO, usdc: USDC, router: SWAP_ROUTER_02, fee: state.feePips, amount, minOut: floor.sell.amountOut + 1n, deadline }), safeTxGas);
  const nonceBefore = await fnonce();
  const refused = await execThroughSafe(fork.rpc, f, safe, tooHigh);
  checkAtomic({ outcome: safeExecutionOutcome(refused.receipt, safe), nonceBefore, nonceAfter: await fnonce(), phaseBefore: phase, phaseAfter: await fm<number>("phase"), contractBefore: withdrawable, contractAfter: await fb(KAIRO, migration), safeUsdcBefore: safeUsdc, safeUsdcAfter: await fb(USDC, safe), safeKairoBefore: safeKairo, safeKairoAfter: await fb(KAIRO, safe) });
  await fork.revert(saved2);
  const execution = await execThroughSafe(fork.rpc, f, safe, call);
  if (safeExecutionOutcome(execution.receipt, safe) !== "success") throw new BundleSimFailed("SIM_REVERTED", `the batch didn't succeed on the fork, in the Safe's real execTransaction with safeTxGas ${safeTxGas} (gas used ${execution.receipt.gasUsed}). Do not sign`);
  // Each signer's own measurement of what's signed, against the stated safeTxGas: the proposer's own 1.2x passes it by construction.
  checkSafeTxGas(safeTxGas, execution.receipt.gasUsed);
  const usdcAfter = await fb(USDC, safe);
  checkBundleEnd({ phase: await fm<number>("phase"), withdrawnAmount: await fm<bigint>("withdrawnAmount"), safeKairo: await fb(KAIRO, safe), safeUsdcGain: usdcAfter - safeUsdc, contractKairo: await fb(KAIRO, migration), allowanceLeft: await f.readContract({ address: KAIRO, abi: ERC20, functionName: "allowance", args: [safe, SWAP_ROUTER_02] }) }, { amount, withdrawn: withdrawable, minOut, expectedOut: floor.sell.amountOut, safeKairoBefore: safeKairo });
  const paid = checkBundleIsSale({ hash: execution.receipt.transactionHash, blockNumber: execution.receipt.blockNumber, logs: execution.receipt.logs.map((l) => ({ address: l.address, topics: l.topics, data: l.data, logIndex: l.logIndex })), safe, pool: POOL, kairo: KAIRO, usdc: USDC, poolToken0: state.token0, amount, withdrawn: withdrawable, deposited: totalDeposited, phase: await fm<number>("phase") });
  const safeTxHash = await readSafeTxHash(client, safe, call, nonce, block);

  // ---- what signers read
  const builder = txBuilderJson({ chainId, safe, name: "Argus Migrate steps 5-6", description: `withdrawDeposits, approve and sell ${amount} raw KAIRO, minOut ${minOut} raw USDC, read at block ${block}. SET safeTxGas ${safeTxGas} BEFORE SIGNING`, legs, createdAt: Number(readBlock.timestamp) * 1000 });
  const flat = `${JSON.stringify({ to: named, value: "0", data: call.data, operation: 1, nonce: nonce.toString(), safeTxGas: safeTxGas.toString() }, null, 2)}\n`;
  if (given) console.log(`VERIFYING a proposed batch. Its legs match this migration's sale byte for byte, and its floor and deadline are judged at this block.`);
  console.log(`BUNDLE-SELL, chain ${chainId}, block ${block}${block === headBlock.number ? " (head)" : ` (${headBlock.number - block} blocks behind the head ${headBlock.number})`}, pool ${POOL}.`);
  for (const line of await migrationSummary({ client, chainId, block, migration })) console.log(line);
  if (block !== headBlock.number) console.log(`THIS READ IS ${headBlock.number - block} BLOCKS OLD. The floor is from that block's pool: re-run at the head unless someone is racing the read.`);
  console.log(`\nWHAT YOU ARE SIGNING. Read each line against the plan.`);
  console.log(`  1. The Safe ${safe} takes every deposited KAIRO out of the migration: ${formatUnits(withdrawable, 18)} (${withdrawable} raw). After this, cancel() is gone. Depositors recorded ${totalDeposited} raw${withdrawable === totalDeposited ? ", the same" : `, and ${withdrawable - totalDeposited} raw more was sent to the contract directly`}.`);
  console.log(`  2. The Safe approves SwapRouter02 ${SWAP_ROUTER_02} for ${amount} raw, what's sold${unsold === 0n ? ": exactly that" : ""}.`);
  console.log(`  3. ${unsold === 0n ? "It sells it all" : `It sells ${amount} raw, leaving ${unsold} raw unsold in the Safe,`} to the Safe in pool ${POOL}. The pool pays ${formatUnits(floor.sell.amountOut, 6)} USDC at this block, at an average ${floor.averagePrice.toPrecision(6)} USDC per KAIRO, ${(floor.discountToSpot * 100).toFixed(2)}% below spot: that's the curve, not slippage.`);
  console.log(`  4. If the sale would pay under ${formatUnits(minOut, 6)} USDC (${minOut} raw, ${((floor.sell.amountOut - minOut) * 10_000n) / floor.sell.amountOut} bps below the output at this block), all three steps are undone and the deposits stay in the migration, but the Safe records ExecutionFailure and uses the nonce: re-run this and re-sign.`);
  console.log(`     Nothing here compares this price with an earlier one (R9-04, M's ruling 2026-11-18): a sell just before this read lowers the floor with it. Look at the pool's recent swaps before signing.`);
  console.log(`  5. It expires at ${deadline}, ${deadline - readBlock.timestamp} s after this block${deadline - readBlock.timestamp > DEFAULT_DEADLINE_SECONDS ? `, LONGER THAN THE DEFAULT ${DEFAULT_DEADLINE_SECONDS} s: the wider the window, the more a price rise can be taken` : ""}. Past that the router reverts, and so does everything here. Until then anyone holding the signatures can execute it, at a moment they choose.`);
  console.log(`     Collect signatures privately, not in a public queue, and have the last signer execute straight away. A stranger who sees it pending can sell about 1% first and revert it, for the price of a round trip. A revert leaves the deposits in the migration.`);
  console.log(`     IF IT FAILS: the batch carries safeTxGas ${safeTxGas}, so a sale that fails inside (minOut not met, deadline passed) still mines, and its receipt has ExecutionFailure from the Safe. THEN THE NONCE IS USED AND THE SIGNATURES ARE SPENT: RE-SIGN, by re-running this at the head. Only if the outer transaction itself reverted, with no ExecutionFailure (say, sent with too little gas), is the nonce unused: then this signed batch stays live until its deadline, so land the replacement at once or use up its nonce.`);
  console.log(`     If it keeps failing because someone sells first: re-sign privately. Nothing widens the 1% floor. cancelStale after the grace period is the last resort. Each re-sign reads the pool as it is then, so after a sell its floor is lower: compare it with your first read.`);
  console.log(`  6. If someone sends KAIRO to the migration after this read, the withdrawal takes it too and only ${amount} is sold, so the rest stays in the Safe. check-launch and plan-step10 then need --ack-sale-below-withdrawn with the exact difference. No tool here sells that KAIRO: it stays in the Safe unless the signers sell it by hand.`);
  console.log(`  7. At step 8 this sale buys about ${Number(projectedBps) / 100}% of the new token's supply, ${fee.feeBps === 0n ? "with the fee waived (all of the sale goes in)" : `after the plan's ${feePercent(fee.feeBps)} fee`}, with a 1% buy tax.`);
  console.log(`     ${feeLine(fee)}`);
  if (projectedBps < MIN_SAFE_SUPPLY_BPS) console.log(`LOW TURNOUT. That is below the ${Number(MIN_SAFE_SUPPLY_BPS) / 100}% check-launch and plan-step10 expect, so both will need --ack-safe-supply-bps. Decide now: cancel() is gone once this runs, and depositors get their KAIRO back only by cancel.`);
  if (ackSellsLess !== undefined) console.log(`STATED BY HAND: --ack-batch-sells-less ${ackSellsLess}: the batch leaves that much unsold in the Safe. This tool can't tell when it arrived, only that it's within ${MAX_SELLS_LESS_BPS} bp and that all of what depositors recorded is still sold. check-launch and plan-step10 need --ack-sale-below-withdrawn with the exact difference at execution: withdrawnAmount less what this batch sells.`);
  if (ackKairo !== undefined) console.log(`STATED BY HAND: --ack-safe-kairo ${ackKairo}: this stays in the Safe, unsold. Be sure of it.`);
  console.log(`\nSIMULATED through the Safe's real execTransaction on a local fork at block ${block}, ${execution.signers.length} of its owners approving, safeTxGas ${safeTxGas}, gas used ${execution.receipt.gasUsed}:`);
  console.log(`  ok phase is Withdrawn, and withdrawnAmount is ${withdrawable}`);
  console.log(`  ok the Safe ends with ${safeKairo + unsold} KAIRO${safeKairo + unsold === 0n ? "" : ", as stated"}, and gained ${usdcAfter - safeUsdc} raw USDC >= minOut ${minOut}, equal to the V3 math`);
  console.log(`  ok the migration holds 0 KAIRO, and the router keeps no allowance`);
  console.log(`  ok with minOut one raw unit above the pool's output and this safeTxGas, the batch failed inside: ExecutionFailure, the nonce used, nothing else moved`);
  console.log(`  ok safeTxGas ${safeTxGas} is ${proposerGas === null ? `the file's, and at least 1.1x the ${execution.receipt.gasUsed} gas this run measured` : `ceil(1.2x) the ${proposerGas} gas this batch's execTransaction used here`}, and fits Arc's gas cap`);
  console.log(`  ok plan-step10's sale check reads this transaction as one sale paying ${paid} raw USDC`);
  console.log(`\nSAFE TRANSACTION. Nothing has been sent. Re-run this at the block you sign.`);
  console.log(`  to ${named} (${multiSend.name}, canonical, code checked on Arc at this block), value 0, operation 1 (DELEGATECALL)`);
  console.log(`  safeTxGas ${safeTxGas}; baseGas 0, gasPrice 0, gasToken and refundReceiver the zero address`);
  console.log(`  data ${call.data}`);
  console.log(`  safeTxHash ${safeTxHash} at nonce ${nonce}, Safe version ${version}. Compare this with what your wallet shows. If the Safe app picked another MultiSend, re-run this with --multi-send and that address, and the hash must then match. Another signer re-running this later gets another floor and deadline, so a different hash from theirs is normal: they check this batch with --verify-tx. A hash that differs under --verify-tx means don't sign.`);
  console.log(`\nINNER CALLS, each a CALL with value 0:`);
  legs.forEach((l, i) => {
    console.log(`  ${i + 1}. to ${l.to}`);
    console.log(`     ${l.what}`);
    console.log(`     data ${l.data}`);
  });
  console.log(`\nFLAT SAFE TRANSACTION, for every other signer's --verify-tx:`);
  console.log(flat);
  console.log(`SAFE TRANSACTION-BUILDER JSON. IT HAS NO safeTxGas FIELD: after importing it, set safeTxGas to exactly ${safeTxGas} in your wallet's transaction parameters before signing, with baseGas, gasPrice and the refund left at 0. With 0 or any other value the wallet's hash is not the safeTxHash above: don't sign. Verifying this file needs --safe-tx-gas ${safeTxGas}.`);
  console.log(builder);
  if (values["builder-json"]) writeFileSync(values["builder-json"], builder);
  if (values["flat-json"]) writeFileSync(values["flat-json"], flat);
  if (values.json) writeFileSync(values.json, `${JSON.stringify({ ok: true, readAt: new Date().toISOString(), chainId, block: block.toString(), migration, safe, multiSend: named, operation: 1, data: call.data, safeTxHash, nonce: nonce.toString(), safeTxGas: safeTxGas.toString(), measuredGas: (proposerGas ?? execution.receipt.gasUsed).toString(), amount: amount.toString(), expectedOut: floor.sell.amountOut.toString(), minOut: minOut.toString(), deadline: deadline.toString(), statedByHand: { batchSellsLess: ackSellsLess?.toString() ?? null, safeKairo: ackKairo?.toString() ?? null }, legs: legs.map((l) => ({ to: l.to, data: l.data, what: l.what })) }, null, 2)}\n`);
  console.log(`BUNDLE-SELL OK.`);
  return 0;
}

main()
  .then(
    (code) => code,
    (error) => {
      if (error instanceof BundleRefused || error instanceof FloorRefused || error instanceof ModulesRefused || error instanceof FeeRefused) {
        console.error(`REFUSED: ${safeMessage(error)}`);
        return 2;
      }
      if (error instanceof BundleSimFailed || error instanceof ForkFailed) {
        console.error(`SIMULATION: ${safeMessage(error)}`);
        return 3;
      }
      console.error(`ERROR: ${safeMessage(error)}`);
      // Which call failed, with any URL scrubbed: an RPC error's short message alone doesn't say.
      const details = (error as { details?: unknown })?.details;
      if (typeof details === "string" && details !== "") console.error(`  details: ${safeMessage(details)}`);
      return 1;
    },
  )
  .then(async (code) => {
    await stopFork();
    process.exit(code);
  });
