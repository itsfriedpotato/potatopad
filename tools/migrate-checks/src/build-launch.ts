/**
 * R9-03: builds runbook step 8's launch.json, the way rehearse:live builds it, so nobody hand-encodes the largest transaction in the
 * flow. Read-only: every send goes to a local fork. Two halves, because the salts depend only on the launcher (the Safe), the name, the
 * symbol, the quote and the taxes, and the amounts only exist once the sale and the fee have run:
 *
 *   1. Ahead of time (as soon as the name and symbol are known; before the sale for the dry run). Mines unused salts and writes them
 *      to a file the operator keeps:
 *        ARC_RPC_URL=... npx tsx src/build-launch.ts --mine-salts --plan plan.json --out salts.json [--block N] [--cross-check-miner] [--ack-old-symbol]
 *
 *   2. At step 8, after step 7's fee has executed. Reads the live balances, builds the launch from the salts, measures it through the
 *      Safe's real execTransaction on a fork (after the exact approval, simulated there first when it hasn't run yet), and writes:
 *        ARC_RPC_URL=... npx tsx src/build-launch.ts --plan plan.json --salts salts.json --out launch.json \
 *            [--approve-json approve.json] [--builder-json launch.builder.json] [--nonce N] [--block N] \
 *            [--ack-usdc-left <raw>] [--ack-usdc-vs-sale=<signed raw>] [--ack-sale-below-withdrawn <raw>]
 *      launch.json is the flat Safe transaction check-launch --tx reads: to, data, nonce and safeTxGas, about 1.2x the gas measured
 *      (R9-09). --builder-json is the same call as a transaction-builder export for the Safe app, which can't carry safeTxGas: the app's
 *      advanced parameters must then say exactly the safeTxGas printed, and check-launch --tx takes it as --safe-tx-gas. --approve-json
 *      is USDC.approve(the Portal, exactly the spend), for check-launch --approve (R9-10), when the allowance isn't that already.
 *      --nonce builds for a later nonce: the dry run of step 8 on a fork before the sale (R9-05).
 *
 * The plan must be the full one (R9-05): name, symbol, payoutWallet and feeWallet, with the fee wallet's checks against the payout
 * wallet and Z1's refusal of the Safe as payout wallet. R9-14: a symbol with any checkSymbol flag is refused. --ack-old-symbol, in
 * both modes, states R9-05's fallback (the old token's exact name() and symbol(), read live): it waives LOOKS_LIKE_OLD only, and is
 * refused on any other plan (OLD_SYMBOL_ACK_MISMATCH). check-launch --approve and --tx take the same flag.
 * Every signer still runs check-launch --approve and --tx on the files: this tool builds, it doesn't vouch.
 *
 * Exit codes: 0 built; 1 bad input or RPC failure; 2 refused, with a named reason; 3 the simulation disagreed.
 */
import { spawnSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createPublicClient, formatUnits, getAddress, http, parseAbi, type Address, type Hex, type PublicClient } from "viem";
import { approveData, approveSpend, checkLaunchSymbol, checkLaunchTerms, LaunchRefused, LaunchSimFailed, parsePlan } from "./check-launch-lib.js";
import { checkAnnouncedFee, FeeRefused, feeLine, feePercent, parseUsdcOutAck } from "./fee.js";
import { ARC_HOOK_FACTORY, BuildRefused, flatTxJson, launchData, launchParamsFrom, mineLaunchSalts, minTokensOutFor, parseSalts, RUNBOOK_TAX_BPS, saltsJson, saltsMismatch, type SaltInputs, type SaltReads } from "./build-launch-lib.js";
import { execThroughSafe, ForkFailed, measureThroughSafe, startFork, stopFork } from "./fork-sim.js";
import { openingBuyCurve } from "./launch-curve.js";
import { readFeeSettled, readSale, readSymbolContext, USDC } from "./launch-reads.js";
import { safeMessage, withRetry } from "./lib.js";
import { ARC_PORTAL, migrationProblem, portalPinProblem } from "./migration-checks.js";
import { LAUNCHED_TOPIC } from "./own-launch.js";
import { ModulesRefused, requireStatedModules } from "./safe-modules.js";
import { ARC_TX_GAS_CAP, plainCall, readSafeTxHash, SAFE_ABI, safeExecutionOutcome, safeTxGasFromMeasured, SafeTxGasRefused, TxFileRefused, txBuilderJson } from "./safe-tx.js";
import { PlanRefused } from "./step10-plan.js";

