/**
 * The set-the-rate planner (PRD v1.4 runbook step 9; ruling W2, closes audit F-1). `amount` is every new token the Safe holds
 * and the rate comes from `amount`. It simulates the Safe's calls on a throwaway fork at the current block, checks the
 * result, and prints what to sign. The tool keeps its old name; the step is now number 9.
 *
 * M1.7 (M's rulings of 2026-11-04, PRD v1.8): Q5, the two Safe transactions run through the Safe's own execTransaction on the
 * fork, and the planner prints each one's safeTxHash from the Safe (nonce n, then n + 1). Q2, a sale below what depositors
 * recorded is refused, SALE_BELOW_DEPOSITS, and no flag gets past it.
 *
 *   ARC_RPC_URL=... npx tsx src/plan-step10.ts --migration 0x.. --new-token 0x.. --new-tokens-held <raw> --safe 0x.. --portal 0x.. \
 *       --migration-deploy-tx 0x.. --sale-tx 0x.. --launch-tx 0x.. \
 *       [--ack-safe-supply-bps N] [--ack-held-below-dev-buy <raw>] [--ack-held-above-dev-buy <raw>] [--ack-dev-buy-short <raw>]
 *       [--ack-launch-terms buy,sell,dividends,mode] [--ack-launch-shape <launch tx hash>] [--accept-existing-balance <raw>] [--json path]
 *       [--verify-tx proposed-deposit.json]
 *
 * --verify-tx (M1.10, R9-26) is what a co-signer runs on the depositNewToken transaction someone proposed: flat { to, value, data,
 * operation, nonce } or a transaction-builder export with one transaction. It must be this plan's transaction 2 byte for byte: a CALL
 * to the migration, value 0, safeTxGas 0, no refund, exactly this plan's calldata, at the deposit's nonce. That one is simulated
 * through the Safe, and its safeTxHash printed. Any difference is VERIFY_MISMATCH, exit 2: don't sign it.
 *
 * THERE IS NO RATE OPTION AND THERE MUST NEVER BE ONE. Unknown options are an error, by parseArgs' strict mode.
 *
 * Why a fork and not eth_call with state overrides: the plan is two dependent calls and then reads. approve, then the
 * deposit that spends it, then views over the result. Overrides would need the token's allowance slot and a batching
 * contract in state, and would prove less. A local anvil fork runs the same calls the Safe will send. The fork is on
 * 127.0.0.1, is killed on exit, and is the only place a transaction ever goes: nothing reaches ARC_RPC_URL but reads.
 * It forks through the shared startFork (src/fork-sim.ts, M1.10 R9-26): Circle's arc-anvil at its install path or ARC_ANVIL, through
 * the read-only loopback relay, so the URL is not in anvil's argv (visible to `ps`) or in Foundry's cache, and nothing needs anvil on PATH.
 *
 * There is one dev buy and it lands on the Safe (Y3, X1), so nothing else should hold the tokens. The Safe's share of supply
 * is the check on that: below 70% (X2) the plan is refused until stated by hand. HH5 (PRD v2.2): the rate is floor(amount * 1e18 /
 * (D + L)), L the latest eligibility root's lateTotal; the contract ring-fences D * rate for on-time claims and L * rate as the late
 * reserve, and computes the rate itself (a different rateWad is RateMismatch). The only unreserved surplus is the rate's rounding.
 *
 * Ruling Z2: --launch-tx is the owner Safe's launch transaction, and nothing is planned unless that transaction launched
 * exactly --new-token. src/own-launch.ts has the rules and the Portal 9 evidence for them.
 *
 * --preflight --migration 0x.. --safe 0x.. --portal 0x.. --migration-deploy-tx 0x.. runs only the checks on the deployment
 * (src/migration-checks.ts), in any phase. Run it at runbook step 3 and again before step 5, because those checks can't be
 * overridden, and by step 9 the KAIRO is sold.
 *
 * HH2 (PRD v2.1): --plan's feeBps (src/fee.ts; absent is 0) must equal --fee-bps, typed by the signer (FEE_BPS_MISMATCH), and the first
 * line printed is the MIGRATION FEE line. The launch's spend is held to launchSpendOf(proceeds, feeBps), all of it at 0; at 0, any USDC
 * Transfer out of the Safe from the sale's transaction until the launch is FEE_WAIVED_USDC_OUT.
 *
 * HH3 (PRD v2.1, runbook step 6a): the migration must already have its first eligibility root, at the sale's block, or step 9 is refused
 * (NO_ELIGIBILITY_ROOT, CHECKPOINT_NOT_SALE_BLOCK). The Safe's nonce sequence after the sale: [n: step 7's fee transfer, only when the fee
 * is above 0], addEligibilityRoot, step 8's USDC approval and launch, then this plan's approve and depositNewToken.
 *
 * Exit codes: 0 plan is good; 1 bad input or RPC failure; 2 refused before simulating; 3 the simulation disagreed, or a stray balance needs stating.
 * With no ARC_RPC_URL this exits 1, unlike the measurement scripts: a missing check must not look like a skip.
 */
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { createPublicClient, encodeAbiParameters, encodeFunctionData, formatUnits, getAddress, http, isAddress, keccak256, parseAbi, TransactionNotFoundError, TransactionReceiptNotFoundError, type Abi, type Address, type Hex, type PublicClient } from "viem";
import { safeMessage, withRetry } from "./lib.js";
import { migrationProblem, migrationSummary } from "./migration-checks.js";
import { modulesLines, ModulesRefused, requireStatedModules } from "./safe-modules.js";
import { planFromFile } from "./plan-modules.js";
import { checkFeeBpsFlag, checkNoUsdcOut, FeeRefused, feeHeadline, feeLine, feePercent, parseUsdcOutAck, type StatedOut } from "./fee.js";
import { readUsdcOut } from "./launch-reads.js";
import { ELIGIBILITY_ABI } from "./eligibility.js";
import { assertPlannedTokenIsLaunched, checkUnsoldHeld, checkDevBuySpend, checkHoldingsMatchDevBuy, checkOwnLaunch, checkSale, launchPoolId, OwnLaunchRefused, SAFE_EXECUTION_FAILURE_TOPIC, SAFE_EXECUTION_SUCCESS_TOPIC, type LaunchRecord, type LaunchTx, type OwnLaunchEvidence } from "./own-launch.js";
import { execThroughSafe, ForkFailed, startFork, stopFork } from "./fork-sim.js";
import { parseSafeTxFile, plainCall, readSafeTxHash, SAFE_ABI, TxFileRefused, type SafeCall, type SafeTx } from "./safe-tx.js";
import { checkHoldingsComplete, computePlan, depositTxProblem, parseBaseUnits, PlanRefused, type Plan } from "./step10-plan.js";

