/**
 * R9-03, R9-05, R9-09, R9-10, R9-14: build-launch on the LIVE Portal 9 line, the way the runbook uses it. On arc-anvil's fork of Arc
 * (scripts/arc-rig.ts): real KAIRO and its pool, Arc's real USDC, the live Portal and the REAL owner Safe executing through its own
 * execTransaction. The salts are mined before the sale; step 7 runs on a plan with no name, symbol or payout wallet; build-launch then
 * writes launch.json, the approval and the transaction-builder export from the live balances; check-launch --approve and --tx pass on
 * them; and the launch executes with build-launch's measured safeTxGas. Its gas and its share of Arc's cap are printed.
 */
import { feeOf } from "../src/fee.js";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeFunctionData, encodeFunctionData, getAddress, parseAbi, type Address, type Hex } from "viem";
import { PORTAL_LAUNCH } from "../src/check-launch-lib.js";
import { ARC_TX_GAS_CAP, MAX_SAFE_TX_GAS, safeExecutionOutcome, type SafeCall } from "../src/safe-tx.js";
import { assert, endRig, ERC20, FEE_WALLET, KAIRO, SAFE_ABI, startRig, STRANGER } from "./arc-rig.js";
import { TEAM, USDC } from "./portal9-line.js";

const tmp = mkdtempSync(join(tmpdir(), "prove-build-launch-"));
const DEPOSITOR = getAddress("0x000000000000000000000000000000000000d3b0");
const DEPOSIT = 416n * 10n ** 24n; // PRD section 4's 50% row
const ZERO = "0x0000000000000000000000000000000000000000" as Address;
let cases = 0;
const pass = (name: string) => console.log(`  ok ${String(++cases).padStart(2)}. ${name}`);