const MAX_HEAD_AGE_SECONDS = 60n;
const MAX_BLOCKS_BEHIND = 120n;
const PHASE_WITHDRAWN = 2;
const PORTAL = parseAbi([
  "function previewTerms(address,uint16,uint16,uint16[4]) view returns (bytes32 hash, uint256 seedAmountNow, uint16 treasuryBps, uint256 launchFee, uint256 priceUsed)",
  "function predictToken(address,bytes32,string,string) view returns (address)",
  "function predictEscrow(address,bytes32) view returns (address)",
  "function hookInitCodeHash(address,bytes32,address,uint16,uint16) view returns (bytes32)",
  "function quoteRegistry() view returns (address)",
]);
const REGISTRY = parseAbi(["function decimals(address) view returns (uint8)"]);
const MIGRATION = parseAbi(["function phase() view returns (uint8)", "function portal() view returns (address)", "function quoteToken() view returns (address)", "function sourcePool() view returns (address)", "function oldToken() view returns (address)", "function withdrawnAmount() view returns (uint256)", "function totalDeposited() view returns (uint256)"]);
const ERC20 = parseAbi(["function balanceOf(address) view returns (uint256)", "function allowance(address,address) view returns (uint256)"]);
const MINER = resolve(dirname(fileURLToPath(import.meta.url)), "../../mine-hook-salt");

/** The reads mining needs, at one block. */
function saltReads(client: PublicClient, portal: Address, block: bigint): SaltReads {
  const pr = <T>(functionName: string, args: readonly unknown[]) => withRetry(() => client.readContract({ address: portal, abi: PORTAL, functionName: functionName as never, args: args as never, blockNumber: block }) as Promise<T>);
  return {
    predictToken: (launcher, tokenSalt, name, symbol) => pr<Address>("predictToken", [launcher, tokenSalt, name, symbol]),
    predictEscrow: (launcher, partsSalt) => pr<Address>("predictEscrow", [launcher, partsSalt]),
    hookInitCodeHash: (launcher, partsSalt, quote, buy, sell) => pr<Hex>("hookInitCodeHash", [launcher, partsSalt, quote, buy, sell]),
    hasCode: async (address) => {
      const code = await withRetry(() => client.getCode({ address, blockNumber: block }));
      return code !== undefined && code !== "0x";
    },
  };
}

/** tools/mine-hook-salt against the Portal's init-code hash. It runs forge on contracts-portal9, so it needs that build (its submodules). */
function mineHookSaltTool(initCodeHash: Hex): Hex {
  const r = spawnSync("python3", [MINER, "--hook-factory", ARC_HOOK_FACTORY, "--init-code-hash", initCodeHash, "--json"], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`tools/mine-hook-salt failed (exit ${r.status}): ${(r.stderr || r.stdout).trim().split("\n").slice(-3).join(" | ")}`);
  const out = JSON.parse(r.stdout.trim().split("\n").pop()!);
  return (out.hookSalt as string).toLowerCase() as Hex;
}

const share = (g: bigint) => `${(Number((g * 10_000n) / ARC_TX_GAS_CAP) / 100).toFixed(2)}% of Arc's ${ARC_TX_GAS_CAP} cap`;