/** M1.11, R10-02: rehearse:live's measured range at 0 bps (M1_11_REPORT.md); re-measured on launch day, when the pool has moved. */
const SUPPLY_SHARE_AT_ZERO_FEE = "80.75% (10% turnout) to 91.29% (100% turnout)";
const MIGRATION = parseAbi([
  "function phase() view returns (uint8)",
  "function owner() view returns (address)",
  "function oldToken() view returns (address)",
  "function quoteToken() view returns (address)",
  "function portal() view returns (address)",
  "function sourcePool() view returns (address)",
  "function withdrawnAmount() view returns (uint256)",
  "function depositDuration() view returns (uint64)",
  "function claimDuration() view returns (uint64)",
  "function cancelGrace() view returns (uint64)",
  "function newToken() view returns (address)",
  "function rateWad() view returns (uint256)",
  "function totalDeposited() view returns (uint256)",
  "function outstanding() view returns (uint256)",
  "function newTokenDeposited() view returns (uint256)",
  "function lateTotal() view returns (uint256)",
  "function lateReserve() view returns (uint256)",
  "function lateReserveInitial() view returns (uint256)",
  "function latestLateTotal() view returns (uint256)",
  "function latePenaltyBps() view returns (uint16)",
  "function depositNewToken(address newToken_, uint256 amount, uint256 rateWad_)",
]);
const ERC20 = parseAbi([
  "function approve(address spender, uint256 amount) returns (bool)",
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address, address) view returns (uint256)",
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)",
  "function totalSupply() view returns (uint256)",
]);
const POOL_TOKEN0 = parseAbi(["function token0() view returns (address)"]);
const PORTAL = parseAbi(["function launches(address token) view returns ((address hook, address escrow, address locker, address quote, bytes32 poolId, uint256 positionId, int24 tickStart, int24 tickBond, bool tokenIsToken0))"]);
const SAFE = parseAbi(["function getThreshold() view returns (uint256)"]);
const PHASE_WITHDRAWN = 2;
const PHASE_CLAIMING = 3;
const ALLOWED_CHAINS = new Set([5042, 31337]);
/** An Arc head this old means the endpoint is stuck or isn't Arc. The plan is meant for "the current block". M1.10 R9-18: 60 s, as --block may lag. */
const MAX_HEAD_AGE_SECONDS = 60n;
/** --block may be this far behind the head: about a minute on Arc. */
const MAX_BLOCKS_BEHIND = 120n;

class SimulationMismatch extends Error {}


async function simulate(
  url: string,
  blockNumber: bigint,
  a: { chainId: number; migration: Address; owner: Address; newToken: Address; existing: bigint; held: bigint; poolId: Hex; calls: { approve: SafeCall; deposit: SafeCall } },
  plan: Plan,
) {
  // M1.10 R9-26: the shared fork, which checks it is the chain and block asked for before anything is believed from it.
  const { client: fork, rpc } = await startFork(url, blockNumber, a.chainId);
  const m = <T>(functionName: string) => fork.readContract({ address: a.migration, abi: MIGRATION, functionName: functionName as never }) as Promise<T>;
  const balance = (who: Address) => fork.readContract({ address: a.newToken, abi: ERC20, functionName: "balanceOf", args: [who] });

  const checks: Array<[string, bigint | number | string, bigint | number | string]> = [];
  const check = (name: string, got: bigint | number | string, want: bigint | number | string) => checks.push([name, got, want]);
  // M1.7 Q5 (M, 2026-11-04): the two Safe transactions run as the signers' signatures will run them, through the Safe's own
  // execTransaction with its owners approving, not as sends from an impersonated owner. The same path check-launch and bundle-sell use.
  let signers = 0;
  for (const [what, call] of [["approve", a.calls.approve], ["depositNewToken", a.calls.deposit]] as const) {
    const run = await execThroughSafe(rpc, fork, a.owner, call);
    signers = run.signers.length;
    const fromSafe = run.receipt.logs.filter((l) => getAddress(l.address) === a.owner);
    const succeeded = run.receipt.status === "success" && fromSafe.some((l) => l.topics[0] === SAFE_EXECUTION_SUCCESS_TOPIC) && !fromSafe.some((l) => l.topics[0] === SAFE_EXECUTION_FAILURE_TOPIC);
    if (!succeeded) throw new SimulationMismatch(`${what} failed on the fork, through the Safe's execTransaction (status ${run.receipt.status}, gas used ${run.receipt.gasUsed})`);
    check(`${what} executed through the Safe's execTransaction, which logged ExecutionSuccess`, "yes", "yes");
  }
  const [phase, rateWad, newToken, outstanding, credited, ownerAfter, migrationBalance, allowanceLeft, lateTotal, lateReserve, lateReserveInitial] = await Promise.all([
    m<number>("phase"),
    m<bigint>("rateWad"),
    m<Address>("newToken"),
    m<bigint>("outstanding"),
    m<bigint>("newTokenDeposited"),
    balance(a.owner),
    balance(a.migration),
    fork.readContract({ address: a.newToken, abi: ERC20, functionName: "allowance", args: [a.owner, a.migration] }),
    m<bigint>("lateTotal"),
    m<bigint>("lateReserve"),
    m<bigint>("lateReserveInitial"),
  ]);
  check("phase is Claiming", phase, PHASE_CLAIMING);
  check("rateWad == floor(amount * 1e18 / (totalDeposited + lateTotal)), the contract's own", rateWad, plan.rateWad);
  check("newToken", getAddress(newToken), a.newToken);
  check("outstanding == floor(totalDeposited * rateWad / 1e18)", outstanding, plan.outstanding);
  check("lateTotal == the latest root's L", lateTotal, plan.lateTotal);
  check("lateReserve == lateReserveInitial == floor(lateTotal * rateWad / 1e18)", `${lateReserve}/${lateReserveInitial}`, `${plan.lateReserve}/${plan.lateReserve}`);
  check("newTokenDeposited == amount (a shortfall means the token takes a fee on transfer)", credited, plan.amount);
  check("contract balance == amount + any balance accepted beforehand", migrationBalance, plan.amount + a.existing);
  check("Safe balance == 0: it deposited everything", ownerAfter, 0n);
  check("allowance fully spent", allowanceLeft, 0n);

  return { checks, signers };
}

