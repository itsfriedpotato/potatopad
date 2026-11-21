/**
 * The audit findings on check-launch and bundle-sell, each as a case on the real rig. Run before the fixes, these fail. Run after, they pass.
 * Each case starts from a snapshot and records its own result, so one failure doesn't hide the next.
 *
 * M1.10 R9-09: the sale batch and the launch are signed with safeTxGas, ceil(1.2x) the gas measured on the fork, so a failure inside
 * uses the nonce (ExecutionFailure: re-sign). bundle-sell prints its own; the launch's is measured here, as build-launch does.
 * R9-04: bundle-sell has no --recent-reference-blocks any more.
 */
import { stubCheckpointAtSale } from "./checkpoint-stub.js";
import { feeOf } from "../src/fee.js";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encodeFunctionData, getAddress, parseAbi, concatHex, type Address, type Hex } from "viem";
import { bundleCall, bundleLegs } from "../src/bundle-sell-lib.js";
import { PORTAL_LAUNCH } from "../src/check-launch-lib.js";
import { openingBuyCurve } from "../src/launch-curve.js";
import { encodeMultiSend, safeExecutionOutcome, safeTxGasFromMeasured, type SafeCall } from "../src/safe-tx.js";
import { assert, ERC20, FEE_WALLET, HOLDER, KAIRO, mineLaunch, ROUTER, ROUTER_ABI, SAFE_ABI, startRig, endRig, STRANGER, WHALE } from "./arc-rig.js";
import { PORTAL, TEAM, USDC } from "./portal9-line.js";

const tmp = mkdtempSync(join(tmpdir(), "audit-fixes-"));
const DEPOSITOR = getAddress("0x000000000000000000000000000000000000d3b0");
const FULL = 416n * 10n ** 24n;
const ZERO = "0x0000000000000000000000000000000000000000" as Address;
const results: Array<[string, boolean, string]> = [];
const MULTI_SEND = parseAbi(["function multiSend(bytes transactions) payable"]);