async function main(): Promise<number> {
  // Before parsing, so that a refused run can't leave an older file behind.
  for (const flag of ["--out", "--approve-json", "--builder-json"]) {
    process.argv.forEach((arg, i) => {
      const path = arg === flag ? process.argv[i + 1] : arg.startsWith(`${flag}=`) ? arg.slice(flag.length + 1) : undefined;
      if (path) rmSync(path, { force: true });
    });
  }
  const { values } = parseArgs({ options: { "mine-salts": { type: "boolean" }, "cross-check-miner": { type: "boolean" }, "ack-old-symbol": { type: "boolean" }, plan: { type: "string" }, salts: { type: "string" }, out: { type: "string" }, "approve-json": { type: "string" }, "builder-json": { type: "string" }, nonce: { type: "string" }, block: { type: "string" }, "ack-usdc-left": { type: "string" }, "ack-usdc-vs-sale": { type: "string" }, "ack-sale-below-withdrawn": { type: "string" }, "announced-fee-bps": { type: "string" }, "ack-usdc-out": { type: "string", multiple: true } } });
  const url = process.env.ARC_RPC_URL;
  if (!url) throw new Error("ARC_RPC_URL is not set, so nothing was built");
  if (!values.plan || !values.out) throw new Error("--plan and --out are required");
  for (const name of ["block", "nonce", "ack-usdc-left", "ack-sale-below-withdrawn"] as const) if (values[name] !== undefined && !/^\d+$/.test(values[name]!)) throw new Error(`--${name} must be digits only`);
  if (values["ack-usdc-vs-sale"] !== undefined && !/^-?\d+$/.test(values["ack-usdc-vs-sale"])) throw new Error("--ack-usdc-vs-sale must be a whole number of raw USDC: money in the Safe beyond the sale. A negative difference (money gone) is refused whatever is stated (M1.11 tools audit round 2, M-1)");
  const plan = parsePlan(readFileSync(values.plan, "utf8"));
  // Tools audit round 1, M-2 (the build only: salts can be mined before anything is announced) and M-1, as check-launch.
  if (!values["mine-salts"]) checkAnnouncedFee(plan.feeBps, values["announced-fee-bps"]);
  const statedOut = (values["ack-usdc-out"] ?? []).map(parseUsdcOutAck);
  if (statedOut.length > 0 && (values["mine-salts"] || plan.feeBps !== 0n)) throw new FeeRefused("FEE_WAIVED_USDC_OUT", "--ack-usdc-out states USDC that left the Safe under a waived fee (feeBps 0), at step 8 or 9 only. A paid fee is read from feeTx");
  for (const o of statedOut) console.log(`STATED BY HAND: --ack-usdc-out ${o.transactionHash}:${o.amount}: that USDC left the Safe after the sale, and the Safe must hold the whole sale again. Be sure of it.`);

  const client = createPublicClient({ transport: http(url, { retryCount: 0, timeout: 60_000 }) }) as PublicClient;
  const chainId = await withRetry(() => client.getChainId());
  if (chainId !== 5042) throw new Error(`chain id ${chainId} is not Arc mainnet 5042`);
  const head = await withRetry(() => client.getBlock());
  const headAge = BigInt(Math.floor(Date.now() / 1000)) - head.timestamp;
  if (headAge > MAX_HEAD_AGE_SECONDS) throw new LaunchRefused("MIGRATION", `STALE_HEAD: the endpoint's head is ${headAge} seconds old, so this isn't the current block`);
  const block = values.block === undefined ? head.number : BigInt(values.block);
  if (block > head.number) throw new Error(`block ${block} is beyond the head ${head.number}`);
  if (head.number - block > MAX_BLOCKS_BEHIND) throw new LaunchRefused("MIGRATION", `STALE_READ: block ${block} is ${head.number - block} behind the head, and the limit is ${MAX_BLOCKS_BEHIND}`);
  const readBlock = block === head.number ? head : await withRetry(() => client.getBlock({ blockNumber: block }));
  const pinned = portalPinProblem(plan.portal, ARC_PORTAL);
  if (pinned) throw new LaunchRefused("PORTAL_NOT_PINNED", `the plan's Portal ${plan.portal}: ${pinned}`);

  const problem = await migrationProblem({ client, chainId, block, migration: plan.migration, deployTx: plan.migrationDeployTx, safe: plan.safe, portal: plan.portal });
  if (problem) throw new LaunchRefused("MIGRATION", problem);
  const m = <T>(functionName: string) => withRetry(() => client.readContract({ address: plan.migration, abi: MIGRATION, functionName: functionName as never, blockNumber: block }) as Promise<T>);
  const [phase, migrationPortal, quoteToken, sourcePool, oldToken, withdrawn, deposited] = await Promise.all([m<number>("phase"), m<Address>("portal"), m<Address>("quoteToken"), m<Address>("sourcePool"), m<Address>("oldToken"), m<bigint>("withdrawnAmount"), m<bigint>("totalDeposited")]);
  if (getAddress(quoteToken) !== USDC) throw new LaunchRefused("MIGRATION", `the migration's quote token is ${quoteToken}, not USDC`);
  if (getAddress(migrationPortal) !== ARC_PORTAL) throw new LaunchRefused("NOT_PORTAL", `the migration's Portal is ${migrationPortal}, not ${ARC_PORTAL}`);
  // R9-14, before any salt is mined for it.
  const { oldSymbolStated } = checkLaunchSymbol(plan.symbol, { ...(await readSymbolContext(client, oldToken, USDC, block)), name: plan.name, ackOldSymbol: values["ack-old-symbol"] });
  if (oldSymbolStated) console.log(`STATED BY HAND: --ack-old-symbol. The owner's R9-05 fallback: the new token launches under the old token's own name ${JSON.stringify(plan.name)} and symbol ${JSON.stringify(plan.symbol)}, so holders see two tokens that read alike. Only LOOKS_LIKE_OLD was waived. An open question for M.`);
  const inputs: SaltInputs = { chainId, portal: ARC_PORTAL, hookFactory: ARC_HOOK_FACTORY, launcher: plan.safe, name: plan.name, symbol: plan.symbol, quote: USDC, buyTaxBps: RUNBOOK_TAX_BPS, sellTaxBps: RUNBOOK_TAX_BPS };
  const reads = saltReads(client, ARC_PORTAL, block);

  // ---- 1. the salts, ahead of time
  if (values["mine-salts"]) {
    if (values.salts) throw new Error("--mine-salts writes the salts file to --out; --salts is for the build");
    const s = await mineLaunchSalts(reads, inputs, values["cross-check-miner"] ? { hookSalt: mineHookSaltTool } : {});
    writeFileSync(values.out, saltsJson(s));
    console.log(`BUILD-LAUNCH, SALTS, chain ${chainId}, block ${block}. For launcher ${s.launcher} (the Safe), name ${JSON.stringify(s.name)}, symbol ${JSON.stringify(s.symbol)}, quote USDC, taxes ${s.buyTaxBps}/${s.sellTaxBps}:`);
    console.log(`  tokenSalt ${s.tokenSalt}: the token will be ${s.token} (no code at this block)`);
    console.log(`  partsSalt ${s.partsSalt}: the escrow will be ${s.escrow} (no code at this block)`);
    console.log(`  hookSalt  ${s.hookSalt}: the hook will be ${s.hook}, low 14 bits 0x28EC, for the Portal's hookInitCodeHash ${s.initCodeHash}`);
    console.log(values["cross-check-miner"] ? `  tools/mine-hook-salt gave the same hookSalt.` : `  Cross-check the hook salt, where contracts-portal9 builds: tools/mine-hook-salt --hook-factory ${ARC_HOOK_FACTORY} --init-code-hash ${s.initCodeHash} --json`);
    console.log(`\nSALTS WRITTEN to ${values.out}. Keep it with the plan. A change of name, symbol, launcher, quote or taxes needs new salts.`);
    return 0;
  }

  // ---- 2. the launch, at step 8
  if (!values.salts) throw new Error("--salts is required (mine them first with --mine-salts)");
  if (phase !== PHASE_WITHDRAWN) throw new LaunchRefused("WRONG_PHASE", `the migration is in phase ${phase}. The launch comes after the withdrawal and the sale, in Withdrawn (${PHASE_WITHDRAWN})`);
  const salts = parseSalts(readFileSync(values.salts, "utf8"));
  const mismatch = saltsMismatch(salts, inputs);
  if (mismatch) throw new BuildRefused("SALTS_MISMATCH", `the salts weren't mined for this launch: ${mismatch}. Mine them again with --mine-salts`);
  // The same addresses, still empty, at the read block.
  const [token, escrow, initCodeHash] = await Promise.all([reads.predictToken(plan.safe, salts.tokenSalt, plan.name, plan.symbol), reads.predictEscrow(plan.safe, salts.partsSalt), reads.hookInitCodeHash(plan.safe, salts.partsSalt, USDC, RUNBOOK_TAX_BPS, RUNBOOK_TAX_BPS)]);
  if (getAddress(token) !== salts.token || getAddress(escrow) !== salts.escrow || initCodeHash.toLowerCase() !== salts.initCodeHash) throw new BuildRefused("SALTS_MISMATCH", `the Portal now predicts token ${token}, escrow ${escrow} and init-code hash ${initCodeHash}, and the salts file says ${salts.token}, ${salts.escrow} and ${salts.initCodeHash}`);
  for (const [what, address] of [["token", salts.token], ["escrow", salts.escrow], ["hook", salts.hook]] as const) if (await reads.hasCode(address)) throw new BuildRefused("SALTS_USED", `the ${what} ${address} already has code: these salts are used. Mine new ones`);

  const safeRead = async <T>(functionName: "getThreshold" | "nonce") => (await withRetry(() => client.readContract({ address: plan.safe, abi: SAFE_ABI, functionName, blockNumber: block }))) as T;
  if ((await safeRead<bigint>("getThreshold").catch(() => 0n)) === 0n) throw new LaunchRefused("NOT_A_SAFE", `${plan.safe} doesn't answer getThreshold, so it isn't a Safe`);
  await requireStatedModules(client, plan.safe, plan.allowedModules, block);
  const safeNonce = await safeRead<bigint>("nonce");
  const ackSold = values["ack-sale-below-withdrawn"] === undefined ? undefined : BigInt(values["ack-sale-below-withdrawn"]);
  const usdcLeft = values["ack-usdc-left"] === undefined ? undefined : BigInt(values["ack-usdc-left"]);
  const usdcVsSale = values["ack-usdc-vs-sale"] === undefined ? undefined : BigInt(values["ack-usdc-vs-sale"]);
  const sale = await readSale(client, plan, block, { sourcePool, oldToken, quoteToken, withdrawn, deposited, ackSold });
  // HH1: a paid fee from step 7's receipt; a waived one, no USDC out of the Safe since the sale.
  await readFeeSettled(client, plan, block, sale, statedOut);

  const [terms, safeUsdc, allowance, registry] = await Promise.all([
    withRetry(() => client.readContract({ address: ARC_PORTAL, abi: PORTAL, functionName: "previewTerms", args: [USDC, RUNBOOK_TAX_BPS, RUNBOOK_TAX_BPS, plan.alloc as unknown as readonly [number, number, number, number]], blockNumber: block })),
    withRetry(() => client.readContract({ address: USDC, abi: ERC20, functionName: "balanceOf", args: [plan.safe], blockNumber: block })),
    withRetry(() => client.readContract({ address: USDC, abi: ERC20, functionName: "allowance", args: [plan.safe, ARC_PORTAL], blockNumber: block })),
    withRetry(() => client.readContract({ address: ARC_PORTAL, abi: PORTAL, functionName: "quoteRegistry", blockNumber: block })),
  ]);
  const [termsHash, seed, , launchFee, priceUsed] = terms;
  const decimals = await withRetry(() => client.readContract({ address: registry, abi: REGISTRY, functionName: "decimals", args: [USDC], blockNumber: block }));
  const { spend } = approveSpend({ safeUsdc, usdcLeft, saleProceeds: sale.proceeds, usdcVsSale, feeBps: plan.feeBps });
  const openingBuy = spend - seed - launchFee;
  const curve = openingBuyCurve({ token: salts.token, quote: USDC, priceUsd: priceUsed, decimals, seed, openingBuy, buyTaxBps: RUNBOOK_TAX_BPS });
  const params = launchParamsFrom({ salts, plan, openingBuy, minTokensOut: minTokensOutFor(curve.tokensOut, plan.slippageMarginBps), seed, launchFee, termsHash, deadline: readBlock.timestamp + plan.deadlineWindowSeconds });
  // check-launch's own term rules, against these reads, with the approval as it will be: exactly the spend.
  checkLaunchTerms(params, plan, { safe: plan.safe, priceUsd: priceUsed, safeUsdc, allowance: spend, seed, launchFee, termsHash, isQuoteSymbol: false, blockTimestamp: readBlock.timestamp, saleProceeds: sale.proceeds, curveTokensOut: curve.tokensOut, curveUnfilled: curve.unfilled }, { usdcLeft, usdcVsSale });
  const data = launchData(params);

  // ---- nonces: the approval first, when it hasn't run, then the launch
  const approveNeeded = allowance !== spend;
  const naturalNonce = safeNonce + (approveNeeded ? 1n : 0n);
  const launchNonce = values.nonce === undefined ? naturalNonce : BigInt(values.nonce);
  if (launchNonce < naturalNonce) throw new Error(`--nonce ${launchNonce} is below the launch's next nonce ${naturalNonce}${approveNeeded ? " (the approval comes first)" : ""}`);

  // ---- R9-09: measure on a fork, through the Safe's real execTransaction, after the exact approval
  const fork = await startFork(url, block, chainId);
  if (approveNeeded) {
    const approved = await execThroughSafe(fork.rpc, fork.client, plan.safe, plainCall(USDC, approveData(ARC_PORTAL, spend), 0));
    if (safeExecutionOutcome(approved.receipt, plan.safe) !== "success") throw new LaunchSimFailed("SIM_REVERTED", "the approval didn't execute on the fork");
  }
  const call = plainCall(ARC_PORTAL, data, 0);
  const measured = await measureThroughSafe(fork.rpc, fork.client, plan.safe, call);
  if (measured.outcome !== "success") throw new LaunchSimFailed("SIM_REVERTED", `the launch reverted on the fork, through the Safe's real execTransaction (gas used ${measured.gasUsed})`);
  const safeTxGas = safeTxGasFromMeasured(measured.gasUsed);
  const run = await execThroughSafe(fork.rpc, fork.client, plan.safe, { ...call, safeTxGas });
  if (safeExecutionOutcome(run.receipt, plan.safe) !== "success") throw new LaunchSimFailed("SIM_SAFE_FAILED", `with safeTxGas ${safeTxGas} the launch didn't succeed on the fork (gas used ${run.receipt.gasUsed})`);
  const launched = run.receipt.logs.filter((l) => getAddress(l.address) === ARC_PORTAL && l.topics[0] === LAUNCHED_TOPIC);
  const [held, usdcAfter] = await Promise.all([fork.client.readContract({ address: salts.token, abi: ERC20, functionName: "balanceOf", args: [plan.safe] }), fork.client.readContract({ address: USDC, abi: ERC20, functionName: "balanceOf", args: [plan.safe] })]);
  if (launched.length !== 1 || held !== curve.tokensOut || usdcAfter !== safeUsdc - spend) throw new LaunchSimFailed("SIM_HOLDINGS", `on the fork: ${launched.length} launches, the Safe holds ${held} of ${salts.token} (the curve says ${curve.tokensOut}) and ${usdcAfter} raw USDC (expected ${safeUsdc - spend})`);

  // ---- the files
  writeFileSync(values.out, flatTxJson({ to: ARC_PORTAL, data, nonce: launchNonce, safeTxGas }));
  if (values["builder-json"]) writeFileSync(values["builder-json"], txBuilderJson({ chainId, safe: plan.safe, name: `Argus Migrate step 8: launch ${plan.symbol}`, description: `safeTxGas must be ${safeTxGas} (advanced parameters). Nonce ${launchNonce}.`, legs: [{ to: ARC_PORTAL, data }], createdAt: Date.now() }));
  const approveTx = plainCall(USDC, approveData(ARC_PORTAL, spend), 0);
  if (approveNeeded && values["approve-json"]) writeFileSync(values["approve-json"], flatTxJson({ to: USDC, data: approveTx.data, nonce: safeNonce, safeTxGas: 0n }));
  const launchHash = await readSafeTxHash(client, plan.safe, { ...call, safeTxGas }, launchNonce, block);
  const approveHash = approveNeeded ? await readSafeTxHash(client, plan.safe, approveTx, safeNonce, block) : null;

  const usd = (raw: bigint) => `${formatUnits(raw, 6)} USDC (${raw} raw)`;
  console.log(`BUILD-LAUNCH, chain ${chainId}, block ${block}${block === head.number ? " (head)" : ` (${head.number - block} blocks behind the head ${head.number})`}.`);
  console.log(feeLine(plan));
  console.log(`  The sale paid ${usd(sale.proceeds)}; ${plan.feeBps === 0n ? "the fee is waived, so there was no step 7 and no USDC left the Safe since the sale" : `the ${feePercent(plan.feeBps)} fee left in ${plan.feeTx}`}. The Safe holds ${usd(safeUsdc)}${usdcLeft === undefined ? "" : `, ${usdcLeft} raw of it stated to stay`}.`);
  console.log(`  The launch spends ${usd(spend)}: opening buy ${usd(openingBuy)}, seed ${usd(seed)}, launch fee ${usd(launchFee)}.`);
  console.log(`  ${JSON.stringify(plan.name)} / ${JSON.stringify(plan.symbol)} at ${salts.token}; payout and creator of record ${plan.payoutWallet}; taxes 100/100; alloc [${plan.alloc.join(", ")}]; snipe list ${plan.snipeList.length === 0 ? "empty" : plan.snipeList.join(", ")}.`);
  console.log(`  The curve pays ${curve.tokensOut}; minTokensOut ${params.minTokensOut} (the plan's ${plan.slippageMarginBps} bps, rounded up). Deadline ${params.deadline}, ${plan.deadlineWindowSeconds} s after this block. Terms hash ${termsHash}.`);
  console.log(`\nMEASURED on a local fork at block ${block}, through the Safe's real execTransaction${approveNeeded ? ", after the exact approval" : ""}:`);
  console.log(`  the launch used ${measured.gasUsed} gas with safeTxGas 0 (${share(measured.gasUsed)}). safeTxGas ${safeTxGas} = ceil(1.2x). With it the launch used ${run.receipt.gasUsed} gas and succeeded, and the Safe holds the curve's ${held} new tokens.`);
  console.log(`\nWRITTEN, nothing sent:`);
  if (approveNeeded) console.log(`  ${values["approve-json"] ?? "(no --approve-json)"}: USDC.approve(${ARC_PORTAL}, ${spend}), nonce ${safeNonce}, safeTxGas 0. safeTxHash ${approveHash}. Check it with check-launch --approve; it executes first, alone.`);
  else console.log(`  The Portal's allowance is already exactly ${spend}: no approval is needed.`);
  console.log(`  ${values.out}: the launch, nonce ${launchNonce}, safeTxGas ${safeTxGas}. safeTxHash ${launchHash}. Check it with check-launch --tx once the approval has executed.`);
  if (values["builder-json"]) console.log(`  ${values["builder-json"]}: the same call for the Safe app's transaction builder. Set safeTxGas ${safeTxGas} in its advanced parameters, and check it with check-launch --tx ${values["builder-json"]} --safe-tx-gas ${safeTxGas}.`);
  console.log(`  Once executed: an ExecutionFailure receipt means the launch failed inside and used the nonce. Re-run build-launch and re-sign.`);
  if (values.nonce !== undefined) console.log(`  BUILT FOR NONCE ${launchNonce} (--nonce), not the Safe's next: a dry run's file.`);
  console.log(`\nBUILD-LAUNCH OK.`);
  return 0;
}

main()
  .then(
    (code) => code,
    (error) => {
      if (error instanceof LaunchRefused || error instanceof BuildRefused || error instanceof ModulesRefused || error instanceof TxFileRefused || error instanceof PlanRefused || error instanceof SafeTxGasRefused || error instanceof FeeRefused) {
        console.error(`REFUSED: ${safeMessage(error)}`);
        return 2;
      }
      if (error instanceof LaunchSimFailed || error instanceof ForkFailed) {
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