/** Reads what Z2 needs at the plan's block and hands it to the pure check. A missing transaction is a refusal; a failing endpoint isn't. */
async function readOwnLaunch(client: PublicClient, a: { hash: Hex; head: bigint; migration: Address; owner: Address; newToken: Address; ackTerms?: string; ackShape?: Hex }): Promise<{ evidence: OwnLaunchEvidence; launchIndex: number }> {
  const { hash, head, migration, owner, newToken, ackTerms, ackShape } = a;
  const read = <T>(address: Address, abi: Abi, functionName: string, args?: readonly unknown[]) => withRetry(() => client.readContract({ address, abi, functionName: functionName as never, args: args as never, blockNumber: head }) as Promise<T>);
  const [portal, quoteToken] = await Promise.all([read<Address>(migration, MIGRATION, "portal"), read<Address>(migration, MIGRATION, "quoteToken")]);
  if (((await withRetry(() => client.getCode({ address: owner, blockNumber: head }))) ?? "0x") === "0x") throw new OwnLaunchRefused("NOT_A_SAFE", `the migration's owner ${owner} has no code, and Y7 says it is the Portal 9 admin Safe`);
  const threshold = await read<bigint>(owner, SAFE, "getThreshold").catch(() => 0n);
  if (threshold === 0n) throw new OwnLaunchRefused("NOT_A_SAFE", `the migration's owner ${owner} doesn't answer getThreshold, so it isn't a Safe`);

  let receipt;
  let tx;
  try {
    receipt = await withRetry(() => client.getTransactionReceipt({ hash }));
    tx = await withRetry(() => client.getTransaction({ hash }));
  } catch (error) {
    if (error instanceof TransactionReceiptNotFoundError || error instanceof TransactionNotFoundError) throw new OwnLaunchRefused("TX_NOT_FOUND", `the endpoint has no mined transaction ${hash}`);
    throw error;
  }
  if (receipt.transactionHash.toLowerCase() !== hash) throw new OwnLaunchRefused("TX_NOT_FOUND", `the endpoint answered for ${receipt.transactionHash}, not ${hash}`);
  if (receipt.blockNumber > head) throw new OwnLaunchRefused("TX_NOT_FOUND", `the transaction's block ${receipt.blockNumber} is past the plan's block ${head}. Re-run this`);
  const mined = await withRetry(() => client.getBlock({ blockNumber: receipt.blockNumber }));
  if (mined.hash !== receipt.blockHash) throw new OwnLaunchRefused("TX_NOT_FOUND", `block ${receipt.blockNumber} is now ${mined.hash}, and the receipt says ${receipt.blockHash}: the launch isn't on this chain any more`);

  const raw = await read<LaunchRecord>(portal, PORTAL, "launches", [newToken]);
  // A launch from before the migration existed has no phase to read, and it's as early as a launch can be.
  const existedThen = ((await withRetry(() => client.getCode({ address: migration, blockNumber: receipt.blockNumber }))) ?? "0x") !== "0x";
  const phaseAtLaunchBlock = existedThen ? await withRetry(() => client.readContract({ address: migration, abi: MIGRATION, functionName: "phase", blockNumber: receipt.blockNumber })) : 0;
  const launchTx: LaunchTx = { hash, status: receipt.status, blockNumber: receipt.blockNumber, timestamp: mined.timestamp, from: getAddress(tx.from), to: tx.to ? getAddress(tx.to) : null, input: tx.input, logs: receipt.logs.map((l) => ({ address: l.address, topics: l.topics, data: l.data, logIndex: l.logIndex })) };
  const evidence = checkOwnLaunch({ tx: launchTx, owner, portal, quoteToken, newToken, record: raw, phaseAtLaunchBlock, ackTerms, ackShape });
  if (launchPoolId(newToken, quoteToken, evidence.hook) !== evidence.poolId) throw new OwnLaunchRefused("RECORD_MISMATCH", "the rebuilt key doesn't hash to the event's pool id");
  return { evidence, launchIndex: receipt.transactionIndex };
}

