/**
 * PRD v1.9 DD4 (O8): a full fork rehearsal of the KAIRO migration, on the LIVE Portal 9 line and the REAL owner Safe, run as an
 * operator runs it. Re-runnable on launch day:
 *
 *   ARC_RPC_URL=... npm run rehearse:live -- --fee-bps N [--block N] [--out dir] [--skip-table]
 *
 * --fee-bps (HH1, PRD v2.1) is required, 0 to 500 (src/fee.ts): the fee the rehearsal's plan states and the turnout table uses. With 0
 * the fee is waived: step 7 doesn't run, the tools are shown refusing it (FEE_IS_ZERO) and refusing a waived plan that names a fee
 * wallet (FEE_FIELDS_AT_ZERO), and the launch spends everything the sale paid.
 *
 * --skip-table (development only) and a re-used proofs.json in --out are reported as skipped, and the exit code is then 2, not 0.
 *
 * What it does, in runbook order (PRD v1.9 section 5):
 *   0. Forks Arc at a recent block (default: the head less 5, read from ARC_RPC_URL) with arc-anvil, behind the read-only relay.
 *   1. Re-measures the pool and section 4's table at that block (step 1), by real sales and launches on throwaway fork states.
 *   2. Snapshots KAIRO at that block with tools/migrate-snapshot, arc-chain's exclusions and --other-lp include (O13), then runs
 *      classify-holders on the snapshot's holder-contracts.csv with holder-review.kairo.csv (R9-19, R9-07). Read-only, against
 *      ARC_RPC_URL itself, as the operator runs them.
 *   3. Deploys ArgusMigration through script/DeployArgusMigration.s.sol's chain-5042 path (forge script, broadcast to the LOCAL fork
 *      only), owner = the pinned Safe, Portal = the pinned Portal. plan-step10 --preflight. open-check, then openDeposits through the
 *      Safe's real execTransaction.
 *   4. Five or more real holders, impersonated on the fork, deposit with their proofs from proofs.json.
 *   5-6. Past the deposit window: preflight again, bundle-sell, each other signer's --verify-tx, the batch through execTransaction.
 *   6. HH6: the sale runs in one block with a capped attacker's trades around it: its dump before the Safe's sale and its buy-back
 *      after, in that order (automine off for that block, priority fees ordering the three transactions).
 *   6a. HH3/HH6: the checkpoint at the Safe's sale (tools/migrate-snapshot checkpoint --sale-tx, the full replay and the window's
 *      lowest balance), eligibility-root --json with HH5's lateTotal and each signer's --verify-tx, then addEligibilityRoot through
 *      execTransaction. The late claims below carry its proofs.
 *   7. Only with --fee-bps above 0: the fee to a test fee wallet: check-launch --fee-expected, --step7, through execTransaction.
 *   8. build-launch, as the operator runs it (R9-03): its salts mined at step 3, before the sale; at step 8 launch.json, the exact USDC
 *      approval and the transaction-builder export from the live balances. check-launch --approve, the approval, check-launch --tx
 *      (one signer on each file form), then the launch through execTransaction with build-launch's measured safeTxGas (R9-09). The
 *      launch's gas and its share of Arc's 16,777,216 cap are printed. Every fork transaction is sent with that cap (R9-19).
 *   9. plan-step10, then its approve and depositNewToken through execTransaction, safeTxHashes compared with the Safe's own.
 *   9. HH5: the rate is floor(C * 1e18 / (D + L)), L the root's lateTotal; outstanding and the late reserve are printed.
 *  10. On-time claims, an honest late claim paid exactly 75% of the on-time rate (late-quote's fixed number), the capped attacker, a
 *      warp past day 90, the late claim refused, burnAll, and every new token reconciled to the raw unit, the reserve included.
 * Every tool prints its pass line on the right input, and at least one wrong input per tool is refused.
 *
 * The Safe's transactions all go through its real execTransaction: its real owners approve the hash by impersonation on the fork, the
 * threshold's worth of them (src/fork-sim.ts). Its owners, threshold, modules and singleton are never changed, and no key exists. The
 * Safe's 30 USDC of protocol money stays where it is, and the tools are told so exactly (--ack-usdc-left), as on launch day.
 * Nothing is sent to ARC_RPC_URL but reads.
 */
import { withFeeBps } from "./fee-flag.js";
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { concatHex, createPublicClient, decodeFunctionData, encodeAbiParameters, encodeFunctionData, formatUnits, getAddress, http, keccak256, parseAbi, parseAbiParameters, parseEventLogs, type Abi, type Address, type Hex, type PublicClient, type TransactionReceipt } from "viem";
import { PORTAL_LAUNCH, type LaunchParams } from "../src/check-launch-lib.js";
import { launchData, launchParamsFrom, mineLaunchSalts, minTokensOutFor } from "../src/build-launch-lib.js";
import { assertWithinGasCap, execThroughSafe, FORK_TX_GAS } from "../src/fork-sim.js";
import { quoteLateClaim } from "../src/late-quote-lib.js";
import { openingBuyCurve } from "../src/launch-curve.js";
import { ARC_OWNER_SAFE, ARC_PORTAL } from "../src/migration-checks.js";
import { GUARD_SLOT, HANDLER_SLOT, MODULE_GUARD_SLOT, readModules } from "../src/safe-modules.js";
import { ARC_TX_GAS_CAP, plainCall, SAFE_ABI, safeExecutionOutcome, type SafeCall } from "../src/safe-tx.js";
import { scrubbedEnv } from "../src/rpc-relay.js";
import { exitAfterStopping, startArcFork } from "./arc-fork-node.js";
import { forgeScript, scriptEnv as sharedScriptEnv, withForkBroadcast } from "./deploy-script.js";
import { TSX_NODE } from "./children.js";
import { mineNow, rigSaltReads } from "./arc-rig.js";
import { LIVE_HOOK_FACTORY, PORTAL, TEAM } from "./portal9-line.js";
import { feeBpsFromText, feeLine, feeOf, feePercent } from "../src/fee.js";
import { addEligibilityRootData, eligibilityLeaf } from "../src/eligibility.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const contracts = resolve(root, "../../contracts-migrate");
const snapshotTool = resolve(root, "../migrate-snapshot");
const MIG = JSON.parse(readFileSync(join(contracts, "out/ArgusMigration.sol/ArgusMigration.json"), "utf8"));
const M = MIG.abi as Abi;

const KAIRO = getAddress("0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA");
const KAIRO_POOL = getAddress("0xe59c7FaDA87C866cfFC9261c4E7Cb19848f0F3Db");
const USDC = getAddress("0x3600000000000000000000000000000000000000");
const ROUTER = getAddress("0x53BF6B0684Ec7eF91e1387Da3D1a1769bC5A6F77");
const PM = getAddress("0x8366a39CC670B4001A1121B8F6A443A643e40951");
const DEAD = getAddress("0x000000000000000000000000000000000000dEaD");
const SAFE = ARC_OWNER_SAFE;
const DEPLOYER = getAddress("0x000000000000000000000000000000000000de91");
const FEE_WALLET = getAddress("0x00000000000000000000000000000000000fee01"); // a TEST fee wallet: O3's real one is M's to supply
const SCENARIO = getAddress("0x00000000000000000000000000000000000c1a1e");
const STRANGER = getAddress("0x00000000000000000000000000000000000bad01");
const URI = "ipfs://bafybeirehearsalkairosnapshotnotpublishedq11open";
const NAME = "Kairo Reborn (rehearsal)";
const SYMBOL = "KAIROR";
const DEPOSITORS_WANTED = 8; // five depositors, one late claimer, one who tries after day 90, and (HH3) one capped attacker
const TOTAL_SUPPLY_NEW = 10n ** 27n; // a Portal 9 token's supply, 1e9 whole

const ERC20 = parseAbi(["function approve(address,uint256) returns (bool)", "function balanceOf(address) view returns (uint256)", "function transfer(address,uint256) returns (bool)", "function totalSupply() view returns (uint256)", "function allowance(address,address) view returns (uint256)"]);
const ROUTER_ABI = parseAbi(["function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96)) payable returns (uint256)"]);
const EXTSLOAD = parseAbi(["function extsload(bytes32 slot) view returns (bytes32)"]);
const RECORD = parseAbi(["function launches(address token) view returns ((address hook, address escrow, address locker, address quote, bytes32 poolId, uint256 positionId, int24 tickStart, int24 tickBond, bool tokenIsToken0))"]); // the 9-field LaunchRecord, as check-launch.ts:42 reads it

let failures = 0;
/** R9-19: the real launch's gas on the fork, printed in the last line with its share of Arc's cap. */
let launchGasUsed = 0n;
const decodeLaunch = (data: Hex): LaunchParams => decodeFunctionData({ abi: PORTAL_LAUNCH, data }).args[0];
/** Tools audit round 1, L-3: anything not run is named in the last line, and the exit code is then 2, never a pass. */
const skipped: string[] = [];
/** Statements an operator supplied by hand: listed in the last line, since each is a judgment the run didn't verify. */
const stated: string[] = [];
let step = 0;
const log = (s: string) => console.log(s);
const head = (s: string) => console.log(`\n== ${++step}. ${s}`);
function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`REHEARSAL FAILED: ${message}`);
}
const fmt = (raw: bigint, d: number) => formatUnits(raw, d);