async function main() {
  const r = await startRig();
  const { client, tool, balance, portal, firstSafe: safe } = r;
  await r.dealKairo(DEPOSITOR, DEPOSIT);
  await r.raw("anvil_setBalance", [DEPOSITOR, "0x3635C9ADC5DEA00000"]);
  const { mig, deployTx } = await r.newOpenMigration(safe, 1n, DEPOSITOR);
  let n = 0;
  const write = (o: unknown) => {
    const p = join(tmp, `f${n++}.json`);
    writeFileSync(p, typeof o === "string" ? o : JSON.stringify(o, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
    return p;
  };
  // The dry run's placeholders (R9-05): a name, ticker and payout wallet the real ones replace.
  const plan: Record<string, unknown> = { name: "Placeholder Reborn", symbol: "PLCHLD", payoutWallet: TEAM, feeBps: 250, feeWallet: FEE_WALLET, migration: mig, migrationDeployTx: deployTx, safe, portal, saleTx: `0x${"0".repeat(64)}`, slippageMarginBps: 50, alloc: [10_000, 0, 0, 0], maxSeedQuoteRaw: "1000000", maxLaunchFeeRaw: "2000000", deadlineWindowSeconds: "3600", snipeList: [], allowedModules: r.allowedModules };
  const ok = (res: ReturnType<typeof tool>, line: RegExp, what: string) => {
    assert(res.status === 0 && line.test(res.stdout), `${what}: exit ${res.status}. ${res.stderr.slice(0, 900)} ${res.stdout.slice(-900)}`);
    pass(what);
    return res;
  };
  const refused = (res: ReturnType<typeof tool>, code: string, what: string) => {
    assert(res.status === 2 && res.stderr.includes(code), `${what}: exit ${res.status}, wanted 2 and ${code}. ${res.stderr.slice(0, 600)} ${res.stdout.slice(-300)}`);
    pass(`${what}: ${code}`);
  };

  // ---- before the sale: the salts, from the Safe, name, symbol, quote and taxes alone (R9-03)
  const salts = join(tmp, "salts.json");
  const mined = ok(tool("build-launch", ["--mine-salts", "--plan", write(plan), "--out", salts]), /SALTS WRITTEN/, "build-launch --mine-salts, while deposits are still open");
  const s = JSON.parse(readFileSync(salts, "utf8"));
  assert(mined.stdout.includes(s.hookSalt) && (BigInt(s.hook) & 0x3fffn) === 0x28ecn, "the hook salt's address must carry 0x28EC");
  refused(tool("build-launch", ["--mine-salts", "--plan", write({ ...plan, symbol: "kairo" }), "--out", join(tmp, "x.json")]), "SYMBOL_FLAGGED", "a symbol that reads as the old token's (R9-14)");
  refused(tool("build-launch", ["--mine-salts", "--plan", write({ ...plan, symbol: "USDC​" }), "--out", join(tmp, "x.json")]), "SYMBOL_FLAGGED", "a quote's symbol with a zero-width space (R9-14)");
  // R9-05's fallback under R9-14: KAIRO's own name and ticker pass only when stated, and the statement fits only them.
  const NAMES = parseAbi(["function name() view returns (string)", "function symbol() view returns (string)"]);
  const [oldName, oldSymbol] = await Promise.all([client.readContract({ address: KAIRO, abi: NAMES, functionName: "name" }), client.readContract({ address: KAIRO, abi: NAMES, functionName: "symbol" })]);
  const fallback = { ...plan, name: oldName, symbol: oldSymbol };
  refused(tool("build-launch", ["--mine-salts", "--plan", write(fallback), "--out", join(tmp, "x.json")]), "SYMBOL_FLAGGED", `KAIRO's own ${JSON.stringify(oldName)} / ${JSON.stringify(oldSymbol)}, unstated`);
  ok(tool("build-launch", ["--mine-salts", "--plan", write(fallback), "--out", join(tmp, "fallback-salts.json"), "--ack-old-symbol"]), /STATED BY HAND: --ack-old-symbol[\s\S]*SALTS WRITTEN/, "KAIRO's own name and ticker with --ack-old-symbol: mined, and the statement printed (R9-05 fallback)");
  refused(tool("build-launch", ["--mine-salts", "--plan", write(plan), "--out", join(tmp, "x.json"), "--ack-old-symbol"]), "OLD_SYMBOL_ACK_MISMATCH", "--ack-old-symbol on a plan that isn't the old token's name and ticker");
  refused(tool("build-launch", ["--mine-salts", "--plan", write({ ...fallback, symbol: `${oldSymbol}\u200b` }), "--out", join(tmp, "x.json"), "--ack-old-symbol"]), "OLD_SYMBOL_ACK_MISMATCH", "--ack-old-symbol on the old ticker with a zero-width space");
  // R10-17: mining needs only the Safe, the name, the symbol (with the quote and taxes fixed), so a plan without the payout wallet mines.
  // The payout wallet's own refusals (R9-05 missing, the fee wallet, Z1 the Safe) belong to the build and to check-launch: the unit
  // tests in src/check-launch-lib.test.ts and src/build-launch-lib.test.ts hold them.
  ok(tool("build-launch", ["--mine-salts", "--plan", write({ ...plan, payoutWallet: undefined }), "--out", join(tmp, "nopayout-salts.json")]), /SALTS WRITTEN/, "build-launch --mine-salts on a plan without the payout wallet (R10-17: not needed to mine)");

  // ---- steps 5 and 6: bundle-sell's batch, through the real Safe
  await r.passWindow();
  const bundleJson = join(tmp, "bundle.json");
  const bundled = tool("bundle-sell", ["--migration", mig, "--safe", safe, "--portal", portal, "--migration-deploy-tx", deployTx, "--json", bundleJson]);
  assert(bundled.status === 0, `bundle-sell: exit ${bundled.status}, ${bundled.stderr.slice(0, 600)}`);
  const batch = JSON.parse(readFileSync(bundleJson, "utf8"));
  const call = (to: Address, data: Hex, operation = 0, safeTxGas = 0n): SafeCall => ({ to, value: 0n, data, operation, safeTxGas, baseGas: 0n, gasPrice: 0n, gasToken: ZERO, refundReceiver: ZERO });
  const sale = await r.safeCall(safe, call(batch.multiSend, batch.data, 1, BigInt(batch.safeTxGas)));
  assert(sale.status === "success", "the bundled sale reverted");
  plan.saleTx = sale.transactionHash;
  const proceeds = await balance(USDC, safe);

  // ---- HH1 (PRD v2.1), feeBps 0: no step 7. build-launch, the approval and the launch straight after the sale, spending all of it,
  // and plan-step10 says PLAN OK. On a fork snapshot that's undone, so the paid path below runs from the same sale.
  {
    const waivedSnap = (await r.raw("evm_snapshot", [])) as Hex;
    const waived: Record<string, unknown> = { ...plan, feeBps: 0 };
    delete waived.feeWallet;
    refused(tool("check-launch", ["--fee-expected", "--plan", write(waived)]), "FEE_IS_ZERO", "HH1: --fee-expected on a waived plan (there is no step 7)");
    refused(tool("build-launch", ["--plan", write({ ...waived, feeWallet: FEE_WALLET }), "--salts", salts, "--out", join(tmp, "w.json")]), "FEE_FIELDS_AT_ZERO", "HH1: build-launch on a waived plan naming a fee wallet");
    const wLaunch = join(tmp, "w-launch.json");
    const wApprove = join(tmp, "w-approve.json");
    const wBuilt = ok(tool("build-launch", ["--plan", write(waived), "--salts", salts, "--out", wLaunch, "--approve-json", wApprove]), /BUILD-LAUNCH OK/, "HH1: build-launch on a waived plan, straight after the sale");
    assert(wBuilt.stdout.split("\n").includes("Migration fee: none (0 bps), so there is no step 7"), "build-launch didn't print the waived fee line");
    const wApproveT = JSON.parse(readFileSync(wApprove, "utf8"));
    const wSpend = BigInt(decodeFunctionData({ abi: ERC20, data: wApproveT.data }).args[1] as bigint);
    assert(wSpend === proceeds, `HH1: the waived launch spends ${wSpend}, and the sale paid ${proceeds}: all of it must go in`);
    pass("HH1: the waived launch's approval is exactly every raw unit the sale paid");
    ok(tool("check-launch", ["--approve", wApprove, "--plan", write(waived)]), /CHECK-LAUNCH APPROVE OK/, "HH1: check-launch --approve on the waived approval");
    refused(tool("check-launch", ["--approve", wApprove, "--plan", write(plan)]), "FEE_NOT_PAID", "HH1: the same approval under a 2.5% plan with no fee paid");
    await r.safeExec(safe, USDC, wApproveT.data, "the waived approval");
    ok(tool("check-launch", ["--tx", wLaunch, "--plan", write(waived)]), /CHECK-LAUNCH OK/, "HH1: check-launch --tx on the waived launch");
    const wT = JSON.parse(readFileSync(wLaunch, "utf8"));
    const wLaunched = await r.safeCall(safe, call(portal, wT.data, 0, BigInt(wT.safeTxGas)));
    assert(safeExecutionOutcome(wLaunched, safe) === "success" && (await balance(USDC, safe)) === 0n, "HH1: the waived launch, through the real Safe, leaves no USDC");
    const wHeld = await balance(getAddress(s.token), safe);
    const wPlan = tool("plan-step10", ["--migration", mig, "--new-token", getAddress(s.token), "--new-tokens-held", wHeld.toString(), "--safe", safe, "--portal", portal, "--migration-deploy-tx", deployTx, "--sale-tx", sale.transactionHash, "--launch-tx", wLaunched.transactionHash, "--plan", write(waived)]);
    assert(wPlan.status === 0 && wPlan.stdout.includes("PLAN OK"), `HH1: plan-step10 on the waived launch: exit ${wPlan.status}, ${wPlan.stderr.slice(0, 400)}`);
    pass(`HH1: the waived launch executed with all ${proceeds} raw of the sale, and plan-step10 says PLAN OK`);
    assert((await r.raw("evm_revert", [waivedSnap])) === true, "the fork didn't return from the waived case");
  }

  // ---- step 7 on a plan with no name, symbol or payout wallet (R9-05)
  const { name: _n, symbol: _s, payoutWallet: _p, ...feeOnly } = plan;
  void [_n, _s, _p];
  const feeJson = join(tmp, "fee.json");
  ok(tool("check-launch", ["--fee-expected", "--plan", write(feeOnly), "--json", feeJson]), /NOT CHECKED YET/, "check-launch --fee-expected on a plan with no name, symbol or payout wallet (R9-05)");
  ok(tool("check-launch", ["--step7", feeJson, "--plan", write(feeOnly)]), /CHECK-LAUNCH STEP 7 OK/, "check-launch --step7 on the same plan (R9-05)");
  refused(tool("check-launch", ["--step7", feeJson, "--plan", write({ ...feeOnly, feeWallet: undefined })]), "FEE_WALLET", "step 7 without the fee wallet (O3 stays required)");
  const feeT = JSON.parse(readFileSync(feeJson, "utf8"));
  plan.feeTx = (await r.safeExec(safe, USDC, feeT.data, "the fee")).transactionHash;
  assert((await balance(USDC, FEE_WALLET)) === feeOf(proceeds, 250n), "the fee wallet");

  // ---- step 8: build-launch from the live balances
  const launchJson = join(tmp, "launch.json");
  const approveJson = join(tmp, "approve.json");
  const builderJson = join(tmp, "launch.builder.json");
  refused(tool("build-launch", ["--plan", write({ ...plan, name: "Another Name" }), "--salts", salts, "--out", launchJson]), "SALTS_MISMATCH", "salts mined for another name");
  refused(tool("build-launch", ["--plan", write({ ...plan, feeTx: undefined }), "--salts", salts, "--out", launchJson]), "FEE_NOT_PAID", "build-launch before step 7's fee is recorded");
  const built = ok(tool("build-launch", ["--plan", write(plan), "--salts", salts, "--out", launchJson, "--approve-json", approveJson, "--builder-json", builderJson]), /BUILD-LAUNCH OK/, "build-launch writes launch.json, the approval and the builder export");
  const launchT = JSON.parse(readFileSync(launchJson, "utf8"));
  const approveT = JSON.parse(readFileSync(approveJson, "utf8"));
  const safeTxGas = BigInt(launchT.safeTxGas);
  const measured = BigInt(/the launch used (\d+) gas with safeTxGas 0/.exec(built.stdout)![1]);
  assert(safeTxGas === (measured * 12_000n + 9_999n) / 10_000n && safeTxGas <= MAX_SAFE_TX_GAS, `safeTxGas ${safeTxGas} isn't ceil(1.2 x ${measured}) within the cap`);
  const nonce = await client.readContract({ address: safe, abi: SAFE_ABI, functionName: "nonce" });
  assert(BigInt(approveT.nonce) === nonce && BigInt(launchT.nonce) === nonce + 1n, "the approval comes first, at the Safe's next nonce, and the launch after it");
  const params = decodeFunctionData({ abi: PORTAL_LAUNCH, data: launchT.data }).args[0];
  assert(params.payout.wallet === TEAM && params.openingBuyRecipient === safe && params.name === plan.name && params.symbol === plan.symbol && params.tokenSalt === s.tokenSalt && params.hookSalt === s.hookSalt, "the launch's terms");
  assert(params.deadline - (await client.getBlock()).timestamp <= 3_600n, "R9-18: the deadline is within an hour");
  pass(`launch.json carries safeTxGas ${safeTxGas} = ceil(1.2 x ${measured} measured), nonce ${launchT.nonce} after the approval's ${approveT.nonce}, and the plan's terms`);

  // ---- R9-10: the approval, checked, then executed alone
  const approveHash = await client.readContract({ address: safe, abi: SAFE_ABI, functionName: "getTransactionHash", args: [USDC, 0n, approveT.data, 0, 0n, 0n, 0n, ZERO, ZERO, nonce] });
  const approved = ok(tool("check-launch", ["--approve", approveJson, "--plan", write(plan)]), /CHECK-LAUNCH APPROVE OK/, "check-launch --approve on build-launch's approval");
  assert(approved.stdout.includes(approveHash), "the approval's printed safeTxHash isn't the Safe's own");
  pass("the approval's printed safeTxHash is the Safe's getTransactionHash");
  const spend = BigInt(decodeFunctionData({ abi: ERC20, data: approveT.data }).args[1] as bigint);
  refused(tool("check-launch", ["--approve", write({ ...approveT, data: encodeFunctionData({ abi: ERC20, functionName: "approve", args: [portal, spend + 1n] }) }), "--plan", write(plan)]), "APPROVE_WRONG_AMOUNT", "an approval one raw unit above the spend (R9-10)");
  refused(tool("check-launch", ["--approve", write({ ...approveT, data: encodeFunctionData({ abi: ERC20, functionName: "approve", args: [STRANGER, spend] }) }), "--plan", write(plan)]), "APPROVE_WRONG_SPENDER", "an approval to someone other than the Portal (R9-10)");
  refused(tool("check-launch", ["--approve", write({ ...approveT, safeTxGas: "1" }), "--plan", write(plan)]), "SAFE_TX_GAS", "an approval with a safeTxGas (it keeps 0)");
  refused(tool("check-launch", ["--tx", launchJson, "--plan", write(plan)]), "STALE_NONCE", "the launch before its approval has executed");
  await r.safeExec(safe, USDC, approveT.data, "the approval");

  // ---- check-launch --tx passes on build-launch's output, in both forms
  const checked = ok(tool("check-launch", ["--tx", launchJson, "--plan", write(plan)]), /CHECK-LAUNCH OK/, "check-launch --tx passes on build-launch's launch.json");
  const launchHash = await client.readContract({ address: safe, abi: SAFE_ABI, functionName: "getTransactionHash", args: [portal, 0n, launchT.data, 0, safeTxGas, 0n, 0n, ZERO, ZERO, nonce + 1n] });
  assert(checked.stdout.includes(launchHash) && built.stdout.includes(launchHash), "the launch's printed safeTxHash, from build-launch and check-launch, isn't the Safe's own with its safeTxGas");
  pass("build-launch and check-launch print the same safeTxHash, the Safe's own for that safeTxGas and nonce");
  ok(tool("check-launch", ["--tx", builderJson, "--safe-tx-gas", safeTxGas.toString(), "--plan", write(plan)]), /CHECK-LAUNCH OK/, "check-launch --tx passes on the builder export with --safe-tx-gas");
  refused(tool("check-launch", ["--tx", builderJson, "--plan", write(plan)]), "SAFE_TX_GAS", "the builder export without --safe-tx-gas (R9-09)");

  // ---- the launch, as signed
  const launched = await r.safeCall(safe, call(portal, launchT.data, 0, safeTxGas));
  assert(safeExecutionOutcome(launched, safe) === "success", `the launch through the real Safe: ${safeExecutionOutcome(launched, safe)}`);
  const token = getAddress(s.token);
  const held = await balance(token, safe);
  assert(held > 0n && (await balance(USDC, safe)) === 0n, "the Safe holds the dev buy and no USDC");
  const plan10 = tool("plan-step10", ["--migration", mig, "--new-token", token, "--new-tokens-held", held.toString(), "--safe", safe, "--portal", portal, "--migration-deploy-tx", deployTx, "--sale-tx", sale.transactionHash, "--launch-tx", launched.transactionHash]);
  assert(plan10.status === 0 && plan10.stdout.includes("PLAN OK"), `plan-step10 on the launch: exit ${plan10.status}, ${plan10.stderr.slice(0, 400)}`);
  pass(`the launch executed through the real Safe with safeTxGas ${safeTxGas}: ${held} new tokens to the Safe, 0 USDC left, and plan-step10 says PLAN OK`);
  console.log(`\n  the launch (a ${proceeds} raw USDC sale's opening buy) used ${launched.gasUsed} gas through the real Safe: ${(Number((launched.gasUsed * 10_000n) / ARC_TX_GAS_CAP) / 100).toFixed(2)}% of Arc's ${ARC_TX_GAS_CAP} cap. Measured with safeTxGas 0: ${measured}.`);
  console.log(`\nprove:build-launch: ${cases} of ${cases} passed.`);
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  })
  .finally(() => endRig(() => rmSync(tmp, { recursive: true, force: true })));