/** Reads the Safe's sale and holds the launch's spend to it (Y3, Y4). Returns what the sale paid and the stated shortfall. */
async function readSale(client: PublicClient, a: { hash: Hex; head: bigint; migration: Address; owner: Address; launch: OwnLaunchEvidence; launchIndex: number; ackShort?: bigint; ackSold?: bigint; feeBps: bigint; statedOut: readonly StatedOut[] }) {
  const { hash, head, migration, owner, launch, launchIndex, ackShort, ackSold, feeBps, statedOut } = a;
  let receipt;
  try {
    receipt = await withRetry(() => client.getTransactionReceipt({ hash }));
  } catch (error) {
    if (error instanceof TransactionReceiptNotFoundError) throw new OwnLaunchRefused("SALE_TX", `the endpoint has no mined transaction ${hash}`);
    throw error;
  }
  if (receipt.blockNumber > head) throw new OwnLaunchRefused("SALE_TX", `the sale's block ${receipt.blockNumber} is past the plan's block ${head}`);
  const read = <T>(functionName: string) => withRetry(() => client.readContract({ address: migration, abi: MIGRATION, functionName: functionName as never, blockNumber: head }) as Promise<T>);
  const [sourcePool, oldToken, quoteToken, withdrawnAmount, totalDeposited] = await Promise.all([read<Address>("sourcePool"), read<Address>("oldToken"), read<Address>("quoteToken"), read<bigint>("withdrawnAmount"), read<bigint>("totalDeposited")]);
  const poolToken0 = await withRetry(() => client.readContract({ address: sourcePool, abi: POOL_TOKEN0, functionName: "token0", blockNumber: head }));
  const existedThen = ((await withRetry(() => client.getCode({ address: migration, blockNumber: receipt.blockNumber }))) ?? "0x") !== "0x";
  const phaseAtSaleBlock = existedThen ? await withRetry(() => client.readContract({ address: migration, abi: MIGRATION, functionName: "phase", blockNumber: receipt.blockNumber })) : 0;
  const proceeds = checkSale({ hash, status: receipt.status, blockNumber: receipt.blockNumber, transactionIndex: receipt.transactionIndex, logs: receipt.logs.map((l) => ({ address: l.address, topics: l.topics, data: l.data, logIndex: l.logIndex })), owner, sourcePool, oldToken, quoteToken, poolToken0, withdrawnAmount, totalDeposited, phaseAtSaleBlock, ackBelowWithdrawn: ackSold, launch: { blockNumber: launch.block, transactionIndex: launchIndex } });
  if (ackSold !== undefined) checkUnsoldHeld(ackSold, await withRetry(() => client.readContract({ address: oldToken, abi: ERC20, functionName: "balanceOf", args: [owner], blockNumber: receipt.blockNumber })), hash);
  // HH1: a waived fee has no step 7, so nothing in USDC may leave the Safe from the sale's transaction until the launch's.
  if (feeBps === 0n) checkNoUsdcOut(await readUsdcOut(client, quoteToken, owner, receipt.blockNumber, launch.block), { safe: owner, usdc: quoteToken, from: { blockNumber: receipt.blockNumber, transactionIndex: receipt.transactionIndex }, until: { blockNumber: launch.block, transactionIndex: launchIndex }, stated: statedOut });
  return { proceeds, short: checkDevBuySpend(proceeds, launch.spent, ackShort, feeBps) };
}