async function main() {
  const { values } = parseArgs({ options: { block: { type: "string" }, out: { type: "string" }, "skip-table": { type: "boolean" }, "ack-pool-unexplained-raw": { type: "string" }, "fee-bps": { type: "string" }, "move-safe-usdc-out": { type: "boolean" } } });
  // HH2: the fee the plan states, the turnout table's fee, and whether step 7 exists at all. Typed on the command line, as the tools take it.
  const feeBps = feeBpsFromText(values["fee-bps"]);
  const waived = feeBps === 0n;
  const feeTerms = { feeBps, feeWallet: waived ? null : FEE_WALLET };
  if (values["ack-pool-unexplained-raw"] !== undefined && !/^\d+$/.test(values["ack-pool-unexplained-raw"])) throw new Error("--ack-pool-unexplained-raw must be digits only");
  if (values["skip-table"]) skipped.push("step 1, section 4's table and the late-claim range (--skip-table)");
  const upstream = process.env.ARC_RPC_URL;
  if (!upstream) throw new Error("ARC_RPC_URL is not set, so nothing was rehearsed");
  const out = values.out ? resolve(values.out) : mkdtempSync(join(tmpdir(), "rehearse-live-"));
  mkdirSync(out, { recursive: true });
  const real = createPublicClient({ transport: http(upstream, { retryCount: 3, timeout: 60_000 }) }) as PublicClient;
  const block = values.block ? BigInt(values.block) : (await real.getBlockNumber()) - 5n;
  const blockTime = (await real.getBlock({ blockNumber: block })).timestamp;

  head(`fork Arc at block ${block} (${new Date(Number(blockTime) * 1000).toISOString()}), artifacts in ${out}; ${feeLine(feeTerms)} (--fee-bps)`);
  const { rpcUrl, client } = await startArcFork(upstream, block);
  assert((await client.getChainId()) === 5042, "not Arc");
  const raw = (method: string, params: unknown[]) => client.request({ method: method as never, params: params as never }) as Promise<unknown>;
  const send = async (from: Address, to: Address | null, data: Hex, value = 0n) => {
    // R9-19: Arc's per-transaction cap, as fork-sim sends, and asserted on every receipt.
    const hash = (await raw("eth_sendTransaction", [{ from, ...(to ? { to } : {}), data, gas: FORK_TX_GAS, ...(value ? { value: `0x${value.toString(16)}` } : {}) }])) as Hex;
    const receipt = await client.waitForTransactionReceipt({ hash, timeout: 900_000 });
    assertWithinGasCap(receipt);
    return receipt;
  };
  const tx = async (from: Address, to: Address | null, data: Hex, what: string) => {
    const r = await send(from, to, data);
    assert(r.status === "success", `${what} reverted`);
    return r;
  };
  const fuel = (who: Address) => raw("anvil_setBalance", [who, "0x3635C9ADC5DEA00000"]);
  const bal = (token: Address, who: Address) => client.readContract({ address: token, abi: ERC20, functionName: "balanceOf", args: [who] });
  const mread = <T>(mig: Address, fn: string, args: unknown[] = []) => client.readContract({ address: mig, abi: M, functionName: fn, args } as never) as Promise<T>;
  const mcall = (fn: string, args: unknown[]) => encodeFunctionData({ abi: M, functionName: fn, args } as never);
  const safeRun = async (call: SafeCall, what: string) => {
    const e = await execThroughSafe(raw as never, client, SAFE, call);
    assert(e.receipt.status === "success", `${what}: the Safe's execTransaction reverted`);
    assert(safeExecutionOutcome(e.receipt, SAFE) !== "failed-inside", `${what}: the Safe logged ExecutionFailure (the nonce is used: re-sign)`);
    const ok = parseEventLogs({ abi: parseAbi(["event ExecutionSuccess(bytes32 indexed txHash, uint256 payment)"]), logs: e.receipt.logs.filter((l) => getAddress(l.address) === SAFE) });
    assert(ok.length === 1, `${what}: the Safe logged no ExecutionSuccess`);
    log(`   executed through the real Safe's execTransaction, owners ${e.signers.join(" and ")} approving (threshold ${e.signers.length}): ${e.receipt.transactionHash}`);
    return e.receipt;
  };
  /**
   * HH6: `before`, the Safe's execTransaction of `c`, then `after`, in one block, in that order. The owners' approveHash calls are
   * mined first (they are the Safe's signatures, not part of the sale); then automine is off for one block and the three kinds are sent
   * with descending priority fees, mined together, and their order is asserted from the receipts.
   */
  const sameBlockSale = async (c: SafeCall, before: Array<{ from: Address; to: Address; data: Hex; what: string }>, after: Array<{ from: Address; to: Address; data: Hex; what: string }>) => {
    const [owners_, threshold_, nonce_] = await Promise.all([client.readContract({ address: SAFE, abi: SAFE_ABI, functionName: "getOwners" }), client.readContract({ address: SAFE, abi: SAFE_ABI, functionName: "getThreshold" }), client.readContract({ address: SAFE, abi: SAFE_ABI, functionName: "nonce" })]);
    const signers = [...owners_].map((o) => getAddress(o)).sort((x, y) => (BigInt(x) < BigInt(y) ? -1 : 1)).slice(0, Number(threshold_));
    const safeHash = await client.readContract({ address: SAFE, abi: SAFE_ABI, functionName: "getTransactionHash", args: [c.to, c.value, c.data, c.operation, c.safeTxGas, c.baseGas, c.gasPrice, c.gasToken, c.refundReceiver, nonce_] });
    for (const o of signers.slice(0, -1)) {
      await raw("anvil_impersonateAccount", [o]);
      await fuel(o);
      await tx(o, SAFE, encodeFunctionData({ abi: SAFE_ABI, functionName: "approveHash", args: [safeHash] }), "approveHash, for the sale");
    }
    const sender = signers[signers.length - 1];
    const signatures = concatHex(signers.flatMap((o) => [`0x${o.slice(2).padStart(64, "0")}` as Hex, `0x${"0".repeat(64)}` as Hex, "0x01" as Hex]));
    const input = encodeFunctionData({ abi: SAFE_ABI, functionName: "execTransaction", args: [c.to, c.value, c.data, c.operation, c.safeTxGas, c.baseGas, c.gasPrice, c.gasToken, c.refundReceiver, signatures] });
    const all = [...before.map((t) => ({ ...t, gas: 300_000n })), { from: sender, to: SAFE, data: input, what: "the bundled sale (the Safe's execTransaction)", gas: FORK_TX_GAS }, ...after.map((t) => ({ ...t, gas: 300_000n }))];
    for (const t of all) {
      await raw("anvil_impersonateAccount", [t.from]);
      await fuel(t.from);
    }
    const baseFee = (await client.getBlock()).baseFeePerGas ?? 0n;
    const hex = (v: bigint) => `0x${v.toString(16)}`;
    const hashes: Hex[] = [];
    await raw("evm_setAutomine", [false]);
    try {
      for (const [i, t] of all.entries()) {
        const tip = BigInt(all.length - i) * 10n ** 9n;
        hashes.push((await raw("eth_sendTransaction", [{ from: t.from, to: t.to, data: t.data, gas: typeof t.gas === "bigint" ? hex(t.gas) : t.gas, maxPriorityFeePerGas: hex(tip), maxFeePerGas: hex(baseFee * 2n + tip) }])) as Hex);
      }
      await raw("evm_mine", []);
    } finally {
      await raw("evm_setAutomine", [true]);
    }
    const receipts = await Promise.all(hashes.map((hash) => client.waitForTransactionReceipt({ hash, timeout: 900_000 })));
    for (const [i, r] of receipts.entries()) {
      assert(r.status === "success", `${all[i].what} reverted`);
      assertWithinGasCap(r);
    }
    assert(receipts.every((r) => r.blockNumber === receipts[0].blockNumber), "HH6: the attacker's trades and the sale aren't in one block");
    for (let i = 1; i < receipts.length; i++) assert(receipts[i].transactionIndex > receipts[i - 1].transactionIndex, `HH6: ${all[i].what} isn't after ${all[i - 1].what} in the block`);
    const saleReceipt = receipts[before.length];
    assert(safeExecutionOutcome(saleReceipt, SAFE) !== "failed-inside", "the sale: the Safe logged ExecutionFailure");
    const ok = parseEventLogs({ abi: parseAbi(["event ExecutionSuccess(bytes32 indexed txHash, uint256 payment)"]), logs: saleReceipt.logs.filter((l) => getAddress(l.address) === SAFE) });
    assert(ok.length === 1, "the sale: the Safe logged no ExecutionSuccess");
    for (const [i, r] of receipts.entries()) log(`   block ${r.blockNumber}, index ${r.transactionIndex}: ${all[i].what} (${r.transactionHash})`);
    log(`   executed through the real Safe's execTransaction, owners ${signers.join(" and ")} approving (threshold ${signers.length}): ${saleReceipt.transactionHash}`);
    return saleReceipt;
  };
  const toolRun = (script: string, args: string[]): SpawnSyncReturns<string> => {
    // The tools get the loopback fork as ARC_RPC_URL and never see the upstream URL, so there is nothing of it to leak here (tools audit
    // round 2, L-3c: an assertion that couldn't fail is gone). The snapshot runs below do get ARC_RPC_URL, and are checked.
    // R9-18: the tools refuse a head over 60 s old, so an empty block is mined first: on Arc a block is never that far away.
    mineNow(rpcUrl);
    return spawnSync(process.execPath, [...TSX_NODE, `src/${script}.ts`, ...withFeeBps(script, args)], { cwd: root, env: { ...process.env, ARC_RPC_URL: rpcUrl }, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  };
  const passes = (r: SpawnSyncReturns<string>, line: RegExp, what: string) => {
    if (r.status !== 0 || !line.test(r.stdout)) {
      failures++;
      throw new Error(`REHEARSAL FAILED: ${what}: exit ${r.status}\n${r.stderr.slice(0, 1500)}\n${r.stdout.slice(-1500)}`);
    }
    const passLine = r.stdout.split("\n").find((l) => line.test(l)) ?? "";
    log(`   PASS ${what}: ${passLine.trim().slice(0, 200)}`);
  };
  const refused = (r: SpawnSyncReturns<string>, code: RegExp, what: string) => {
    if (r.status === 0 || !code.test(r.stderr + r.stdout)) {
      failures++;
      throw new Error(`REHEARSAL FAILED: wrong input not refused: ${what}: exit ${r.status}\n${r.stderr.slice(0, 800)}\n${r.stdout.slice(-800)}`);
    }
    const refusal = (r.stderr + r.stdout).split("\n").find((l) => code.test(l)) ?? "";
    log(`   REFUSED as it should be (exit ${r.status}), ${what}: ${refusal.trim().slice(0, 200)}`);
  };
  const write = (name: string, o: unknown) => {
    const path = join(out, name);
    writeFileSync(path, typeof o === "string" ? o : JSON.stringify(o, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2));
    return path;
  };
  await fuel(DEPLOYER);
  await fuel(SCENARIO);
  await fuel(STRANGER);

  // ---- the live state the run depends on
  const line = await client.readContract({ address: ARC_PORTAL, abi: parseAbi(["function lineControl() view returns (address)"]), functionName: "lineControl" });
  const lineSafe = await client.readContract({ address: line, abi: parseAbi(["function safe() view returns (address)"]), functionName: "safe" });
  const [owners, threshold, safeNonce0, version] = await Promise.all([client.readContract({ address: SAFE, abi: SAFE_ABI, functionName: "getOwners" }), client.readContract({ address: SAFE, abi: SAFE_ABI, functionName: "getThreshold" }), client.readContract({ address: SAFE, abi: SAFE_ABI, functionName: "nonce" }), client.readContract({ address: SAFE, abi: SAFE_ABI, functionName: "VERSION" })]);
  const modules = await readModules(client, SAFE);
  // The fallback handler, both guards and (tools audit round 2, L-3b) the proxy's singleton in slot 0.
  const SINGLETON_SLOT = `0x${"0".repeat(64)}` as Hex;
  const configSlots = async () => Promise.all([HANDLER_SLOT, GUARD_SLOT, MODULE_GUARD_SLOT, SINGLETON_SLOT].map((slot) => client.getStorageAt({ address: SAFE, slot })));
  const config0 = (await configSlots()).join();
  // R10-30: --move-safe-usdc-out dry-runs launch day's X = 0: the Safe's own USDC (30 today, R9-17) is moved out before step 5, so every
  // tool runs with no --ack-usdc-left at all. Impersonated, like the table's calls: it measures the tools, not the Safe.
  if (values["move-safe-usdc-out"]) {
    const own = await bal(USDC, SAFE);
    if (own > 0n) {
      await fuel(SAFE);
      await tx(SAFE, USDC, encodeFunctionData({ abi: parseAbi(["function transfer(address,uint256) returns (bool)"]), functionName: "transfer", args: [STRANGER, own] }), "move the Safe's own USDC out (R10-30)");
    }
    log(`   R10-30: moved the Safe's own ${fmt(own, 6)} USDC out before step 5, so X = 0 and no tool gets --ack-usdc-left`);
  }
  const safeUsdc0 = await bal(USDC, SAFE);
  const safeKairo0 = await bal(KAIRO, SAFE);
  const [, seed, treasuryBps, launchFee, priceUsd] = await client.readContract({ address: ARC_PORTAL, abi: PORTAL, functionName: "previewTerms", args: [USDC, 100, 100, [10_000, 0, 0, 0]] });
  log(`   Portal ${ARC_PORTAL}, its line names Safe ${lineSafe}${getAddress(lineSafe) === SAFE ? " (the pin)" : " NOT THE PIN"}`);
  log(`   owner Safe ${SAFE}: v${version}, ${threshold}-of-${owners.length}, nonce ${safeNonce0}, modules [${modules.join(", ")}], ${fmt(safeUsdc0, 6)} USDC and ${fmt(safeKairo0, 18)} KAIRO held`);
  log(`   the live launch terms for USDC, taxes 1%/1%, all to the creator lane: seed ${seed} raw (${fmt(seed, 6)} USDC), launch fee ${launchFee} raw (${fmt(launchFee, 6)} USDC), treasuryBps ${treasuryBps}, price ${priceUsd}`);
  assert(getAddress(lineSafe) === SAFE, "the live line doesn't name the pinned Safe");
  // anvil's evm_revert consumes the snapshot it returns to, so every return takes a fresh one (M1.8: without that, the table's second
  // scenario ran on the first one's sale, and recovered USDC fell as d grew).
  let base = (await raw("evm_snapshot", [])) as Hex;
  const restoreBase = async () => {
    assert((await raw("evm_revert", [base])) === true, "the fork didn't return to the rehearsal's base state");
    base = (await raw("evm_snapshot", [])) as Hex;
  };

  // ---- KAIRO's balance slot, for the table's sized deposits (as forge's deal does)
  const slotFor = async (who: Address) => {
    const probe = 0x1234567890n;
    const namespaced = "0x52c63247e1f47db19d5ce0460030c497f067ca4cebf71ba98eeadabe20bace00" as Hex;
    const bases: Hex[] = [...Array.from({ length: 16 }, (_, i) => `0x${i.toString(16).padStart(64, "0")}` as Hex), namespaced];
    for (const b of bases) {
      const slot = keccak256(encodeAbiParameters(parseAbiParameters("address,bytes32"), [who, b]));
      const before = await client.getStorageAt({ address: KAIRO, slot });
      await raw("anvil_setStorageAt", [KAIRO, slot, `0x${probe.toString(16).padStart(64, "0")}`]);
      if ((await bal(KAIRO, who)) === probe) {
        await raw("anvil_setStorageAt", [KAIRO, slot, before ?? `0x${"0".repeat(64)}`]);
        return slot;
      }
      await raw("anvil_setStorageAt", [KAIRO, slot, before ?? `0x${"0".repeat(64)}`]);
    }
    throw new Error("KAIRO's balance slot wasn't found");
  };

  /** The table's launches, built by build-launch's own code (src/build-launch-lib.ts). Step 8's real launch goes through the build-launch command. */
  const launchParams = async (symbol: string, openingBuy: bigint, o: { minOut?: bigint } = {}) => {
    const m = await mineLaunchSalts(rigSaltReads(client, ARC_PORTAL), { chainId: 5042, portal: ARC_PORTAL, hookFactory: LIVE_HOOK_FACTORY, launcher: SAFE, name: NAME, symbol, quote: USDC, buyTaxBps: 100, sellTaxBps: 100 });
    const [terms, s, , fee, price] = await client.readContract({ address: ARC_PORTAL, abi: PORTAL, functionName: "previewTerms", args: [USDC, 100, 100, [10_000, 0, 0, 0]] });
    const curve = openingBuyCurve({ token: m.token, quote: USDC, priceUsd: price, decimals: 6, seed: s, openingBuy, buyTaxBps: 100 });
    const params: LaunchParams = launchParamsFrom({ salts: m, plan: { safe: SAFE, payoutWallet: TEAM, alloc: [10_000, 0, 0, 0], snipeList: [] }, openingBuy, minTokensOut: o.minOut ?? minTokensOutFor(curve.tokensOut, 50), seed: s, launchFee: fee, termsHash: terms, deadline: (await client.getBlock()).timestamp + 3_600n });
    return { token: m.token, params, data: launchData(params), curve, seed: s, fee };
  };
  /** The new token's spot price in raw USDC per whole token, from its v4 pool's slot0 (StateLibrary: pools at slot 6). */
  const spotUsdcPerToken = async (token: Address) => {
    const r = await client.readContract({ address: ARC_PORTAL, abi: RECORD, functionName: "launches", args: [token] });
    const word = BigInt(await client.readContract({ address: PM, abi: EXTSLOAD, functionName: "extsload", args: [keccak256(encodeAbiParameters(parseAbiParameters("bytes32,uint256"), [r.poolId, 6n]))] }));
    const sqrt = word & ((1n << 160n) - 1n);
    const quoteIs0 = BigInt(USDC) < BigInt(token);
    // price of currency1 in currency0 = sqrt^2 / 2^192. Raw USDC per 1e18 raw token.
    return quoteIs0 ? (10n ** 18n * (1n << 192n)) / (sqrt * sqrt) : (sqrt * sqrt * 10n ** 18n) >> 192n;
  };

  // ================================================================ step 1: section 4, re-measured at this block
  const holderSlot = await slotFor(SCENARIO);
  const table: Array<Record<string, string>> = [];
  const lateRange: Array<{ d: string; payoutPerKairo: bigint | null; rate: bigint; rateM111: bigint; pct: string }> = [];
  // The depositable total comes from the snapshot (step 2); it is read first so the table uses this block's number.

  // ================================================================ step 2: the snapshot
  head(`runbook step 2: snapshot KAIRO at block ${block} with tools/migrate-snapshot, arc-chain's exclusions and --other-lp include (O13)`);
  const snapDir = join(out, "snapshot");
  // KAIRO's creation block, found by the tool's own bisection in M1.8's first rehearsal run (it printed "replaying blocks 19609920..").
  const snapArgs = ["--token", KAIRO, "--block", block.toString(), "--exclusions", "exclusions.kairo.txt", "--out", snapDir, "--creation-block", "19609920"];
  const snapRun = (extra: string[]) => spawnSync(process.execPath, [...TSX_NODE, "src/snapshot.ts", ...snapArgs, ...extra], { cwd: snapshotTool, env: process.env, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  if (!existsSync(join(snapDir, "proofs.json"))) {
    // A wrong decision value is refused before any replay. (No flag at all is refused too, exit 4, but only after a full replay:
    // M1.8's first run measured that replay at about 35 minutes.)
    const badFlag = snapRun(["--other-lp", "maybe"]);
    assert(!(badFlag.stdout + badFlag.stderr).includes(upstream), "the URL reached the snapshot's output");
    refused(badFlag, /--other-lp must be include or exclude/, "the snapshot with --other-lp maybe (O13's decision is include or exclude)");
    const ack = values["ack-pool-unexplained-raw"];
    const snap = snapRun(["--other-lp", "include", ...(ack ? ["--ack-pool-unexplained-raw", ack] : [])]);
    assert(!(snap.stdout + snap.stderr).includes(upstream), "the URL reached the snapshot's output");
    const unexplained = /--ack-pool-unexplained-raw (\d+)/.exec(snap.stderr + snap.stdout)?.[1];
    if (snap.status !== 0 && unexplained && !ack) throw new Error(`REHEARSAL STOPPED at runbook step 2: the snapshot refuses POOL_UNEXPLAINED, ${unexplained} raw KAIRO in the pool that no position or protocol fee explains. The runbook says find out why before stating it. Once known, re-run with --ack-pool-unexplained-raw ${unexplained}.\n${snap.stdout.slice(-800)}`);
    if (snap.status !== 0) throw new Error(`REHEARSAL FAILED: the snapshot: exit ${snap.status}\n${snap.stderr.slice(-2000)}\n${snap.stdout.slice(-2000)}`);
    if (ack) {
      stated.push(`step 2: POOL_UNEXPLAINED stated by the operator, --ack-pool-unexplained-raw ${ack} raw KAIRO, not investigated by this rehearsal`);
      log(`   STATED BY HAND (--ack-pool-unexplained-raw ${ack}): KAIRO in the pool that no position or protocol fee explains. Launch day must find out why first (runbook step 2).`);
    }
    writeFileSync(join(out, "snapshot.log"), snap.stdout);
    log(`   PASS the snapshot: ${snap.stdout.trim().split("\n").slice(-6).join(" | ").slice(0, 600)}`);
  } else {
    log(`   (re-using ${join(snapDir, "proofs.json")} from an earlier run at this block)`);
    skipped.push("step 2's snapshot run and its no-flag refusal (an earlier proofs.json in --out was re-used)");
  }
  const proofs = JSON.parse(readFileSync(join(snapDir, "proofs.json"), "utf8"));
  assert(BigInt(proofs.snapshotBlock) === block && getAddress(proofs.token) === KAIRO, "the snapshot is for another block or token");
  const holders: Array<{ address: Address; balance: bigint; proof: Hex[] }> = proofs.holders.map((h: { address: string; balance: string; proof: Hex[] }) => ({ address: getAddress(h.address), balance: BigInt(h.balance), proof: h.proof }));
  const depositable = BigInt(proofs.includedTotal);
  // R9-19, R9-07: classify-holders on the snapshot's contract holders, as the runbook's step 2 runs it, read-only against ARC_RPC_URL.
  {
    const classified = spawnSync(process.execPath, [...TSX_NODE, "src/classify-holders.ts", "--block", block.toString(), "--holders", join(snapDir, "holder-contracts.csv"), "--token", KAIRO, "--out", join(out, "classify-holders.csv"), "--reviewed", "holder-review.kairo.csv"], { cwd: root, env: process.env, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    assert(!(classified.stdout + classified.stderr).includes(upstream), "the URL reached classify-holders' output");
    if (classified.status !== 0) {
      failures++;
      throw new Error(`REHEARSAL FAILED: classify-holders at block ${block}: exit ${classified.status}\n${classified.stderr.slice(-1500)}\n${classified.stdout.slice(-1500)}`);
    }
    log(`   PASS classify-holders at block ${block} (exit 0): ${classified.stdout.trim().split("\n").slice(-3).join(" | ").slice(0, 400)}`);
  }
  log(`   ${holders.length} holders, ${fmt(depositable, 18)} KAIRO depositable (included), ${fmt(BigInt(proofs.excludedTotal), 18)} excluded, supply ${fmt(BigInt(proofs.totalSupply), 18)}; root ${proofs.root}; other-LP decision ${proofs.otherLp?.decision}, ${Object.keys(proofs.otherLp?.credits ?? {}).length} credits`);

  // ================================================================ step 1 (needs the depositable total): the table
  if (!values["skip-table"]) {
    head(`runbook step 1: PRD section 4 re-measured at block ${block}, by a real sale and a real launch on the live line for each d, on throwaway fork states`);
    for (const pct of [10n, 25n, 50n, 75n, 100n]) {
      await restoreBase();
      const d = (depositable * pct) / 100n;
      const late = 1_000_000n * 10n ** 18n;
      await raw("anvil_setStorageAt", [KAIRO, holderSlot, `0x${(d + late).toString(16).padStart(64, "0")}`]);
      const dep = await tx(DEPLOYER, null, concatHex([MIG.bytecode.object as Hex, encodeAbiParameters(parseAbiParameters("address,address,address,address,address,uint64,uint64,uint16,uint64"), [KAIRO, USDC, KAIRO_POOL, ARC_PORTAL, SAFE, 1_209_600n, 7_776_000n, 2_500, 2_592_000n])]), "table: deploy");
      const mig = getAddress(dep.contractAddress!);
      const leaf = keccak256(keccak256(encodeAbiParameters(parseAbiParameters("address,uint256"), [SCENARIO, d + late])));
      await fuel(SAFE);
      // The table's Safe calls are impersonated directly: they measure the market, not the Safe. The rehearsal below goes through execTransaction.
      await tx(SAFE, mig, mcall("openDeposits", [leaf, block, "table"]), "table: open");
      await tx(SCENARIO, KAIRO, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [mig, d] }), "table: approve");
      await tx(SCENARIO, mig, mcall("deposit", [d, d + late, []]), "table: deposit");
      await raw("evm_increaseTime", [1_209_601]);
      await raw("evm_mine", []);
      await tx(SAFE, mig, mcall("withdrawDeposits", [SAFE]), "table: withdraw");
      const u0 = await bal(USDC, SAFE);
      await tx(SAFE, KAIRO, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [ROUTER, d] }), "table: approve router");
      await tx(SAFE, ROUTER, encodeFunctionData({ abi: ROUTER_ABI, functionName: "exactInputSingle", args: [{ tokenIn: KAIRO, tokenOut: USDC, fee: 10000, recipient: SAFE, amountIn: d, amountOutMinimum: 0n, sqrtPriceLimitX96: 0n }] }), "table: sell");
      const recovered = (await bal(USDC, SAFE)) - u0;
      const fee = feeOf(recovered, feeBps);
      const net = recovered - fee;
      const l = await launchParams(`T${pct}`, net - seed - launchFee, { minOut: 1n });
      await tx(SAFE, USDC, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [ARC_PORTAL, net] }), "table: approve Portal");
      await tx(SAFE, ARC_PORTAL, l.data, "table: launch");
      const got = await bal(l.token, SAFE);
      const price = await spotUsdcPerToken(l.token);
      // HH5, Review 10's worst case: every KAIRO not deposited is held through the sale, so L = depositable - d and D + L = depositable.
      const lateTotal = depositable - d;
      const rate = (got * 10n ** 18n) / (d + lateTotal);
      const rateM111 = (got * 10n ** 18n) / d;
      await tx(SAFE, l.token, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [mig, got] }), "table: approve new");
      // The one-leaf checkpoint (the scenario holder held through the sale), stating the worst-case L.
      await tx(SAFE, mig, mcall("addEligibilityRoot", [eligibilityLeaf(0n, SCENARIO, d + late), (await client.getBlockNumber({ cacheTime: 0 })) - 1n, lateTotal]), "table: addEligibilityRoot");
      await tx(SAFE, mig, mcall("depositNewToken", [l.token, got, rate]), "table: depositNewToken");
      assert((await mread<bigint>(mig, "rateWad")) === rate && (await mread<bigint>(mig, "lateReserve")) === (lateTotal * rate) / 10n ** 18n, `table d ${pct}%: the contract's rate or reserve isn't floor(C * 1e18 / (D + L))`);
      let payoutPerKairo: bigint | null = null;
      let latePaidLine = "";
      if (lateTotal >= late) {
        const q = await quoteLateClaim(client, { chainId: 5042, migration: mig, amount: late, blockNumber: await client.getBlockNumber({ cacheTime: 0 }) });
        // The number is held to the real late claim, sent from a fork snapshot and undone: equal to the raw unit.
        const claimSnap = (await raw("evm_snapshot", [])) as Hex;
        await tx(SCENARIO, KAIRO, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [mig, late] }), "table: approve late");
        const newBefore = await bal(l.token, SCENARIO);
        await tx(SCENARIO, mig, mcall("lateDepositAndClaim", [late, d + late, [], [{ amount: d + late, proof: [] }]]), "table: the real late claim");
        const latePaid = (await bal(l.token, SCENARIO)) - newBefore;
        assert(latePaid === q.payout, `table d ${pct}%: late-quote said ${q.payout}, the real late claim paid ${latePaid}`);
        assert((await raw("evm_revert", [claimSnap])) === true, "the fork didn't return from the table's late claim");
        payoutPerKairo = (q.payout * 10n ** 18n) / late;
        latePaidLine = `a late claim of 1,000,000 KAIRO pays ${fmt(q.payout, 18)} (75% of the on-time rate; the real claim paid exactly that)`;
      } else {
        // At 100% turnout L is 0: there is no reserve, and late-quote refuses (LATE_RESERVE), as the contract would (LateReserveExhausted).
        let refusedLate = false;
        try {
          await quoteLateClaim(client, { chainId: 5042, migration: mig, amount: late, blockNumber: await client.getBlockNumber({ cacheTime: 0 }) });
        } catch (error) {
          refusedLate = /LATE_RESERVE/.test(String(error));
        }
        assert(refusedLate, `table d ${pct}%: late-quote with no reserve should refuse LATE_RESERVE`);
        latePaidLine = "no late claim: L is 0, so there is no reserve (late-quote refused LATE_RESERVE)";
      }
      const pctOfRate = payoutPerKairo === null ? "none" : (Number((payoutPerKairo * 1_000_000n) / rate) / 10_000).toFixed(2);
      const r4 = (x: bigint) => (Number(x / 10n ** 14n) / 10_000).toFixed(4);
      table.push({ d: `${pct}%`, kairo: fmt(d, 18).split(".")[0], recovered: fmt(recovered, 6), fee: fmt(fee, 6), net: fmt(net, 6), supply: `${(Number((got * 10_000n) / TOTAL_SUPPLY_NEW) / 100).toFixed(2)}%`, mcap: `$${Math.round(Number(formatUnits(price * 10n ** 9n, 6))).toLocaleString("en-US")}`, rate: r4(rate), late: payoutPerKairo === null ? "none" : r4(payoutPerKairo), rateM111: r4(rateM111) });
      lateRange.push({ d: `${pct}%`, payoutPerKairo, rate, rateM111, pct: pctOfRate });
      log(`   d ${pct}% (${fmt(d, 18).split(".")[0]} KAIRO): recovered ${fmt(recovered, 6)} USDC, fee ${fmt(fee, 6)}, net ${fmt(net, 6)}; new tokens ${fmt(got, 18).split(".")[0]} (${table[table.length - 1].supply} of supply), FDV ${table[table.length - 1].mcap}; HH5 rate (worst case L = ${fmt(lateTotal, 18).split(".")[0]}) ${table[table.length - 1].rate} on time, ${table[table.length - 1].late} late (M1.11's C/D would have been ${table[table.length - 1].rateM111}); ${latePaidLine}`);
    }
    await restoreBase();
    log("\n   | d (of " + fmt(depositable, 18).split(".")[0] + `) | Recovered (USDC) | ${waived ? "Fee (0)" : `${feePercent(feeBps)} fee`} | Net into the dev buy |` + "  Dev buy, share of supply | FDV (spot price x 1,000,000,000 supply) | HH5 on time (new per KAIRO) | HH5 late | M1.11 C/D |");
    log("   |---|---|---|---|---|---|---|---|---|");
    for (const r of table) log(`   | ${r.d} | ${r.recovered} | ${r.fee} | ${r.net} | ${r.supply} | ${r.mcap} | ${r.rate} | ${r.late} | ${r.rateM111} |`);
    // Review 10's recommended-fix table (new tokens per KAIRO, worst case, every non-depositor assumed to hold), side by side.
    const ANDREW: Record<string, [string, string]> = { "10%": ["1.03", "0.77"], "25%": ["1.11", "0.84"], "50%": ["1.15", "0.86"], "75%": ["1.16", "0.87"], "100%": ["1.16", "none"] };
    log("\n   | d | HH5 on time (this run) | Review 10 on time | HH5 late (this run) | Review 10 late |");
    log("   |---|---|---|---|---|");
    for (const r of table) log(`   | ${r.d} | ${r.rate} | ${ANDREW[r.d][0]} | ${r.late} | ${ANDREW[r.d][1]} |`);
    write("table.json", { block: block.toString(), depositable: depositable.toString(), feeBps: feeBps.toString(), table, lateRange });
    // R10-06 under HH5: the page's re-measured texts and their times, ready to paste into migrate-web's .env (README "Configuration").
    const nets = table.map((r) => Number(r.net.replace(/,/g, "")));
    const onTimes = table.map((r) => Number(r.rate));
    const lates = table.filter((r) => r.late !== "none").map((r) => Number(r.late));
    const at = `${new Date(Number(blockTime) * 1000).toISOString().slice(0, 16)}Z`;
    const k = (n: number) => `$${(n / 1000).toFixed(1)}k`;
    const envLines = [
      `VITE_LATE_RATE_TEXT=75% of the on-time rate: about ${Math.min(...lates).toFixed(2)} to ${Math.max(...lates).toFixed(2)} new tokens per KAIRO (on time about ${Math.min(...onTimes).toFixed(2)} to ${Math.max(...onTimes).toFixed(2)}), from 10% to 75% turnout, if everyone who didn't deposit holds through the sale`,
      `VITE_LATE_RATE_MEASURED_AT=${at}`,
      `VITE_CARRY_OVER_TEXT=about ${k(Math.min(...nets))} (10% turnout) to ${k(Math.max(...nets))} (100% turnout) of USDC carries over into the new token's dev buy`,
      `VITE_CARRY_OVER_MEASURED_AT=${at}`,
    ];
    log(`\n   R10-06, ready to paste into migrate-web/.env.local (block ${block}, --fee-bps ${feeBps}):`);
    for (const line of envLines) log(`   ${line}`);
    writeFileSync(join(out, "page.env"), `${envLines.join("\n")}\n`);
  }
  // The tools refuse a head more than 60 s old (STALE_HEAD, R9-18), as they should on launch day. The fork keeps block N's clock, so the
  // clock moves to now before the runbook starts, as arc-rig.ts does for every proof. The state is still block N's.
  {
    const forkTime = (await client.getBlock()).timestamp;
    const now = BigInt(Math.floor(Date.now() / 1000));
    if (now > forkTime) {
      await raw("evm_setNextBlockTimestamp", [Number(now)]);
      await raw("evm_mine", []);
      log(`   the fork's clock moved from block ${block}'s time to now (+${now - forkTime} s), so the tools' 60 s head-age check sees a current head. The state is block ${block}'s.`);
      if (now - forkTime > 3_600n) stated.push(`the fork's clock was moved forward ${now - forkTime} s to now: the state is block ${block}'s, read ${(now - forkTime) / 60n} minutes before the tools ran`);
    }
  }

  // ================================================================ step 3: deploy through the script, preflight, open-check, openDeposits
  head("runbook step 3: deploy through script/DeployArgusMigration.s.sol's chain-5042 path (forge script, broadcast to the LOCAL fork only)");
  // M1.9: the deploy path is shared with migrate-web's demo (scripts/deploy-script.ts), so both run the same script the same way.
  const scriptEnv = (o: Record<string, string> = {}) => sharedScriptEnv(o);
  const other = getAddress("0x29fcB43b46531BcA003ddC8FCB67FFE91900C762");
  refused(forgeScript(rpcUrl, scriptEnv({ MIGRATE_OWNER: other, MIGRATE_OWNER_SAFE: other }), false), /OwnerSafeNotPinned/, "the deploy script with another Safe as MIGRATE_OWNER_SAFE (simulated, nothing sent)");
  // Tools audit round 1, L-4: the fork's broadcast record goes to a temporary folder (withForkBroadcast), so a launch-day rehearsal
  // never touches the real one. A failed deploy goes through passes(), as before M1.9.
  const run = withForkBroadcast((env, record) => {
    const deployed = forgeScript(rpcUrl, env, true);
    passes(deployed, /simulated deployment at/, "the deploy script's chain-5042 path");
    return record();
  }, scriptEnv());
  writeFileSync(join(out, "fork-broadcast-run-latest.json"), JSON.stringify(run, null, 2));
  const mig = getAddress(run.transactions[0].contractAddress);
  const deployTx = run.transactions[0].hash as Hex;
  const deployReceipt = await client.getTransactionReceipt({ hash: deployTx });
  assert(deployReceipt.status === "success" && getAddress(deployReceipt.contractAddress!) === mig, "the deployment's receipt");
  log(`   ArgusMigration ${mig}, deployment ${deployTx} (block ${deployReceipt.blockNumber}), owner ${await mread<Address>(mig, "owner")}, portal ${await mread<Address>(mig, "portal")}`);

  // HH1: a waived plan has no feeWallet key at all (FEE_FIELDS_AT_ZERO otherwise).
  const plan: Record<string, unknown> = { name: NAME, symbol: SYMBOL, payoutWallet: TEAM, feeBps: Number(feeBps), ...(waived ? {} : { feeWallet: FEE_WALLET }), migration: mig, migrationDeployTx: deployTx, safe: SAFE, portal: ARC_PORTAL, saleTx: `0x${"0".repeat(64)}`, slippageMarginBps: 50, alloc: [10_000, 0, 0, 0], maxSeedQuoteRaw: "1000000", maxLaunchFeeRaw: "2000000", deadlineWindowSeconds: "3600", snipeList: [], allowedModules: modules };
  const feeOnlyTerms = { feeBps: Number(feeBps), ...(waived ? {} : { feeWallet: FEE_WALLET }) };
  const planFile = () => write("plan.json", plan);
  planFile();
  // R9-03, R9-05: the launch's salts are mined now, before the sale, from the name, symbol, Safe, quote and taxes alone. The name,
  // ticker and payout wallet here are the rehearsal's placeholders, as the runbook's dry run uses.
  const saltsJson = join(out, "salts.json");
  passes(toolRun("build-launch", ["--mine-salts", "--plan", planFile(), "--out", saltsJson]), /SALTS WRITTEN/, "build-launch --mine-salts (step 3, before the sale)");
  refused(toolRun("build-launch", ["--mine-salts", "--plan", write("plan-kairo.json", { ...plan, symbol: "kairo" }), "--out", join(out, "salts-kairo.json")]), /SYMBOL_FLAGGED/, "build-launch for a symbol that reads as KAIRO (R9-14)");
  const common = ["--migration", mig, "--safe", SAFE, "--portal", ARC_PORTAL, "--migration-deploy-tx", deployTx];
  passes(toolRun("plan-step10", ["--preflight", ...common]), /PREFLIGHT OK/, "plan-step10 --preflight (step 3)");
  refused(toolRun("plan-step10", ["--preflight", ...common.map((v) => (v === SAFE ? other : v))]), /SAFE_NOT_PINNED/, "plan-step10 --preflight with another --safe");

  head("runbook step 3: open-check, then openDeposits through the Safe");
  const openArgs = [...common, "--snapshot", join(snapDir, "proofs.json"), "--uri", URI, "--plan", planFile()];
  const openTx = join(out, "open-tx.json");
  passes(toolRun("open-check", [...openArgs, "--expected", "--json", openTx]), /NOT CHECKED YET|safeTxHash/, "open-check --expected (the proposer builds the transaction)");
  for (const signer of ["first", "second"]) {
    const opened = toolRun("open-check", [...openArgs, "--tx", openTx]);
    passes(opened, /OPEN-CHECK OK/, `open-check --tx, the ${signer} signer`);
    // HH1: every signer of openDeposits sees the fee, which is locked from here on.
    assert(opened.stdout.includes(`${feeLine(feeTerms)}: this is the fee holders are told at step 4; it must not change after openDeposits.`), "open-check didn't print the plan's fee line");
  }
  const { feeBps: _fb, ...noFee } = plan;
  void _fb;
  const noFeeRun = toolRun("open-check", [...openArgs.filter((v, i, all) => v !== "--plan" && all[i - 1] !== "--plan"), "--plan", write("plan-nofee.json", noFee), "--tx", openTx]);
  // HH2: an absent feeBps is 0. With no fee wallet that is simply the 0 plan; with one it is a stale plan, refused.
  if (waived) passes(noFeeRun, /OPEN-CHECK OK/, "open-check on a plan with no feeBps (HH2: absent is 0)");
  else refused(noFeeRun, /FEE_FIELDS_AT_ZERO/, "open-check on a plan with no feeBps but a fee wallet (HH2: absent is 0, so the wallet is stale)");
  refused(toolRun("open-check", [...openArgs.filter((v, i, all) => v !== "--plan" && all[i - 1] !== "--plan"), "--plan", write("plan-fee501.json", { ...plan, feeBps: 501, feeWallet: FEE_WALLET }), "--tx", openTx]), /FEE_BPS_OUT_OF_RANGE/, "open-check on a plan with feeBps 501 (HH2: the cap is 500)");
  refused(toolRun("open-check", [...common, "--snapshot", join(snapDir, "proofs.json"), "--uri", `${URI}x`, "--plan", planFile(), "--tx", openTx]), /CALLDATA_URI/, "open-check with a URI other than the transaction's");
  refused(toolRun("open-check", [...common, "--snapshot", join(snapDir, "proofs.json"), "--uri", URI, "--plan", write("plan-nomods.json", { allowedModules: [], ...feeOnlyTerms }), "--tx", openTx]), /MODULES_NOT_STATED/, "open-check with a plan stating [] (the Safe has two modules)");
  const openT = JSON.parse(readFileSync(openTx, "utf8"));
  await safeRun(plainCall(getAddress(openT.to), openT.data, 0), "openDeposits");
  assert((await mread<number>(mig, "phase")) === 1 && (await mread<Hex>(mig, "merkleRoot")) === proofs.root, "openDeposits");
  const depositEnd = await mread<bigint>(mig, "depositEnd");
  log(`   Open: root ${proofs.root}, deposits close ${new Date(Number(depositEnd) * 1000).toISOString()}, cancelStale opens ${new Date(Number(depositEnd + 2_592_000n) * 1000).toISOString()}`);

  // ================================================================ step 4: real holders deposit
  head(`deposits: real snapshot holders, impersonated on the fork (no key), each with its proof from proofs.json`);
  const eoaHolders: typeof holders = [];
  for (const h of [...holders].sort((a, b) => (b.balance > a.balance ? 1 : b.balance < a.balance ? -1 : 0))) {
    if (eoaHolders.length >= DEPOSITORS_WANTED) break;
    const code = await client.getCode({ address: h.address });
    const now = await bal(KAIRO, h.address);
    if ((code === undefined || code === "0x") && now >= h.balance) eoaHolders.push(h);
  }
  assert(eoaHolders.length === DEPOSITORS_WANTED, `only ${eoaHolders.length} holders without code still hold their snapshot balance`);
  const depositors = eoaHolders.slice(0, 5);
  const lateHolder = eoaHolders[5];
  const tooLate = eoaHolders[6];
  // HH3 (C1): sells (here: moves) three quarters of its KAIRO away before the sale and gets it back after; its late claim is capped.
  const attacker = eoaHolders[7];
  for (const h of depositors) {
    await fuel(h.address);
    await tx(h.address, KAIRO, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [mig, h.balance] }), "approve exactly the deposit");
    await tx(h.address, mig, mcall("deposit", [h.balance, h.balance, h.proof]), "deposit");
    log(`   ${h.address} deposited ${fmt(h.balance, 18)} KAIRO (its whole snapshot leaf)`);
  }
  const totalDeposited = await mread<bigint>(mig, "totalDeposited");
  log(`   totalDeposited ${fmt(totalDeposited, 18)} KAIRO, ${(Number((totalDeposited * 10_000n) / depositable) / 100).toFixed(2)}% of the depositable ${fmt(depositable, 18)}`);
  refused(toolRun("late-quote", ["--migration", mig, "--amount", lateHolder.balance.toString()]), /phase 1/, "late-quote while deposits are open");

  // ================================================================ steps 5-6: bundle-sell
  head("runbook steps 5-6: past the deposit window, preflight again, bundle-sell, each other signer's --verify-tx, the batch through the Safe");
  await raw("evm_setNextBlockTimestamp", [Number(depositEnd) + 60]);
  await raw("evm_mine", []);
  passes(toolRun("plan-step10", ["--preflight", ...common]), /PREFLIGHT OK/, "plan-step10 --preflight again (before step 5)");
  const batchFull = join(out, "batch-full.json");
  const builder = join(out, "batch.json");
  const bundled = toolRun("bundle-sell", [...common, "--builder-json", builder, "--json", batchFull, "--plan", planFile()]);
  passes(bundled, /safeTxHash/, "bundle-sell (the proposer)");
  const lowTurnout = /LOW TURNOUT/.test(bundled.stdout);
  const b = JSON.parse(readFileSync(batchFull, "utf8"));
  const nonceNow = await client.readContract({ address: SAFE, abi: SAFE_ABI, functionName: "nonce" });
  // R9-09: the batch carries its measured safeTxGas, bundle-sell --json's safeTxGas (a decimal string).
  assert(typeof b.safeTxGas === "string" && /^\d+$/.test(b.safeTxGas), "bundle-sell's --json has no safeTxGas");
  const saleGas = BigInt(b.safeTxGas);
  const proposed = write("proposed.json", { to: b.multiSend, value: "0", data: b.data, operation: 1, nonce: nonceNow.toString(), safeTxGas: b.safeTxGas });
  for (const signer of ["second", "third"]) passes(toolRun("bundle-sell", [...common, "--verify-tx", proposed, "--plan", planFile()]), /safeTxHash/, `bundle-sell --verify-tx, the ${signer} signer`);
  const tampered = write("proposed-tampered.json", { to: b.multiSend, value: "0", data: (b.data as string).replace(BigInt(b.minOut).toString(16).padStart(64, "0"), (BigInt(b.minOut) - 1n).toString(16).padStart(64, "0")), operation: 1, nonce: nonceNow.toString(), safeTxGas: b.safeTxGas });
  refused(toolRun("bundle-sell", [...common, "--verify-tx", tampered, "--plan", planFile()]), /FLOOR_TOO_WIDE|VERIFY_MISMATCH/, "bundle-sell --verify-tx on a batch whose minOut is one raw unit lower");
  refused(toolRun("bundle-sell", [...common, "--verify-tx", proposed, "--plan", write("plan-nomods.json", { allowedModules: [], ...feeOnlyTerms })]), /MODULES_NOT_STATED/, "bundle-sell --verify-tx with a plan stating [] (DD3)");
  // sell-floor is the runbook's fallback at step 6, when the migration is already Withdrawn. Tools audit round 2, L-3a: its pass line is
  // rehearsed too, on a branch where the Safe withdraws alone through execTransaction; the branch is then undone and bundle-sell sells.
  {
    const branch = (await raw("evm_snapshot", [])) as Hex;
    await safeRun(plainCall(mig, mcall("withdrawDeposits", [SAFE]), 0), "(branch) withdrawDeposits alone, for sell-floor");
    const alone = await mread<bigint>(mig, "withdrawnAmount");
    const floor = toolRun("sell-floor", ["--amount", alone.toString(), ...common, "--plan", planFile()]);
    passes(floor, /SAFE TRANSACTION, ONE BATCH[\s\S]*multicall\(deadline[\s\S]*safeTxHash/, "sell-floor (the step 6 fallback, after the Safe withdrew alone)");
    assert((await raw("evm_revert", [branch])) === true, "the fork didn't return from sell-floor's branch");
  }
  // HH6 (Andrew's rule, closing M1.11's known gap): the attacker sells 3/4 of its KAIRO (here: moves it away) in the sale's own block,
  // before the Safe's sale, and gets it back in the same block after it. M1.11's end-of-block checkpoint would have credited it in full.
  const attackerMoved = attacker.balance - attacker.balance / 4n;
  const usdcBeforeSale = await bal(USDC, SAFE);
  const sale = await sameBlockSale({ to: getAddress(b.multiSend), value: 0n, data: b.data, operation: 1, safeTxGas: saleGas, baseGas: 0n, gasPrice: 0n, gasToken: "0x0000000000000000000000000000000000000000", refundReceiver: "0x0000000000000000000000000000000000000000" }, [
    { from: attacker.address, to: KAIRO, data: encodeFunctionData({ abi: ERC20, functionName: "transfer", args: [STRANGER, attackerMoved] }), what: "HH6: the attacker moves 3/4 of its KAIRO away, before the sale, in its block" },
  ], [
    { from: STRANGER, to: KAIRO, data: encodeFunctionData({ abi: ERC20, functionName: "transfer", args: [attacker.address, attackerMoved] }), what: "HH6: the attacker gets it back, after the sale, in the same block" },
  ]);
  assert((await bal(KAIRO, attacker.address)) === attacker.balance, "the attacker should hold its whole snapshot balance again at the end of the sale's block");
  log(`   HH6: at the end of the sale's block the attacker holds its whole ${fmt(attacker.balance, 18)} KAIRO again: M1.11's end-of-block checkpoint would have credited all of it`);
  const proceeds = (await bal(USDC, SAFE)) - usdcBeforeSale;
  const withdrawn = await mread<bigint>(mig, "withdrawnAmount");
  log(`   Withdrawn: ${fmt(withdrawn, 18)} KAIRO withdrawn and sold for ${fmt(proceeds, 6)} USDC (${proceeds} raw; the batch's math said ${b.expectedOut}, minOut ${b.minOut})${lowTurnout ? "; bundle-sell printed LOW TURNOUT" : ""}`);
  assert(proceeds === BigInt(b.expectedOut), "the sale paid other than bundle-sell's math");
  plan.saleTx = sale.transactionHash;

  // ================================================================ step 6a (HH3): the checkpoint at the sale's block, then addEligibilityRoot
  head(`runbook step 6a (HH3, HH6): the checkpoint at the Safe's sale ${sale.transactionHash} in block ${sale.blockNumber} (tools/migrate-snapshot checkpoint --sale-tx), then the Safe's addEligibilityRoot with HH5's lateTotal`);
  const cpDir = join(out, "checkpoint-0");
  const cpRun = (extra: string[]) => {
    mineNow(rpcUrl);
    return spawnSync(process.execPath, [...TSX_NODE, "src/checkpoint.ts", "--snapshot", snapDir, "--migration", mig, "--sale-tx", sale.transactionHash, "--out", cpDir, ...extra], { cwd: snapshotTool, env: { ...process.env, ARC_RPC_URL: rpcUrl }, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  };
  let cp = cpRun([]);
  const cpUnexplained = /--ack-pool-unexplained-raw (\d+)/.exec(cp.stderr + cp.stdout)?.[1];
  if (cp.status !== 0 && cpUnexplained) {
    stated.push(`step 6a: POOL_UNEXPLAINED at the checkpoint block stated, --ack-pool-unexplained-raw ${cpUnexplained} raw KAIRO, not investigated by this rehearsal`);
    log(`   STATED BY HAND (--ack-pool-unexplained-raw ${cpUnexplained}) at the checkpoint block: launch day must find out why first.`);
    cp = cpRun(["--ack-pool-unexplained-raw", cpUnexplained]);
  }
  if (cp.status !== 0) throw new Error(`REHEARSAL FAILED: the checkpoint: exit ${cp.status}\n${cp.stderr.slice(-2000)}\n${cp.stdout.slice(-2000)}`);
  writeFileSync(join(out, "checkpoint.log"), cp.stdout);
  log(`   PASS the checkpoint: ${cp.stdout.trim().split("\n").slice(-4).join(" | ").slice(0, 500)}`);
  const cpProofs = JSON.parse(readFileSync(join(cpDir, "proofs.json"), "utf8")) as { root: Hex; saleTx: Hex; saleFirstLogIndex: number; windowStart: string; accounts: Array<{ address: Address; amount: string; proof: Hex[] }> };
  const cpManifest = JSON.parse(readFileSync(join(cpDir, "manifest.json"), "utf8")) as { lateTotal: string; cappedBySnapshot: number };
  const lateTotal = BigInt(cpManifest.lateTotal);
  assert(cpProofs.saleTx === sale.transactionHash.toLowerCase(), "the checkpoint wasn't built at the sale");
  log(`   HH6: the window starts at block ${cpProofs.windowStart} and stops at the sale's first log, index ${cpProofs.saleFirstLogIndex}; lateTotal L = ${fmt(lateTotal, 18)} KAIRO (${lateTotal} raw); ${cpManifest.cappedBySnapshot} leaves capped at the snapshot amount`);
  const eligibilityOf = (who: Address) => {
    const e = cpProofs.accounts.find((x) => getAddress(x.address) === getAddress(who));
    assert(e !== undefined, `${who} has no checkpoint leaf`);
    return [{ amount: BigInt(e!.amount), proof: e!.proof }];
  };
  const rootArgs = [...common, "--checkpoint", cpDir, "--snapshot", join(snapDir, "proofs.json"), "--plan", planFile(), "--sale-tx", sale.transactionHash];
  const rootTx = join(out, "root-tx.json");
  passes(toolRun("eligibility-root", [...rootArgs, "--json", rootTx]), /WRITTEN to/, "eligibility-root --json (the proposer builds addEligibilityRoot)");
  for (const signer of ["first", "second"]) passes(toolRun("eligibility-root", [...rootArgs, "--verify-tx", rootTx]), /ELIGIBILITY-ROOT OK/, `eligibility-root --verify-tx, the ${signer} signer`);
  refused(toolRun("eligibility-root", [...rootArgs.map((v) => (v === sale.transactionHash ? deployTx : v)), "--verify-tx", rootTx]), /CHECKPOINT_BLOCK/, "eligibility-root with a --sale-tx that isn't the sale");
  const rootT = JSON.parse(readFileSync(rootTx, "utf8"));
  refused(toolRun("eligibility-root", [...rootArgs, "--verify-tx", write("root-tx-other.json", { ...rootT, data: addEligibilityRootData(`0x${"11".repeat(32)}`, sale.blockNumber, lateTotal) })]), /CALLDATA_ROOT/, "eligibility-root on a transaction uploading another root");
  refused(toolRun("eligibility-root", [...rootArgs, "--verify-tx", write("root-tx-late-minus-one.json", { ...rootT, data: addEligibilityRootData(cpProofs.root, sale.blockNumber, lateTotal - 1n) })]), /CALLDATA_LATE_TOTAL/, "eligibility-root on a transaction stating lateTotal one raw unit low (HH5)");
  assert(BigInt(decodeFunctionData({ abi: M, data: rootT.data }).args![2] as bigint) === lateTotal, "the root transaction doesn't carry the manifest's lateTotal");
  await safeRun(plainCall(getAddress(rootT.to), rootT.data, 0), "addEligibilityRoot");
  assert((await mread<bigint>(mig, "eligibilityRootCount")) === 1n && (await mread<bigint>(mig, "latestLateTotal")) === lateTotal, "the eligibility root wasn't added with its lateTotal");
  // sell-floor's wrong input, after the real sale:
  refused(toolRun("sell-floor", ["--amount", (withdrawn - 1n).toString(), ...common, "--plan", planFile()]), /not what the migration withdrew/, "sell-floor for one raw unit less than was withdrawn");

  // ================================================================ step 7: the fee, only when it isn't waived (HH1)
  const ackLeft = safeUsdc0 === 0n ? [] : ["--ack-usdc-left", safeUsdc0.toString()];
  const feeJson = join(out, "fee.json");
  // R9-05: step 7 runs on a plan without the name, symbol and payout wallet, which may not be settled before the sale.
  const { name: _n, symbol: _s, payoutWallet: _p, ...feeOnly } = plan;
  void _n, _s, _p;
  let feeRaw = 0n;
  if (waived) {
    head("runbook step 7: none. The fee is waived (feeBps 0): no fee wallet, no fee transfer, and all of the sale goes into the launch");
    refused(toolRun("check-launch", ["--fee-expected", "--plan", write("plan-fee-only.json", feeOnly), "--json", feeJson, ...ackLeft]), /FEE_IS_ZERO/, "check-launch --fee-expected on a waived plan (HH1: there is no step 7)");
    refused(toolRun("check-launch", ["--step7", feeJson, "--plan", planFile(), ...ackLeft]), /FEE_IS_ZERO/, "check-launch --step7 on a waived plan");
    refused(toolRun("check-launch", ["--fee-expected", "--plan", write("plan-waived-wallet.json", { ...plan, feeWallet: FEE_WALLET }), ...ackLeft]), /FEE_FIELDS_AT_ZERO/, "a waived plan that names a fee wallet (HH1)");
  } else {
    head(`runbook step 7: the ${feePercent(feeBps)} fee (${feeBps} bps) to the TEST fee wallet ${FEE_WALLET}, as its own Safe transaction`);
    passes(toolRun("check-launch", ["--fee-expected", "--plan", write("plan-fee-only.json", feeOnly), "--json", feeJson, ...ackLeft]), /transfer|FEE|safeTxHash/i, "check-launch --fee-expected (the proposer), on a plan with no name, symbol or payout wallet (R9-05)");
    for (const signer of ["first", "second"]) passes(toolRun("check-launch", ["--step7", feeJson, "--plan", planFile(), ...ackLeft]), /safeTxHash/, `check-launch --step7, the ${signer} signer (the Safe's own ${fmt(safeUsdc0, 6)} USDC stated with --ack-usdc-left)`);
    refused(toolRun("check-launch", ["--step7", feeJson, "--plan", write("plan-otherfee.json", { ...plan, feeWallet: STRANGER }), ...ackLeft]), /FEE_WRONG_RECIPIENT/, "check-launch --step7 against a plan naming another fee wallet");
    if (safeUsdc0 > 0n) refused(toolRun("check-launch", ["--step7", feeJson, "--plan", planFile()]), /SAFE_USDC_NOT_SALE/, "check-launch --step7 without stating the Safe's own 30 USDC");
    const feeT = JSON.parse(readFileSync(feeJson, "utf8"));
    feeRaw = feeOf(proceeds, feeBps);
    const feeExec = await safeRun(plainCall(getAddress(feeT.to), feeT.data, 0), "the fee");
    assert((await bal(USDC, FEE_WALLET)) === feeRaw, "the fee wallet");
    plan.feeTx = feeExec.transactionHash;
  }

  // ================================================================ step 8: the launch, built by build-launch
  head("runbook step 8: build-launch from the live balances, the exact approval, then the launch on the live Portal");
  const safeUsdcNow = await bal(USDC, SAFE);
  const spend = safeUsdcNow - safeUsdc0; // everything but the Safe's own money: the sale less the fee (all of the sale when it's waived)
  assert(spend === proceeds - feeRaw, `the Safe holds ${spend} raw of the sale's money, and the sale less the fee is ${proceeds - feeRaw}`);
  const openingBuy = spend - seed - launchFee;
  log(`   the live launch fee is ${launchFee} raw (${fmt(launchFee, 6)} USDC); seed ${seed} raw; the opening buy is ${openingBuy} raw (${fmt(openingBuy, 6)} USDC)`);
  const launchJson = join(out, "launch.json");
  const approveJson = join(out, "approve.json");
  const builderJson = join(out, "launch.builder.json");
  refused(toolRun("build-launch", ["--plan", write("plan-nopayout.json", { ...plan, payoutWallet: undefined }), "--salts", saltsJson, "--out", launchJson, ...ackLeft]), /PLAN_FILE/, "build-launch on a plan without the payout wallet (R9-05: step 8 needs it)");
  if (waived) refused(toolRun("build-launch", ["--plan", write("plan-waived-feetx.json", { ...plan, feeTx: `0x${"ab".repeat(32)}` }), "--salts", saltsJson, "--out", launchJson, ...ackLeft]), /FEE_FIELDS_AT_ZERO/, "build-launch on a waived plan that names a feeTx (HH1)");
  else refused(toolRun("build-launch", ["--plan", write("plan-fee-is-payout.json", { ...plan, payoutWallet: FEE_WALLET }), "--salts", saltsJson, "--out", launchJson, ...ackLeft]), /FEE_WALLET/, "build-launch on a plan whose payout wallet is the fee wallet (R9-05)");
  refused(toolRun("build-launch", ["--plan", write("plan-othername.json", { ...plan, name: `${NAME}!` }), "--salts", saltsJson, "--out", launchJson, ...ackLeft]), /SALTS_MISMATCH/, "build-launch with salts mined for another name");
  const built = toolRun("build-launch", ["--plan", planFile(), "--salts", saltsJson, "--out", launchJson, "--approve-json", approveJson, "--builder-json", builderJson, ...ackLeft]);
  passes(built, /BUILD-LAUNCH OK/, "build-launch (the proposer)");
  const measuredLine = built.stdout.split("\n").find((l) => /the launch used \d+ gas with safeTxGas 0/.test(l)) ?? "";
  log(`   ${measuredLine.trim()}`);
  const launchT = JSON.parse(readFileSync(launchJson, "utf8"));
  const launchGas = BigInt(launchT.safeTxGas);
  for (const signer of ["first", "second"]) passes(toolRun("check-launch", ["--approve", approveJson, "--plan", planFile(), ...ackLeft]), /CHECK-LAUNCH APPROVE OK/, `check-launch --approve, the ${signer} signer (R9-10)`);
  const approveT = JSON.parse(readFileSync(approveJson, "utf8"));
  refused(toolRun("check-launch", ["--approve", write("approve-plus-one.json", { ...approveT, data: encodeFunctionData({ abi: ERC20, functionName: "approve", args: [ARC_PORTAL, spend + 1n] }) }), "--plan", planFile(), ...ackLeft]), /APPROVE_WRONG_AMOUNT/, "check-launch --approve on an approval one raw unit above the spend");
  await safeRun(plainCall(USDC, approveT.data, 0), "approve(Portal, exactly what the launch spends)");
  const supplyAck = (r: SpawnSyncReturns<string>) => /--ack-safe-supply-bps (\d+)/.exec(r.stderr + r.stdout)?.[1];
  const checkJson = join(out, "check-launch-tx.json");
  let launchCheck = toolRun("check-launch", ["--tx", launchJson, "--plan", planFile(), ...ackLeft, "--json", checkJson]);
  const launchSupply = supplyAck(launchCheck);
  if (launchCheck.status !== 0 && launchSupply) {
    log(`   check-launch asks for --ack-safe-supply-bps ${launchSupply}: the Safe would hold under 70% of the new supply at this turnout. Stated exactly, as an operator would after reading it.`);
    launchCheck = toolRun("check-launch", ["--tx", launchJson, "--plan", planFile(), ...ackLeft, "--ack-safe-supply-bps", launchSupply, "--json", checkJson]);
  }
  passes(launchCheck, /safeTxHash/, "check-launch --tx on build-launch's launch.json (the first signer)");
  const supplyArgs = launchSupply ? ["--ack-safe-supply-bps", launchSupply] : [];
  passes(toolRun("check-launch", ["--tx", builderJson, "--safe-tx-gas", launchGas.toString(), "--plan", planFile(), ...ackLeft, ...supplyArgs]), /CHECK-LAUNCH OK/, "check-launch --tx on build-launch's transaction-builder export with --safe-tx-gas (the second signer)");
  if (waived) {
    // HH1: with the fee waived, no USDC may leave the Safe between the sale and the launch. One raw unit out, on a fork snapshot that's undone.
    // Sent as the Safe, impersonated, not through execTransaction: a Safe transaction would use launch.json's nonce, and check-launch would
    // then stop on STALE_NONCE before it reads the transfer (the first M1.11 rehearsal at 32113230 failed exactly so).
    const outSnap = (await raw("evm_snapshot", [])) as Hex;
    await fuel(SAFE);
    await tx(SAFE, USDC, encodeFunctionData({ abi: ERC20, functionName: "transfer", args: [STRANGER, 1n] }), "one raw USDC out of the Safe, impersonated (undone)");
    refused(toolRun("check-launch", ["--tx", launchJson, "--plan", planFile(), ...ackLeft, ...supplyArgs]), /FEE_WAIVED_USDC_OUT/, "check-launch --tx after one raw USDC left the Safe, with the fee waived (HH1)");
    assert((await raw("evm_revert", [outSnap])) === true, "the fork didn't return from the USDC-out case");
  }
  const params = decodeLaunch(launchT.data);
  const wrongPayout = launchData({ ...params, payout: { ...params.payout, wallet: STRANGER } });
  refused(toolRun("check-launch", ["--tx", write("launch-wrong.json", { ...launchT, data: wrongPayout }), "--plan", planFile(), ...ackLeft, ...supplyArgs]), /PAYOUT_NOT_TEAM/, "check-launch on a launch paying a stranger as creator");
  refused(toolRun("check-launch", ["--tx", write("launch-gas0.json", { ...launchT, safeTxGas: "0" }), "--plan", planFile(), ...ackLeft, ...supplyArgs]), /SAFE_TX_GAS/, "check-launch on the launch with safeTxGas 0 (R9-09)");
  refused(toolRun("check-launch", ["--tx", launchJson, "--plan", write("plan-launch-nomods.json", { ...plan, allowedModules: [] }), ...ackLeft, ...supplyArgs]), /MODULES_NOT_STATED/, "check-launch with a plan stating [] (DD3)");
  const token = getAddress((await client.readContract({ address: ARC_PORTAL, abi: PORTAL, functionName: "predictToken", args: [SAFE, params.tokenSalt, params.name, params.symbol] })) as Address);
  const launched = await safeRun(plainCall(ARC_PORTAL, launchT.data, 0, launchGas), "the launch, with build-launch's safeTxGas");
  const launch = { token };
  const held = await bal(launch.token, SAFE);
  const curveOut = BigInt(JSON.parse(readFileSync(checkJson, "utf8")).curveTokensOut);
  assert(held === curveOut, "the dev buy isn't the curve's");
  assert((await bal(USDC, SAFE)) === safeUsdc0, "the Safe's own USDC moved");
  launchGasUsed = launched.gasUsed;
  log(`   the launch used ${launched.gasUsed} gas, ${(Number((launched.gasUsed * 10_000n) / ARC_TX_GAS_CAP) / 100).toFixed(2)}% of Arc's ${ARC_TX_GAS_CAP} per-transaction cap (safeTxGas ${launchGas})`);
  log(`   launched ${launch.token}; the Safe holds ${fmt(held, 18)} (${(Number((held * 10_000n) / TOTAL_SUPPLY_NEW) / 100).toFixed(2)}% of supply), exactly the curve; the Safe's own ${fmt(safeUsdc0, 6)} USDC is still there`);
  log("   step 9b: there is none. PRD v1.4 Y4 and X1 removed it (the dev buy goes straight to the Safe, and there is no leftover USDC). Checked above: the opening buy's recipient is the Safe, and the Safe ends with exactly its own USDC.");

  // ================================================================ step 9: plan-step10
  head("runbook step 9: plan-step10, then approve and depositNewToken through the Safe");
  const plan9 = join(out, "plan9.json");
  const stepArgs = [...common, "--new-token", launch.token, "--new-tokens-held", held.toString(), "--sale-tx", sale.transactionHash, "--launch-tx", launched.transactionHash, "--plan", planFile()];
  let planned = toolRun("plan-step10", [...stepArgs, "--json", plan9]);
  const planSupply = supplyAck(planned);
  if (planned.status !== 0 && planSupply) {
    log(`   plan-step10 asks for --ack-safe-supply-bps ${planSupply}: stated exactly.`);
    planned = toolRun("plan-step10", [...stepArgs, "--json", plan9, "--ack-safe-supply-bps", planSupply]);
  }
  passes(planned, /PLAN OK/, "plan-step10 (each signer)");
  refused(toolRun("plan-step10", [...stepArgs.map((v) => (v === held.toString() ? (held - 1n).toString() : v)), ...(planSupply ? ["--ack-safe-supply-bps", planSupply] : [])]), /not what the owner/, "plan-step10 with --new-tokens-held one raw unit short");
  refused(toolRun("plan-step10", [...stepArgs.filter((v, i, all) => v !== "--plan" && all[i - 1] !== "--plan"), "--plan", write("plan-nomods.json", { allowedModules: [], ...feeOnlyTerms }), ...(planSupply ? ["--ack-safe-supply-bps", planSupply] : [])]), /MODULES_NOT_STATED/, "plan-step10 with a plan stating [] (DD3)");
  const p9 = JSON.parse(readFileSync(plan9, "utf8"));
  const n = await client.readContract({ address: SAFE, abi: SAFE_ABI, functionName: "nonce" });
  const h = (to: Address, data: Hex, nonce: bigint) => client.readContract({ address: SAFE, abi: SAFE_ABI, functionName: "getTransactionHash", args: [to, 0n, data, 0, 0n, 0n, 0n, "0x0000000000000000000000000000000000000000", "0x0000000000000000000000000000000000000000", nonce] });
  assert(p9.approveSafeTxHash === (await h(launch.token, p9.approveData, n)) && p9.depositSafeTxHash === (await h(mig, p9.depositData, n + 1n)), "the printed safeTxHashes aren't the Safe's own");
  log(`   the printed safeTxHashes equal the Safe's getTransactionHash at nonce ${n} and ${n + 1n}: ${p9.approveSafeTxHash}, ${p9.depositSafeTxHash}`);
  await safeRun(plainCall(launch.token, p9.approveData, 0), "approve(migration, amount)");
  await safeRun(plainCall(mig, p9.depositData, 0), "depositNewToken");
  const rate = await mread<bigint>(mig, "rateWad");
  const outstanding0 = await mread<bigint>(mig, "outstanding");
  const reserve0 = await mread<bigint>(mig, "lateReserve");
  const migNew0 = await bal(launch.token, mig);
  const dust0 = migNew0 - outstanding0 - reserve0;
  assert(rate === (migNew0 * 10n ** 18n) / (totalDeposited + lateTotal) && reserve0 === (lateTotal * rate) / 10n ** 18n && BigInt(p9.lateReserve) === reserve0, "HH5: the rate or the reserve isn't plan-step10's floor(C * 1e18 / (D + L))");
  log(`   Claiming (HH5): rateWad ${rate} = floor(${migNew0} x 1e18 / (D ${totalDeposited} + L ${lateTotal})) (${(Number(rate / 10n ** 12n) / 1e6).toFixed(6)} new per KAIRO on time, ${(Number((rate * 3n) / 4n / 10n ** 12n) / 1e6).toFixed(6)} late); outstanding ${outstanding0}, late reserve ${reserve0}, dust ${dust0} raw (the rate's rounding)`);

  // ================================================================ step 10: claims, a late claim, day 90, burnAll
  head("runbook step 10: on-time claims, a late claim, day 90, burnAll");
  let claimed = 0n;
  for (const d of depositors) {
    const before = await bal(launch.token, d.address);
    await tx(d.address, mig, mcall("claim", []), "claim");
    const got = (await bal(launch.token, d.address)) - before;
    assert(got === (d.balance * rate) / 10n ** 18n, "a claim paid other than deposited x rate");
    claimed += got;
    log(`   ${d.address} claimed ${fmt(got, 18)} (deposited x rate, floored)`);
  }
  const lateAmount = lateHolder.balance;
  const quoteJson = join(out, "late-quote.json");
  passes(toolRun("late-quote", ["--migration", mig, "--amount", lateAmount.toString(), "--json", quoteJson, "--holder", lateHolder.address, "--snapshot", join(snapDir, "proofs.json"), "--checkpoint", join(cpDir, "proofs.json")]), /You will receive .*75% of the on-time rate/, "late-quote --holder for the honest late claimer (HH5: a fixed number)");
  const lq = JSON.parse(readFileSync(quoteJson, "utf8"));
  const lateGrossWant = (lateAmount * rate) / 10n ** 18n;
  assert(BigInt(lq.payout) === (lateGrossWant * 7_500n) / 10_000n && BigInt(lq.gross) === lateGrossWant, "late-quote's payout isn't floor(floor(amount x rate) x 75%)");
  await fuel(lateHolder.address);
  await tx(lateHolder.address, KAIRO, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [mig, lateAmount] }), "approve exactly the late deposit");
  const lateBefore = await bal(launch.token, lateHolder.address);
  const penaltyBefore = await mread<bigint>(mig, "totalPenaltyHeld");
  const deadBefore = await bal(KAIRO, DEAD);
  const lateRx = await tx(lateHolder.address, mig, mcall("lateDepositAndClaim", [lateAmount, lateHolder.balance, lateHolder.proof, eligibilityOf(lateHolder.address)]), "the late claim");
  const latePaid = (await bal(launch.token, lateHolder.address)) - lateBefore;
  const penalty = (await mread<bigint>(mig, "totalPenaltyHeld")) - penaltyBefore;
  log(`   ${lateHolder.address} late-claimed ${fmt(lateAmount, 18)} KAIRO: paid ${fmt(latePaid, 18)} (late-quote said ${fmt(BigInt(lq.payout), 18)}; exactly 75% of the on-time ${fmt(lateGrossWant, 18)}), penalty kept ${fmt(penalty, 18)}, its KAIRO to ${DEAD}, in ${lateRx.transactionHash}`);
  assert(latePaid === BigInt(lq.payout) && latePaid + penalty === lateGrossWant, "the late claim paid other than late-quote's fixed payout");
  assert((await bal(KAIRO, DEAD)) - deadBefore === lateAmount, "the late claimer's KAIRO didn't all go to dEaD");
  assert((await bal(USDC, mig)) === 0n && (await bal(KAIRO, mig)) === 0n, "the migration kept USDC or KAIRO from the late claim");
  // HH3: the capped attacker. It holds its whole snapshot balance again, and its late claim is held to what it kept at the sale.
  const kept = eligibilityOf(attacker.address)[0].amount;
  assert(kept === attacker.balance - attackerMoved, `the attacker's checkpoint is ${kept}, and it kept ${attacker.balance - attackerMoved}`);
  await fuel(attacker.address);
  await tx(attacker.address, KAIRO, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [mig, attacker.balance] }), "approve the attacker's whole snapshot balance");
  const greedy = await send(attacker.address, mig, mcall("lateDepositAndClaim", [attacker.balance, attacker.balance, attacker.proof, eligibilityOf(attacker.address)]));
  assert(greedy.status === "reverted", "a late claim of the attacker's whole snapshot balance should revert (ExceedsEligibleBalance)");
  refused(toolRun("late-quote", ["--migration", mig, "--amount", attacker.balance.toString(), "--holder", attacker.address, "--snapshot", join(snapDir, "proofs.json"), "--checkpoint", join(cpDir, "proofs.json")]), /LATE_LIMIT/, "late-quote --holder for more than the attacker's checkpoint");
  const attackerNewBefore = await bal(launch.token, attacker.address);
  const attackerPenaltyBefore = await mread<bigint>(mig, "totalPenaltyHeld");
  const keptRx = await tx(attacker.address, mig, mcall("lateDepositAndClaim", [kept, attacker.balance, attacker.proof, eligibilityOf(attacker.address)]), "the attacker's late claim of exactly what it kept");
  log(`   HH6: ${attacker.address} moved ${fmt(attackerMoved, 18)} KAIRO away in the sale's block before the sale and got it back after it; its late claim of its whole ${fmt(attacker.balance, 18)} reverted, and of exactly the ${fmt(kept, 18)} it kept passed (${keptRx.transactionHash})`);
  const attackerPaid = (await bal(launch.token, attacker.address)) - attackerNewBefore;
  const attackerPenalty = (await mread<bigint>(mig, "totalPenaltyHeld")) - attackerPenaltyBefore;
  assert(attackerPaid + attackerPenalty === (kept * rate) / 10n ** 18n && attackerPaid === (((kept * rate) / 10n ** 18n) * 7_500n) / 10_000n, "the attacker's kept late claim isn't 75% of the on-time rate");
  const reserveLeft = await mread<bigint>(mig, "lateReserve");
  assert(reserve0 - reserveLeft === latePaid + penalty + attackerPaid + attackerPenalty, "the reserve didn't lose exactly the two draws");
  log(`   HH3: the attacker's kept claim paid ${fmt(attackerPaid, 18)} new tokens; penalty kept ${fmt(attackerPenalty, 18)}`);
  const burnAt = await mread<bigint>(mig, "burnAt");
  await raw("evm_setNextBlockTimestamp", [Number(burnAt) + 1]);
  await raw("evm_mine", []);
  await fuel(tooLate.address);
  await tx(tooLate.address, KAIRO, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [mig, tooLate.balance] }), "approve");
  const after90 = await send(tooLate.address, mig, mcall("lateDepositAndClaim", [tooLate.balance, tooLate.balance, tooLate.proof, eligibilityOf(tooLate.address)]));
  assert(after90.status === "reverted", "a late claim after day 90 should revert");
  log(`   REFUSED as it should be: ${tooLate.address}'s late claim after day 90 reverted (R-7 needs now < burnAt)`);
  refused(toolRun("late-quote", ["--migration", mig, "--amount", "1000000000000000000", "--block", (await client.getBlockNumber({ cacheTime: 0 })).toString()]), /claim window closed/, "late-quote past day 90");
  const newInMig = await bal(launch.token, mig);
  const burn = await tx(STRANGER, mig, mcall("burnAll", []), "burnAll by anyone");
  assert((await mread<number>(mig, "phase")) === 4 && (await bal(launch.token, mig)) === 0n && (await bal(KAIRO, mig)) === 0n, "burnAll");
  log(`   past day 90: burnAll by a stranger burned ${fmt(newInMig, 18)} new tokens to ${DEAD} (unclaimed on-time entitlements, the unclaimed late reserve ${fmt(reserveLeft, 18)}, the penalties and the dust), in ${burn.transactionHash}`);

  // ================================================================ the money, end to end
  head("the money, end to end, to the raw unit");
  const dep = depositors.reduce((s, d) => s + d.balance, 0n);
  const lines: Array<[string, bigint, string]> = [
    ["KAIRO deposited (5 holders)", dep, "KAIRO"],
    ["KAIRO withdrawn and sold (= deposited)", withdrawn, "KAIRO"],
    ["USDC from the sale", proceeds, "USDC"],
    [waived ? "  fee: waived (feeBps 0), no transfer" : `  ${feePercent(feeBps)} fee to the test fee wallet`, feeRaw, "USDC"],
    ["  seed", seed, "USDC"],
    ["  launch fee", launchFee, "USDC"],
    ["  opening (dev) buy", openingBuy, "USDC"],
    ["  left in the Safe from the sale", (await bal(USDC, SAFE)) - safeUsdc0, "USDC"],
    ["the Safe's own USDC, before and after", safeUsdc0, "USDC"],
    ["new tokens to the Safe (dev buy)", held, "NEW"],
    ["  deposited into the migration (C)", migNew0, "NEW"],
    ["  owed on time (outstanding = D x rate)", outstanding0, "NEW"],
    ["  late reserve (L x rate)", reserve0, "NEW"],
    ["  dust at the start (rate rounding)", dust0, "NEW"],
    ["  claimed on time", claimed, "NEW"],
    ["  late payout (the honest late claim)", latePaid, "NEW"],
    ["  late penalty kept, then burned", penalty, "NEW"],
    ["  late payout (HH6: the capped attacker)", attackerPaid, "NEW"],
    ["  its penalty kept, then burned", attackerPenalty, "NEW"],
    ["  late reserve unclaimed at day 90", reserveLeft, "NEW"],
    ["  burned at day 90", newInMig, "NEW"],
  ];
  for (const [what, v, unit] of lines) log(`   ${what.padEnd(48)} ${v.toString().padStart(32)} raw ${unit}`);
  assert(dep === withdrawn && dep === totalDeposited, "KAIRO: deposited = withdrawn");
  assert(proceeds === feeRaw + seed + launchFee + openingBuy, "USDC: sale = fee + seed + launch fee + dev buy, to the raw unit");
  assert(held === migNew0, "new tokens: the Safe deposited all it held");
  const lateDrawn = latePaid + penalty + attackerPaid + attackerPenalty;
  assert(migNew0 === outstanding0 + reserve0 + dust0, "new tokens: C = outstanding + reserve + dust");
  assert(migNew0 === claimed + latePaid + attackerPaid + newInMig, "new tokens: C = claimed + late payouts + burned (penalties, unclaimed reserve and dust inside the burn)");
  assert(newInMig === outstanding0 - claimed + (reserve0 - lateDrawn) + penalty + attackerPenalty + dust0, "the burn: unclaimed on time + unclaimed reserve + penalties + dust");
  assert(reserveLeft === reserve0 - lateDrawn, "the reserve: what was left at day 90");
  log(`   reconciled: KAIRO ${dep} = ${withdrawn}; USDC ${proceeds} = ${feeRaw} + ${seed} + ${launchFee} + ${openingBuy}; new tokens C ${migNew0} = ${outstanding0} on time + ${reserve0} reserve + ${dust0} dust = ${claimed} claimed + ${latePaid + attackerPaid} paid late + ${newInMig} burned`);
  log(`   the burn: ${outstanding0 - claimed} unclaimed on time + ${reserveLeft} unclaimed reserve + ${penalty + attackerPenalty} penalties + ${dust0} dust = ${newInMig}; the two late claims' KAIRO, ${lateAmount + kept} raw, went to ${DEAD} at the claims; nothing reached any other address`);
  const safeNonceEnd = await client.readContract({ address: SAFE, abi: SAFE_ABI, functionName: "nonce" });
  const [ownersEnd, thresholdEnd] = await Promise.all([client.readContract({ address: SAFE, abi: SAFE_ABI, functionName: "getOwners" }), client.readContract({ address: SAFE, abi: SAFE_ABI, functionName: "getThreshold" })]);
  assert(ownersEnd.join() === owners.join() && thresholdEnd === threshold && (await readModules(client, SAFE)).join() === modules.join() && (await configSlots()).join() === config0, "the Safe's owners, threshold, modules, fallback handler, guards or singleton changed");
  log(`   the Safe executed ${safeNonceEnd - safeNonce0} transactions (nonce ${safeNonce0} to ${safeNonceEnd}); its owners, threshold, modules, fallback handler, guards and singleton are unchanged`);
  write("summary.json", { block: block.toString(), feeBps: feeBps.toString(), migration: mig, deployTx, newToken: launch.token, proceeds, feeRaw, seed, launchFee, openingBuy, held, rate, lateTotal, outstanding0, reserve0, dust0, claimed, latePaid, penalty, attackerPaid, attackerPenalty, reserveLeft, burned: newInMig, table, lateRange });
  if (skipped.length > 0) {
    console.log(`\nREHEARSAL INCOMPLETE at Arc block ${block}: these were not run: ${skipped.join("; ")}. Everything that ran passed. Not a pass.`);
    process.exitCode = 2;
    return;
  }
  console.log(`\nREHEARSAL PASSED at Arc block ${block}: every runbook step through the tools, every pass line printed, and every wrong input refused. The launch used ${launchGasUsed} gas, ${(Number((launchGasUsed * 10_000n) / ARC_TX_GAS_CAP) / 100).toFixed(2)}% of Arc's cap.${stated.length > 0 ? ` STATED BY HAND, not verified by this run: ${stated.join("; ")}.` : ""} Re-run on launch day: npm run rehearse:live`);
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message.replace(/https?:\/\/\S+/g, "<url>") : error);
    process.exitCode = 1;
  })
  .finally(() => exitAfterStopping());
