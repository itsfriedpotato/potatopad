/**
 * AA2: holds bundle-sell to real swaps. On arc-anvil's fork of Arc: real KAIRO and its pool, a deployed ArgusMigration, real Safes. The
 * printed batch is sent through the Safe's real execTransaction, with its owners' approvals. Everything goes to the local fork.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encodeDeployData, encodeFunctionData, getAddress, parseAbi, type Abi, type Address, type Hex } from "viem";
import { checkSale } from "../src/own-launch.js";
import { parseSafeTxFile, type SafeCall } from "../src/safe-tx.js";
import { assert, DEPLOYER, ERC20, HOLDER, KAIRO, KAIRO_POOL, MIG, ROUTER, SAFE_ABI, SAFE_L2_130, SAFE_L2_150, startRig, endRig } from "./arc-rig.js";
import { USDC } from "./portal9-line.js";

const tmp = mkdtempSync(join(tmpdir(), "bundle-sell-"));
let cases = 0;
const pass = (name: string) => console.log(`  ok ${String(++cases).padStart(2)}. ${name}`);
const M_READ = parseAbi(["function phase() view returns (uint8)", "function withdrawnAmount() view returns (uint256)"]);

async function main() {
  const r = await startRig();
  const { client, tool, balance, portal } = r;
  const safe = r.firstSafe;
  const phaseOf = (mig: Address) => client.readContract({ address: mig, abi: M_READ, functionName: "phase" });
  const { mig, deployTx, deposit } = await r.newOpenMigration(safe);
  const args = (m: Address, s: Address, d: Hex, extra: string[] = []) => ["--migration", m, "--safe", s, "--portal", portal, "--migration-deploy-tx", d, "--recent-reference-blocks", "1", ...extra];
  const refused = (res: ReturnType<typeof tool>, what: string, code: string) => assert(res.status === 2 && res.stderr.includes(code), `${what}: exit ${res.status}, wanted 2 and ${code}. ${res.stderr}${res.stdout.slice(0, 400)}`);

  // ---- refusals
  refused(tool("bundle-sell", args(mig, safe, deployTx)), "too early", "DEPOSIT_WINDOW_OPEN");
  pass("too early, inside the deposit window: DEPOSIT_WINDOW_OPEN");
  await r.passWindow();

  const otherSafe = await r.newSafe();
  refused(tool("bundle-sell", args(mig, otherSafe, deployTx)), "--safe isn't the pinned Safe", "SAFE_NOT_PINNED");
  pass("--safe isn't the pinned owner Safe: SAFE_NOT_PINNED (DD2)");
  const strangerMig = await r.tx(DEPLOYER, null, encodeDeployData({ abi: MIG.abi as Abi, bytecode: MIG.bytecode.object, args: [KAIRO, USDC, KAIRO_POOL, portal, otherSafe, 86_400n, 90n * 86400n, 2500, 30n * 86400n] } as never), "a migration owned by another Safe");
  refused(tool("bundle-sell", args(getAddress(strangerMig.contractAddress!), otherSafe, strangerMig.transactionHash)), "owned by another Safe, stated as --safe", "SAFE_NOT_PINNED");
  pass("a migration owned by another Safe, that Safe stated: SAFE_NOT_PINNED (DD2)");
  await r.setLineSafe(otherSafe);
  refused(tool("bundle-sell", args(mig, safe, deployTx)), "the live line names another Safe", "LINE_SAFE_NOT_PINNED");
  await r.setLineSafe(safe);
  pass("the line's admin Safe isn't the pinned Safe (rewritten on the fork): LINE_SAFE_NOT_PINNED (DD2)");

  // ---- DD3: the plan must state the Safe's modules exactly
  const planWith = (mods: unknown) => {
    const path = join(tmp, `plan-${Math.random().toString(16).slice(2)}.json`);
    writeFileSync(path, JSON.stringify(mods === undefined ? {} : { allowedModules: mods }));
    return path;
  };
  refused(tool("bundle-sell", args(mig, safe, deployTx), { noPlan: true }), "no --plan", "MODULES_NOT_STATED");
  refused(tool("bundle-sell", args(mig, safe, deployTx, ["--plan", planWith(undefined)])), "a plan with no allowedModules", "MODULES_NOT_STATED");
  refused(tool("bundle-sell", args(mig, safe, deployTx, ["--plan", planWith([])])), "[] while two are enabled", "MODULES_NOT_STATED");
  refused(tool("bundle-sell", args(mig, safe, deployTx, ["--plan", planWith(r.allowedModules.slice(0, 1))])), "one of the two stated", "MODULES_NOT_STATED");
  pass(`DD3 on the real Safe (${r.allowedModules.length} modules): no --plan, no field, [] and one of the two are each MODULES_NOT_STATED`);
  refused(tool("bundle-sell", args(strangerMig.contractAddress! as Address, safe, strangerMig.transactionHash)), "right --safe, other migration", "OWNER_NOT_SAFE");
  pass("a real migration whose owner isn't this Safe: OWNER_NOT_SAFE");

  const lookAlike = getAddress(strangerMig.contractAddress!); // any contract that isn't Safe's
  refused(tool("bundle-sell", args(mig, safe, deployTx, ["--multi-send", lookAlike])), "wrong MultiSend", "MULTISEND_NOT_CANONICAL");
  pass("a MultiSend that isn't canonical: MULTISEND_NOT_CANONICAL");
  const CALL_ONLY_141 = getAddress("0x9641d764fc13c8B624c04430C7356C1C7C8102e2");
  const realCode = (await client.getCode({ address: CALL_ONLY_141 }))!;
  await r.raw("anvil_setCode", [CALL_ONLY_141, `${realCode}00`]);
  refused(tool("bundle-sell", args(mig, safe, deployTx)), "canonical address, other code", "MULTISEND_NOT_CANONICAL");
  await r.raw("anvil_setCode", [CALL_ONLY_141, realCode]);
  pass("the canonical address with other code: MULTISEND_NOT_CANONICAL");

  // ---- a stranger's dust in the Safe
  let id = (await r.raw("evm_snapshot", [])) as Hex;
  await r.tx(HOLDER, KAIRO, encodeFunctionData({ abi: ERC20, functionName: "transfer", args: [safe, 1n] }), "dust to the Safe");
  refused(tool("bundle-sell", args(mig, safe, deployTx)), "Safe already holds KAIRO", "SAFE_HOLDS_KAIRO");
  const withDust = tool("bundle-sell", args(mig, safe, deployTx, ["--ack-safe-kairo", "1"]));
  assert(withDust.status === 0 && withDust.stdout.includes("STATED BY HAND: --ack-safe-kairo 1"), `the stated dust should pass: ${withDust.stderr}`);
  await r.raw("evm_revert", [id]);
  pass("a stranger's KAIRO already in the Safe: SAFE_HOLDS_KAIRO, and the exact statement passes");

  // ---- a sell ahead of the read, past the 5% limit
  id = (await r.raw("evm_snapshot", [])) as Hex;
  await r.whaleSells(13n * 10n ** 24n);
  const below = tool("bundle-sell", args(mig, safe, deployTx));
  refused(below, "a sell ahead of the read", "BELOW_REFERENCE");
  await r.raw("evm_revert", [id]);
  pass("a large sell ahead of the read: BELOW_REFERENCE, so the 5% limit stands");

  // ---- the happy path
  const jsonPath = join(tmp, "bundle.json");
  const builderPath = join(tmp, "builder.json");
  const happy = tool("bundle-sell", args(mig, safe, deployTx, ["--json", jsonPath, "--builder-json", builderPath]));
  assert(happy.status === 0, `the good batch should pass: exit ${happy.status}, ${happy.stderr}${happy.stdout}`);
  assert(!happy.stdout.includes("NOT PINNED") && happy.stdout.includes("Pinned (PRD v1.9 DD2)") && happy.stdout.includes("modules (DD3)"), "DD2/DD3: the pins and the module set are printed, and nothing says unpinned");
  assert(happy.stdout.includes("NOT FOR SIGNING"), "a shortened reference must print NOT FOR SIGNING");
  const out = JSON.parse(readFileSync(jsonPath, "utf8"));
  assert(getAddress(out.multiSend) === CALL_ONLY_141 && out.operation === 1, "the batch should be a DELEGATECALL to Safe's 1.4.1 CallOnly");
  assert(out.legs.length === 3, "three legs");
  const builder = JSON.parse(readFileSync(builderPath, "utf8"));
  assert(builder.transactions.length === 3 && builder.transactions.every((t: { value: string; contractMethod: unknown; data: string }, i: number) => t.value === "0" && t.contractMethod === null && t.data === out.legs[i].data), "the builder JSON must carry the same three legs");
  pass(`the batch: MultiSendCallOnly, three legs, minOut ${out.minOut}, ${out.belowReferenceBps} bps below the reference, 2 of 2 owners`);
  const batch: SafeCall = { to: out.multiSend, value: 0n, data: out.data, operation: 1, safeTxGas: 0n, baseGas: 0n, gasPrice: 0n, gasToken: "0x0000000000000000000000000000000000000000", refundReceiver: "0x0000000000000000000000000000000000000000" };

  // ---- the printed hash is the Safe's own
  const nonce = await client.readContract({ address: safe, abi: SAFE_ABI, functionName: "nonce" });
  const hash = await client.readContract({ address: safe, abi: SAFE_ABI, functionName: "getTransactionHash", args: [batch.to, 0n, batch.data, 1, 0n, 0n, 0n, batch.gasToken, batch.refundReceiver, nonce] });
  assert(hash === out.safeTxHash, "the printed safeTxHash isn't the Safe's own");
  pass("the printed safeTxHash is the one the Safe computes for this nonce");

  // ---- min-out: a real sell after the read, past the 1% floor, takes the whole batch down
  id = (await r.raw("evm_snapshot", [])) as Hex;
  await r.whaleSells(13n * 10n ** 24n);
  const usdcBefore = await balance(USDC, safe);
  const contractBefore = await balance(KAIRO, mig);
  const nonceBefore = await client.readContract({ address: safe, abi: SAFE_ABI, functionName: "nonce" });
  const failed = await r.safeCall(safe, batch);
  assert(failed.status === "reverted", "the batch should revert when the sale pays under minOut");
  assert((await phaseOf(mig)) === 1 && (await balance(KAIRO, mig)) === contractBefore && (await balance(KAIRO, safe)) === 0n && (await balance(USDC, safe)) === usdcBefore, "a reverted batch must move nothing");
  assert((await client.readContract({ address: safe, abi: SAFE_ABI, functionName: "nonce" })) === nonceBefore, "a reverted execution shouldn't use the nonce");
  await r.raw("evm_revert", [id]);
  pass("a real sell after the read, past the 1% floor: the printed batch reverts as a whole, still Open, nothing moved");

  // ---- KAIRO sent to the migration between the read and the execution
  id = (await r.raw("evm_snapshot", [])) as Hex;
  await r.tx(HOLDER, KAIRO, encodeFunctionData({ abi: ERC20, functionName: "transfer", args: [mig, 1n] }), "a donation to the migration");
  const raced = await r.safeCall(safe, batch);
  assert(raced.status === "success", "the batch should still run");
  assert((await balance(KAIRO, safe)) === 1n, "the donated unit should stay in the Safe");
  const withdrawnRaced = await client.readContract({ address: mig, abi: M_READ, functionName: "withdrawnAmount" });
  const saleArgs = { hash: raced.transactionHash, status: "success" as const, blockNumber: raced.blockNumber, transactionIndex: raced.transactionIndex, logs: raced.logs.map((l) => ({ address: l.address, topics: l.topics, data: l.data, logIndex: l.logIndex })), owner: safe, sourcePool: KAIRO_POOL, oldToken: KAIRO, quoteToken: USDC, poolToken0: USDC, withdrawnAmount: withdrawnRaced, totalDeposited: deposit, phaseAtSaleBlock: 2, launch: { blockNumber: raced.blockNumber + 1n, transactionIndex: 0 } };
  let threw = "";
  try {
    checkSale(saleArgs);
  } catch (error) {
    threw = (error as Error).message;
  }
  assert(threw.includes("SALE_TX"), "step 9 should refuse an unstated difference");
  assert(checkSale({ ...saleArgs, ackBelowWithdrawn: 1n }) > 0n, "the stated difference should pass");
  await r.raw("evm_revert", [id]);
  pass("KAIRO sent to the migration after the read: it stays in the Safe, SALE_TX until stated exactly, then accepted");

  // ---- executing it
  const usdcStart = await balance(USDC, safe);
  const done = await r.safeCall(safe, batch);
  assert(done.status === "success", "the batch reverted");
  assert((await phaseOf(mig)) === 2, "the phase should be Withdrawn");
  assert((await balance(KAIRO, safe)) === 0n && (await balance(KAIRO, mig)) === 0n, "no KAIRO should be left");
  const gained = (await balance(USDC, safe)) - usdcStart;
  assert(gained >= BigInt(out.minOut) && gained === BigInt(out.expectedOut), `the Safe gained ${gained}, expected exactly ${out.expectedOut}`);
  assert((await client.readContract({ address: KAIRO, abi: ERC20, functionName: "allowance", args: [safe, ROUTER] })) === 0n, "no allowance should be left");
  assert((await client.readContract({ address: mig, abi: M_READ, functionName: "withdrawnAmount" })) === deposit, "withdrawnAmount");
  assert(checkSale({ hash: done.transactionHash, status: "success", blockNumber: done.blockNumber, transactionIndex: done.transactionIndex, logs: done.logs.map((l) => ({ address: l.address, topics: l.topics, data: l.data, logIndex: l.logIndex })), owner: safe, sourcePool: KAIRO_POOL, oldToken: KAIRO, quoteToken: USDC, poolToken0: USDC, withdrawnAmount: deposit, totalDeposited: deposit, phaseAtSaleBlock: 2, launch: { blockNumber: done.blockNumber + 1n, transactionIndex: 0 } }) === gained, "plan-step10's reading of the sale");
  pass(`the printed batch through the real Safe: Withdrawn, Safe 0 KAIRO, contract 0 KAIRO, ${gained} raw USDC, exactly the math and >= minOut, and step 9 reads it as the sale`);
  refused(tool("bundle-sell", args(mig, safe, deployTx)), "already withdrawn", "WRONG_PHASE");
  pass("already Withdrawn: WRONG_PHASE");

  // ---- the other Safe versions, each with the CallOnly its version maps to
  for (const [singleton, want] of [[SAFE_L2_130, "0x40A2aCCbd92BCA938b02010E17A5b8929b49130D"], [SAFE_L2_150, "0xA83c336B20401Af773B6219BA5027174338D1836"]] as const) {
    // DD2: only the pinned Safe passes, so the real Safe's proxy is pointed at this version's singleton on the fork, then restored.
    const restore = await r.setSafeSingleton(singleton);
    const s = safe;
    const v = await client.readContract({ address: s, abi: SAFE_ABI, functionName: "VERSION" });
    const o = await r.newOpenMigration(s);
    await r.passWindow();
    const json = join(tmp, `bundle-${v}.json`);
    const res = tool("bundle-sell", args(o.mig, s, o.deployTx, ["--json", json]));
    assert(res.status === 0, `Safe ${v}: exit ${res.status}, ${res.stderr}`);
    const parsed = JSON.parse(readFileSync(json, "utf8"));
    assert(getAddress(parsed.multiSend) === getAddress(want), `Safe ${v} picked ${parsed.multiSend}`);
    const rr = await r.safeCall(s, { to: parsed.multiSend, value: 0n, data: parsed.data, operation: 1, safeTxGas: 0n, baseGas: 0n, gasPrice: 0n, gasToken: "0x0000000000000000000000000000000000000000", refundReceiver: "0x0000000000000000000000000000000000000000" });
    assert(rr.status === "success" && (await balance(KAIRO, s)) === 0n && (await phaseOf(o.mig)) === 2, `Safe ${v}: the batch`);
    pass(`Safe v${v}: passes, and its printed batch executes, through ${parsed.multiSend}`);
    await restore();
  }

  // ---- the file form is one a builder export can't be read as a launch
  let fileRefused = false;
  try {
    parseSafeTxFile(readFileSync(builderPath, "utf8"), { chainId: 5042, safe });
  } catch {
    fileRefused = true;
  }
  assert(fileRefused, "a three-leg builder file must not parse as one transaction");
  pass("the builder file's three legs can't be mistaken for one transaction");
  console.log(`\nprove:bundle-sell: ${cases} of ${cases} passed.`);
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  })
  .finally(() => endRig(() => rmSync(tmp, { recursive: true, force: true })));