async function main(): Promise<number> {
  // Before parsing, so that a refused flag can't leave an older good plan behind either.
  process.argv.forEach((arg, i) => {
    const path = arg === "--json" ? process.argv[i + 1] : arg.startsWith("--json=") ? arg.slice("--json=".length) : undefined;
    if (path) rmSync(path, { force: true });
  });
  const { values } = parseArgs({
    options: {
      migration: { type: "string" },
      "new-token": { type: "string" },
      "new-tokens-held": { type: "string" },
      "launch-tx": { type: "string" },
      portal: { type: "string" },
      safe: { type: "string" },
      "migration-deploy-tx": { type: "string" },
      "sale-tx": { type: "string" },
      "ack-dev-buy-short": { type: "string" },
      "ack-sale-below-withdrawn": { type: "string" },
      "ack-launch-terms": { type: "string" },
      "ack-launch-shape": { type: "string" },
      preflight: { type: "boolean" },
      block: { type: "string" },
      "ack-held-below-dev-buy": { type: "string" },
      "ack-held-above-dev-buy": { type: "string" },
      "ack-safe-supply-bps": { type: "string" },
      "accept-existing-balance": { type: "string" },
      json: { type: "string" },
      plan: { type: "string" },
      "verify-tx": { type: "string" },
      "fee-bps": { type: "string" },
      "ack-usdc-out": { type: "string", multiple: true },
    },
  });
  const url = process.env.ARC_RPC_URL;
  if (!url) throw new Error("ARC_RPC_URL is not set, so nothing was checked. Do not sign");
  const preflight = values.preflight === true;
  if (preflight && ["new-token", "new-tokens-held", "launch-tx", "sale-tx", "json", "ack-safe-supply-bps", "ack-held-below-dev-buy", "ack-held-above-dev-buy", "ack-dev-buy-short", "ack-sale-below-withdrawn", "ack-launch-terms", "ack-launch-shape", "accept-existing-balance", "block", "plan", "verify-tx", "fee-bps", "ack-usdc-out"].some((name) => values[name as keyof typeof values] !== undefined)) throw new Error("--preflight takes only --migration, --safe, --portal and --migration-deploy-tx");
  for (const name of preflight ? (["migration", "portal", "safe"] as const) : (["migration", "new-token", "portal", "safe"] as const)) {
    if (!values[name] || !isAddress(values[name]!, { strict: true })) throw new Error(`--${name} must be an address, with a valid checksum if it's mixed case`);
  }
  const statedPortal = getAddress(values.portal!);
  const statedSafe = getAddress(values.safe!);
  // DD3: the planner prints two Safe transactions, so it needs the plan's allowedModules. HH1: and its feeBps. The preflight prints none.
  const planRead = preflight ? null : planFromFile(values.plan, [["--safe", statedSafe], ["--portal", statedPortal], ["--migration", getAddress(values.migration!)]]);
  const allowedModules = planRead?.allowedModules ?? [];
  // Tools audit round 1, M-2 and M-1.
  if (planRead) {
    checkFeeBpsFlag(planRead.fee.feeBps, values["fee-bps"]);
    console.log(feeHeadline(planRead.fee.feeBps)); // HH2: the first line
  }
  const statedOut = (values["ack-usdc-out"] ?? []).map(parseUsdcOutAck);
  if (statedOut.length > 0 && planRead?.fee.feeBps !== 0n) throw new FeeRefused("FEE_WAIVED_USDC_OUT", "--ack-usdc-out states USDC that left the Safe under a waived fee (feeBps 0), at step 8 or 9 only. A paid fee is read from feeTx");
  const hash32 = (name: "migration-deploy-tx" | "sale-tx") => {
    const text = values[name];
    if (!text || !/^0x[0-9a-fA-F]{64}$/.test(text)) throw new Error(`--${name} must be a transaction hash, 32 bytes of hex`);
    return text.toLowerCase() as Hex;
  };
  const deployTx = hash32("migration-deploy-tx");
  const saleTx = preflight ? ("0x" as Hex) : hash32("sale-tx");
  const ackShort = values["ack-dev-buy-short"] === undefined ? undefined : parseBaseUnits("ack-dev-buy-short", values["ack-dev-buy-short"]);
  const ackSold = values["ack-sale-below-withdrawn"] === undefined ? undefined : parseBaseUnits("ack-sale-below-withdrawn", values["ack-sale-below-withdrawn"]);
  const ackTerms = values["ack-launch-terms"];
  if (ackTerms !== undefined && !/^\d+,\d+,\d+,\d+$/.test(ackTerms)) throw new Error("--ack-launch-terms must be buy,sell,dividends,mode");
  const ackShape = values["ack-launch-shape"];
  if (ackShape !== undefined && !/^0x[0-9a-fA-F]{64}$/.test(ackShape)) throw new Error("--ack-launch-shape must be the launch transaction's hash");
  const migration = getAddress(values.migration!);
  const newToken = preflight ? migration : getAddress(values["new-token"]!);
  const held = preflight ? 0n : parseBaseUnits("new-tokens-held", values["new-tokens-held"]);
  const launchTx = values["launch-tx"];
  if (!preflight && (!launchTx || !/^0x[0-9a-fA-F]{64}$/.test(launchTx))) throw new Error("--launch-tx must be the owner Safe's launch transaction hash, 32 bytes of hex (Z2)");
  const ackSupply = values["ack-safe-supply-bps"] === undefined ? undefined : parseBaseUnits("ack-safe-supply-bps", values["ack-safe-supply-bps"]);
  const ackBelow = values["ack-held-below-dev-buy"] === undefined ? undefined : parseBaseUnits("ack-held-below-dev-buy", values["ack-held-below-dev-buy"]);
  const ackAbove = values["ack-held-above-dev-buy"] === undefined ? undefined : parseBaseUnits("ack-held-above-dev-buy", values["ack-held-above-dev-buy"]);
  const acceptExisting = values["accept-existing-balance"] === undefined ? undefined : parseBaseUnits("accept-existing-balance", values["accept-existing-balance"]);

  const client = createPublicClient({ transport: http(url, { retryCount: 0, timeout: 60_000 }) }) as PublicClient;
  const chainId = await withRetry(() => client.getChainId());
  if (!ALLOWED_CHAINS.has(chainId)) throw new Error(`chain id ${chainId} is neither Arc mainnet 5042 nor local 31337`);
  const head = await withRetry(() => client.getBlock());
  // A stranger sending dust every block would make any typed number stale at the head, for as long as they keep paying. So a recent block can be named.
  if (values.block !== undefined && !/^\d+$/.test(values.block)) throw new Error("--block must be digits only");
  const blockNumber = values.block === undefined ? head.number : BigInt(values.block);
  if (blockNumber > head.number) throw new Error(`block ${blockNumber} is beyond the head ${head.number}`);
  if (head.number - blockNumber > MAX_BLOCKS_BEHIND) throw new PlanRefused(`block ${blockNumber} is ${head.number - blockNumber} behind the head, and the limit is ${MAX_BLOCKS_BEHIND}`);
  const headAge = BigInt(Math.floor(Date.now() / 1000)) - head.timestamp;
  if (chainId === 5042 && headAge > MAX_HEAD_AGE_SECONDS) throw new PlanRefused(`the endpoint's head is ${headAge} seconds old, so this isn't the current block`);
  const m = <T>(functionName: string) => withRetry(() => client.readContract({ address: migration, abi: MIGRATION, functionName: functionName as never, blockNumber }) as Promise<T>);
  const t = <T>(functionName: string, args?: readonly unknown[]) => withRetry(() => client.readContract({ address: newToken, abi: ERC20, functionName: functionName as never, args: args as never, blockNumber }) as Promise<T>);

  const problem = await migrationProblem({ client, chainId, block: blockNumber, migration, deployTx, safe: statedSafe, portal: statedPortal });
  if (problem) throw new PlanRefused(problem);
  if (preflight) {
    console.log(`chain ${chainId}, block ${blockNumber}${chainId === 31337 ? ". CHAIN 31337: Arc's pins, Y7 and V3's bounds were not checked" : ""}`);
    console.log(`PREFLIGHT OK: ${migration} is the audited code, created by ${deployTx} from the pinned creation code, owned by ${statedSafe}, on Portal ${statedPortal}.`);
    for (const line of await migrationSummary({ client, chainId, block: blockNumber, migration })) console.log(line);
    return 0;
  }
  const liveModules = await requireStatedModules(client, statedSafe, allowedModules, blockNumber);
  for (const l of modulesLines(statedSafe, liveModules)) console.log(l);
  const fee = planRead!.fee;
  console.log(feeLine(fee));
  const [phase, owner, oldToken, totalDeposited, latePenaltyBps] = await Promise.all([m<number>("phase"), m<Address>("owner"), m<Address>("oldToken"), m<bigint>("totalDeposited"), m<number>("latePenaltyBps")]);
  if (phase !== PHASE_WITHDRAWN) throw new PlanRefused(`the migration is in phase ${phase}. depositNewToken needs Withdrawn (${PHASE_WITHDRAWN})`);
  if (getAddress(oldToken) === newToken) throw new PlanRefused(`the new token is the old token ${oldToken}`);
  const { evidence: launch, launchIndex } = await readOwnLaunch(client, { hash: launchTx!.toLowerCase() as Hex, head: blockNumber, migration, owner, newToken, ackTerms, ackShape: ackShape as Hex | undefined });
  if (((await withRetry(() => client.getCode({ address: newToken, blockNumber }))) ?? "0x") === "0x") throw new PlanRefused(`no contract at new token ${newToken}`);
  const sale = await readSale(client, { hash: saleTx, head: blockNumber, migration, owner, launch, launchIndex, ackShort, ackSold, feeBps: fee.feeBps, statedOut });
  // HH3 (runbook step 6a): the balance checkpoint is uploaded before depositNewToken opens claims, and the first one is at the sale's
  // block. Without it every late claim refuses (NoEligibilityRoot) until one is uploaded; at another block it isn't the runbook's cap.
  // Tools audit round 2, L-3: read at the plan's block, like D and the holdings, so the plan's L is the same block's (a root added after
  // it makes the contract refuse the planned rate, RateMismatch: plan again). The root itself is on chain before the launch.
  const [rootCount, saleReceipt] = await Promise.all([withRetry(() => client.readContract({ address: migration, abi: ELIGIBILITY_ABI, functionName: "eligibilityRootCount", blockNumber })), withRetry(() => client.getTransactionReceipt({ hash: saleTx }))]);
  if (rootCount === 0n) throw new PlanRefused(`NO_ELIGIBILITY_ROOT: the migration has no eligibility root. Runbook step 6a comes first: build the checkpoint at the sale's block ${saleReceipt.blockNumber} (tools/migrate-snapshot npm run checkpoint) and have the Safe call addEligibilityRoot (src/eligibility-root.ts), then plan step 9`);
  const [, firstCheckpointBlock] = await withRetry(() => client.readContract({ address: migration, abi: ELIGIBILITY_ABI, functionName: "eligibilityRoots", args: [0n], blockNumber }));
  if (firstCheckpointBlock !== saleReceipt.blockNumber) throw new PlanRefused(`CHECKPOINT_NOT_SALE_BLOCK: the first eligibility root is at block ${firstCheckpointBlock}, and the Safe's sale ${saleTx} is in block ${saleReceipt.blockNumber}. The runbook's checkpoint is the Safe's sale (HH3, HH6)`);
  // HH5: L is the latest root's lateTotal, read at the head for the same reason. If another root is added before depositNewToken executes,
  // the contract computes another rate and refuses this plan's (RateMismatch): plan again.
  const [lateTotal, latestRoot] = await Promise.all([withRetry(() => client.readContract({ address: migration, abi: ELIGIBILITY_ABI, functionName: "latestLateTotal", blockNumber })), withRetry(() => client.readContract({ address: migration, abi: ELIGIBILITY_ABI, functionName: "eligibilityRoots", args: [rootCount - 1n], blockNumber }))]);
  if (latestRoot[1] !== saleReceipt.blockNumber) throw new PlanRefused(`CHECKPOINT_NOT_SALE_BLOCK: the latest eligibility root (index ${rootCount - 1n}) is at block ${latestRoot[1]}, and every HH6 checkpoint is built at the Safe's sale, block ${saleReceipt.blockNumber}`);
  const [ownerBalance, existing, decimals, symbol, supply] = await Promise.all([t<bigint>("balanceOf", [owner]), t<bigint>("balanceOf", [migration]), t<number>("decimals"), t<string>("symbol"), t<bigint>("totalSupply")]);

  // The input that F-1 abuses. If holdings were worked out backwards from a rate, this is where it stops.
  if (ownerBalance !== held) throw new PlanRefused(`--new-tokens-held ${held} is not what the owner ${owner} holds: ${ownerBalance}. The amount comes from holdings, never from a rate`);
  checkHoldingsMatchDevBuy(held, launch.openingBuy.tokensOut, { below: ackBelow, above: ackAbove });
  const safeSupplyBps = checkHoldingsComplete(held, supply, ackSupply);
  // Anyone can send the contract tokens before the deposit. They credit nobody and burn at day 90. Stated, not assumed.
  if (existing !== 0n && acceptExisting !== existing) {
    throw new SimulationMismatch(`the migration already holds ${existing} of the new token, which credits nobody and burns at day 90. It is someone's donation and doesn't harm depositors. To plan around it, pass --accept-existing-balance ${existing}`);
  }
  if (existing === 0n && acceptExisting !== undefined && acceptExisting !== 0n) throw new PlanRefused(`--accept-existing-balance ${acceptExisting}, but the migration holds none`);

  const plan = computePlan({ newTokensHeld: held, totalDeposited, lateTotal, latePenaltyBps: BigInt(latePenaltyBps) });

  const unit = (raw: bigint) => `${formatUnits(raw, decimals)} ${symbol}`;
  console.log(`chain ${chainId}, block ${blockNumber} (${blockNumber === head.number ? `head, ${headAge}s old` : `${head.number - blockNumber} BLOCKS BEHIND THE HEAD ${head.number}: anything sent to the Safe since isn't in this plan, and stays there`}), migration ${migration}, owner ${owner}`);
  if (chainId === 31337) console.log("CHAIN 31337. NOT FOR SIGNING: Arc's pins, USDC, Y7, V3's bounds and the head's age were not checked.");
  console.log(`\nOWN LAUNCH (Z2): this transaction is the owner Safe's launch of exactly this token.`);
  if (launch.shapeStated) console.log("  STATED BY HAND: --ack-launch-shape skipped the check of what the Safe executed. The launcher and the Safe's ExecutionSuccess are checked, but a launchWithPermit relayed on the Safe's signature would pass this too. Be sure.");
  console.log(`  tx        ${launch.txHash}, block ${launch.block}, sent by ${launch.from} to ${launch.to}`);
  console.log(`  Safe      ${launch.safe} (the migration's owner, and the event's launcher)`);
  console.log(`  Portal    ${launch.portal} (the migration's portal, and the event's emitter)`);
  console.log(`  token     ${launch.token} (${symbol}, ${decimals} decimals)`);
  console.log(`  quote     ${launch.quote}`);
  console.log(`  pool id   ${launch.poolId}, hook ${launch.hook}`);
  console.log(`  creator   ${launch.creator}. Should be the KAIRO team's payout wallet (Z1). Nothing here can check that.`);
  console.log(`  terms     buy tax ${launch.buyTaxBps} bps, sell tax ${launch.sellTaxBps} bps, alloc [${launch.alloc.join(", ")}]. Runbook step 8 says 100, 100, dividends lane 0.`);
  console.log(`  dev buy   ${launch.openingBuy.tokensOut} tokens to ${launch.openingBuy.recipient} for ${launch.openingBuy.quoteIn} raw quote. The Safe holds ${held}.`);
  const usdcLeft = await withRetry(() => client.readContract({ address: launch.quote, abi: ERC20, functionName: "balanceOf", args: [owner], blockNumber }));
  console.log(`  sale      ${saleTx} paid ${sale.proceeds} raw USDC. ${fee.feeBps === 0n ? "The fee is waived (no USDC left the Safe between the sale and the launch), so all of it goes in" : `After the plan's ${feePercent(fee.feeBps)} fee`}: the launch spent ${launch.spent}, ${sale.short} raw short of it.`);
  console.log(`  ${feeLine(fee)}`);
  for (const o of statedOut) console.log(`  STATED BY HAND: --ack-usdc-out ${o.transactionHash}:${o.amount}: that USDC left the Safe between the sale and the launch, and the launch still took all of the sale. Be sure of it.`);
  for (const [flag, value] of [["ack-held-below-dev-buy", ackBelow], ["ack-held-above-dev-buy", ackAbove], ["ack-dev-buy-short", ackShort], ["ack-safe-supply-bps", ackSupply], ["ack-launch-terms", ackTerms], ["accept-existing-balance", acceptExisting]] as const) if (value !== undefined) console.log(`  STATED BY HAND: --${flag} ${value}. Be sure of it.`);
  if (ackSold !== undefined) console.log(`  STATED BY HAND: --ack-sale-below-withdrawn ${ackSold}: that much of the withdrawn KAIRO wasn't sold, and the Safe held at least that at the sale's block. Be sure of it.`);
  console.log(`  USDC      the Safe still holds ${usdcLeft} raw. Y4 says none of the sale's USDC is left over. Only the signers can tell what this is.`);
  console.log(`  deploy    ${deployTx} is this migration's deployment, by the pinned creation code.\n`);
  for (const line of await migrationSummary({ client, chainId, block: blockNumber, migration })) console.log(line);
  console.log(`read on-chain: totalDeposited D ${totalDeposited}, the latest root's lateTotal L ${lateTotal} (root ${rootCount - 1n}), owner holds ${ownerBalance}`);
  console.log(`amount         = every new token the Safe holds = ${plan.amount} (${unit(plan.amount)})`);
  console.log(`rateWad        = floor(amount * 1e18 / (D + L)) = ${plan.rateWad}: the same for every KAIRO held through the sale (HH5)`);
  console.log(`outstanding    = floor(D * rateWad / 1e18) = ${plan.outstanding}: on-time claims draw only this`);
  console.log(`lateReserve    = floor(L * rateWad / 1e18) = ${plan.lateReserve}: late claims draw only this, each paid ${10_000 - latePenaltyBps} bps of its draw (${plan.lateRateWad} per 1e18 old) until day 90`);
  console.log(`rounding dust  = amount - outstanding - lateReserve = ${plan.roundingDust} (at most ${plan.roundingBound}). It burns at day 90 with the unclaimed reserve and the penalties.`);
  const pctOfSupply = (raw: bigint) => Number((raw * 10_000n) / supply) / 100;
  console.log(`depositors get ${pctOfSupply(plan.outstanding)}% of the new token's total supply; ${pctOfSupply(plan.lateReserve)}% is reserved for late claims.`);
  // M1.11 (R10-02): this branch's rehearse:live turnout table (scripts/rehearse-live.ts, "New supply to depositors") at Arc blocks 32,112,712
  // and 32,119,482 with --fee-bps 0, d = 10% to 100% (M1_11_REPORT.md). The figures move with the pool; M1.10b read 81.18% to 91.37% at
  // 31,977,957 with the example paid fee (EXAMPLE_PAID_FEE_BPS).
  console.log(`READ THIS BEFORE SIGNING. The Safe holds ${Number(safeSupplyBps) / 100}% of the supply. The rehearsal on the live pool at Arc blocks 32,112,712 and 32,119,482 measured ${SUPPLY_SHARE_AT_ZERO_FEE} from the one dev buy with no migration fee (a fee above 0 buys a little less), and the figure moves with the pool. Much less means tokens are somewhere else and the rate is too low for good. More tokens in the Safe than are meant for depositors would make it too high.`);

  const approveData = encodeFunctionData({ abi: ERC20, functionName: "approve", args: [migration, plan.amount] });
  const depositData = encodeFunctionData({ abi: MIGRATION, functionName: "depositNewToken", args: [newToken, plan.amount, plan.rateWad] });
  assertPlannedTokenIsLaunched(depositData, launch.tokenTopic);
  const calls = { approve: plainCall(newToken, approveData, 0), deposit: plainCall(migration, depositData, 0) };
  const safeNonce = await withRetry(() => client.readContract({ address: owner, abi: SAFE_ABI, functionName: "nonce", blockNumber }));
  // M1.10 R9-26: a co-signer's check of the proposed deposit, before anything is simulated. The file's own transaction is what runs.
  let verified: SafeTx | null = null;
  let approveDone = false;
  if (values["verify-tx"] !== undefined) {
    const proposed = parseSafeTxFile(readFileSync(values["verify-tx"], "utf8"), { chainId, safe: owner });
    approveDone = (await withRetry(() => client.readContract({ address: newToken, abi: ERC20, functionName: "allowance", args: [owner, migration], blockNumber }))) === plan.amount;
    const problem = depositTxProblem(proposed, { deposit: calls.deposit, safeNonce, approveDone });
    if (problem) throw new PlanRefused(`VERIFY_MISMATCH: the proposed transaction in ${values["verify-tx"]} isn't this plan's depositNewToken: ${problem}. Do not sign it`);
    verified = proposed;
    calls.deposit = proposed;
  }
  const { checks, signers } = await simulate(url, blockNumber, { chainId, migration, owner, newToken, existing, held, poolId: launch.poolId, calls }, plan);
  console.log(`\nSIMULATED through the Safe's execTransaction on a local fork at block ${blockNumber}, ${signers} of its owners approving each:`);
  let bad = 0;
  for (const [name, got, want] of checks) {
    const ok = got === want;
    if (!ok) bad++;
    console.log(`  ${ok ? "ok      " : "MISMATCH"} ${name}: ${got}${ok ? "" : ` (expected ${want})`}`);
  }
  if (bad > 0) throw new SimulationMismatch(`${bad} of ${checks.length} checks failed. Do not sign`);

  // M1.7 Q5: the hash each signer's wallet must show, from the Safe itself at the read block, as check-launch prints it.
  const approveSafeTxHash = await readSafeTxHash(client, owner, calls.approve, safeNonce, blockNumber);
  const depositSafeTxHash = await readSafeTxHash(client, owner, calls.deposit, safeNonce + 1n, blockNumber);
  console.log(`\nSAFE TRANSACTIONS, two, in order, from ${owner}. Each a CALL, value 0, operation 0, safeTxGas 0, no refund. Nothing has been sent. Re-run this immediately before signing.`);
  console.log(`1. to ${newToken} (${symbol}), value 0, Safe nonce ${safeNonce}`);
  console.log(`   approve(spender ${migration}, amount ${plan.amount})`);
  console.log(`   data ${approveData}`);
  console.log(`   safeTxHash ${approveSafeTxHash}`);
  console.log(`2. to ${migration} (ArgusMigration), value 0, Safe nonce ${safeNonce + 1n}`);
  console.log(`   depositNewToken(newToken_ ${newToken}, amount ${plan.amount}, rateWad_ ${plan.rateWad})`);
  console.log(`   data ${depositData}`);
  console.log(`   safeTxHash ${depositSafeTxHash}`);
  console.log(`Compare each safeTxHash with what your wallet shows before you sign: a different one means a different transaction, or another nonce. The rate set by 2 is for good.`);
  let verifiedSafeTxHash: Hex | null = null;
  if (verified) {
    const nonce = approveDone ? safeNonce : safeNonce + 1n;
    verifiedSafeTxHash = await readSafeTxHash(client, owner, verified, nonce, blockNumber);
    console.log(`\nVERIFIED (--verify-tx ${values["verify-tx"]}, ${verified.form}): the proposed transaction is exactly transaction 2 above, a CALL to ${migration}, value 0, safeTxGas 0, no refund, this plan's calldata, and it is the one simulated.`);
    if (approveDone) console.log(`  The Safe's allowance to the migration is already ${plan.amount}: the approve has executed, so this deposit is the Safe's next transaction, nonce ${nonce}.`);
    console.log(`  safeTxHash ${verifiedSafeTxHash} at nonce ${nonce}. It must be what your wallet shows for the deposit.`);
  }

  if (values.json) {
    writeFileSync(
      values.json,
      `${JSON.stringify({ ok: true, readAt: new Date().toISOString(), statedByHand: { safeSupplyBps: ackSupply?.toString() ?? null, heldBelowDevBuy: ackBelow?.toString() ?? null, heldAboveDevBuy: ackAbove?.toString() ?? null, devBuyShort: ackShort?.toString() ?? null, saleBelowWithdrawn: ackSold?.toString() ?? null, launchTerms: ackTerms ?? null, launchShape: ackShape ?? null, existingBalance: acceptExisting?.toString() ?? null }, chainId, block: blockNumber.toString(), migration, owner, newToken, launchTx: launch.txHash, launchBlock: launch.block.toString(), portal: launch.portal, launchedToken: launch.token, launchQuote: launch.quote, poolId: launch.poolId, hook: launch.hook, amount: plan.amount.toString(), rateWad: plan.rateWad.toString(), outstanding: plan.outstanding.toString(), lateTotal: plan.lateTotal.toString(), lateReserve: plan.lateReserve.toString(), lateRateWad: plan.lateRateWad.toString(), roundingDust: plan.roundingDust.toString(), approveData, depositData, safeNonce: safeNonce.toString(), approveSafeTxHash, depositSafeTxHash, verifiedDepositSafeTxHash: verifiedSafeTxHash }, null, 2)}\n`,
    );
  }
  console.log(`\nPLAN OK: ${checks.length} of ${checks.length} checks passed.`);
  return 0;
}

main()
  .then(
    (code) => code,
    (error) => {
      if (error instanceof PlanRefused || error instanceof ModulesRefused || error instanceof TxFileRefused || error instanceof FeeRefused) {
        console.error(`REFUSED: ${safeMessage(error)}`);
        return 2;
      }
      if (error instanceof SimulationMismatch || error instanceof ForkFailed) {
        console.error(`MISMATCH: ${safeMessage(error)}`);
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
