/**
 * BB1 and BB2 on the real rig: nothing widens the sale's floor, and the plan's fee (250 bps, the 2.5% example, unless a case says otherwise) goes to the
 * plan's fee wallet, for exactly feeOf(proceeds, feeBps), in USDC. HH1 (PRD v2.1): feeBps 0 (waived) and 500 (the cap) end to end, and the refusals.
 * On arc-anvil's fork of Arc: real KAIRO and its pool, Arc's real USDC, the Portal 9 line from pinned bytecode, a real 2-of-2 Safe. Each case starts from a snapshot.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encodeFunctionData, getAddress, parseAbi, type Address, type Hex } from "viem";
import { bundleCall, bundleLegs } from "../src/bundle-sell-lib.js";
import { PORTAL_LAUNCH } from "../src/check-launch-lib.js";
import { feeOf } from "../src/fee.js";
import { openingBuyCurve } from "../src/launch-curve.js";
import type { SafeCall } from "../src/safe-tx.js";
import { assert, ERC20, FEE_WALLET, HOLDER, KAIRO, mineLaunch, ROUTER, ROUTER_ABI, startRig, endRig, STRANGER, WHALE } from "./arc-rig.js";
import { PORTAL, TEAM, USDC } from "./portal9-line.js";

const tmp = mkdtempSync(join(tmpdir(), "prove-fee-"));
const DEPOSITOR = getAddress("0x000000000000000000000000000000000000d3b0");
const FULL = 416n * 10n ** 24n;
const ZERO = "0x0000000000000000000000000000000000000000" as Address;
const results: Array<[string, boolean, string]> = [];

async function main() {
  const r = await startRig();
  const { client, tool, balance, portal, firstSafe: safe } = r;
  let n = 0;
  const write = (o: unknown) => {
    const p = join(tmp, `f${n++}.json`);
    writeFileSync(p, typeof o === "string" ? o : JSON.stringify(o, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
    return p;
  };
  const plain = (to: Address, data: Hex, operation = 0, value = 0n, safeTxGas = 0n): SafeCall => ({ to, value, data, operation, safeTxGas, baseGas: 0n, gasPrice: 0n, gasToken: ZERO, refundReceiver: ZERO });
  const transferData = (to: Address, amount: bigint) => encodeFunctionData({ abi: ERC20, functionName: "transfer", args: [to, amount] });
  const refused = (res: { status: number | null; stderr: string; stdout: string }, code: string, what: string) => assert(res.status === 2 && res.stderr.includes(code), `${what}: exit ${res.status}, wanted 2 and ${code}. ${res.stderr.slice(0, 320)}`);
  const scenario = async (name: string, body: () => Promise<void>) => {
    if (process.env.ONLY && !name.startsWith(process.env.ONLY)) return;
    const id = (await r.raw("evm_snapshot", [])) as Hex;
    try {
      await body();
      results.push([name, true, ""]);
      console.log(`  ok   ${name}`);
    } catch (error) {
      const why = (error instanceof Error ? error.message : String(error)).split("\n")[0].slice(0, 400);
      results.push([name, false, why]);
      console.log(`  FAIL ${name}: ${why}`);
    }
    await r.raw("evm_revert", [id]);
  };

  await r.dealKairo(DEPOSITOR, FULL);
  await r.raw("anvil_setBalance", [DEPOSITOR, "0x3635C9ADC5DEA00000"]);
  const { mig, deployTx } = await r.newOpenMigration(safe, 1n, DEPOSITOR);
  await r.passWindow();
  const bundleArgs = (extra: string[] = []) => ["--migration", mig, "--safe", safe, "--portal", portal, "--migration-deploy-tx", deployTx, ...extra];
  const batchJson = join(tmp, "batch.json");
  const printed = tool("bundle-sell", bundleArgs(["--json", batchJson]));
  assert(printed.status === 0, `bundle-sell: exit ${printed.status}, ${printed.stderr}`);
  const batch = JSON.parse(readFileSync(batchJson, "utf8"));
  const verify = (o: unknown) => tool("bundle-sell", bundleArgs(["--verify-tx", write(o)]));
  const parts = { migration: mig, safe, kairo: KAIRO, usdc: USDC, router: ROUTER, fee: 10_000, amount: BigInt(batch.amount), minOut: BigInt(batch.minOut), deadline: BigInt(batch.deadline) };
  // R9-09: the batch carries its measured safeTxGas (bundle-sell --json), which --verify-tx re-measures.
  assert(typeof batch.safeTxGas === "string", "bundle-sell's --json has no safeTxGas");
  const saleGas = BigInt(batch.safeTxGas);
  const flatBatch = (over: Partial<typeof parts> = {}) => ({ to: batch.multiSend, value: "0", data: bundleCall(batch.multiSend, bundleLegs({ ...parts, ...over })).data, operation: 1, nonce: batch.nonce, safeTxGas: batch.safeTxGas });

  // ---- BB1, while the sale hasn't happened
  await scenario("BB1-1 the removed flag, in either form, is refused by name", async () => {
    refused(tool("bundle-sell", bundleArgs(["--ack-wider-floor-bps", "300"])), "FLOOR_TOO_WIDE", "the flag");
    refused(tool("bundle-sell", bundleArgs(["--ack-wider-floor-bps=300"])), "FLOOR_TOO_WIDE", "the flag with =");
    refused(tool("bundle-sell", bundleArgs(["--min-out", "1"])), "FLOOR_TOO_WIDE", "any other way of naming it");
  });
  await scenario("BB1-2 --floor-bps past W3 is refused by name, and at or under it still passes", async () => {
    refused(tool("bundle-sell", bundleArgs(["--floor-bps", "101"])), "FLOOR_TOO_WIDE", "101 bps");
    const j = join(tmp, "tight.json");
    const tight = tool("bundle-sell", bundleArgs(["--floor-bps", "50", "--json", j]));
    assert(tight.status === 0, `50 bps: exit ${tight.status}, ${tight.stderr.slice(0, 200)}`);
    const b = JSON.parse(readFileSync(j, "utf8"));
    assert(BigInt(b.minOut) === (BigInt(b.expectedOut) * 9_950n) / 10_000n, "50 bps should tighten the floor");
  });
  await scenario("BB1-3 --verify-tx: a proposed floor one raw unit past W3 is refused, and W3's exact floor passes", async () => {
    const least = (BigInt(batch.expectedOut) * 9_900n) / 10_000n;
    const exact = verify(flatBatch({ minOut: least }));
    assert(exact.status === 0, `W3's exact floor: exit ${exact.status}, ${exact.stderr.slice(0, 240)}`);
    refused(verify(flatBatch({ minOut: least - 1n })), "FLOOR_TOO_WIDE", "one raw unit past");
    refused(verify(flatBatch({ minOut: (BigInt(batch.expectedOut) * 9_850n) / 10_000n })), "FLOOR_TOO_WIDE", "1.5%, which the old drift allowance accepted");
  });
  await scenario("BB1-4 --verify-tx: if the pool rose after the proposal, the batch's floor is wider than W3's now, so it's refused", async () => {
    const buy = 500n * 10n ** 6n;
    await r.fundUsdc(WHALE, buy);
    await r.tx(WHALE, USDC, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [ROUTER, buy] }), "approve");
    await r.tx(WHALE, ROUTER, encodeFunctionData({ abi: ROUTER_ABI, functionName: "exactInputSingle", args: [{ tokenIn: USDC, tokenOut: KAIRO, fee: 10000, recipient: WHALE, amountIn: buy, amountOutMinimum: 0n, sqrtPriceLimitX96: 0n }] }), "a buy");
    refused(verify(flatBatch()), "FLOOR_TOO_WIDE", "after a price rise");
  });
  await scenario("BB1-5 --verify-tx: the file's own bytes must be the encoding, and a long window is said out loud", async () => {
    refused(verify({ ...flatBatch(), data: `${flatBatch().data}00` }), "VERIFY_MISMATCH", "trailing bytes");
    const head = await client.getBlock();
    const long = verify(flatBatch({ deadline: head.timestamp + 3_000n }));
    assert(long.status === 0, `a long window: exit ${long.status}, ${long.stderr.slice(0, 240)}`);
    assert(long.stdout.includes("LONGER THAN THE DEFAULT"), "a window past the default went unsaid");
    refused(verify(flatBatch({ deadline: head.timestamp + 80_000n })), "VERIFY_MISMATCH", "M1.7 Q4: a window past an hour");
  });
  await scenario("BB1-6 the printed guidance: re-sign privately, and cancelStale is the last resort", async () => {
    assert(printed.stdout.includes("If it keeps failing because someone sells first: re-sign privately"), "no guidance");
    assert(printed.stdout.includes("cancelStale after the grace period is the last resort"), "no last resort");
    assert(!/wider-floor/.test(printed.stdout + readFileSync(join(import.meta.dirname, "../README.md"), "utf8") + readFileSync(join(import.meta.dirname, "../src/bundle-sell.ts"), "utf8")), "the flag is still named");
  });

  // ---- round 5's findings: E- is that round
  const buyKairo = async (usdc: bigint) => {
    await r.fundUsdc(WHALE, usdc);
    await r.tx(WHALE, USDC, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [ROUTER, usdc] }), "approve");
    await r.tx(WHALE, ROUTER, encodeFunctionData({ abi: ROUTER_ABI, functionName: "exactInputSingle", args: [{ tokenIn: USDC, tokenOut: KAIRO, fee: 10000, recipient: WHALE, amountIn: usdc, amountOutMinimum: 0n, sqrtPriceLimitX96: 0n }] }), "a buy");
  };
  const verifyWith = (o: unknown, extra: string[]) => tool("bundle-sell", bundleArgs(["--verify-tx", write(o), ...extra]));
  await scenario("E-M-1 a stranger's 1 wei to the migration can't stop a co-signer: the same batch verifies once stated, at the same hash, and executes", async () => {
    await r.tx(HOLDER, KAIRO, encodeFunctionData({ abi: ERC20, functionName: "transfer", args: [mig, 1n] }), "a donation");
    const unstated = verify(flatBatch());
    refused(unstated, "VERIFY_MISMATCH", "unstated");
    assert(unstated.stderr.includes("--ack-batch-sells-less 1"), `the refusal should name the statement: ${unstated.stderr.slice(0, 300)}`);
    refused(verifyWith(flatBatch(), ["--ack-batch-sells-less", "2"]), "VERIFY_MISMATCH", "the wrong number");
    const stated = verifyWith(flatBatch(), ["--ack-batch-sells-less", "1"]);
    assert(stated.status === 0, `stated: exit ${stated.status}, ${stated.stderr.slice(0, 300)}`);
    assert(stated.stdout.includes(batch.safeTxHash), "the same batch must give the same hash");
    assert(stated.stdout.includes("STATED BY HAND: --ack-batch-sells-less 1"), "no marker");
    const ran = await r.safeCall(safe, plain(batch.multiSend, batch.data, 1, 0n, saleGas));
    assert(ran.status === "success" && (await balance(KAIRO, safe)) === 1n, "the batch should run, and the unit stay in the Safe");
  });
  await scenario("E-M-1b a batch selling less than the depositors recorded is refused, whatever is stated", async () => {
    const short = verifyWith(flatBatch({ amount: parts.amount - 1n }), ["--ack-batch-sells-less", "1"]);
    refused(short, "VERIFY_MISMATCH", "one raw unit of the deposits unsold");
    assert(short.stderr.includes("recorded"), `the refusal should say why: ${short.stderr.slice(0, 300)}`);
    await r.tx(HOLDER, KAIRO, encodeFunctionData({ abi: ERC20, functionName: "transfer", args: [mig, 5n] }), "a donation");
    refused(verifyWith(flatBatch({ amount: parts.amount + 6n }), []), "VERIFY_MISMATCH", "selling more than the migration holds");
    refused(tool("bundle-sell", bundleArgs(["--ack-batch-sells-less", "1"])), "VERIFY_MISMATCH", "the statement without --verify-tx");
  });
  await scenario("E-L-1 a tiny buy refuses a default batch under verify, the refusal says how to leave room, and a tighter floor survives it", async () => {
    const j = join(tmp, "room.json");
    const tight = tool("bundle-sell", bundleArgs(["--floor-bps", "50", "--json", j]));
    assert(tight.status === 0, `exit ${tight.status}`);
    const b = JSON.parse(readFileSync(j, "utf8"));
    await buyKairo(10_000n);
    const res = verify(flatBatch());
    refused(res, "FLOOR_TOO_WIDE", "a 0.01 USDC buy");
    assert(res.stderr.includes("--floor-bps"), `the refusal should say how to leave room: ${res.stderr.slice(0, 300)}`);
    const room = verify(flatBatch({ minOut: BigInt(b.minOut), deadline: BigInt(b.deadline) }));
    assert(room.status === 0, `a 50 bps batch: exit ${room.status}, ${room.stderr.slice(0, 300)}`);
  });
  await scenario("E-L-2 --block can't widen the floor past W3 against the head, proposing or verifying", async () => {
    const before = (await client.getBlock()).number;
    await buyKairo(1_000n * 10n ** 6n);
    refused(tool("bundle-sell", bundleArgs(["--block", before.toString()])), "FLOOR_TOO_WIDE", "proposing at an old block");
    refused(tool("bundle-sell", bundleArgs(["--verify-tx", write(flatBatch()), "--block", before.toString()])), "FLOOR_TOO_WIDE", "verifying at an old block");
  });
  await scenario("E-L-3 PENDING_OWNER is read at the head too, so --block can't read past it", async () => {
    const before = (await client.getBlock()).number;
    await r.safeExec(safe, mig, encodeFunctionData({ abi: parseAbi(["function transferOwnership(address)"]), functionName: "transferOwnership", args: [STRANGER] }), "start a transfer");
    refused(tool("bundle-sell", bundleArgs(["--block", before.toString()])), "PENDING_OWNER", "at an old block");
  });
  await scenario("E-L-9 the printed guidance says a re-sign takes the lower price", async () => {
    assert(printed.stdout.includes("Each re-sign reads the pool as it is then"), "not said");
  });

  // ---- round 6's Medium: F- is that round
  await scenario("F-M-1 --ack-batch-sells-less only covers dust, and says what it knows: a batch leaving more unsold is rebuilt, and the output doesn't claim it sells it all", async () => {
    const bp = parts.amount / 10_000n;
    await r.tx(WHALE, KAIRO, encodeFunctionData({ abi: ERC20, functionName: "transfer", args: [mig, bp] }), "one basis point");
    const atCap = verifyWith(flatBatch(), ["--ack-batch-sells-less", bp.toString()]);
    assert(atCap.status === 0, `one basis point: exit ${atCap.status}, ${atCap.stderr.slice(0, 300)}`);
    assert(atCap.stdout.includes(`leaving ${bp} raw unsold in the Safe`), "line 3 should say what's left unsold");
    assert(!atCap.stdout.includes("It sells it all"), "line 3 still says it sells it all");
    assert(atCap.stdout.includes("This tool can't tell when it arrived"), "the statement claims to know when it arrived");
    assert(!atCap.stdout.includes("reached the migration after this batch was built"), "the old claim is still printed");
    await r.tx(WHALE, KAIRO, encodeFunctionData({ abi: ERC20, functionName: "transfer", args: [mig, 1n] }), "one raw unit more");
    refused(verifyWith(flatBatch(), ["--ack-batch-sells-less", (bp + 1n).toString()]), "VERIFY_MISMATCH", "one raw unit past the cap");
  });
  await scenario("F-L-7 a statement of nothing is refused", async () => {
    refused(verifyWith(flatBatch(), ["--ack-batch-sells-less", "0"]), "VERIFY_MISMATCH", "stating 0");
  });

  // ---- the sale, then BB2
  const sale = await r.safeCall(safe, plain(batch.multiSend, batch.data, 1, 0n, saleGas));
  assert(sale.status === "success", "the sale");
  const proceeds = await balance(USDC, safe);
  assert(proceeds === BigInt(batch.expectedOut), "the sale paid other than its math");
  const fee = feeOf(proceeds, 250n);
  console.log(`  the sale paid ${proceeds} raw USDC, so the fee is ${fee} raw`);

  const planObject = (o: Record<string, unknown> = {}) => ({ name: "Kairo Reborn", symbol: "KAIRO2", payoutWallet: TEAM, feeBps: 250, feeWallet: FEE_WALLET, migration: mig, migrationDeployTx: deployTx, safe, portal, saleTx: sale.transactionHash, slippageMarginBps: 50, alloc: [10_000, 0, 0, 0], maxSeedQuoteRaw: "1000000", maxLaunchFeeRaw: "2000000", deadlineWindowSeconds: "3600", snipeList: [], allowedModules: r.allowedModules, ...o });
  const step7 = (o: unknown, plan: Record<string, unknown> = {}, extra: string[] = []) => tool("check-launch", ["--step7", write(o), "--plan", write(planObject(plan)), ...extra]);
  const flatFee = (data: Hex, o: Record<string, unknown> = {}) => ({ to: USDC, value: "0", data, operation: 0, ...o });
  /**
   * The launch's calldata for what the Safe holds now, approved. `leave` stays in the Safe. R9-09: with `measure`, its safeTxGas is 1.2x
   * its gas through the Safe here; otherwise a plausible one, for cases refused before check-launch's simulation.
   */
  const launchFile = async (leave = 0n, measure = false) => {
    const held = await balance(USDC, safe);
    const m = await mineLaunch(r, safe, { name: "Kairo Reborn", symbol: "KAIRO2" });
    const [terms, seed, , launchFee, price] = await client.readContract({ address: portal, abi: PORTAL, functionName: "previewTerms", args: [USDC, 100, 100, [10_000, 0, 0, 0]] });
    const buy = held - seed - launchFee - leave;
    await r.safeExec(safe, USDC, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [portal, held] }), "approve");
    const curve = openingBuyCurve({ token: m.token, quote: USDC, priceUsd: price, decimals: 6, seed, openingBuy: buy, buyTaxBps: 100 });
    const data = encodeFunctionData({ abi: PORTAL_LAUNCH, functionName: "launch", args: [{ name: "Kairo Reborn", symbol: "KAIRO2", tokenSalt: m.tokenSalt, hookSalt: m.hookSalt, partsSalt: m.partsSalt, buyTaxBps: 100, sellTaxBps: 100, alloc: [10_000, 0, 0, 0], quote: USDC, payout: { mode: 0, wallet: TEAM, split: [], provider: `0x${"0".repeat(64)}`, subject: 0n }, snipeList: [], openingBuyQuote: buy, openingBuyRecipient: safe, minTokensOut: curve.tokensOut, devLock: { lockBps: 0, firstUnlockAfter: 0, interval: 0, count: 0 }, maxSeedQuote: seed, expectedTermsHash: terms, deadline: (await client.getBlock()).timestamp + 3600n, maxLaunchFee: launchFee }] });
    const safeTxGas = measure ? (await r.safeTxGasFor(safe, plain(portal, data))).safeTxGas : 12_000_000n;
    return { data, token: m.token, safeTxGas, file: write({ to: portal, value: "0", data, operation: 0, safeTxGas: safeTxGas.toString() }) };
  };
  const check = (file: string, plan: Record<string, unknown>, extra: string[] = []) => tool("check-launch", ["--tx", file, "--plan", write(planObject(plan)), ...extra]);
  const pay = async (to: Address, amount: bigint) => (await r.safeExec(safe, USDC, transferData(to, amount), "a transfer")).transactionHash;

  await scenario("BB2-1 the correct fee passes at step 7, is what --fee-expected wrote, and carries through the launch to PLAN OK", async () => {
    const expectedFile = join(tmp, "expected.json");
    const expected = tool("check-launch", ["--fee-expected", "--plan", write(planObject()), "--json", expectedFile]);
    assert(expected.status === 0 && expected.stdout.includes("NOT CHECKED YET"), `--fee-expected: exit ${expected.status}, ${expected.stderr.slice(0, 240)}`);
    const proposed = JSON.parse(readFileSync(expectedFile, "utf8"));
    assert(proposed.data === transferData(FEE_WALLET, fee), "--fee-expected wrote something else");
    const ok = tool("check-launch", ["--step7", expectedFile, "--plan", write(planObject())]);
    assert(ok.status === 0 && ok.stdout.includes("CHECK-LAUNCH STEP 7 OK"), `step 7: exit ${ok.status}, ${ok.stderr.slice(0, 300)}`);
    assert(ok.stdout.includes(`= ${(Number(fee) / 1e6).toString()} USDC`) && ok.stdout.includes("safeTxHash"), "the summary should state the fee and the hash");
    const feeTx = (await r.safeExec(safe, USDC, proposed.data, "the fee")).transactionHash;
    assert((await balance(USDC, FEE_WALLET)) === fee, "the fee wallet");
    const l = await launchFile(0n, true);
    const passed = check(l.file, { feeTx });
    assert(passed.status === 0, `the launch: exit ${passed.status}, ${passed.stderr.slice(0, 300)}`);
    assert(passed.stdout.includes(`Migration fee: 2.5% (250 bps) to ${FEE_WALLET}. It left the Safe in ${feeTx}: exactly ${(Number(fee) / 1e6).toString()} USDC to the plan's fee wallet.`), "the summary should state the fee was traced");
    assert(passed.stdout.split("\n").includes(`Migration fee: 2.5% (250 bps) to ${FEE_WALLET}`), "the fee line isn't printed on its own line");
    const landed = await r.safeCall(safe, plain(portal, l.data, 0, 0n, l.safeTxGas));
    const plan = tool("plan-step10", ["--migration", mig, "--new-token", l.token, "--new-tokens-held", (await balance(l.token, safe)).toString(), "--safe", safe, "--portal", portal, "--migration-deploy-tx", deployTx, "--sale-tx", sale.transactionHash, "--launch-tx", landed.transactionHash]);
    assert(plan.status === 0 && plan.stdout.includes("PLAN OK"), `plan: exit ${plan.status}, ${plan.stderr.slice(0, 300)}`);
  });

  await scenario("BB2-2 a wrong recipient: refused before signing, and refused at the launch once executed", async () => {
    refused(step7(flatFee(transferData(STRANGER, fee))), "FEE_WRONG_RECIPIENT", "step 7");
    const feeTx = await pay(STRANGER, fee);
    refused(check((await launchFile()).file, { feeTx }), "FEE_WRONG_RECIPIENT", "the launch");
  });

  await scenario("BB2-3 a wrong amount, one raw unit high: refused before signing, and refused at the launch once executed", async () => {
    refused(step7(flatFee(transferData(FEE_WALLET, fee + 1n))), "FEE_WRONG_AMOUNT", "step 7");
    const feeTx = await pay(FEE_WALLET, fee + 1n);
    refused(check((await launchFile()).file, { feeTx }), "FEE_WRONG_AMOUNT", "the launch");
  });

  await scenario("BB2-4 a wrong amount, one raw unit low: refused before signing, and refused at the launch once executed", async () => {
    refused(step7(flatFee(transferData(FEE_WALLET, fee - 1n))), "FEE_WRONG_AMOUNT", "step 7");
    const feeTx = await pay(FEE_WALLET, fee - 1n);
    refused(check((await launchFile()).file, { feeTx }), "FEE_WRONG_AMOUNT", "the launch");
  });

  await scenario("BB2-5 a missing fee transfer before the launch is refused, and no statement gets past it", async () => {
    const swept = await launchFile();
    refused(check(swept.file, {}), "FEE_NOT_PAID", "no feeTx in the plan");
    refused(check(swept.file, {}, [`--ack-usdc-vs-sale=${fee}`]), "FEE_NOT_PAID", "swept into the buy, with the difference stated");
    refused(check(swept.file, { feeTx: `0x${"ab".repeat(32)}` }), "FEE_NOT_PAID", "a hash the chain doesn't have");
    const approve = (await r.safeExec(safe, USDC, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [STRANGER, 0n] }), "an approval")).transactionHash;
    refused(check(swept.file, { feeTx: approve }), "FEE_NOT_PAID", "a transaction that moved no USDC");
    refused(check(swept.file, { feeTx: sale.transactionHash }), "FEE_ORDER", "the sale itself");
    const held = await launchFile(fee);
    refused(check(held.file, {}, ["--ack-usdc-left", fee.toString()]), "FEE_NOT_PAID", "the fee left in the Safe, with that stated");
    refused(tool("check-launch", ["--tx", held.file, "--plan", write({ ...planObject(), feeWallet: undefined })]), "FEE_WALLET", "a plan with no fee wallet");
  });

  await scenario("BB2-6 a fee paid in another token: refused before signing, and refused at the launch once executed", async () => {
    refused(step7({ to: KAIRO, value: "0", data: transferData(FEE_WALLET, fee), operation: 0 }), "FEE_NOT_USDC", "step 7");
    await r.dealKairo(safe, fee);
    const feeTx = (await r.safeExec(safe, KAIRO, transferData(FEE_WALLET, fee), "KAIRO")).transactionHash;
    refused(check((await launchFile()).file, { feeTx }), "FEE_NOT_PAID", "the launch");
  });

  await scenario("BB2-7 a fee paid from another address: the launch refuses a stranger's transfer of the exact amount", async () => {
    // Native value is USDC on Arc, so this one balance is both the stranger's gas and the money.
    await r.raw("anvil_setBalance", [STRANGER, `0x${(fee * 2n * 10n ** 12n).toString(16)}`]);
    const theirs = await r.tx(STRANGER, USDC, transferData(FEE_WALLET, fee), "a stranger pays");
    refused(check((await launchFile()).file, { feeTx: theirs.transactionHash }), "FEE_NOT_PAID", "the launch");
  });

  await scenario("BB2-8 a fee sent as native value: refused before signing, and a native send can't stand in at the launch", async () => {
    // On Arc the native value is USDC, with 18 decimals. Measured here: whether a native send logs USDC's Transfer.
    const wei = fee * 10n ** 12n;
    refused(step7(flatFee(transferData(FEE_WALLET, fee), { value: "1" })), "NONZERO_VALUE", "value on the transfer");
    refused(step7({ to: FEE_WALLET, value: wei.toString(), data: "0x", operation: 0 }), "FEE_NOT_USDC", "a native send");
    const native = await r.safeCall(safe, plain(FEE_WALLET, "0x", 0, wei));
    assert(native.status === "success", "the native send");
    const transfers = native.logs.filter((l) => getAddress(l.address) === USDC).length;
    console.log(`       measured: a native send of ${wei} wei from the Safe logs ${transfers} event(s) from USDC, and the fee wallet holds ${await balance(USDC, FEE_WALLET)} raw`);
    assert(transfers === 0, "a native send was measured to log no Transfer from USDC, and this case rests on that");
    refused(check((await launchFile()).file, { feeTx: native.transactionHash }), "FEE_NOT_PAID", "the launch");
  });

  await scenario("BB2-9 a fee split in two is refused, whichever hash is named", async () => {
    const half = fee / 2n;
    await pay(FEE_WALLET, half);
    const second = await pay(FEE_WALLET, fee - half);
    refused(check((await launchFile()).file, { feeTx: second }), "FEE_WRONG_AMOUNT", "the second half");
  });

  await scenario("BB2-10 a fee paid twice: --step7 sees the money gone, a recorded fee stops it, and the launch refuses the shortfall", async () => {
    const feeTx = await pay(FEE_WALLET, fee);
    refused(step7(flatFee(transferData(FEE_WALLET, fee))), "SAFE_USDC_NOT_SALE", "paying again");
    refused(step7(flatFee(transferData(FEE_WALLET, fee)), { feeTx }), "FEE_TX_RECORDED", "with the fee recorded");
    refused(tool("check-launch", ["--fee-expected", "--plan", write(planObject({ feeTx }))]), "FEE_TX_RECORDED", "--fee-expected too");
    await pay(FEE_WALLET, fee);
    refused(check((await launchFile()).file, { feeTx }), "USDC_NOT_FROM_SALE", "the launch, after a second payment");
  });

  await scenario("BB2-11 another shape of step 7 is refused: DELEGATECALL, transferFrom, a refund, too little gas", async () => {
    refused(step7(flatFee(transferData(FEE_WALLET, fee), { operation: 1 })), "DELEGATECALL", "DELEGATECALL");
    refused(step7(flatFee(encodeFunctionData({ abi: parseAbi(["function transferFrom(address,address,uint256)"]), functionName: "transferFrom", args: [safe, FEE_WALLET, fee] }))), "FEE_NOT_TRANSFER", "transferFrom");
    refused(step7(flatFee(transferData(FEE_WALLET, fee), { gasPrice: "1", refundReceiver: STRANGER })), "REFUND_FIELDS", "a refund");
    refused(step7(flatFee(transferData(FEE_WALLET, fee), { safeTxGas: "1" })), "SAFE_TX_GAS", "safeTxGas");
    refused(step7(flatFee(`${transferData(FEE_WALLET, fee)}00` as Hex)), "NON_CANONICAL_CALLDATA", "trailing bytes");
  });

  // ---- HH1 (PRD v2.1): the fee is the plan's feeBps. 0 waives it: no step 7, all of the sale into the launch.
  const waivedPlan = (o: Record<string, unknown> = {}) => {
    const { feeWallet: _w, ...rest } = planObject({ feeBps: 0, ...o });
    void _w;
    return rest;
  };
  const plannerHeld = async (token: Address, launchTx: Hex, plan: Record<string, unknown>) => tool("plan-step10", ["--migration", mig, "--new-token", token, "--new-tokens-held", (await balance(token, safe)).toString(), "--safe", safe, "--portal", portal, "--migration-deploy-tx", deployTx, "--sale-tx", sale.transactionHash, "--launch-tx", launchTx, "--plan", write(plan)]);

  await scenario("HH1-1 feeBps 0 end to end: step 7 is refused as FEE_IS_ZERO, the launch spends every raw unit the sale paid, and plan-step10 says PLAN OK", async () => {
    const expected = tool("check-launch", ["--fee-expected", "--plan", write(waivedPlan())]);
    refused(expected, "FEE_IS_ZERO", "--fee-expected");
    assert(expected.stderr.includes("step 7 does not exist"), `the refusal should say there is no step 7: ${expected.stderr.slice(0, 300)}`);
    refused(step7(flatFee(transferData(FEE_WALLET, fee)), { feeBps: 0, feeWallet: undefined }), "FEE_IS_ZERO", "--step7");
    const l = await launchFile(0n, true);
    const passed = tool("check-launch", ["--tx", l.file, "--plan", write(waivedPlan())]);
    assert(passed.status === 0 && passed.stdout.includes("CHECK-LAUNCH OK"), `the launch: exit ${passed.status}, ${passed.stderr.slice(0, 300)}`);
    assert(passed.stdout.split("\n").includes("Migration fee: none (0 bps), so there is no step 7"), "the fee line isn't printed on its own line");
    assert(passed.stdout.includes("The fee is waived, so all of it goes in"), "the summary should say all of the sale goes in");
    // Built as if 2.5% had been taken, with that 2.5% stated as left in the Safe: refused, because a waived fee means the launch takes it all.
    const short = await launchFile(fee);
    refused(tool("check-launch", ["--tx", short.file, "--plan", write(waivedPlan()), "--ack-usdc-left", fee.toString()]), "USDC_NOT_FROM_SALE", "a zero-fee launch that leaves 2.5% behind (HH2: one rule at every fee)");
    const landed = await r.safeCall(safe, plain(portal, l.data, 0, 0n, l.safeTxGas));
    assert(landed.status === "success", "the launch");
    const plan = await plannerHeld(l.token, landed.transactionHash, waivedPlan());
    assert(plan.status === 0 && plan.stdout.includes("PLAN OK"), `plan: exit ${plan.status}, ${plan.stderr.slice(0, 300)}`);
    assert(plan.stdout.split("\n").some((x) => x.trim() === "Migration fee: none (0 bps), so there is no step 7"), "plan-step10 didn't print the fee line");
  });

  await scenario("HH1-2 feeBps 500 end to end: --fee-expected writes exactly 5%, step 7 passes, the launch and plan-step10 pass; 250's amount is refused", async () => {
    const fee500 = feeOf(proceeds, 500n);
    const expectedFile = join(tmp, "expected500.json");
    const expected = tool("check-launch", ["--fee-expected", "--plan", write(planObject({ feeBps: 500 })), "--json", expectedFile]);
    assert(expected.status === 0, `--fee-expected: exit ${expected.status}, ${expected.stderr.slice(0, 240)}`);
    assert(expected.stdout.split("\n").includes(`Migration fee: 5% (500 bps) to ${FEE_WALLET}`), "no fee line");
    assert(JSON.parse(readFileSync(expectedFile, "utf8")).data === transferData(FEE_WALLET, fee500), "--fee-expected wrote something other than 5%");
    refused(step7(flatFee(transferData(FEE_WALLET, fee)), { feeBps: 500 }), "FEE_WRONG_AMOUNT", "the 2.5% amount under a 5% plan");
    const ok = step7(flatFee(transferData(FEE_WALLET, fee500)), { feeBps: 500 });
    assert(ok.status === 0 && ok.stdout.includes("CHECK-LAUNCH STEP 7 OK"), `step 7: exit ${ok.status}, ${ok.stderr.slice(0, 300)}`);
    const feeTx = await pay(FEE_WALLET, fee500);
    const l = await launchFile(0n, true);
    const passed = check(l.file, { feeBps: 500, feeTx });
    assert(passed.status === 0, `the launch: exit ${passed.status}, ${passed.stderr.slice(0, 300)}`);
    refused(check(l.file, { feeBps: 250, feeTx }), "FEE_WRONG_AMOUNT", "the same launch under a 2.5% plan");
    const landed = await r.safeCall(safe, plain(portal, l.data, 0, 0n, l.safeTxGas));
    const plan = await plannerHeld(l.token, landed.transactionHash, planObject({ feeBps: 500, feeTx }));
    assert(plan.status === 0 && plan.stdout.includes("PLAN OK"), `plan: exit ${plan.status}, ${plan.stderr.slice(0, 300)}`);
  });

  await scenario("HH1-3 a waived migration with a USDC transfer out of the Safe before the launch is refused, at the launch check and at plan-step10, even one raw unit", async () => {
    await pay(STRANGER, 1n);
    const l = await launchFile(0n, true);
    refused(tool("check-launch", ["--tx", l.file, "--plan", write(waivedPlan())]), "FEE_WAIVED_USDC_OUT", "check-launch --tx");
    refused(tool("check-launch", ["--tx", l.file, "--plan", write(waivedPlan()), "--ack-usdc-vs-sale=-1"]), "FEE_WAIVED_USDC_OUT", "with the difference stated");
    const landed = await r.safeCall(safe, plain(portal, l.data, 0, 0n, l.safeTxGas));
    assert(landed.status === "success", "the launch");
    refused(await plannerHeld(l.token, landed.transactionHash, waivedPlan()), "FEE_WAIVED_USDC_OUT", "plan-step10");
  });

  await scenario("HH1-4 a 2.5% fee paid out under a plan that says waived is refused: the waived plan can't be told about it, and stating it is refused", async () => {
    const feeTx = await pay(FEE_WALLET, fee);
    const l = await launchFile(0n, true);
    refused(tool("check-launch", ["--tx", l.file, "--plan", write(waivedPlan())]), "FEE_WAIVED_USDC_OUT", "the waived plan");
    refused(tool("check-launch", ["--tx", l.file, "--plan", write(waivedPlan({ feeWallet: FEE_WALLET, feeTx }))]), "FEE_FIELDS_AT_ZERO", "a waived plan naming the fee wallet and feeTx");
    refused(tool("check-launch", ["--tx", l.file, "--plan", write(waivedPlan({ feeTx }))]), "FEE_FIELDS_AT_ZERO", "a waived plan naming feeTx");
    // Paid and stated as paid, it passes.
    const passed = check(l.file, { feeTx });
    assert(passed.status === 0, `the paid plan: exit ${passed.status}, ${passed.stderr.slice(0, 300)}`);
  });

  await scenario("HH1-5 feeBps out of range or missing is refused by name, in every step-7 and step-8 mode", async () => {
    const l = await launchFile();
    const { feeBps: _b, ...noBps } = planObject();
    void _b;
    for (const [plan, c] of [[noBps, "FEE_FIELDS_AT_ZERO"], [planObject({ feeBps: 501 }), "FEE_BPS_OUT_OF_RANGE"], [planObject({ feeBps: -1 }), "FEE_BPS_OUT_OF_RANGE"], [planObject({ feeBps: 2.5 }), "FEE_BPS_OUT_OF_RANGE"], [planObject({ feeBps: "250" }), "FEE_BPS_OUT_OF_RANGE"]] as const) {
      refused(tool("check-launch", ["--tx", l.file, "--plan", write(plan)]), c, `--tx, ${c}`);
      refused(tool("check-launch", ["--fee-expected", "--plan", write(plan)]), c, `--fee-expected, ${c}`);
      refused(tool("bundle-sell", bundleArgs(["--plan", write(plan)])), c, `bundle-sell, ${c}`);
    }
  });

  await scenario("HH1-6 (tools audit round 1, M-2) the fee announced at step 4 is required after step 3, and a plan edited to another fee is refused", async () => {
    const l = await launchFile();
    refused(tool("check-launch", ["--tx", l.file, "--plan", write(planObject())], { noAnnounce: true }), "FEE_BPS_REQUIRED", "check-launch --tx without --fee-bps");
    refused(tool("check-launch", ["--fee-expected", "--plan", write(planObject({ feeBps: 500 })), "--fee-bps", "250"]), "FEE_BPS_MISMATCH", "step 7 on a plan edited from the announced 2.5% to 5%");
    refused(tool("check-launch", ["--tx", l.file, "--plan", write(waivedPlan()), "--fee-bps", "250"]), "FEE_BPS_MISMATCH", "a plan edited from the announced 2.5% to waived");
    refused(tool("bundle-sell", bundleArgs(["--plan", write(planObject()), "--fee-bps", "0"])), "FEE_BPS_MISMATCH", "bundle-sell, announced waived, plan 2.5%");
    refused(tool("bundle-sell", bundleArgs(["--plan", write(planObject())]), { noAnnounce: true }), "FEE_BPS_REQUIRED", "bundle-sell without it");
    // Tools audit round 2, L-4: build-launch and plan-step10 too, end to end.
    refused(tool("build-launch", ["--plan", write(planObject()), "--salts", write({}), "--out", join(tmp, "x.json"), "--fee-bps", "500"]), "FEE_BPS_MISMATCH", "build-launch");
    refused(tool("build-launch", ["--plan", write(planObject()), "--salts", write({}), "--out", join(tmp, "x.json")], { noAnnounce: true }), "FEE_BPS_REQUIRED", "build-launch without it");
    const p10 = ["--migration", mig, "--new-token", USDC, "--new-tokens-held", "1", "--safe", safe, "--portal", portal, "--migration-deploy-tx", deployTx, "--sale-tx", sale.transactionHash, "--launch-tx", sale.transactionHash, "--plan", write(planObject())];
    refused(tool("plan-step10", [...p10, "--fee-bps", "0"]), "FEE_BPS_MISMATCH", "plan-step10");
    refused(tool("plan-step10", p10, { noAnnounce: true }), "FEE_BPS_REQUIRED", "plan-step10 without it");
  });

  await scenario("HH1-7 (tools audit round 1, M-1) waived: a USDC transfer out after the sale is stated exactly and the Safe made whole, and only then does the launch pass", async () => {
    const out = await pay(STRANGER, 5_000_000n);
    const l = await launchFile(0n, true);
    // Out, not stated: refused. Stated, but the launch takes 5 USDC less than the sale: refused, whatever else is stated.
    refused(tool("check-launch", ["--tx", l.file, "--plan", write(waivedPlan())]), "FEE_WAIVED_USDC_OUT", "unstated");
    refused(tool("check-launch", ["--tx", l.file, "--plan", write(waivedPlan()), "--ack-usdc-out", `${out}:5000000`, "--ack-usdc-vs-sale=-5000000"]), "USDC_NOT_FROM_SALE", "stated, not made whole (HH2: the shortfall is refused by the one spend rule)");
    refused(tool("check-launch", ["--tx", l.file, "--plan", write(waivedPlan()), "--ack-usdc-out", `${out}:4999999`]), "FEE_WAIVED_USDC_OUT", "stated with the wrong amount");
    // A fee paid under a waived plan can't be stated away either: the money is gone.
    // Made whole: the 5 USDC comes back, the launch is rebuilt for the whole sale, and with the transfer stated it passes, and step 9 plans.
    await r.fundUsdc(safe, 5_000_000n);
    const whole = await launchFile(0n, true);
    refused(tool("check-launch", ["--tx", whole.file, "--plan", write(waivedPlan())]), "FEE_WAIVED_USDC_OUT", "made whole, the transfer still unstated");
    const passed = tool("check-launch", ["--tx", whole.file, "--plan", write(waivedPlan()), "--ack-usdc-out", `${out}:5000000`]);
    assert(passed.status === 0 && passed.stdout.includes(`STATED BY HAND: --ack-usdc-out ${out}:5000000`), `made whole and stated: exit ${passed.status}, ${passed.stderr.slice(0, 300)}`);
    refused(tool("check-launch", ["--tx", whole.file, "--plan", write(planObject({ feeTx: out })), "--ack-usdc-out", `${out}:5000000`]), "FEE_WAIVED_USDC_OUT", "--ack-usdc-out under a paid plan");
    const landed = await r.safeCall(safe, plain(portal, whole.data, 0, 0n, whole.safeTxGas));
    const step9 = async (extra: string[]) => tool("plan-step10", ["--migration", mig, "--new-token", whole.token, "--new-tokens-held", (await balance(whole.token, safe)).toString(), "--safe", safe, "--portal", portal, "--migration-deploy-tx", deployTx, "--sale-tx", sale.transactionHash, "--launch-tx", landed.transactionHash, "--plan", write(waivedPlan()), ...extra]);
    refused(await step9([]), "FEE_WAIVED_USDC_OUT", "plan-step10, unstated");
    const planned = await step9(["--ack-usdc-out", `${out}:5000000`]);
    assert(planned.status === 0 && planned.stdout.includes("PLAN OK"), `plan-step10, stated: exit ${planned.status}, ${planned.stderr.slice(0, 300)}`);
  });

  const failed = results.filter((x) => !x[1]);
  console.log(`\nprove:fee: ${results.length - failed.length} of ${results.length} passed.`);
  if (failed.length > 0) process.exitCode = 1;
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  })
  .finally(() => endRig(() => rmSync(tmp, { recursive: true, force: true })));
