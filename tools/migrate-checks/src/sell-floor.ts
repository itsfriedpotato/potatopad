/**
 * Runbook step 6's minimum-out (ruling W3): the exact V3 output for the actual withdrawn amount, read at the block the
 * Safe signs, minus 1%. Read-only. It prints what the Safe should sign and sends nothing.
 *
 *   ARC_RPC_URL=... npx tsx src/sell-floor.ts --amount <raw KAIRO> --safe 0xSafe --migration 0xMigration --portal 0xPortal --migration-deploy-tx 0x.. --plan plan.json [--floor-bps 100] [--deadline-seconds 900] [--multi-send 0x..] [--builder-json path] [--flat-json path] [--json path]
 *   ... the same, plus --verify-tx <file>, to check a batch someone else proposed: flat, or a builder export with --safe-tx-gas N
 *       [--multi-send 0x..] (the MultiSend the Safe app picked; a flat file names its own). It takes the file's floor and deadline.
 *
 * R10-08: --floor-bps is bundle-sell's: it only tightens W3's 1% (over 100 is FLOOR_TOO_WIDE), and any other flag about the floor is
 * refused by name. R10-09: the head's age is src/head-age.ts's rule (exactly 60 s passes, 61 refuses), and a verified deadline is judged
 * at the head.
 *
 * M1.10 R9-18 (round 8 G2-5): the signing output is ONE Safe transaction, as bundle-sell's is: a DELEGATECALL to Safe's
 * MultiSendCallOnly with two CALLs of no value, approve(router, amount) and the sale, so an approval can't stand without its sale.
 * It prints the batch's safeTxHash, runs it through the Safe's real execTransaction on a local fork (and the same batch with minOut
 * one raw unit too high, which must fail inside), and takes --verify-tx for every other signer. Its safeTxGas is ceil(1.2x) the gas
 * the batch's execTransaction used on the fork (R9-09), so a sale that fails inside uses the nonce: re-sign.
 *
 * Round 8 T15: the sale has a deadline. This router's exactInputSingle has none, so the swap is wrapped in the router's own
 * multicall(deadline, [exactInputSingle]), as bundle-sell does: 15 minutes after the read block by default, an hour at most (M1.7 Q4). Past it
 * the router reverts, so a signed sale left unexecuted can't be replayed later at a moment someone else picks.
 *
 * The floor is relative to the pool at the read, so it says nothing about movement before the read. M1.10 R9-04 (M's ruling,
 * 2026-11-18) removed the 5% check against the snapshot block and an hour earlier, with --ack-below-reference-bps and
 * --recent-reference-blocks, which are now refused as unknown options. The tool checks:
 *  - --migration passes every check on the deployment (src/migration-checks.ts): the audited contract, deployed by the pinned creation
 *    code, on KAIRO and its pool, within ruling V3, owned by --safe, which is the Portal's admin Safe. Those can't be overridden, so
 *    they run here, before the sale, not first at step 9;
 *  - it's in Withdrawn, with withdrawnAmount == --amount;
 *  - the head is fresh: at most 60 seconds old (R9-18);
 *  - the batch, simulated through the Safe, sells exactly --amount and pays exactly the V3 math, and plan-step10 reads it as the sale.
 *
 * --rehearsal --amount <raw> [--block N] [--recipient 0x..] is for fixtures and measurements at old blocks. None of the checks
 * above apply, and it prints NOT FOR SIGNING.
 *
 * Exit codes: 0 ok; 1 bad input or RPC failure; 2 refused; 3 the simulation disagreed. With no ARC_RPC_URL this exits 1: a missing
 * floor is not a skip.
 */
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { createPublicClient, encodeFunctionData, formatUnits, getAddress, http, isAddress, keccak256, parseAbi, type Address, type PublicClient } from "viem";
import { execThroughSafe, ForkFailed, startFork, stopFork } from "./fork-sim.js";
import { readSafeTxHash, SAFE_ABI, safeExecutionOutcome, safeTxGasFromMeasured, SafeTxGasRefused, txBuilderJson } from "./safe-tx.js";
import { headAgeSeconds, isHeadStale } from "./head-age.js";
import { safeMessage, withRetry } from "./lib.js";
import { readPoolState } from "./pool-state.js";
import { migrationProblem, migrationSummary } from "./migration-checks.js";
import { modulesLines, ModulesRefused, requireStatedModules } from "./safe-modules.js";
import { planFromFile } from "./plan-modules.js";
import { checkFeeBpsFlag, FeeRefused, feeHeadline, feeLine } from "./fee.js";
import { BUNDLE_ROUTER, bundleCall, BundleRefused, BundleSimFailed, checkAtomic, checkBundleIsSale, checkGivenTerms, checkMultiSend, checkSafeTxGas, checkSaleEnd, decodeGivenSale, DEFAULT_DEADLINE_SECONDS, floorFor, MAX_FLOOR_BPS, namedMultiSend, parseGivenBundle, refuseFloorFlags, saleLegs, statedSafeTxGas } from "./bundle-sell-lib.js";
import { computeFloor, FloorRefused, sellFloorTerms } from "./sell-floor-lib.js";

