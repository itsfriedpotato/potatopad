/**
 * AA3: holds check-launch to the real Portal 9 line. On arc-anvil's fork of Arc: real KAIRO, the Portal 9 line from the pinned bytecode,
 * a real 2-of-2 Safe, and the runbook's own steps: bundle-sell's batch (5, 6), the fee (7; the plan's feeBps, 250 here, the 2.5% example), the approval, then the launch (8) and the planner
 * (9), the last two from the exact bytes check-launch passed. The correct plan passes. Each refusal comes from its own mutated transaction.
 * The sale's size is written into the fork, as forge's `deal` does, because real holders can't all be made to deposit.
 * M1.10: the launch carries safeTxGas, 1.2x its gas measured through the Safe here (R9-09); the approval is exactly the spend (R9-10);
 * the deadline window is at most an hour (R9-18).
 */
import { feeOf } from "../src/fee.js";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encodeFunctionData, getAddress, keccak256, parseAbi, type Address, type Hex } from "viem";
import { PORTAL_LAUNCH, type LaunchParams } from "../src/check-launch-lib.js";
import { openingBuyCurve } from "../src/launch-curve.js";
import { assert, FEE_WALLET, KAIRO, mineLaunch, startRig, endRig, STRANGER, ERC20, SAFE_ABI } from "./arc-rig.js";
import { PORTAL, TEAM, USDC } from "./portal9-line.js";

const tmp = mkdtempSync(join(tmpdir(), "check-launch-"));
let cases = 0;
const pass = (name: string) => console.log(`  ok ${String(++cases).padStart(2)}. ${name}`);
const DEPOSITOR = getAddress("0x000000000000000000000000000000000000d3b0");
const DEPOSIT = 416n * 10n ** 24n; // PRD section 4's 50% row
const NAME = "Kairo Reborn";
const SYMBOL = "KAIRO2";
const CONTROL = parseAbi(["function setLaunchFee(uint256)"]);
const PERMIT = parseAbi(["function launchWithPermit((string name,string symbol,bytes32 tokenSalt,bytes32 hookSalt,bytes32 partsSalt,uint16 buyTaxBps,uint16 sellTaxBps,uint16[4] alloc,address quote,(uint8 mode,address wallet,(address wallet,uint16 bps)[] split,bytes32 provider,uint256 subject) payout,address[] snipeList,uint256 openingBuyQuote,address openingBuyRecipient,uint256 minTokensOut,(uint16 lockBps,uint32 firstUnlockAfter,uint32 interval,uint16 count) devLock,uint256 maxSeedQuote,bytes32 expectedTermsHash,uint256 deadline,uint256 maxLaunchFee) p,(address signer,uint256 nonce,bytes signature) d) returns (address)"]);
const MARGIN = 50;

