/**
 * The audit findings on check-launch and bundle-sell, each as a case on the real rig. Run before the fixes, these fail. Run after, they pass.
 * Each case starts from a snapshot and records its own result, so one failure doesn't hide the next.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encodeFunctionData, getAddress, parseAbi, concatHex, type Address, type Hex } from "viem";
import { PORTAL_LAUNCH } from "../src/check-launch-lib.js";
import { openingBuyCurve } from "../src/launch-curve.js";
import { encodeMultiSend, type SafeCall } from "../src/safe-tx.js";
import { assert, ERC20, FEE_WALLET, HOLDER, KAIRO, mineLaunch, ROUTER, ROUTER_ABI, SAFE_ABI, SIGNER_A, SIGNER_B, startRig, stopRig, STRANGER, WHALE } from "./arc-rig.js";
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
    const b = tool("bundle-sell", ["--migration", mig, "--safe", safe, "--portal", portal, "--migration-deploy-tx", deployTx, "--recent-reference-blocks", "1", "--json", json]);
    assert(b.status === 0, `bundle-sell: exit ${b.status}, ${b.stderr}`);
    const batch = JSON.parse(readFileSync(json, "utf8"));
    return { mig, deployTx, batch, stdout: b.stdout, call: plain(batch.multiSend, batch.data, 1) };
  };
  /** Step 7 and the approval, then the launch's calldata for what the Safe holds. */
  const toLaunch = async (a: { mig: Address; deployTx: Hex; saleTx: Hex }, o: { fee?: bigint } = {}) => {
    const proceeds = await balance(USDC, safe);
    const fee = o.fee ?? (proceeds * 250n) / 10_000n;
    await r.safeExec(safe, USDC, encodeFunctionData({ abi: ERC20, functionName: "transfer", args: [FEE_WALLET, fee] }), "the fee");
    const net = await balance(USDC, safe);
    await r.safeExec(safe, USDC, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [portal, net] }), "approve");
    const m = await mineLaunch(r, safe, { name: "Kairo Reborn", symbol: "KAIRO2" });
    const [terms, seed, , launchFee, price] = await client.readContract({ address: portal, abi: PORTAL, functionName: "previewTerms", args: [USDC, 100, 100, [10_000, 0, 0, 0]] });
    const buy = net - seed - launchFee;
    const curve = openingBuyCurve({ token: m.token, quote: USDC, priceUsd: price, decimals: 6, seed, openingBuy: buy, buyTaxBps: 100 });
    const data = encodeFunctionData({ abi: PORTAL_LAUNCH, functionName: "launch", args: [{ name: "Kairo Reborn", symbol: "KAIRO2", tokenSalt: m.tokenSalt, hookSalt: m.hookSalt, partsSalt: m.partsSalt, buyTaxBps: 100, sellTaxBps: 100, alloc: [10_000, 0, 0, 0], quote: USDC, payout: { mode: 0, wallet: TEAM, split: [], provider: `0x${"0".repeat(64)}`, subject: 0n }, snipeList: [], openingBuyQuote: buy, openingBuyRecipient: safe, minTokensOut: curve.tokensOut, devLock: { lockBps: 0, firstUnlockAfter: 0, interval: 0, count: 0 }, maxSeedQuote: seed, expectedTermsHash: terms, deadline: (await client.getBlock()).timestamp + 3600n, maxLaunchFee: launchFee }] });
    const plan = write({ name: "Kairo Reborn", symbol: "KAIRO2", payoutWallet: TEAM, migration: a.mig, migrationDeployTx: a.deployTx, safe, portal, saleTx: a.saleTx, slippageMarginBps: 50, alloc: [10_000, 0, 0, 0], maxSeedQuoteRaw: "1000000", maxLaunchFeeRaw: "2000000", deadlineWindowSeconds: "86400", snipeList: [] });
    return { data, token: m.token, plan, tx: write({ to: portal, value: "0", data, operation: 0 }), flat: { to: portal, value: "0", data, operation: 0 } };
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
    const launched = await r.safeCall(safe, plain(portal, l.data));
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
    const launched = await r.safeCall(safe, plain(portal, l.data));
    const plan = planner(a, l.token, await balance(l.token, safe), launched.transactionHash, ["--ack-sale-below-withdrawn", "2"]);
    assert(plan.status === 2 && plan.stderr.includes("SALE_TX"), `plan with 2: exit ${plan.status}`);
  });

  await scenario("M-1 a stranger wraps the signed batch with a same-size swap paying the Safe: only the Safe's own swap is the sale", async () => {
    const s = await openAndBundle(FULL);
    // The signed transaction: both owners have approved its hash, so anyone can execute it.
    const nonce = await client.readContract({ address: safe, abi: SAFE_ABI, functionName: "nonce" });
    const hash = await client.readContract({ address: safe, abi: SAFE_ABI, functionName: "getTransactionHash", args: [s.call.to, 0n, s.call.data, 1, 0n, 0n, 0n, ZERO, ZERO, nonce] });
    const owners = [SIGNER_A, SIGNER_B].sort((x, y) => (BigInt(x) < BigInt(y) ? -1 : 1));
    for (const o of owners) await r.tx(o, safe, encodeFunctionData({ abi: SAFE_ABI, functionName: "approveHash", args: [hash] }), "approve the hash");
    const sigs = concatHex(owners.flatMap((o) => [`0x${o.slice(2).padStart(64, "0")}` as Hex, `0x${"0".repeat(64)}` as Hex, "0x01" as Hex]));
    const exec = encodeFunctionData({ abi: SAFE_ABI, functionName: "execTransaction", args: [s.call.to, 0n, s.call.data, 1, 0n, 0n, 0n, ZERO, ZERO, sigs] });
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
    const l = await toLaunch(a, { fee: (proceeds * 250n) / 10_000n });
    const refused = tool("check-launch", ["--tx", l.tx, "--plan", l.plan]);
    assert(refused.status === 2 && refused.stderr.includes("USDC_NOT_FROM_SALE"), `a stranger's money in the Safe must be seen: exit ${refused.status}, ${refused.stderr.slice(0, 200)}`);
    const ok = tool("check-launch", ["--tx", l.tx, "--plan", l.plan, `--ack-usdc-vs-sale=${extra}`]);
    assert(ok.status === 0, `stated: exit ${ok.status}, ${ok.stderr.slice(0, 220)}`);
    const launched = await r.safeCall(safe, plain(portal, l.data));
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

  await scenario("L-1 a nonzero safeTxGas, which lets anyone burn the signed launch's nonce, is refused", async () => {
    const s = await openAndBundle(FULL);
    const sale = await r.safeCall(safe, s.call);
    const l = await toLaunch({ mig: s.mig, deployTx: s.deployTx, saleTx: sale.transactionHash });
    const res = tool("check-launch", ["--tx", write({ ...l.flat, safeTxGas: "1" }), "--plan", l.plan]);
    assert(res.status === 2 && res.stderr.includes("SAFE_TX_GAS"), `exit ${res.status}`);
  });

  await scenario("L-2 the summary doesn't claim the dev buy matches the sale when that check was stated away", async () => {
    const s = await openAndBundle(FULL);
    const sale = await r.safeCall(safe, s.call);
    const proceeds = await balance(USDC, safe);
    const short = 10_000_000n;
    const l = await toLaunch({ mig: s.mig, deployTx: s.deployTx, saleTx: sale.transactionHash }, { fee: (proceeds * 250n) / 10_000n + short });
    const res = tool("check-launch", ["--tx", l.tx, "--plan", l.plan, `--ack-usdc-vs-sale=-${short}`]);
    assert(res.status === 0, `exit ${res.status}, ${res.stderr.slice(0, 200)}`);
    assert(!res.stdout.includes("the dev buy matches the sale"), "it still says the dev buy matches the sale");
  });

  await scenario("L-7 nobody deposited, and a stranger's KAIRO is all there is: refused before cancel is gone", async () => {
    const fresh = await r.tx(r.DEPLOYER_ADDRESS, null, r.deployMigrationData(safe), "a migration");
    const m = getAddress(fresh.contractAddress!);
    await r.safeExec(safe, m, r.openDepositsData(), "open");
    await r.tx(WHALE, KAIRO, encodeFunctionData({ abi: ERC20, functionName: "transfer", args: [m, 1000n * 10n ** 18n] }), "donation");
    await r.passWindow();
    const res = tool("bundle-sell", ["--migration", m, "--safe", safe, "--portal", portal, "--migration-deploy-tx", fresh.transactionHash, "--recent-reference-blocks", "1"]);
    assert(res.status === 2 && res.stderr.includes("NOTHING_TO_WITHDRAW"), `exit ${res.status}`);
  });

  // ---- the second round
  const approved = async (s_: Address, call: SafeCall, nonce: bigint) => {
    const hash = await client.readContract({ address: s_, abi: SAFE_ABI, functionName: "getTransactionHash", args: [call.to, call.value, call.data, call.operation, call.safeTxGas, 0n, 0n, ZERO, ZERO, nonce] });
    const owners = [SIGNER_A, SIGNER_B].sort((x, y) => (BigInt(x) < BigInt(y) ? -1 : 1));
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
    const legs = [{ to: safe, data: await approved(safe, plain(portal, l.data), nonce) }, { to: safe, data: await approved(safe, failing, nonce + 1n) }];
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
    const failed = await r.safeCall(safe, { ...plain(portal, `${l.data.slice(0, 200)}` as Hex), safeTxGas: 300_000n });
    assert(failed.status === "success", "the outer transaction should succeed");
    const plan = planner(a, l.token, 1n, failed.transactionHash);
    assert(plan.status === 2 && plan.stderr.includes("SAFE_EXECUTION_FAILED"), `exit ${plan.status}, ${plan.stderr.slice(0, 200)}`);
  });

  await scenario("B-M-2 a stranger's dust every block can't hold plan-step10 back: --block reads a pinned block, and its amounts still work at the head", async () => {
    const s = await openAndBundle(FULL);
    const sale = await r.safeCall(safe, s.call);
    const a = { mig: s.mig, deployTx: s.deployTx, saleTx: sale.transactionHash };
    const l = await toLaunch(a);
    const launched = await r.safeCall(safe, plain(portal, l.data));
    const held = await balance(l.token, safe);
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
    const res = tool("bundle-sell", ["--migration", mig, "--safe", safe, "--portal", portal, "--migration-deploy-tx", deployTx, "--recent-reference-blocks", "1"]);
    assert(res.status === 2 && res.stderr.includes("NOTHING_TO_WITHDRAW"), `exit ${res.status}, ${res.stderr.slice(0, 200)}`);
  });

  await scenario("B-L-7 plan-step10 marks each statement in its output", async () => {
    const s = await openAndBundle(FULL);
    const sale = await r.safeCall(safe, s.call);
    const a = { mig: s.mig, deployTx: s.deployTx, saleTx: sale.transactionHash };
    const l = await toLaunch(a);
    const launched = await r.safeCall(safe, plain(portal, l.data));
    const held = await balance(l.token, safe);
    await r.safeExec(safe, l.token, encodeFunctionData({ abi: ERC20, functionName: "transfer", args: [STRANGER, 5n] }), "tokens leave");
    const plan = planner(a, l.token, held - 5n, launched.transactionHash, ["--ack-held-below-dev-buy", "5"]);
    assert(plan.status === 0, `exit ${plan.status}, ${plan.stderr.slice(0, 200)}`);
    assert(plan.stdout.includes("STATED BY HAND: --ack-held-below-dev-buy 5"), "no marker");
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
  .finally(() => {
    stopRig();
    rmSync(tmp, { recursive: true, force: true });
    setTimeout(() => process.exit(process.exitCode ?? 0), 200);
  });