async function main() {
  const r = await startRig();
  const { client, tool, balance, portal, firstSafe: safe } = r;
  const realSigners = async () => {
    const [all, threshold] = await Promise.all([client.readContract({ address: safe, abi: SAFE_ABI, functionName: "getOwners" }), client.readContract({ address: safe, abi: SAFE_ABI, functionName: "getThreshold" })]);
    const sorted = [...all].map((o) => getAddress(o)).sort((x, y) => (BigInt(x) < BigInt(y) ? -1 : 1)).slice(0, Number(threshold));
    for (const o of sorted) await r.raw("anvil_setBalance", [o, "0x3635C9ADC5DEA00000"]);
    return sorted;
  };
  let n = 0;
  const write = (o: unknown) => {
    const p = join(tmp, `f${n++}.json`);
    writeFileSync(p, JSON.stringify(o, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
    return p;
  };
  const plain = (to: Address, data: Hex, operation = 0): SafeCall => ({ to, value: 0n, data, operation, safeTxGas: 0n, baseGas: 0n, gasPrice: 0n, gasToken: ZERO, refundReceiver: ZERO });

  /** Steps up to the sale. `batch` is what bundle-sell printed. */
  const openAndBundle = async (deposit: bigint) => {
    await r.dealKairo(DEPOSITOR, deposit);
    await r.raw("anvil_setBalance", [DEPOSITOR, "0x3635C9ADC5DEA00000"]);
    const { mig, deployTx } = await r.newOpenMigration(safe, 1n, DEPOSITOR);
    await r.passWindow();
    const json = join(tmp, `b${n++}.json`);
    const b = tool("bundle-sell", ["--migration", mig, "--safe", safe, "--portal", portal, "--migration-deploy-tx", deployTx, "--json", json]);
    assert(b.status === 0, `bundle-sell: exit ${b.status}, ${b.stderr}`);
    const batch = JSON.parse(readFileSync(json, "utf8"));
    assert(BigInt(batch.safeTxGas) === safeTxGasFromMeasured(BigInt(batch.measuredGas)), "R9-09: the batch's safeTxGas isn't ceil(1.2x) its measured gas");
    return { mig, deployTx, batch, stdout: b.stdout, call: { ...plain(batch.multiSend, batch.data, 1), safeTxGas: BigInt(batch.safeTxGas) } };
  };
  /** Step 7 and the approval, then the launch's calldata for what the Safe holds. */
  const toLaunch = async (a: { mig: Address; deployTx: Hex; saleTx: Hex }, o: { fee?: bigint; thenSend?: bigint; thenReceive?: bigint } = {}) => {
    const proceeds = await balance(USDC, safe);
    const fee = o.fee ?? feeOf(proceeds, 250n);
    const feeTx = (await r.safeExec(safe, USDC, encodeFunctionData({ abi: ERC20, functionName: "transfer", args: [FEE_WALLET, fee] }), "the fee")).transactionHash;
    if (o.thenSend) await r.safeExec(safe, USDC, encodeFunctionData({ abi: ERC20, functionName: "transfer", args: [STRANGER, o.thenSend] }), "money that isn't the fee");
    if (o.thenReceive) await r.fundUsdc(safe, o.thenReceive);
    const net = await balance(USDC, safe);
    await r.safeExec(safe, USDC, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [portal, net] }), "approve");
    const m = await mineLaunch(r, safe, { name: "Kairo Reborn", symbol: "KAIRO2" });
    const [terms, seed, , launchFee, price] = await client.readContract({ address: portal, abi: PORTAL, functionName: "previewTerms", args: [USDC, 100, 100, [10_000, 0, 0, 0]] });
    const buy = net - seed - launchFee;
    const curve = openingBuyCurve({ token: m.token, quote: USDC, priceUsd: price, decimals: 6, seed, openingBuy: buy, buyTaxBps: 100 });
    const data = encodeFunctionData({ abi: PORTAL_LAUNCH, functionName: "launch", args: [{ name: "Kairo Reborn", symbol: "KAIRO2", tokenSalt: m.tokenSalt, hookSalt: m.hookSalt, partsSalt: m.partsSalt, buyTaxBps: 100, sellTaxBps: 100, alloc: [10_000, 0, 0, 0], quote: USDC, payout: { mode: 0, wallet: TEAM, split: [], provider: `0x${"0".repeat(64)}`, subject: 0n }, snipeList: [], openingBuyQuote: buy, openingBuyRecipient: safe, minTokensOut: curve.tokensOut, devLock: { lockBps: 0, firstUnlockAfter: 0, interval: 0, count: 0 }, maxSeedQuote: seed, expectedTermsHash: terms, deadline: (await client.getBlock()).timestamp + 3600n, maxLaunchFee: launchFee }] });
    // R9-09: the launch carries safeTxGas from its own measured gas, on the fork, at this state, as build-launch measures it.
    const probe = (await r.raw("evm_snapshot", [])) as Hex;
    const measured = await r.safeCall(safe, plain(portal, data));
    assert(safeExecutionOutcome(measured, safe) === "success", "the launch didn't succeed when measured");
    await r.raw("evm_revert", [probe]);
    const safeTxGas = safeTxGasFromMeasured(measured.gasUsed);
    const plan = write({ name: "Kairo Reborn", symbol: "KAIRO2", payoutWallet: TEAM, feeBps: 250, feeWallet: FEE_WALLET, feeTx, migration: a.mig, migrationDeployTx: a.deployTx, safe, portal, saleTx: a.saleTx, slippageMarginBps: 50, alloc: [10_000, 0, 0, 0], maxSeedQuoteRaw: "1000000", maxLaunchFeeRaw: "2000000", deadlineWindowSeconds: "3600", snipeList: [], allowedModules: r.allowedModules });
    const flat = { to: portal, value: "0", data, operation: 0, safeTxGas: safeTxGas.toString() };
    return { data, token: m.token, plan, tx: write(flat), flat, safeTxGas, measuredGas: measured.gasUsed, call: { ...plain(portal, data), safeTxGas } };
  };
  const planner = (a: { mig: Address; deployTx: Hex; saleTx: Hex }, token: Address, held: bigint, launchTx: Hex, extra: string[] = []) => tool("plan-step10", ["--migration", a.mig, "--new-token", token, "--new-tokens-held", held.toString(), "--safe", safe, "--portal", portal, "--migration-deploy-tx", a.deployTx, "--sale-tx", a.saleTx, "--launch-tx", launchTx, ...extra]);
  const scenario = async (name: string, body: () => Promise<void>) => {
    if (process.env.ONLY && !name.startsWith(process.env.ONLY)) return;
    const id = (await r.raw("evm_snapshot", [])) as Hex;
    try {
      await body();
      results.push([name, true, ""]);
      console.log(`  ok   ${name}`);
    } catch (error) {
      const why = (error instanceof Error ? error.message : String(error)).split("\n")[0].slice(0, 300);
      results.push([name, false, why]);
      console.log(`  FAIL ${name}: ${why}`);
    }
    await r.raw("evm_revert", [id]);
  };

  await scenario("H-1 a stranger's 1 raw KAIRO to the migration after the read: check-launch passes when it's stated, and the plan follows", async () => {
    const s = await openAndBundle(FULL);
    await r.tx(HOLDER, KAIRO, encodeFunctionData({ abi: ERC20, functionName: "transfer", args: [s.mig, 1n] }), "donation");
    const sale = await r.safeCall(safe, s.call);
    assert(sale.status === "success", "the sale");
    const a = { mig: s.mig, deployTx: s.deployTx, saleTx: sale.transactionHash };
    const l = await toLaunch(a);
    const unstated = tool("check-launch", ["--tx", l.tx, "--plan", l.plan]);
    assert(unstated.status === 2 && unstated.stderr.includes("SALE_TX"), `unstated: ${unstated.status}`);
    const stated = tool("check-launch", ["--tx", l.tx, "--plan", l.plan, "--ack-sale-below-withdrawn", "1"]);
    assert(stated.status === 0, `stated: exit ${stated.status}, ${stated.stderr.slice(0, 200)}`);
    assert(stated.stdout.includes("STATED BY HAND: --ack-sale-below-withdrawn 1"), "the statement isn't printed");
    const launched = await r.safeCall(safe, l.call);
    const plan = planner(a, l.token, await balance(l.token, safe), launched.transactionHash, ["--ack-sale-below-withdrawn", "1"]);
    assert(plan.status === 0, `plan: ${plan.status} ${plan.stderr.slice(0, 200)}`);
  });

  await scenario("L-5 a statement larger than the KAIRO the Safe actually holds is refused, by both tools", async () => {
    const s = await openAndBundle(FULL);
    await r.tx(HOLDER, KAIRO, encodeFunctionData({ abi: ERC20, functionName: "transfer", args: [s.mig, 1n] }), "donation");
    const sale = await r.safeCall(safe, s.call);
    // The unsold unit leaves the Safe in the same block's later state: the statement can't then be true.
    await r.safeExec(safe, KAIRO, encodeFunctionData({ abi: ERC20, functionName: "transfer", args: [STRANGER, 1n] }), "moved");
    const a = { mig: s.mig, deployTx: s.deployTx, saleTx: sale.transactionHash };
    const l = await toLaunch(a);
    const res = tool("check-launch", ["--tx", l.tx, "--plan", l.plan, "--ack-sale-below-withdrawn", "1"]);
    assert(res.status === 0, `one held at the sale's block is true: exit ${res.status}, ${res.stderr.slice(0, 200)}`);
    const big = tool("check-launch", ["--tx", l.tx, "--plan", l.plan, "--ack-sale-below-withdrawn", "2"]);
    assert(big.status === 2 && big.stderr.includes("SALE_TX"), `2 stated: exit ${big.status}, ${big.stderr.slice(0, 200)}`);
    const launched = await r.safeCall(safe, l.call);
    const plan = planner(a, l.token, await balance(l.token, safe), launched.transactionHash, ["--ack-sale-below-withdrawn", "2"]);
    // M1.7 Q2: plan-step10 reads the sale before the Safe's holdings, and a statement of 2 here would leave one unit of the deposits unsold.
    assert(plan.status === 2 && /Z2 SALE_(TX|BELOW_DEPOSITS)/.test(plan.stderr), `plan with 2: exit ${plan.status}`);
  });

  await scenario("M-1 a stranger wraps the signed batch with a same-size swap paying the Safe: only the Safe's own swap is the sale", async () => {
    const s = await openAndBundle(FULL);
    // The signed transaction: both owners have approved its hash, so anyone can execute it.
    const nonce = await client.readContract({ address: safe, abi: SAFE_ABI, functionName: "nonce" });
    const hash = await client.readContract({ address: safe, abi: SAFE_ABI, functionName: "getTransactionHash", args: [s.call.to, 0n, s.call.data, 1, s.call.safeTxGas, 0n, 0n, ZERO, ZERO, nonce] });
    const owners = await realSigners(); // DD2: the real Safe's owners, the threshold's worth, sorted as execTransaction requires
    for (const o of owners) await r.tx(o, safe, encodeFunctionData({ abi: SAFE_ABI, functionName: "approveHash", args: [hash] }), "approve the hash");
    const sigs = concatHex(owners.flatMap((o) => [`0x${o.slice(2).padStart(64, "0")}` as Hex, `0x${"0".repeat(64)}` as Hex, "0x01" as Hex]));
    const exec = encodeFunctionData({ abi: SAFE_ABI, functionName: "execTransaction", args: [s.call.to, 0n, s.call.data, 1, s.call.safeTxGas, 0n, 0n, ZERO, ZERO, sigs] });
    // The stranger's own Safe, holding the same size of KAIRO, runs the batch and then swaps that size to our Safe.
    const theirs = await r.newSafe(undefined, [STRANGER], 1n);
    await r.dealKairo(theirs, FULL);
    const swapToVictim = encodeFunctionData({ abi: ROUTER_ABI, functionName: "exactInputSingle", args: [{ tokenIn: KAIRO, tokenOut: USDC, fee: 10000, recipient: safe, amountIn: FULL, amountOutMinimum: 0n, sqrtPriceLimitX96: 0n }] });
    const legs = [{ to: KAIRO, data: encodeFunctionData({ abi: ERC20, functionName: "approve", args: [ROUTER, FULL] }) }, { to: safe, data: exec }, { to: ROUTER, data: swapToVictim }];
    const wrapped = await r.safeCall(theirs, plain(s.batch.multiSend, encodeFunctionData({ abi: MULTI_SEND, functionName: "multiSend", args: [encodeMultiSend(legs)] }), 1));
    assert(wrapped.status === "success", "the wrap reverted");
    const a = { mig: s.mig, deployTx: s.deployTx, saleTx: wrapped.transactionHash };
    const proceeds = BigInt(s.batch.expectedOut);
    const extra = (await balance(USDC, safe)) - proceeds;
    assert(extra > 0n, "the stranger's swap should have paid the Safe");
    const l = await toLaunch(a, { fee: feeOf(proceeds, 250n) });
    const refused = tool("check-launch", ["--tx", l.tx, "--plan", l.plan]);
    assert(refused.status === 2 && refused.stderr.includes("USDC_NOT_FROM_SALE"), `a stranger's money in the Safe must be seen: exit ${refused.status}, ${refused.stderr.slice(0, 200)}`);
    const ok = tool("check-launch", ["--tx", l.tx, "--plan", l.plan, `--ack-usdc-vs-sale=${extra}`]);
    assert(ok.status === 0, `stated: exit ${ok.status}, ${ok.stderr.slice(0, 220)}`);
    const launched = await r.safeCall(safe, l.call);
    const plan = planner(a, l.token, await balance(l.token, safe), launched.transactionHash);
    assert(plan.status === 0, `plan: exit ${plan.status}, ${plan.stderr.slice(0, 220)}`);
    assert(plan.stdout.includes(`paid ${proceeds} raw USDC`), "the plan must read the Safe's own swap as the sale");
  });

  await scenario("M-1b a stranger's swap paying the Safe, alone, isn't the sale", async () => {
    const s = await openAndBundle(10n ** 24n);
    await r.safeCall(safe, s.call);
    const theirs = await r.newSafe(undefined, [STRANGER], 1n);
    await r.dealKairo(theirs, 10n ** 24n);
    await r.safeExec(theirs, KAIRO, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [ROUTER, 10n ** 24n] }), "approve");
    const swap = await r.safeExec(theirs, ROUTER, encodeFunctionData({ abi: ROUTER_ABI, functionName: "exactInputSingle", args: [{ tokenIn: KAIRO, tokenOut: USDC, fee: 10000, recipient: safe, amountIn: 10n ** 24n, amountOutMinimum: 0n, sqrtPriceLimitX96: 0n }] }), "swap");
    const l = await toLaunch({ mig: s.mig, deployTx: s.deployTx, saleTx: swap.transactionHash });
    const res = tool("check-launch", ["--tx", l.tx, "--plan", l.plan]);
    assert(res.status === 2 && res.stderr.includes("SALE_TX"), `exit ${res.status}, ${res.stderr.slice(0, 200)}`);
  });

  await scenario("M-2 low turnout: bundle-sell says so before cancel is gone, and check-launch has the same statement as the planner", async () => {
    const s = await openAndBundle(5n * 10n ** 24n);
    assert(s.stdout.includes("LOW TURNOUT"), "bundle-sell didn't warn");
    const sale = await r.safeCall(safe, s.call);
    const a = { mig: s.mig, deployTx: s.deployTx, saleTx: sale.transactionHash };
    const l = await toLaunch(a);
    const refused = tool("check-launch", ["--tx", l.tx, "--plan", l.plan]);
    assert(refused.status === 2 && refused.stderr.includes("--ack-safe-supply-bps"), `unstated: exit ${refused.status}`);
    const fork = /(\d+) bps/.exec(refused.stderr);
    assert(fork, "no share in the refusal");
    const stated = tool("check-launch", ["--tx", l.tx, "--plan", l.plan, "--ack-safe-supply-bps", fork[1]]);
    assert(stated.status === 0, `stated ${fork[1]}: exit ${stated.status}, ${stated.stderr.slice(0, 200)}`);
  });

  await scenario("L-1 (R9-09) the launch's safeTxGas must be about 1.2x its measured gas: 0, none, too little and over the cap are refused, and the measured 1.2x passes", async () => {
    const s = await openAndBundle(FULL);
    const sale = await r.safeCall(safe, s.call);
    const l = await toLaunch({ mig: s.mig, deployTx: s.deployTx, saleTx: sale.transactionHash });
    console.log(`       MEASURED: the launch's execTransaction used ${l.measuredGas} gas on the fork; safeTxGas ${l.safeTxGas}`);
    const check = (flat: Record<string, unknown>) => tool("check-launch", ["--tx", write(flat), "--plan", l.plan]);
    const { safeTxGas: _drop, ...none } = l.flat;
    for (const [what, flat] of [["safeTxGas 0", { ...l.flat, safeTxGas: "0" }], ["no safeTxGas", none], ["safeTxGas 1", { ...l.flat, safeTxGas: "1" }], ["half the measured gas", { ...l.flat, safeTxGas: (l.measuredGas / 2n).toString() }], ["over Arc's cap", { ...l.flat, safeTxGas: "16377217" }]] as const) {
      const res = check(flat);
      assert(res.status === 2 && res.stderr.includes("SAFE_TX_GAS"), `${what}: exit ${res.status}, ${res.stderr.slice(0, 200)}`);
    }
    const ok = check(l.flat);
    assert(ok.status === 0, `the measured 1.2x: exit ${ok.status}, ${ok.stderr.slice(0, 240)}`);
  });

  await scenario("L-2 the summary doesn't claim the dev buy matches the sale when that check was stated away", async () => {
    const s = await openAndBundle(FULL);
    const sale = await r.safeCall(safe, s.call);
    const proceeds = await balance(USDC, safe);
    const short = 10_000_000n;
    // M1.11 tools audit round 2, M-1: money out beyond the fee can no longer be stated away; money in beyond the sale still can.
    const snap = (await r.raw("evm_snapshot", [])) as Hex;
    const out = await toLaunch({ mig: s.mig, deployTx: s.deployTx, saleTx: sale.transactionHash }, { fee: feeOf(proceeds, 250n), thenSend: short });
    const below = tool("check-launch", ["--tx", out.tx, "--plan", out.plan, `--ack-usdc-vs-sale=-${short}`]);
    assert(below.status === 2 && below.stderr.includes("USDC_NOT_FROM_SALE") && below.stderr.includes("Nothing states this away"), `USDC out beyond the fee, stated: exit ${below.status}, ${below.stderr.slice(0, 200)}`);
    await r.raw("evm_revert", [snap]);
    const l = await toLaunch({ mig: s.mig, deployTx: s.deployTx, saleTx: sale.transactionHash }, { fee: feeOf(proceeds, 250n), thenReceive: short });
    const res = tool("check-launch", ["--tx", l.tx, "--plan", l.plan, `--ack-usdc-vs-sale=${short}`]);
    assert(res.status === 0, `exit ${res.status}, ${res.stderr.slice(0, 200)}`);
    assert(!res.stdout.includes("the dev buy matches the sale"), "it still says the dev buy matches the sale");
  });

  await scenario("L-7 nobody deposited, and a stranger's KAIRO is all there is: refused before cancel is gone", async () => {
    const fresh = await r.tx(r.DEPLOYER_ADDRESS, null, r.deployMigrationData(safe), "a migration");
    const m = getAddress(fresh.contractAddress!);
    await r.safeExec(safe, m, r.openDepositsData(), "open");
    await r.tx(WHALE, KAIRO, encodeFunctionData({ abi: ERC20, functionName: "transfer", args: [m, 1000n * 10n ** 18n] }), "donation");
    await r.passWindow();
    const res = tool("bundle-sell", ["--migration", m, "--safe", safe, "--portal", portal, "--migration-deploy-tx", fresh.transactionHash]);
    assert(res.status === 2 && res.stderr.includes("NOTHING_TO_WITHDRAW"), `exit ${res.status}`);
  });

  // ---- the second round
  const approved = async (s_: Address, call: SafeCall, nonce: bigint) => {
    const hash = await client.readContract({ address: s_, abi: SAFE_ABI, functionName: "getTransactionHash", args: [call.to, call.value, call.data, call.operation, call.safeTxGas, 0n, 0n, ZERO, ZERO, nonce] });
    const owners = await realSigners(); // DD2: the real Safe's owners, the threshold's worth, sorted as execTransaction requires
    for (const o of owners) await r.tx(o, s_, encodeFunctionData({ abi: SAFE_ABI, functionName: "approveHash", args: [hash] }), "approve the hash");
    const sigs = concatHex(owners.flatMap((o) => [`0x${o.slice(2).padStart(64, "0")}` as Hex, `0x${"0".repeat(64)}` as Hex, "0x01" as Hex]));
    return encodeFunctionData({ abi: SAFE_ABI, functionName: "execTransaction", args: [call.to, call.value, call.data, call.operation, call.safeTxGas, 0n, 0n, ZERO, ZERO, sigs] });
  };

  await scenario("B-M-1 a stranger bundles a failing Safe transaction after the launch: the launch still plans", async () => {
    const s = await openAndBundle(FULL);
    const sale = await r.safeCall(safe, s.call);
    const a = { mig: s.mig, deployTx: s.deployTx, saleTx: sale.transactionHash };
    const l = await toLaunch(a);
    const nonce = await client.readContract({ address: safe, abi: SAFE_ABI, functionName: "nonce" });
    const failing: SafeCall = { ...plain(USDC, encodeFunctionData({ abi: ERC20, functionName: "transfer", args: [STRANGER, 10n ** 30n] })), safeTxGas: 200_000n };
    const legs = [{ to: safe, data: await approved(safe, l.call, nonce) }, { to: safe, data: await approved(safe, failing, nonce + 1n) }];
    const theirs = await r.newSafe(undefined, [STRANGER], 1n);
    const wrapped = await r.safeCall(theirs, plain(s.batch.multiSend, encodeFunctionData({ abi: MULTI_SEND, functionName: "multiSend", args: [encodeMultiSend(legs)] }), 1));
    assert(wrapped.status === "success", "the wrap reverted");
    assert((await client.readContract({ address: safe, abi: SAFE_ABI, functionName: "nonce" })) === nonce + 2n, "the failing one should have used its nonce");
    const plan = planner(a, l.token, await balance(l.token, safe), wrapped.transactionHash);
    assert(plan.status === 0, `plan: exit ${plan.status}, ${plan.stderr.slice(0, 240)}`);
  });

  await scenario("B-M-1b a failure right after the launch that is the launch's own execution is still refused", async () => {
    // A launch's own failure reverts its logs, so its Launched can't exist: this is what the unit test pins with synthetic logs, and on the rig a failed launch.
    const s = await openAndBundle(FULL);
    const sale = await r.safeCall(safe, s.call);
    const a = { mig: s.mig, deployTx: s.deployTx, saleTx: sale.transactionHash };
    const l = await toLaunch(a);
    // R9-09: with the launch's own safeTxGas, a launch that fails inside mines, with ExecutionFailure, and uses the nonce.
    const failed = await r.safeCall(safe, { ...plain(portal, `${l.data.slice(0, 200)}` as Hex), safeTxGas: l.safeTxGas });
    assert(failed.status === "success" && safeExecutionOutcome(failed, safe) === "failed-inside", "the outer transaction should succeed, with ExecutionFailure");
    const plan = planner(a, l.token, 1n, failed.transactionHash);
    assert(plan.status === 2 && plan.stderr.includes("SAFE_EXECUTION_FAILED"), `exit ${plan.status}, ${plan.stderr.slice(0, 200)}`);
  });

  await scenario("B-M-2 a stranger's dust every block can't hold plan-step10 back: --block reads a pinned block, and its amounts still work at the head", async () => {
    const s = await openAndBundle(FULL);
    const sale = await r.safeCall(safe, s.call);
    const a = { mig: s.mig, deployTx: s.deployTx, saleTx: sale.transactionHash };
    const l = await toLaunch(a);
    const launched = await r.safeCall(safe, l.call);
    const held = await balance(l.token, safe);
    // HH5: depositNewToken needs a root, and on launch day step 6a's root is on chain before the launch. The stub (checkpoint-stub.ts) is
    // written here, before the read, so a fork pinned at the read block has it too, as the real one would.
    stubCheckpointAtSale(r.rpcUrl, s.mig, sale.transactionHash);
    await r.raw("evm_mine", []);
    const readBlock = await client.getBlockNumber();
    // After the read, a stranger sends the Safe one raw unit. The seed's burned tokens are simply the handiest source of it.
    const DEAD = getAddress("0x000000000000000000000000000000000000dEaD");
    await r.raw("anvil_setBalance", [DEAD, "0x3635C9ADC5DEA00000"]);
    await r.tx(DEAD, l.token, encodeFunctionData({ abi: ERC20, functionName: "transfer", args: [safe, 1n] }), "dust");
    const stale = planner(a, l.token, held, launched.transactionHash);
    assert(stale.status === 2, `at the head, the typed number is stale: exit ${stale.status}`);
    const json = join(tmp, `p${n++}.json`);
    const pinned = planner(a, l.token, held, launched.transactionHash, ["--block", readBlock.toString(), "--json", json]);
    assert(pinned.status === 0, `pinned: exit ${pinned.status}, ${pinned.stderr.slice(0, 240)}`);
    assert(pinned.stdout.includes("BEHIND THE HEAD"), "it must say the read is behind the head");
    const tooOld = planner(a, l.token, held, launched.transactionHash, ["--block", (readBlock - 200n).toString()]);
    assert(tooOld.status === 2, `over 120 blocks back: exit ${tooOld.status}`);
    const out = JSON.parse(readFileSync(json, "utf8"));
    await r.safeExec(safe, l.token, out.approveData, "the printed approve");
    await r.safeExec(safe, s.mig, out.depositData, "the printed deposit");
    assert((await balance(l.token, safe)) === 1n, "the dust stays in the Safe, and the depositors' rate came from the dev buy");
  });

  await scenario("B-L-1 a sale that can't even pay the seed is refused before cancel is gone", async () => {
    await r.dealKairo(DEPOSITOR, 10n ** 19n);
    await r.raw("anvil_setBalance", [DEPOSITOR, "0x3635C9ADC5DEA00000"]);
    const { mig, deployTx } = await r.newOpenMigration(safe, 1n, DEPOSITOR);
    await r.passWindow();
    const res = tool("bundle-sell", ["--migration", mig, "--safe", safe, "--portal", portal, "--migration-deploy-tx", deployTx]);
    assert(res.status === 2 && res.stderr.includes("NOTHING_TO_WITHDRAW"), `exit ${res.status}, ${res.stderr.slice(0, 200)}`);
  });

  await scenario("B-L-7 plan-step10 marks each statement in its output", async () => {
    const s = await openAndBundle(FULL);
    const sale = await r.safeCall(safe, s.call);
    const a = { mig: s.mig, deployTx: s.deployTx, saleTx: sale.transactionHash };
    const l = await toLaunch(a);
    const launched = await r.safeCall(safe, l.call);
    const held = await balance(l.token, safe);
    await r.safeExec(safe, l.token, encodeFunctionData({ abi: ERC20, functionName: "transfer", args: [STRANGER, 5n] }), "tokens leave");
    const plan = planner(a, l.token, held - 5n, launched.transactionHash, ["--ack-held-below-dev-buy", "5"]);
    assert(plan.status === 0, `exit ${plan.status}, ${plan.stderr.slice(0, 200)}`);
    assert(plan.stdout.includes("STATED BY HAND: --ack-held-below-dev-buy 5"), "no marker");
  });

  // ---- the third round
  const bundleArgs = (mig: Address, d: Hex, extra: string[] = []) => ["--migration", mig, "--safe", safe, "--portal", portal, "--migration-deploy-tx", d, ...extra];
  const openOnly = async (deposit: bigint) => {
    await r.dealKairo(DEPOSITOR, deposit);
    await r.raw("anvil_setBalance", [DEPOSITOR, "0x3635C9ADC5DEA00000"]);
    const o = await r.newOpenMigration(safe, 1n, DEPOSITOR);
    await r.passWindow();
    return o;
  };

  await scenario("C-M-1 a stranger's small sell reverts a 1% floor", async () => {
    const o = await openOnly(FULL);
    const j = join(tmp, `w${n++}.json`);
    const res = tool("bundle-sell", bundleArgs(o.mig, o.deployTx, ["--json", j]));
    assert(res.status === 0, `exit ${res.status}, ${res.stderr.slice(0, 200)}`);
    assert(res.stdout.includes("Collect signatures privately"), "no procedure printed");
    const b = JSON.parse(readFileSync(j, "utf8"));
    // Sized to the batch, not to M1.1's pool (M1.8: 800,000 KAIRO no longer moved the live pool past 1%): 2% of what the batch sells.
    await r.whaleSells(BigInt(b.amount ?? FULL) / 50n);
    // R9-09: with the batch's safeTxGas, the sale fails inside: ExecutionFailure, the nonce used, the deposits still in the migration.
    assert(safeExecutionOutcome(await r.safeCall(safe, { ...plain(b.multiSend, b.data, 1), safeTxGas: BigInt(b.safeTxGas) }), safe) === "failed-inside", "a small sell should make the 1% floor fail inside");
    assert((await client.readContract({ address: o.mig, abi: parseAbi(["function phase() view returns (uint8)"]), functionName: "phase" })) === 1, "the deposits should stay");
  });

  await scenario("C-M-2 a stranger's USDC gift of over $1 after a clean pass: the same signed launch passes when it's stated, and plans", async () => {
    const s = await openAndBundle(FULL);
    const sale = await r.safeCall(safe, s.call);
    const a = { mig: s.mig, deployTx: s.deployTx, saleTx: sale.transactionHash };
    const l = await toLaunch(a);
    await r.fundUsdc(safe, 5_000_000n);
    const unstated = tool("check-launch", ["--tx", l.tx, "--plan", l.plan]);
    assert(unstated.status === 2 && unstated.stderr.includes("USDC_LEFT_OVER"), `unstated: exit ${unstated.status}`);
    const stated = tool("check-launch", ["--tx", l.tx, "--plan", l.plan, "--ack-usdc-left", "5000000"]);
    assert(stated.status === 0, `stated: exit ${stated.status}, ${stated.stderr.slice(0, 260)}`);
    assert(!(unstated.stderr + stated.stdout).includes("refuse this launch for good"), "a false claim");
    const launched = await r.safeCall(safe, l.call);
    assert((await balance(USDC, safe)) === 5_000_000n, "the gift stays");
    const plan = planner(a, l.token, await balance(l.token, safe), launched.transactionHash);
    assert(plan.status === 0, `plan: exit ${plan.status}`);
  });

  await scenario("C-M-3 bundle-sell refuses while launches are paused, because cancel is gone once it runs", async () => {
    const o = await openOnly(FULL);
    await r.safeExec(safe, r.lineControl, encodeFunctionData({ abi: parseAbi(["function pause()"]), functionName: "pause" }), "pause");
    const res = tool("bundle-sell", bundleArgs(o.mig, o.deployTx));
    assert(res.status === 2 && res.stderr.includes("LAUNCH_NOT_READY"), `exit ${res.status}, ${res.stderr.slice(0, 200)}`);
  });

  await scenario("C-M-4 the signed batch has a deadline: past it, the printed batch reverts whole", async () => {
    const o = await openOnly(FULL);
    const j = join(tmp, `d${n++}.json`);
    const res = tool("bundle-sell", bundleArgs(o.mig, o.deployTx, ["--deadline-seconds", "3600", "--json", j]));
    assert(res.status === 0, `exit ${res.status}, ${res.stderr.slice(0, 200)}`);
    const b = JSON.parse(readFileSync(j, "utf8"));
    assert(BigInt(b.deadline) > 0n, "no deadline");
    assert(tool("bundle-sell", bundleArgs(o.mig, o.deployTx, ["--deadline-seconds", "3601"])).status !== 0, "M1.7 Q4: past an hour must not pass");
    const signed = { ...plain(b.multiSend, b.data, 1), safeTxGas: BigInt(b.safeTxGas) };
    const id2 = (await r.raw("evm_snapshot", [])) as Hex;
    assert(safeExecutionOutcome(await r.safeCall(safe, signed), safe) === "success", "within the deadline it runs");
    await r.raw("evm_revert", [id2]);
    await r.raw("evm_increaseTime", [3_700]);
    await r.raw("evm_mine", []);
    const late = await r.safeCall(safe, signed);
    assert(safeExecutionOutcome(late, safe) === "failed-inside", "past the deadline it must fail inside, with ExecutionFailure, using the nonce (R9-09)");
    assert((await balance(KAIRO, o.mig)) === FULL, "the deposits stay");
  });

  // ---- the fourth round
  await scenario("D-M-1 (R9-09) the output says an ExecutionFailure uses the nonce and means re-sign, and the default window is minutes", async () => {
    const o = await openOnly(FULL);
    const j = join(tmp, `e${n++}.json`);
    const res = tool("bundle-sell", bundleArgs(o.mig, o.deployTx, ["--json", j]));
    assert(res.status === 0, `exit ${res.status}`);
    assert(res.stdout.includes("ExecutionFailure") && res.stdout.includes("THE NONCE IS USED AND THE SIGNATURES ARE SPENT: RE-SIGN"), "no re-sign instruction");
    assert(!res.stdout.includes("A reverted batch stays live, and its signatures are now public: it doesn't use the Safe's nonce"), "the safeTxGas-0 claim is still there");
    assert(!res.stdout.includes("Reverting costs nothing"), "the false claim is still there");
    const head = await client.getBlock();
    assert(BigInt(JSON.parse(readFileSync(j, "utf8")).deadline) <= head.timestamp + 900n, "the default window should be 15 minutes at most");
  });

  await scenario("D-M-2 a co-signer verifies a proposed batch later, and a tampered one is refused", async () => {
    const o = await openOnly(FULL);
    const j = join(tmp, `v${n++}.json`);
    const builderFile = join(tmp, `v${n++}.json`);
    const res = tool("bundle-sell", bundleArgs(o.mig, o.deployTx, ["--json", j, "--builder-json", builderFile]));
    assert(res.status === 0, `exit ${res.status}`);
    const b = JSON.parse(readFileSync(j, "utf8"));
    await r.raw("anvil_mine", ["0x82"]);
    const verify = (file: string) => tool("bundle-sell", bundleArgs(o.mig, o.deployTx, ["--verify-tx", file]));
    const flat = { to: b.multiSend, value: "0", data: b.data, operation: 1, nonce: b.nonce, safeTxGas: b.safeTxGas };
    const good = verify(write(flat));
    assert(good.status === 0, `exit ${good.status}, ${good.stderr.slice(0, 240)}`);
    assert(good.stdout.includes(b.safeTxHash), "the same batch must give the same hash");
    const viaBuilder = tool("bundle-sell", bundleArgs(o.mig, o.deployTx, ["--verify-tx", builderFile, "--safe-tx-gas", b.safeTxGas]));
    assert(viaBuilder.status === 0 && viaBuilder.stdout.includes(b.safeTxHash), "the builder form, with the printed safeTxGas");
    for (const gas of ["0", "1"]) {
      const res_ = verify(write({ ...flat, safeTxGas: gas }));
      assert(res_.status === 2 && res_.stderr.includes("SAFE_TX_GAS"), `R9-09: safeTxGas ${gas}: exit ${res_.status}, ${res_.stderr.slice(0, 200)}`);
    }
    const parts = { migration: o.mig, safe, kairo: KAIRO, usdc: USDC, router: ROUTER, fee: 10_000, amount: BigInt(b.amount), minOut: BigInt(b.minOut), deadline: BigInt(b.deadline) };
    const tampered = (over: Partial<typeof parts>, legsEdit: (l: ReturnType<typeof bundleLegs>) => ReturnType<typeof bundleLegs> = (l) => l) => write({ ...flat, data: bundleCall(b.multiSend, legsEdit(bundleLegs({ ...parts, ...over }))).data });
    const stopped = (res_: ReturnType<typeof tool>, what: string) => assert(res_.status === 2 && res_.stderr.includes("VERIFY_MISMATCH"), `${what}: exit ${res_.status}, ${res_.stderr.slice(0, 200)}`);
    const widened = verify(tampered({ minOut: (BigInt(b.expectedOut) * 90n) / 100n }));
    assert(widened.status === 2 && widened.stderr.includes("FLOOR_TOO_WIDE"), `a floor far too low: exit ${widened.status}, ${widened.stderr.slice(0, 200)}`);
    stopped(verify(tampered({ safe: STRANGER })), "the sale paying someone else");
    stopped(verify(tampered({ deadline: parts.deadline + 10n ** 6n })), "a deadline too far");
    stopped(verify(tampered({ amount: parts.amount - 1n })), "not everything");
    stopped(verify(tampered({}, (l) => [...l, l[0]])), "an extra leg");
    stopped(verify(write({ ...flat, operation: 0 })), "operation CALL");
  });

  await scenario("D-M-3 a pending ownership transfer is refused by every check on the deployment", async () => {
    const o = await openOnly(FULL);
    await r.safeExec(safe, o.mig, encodeFunctionData({ abi: parseAbi(["function transferOwnership(address)"]), functionName: "transferOwnership", args: [STRANGER] }), "start a transfer");
    const res = tool("bundle-sell", bundleArgs(o.mig, o.deployTx));
    assert(res.status === 2 && res.stderr.includes("PENDING_OWNER"), `bundle-sell: exit ${res.status}, ${res.stderr.slice(0, 200)}`);
    const pre = tool("plan-step10", ["--preflight", "--migration", o.mig, "--safe", safe, "--portal", portal, "--migration-deploy-tx", o.deployTx]);
    assert(pre.status === 2 && pre.stderr.includes("PENDING_OWNER"), `preflight: exit ${pre.status}`);
  });

  const failed = results.filter((x) => !x[1]);
  console.log(`\nprove:audit-fixes: ${results.length - failed.length} of ${results.length} passed.`);
  if (failed.length > 0) process.exitCode = 1;
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  })
  .finally(() => endRig(() => rmSync(tmp, { recursive: true, force: true })));