async function main() {
  const r = await startRig();
  const { client, tool, balance, portal, firstSafe: safe } = r;
  await r.dealKairo(DEPOSITOR, DEPOSIT);
  await r.raw("anvil_setBalance", [DEPOSITOR, "0x3635C9ADC5DEA00000"]);
  const { mig, deployTx } = await r.newOpenMigration(safe, 1n, DEPOSITOR);
  await r.passWindow();

  let fileNo = 0;
  const planObject = (o: Record<string, unknown> = {}) => ({ name: NAME, symbol: SYMBOL, payoutWallet: TEAM, feeBps: 250, feeWallet: FEE_WALLET, feeTx: `0x${"cd".repeat(32)}`, migration: mig, migrationDeployTx: deployTx, safe, portal, saleTx: `0x${"ab".repeat(32)}`, slippageMarginBps: MARGIN, alloc: [10_000, 0, 0, 0], maxSeedQuoteRaw: "1000000", maxLaunchFeeRaw: "2000000", deadlineWindowSeconds: "3600", snipeList: [], allowedModules: r.allowedModules, ...o });
  const write = (o: unknown) => {
    const path = join(tmp, `f${fileNo++}.json`);
    writeFileSync(path, typeof o === "string" ? o : JSON.stringify(o, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
    return path;
  };
  const check = (txObject: unknown, planO: Record<string, unknown>, extra: string[] = []) => tool("check-launch", ["--tx", write(txObject), "--plan", write(planObject(planO)), ...extra]);
  // R9-09: refusal cases carry a plausible safeTxGas (they're refused before the simulation); passing cases carry their own measurement.
  let GAS = 12_000_000n;
  const flat = (data: Hex, o: Record<string, unknown> = {}) => ({ to: portal, value: "0", data, operation: 0, safeTxGas: GAS.toString(), ...o });
  const measured = async (data: Hex) => (await r.safeTxGasFor(safe, { to: portal, value: 0n, data, operation: 0, safeTxGas: 0n, baseGas: 0n, gasPrice: 0n, gasToken: "0x0000000000000000000000000000000000000000", refundReceiver: "0x0000000000000000000000000000000000000000" })).safeTxGas;

  // ---- before the sale: the launch would be for good, and the planner would refuse it
  const early = await mineLaunch(r, safe, { name: NAME, symbol: SYMBOL });
  const blank = encodeFunctionData({ abi: PORTAL_LAUNCH, functionName: "launch", args: [{ name: NAME, symbol: SYMBOL, tokenSalt: early.tokenSalt, hookSalt: early.hookSalt, partsSalt: early.partsSalt, buyTaxBps: 100, sellTaxBps: 100, alloc: [10_000, 0, 0, 0], quote: USDC, payout: { mode: 0, wallet: TEAM, split: [], provider: `0x${"0".repeat(64)}`, subject: 0n }, snipeList: [], openingBuyQuote: 1n, openingBuyRecipient: safe, minTokensOut: 1n, devLock: { lockBps: 0, firstUnlockAfter: 0, interval: 0, count: 0 }, maxSeedQuote: early.seed, expectedTermsHash: early.terms, deadline: (await client.getBlock()).timestamp + 3600n, maxLaunchFee: 0n }] });
  const refused = (res: ReturnType<typeof tool>, code: string, what: string) => {
    assert(res.status === 2 && res.stderr.includes(code), `${what}: exit ${res.status}, wanted 2 and ${code}. ${res.stderr.slice(0, 600)}${res.stdout.slice(0, 400)}`);
    pass(`${what}: ${code}`);
  };
  refused(check(flat(blank), {}), "WRONG_PHASE", "the launch before the withdrawal");

  // ---- steps 5 and 6: bundle-sell's own batch, through the real Safe
  const bundleJson = join(tmp, "bundle.json");
  const bundled = tool("bundle-sell", ["--migration", mig, "--safe", safe, "--portal", portal, "--migration-deploy-tx", deployTx, "--json", bundleJson]);
  assert(bundled.status === 0, `bundle-sell: exit ${bundled.status}, ${bundled.stderr}`);
  const batch = JSON.parse(readFileSync(bundleJson, "utf8"));
  const ZERO = "0x0000000000000000000000000000000000000000" as Address;
  const sale = await r.safeCall(safe, { to: batch.multiSend, value: 0n, data: batch.data, operation: 1, safeTxGas: BigInt(batch.safeTxGas), baseGas: 0n, gasPrice: 0n, gasToken: ZERO, refundReceiver: ZERO });
  assert(sale.status === "success", "the bundled sale reverted");
  const proceeds = await balance(USDC, safe);
  assert(proceeds === BigInt(batch.expectedOut), "the bundled sale paid other than its math");
  console.log(`  the bundled sale paid ${proceeds} raw USDC for ${DEPOSIT} raw KAIRO, in ${sale.transactionHash}`);
  const planBase: Record<string, unknown> = { saleTx: sale.transactionHash };

  // ---- the correct launch, against whatever the Safe holds at this moment
  const minted = new Set<string>();
  const seedOf = async () => (await client.readContract({ address: portal, abi: PORTAL, functionName: "previewTerms", args: [USDC, 100, 100, [10_000, 0, 0, 0]] }))[1];
  type Over = Partial<Omit<LaunchParams, "payout" | "devLock">> & { payout?: Partial<LaunchParams["payout"]>; devLock?: LaunchParams["devLock"] };
  const build = async (over: Over = {}, wantQuoteFirst?: boolean) => {
    const name = over.name ?? NAME;
    const symbol = over.symbol ?? SYMBOL;
    const mined = await mineLaunch(r, safe, { name, symbol, wantQuoteFirst, skip: minted });
    const seed = await seedOf();
    const [terms, , , fee, price] = await client.readContract({ address: portal, abi: PORTAL, functionName: "previewTerms", args: [USDC, 100, 100, [10_000, 0, 0, 0]] });
    const held = await balance(USDC, safe);
    const buy = over.openingBuyQuote ?? held - seed - fee;
    const curve = openingBuyCurve({ token: mined.token, quote: USDC, priceUsd: price, decimals: 6, seed, openingBuy: buy, buyTaxBps: 100 });
    const params: LaunchParams = {
      name,
      symbol,
      tokenSalt: mined.tokenSalt,
      hookSalt: over.hookSalt ?? mined.hookSalt,
      partsSalt: mined.partsSalt,
      buyTaxBps: over.buyTaxBps ?? 100,
      sellTaxBps: over.sellTaxBps ?? 100,
      alloc: over.alloc ?? [10_000, 0, 0, 0],
      quote: over.quote ?? USDC,
      payout: { mode: 0, wallet: TEAM, split: [], provider: `0x${"0".repeat(64)}`, subject: 0n, ...over.payout },
      snipeList: over.snipeList ?? [],
      openingBuyQuote: buy,
      openingBuyRecipient: over.openingBuyRecipient ?? safe,
      minTokensOut: over.minTokensOut ?? (curve.tokensOut * BigInt(10_000 - MARGIN) + 9_999n) / 10_000n,
      devLock: over.devLock ?? { lockBps: 0, firstUnlockAfter: 0, interval: 0, count: 0 },
      maxSeedQuote: over.maxSeedQuote ?? seed,
      expectedTermsHash: over.expectedTermsHash ?? terms,
      deadline: over.deadline ?? (await client.getBlock()).timestamp + 3600n,
      maxLaunchFee: over.maxLaunchFee ?? fee,
    };
    return { params, data: encodeFunctionData({ abi: PORTAL_LAUNCH, functionName: "launch", args: [params] }), token: mined.token, curve };
  };

  // ---- step 7 not done yet: the launch would sweep the depositors' fee into the buy
  const noFee = await build();
  const allowAll = encodeFunctionData({ abi: ERC20, functionName: "approve", args: [portal, proceeds] });
  await r.safeExec(safe, USDC, allowAll, "approve");
  refused(check(flat(noFee.data), { ...planBase, feeTx: null }), "FEE_NOT_PAID", "step 7's fee not sent, so the buy would include it");

  // ---- step 7, and the exact approval
  const fee25 = feeOf(proceeds, 250n);
  planBase.feeTx = (await r.safeExec(safe, USDC, encodeFunctionData({ abi: ERC20, functionName: "transfer", args: [FEE_WALLET, fee25] }), "the fee")).transactionHash;
  assert((await balance(USDC, FEE_WALLET)) === fee25, "the fee wallet");
  const net = await balance(USDC, safe);
  await r.safeExec(safe, USDC, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [portal, net] }), "the exact approval");

  // ---- passes, in both orientations and both file forms
  const jsonOut = join(tmp, "ok.json");
  const passes = await build({}, true);
  GAS = await measured(passes.data);
  const ok1 = check(flat(passes.data), planBase, ["--json", jsonOut]);
  assert(ok1.status === 0, `the correct launch should pass: exit ${ok1.status}, ${ok1.stderr}${ok1.stdout}`);
  assert(!ok1.stdout.includes("NOT PINNED") && ok1.stdout.includes("Pinned (PRD v1.9 DD2)") && ok1.stdout.includes("modules (DD3)"), "DD2/DD3: the pins and the module set are printed, and nothing says unpinned");
  assert(ok1.stdout.includes("WHAT YOU ARE SIGNING"), "no summary");
  const out = JSON.parse(readFileSync(jsonOut, "utf8"));
  assert(out.curveTokensOut === out.simulatedTokensOut, "the curve and the fork disagree");
  pass(`the correct launch, quote as currency0, 2 of 2 owners: passes. Curve ${out.curveTokensOut} = fork ${out.simulatedTokensOut}, to the raw unit`);
  const other = await build({}, false);
  const ok2 = check(flat(other.data, { safeTxGas: (await measured(other.data)).toString() }), planBase);
  assert(ok2.status === 0, `the other orientation should pass: exit ${ok2.status}, ${ok2.stderr}`);
  pass("the correct launch, quote as currency1: passes, the curve matches the fork");
  const builderForm = (data: Hex, o: Record<string, unknown> = {}, top: Record<string, unknown> = {}) => ({ version: "1.0", chainId: "5042", createdAt: 1, meta: { name: "launch", createdFromSafeAddress: safe }, transactions: [{ to: portal, value: "0", data, contractMethod: null, contractInputsValues: null, ...o }], ...top });
  refused(check(builderForm(passes.data), planBase), "SAFE_TX_GAS", "a transaction-builder export without --safe-tx-gas: it can't carry one (R9-09)");
  const ok3 = check(builderForm(passes.data), planBase, ["--safe-tx-gas", GAS.toString()]);
  assert(ok3.status === 0, `the transaction-builder form should pass: exit ${ok3.status}, ${ok3.stderr}`);
  const nonce = await client.readContract({ address: safe, abi: SAFE_ABI, functionName: "nonce" });
  const expectedHash = await client.readContract({ address: safe, abi: SAFE_ABI, functionName: "getTransactionHash", args: [portal, 0n, passes.data, 0, GAS, 0n, 0n, ZERO, ZERO, nonce] });
  assert(ok3.stdout.includes(expectedHash), "the printed safeTxHash isn't the Safe's own");
  assert(ok1.stdout.includes(expectedHash), "the flat file's printed safeTxHash isn't the Safe's own, with its safeTxGas");
  pass(`a transaction-builder export of the same bytes with --safe-tx-gas ${GAS}: passes, and the printed safeTxHash is the Safe's own for that safeTxGas, in both forms`);
  refused(check(flat(passes.data, { safeTxGas: "0" }), planBase), "SAFE_TX_GAS", "safeTxGas 0, which leaves a reverted signed launch replayable (R9-09)");
  refused(check(flat(passes.data, { safeTxGas: (GAS / 2n).toString() }), planBase), "SAFE_TX_GAS", "safeTxGas under 1.1x this signer's own measurement (R9-09)");
  refused(check(flat(passes.data, { safeTxGas: (16_777_216n - 399_999n).toString() }), planBase), "SAFE_TX_GAS", "safeTxGas that doesn't fit Arc's cap with the Safe's headroom (R9-09)");
  assert(ok1.stdout.includes("ExecutionFailure receipt means"), "the re-sign rule isn't printed");
  pass("the summary says an ExecutionFailure receipt means re-sign");

  // ---- each rule, one mutated transaction
  const base = passes;
  const expectRefused = async (over: Over, code: string, what: string, planO: Record<string, unknown> = {}, wrap: (d: Hex) => unknown = (d) => flat(d)) => refused(check(wrap((await build(over, true)).data), { ...planBase, ...planO }), code, what);
  refused(check(flat(base.data, { to: USDC }), planBase), "PORTAL_NOT_PINNED", "to isn't the pinned Portal (DD2)");
  const canonicalMultiSend = "0x9641d764fc13c8B624c04430C7356C1C7C8102e2";
  refused(check(flat(base.data, { to: canonicalMultiSend, operation: 1 }), planBase), "PORTAL_NOT_PINNED", "to is a MultiSend, not the pinned Portal (DD2)");
  const permit = encodeFunctionData({ abi: PERMIT, functionName: "launchWithPermit", args: [base.params, { signer: safe, nonce: 0n, signature: "0x" }] });
  refused(check(flat(permit), planBase), "LAUNCH_WITH_PERMIT", "launchWithPermit");
  refused(check(flat(allowAll), planBase), "NOT_LAUNCH", "another function on the Portal");
  refused(check(flat(`${base.data}00` as Hex), planBase), "NON_CANONICAL_CALLDATA", "trailing bytes after the launch");
  refused(check(flat(base.data, { operation: 1 }), planBase), "DELEGATECALL", "operation DELEGATECALL");
  refused(check(flat(base.data, { value: "1" }), planBase), "NONZERO_VALUE", "native value, which is USDC on Arc");
  refused(check(flat(base.data, { gasPrice: "1", refundReceiver: STRANGER }), planBase), "REFUND_FIELDS", "a gas refund paid from the Safe");
  refused(check(flat(base.data, { nonce: String(nonce + 1n) }), planBase), "STALE_NONCE", "a nonce that isn't next");
  await expectRefused({ quote: KAIRO }, "QUOTE_NOT_USDC", "a quote that isn't USDC");
  await expectRefused({ openingBuyQuote: net - (await seedOf()) - 1n }, "USDC_LEFT_OVER", "an opening buy one raw unit short");
  await expectRefused({ openingBuyQuote: net }, "OVERSPEND", "an opening buy of more than the Safe can pay");
  await expectRefused({ openingBuyRecipient: STRANGER }, "RECIPIENT_NOT_SAFE", "openingBuyRecipient isn't the Safe");
  await expectRefused({ devLock: { lockBps: 2_000, firstUnlockAfter: 86_400, interval: 0, count: 1 } }, "DEV_LOCK", "a dev lock");
  await expectRefused({ minTokensOut: 1n }, "MIN_OUT_TOO_LOW", "minTokensOut of 1");
  const barely = (base.curve.tokensOut * BigInt(10_000 - MARGIN) + 9_999n) / 10_000n - 1n;
  await expectRefused({ minTokensOut: barely }, "MIN_OUT_TOO_LOW", "minTokensOut one raw unit under the margin");
  await expectRefused({ minTokensOut: base.curve.tokensOut + 1n }, "MIN_OUT_ABOVE_CURVE", "minTokensOut above the curve");
  await expectRefused({ buyTaxBps: 200 }, "TAXES_NOT_RUNBOOK", "buy tax 2%");
  await expectRefused({ sellTaxBps: 500 }, "TAXES_NOT_RUNBOOK", "sell tax 5%");
  await expectRefused({ alloc: [7_000, 0, 3_000, 0] }, "DIVIDENDS_LANE_NOT_ZERO", "a dividends lane");
  await expectRefused({ alloc: [0, 10_000, 0, 0] }, "ALLOC_NOT_PLAN", "another split of the lanes");
  await expectRefused({ payout: { wallet: STRANGER } }, "PAYOUT_NOT_TEAM", "payout to a stranger's wallet");
  await expectRefused({ payout: { mode: 1, wallet: ZERO, split: [{ wallet: TEAM, bps: 5_000 }, { wallet: STRANGER, bps: 5_000 }] } }, "PAYOUT_NOT_TEAM", "a split payout");
  await expectRefused({ name: "Kairo Rebörn" }, "NAME_NOT_PLAN", "a look-alike name");
  await expectRefused({ symbol: "KAIRO2​" }, "SYMBOL_NOT_PLAN", "a symbol with a hidden character");
  await expectRefused({ symbol: "USDC" }, "SYMBOL_FLAGGED", "an admitted quote's symbol in the plan (R9-14: refused before the Portal's own check)", { symbol: "USDC" });
  await expectRefused({ symbol: "kairo" }, "SYMBOL_FLAGGED", "a plan symbol that reads as the old token's (R9-14)", { symbol: "kairo" });
  await expectRefused({ expectedTermsHash: keccak256("0x01") }, "TERMS_HASH", "a terms hash from other terms");
  await expectRefused({ maxSeedQuote: 2_000_000n }, "SEED_BOUND", "maxSeedQuote above the plan's bound");
  await expectRefused({ maxLaunchFee: 3_000_000n }, "FEE_BOUND", "maxLaunchFee above the plan's bound");
  const headTime = (await client.getBlock()).timestamp;
  await expectRefused({ deadline: headTime }, "DEADLINE_PAST", "a deadline at the read block");
  await expectRefused({ deadline: headTime + 86_401n }, "DEADLINE_TOO_FAR", "a deadline past the plan's window");
  await expectRefused({ snipeList: [STRANGER] }, "SNIPE_LIST", "a snipe list the plan doesn't list");
  refused(check(flat((await build({ snipeList: [STRANGER] }, true)).data), { ...planBase, snipeList: [] }), "SNIPE_LIST", "a snipe entry, with the plan's list empty");
  const sniped = await build({ snipeList: [STRANGER] }, true);
  const listed = check(flat(sniped.data, { safeTxGas: (await measured(sniped.data)).toString() }), { ...planBase, snipeList: [STRANGER] });
  assert(listed.status === 0, `a snipe list the plan lists should pass: exit ${listed.status}, ${listed.stderr}`);
  pass("a snipe list the plan lists: passes");

  // ---- the plan's own statements
  refused(check(flat(base.data), { ...planBase, payoutWallet: STRANGER }), "PAYOUT_NOT_TEAM", "a plan naming another team wallet");
  refused(check(flat(base.data), { ...planBase, name: "Other" }), "NAME_NOT_PLAN", "a plan naming another name");
  refused(check(flat(base.data), { ...planBase, saleTx: deployTx }), "SALE_TX", "a sale hash that isn't the sale");
  refused(check(flat(base.data), { ...planBase, slippageMarginBps: 101 }), "PLAN_FILE", "a margin above the hard limit");
  refused(check(flat(base.data), { ...planBase, safe: STRANGER }), "MIGRATION", "a plan naming another Safe");

  // ---- the file itself
  refused(check(builderForm(base.data, {}, { chainId: "1" }), planBase), "TX_FILE", "a builder file for another chain");
  refused(check(builderForm(base.data, {}, { meta: { createdFromSafeAddress: STRANGER } }), planBase), "TX_FILE", "a builder file for another Safe");
  refused(check({ ...builderForm(base.data), transactions: [{ to: USDC, value: "0", data: allowAll }, { to: portal, value: "0", data: base.data }] }, planBase), "TX_FILE", "a builder file with two transactions");
  refused(check(builderForm(base.data, { contractMethod: { name: "transfer" }, contractInputsValues: { to: STRANGER } }), planBase), "TX_FILE", "a builder file whose contractMethod could override its data");
  refused(check(flat(base.data, { hidden: "x" }), planBase), "TX_FILE", "a field this tool doesn't know");

  // ---- the state it reads
  let id = (await r.raw("evm_snapshot", [])) as Hex;
  await r.safeExec(safe, USDC, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [portal, net - 1n] }), "a short approval");
  refused(check(flat(base.data), planBase), "ALLOWANCE_SHORT", "an approval one raw unit short");
  await r.raw("evm_revert", [id]);
  id = (await r.raw("evm_snapshot", [])) as Hex;
  await r.safeExec(safe, USDC, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [portal, net + 1n] }), "a long approval");
  refused(check(flat(base.data), planBase), "ALLOWANCE_NOT_SPEND", "an approval one raw unit above the spend (R9-10)");
  await r.raw("evm_revert", [id]);

  id = (await r.raw("evm_snapshot", [])) as Hex;
  await r.fundUsdc(safe, 1n);
  refused(check(flat(base.data), planBase), "USDC_LEFT_OVER", "a stranger's dust in the Safe");
  const dust = check(flat(base.data), planBase, ["--ack-usdc-left", "1"]);
  assert(dust.status === 0 && dust.stdout.includes("STATED BY HAND: --ack-usdc-left 1"), `stated dust should pass: exit ${dust.status}, ${dust.stderr}`);
  pass("the same dust, stated exactly: passes, and the simulation holds it to that");
  await r.raw("evm_revert", [id]);

  id = (await r.raw("evm_snapshot", [])) as Hex;
  await r.fundUsdc(safe, 100_000_000n);
  await r.safeExec(safe, USDC, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [portal, net + 100_000_000n] }), "approve");
  const swept = await build({}, true);
  refused(check(flat(swept.data), planBase), "USDC_NOT_FROM_SALE", "other money in the Safe, swept into the buy");
  await r.raw("evm_revert", [id]);

  // ---- a nonzero launch fee: never proven before this
  id = (await r.raw("evm_snapshot", [])) as Hex;
  await r.safeExec(safe, r.lineControl, encodeFunctionData({ abi: CONTROL, functionName: "setLaunchFee", args: [1_000_000n] }), "set a fee");
  refused(check(flat(base.data), planBase), "OVERSPEND", "the fee rose after building: the old buy can't be paid");
  const withFee = await build({}, true);
  assert(withFee.params.maxLaunchFee === 1_000_000n && withFee.params.openingBuyQuote === net - withFee.params.maxSeedQuote - 1_000_000n, "the fee case's buy");
  const feeOk = check(flat(withFee.data, { safeTxGas: (await measured(withFee.data)).toString() }), planBase);
  assert(feeOk.status === 0, `a launch with a nonzero fee should pass: exit ${feeOk.status}, ${feeOk.stderr}`);
  pass("a real nonzero launch fee, rebuilt: passes, and all of it adds up on the fork");
  const lowBound = check(flat(withFee.data, { safeTxGas: (await measured(withFee.data)).toString() }), { ...planBase, maxLaunchFeeRaw: "999999" });
  assert(lowBound.status === 2 && lowBound.stderr.includes("FEE_BOUND"), `FEE_BOUND: ${lowBound.status} ${lowBound.stderr}`);
  pass("the same fee, above what the plan states: FEE_BOUND");
  const drifted = await build({ expectedTermsHash: base.params.expectedTermsHash }, true);
  refused(check(flat(drifted.data), planBase), "TERMS_HASH", "terms drift: the fee changed under an old terms hash");
  await r.raw("evm_revert", [id]);

  // ---- the simulation's own refusals, from transactions that pass every static rule
  refused2(check(flat((await build({ hookSalt: keccak256("0x02") }, true)).data), planBase), "SIM_REVERTED", "a hook salt that isn't mined: the launch reverts on the fork", 3);

  // ---- step 8 and 9: the exact bytes, then the planner
  const landed = await r.safeCall(safe, { to: portal, value: 0n, data: base.data, operation: 0, safeTxGas: GAS, baseGas: 0n, gasPrice: 0n, gasToken: ZERO, refundReceiver: ZERO });
  assert(landed.status === "success", "the checked launch reverted through the real Safe");
  console.log(`  the launch used ${landed.gasUsed} gas through the real Safe with safeTxGas ${GAS}: ${(Number((landed.gasUsed * 10_000n) / 16_777_216n) / 100).toFixed(2)}% of Arc's cap`);
  const held = await balance(base.token, safe);
  assert(BigInt(out.simulatedTokensOut) === held, `the Safe holds ${held}, and the check said ${out.simulatedTokensOut}`);
  assert((await balance(USDC, safe)) === 0n, "the Safe should hold no USDC");
  const plan = tool("plan-step10", ["--migration", mig, "--new-token", base.token, "--new-tokens-held", held.toString(), "--safe", safe, "--portal", portal, "--migration-deploy-tx", deployTx, "--sale-tx", sale.transactionHash, "--launch-tx", landed.transactionHash]);
  assert(plan.status === 0 && plan.stdout.includes("PLAN OK"), `the planner should accept this launch: exit ${plan.status}, ${plan.stderr}`);
  pass(`the checked bytes through the real Safe: ${held} tokens, 0 USDC left, what the check printed. plan-step10 says PLAN OK on the bundled sale and this launch`);
  console.log(`\nprove:check-launch: ${cases} of ${cases} passed.`);
  function refused2(res: ReturnType<typeof tool>, code: string, what: string, exit: number) {
    assert(res.status === exit && res.stderr.includes(code), `${what}: exit ${res.status}, wanted ${exit} and ${code}. ${res.stderr.slice(0, 600)}`);
    pass(`${what}: ${code}`);
  }
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  })
  .finally(() => endRig(() => rmSync(tmp, { recursive: true, force: true })));