const POOL = getAddress("0xe59c7FaDA87C866cfFC9261c4E7Cb19848f0F3Db");
const PHASE_WITHDRAWN = 2;
const MIGRATION = parseAbi(["function phase() view returns (uint8)", "function owner() view returns (address)", "function oldToken() view returns (address)", "function sourcePool() view returns (address)", "function withdrawnAmount() view returns (uint256)", "function totalDeposited() view returns (uint256)"]);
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
const ERC20 = parseAbi(["function approve(address spender, uint256 amount) returns (bool)", "function balanceOf(address) view returns (uint256)", "function allowance(address,address) view returns (uint256)"]);
/** The router's alias for "the caller": what msg.sender the Safe call has. Used only when no --recipient is given. */
const RECIPIENT_MSG_SENDER = getAddress("0x0000000000000000000000000000000000000001");

async function main(): Promise<number> {
  // Before parsing, so that a refused flag can't leave an older floor behind either.
  process.argv.forEach((arg, i) => {
    const path = ["--json", "--builder-json", "--flat-json"].includes(arg) ? process.argv[i + 1] : ["--json=", "--builder-json=", "--flat-json="].map((p) => (arg.startsWith(p) ? arg.slice(p.length) : undefined)).find((v) => v !== undefined);
    if (path) rmSync(path, { force: true });
  });
  refuseFloorFlags(process.argv.slice(2)); // R10-08: only --floor-bps touches the floor, as in bundle-sell
  const { values } = parseArgs({
    options: {
      amount: { type: "string" },
      block: { type: "string" },
      safe: { type: "string" },
      migration: { type: "string" },
      "migration-deploy-tx": { type: "string" },
      portal: { type: "string" },
      "deadline-seconds": { type: "string" },
      "floor-bps": { type: "string" },
      "multi-send": { type: "string" },
      "verify-tx": { type: "string" },
      "safe-tx-gas": { type: "string" },
      "builder-json": { type: "string" },
      "flat-json": { type: "string" },
      rehearsal: { type: "boolean" },
      recipient: { type: "string" },
      json: { type: "string" },
      plan: { type: "string" },
      "fee-bps": { type: "string" },
    },
  });
  const url = process.env.ARC_RPC_URL;
  if (!url) throw new Error("ARC_RPC_URL is not set, so no floor was computed");
  const rehearsal = values.rehearsal === true;
  // DD3: the signing output is the Safe's sale, so it needs the plan's allowedModules. --rehearsal names no Safe and prints NOT FOR SIGNING.
  if (rehearsal && values.plan !== undefined) throw new Error("--plan doesn't apply to --rehearsal: it names no Safe");
  for (const name of ["safe", "migration", "recipient", "portal", "multi-send"] as const) {
    if (values[name] !== undefined && !isAddress(values[name]!, { strict: true })) throw new Error(`--${name} must be an address, with a valid checksum if it's mixed case`);
  }
  if (values.block !== undefined && !/^\d+$/.test(values.block)) throw new Error("--block must be digits only");
  if (!values.amount || !/^\d+$/.test(values.amount)) throw new Error("--amount must be whole KAIRO base units, digits only");
  const amount = BigInt(values.amount);
  const signingOnly = ["multi-send", "verify-tx", "safe-tx-gas", "builder-json", "flat-json"] as const;
  if (rehearsal && signingOnly.some((n) => values[n] !== undefined)) throw new Error(`--${signingOnly.join(", --")} don't apply to --rehearsal: it prints no Safe transaction`);
  if (values["safe-tx-gas"] !== undefined && (!/^\d+$/.test(values["safe-tx-gas"]) || values["verify-tx"] === undefined)) throw new Error("--safe-tx-gas must be digits only, and is only for --verify-tx with a Transaction Builder file. A batch built here measures its own");
  // R10-08: --floor-bps as bundle-sell's; --verify-tx takes the floor and the deadline from the file, and allows --multi-send for a builder export.
  const { floorBps, deadlineSeconds } = sellFloorTerms({ floorBps: values["floor-bps"], deadlineSeconds: values["deadline-seconds"], multiSend: values["multi-send"], verify: values["verify-tx"] !== undefined, rehearsal });
  if (!rehearsal) {
    if (!values["migration-deploy-tx"] || !/^0x[0-9a-fA-F]{64}$/.test(values["migration-deploy-tx"])) throw new Error("--migration-deploy-tx must be the migration's deployment transaction hash, recorded at runbook step 3");
    if (!values.safe || !values.migration || !values.portal) throw new Error("--safe, --migration and --portal are required. --rehearsal gives a number at an old block that isn't for signing");
    if (values.block !== undefined || values.recipient !== undefined) throw new Error("--block and --recipient only exist with --rehearsal: a floor for signing is read at the head, and pays the Safe");
  } else if (values.safe || values.migration || values.portal || values["migration-deploy-tx"]) throw new Error("--safe, --migration, --portal and --migration-deploy-tx don't apply to --rehearsal");
  // Read after the input checks above, so a missing or malformed flag is exit 1 before the plan is asked for.
  // HH1: a plan states feeBps in every mode that has one; the sale's own output prints it.
  // Tools audit round 1, L-3: the command line's roles can't be the fee wallet either. M-2: the announced fee.
  const planRead = rehearsal ? null : planFromFile(values.plan, ["safe", "migration", "portal"].flatMap((k) => (values[k as "safe"] && isAddress(values[k as "safe"]!, { strict: true }) ? [[`--${k}`, getAddress(values[k as "safe"]!)] as const] : [])));
  if (planRead) {
    checkFeeBpsFlag(planRead.fee.feeBps, values["fee-bps"]);
    console.log(feeHeadline(planRead.fee.feeBps)); // HH2: the first line
  }
  const allowedModules = planRead?.allowedModules ?? [];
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
  const headAge = headAgeSeconds(headBlock.timestamp);
  if (!rehearsal && isHeadStale(headAge)) throw new FloorRefused(`STALE_HEAD: the endpoint's head is ${headAge} seconds old, so this isn't the current block. A stale pool gives a floor for a price that's gone`);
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
  let heldLine = "";
  let held = 0n;
  let totalDeposited = 0n;
  if (!rehearsal) {
    const migration = getAddress(values.migration!);
    const problem = await migrationProblem({ client, chainId, block: blockNumber, migration, deployTx: values["migration-deploy-tx"]!.toLowerCase() as `0x${string}`, safe: recipient, portal: getAddress(values.portal!) });
    if (problem) throw new FloorRefused(problem);
    const liveModules = await requireStatedModules(client, recipient, allowedModules, blockNumber);
    for (const l of modulesLines(recipient, liveModules)) console.log(l);
    console.log(feeLine(planRead!.fee));
    const m = <T>(functionName: string) => withRetry(() => client.readContract({ address: migration, abi: MIGRATION, functionName: functionName as never, blockNumber }) as Promise<T>);
    const [phase, owner, oldToken, sourcePool, withdrawn, deposited] = await Promise.all([m<number>("phase"), m<Address>("owner"), m<Address>("oldToken"), m<Address>("sourcePool"), m<bigint>("withdrawnAmount"), m<bigint>("totalDeposited")]);
    totalDeposited = deposited;
    if (phase !== PHASE_WITHDRAWN) throw new FloorRefused(`the migration is in phase ${phase}. The sale comes after withdrawDeposits, in Withdrawn (${PHASE_WITHDRAWN})`);
    if (getAddress(owner) !== recipient) throw new FloorRefused(`--safe ${recipient} isn't the migration's owner ${owner}`);
    if (getAddress(oldToken) !== KAIRO || getAddress(sourcePool) !== POOL) throw new FloorRefused(`the migration sells ${oldToken} on ${sourcePool}, not KAIRO on ${POOL}`);
    if (withdrawn !== amount) throw new FloorRefused(`--amount ${amount} is not what the migration withdrew: ${withdrawn}. W3 sells the actual withdrawn amount`);
    held = await withRetry(() => client.readContract({ address: KAIRO, abi: ERC20, functionName: "balanceOf", args: [recipient], blockNumber }));
    if (held < amount) throw new FloorRefused(`--amount ${amount} is not what ${recipient} holds at block ${blockNumber}: ${held}. W3 sells the actual withdrawn amount in one transaction`);
    heldLine = `Equals what the migration withdrew. ${recipient} holds ${held}${held === amount ? ", the same" : `, ${held - amount} more that this does not sell`}.`;
  }
  const routerCode = (await withRetry(() => client.getCode({ address: SWAP_ROUTER_02, blockNumber }))) ?? "0x";
  if (!routerCode.toLowerCase().includes(`63${EXACT_INPUT_SINGLE_SELECTOR}`)) throw new FloorRefused(`router has no exactInputSingle ${EXACT_INPUT_SINGLE_SELECTOR}`);
  if (!rehearsal && !routerCode.toLowerCase().includes(`63${MULTICALL_DEADLINE_SELECTOR}`)) throw new FloorRefused(`router has no multicall(deadline, bytes[]) ${MULTICALL_DEADLINE_SELECTOR}, so the sale can't carry a deadline`);
  // A signing read is at the head (--block is rehearsal-only), so the head's time is the clock the deadline counts from.
  let deadline = rehearsal ? null : headBlock.timestamp + deadlineSeconds;

  const floor = computeFloor(state, amount);
  // R10-08: W3's 1% (computeFloor's minOut, the same number as floorFor at MAX_FLOOR_BPS) or tighter. Rehearsal output keeps W3's.
  let minOut = floorFor(floor.sell.amountOut, floorBps);
  // ---- the batch (R9-18): read the proposal first, so its floor and deadline are what's printed and simulated
  const given = rehearsal || values["verify-tx"] === undefined ? null : parseGivenBundle(readFileSync(values["verify-tx"], "utf8"), { chainId, safe: recipient });
  const givenSafeTxGas = given ? statedSafeTxGas(given.safeTxGas, values["safe-tx-gas"] === undefined ? undefined : BigInt(values["safe-tx-gas"])) : null;
  if (given) {
    const read = decodeGivenSale(given.legs, { safe: recipient, kairo: KAIRO, usdc: USDC, router: SWAP_ROUTER_02, fee: state.feePips });
    if (read.amount !== amount) throw new BundleRefused("VERIFY_MISMATCH", `the batch sells ${read.amount} KAIRO, and --amount, what the migration withdrew, is ${amount}`);
    checkGivenTerms({ minOut: read.minOut, deadline: read.deadline, output: floor.sell.amountOut, headTimestamp: headBlock.timestamp });
    ({ minOut, deadline } = read);
  }
  const params = {
    tokenIn: KAIRO,
    tokenOut: USDC,
    fee: state.feePips,
    recipient: recipient as Address,
    amountIn: amount,
    amountOutMinimum: minOut,
    sqrtPriceLimitX96: 0n,
  };
  const approveData = encodeFunctionData({ abi: ERC20, functionName: "approve", args: [SWAP_ROUTER_02, amount] });
  const innerSwapData = encodeFunctionData({ abi: ROUTER, functionName: "exactInputSingle", args: [params] });
  // Rehearsal output stays the bare swap: it is NOT FOR SIGNING, and its fixtures replay it at old blocks.
  const swapData = deadline === null ? innerSwapData : encodeFunctionData({ abi: BUNDLE_ROUTER, functionName: "multicall", args: [deadline, [innerSwapData]] });

  let batch: { named: Address; multiSendName: string; version: string; safeTxGas: bigint; measuredGas: bigint; proposerGas: bigint | null; gasUsed: bigint; data: `0x${string}`; nonce: bigint; safeTxHash: `0x${string}`; paid: bigint; signers: number; builder: string; flat: string } | null = null;
  if (!rehearsal && deadline !== null) {
    const safe = recipient;
    const legs = saleLegs({ safe, kairo: KAIRO, usdc: USDC, router: SWAP_ROUTER_02, fee: state.feePips, amount, minOut, deadline });
    if (legs[0].data !== approveData || legs[1].data !== swapData) throw new Error("the batch's legs aren't the printed approve and sale: this is a bug in this tool. Do not sign");
    const version = await withRetry(() => client.readContract({ address: safe, abi: SAFE_ABI, functionName: "VERSION", blockNumber }));
    // R10-08: a flat file names its MultiSend; a builder export doesn't, so --multi-send may name the one the Safe app picked.
    const named = namedMultiSend(given?.multiSend ?? null, values["multi-send"] === undefined ? undefined : getAddress(values["multi-send"]), version);
    const multiSend = checkMultiSend(named, await withRetry(() => client.getCode({ address: named, blockNumber })), keccak256);
    const unmeasured = bundleCall(named, legs);
    if (given?.data && given.data.toLowerCase() !== unmeasured.data.toLowerCase()) throw new BundleRefused("VERIFY_MISMATCH", "the file's data decodes to the right legs, but isn't this tool's encoding of them, so the Safe would hash something else. Have it rebuilt with sell-floor");
    const nonce = await withRetry(() => client.readContract({ address: safe, abi: SAFE_ABI, functionName: "nonce", blockNumber }));
    if (given?.nonce !== null && given?.nonce !== undefined && given.nonce !== nonce) throw new BundleRefused("VERIFY_MISMATCH", `the batch's Safe nonce is ${given.nonce}, and the Safe is at ${nonce}`);
    const usdcBefore = await withRetry(() => client.readContract({ address: USDC, abi: ERC20, functionName: "balanceOf", args: [safe], blockNumber }));
    const migrationAddress = getAddress(values.migration!);

    // ---- the simulation, through the Safe's real execTransaction on a local fork at this block
    const fork = await startFork(url, blockNumber, chainId);
    const f = fork.client;
    const fbal = (token: Address, who: Address) => f.readContract({ address: token, abi: ERC20, functionName: "balanceOf", args: [who] });
    const fnonce = () => f.readContract({ address: safe, abi: SAFE_ABI, functionName: "nonce" });
    const contractKairo = await fbal(KAIRO, migrationAddress);
    const saved = await fork.snapshot();
    let safeTxGas: bigint;
    let proposerGas: bigint | null = null;
    if (givenSafeTxGas === null) {
      const measuring = await execThroughSafe(fork.rpc, f, safe, unmeasured);
      if (safeExecutionOutcome(measuring.receipt, safe) !== "success") throw new BundleSimFailed("SIM_REVERTED", `the sale didn't succeed on the fork, in the Safe's real execTransaction (gas used ${measuring.receipt.gasUsed}). Do not sign`);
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
    const tooHigh = bundleCall(named, saleLegs({ safe, kairo: KAIRO, usdc: USDC, router: SWAP_ROUTER_02, fee: state.feePips, amount, minOut: floor.sell.amountOut + 1n, deadline }), safeTxGas);
    const nonceBefore = await fnonce();
    const refused = await execThroughSafe(fork.rpc, f, safe, tooHigh);
    checkAtomic({ outcome: safeExecutionOutcome(refused.receipt, safe), nonceBefore, nonceAfter: await fnonce(), phaseBefore: PHASE_WITHDRAWN, phaseAfter: PHASE_WITHDRAWN, contractBefore: contractKairo, contractAfter: await fbal(KAIRO, migrationAddress), safeUsdcBefore: usdcBefore, safeUsdcAfter: await fbal(USDC, safe), safeKairoBefore: held, safeKairoAfter: await fbal(KAIRO, safe) });
    await fork.revert(saved2);
    const execution = await execThroughSafe(fork.rpc, f, safe, call);
    if (safeExecutionOutcome(execution.receipt, safe) !== "success") throw new BundleSimFailed("SIM_REVERTED", `the sale didn't succeed on the fork, in the Safe's real execTransaction with safeTxGas ${safeTxGas} (gas used ${execution.receipt.gasUsed}). Do not sign`);
    checkSafeTxGas(safeTxGas, execution.receipt.gasUsed);
    checkSaleEnd({ safeKairoBefore: held, safeKairoAfter: await fbal(KAIRO, safe), amount, safeUsdcGain: (await fbal(USDC, safe)) - usdcBefore, minOut, expectedOut: floor.sell.amountOut, allowanceLeft: await f.readContract({ address: KAIRO, abi: ERC20, functionName: "allowance", args: [safe, SWAP_ROUTER_02] }) });
    const paid = checkBundleIsSale({ hash: execution.receipt.transactionHash, blockNumber: execution.receipt.blockNumber, logs: execution.receipt.logs.map((l) => ({ address: l.address, topics: l.topics, data: l.data, logIndex: l.logIndex })), safe, pool, kairo: KAIRO, usdc: USDC, poolToken0: state.token0, amount, deposited: totalDeposited, phase: PHASE_WITHDRAWN });
    await stopFork();
    const safeTxHash = await readSafeTxHash(client, safe, call, nonce, blockNumber);
    const builder = txBuilderJson({ chainId, safe, name: "Argus Migrate step 6 (sell-floor)", description: `approve and sell ${amount} raw KAIRO, minOut ${minOut} raw USDC, read at block ${blockNumber}. SET safeTxGas ${safeTxGas} BEFORE SIGNING`, legs, createdAt: Number(headBlock.timestamp) * 1000 });
    const flat = `${JSON.stringify({ to: named, value: "0", data: call.data, operation: 1, nonce: nonce.toString(), safeTxGas: safeTxGas.toString() }, null, 2)}\n`;
    batch = { named, multiSendName: multiSend.name, version, safeTxGas, measuredGas: proposerGas ?? execution.receipt.gasUsed, proposerGas, gasUsed: execution.receipt.gasUsed, data: call.data, nonce, safeTxHash, paid, signers: execution.signers.length, builder, flat };
  }

  if (rehearsal) console.log("REHEARSAL. NOT FOR SIGNING: nothing below was checked against a migration, a holder or the current head.");
  if (given) console.log("VERIFYING a proposed batch. Its two legs match this sale byte for byte, and its floor and deadline are judged at this block.");
  console.log(`chain ${chainId}, block ${blockNumber}${blockNumber === head ? " (head)" : ` (${head - blockNumber} BLOCKS BEHIND THE HEAD ${head}: only the head is safe to sign from)`}, pool ${pool}`);
  console.log(`slot0: tick ${state.tick}, sqrtPriceX96 ${state.sqrtPriceX96}; liquidity ${state.liquidity}; fee ${state.feePips} pips; ${state.initialized.length} initialized ticks above`);
  console.log(`sell:            ${formatUnits(amount, 18)} KAIRO (${amount} raw). ${rehearsal ? "NOT CHECKED against any holder." : heldLine}`);
  console.log(`exact V3 output: ${formatUnits(floor.sell.amountOut, 6)} USDC (${floor.sell.amountOut} raw)`);
  console.log(`minOut:          ${formatUnits(minOut, 6)} USDC (${minOut} raw)${given ? `, the file's: ${((floor.sell.amountOut - minOut) * 10_000n) / floor.sell.amountOut} bps below the output at this block` : floorBps === MAX_FLOOR_BPS ? " = floor(output * 0.99)" : ` = floor(output * (10000 - ${floorBps}) / 10000), --floor-bps ${floorBps}: tighter than W3's 1%`}`);
  console.log(`average price:   ${floor.averagePrice.toPrecision(6)} USDC per KAIRO`);
  console.log(`spot:            ${floor.spot.toPrecision(6)} USDC per KAIRO`);
  console.log(`below spot:      ${(floor.discountToSpot * 100).toFixed(2)}% on average. This is the curve, not slippage: a TWAP floor would revert (W3)`);
  if (!rehearsal) for (const line of await migrationSummary({ client, chainId, block: blockNumber, migration: getAddress(values.migration!) })) console.log(line);
  if (!rehearsal) console.log(`NO EARLIER PRICE IS CHECKED (R9-04, M's ruling 2026-11-18). The 1% floor only covers movement after this read, and a sell just before it lowers the floor with it: look at the pool's recent swaps before signing.`);
  if (batch) {
    console.log(`\nSIMULATED through the Safe's real execTransaction on a local fork at block ${blockNumber}, ${batch.signers} of its owners approving, safeTxGas ${batch.safeTxGas}, gas used ${batch.gasUsed}:`);
    console.log(`  ok the Safe sold exactly ${amount} raw KAIRO and gained exactly the V3 math's ${floor.sell.amountOut} raw USDC >= minOut ${minOut}, and the router keeps no allowance`);
    console.log(`  ok with minOut one raw unit above the pool's output and this safeTxGas, the batch failed inside: ExecutionFailure, the nonce used, nothing else moved`);
    console.log(`  ok safeTxGas ${batch.safeTxGas} is ${batch.proposerGas === null ? `the file's, and at least 1.1x the ${batch.gasUsed} gas this run measured` : `ceil(1.2x) the ${batch.proposerGas} gas this batch's execTransaction used here`}, and fits Arc's gas cap`);
    console.log(`  ok plan-step10's sale check reads this transaction as one sale paying ${batch.paid} raw USDC`);
    console.log(`\nSAFE TRANSACTION, ONE BATCH. Nothing has been sent. Re-run this at the block the Safe signs: the floor only holds at this block's state.`);
    console.log(`  to ${batch.named} (${batch.multiSendName}, canonical, code checked on Arc at this block), value 0, operation 1 (DELEGATECALL)`);
    console.log(`  safeTxGas ${batch.safeTxGas}; baseGas 0, gasPrice 0, gasToken and refundReceiver the zero address`);
    console.log(`  data ${batch.data}`);
    console.log(`  safeTxHash ${batch.safeTxHash} at nonce ${batch.nonce}, Safe version ${batch.version}. Compare this with what your wallet shows. If the Safe app picked another MultiSend, re-run this with --multi-send and that address, and the hash must then match. Another signer re-running this later gets another deadline, so a different hash from theirs is normal: they check this batch with --verify-tx. A hash that differs under --verify-tx means don't sign.`);
    console.log(`  IF IT FAILS: a sale that fails inside (minOut not met, deadline passed) still mines, and its receipt has ExecutionFailure from the Safe. THEN THE NONCE IS USED AND THE SIGNATURES ARE SPENT: RE-SIGN, by re-running this at the head. Only if the outer transaction itself reverted, with no ExecutionFailure, is the nonce unused: then the signed batch stays live until its deadline, so land the replacement at once or use up its nonce.`);
    console.log(`\nINNER CALLS, each a CALL with value 0:`);
  } else console.log(rehearsal ? `\nREHEARSAL CALLDATA. NOT FOR SIGNING.` : "");
  console.log(`1. to ${KAIRO} (KAIRO), value 0`);
  console.log(`   approve(spender ${SWAP_ROUTER_02}, amount ${amount})`);
  console.log(`   data ${approveData}`);
  console.log(`2. to ${SWAP_ROUTER_02} (SwapRouter02), value 0`);
  const swapText = `exactInputSingle((tokenIn ${KAIRO}, tokenOut ${USDC}, fee ${state.feePips}, recipient ${recipient}, amountIn ${amount}, amountOutMinimum ${minOut}, sqrtPriceLimitX96 0))`;
  console.log(deadline === null ? `   ${swapText}` : `   multicall(deadline ${deadline}, [${swapText}])`);
  console.log(`   data ${swapData}`);
  if (!named) console.log(`   recipient ${RECIPIENT_MSG_SENDER} is the router's alias for its caller.`);
  console.log(`\nWHY THE ROUTER, not pool.swap: pool.swap has no minimum-out and collects payment through a callback on its caller, so it would need a contract that implements the callback and enforces the floor. The router has both.`);
  console.log(`WHY sqrtPriceLimitX96 = 0: the router reads it as "no limit". amountOutMinimum is the protection. A real limit would add a way to fail quietly: a swap that stops at the limit takes only part of the input and can still clear the minimum, leaving KAIRO in the Safe and needing a second sale.`);
  if (deadline === null) console.log(`NO DEADLINE in rehearsal output, which isn't for signing. A signing run wraps the swap in the router's multicall(deadline, ...).`);
  else console.log(`DEADLINE ${deadline}: ${deadline - headBlock.timestamp} s after this block${deadline - headBlock.timestamp > DEFAULT_DEADLINE_SECONDS ? `, LONGER THAN THE DEFAULT ${DEFAULT_DEADLINE_SECONDS} s: the wider the window, the more a price rise can be taken` : ""}. Past it the router reverts the sale. Until then anyone holding the signed transaction can execute it at a moment they choose: sign privately and execute at once.`);
  if (batch) {
    console.log(`\nFLAT SAFE TRANSACTION, for every other signer's --verify-tx:`);
    console.log(batch.flat);
    console.log(`SAFE TRANSACTION-BUILDER JSON. IT HAS NO safeTxGas FIELD: after importing it, set safeTxGas to exactly ${batch.safeTxGas} in your wallet's transaction parameters before signing, with baseGas, gasPrice and the refund left at 0. With 0 or any other value the wallet's hash is not the safeTxHash above: don't sign. Verifying this file needs --safe-tx-gas ${batch.safeTxGas}.`);
    console.log(batch.builder);
    if (values["builder-json"]) writeFileSync(values["builder-json"], batch.builder);
    if (values["flat-json"]) writeFileSync(values["flat-json"], batch.flat);
  }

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
          amountCheckedAgainstHolder: !rehearsal,
          pool,
          router: SWAP_ROUTER_02,
          amount: amount.toString(),
          expectedUsdcOut: floor.sell.amountOut.toString(),
          minOut: minOut.toString(),
          fee: state.feePips,
          recipient,
          sqrtPriceLimitX96: "0",
          deadline: deadline === null ? null : deadline.toString(),
          deadlineSeconds: deadline === null ? null : (deadline - headBlock.timestamp).toString(),
          approveData,
          swapData,
          innerSwapData,
          multiSend: batch?.named ?? null,
          operation: batch ? 1 : null,
          data: batch?.data ?? null,
          safeTxGas: batch ? batch.safeTxGas.toString() : null,
          measuredGas: batch ? batch.measuredGas.toString() : null,
          safeTxHash: batch?.safeTxHash ?? null,
          nonce: batch ? batch.nonce.toString() : null,
          paid: batch ? batch.paid.toString() : null,
        },
        null,
        2,
      )}\n`,
    );
  }
  return 0;
}

main()
  .then(
    (code) => code,
    (error) => {
      if (error instanceof FloorRefused || error instanceof ModulesRefused || error instanceof BundleRefused || error instanceof FeeRefused) {
        console.error(`REFUSED: ${safeMessage(error)}`);
        return 2;
      }
      if (error instanceof BundleSimFailed || error instanceof ForkFailed) {
        console.error(`SIMULATION: ${safeMessage(error)}`);
        return 3;
      }
      console.error(`ERROR: ${safeMessage(error)}`);
      return 1;
    },
  )
  .then(async (code) => {
    await stopFork();
    process.exit(code);
  });
