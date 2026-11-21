/**
 * Proves plan-step10 on a local anvil against a real ArgusMigration with mock tokens. No mainnet and no key. The tool
 * forks this anvil exactly as it would fork Arc, through the shared startFork (M1.10 R9-26), with ARC_ANVIL set to plain anvil's full
 * path: this chain has no USDC precompile to need arc-anvil for. Prerequisite: `forge build` in contracts-migrate, anvil on PATH (for
 * this proof's own chain; the planner itself no longer looks anvil up on PATH).
 * prove:own-launch runs the same planner on an Arc fork, with chain 5042's pins and the real Portal 9 line.
 */
import { withFeeBps } from "./fee-flag.js";
import { step9Args, stubCheckpointAtSale } from "./checkpoint-stub.js";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { LAUNCH_SELECTOR } from "../src/own-launch.js";
import { ARC_TX_GAS_CAP } from "../src/safe-tx.js";
import { stopChild, TSX_NODE } from "./children.js";
import { createPublicClient, encodeAbiParameters, encodeFunctionData, getAddress, http, keccak256, parseAbi, type Abi, type Address, type Hex, type PublicClient } from "viem";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const out = resolve(root, "../../contracts-migrate/out");
const artifact = (file: string, name: string) => JSON.parse(readFileSync(join(out, file, `${name}.json`), "utf8"));
const MIG = artifact("ArgusMigration.sol", "ArgusMigration");
const TOKEN = artifact("MockERC20.sol", "MockERC20");
const POOL = artifact("MockSwapVenues.sol", "MockSourcePool");
const MANAGER = artifact("MockSwapVenues.sol", "MockPoolManager");
const PORTAL = artifact("MockSwapVenues.sol", "MockPortal");
const SAFE = artifact("MockSwapVenues.sol", "MockLaunchingSafe");
const WAD = 10n ** 18n;
const tmp = mkdtempSync(join(tmpdir(), "step10-"));

const OWNER = getAddress("0x00000000000000000000000000000000000000a1");
const HOLDER = getAddress("0x00000000000000000000000000000000000000b2");
const OUTSIDER = getAddress("0x00000000000000000000000000000000000000c3");
const TOTAL = 832412140939783456914851565n; // real-sized, so the rate's rounding is real
const HELD = 1_000_000_000n * WAD;
const HOOK = getAddress("0x00000000000000000000000000000000000028ec");

function freePort(): Promise<number> {
  return new Promise((ok, no) => {
    const s = createServer();
    s.once("error", no);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number };
      s.close(() => ok(port));
    });
  });
}
function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`PROOF FAILED: ${message}`);
}

const anvils: ChildProcess[] = [];
let cases = 0;
let lastDeployTx: Hex = "0x";
const pass = (name: string) => {
  cases++;
  console.log(`  ok ${String(cases).padStart(2)}. ${name}`);
};

async function startAnvil(extra: string[]) {
  const port = await freePort();
  anvils.push(spawn("anvil", ["--port", String(port), "--auto-impersonate", "--silent", ...extra], { stdio: "ignore" }));
  const rpc = `http://127.0.0.1:${port}`;
  const client = createPublicClient({ transport: http(rpc, { timeout: 120_000 }) }) as PublicClient;
  for (let i = 0; ; i++) {
    try {
      await client.getChainId();
      break;
    } catch (error) {
      if (i > 300) throw error;
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  return { rpc, client };
}

/** R10-20: every proof send carries at most Arc's per-transaction cap, 16,777,216 gas, not 30,000,000: nothing passes here that Arc can't mine. */
const TX_GAS = `0x${ARC_TX_GAS_CAP.toString(16)}`;

function chain(client: PublicClient) {
  const raw = (method: string, params: unknown[]) => client.request({ method: method as never, params: params as never });
  const tx = async (from: Address, to: Address | null, data: Hex) => {
    const hash = (await raw("eth_sendTransaction", [{ from, ...(to ? { to } : {}), data, gas: TX_GAS }])) as Hex;
    const receipt = await client.waitForTransactionReceipt({ hash, timeout: 120_000 });
    assert(receipt.status === "success", `tx to ${to} reverted`);
    return receipt;
  };
  const tryTx = async (from: Address, to: Address, data: Hex) => {
    const hash = (await raw("eth_sendTransaction", [{ from, to, data, gas: TX_GAS }])) as Hex;
    return (await client.waitForTransactionReceipt({ hash, timeout: 120_000 })).status === "success";
  };
  const deploy = async (a: { abi: Abi; bytecode: { object: Hex } }, args: unknown[]) => {
    const ctor = a.abi.find((x) => x.type === "constructor") as { inputs: never } | undefined;
    const encoded = ctor ? encodeAbiParameters(ctor.inputs, args as never) : "0x";
    const receipt = await tx(OWNER, null, (a.bytecode.object + encoded.slice(2)) as Hex);
    lastDeployTx = receipt.transactionHash;
    return getAddress(receipt.contractAddress!);
  };
  return { raw, tx, tryTx, deploy };
}

const call = (abi: Abi, functionName: string, args: unknown[]) => encodeFunctionData({ abi, functionName, args } as never);

const SAFE_ZERO = "0x0000000000000000000000000000000000000000";
const execData = (to: Address, data: Hex) => call(SAFE.abi, "execTransaction", [to, 0n, data, 0, 0n, 0n, 0n, SAFE_ZERO, SAFE_ZERO, "0x"]) as Hex;
/** A launch as plan-step10 sees one: execTransaction of `launch`'s selector on the Portal. The mock's fallback takes its own arguments. */
function safeLaunch(c: ReturnType<typeof chain>, portal: Address, token: Address, quote: Address, nothing: boolean, tokensOut: bigint) {
  if (nothing) return c.tx(HOLDER, OWNER, execData(token, call(TOKEN.abi, "approve", [OUTSIDER, 0n]) as Hex));
  const args = encodeAbiParameters([{ type: "address" }, { type: "address" }, { type: "address" }, { type: "address" }, { type: "uint256" }], [token, quote, HOOK, OWNER, tokensOut]);
  return c.tx(HOLDER, OWNER, execData(portal, `${LAUNCH_SELECTOR}${args.slice(2)}` as Hex));
}

/** A migration at the phase depositNewToken needs, with TOTAL deposited through the real deposit path. */
async function withdrawnMigration(client: PublicClient, opts: { deposit?: boolean; newTokenFeeBps?: bigint; stopBeforeWithdraw?: boolean; launched?: boolean; quoteOverride?: Address; tokensOut?: bigint; sold?: bigint; usdcOutBeforeLaunch?: bigint } = {}) {
  const c = chain(client);
  await c.raw("anvil_setCode", [OWNER, SAFE.deployedBytecode.object]); // Z2: the owner is a Safe, and anvil still lets it send
  await c.raw("anvil_setBalance", [OWNER, "0x56BC75E2D63100000"]);
  await c.raw("anvil_setBalance", [HOLDER, "0x56BC75E2D63100000"]);
  const oldT = await c.deploy(TOKEN, [18, 0n]);
  const newT = await c.deploy(TOKEN, [18, opts.newTokenFeeBps ?? 0n]);
  const usdc = await c.deploy(TOKEN, [6, 0n]);
  const pool = await c.deploy(POOL, [oldT, usdc, 10n ** 18n]);
  const manager = await c.deploy(MANAGER, [100n, 10n ** 18n]);
  const portal = await c.deploy(PORTAL, [manager]);
  const mig = await c.deploy(MIG, [oldT, usdc, pool, portal, OWNER, 86400n, 90n * 86400n, 2500, 30n * 86400n]);
  deployTxOf.set(mig, lastDeployTx);
  const leaf = keccak256(keccak256(encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [HOLDER, TOTAL])));
  await c.tx(OWNER, mig, call(MIG.abi, "openDeposits", [leaf, 1n, "ipfs://proof"]) as Hex);
  if (opts.deposit !== false) {
    await c.tx(OWNER, oldT, call(TOKEN.abi, "mint", [HOLDER, TOTAL]) as Hex);
    await c.tx(HOLDER, oldT, call(TOKEN.abi, "approve", [mig, TOTAL]) as Hex);
    await c.tx(HOLDER, mig, call(MIG.abi, "deposit", [TOTAL, TOTAL, []]) as Hex);
  }
  await c.tx(OWNER, newT, call(TOKEN.abi, "mint", [OWNER, HELD]) as Hex);
  if (!opts.stopBeforeWithdraw) {
    await c.raw("evm_increaseTime", [86400]);
    await c.raw("evm_mine", []);
    await c.tx(OWNER, mig, call(MIG.abi, "withdrawDeposits", [OWNER]) as Hex);
  }
  // The sale, as the pool logs it. The mock's token0 is the old token, and what it pays is one raw unit, so any spend covers it.
  await c.tx(OWNER, oldT, call(TOKEN.abi, "approve", [pool, TOTAL]) as Hex);
  const sold = await c.tx(HOLDER, pool, call(POOL.abi, "announceSale", [OWNER, opts.stopBeforeWithdraw || opts.deposit === false ? 0n : (opts.sold ?? TOTAL), -1n]) as Hex);
  saleTxOf.set(mig, sold.transactionHash);
  // HH1: a USDC transfer out of the Safe between the sale and the launch, for the waived-fee cases.
  if (opts.usdcOutBeforeLaunch !== undefined) {
    await c.tx(OWNER, usdc, call(TOKEN.abi, "mint", [OWNER, opts.usdcOutBeforeLaunch]) as Hex);
    await c.tx(OWNER, usdc, call(TOKEN.abi, "transfer", [OUTSIDER, opts.usdcOutBeforeLaunch]) as Hex);
  }
  // The Safe's launch, after the withdrawal as in the runbook. launched: false is a Safe transaction that launched nothing.
  const launch = await safeLaunch(c, portal, newT, opts.quoteOverride ?? usdc, opts.launched === false, opts.tokensOut ?? HELD);
  launchTxOf.set(mig, launch.transactionHash);
  portalOf.set(mig, portal);
  return { mig, newT, oldT, portal, usdc, c, launchTx: launch.transactionHash };
}

// DD3: the planner needs --plan stating the owner Safe's modules. MockLaunchingSafe has none, so the plan states [].
const noModulesPlan = join(mkdtempSync(join(tmpdir(), "step10-plan-")), "plan.json");
// HH1: every plan states feeBps; 250 is the 2.5% example.
writeFileSync(noModulesPlan, JSON.stringify({ allowedModules: [], feeBps: 250, feeWallet: "0x00000000000000000000000000000000000fee01" }));
/** Plain anvil's full path, for the planner's fork, which no longer looks anvil up on PATH (R9-26). */
function plainAnvil(): string {
  if (process.env.ARC_ANVIL) return process.env.ARC_ANVIL;
  const found = spawnSync(process.platform === "win32" ? "where" : "which", ["anvil"], { encoding: "utf8" });
  const path = found.stdout.split(/\r?\n/).map((l) => l.trim()).find((l) => l && existsSync(l));
  if (!path) throw new Error("anvil isn't on PATH");
  return path;
}
const forkBinary = plainAnvil();
function planner(rpc: string | undefined, args: string[], env: Record<string, string> = {}) {
  const full = args.includes("--preflight") || args.includes("--plan") ? args : [...args, "--plan", noModulesPlan];
    // HH3: the sale-block checkpoint step 9 needs, as a stub on this fork (checkpoint-stub.ts).
    { const s9 = step9Args(full); if (s9 && rpc) stubCheckpointAtSale(rpc, s9.migration, s9.saleTx); }
  const r = spawnSync(process.execPath, [...TSX_NODE, "src/plan-step10.ts", ...withFeeBps("plan-step10", full)], { cwd: root, env: { ...process.env, ARC_RPC_URL: rpc, ARC_ANVIL: forkBinary, ...env }, encoding: "utf8" });
  if (rpc) assert(!(r.stdout + r.stderr).includes(rpc), "the RPC URL reached the output");
  return r;
}
const launchTxOf = new Map<Address, Hex>();
const portalOf = new Map<Address, Address>();
const deployTxOf = new Map<Address, Hex>();
const saleTxOf = new Map<Address, Hex>();
const baseArgs = (mig: Address, newT: Address, held: bigint) => ["--migration", mig, "--new-token", newT, "--new-tokens-held", held.toString(), "--safe", OWNER, "--portal", portalOf.get(mig)!, "--migration-deploy-tx", deployTxOf.get(mig)!, "--sale-tx", saleTxOf.get(mig)!, "--launch-tx", launchTxOf.get(mig)!];

async function main() {
  const { rpc, client } = await startAnvil([]);
  const { mig, newT } = await withdrawnMigration(client);
  const c = chain(client);
  const read = <T>(functionName: string) => client.readContract({ address: mig, abi: MIG.abi, functionName } as never) as Promise<T>;
  const totalDeposited = await read<bigint>("totalDeposited");
  assert(totalDeposited === TOTAL, "setup");
  const stateBefore = await client.getBlockNumber({ cacheTime: 0 });
  console.log(`local anvil at block ${stateBefore}, migration ${mig}, totalDeposited ${TOTAL}\n`);

  // ---- 1. a correct plan
  const planJson = join(tmp, "plan.json");
  const good = planner(rpc, [...baseArgs(mig, newT, HELD), "--json", planJson]);
  console.log(good.stdout);
  assert(good.status === 0, `correct plan exited ${good.status}: ${good.stderr}`);
  const plan = JSON.parse(readFileSync(planJson, "utf8"));
  const wantRate = (HELD * WAD) / TOTAL;
  assert(BigInt(plan.rateWad) === wantRate, "rate differs from the formula");
  assert(BigInt(plan.outstanding) === (TOTAL * wantRate) / WAD, "outstanding differs");
  assert(BigInt(plan.amount) === HELD, "amount is every new token the Safe holds");
  assert(/PLAN OK: 12 of 12/.test(good.stdout), "expected twelve checks (HH5: lateTotal and the late reserve; the stored pool key is gone)");
  assert(/to .*\n\s+approve\(spender/.test(good.stdout) && /depositNewToken\(newToken_/.test(good.stdout), "Safe parameters not printed");
  assert((await read<number>("phase")) === 2, "the planner changed the real chain");
  assert((await client.getBlockNumber({ cacheTime: 0 })) === stateBefore, "the planner sent something to the chain it was pointed at");
  assert(plan.launchedToken === newT && plan.launchTx === launchTxOf.get(mig), "the plan's JSON doesn't carry the launch evidence");
  pass("correct plan: exit 0, formula holds, 11 fork checks including outstanding and both Safe executions, and the chain it read did not move");

  // ---- M1.7 Q5: step 9 runs through the Safe's execTransaction, and the planner prints the hash the Safe itself gives each transaction
  const safeNonce = (await client.readContract({ address: OWNER, abi: SAFE.abi, functionName: "nonce" } as never)) as bigint;
  const safeHash = (to: Address, data: Hex, nonce: bigint) => client.readContract({ address: OWNER, abi: SAFE.abi, functionName: "getTransactionHash", args: [to, 0n, data, 0, 0n, 0n, 0n, SAFE_ZERO, SAFE_ZERO, nonce] } as never) as Promise<Hex>;
  const [wantApproveHash, wantDepositHash] = [await safeHash(newT, plan.approveData, safeNonce), await safeHash(mig, plan.depositData, safeNonce + 1n)];
  assert(plan.approveSafeTxHash === wantApproveHash && plan.depositSafeTxHash === wantDepositHash && plan.safeNonce === safeNonce.toString(), "the plan's safeTxHashes aren't the Safe's own, at its nonce and the next");
  assert(good.stdout.includes(`safeTxHash ${wantApproveHash}`) && good.stdout.includes(`safeTxHash ${wantDepositHash}`) && /SIMULATED through the Safe's execTransaction/.test(good.stdout) && /approve executed through the Safe's execTransaction/.test(good.stdout) && /depositNewToken executed through the Safe's execTransaction/.test(good.stdout), "the output must print both hashes and say both ran through execTransaction");
  pass("M1.7 Q5: approve and depositNewToken run through the Safe's execTransaction on the fork, and the printed safeTxHashes are the Safe's own at nonce n and n + 1");

  // ---- M1.10 R9-26: the planner forks through the shared startFork, so it needs no anvil on PATH
  const anvilDir = dirname(forkBinary);
  const noAnvilPath = (process.env.PATH ?? "").split(":").filter((d) => d && d !== anvilDir && !existsSync(join(d, "anvil"))).join(":");
  const pathless = planner(rpc, baseArgs(mig, newT, HELD), { PATH: noAnvilPath });
  assert(pathless.status === 0 && /PLAN OK: 12 of 12/.test(pathless.stdout), `with no anvil on PATH: ${pathless.status} ${pathless.stderr.slice(0, 400)}`);
  pass("R9-26: with no anvil anywhere on PATH, the plan still forks (startFork, its binary named by path) and passes 12 of 12");

  // ---- M1.10 R9-26: --verify-tx, a co-signer's check of the proposed depositNewToken
  const proposal = (name: string, o: Record<string, unknown>) => {
    const path = join(tmp, `deposit-${name}.json`);
    writeFileSync(path, JSON.stringify({ to: mig, value: "0", data: plan.depositData, operation: 0, nonce: (safeNonce + 1n).toString(), ...o }));
    return path;
  };
  const verified = planner(rpc, [...baseArgs(mig, newT, HELD), "--verify-tx", proposal("good", {})]);
  assert(verified.status === 0 && verified.stdout.includes(`VERIFIED (--verify-tx`) && verified.stdout.includes(`safeTxHash ${wantDepositHash} at nonce ${safeNonce + 1n}`) && /PLAN OK: 12 of 12/.test(verified.stdout), `verify good: ${verified.status} ${verified.stderr.slice(0, 400)}`);
  pass("R9-26 --verify-tx: the plan's own deposit, flat, at nonce n + 1: VERIFIED, simulated, and the Safe's own safeTxHash printed");
  const builderPath = join(tmp, "deposit-builder.json");
  writeFileSync(builderPath, JSON.stringify({ version: "1.0", chainId: "31337", createdAt: 1, meta: { name: "step 9 deposit", description: "", createdFromSafeAddress: OWNER }, transactions: [{ to: mig, value: "0", data: plan.depositData, contractMethod: null, contractInputsValues: null }] }));
  const viaBuilder = planner(rpc, [...baseArgs(mig, newT, HELD), "--verify-tx", builderPath]);
  assert(viaBuilder.status === 0 && /VERIFIED \(--verify-tx .*tx-builder\)/.test(viaBuilder.stdout), `verify builder: ${viaBuilder.status} ${viaBuilder.stderr.slice(0, 400)}`);
  pass("R9-26 --verify-tx: a transaction-builder export of the same deposit: VERIFIED");
  const depositAbi = parseAbi(["function depositNewToken(address newToken_, uint256 amount, uint256 rateWad_)"]);
  for (const [name, o, pattern] of [
    ["rate", { data: encodeFunctionData({ abi: depositAbi, functionName: "depositNewToken", args: [newT, HELD, BigInt(plan.rateWad) - 1n] }) }, /VERIFY_MISMATCH: .*calldata isn't this plan's depositNewToken/],
    ["amount", { data: encodeFunctionData({ abi: depositAbi, functionName: "depositNewToken", args: [newT, HELD - 1n, BigInt(plan.rateWad)] }) }, /VERIFY_MISMATCH: .*calldata/],
    ["nonce", { nonce: safeNonce.toString() }, /VERIFY_MISMATCH: .*its nonce is/],
    ["to", { to: newT }, /VERIFY_MISMATCH: .*calls/],
    ["safetxgas", { safeTxGas: "1" }, /VERIFY_MISMATCH: .*safeTxGas 1/],
    ["refund", { gasPrice: "1" }, /VERIFY_MISMATCH: .*gasPrice 1/],
    ["value", { value: "1" }, /VERIFY_MISMATCH: .*value 1/],
  ] as const) {
    const r = planner(rpc, [...baseArgs(mig, newT, HELD), "--verify-tx", proposal(name, o)]);
    assert(r.status === 2 && pattern.test(r.stderr) && !/PLAN OK/.test(r.stdout), `verify ${name}: ${r.status} ${r.stderr.slice(0, 400)}`);
  }
  pass("R9-26 --verify-tx: another rate, another amount, the approve's nonce, another target, safeTxGas 1, a refund, a value: each refused, VERIFY_MISMATCH, exit 2");
  const twoTx = join(tmp, "deposit-two.json");
  writeFileSync(twoTx, JSON.stringify({ version: "1.0", chainId: "31337", createdAt: 1, meta: { name: "x", description: "", createdFromSafeAddress: OWNER }, transactions: [{ to: mig, value: "0", data: plan.depositData, contractMethod: null, contractInputsValues: null }, { to: mig, value: "0", data: plan.depositData, contractMethod: null, contractInputsValues: null }] }));
  const two = planner(rpc, [...baseArgs(mig, newT, HELD), "--verify-tx", twoTx]);
  assert(two.status === 2 && /TX_FILE: the file has 2 transactions/.test(two.stderr), `verify two: ${two.status} ${two.stderr.slice(0, 400)}`);
  pass("R9-26 --verify-tx: a builder export with two transactions: refused, TX_FILE, exit 2");
  const preflightVerify = planner(rpc, ["--preflight", "--migration", mig, "--safe", OWNER, "--portal", portalOf.get(mig)!, "--migration-deploy-tx", deployTxOf.get(mig)!, "--verify-tx", proposal("good", {})]);
  assert(preflightVerify.status === 1 && /--preflight takes only/.test(preflightVerify.stderr), `preflight verify: ${preflightVerify.status}`);
  pass("R9-26 --verify-tx with --preflight: exit 1, the preflight prints no transaction");
  // The approve executed through the Safe first: the deposit, proposed at n + 1, is now the Safe's next transaction and still verifies.
  const approveSnap = (await c.raw("evm_snapshot", [])) as Hex;
  await c.tx(HOLDER, OWNER, execData(newT, plan.approveData as Hex));
  const afterApprove = planner(rpc, [...baseArgs(mig, newT, HELD), "--verify-tx", proposal("good", {})]);
  assert(afterApprove.status === 0 && /the approve has executed, so this deposit is the Safe's next transaction, nonce/.test(afterApprove.stdout) && afterApprove.stdout.includes(`safeTxHash ${wantDepositHash} at nonce ${safeNonce + 1n}`), `after approve: ${afterApprove.status} ${afterApprove.stderr.slice(0, 400)}`);
  await c.raw("evm_revert", [approveSnap]);
  pass("R9-26 --verify-tx after the approve executed through the Safe: the same proposed deposit still verifies, with the same safeTxHash");

  // ---- 2. the old concepts are gone
  for (const flag of ["--reserve-in-deposit", "--top-up-later", "--ack-total-reserve-bps", "--operator"]) {
    const r = planner(rpc, [...baseArgs(mig, newT, HELD), flag, "1"]);
    assert(r.status === 1 && /Unknown option/.test(r.stderr), `${flag} should be refused, got ${r.status}`);
  }
  pass("--reserve-in-deposit, --top-up-later, --ack-total-reserve-bps and --operator are gone: all refused as unknown options, exit 1");

  // ---- 3. the mistyped rate route (audit F-1)
  const typed = wantRate / 3n;
  const coverageAtTyped = (TOTAL * typed) / WAD + 1n;
  // 3a. the contract itself lets it through, which is why this tool exists. Run it, then roll it back.
  const snap = (await c.raw("evm_snapshot", [])) as Hex;
  await c.tx(OWNER, newT, call(TOKEN.abi, "approve", [mig, coverageAtTyped]) as Hex);
  assert(await c.tryTx(OWNER, mig, call(MIG.abi, "depositNewToken", [newT, coverageAtTyped, typed]) as Hex), "F-1 should pass the contract when called directly");
  assert((await read<bigint>("rateWad")) === typed, "F-1 route");
  await c.raw("evm_revert", [snap]);
  assert((await read<number>("phase")) === 2, "rollback");
  pass("F-1 is real: called by hand, a rate 3x too low with an amount worked out from it passes the contract");
  // 3b. no option takes a rate
  for (const flag of ["--rate", "--rate-wad", "--rateWad", "--rate_wad", "--amount"]) {
    const r = planner(rpc, [...baseArgs(mig, newT, HELD), flag, typed.toString()]);
    assert(r.status === 1 && /Unknown option/.test(r.stderr), `${flag} should be refused, got ${r.status}`);
  }
  pass("--rate, --rate-wad, --rateWad, --rate_wad and --amount are all refused as unknown options, exit 1");
  // 3c. typing the holdings to match the rate
  const backwards = planner(rpc, baseArgs(mig, newT, coverageAtTyped));
  assert(backwards.status === 2 && /never from a rate/.test(backwards.stderr), `backwards: ${backwards.status} ${backwards.stderr}`);
  pass("newTokensHeld worked out from the typed rate is refused: it isn't what the Safe holds");

  // ---- 4. X2: tokens that aren't in the Safe. The Safe's balance matches, and only the supply floor can see the rest.
  const split = await withdrawnMigration(client);
  const elsewhere = (HELD * 2n) / 3n;
  await c.tx(OWNER, split.newT, call(TOKEN.abi, "transfer", [OUTSIDER, elsewhere]) as Hex);
  const ackMissing = ["--ack-held-below-dev-buy", elsewhere.toString()];
  // Round 1 M-1: the exact check comes first, because the receipt says what the dev buy delivered.
  const notStated = planner(rpc, baseArgs(split.mig, split.newT, HELD - elsewhere));
  assert(notStated.status === 2 && /Z2 HOLDINGS_DIFFER_FROM_DEV_BUY/.test(notStated.stderr), `holdings: ${notStated.status} ${notStated.stderr}`);
  const low = planner(rpc, [...baseArgs(split.mig, split.newT, HELD - elsewhere), ...ackMissing]);
  assert(low.status === 2 && /--ack-safe-supply-bps/.test(low.stderr) && !low.stderr.includes("3333"), `low holdings: ${low.status} ${low.stderr}`);
  const stated = planner(rpc, [...baseArgs(split.mig, split.newT, HELD - elsewhere), ...ackMissing, "--ack-safe-supply-bps", "3333"]);
  assert(stated.status === 0 && /The Safe holds 33\.33% of the supply/.test(stated.stdout), `stated share: ${stated.status} ${stated.stderr}`);
  const wrongShare = planner(rpc, [...baseArgs(split.mig, split.newT, HELD - elsewhere), ...ackMissing, "--ack-safe-supply-bps", "3000"]);
  assert(wrongShare.status === 2, `a wrong statement must be refused: ${wrongShare.status}`);
  pass("2/3 of the tokens outside the Safe: refused on the dev buy's exact output, then on the 70% floor (X2), passes only with both stated by hand, and the refusal doesn't print it");

  // ---- 5. audit round 1 M-2: a contract with a different bound isn't the audited one, and the bound is not taken from it.
  const needle = "6107d0"; // PUSH2 2000, as the optimizer emits the constant
  const patched = await withdrawnMigration(client);
  const code = (await client.getCode({ address: patched.mig }))!;
  assert(code.includes(needle), "bound constant not found in the bytecode");
  await c.raw("anvil_setCode", [patched.mig, code.replaceAll(needle, "611388")]); // PUSH2 5000
  const patchedRun = planner(rpc, baseArgs(patched.mig, patched.newT, HELD));
  assert(patchedRun.status === 2 && /MIGRATION_CODE/.test(patchedRun.stderr), `patched: ${patchedRun.status} ${patchedRun.stderr}`);
  pass("a contract whose bound is 5000 is refused by the bytecode pin");

  // ---- round 1 M-2: a wrong --migration answering every getter gets no plan
  const real = await withdrawnMigration(client);
  const init = `0x3d602d80600a3d3981f3363d3d373d3d3d363d73${real.mig.slice(2)}5af43d82803e903d91602b57fd5bf3` as Hex;
  await c.raw("anvil_setBalance", [OUTSIDER, "0x56BC75E2D63100000"]);
  const clone = getAddress((await c.tx(OUTSIDER, null, init)).contractAddress!);
  for (let i = 0n; i < 64n; i++) {
    const slot = `0x${i.toString(16).padStart(64, "0")}` as Hex;
    const v = await client.getStorageAt({ address: real.mig, slot });
    if (v && BigInt(v) !== 0n) await c.raw("anvil_setStorageAt", [clone, slot, v]);
  }
  launchTxOf.set(clone, real.launchTx);
  portalOf.set(clone, real.portal);
  deployTxOf.set(clone, deployTxOf.get(real.mig)!);
  saleTxOf.set(clone, saleTxOf.get(real.mig)!);
  const cloneRun = planner(rpc, baseArgs(clone, real.newT, HELD));
  assert(cloneRun.status === 2 && /MIGRATION_CODE/.test(cloneRun.stderr), `clone: ${cloneRun.status} ${cloneRun.stderr}${cloneRun.stdout}`);
  pass("a stranger's clone of a real migration, answering every getter: refused, MIGRATION_CODE");
  const wrongPortal = planner(rpc, baseArgs(real.mig, real.newT, HELD).map((v) => (v === real.portal ? OUTSIDER : v)));
  assert(wrongPortal.status === 2 && /PORTAL_MISMATCH/.test(wrongPortal.stderr), `portal: ${wrongPortal.status} ${wrongPortal.stderr}`);
  pass("--portal that isn't the migration's: refused, PORTAL_MISMATCH");
  const wrongSafe = planner(rpc, baseArgs(real.mig, real.newT, HELD).map((v) => (v === OWNER ? OUTSIDER : v)));
  assert(wrongSafe.status === 2 && /OWNER_NOT_SAFE/.test(wrongSafe.stderr), `safe: ${wrongSafe.status} ${wrongSafe.stderr}`);
  pass("--safe that isn't the migration's owner: refused, OWNER_NOT_SAFE");
  const wrongDeploy = planner(rpc, baseArgs(real.mig, real.newT, HELD).map((v) => (v === deployTxOf.get(real.mig) ? real.launchTx : v)));
  assert(wrongDeploy.status === 2 && /MIGRATION_PROVENANCE/.test(wrongDeploy.stderr), `deploy: ${wrongDeploy.status} ${wrongDeploy.stderr}`);
  pass("--migration-deploy-tx that isn't its deployment: refused, MIGRATION_PROVENANCE");
  const noSale = planner(rpc, baseArgs(real.mig, real.newT, HELD).map((v) => (v === saleTxOf.get(real.mig) ? real.launchTx : v)));
  assert(noSale.status === 2 && /Z2 SALE_TX/.test(noSale.stderr), `sale: ${noSale.status} ${noSale.stderr}`);
  pass("--sale-tx with no sale in it: refused, SALE_TX");
  // M1.7 Q2 (R6-L-1): a sale below what depositors recorded can't be stated away, as bundle-sell's --verify-tx already refuses it.
  const shortSale = await withdrawnMigration(client, { sold: TOTAL - 5n });
  const unstatedShort = planner(rpc, baseArgs(shortSale.mig, shortSale.newT, HELD));
  assert(unstatedShort.status === 2 && /Z2 SALE_TX/.test(unstatedShort.stderr), `short, unstated: ${unstatedShort.status} ${unstatedShort.stderr}`);
  const statedShort = planner(rpc, [...baseArgs(shortSale.mig, shortSale.newT, HELD), "--ack-sale-below-withdrawn", "5"]);
  assert(statedShort.status === 2 && /Z2 SALE_BELOW_DEPOSITS/.test(statedShort.stderr), `short, stated: ${statedShort.status} ${statedShort.stderr}`);
  pass("M1.7 Q2: a sale 5 raw below what depositors recorded: refused unstated, and refused again with the exact difference stated, SALE_BELOW_DEPOSITS");
  const lower = planner(rpc, baseArgs(real.mig, real.newT, HELD).map((v) => (v === real.mig ? v.replace(/[A-Fa-f]/, (c) => (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase())) : v)));
  assert(lower.status === 1 && /checksum/.test(lower.stderr), `checksum: ${lower.status} ${lower.stderr}`);
  pass("a mixed-case address with a bad checksum: exit 1");

  // ---- 6. R-5 through the simulation: what the contract refuses, the planner refuses before anyone signs
  const fee = await withdrawnMigration(client, { newTokenFeeBps: 100n });
  const feeRun = planner(rpc, baseArgs(fee.mig, fee.newT, HELD));
  assert(feeRun.status === 3 && /MISMATCH/.test(feeRun.stdout + feeRun.stderr), `fee token: ${feeRun.status} ${feeRun.stderr}`);
  pass("a new token with a 1% transfer fee fails the simulation, exit 3");
  const notLaunched = await withdrawnMigration(client, { launched: false });
  const notLaunchedRun = planner(rpc, baseArgs(notLaunched.mig, notLaunched.newT, HELD));
  assert(notLaunchedRun.status === 2 && /Z2 NO_LAUNCH_EVENT/.test(notLaunchedRun.stderr), `not launched: ${notLaunchedRun.status} ${notLaunchedRun.stderr}`);
  pass("a transaction that launched nothing: refused by Z2, exit 2, before the simulation that also carries R-5");
  const wrongQuote = await withdrawnMigration(client, { quoteOverride: OUTSIDER });
  const wrongQuoteRun = planner(rpc, baseArgs(wrongQuote.mig, wrongQuote.newT, HELD));
  assert(wrongQuoteRun.status === 2 && /Z2 QUOTE_NOT_USDC/.test(wrongQuoteRun.stderr), `wrong quote: ${wrongQuoteRun.status} ${wrongQuoteRun.stderr}`);
  pass("a launch quoted in another token: refused by Z2, exit 2");
  const mismatched = await withdrawnMigration(client);
  await c.tx(OWNER, mismatched.portal, call(PORTAL.abi, "setLaunch", [mismatched.newT, mismatched.usdc, OUTSIDER]) as Hex);
  const mismatchRun = planner(rpc, baseArgs(mismatched.mig, mismatched.newT, HELD));
  assert(mismatchRun.status === 2 && /Z2 RECORD_MISMATCH/.test(mismatchRun.stderr), `record: ${mismatchRun.status} ${mismatchRun.stderr}`);
  pass("launches(token) naming a different hook than the event: refused by Z2, exit 2");
  const relayed = await withdrawnMigration(client);
  const relayedTx = await c.tx(HOLDER, relayed.portal, call(PORTAL.abi, "announceLaunch", [relayed.newT, relayed.usdc, HOOK, OWNER, OWNER, HELD]) as Hex);
  launchTxOf.set(relayed.mig, relayedTx.transactionHash);
  const relayedRun = planner(rpc, baseArgs(relayed.mig, relayed.newT, HELD));
  assert(relayedRun.status === 2 && /Z2 NOT_EXECUTED_BY_SAFE/.test(relayedRun.stderr), `relayed: ${relayedRun.status} ${relayedRun.stderr}`);
  pass("the event names the Safe but the Safe didn't execute it, as a relayed launchWithPermit would: refused by Z2, exit 2");
  // Round 1 M-1: the dev buy went elsewhere. L-8: the launch came before the withdrawal.
  const elsewhereRun = await withdrawnMigration(client, { launched: false });
  const toOther = await c.tx(HOLDER, OWNER, execData(elsewhereRun.portal, `${LAUNCH_SELECTOR}${encodeAbiParameters([{ type: "address" }, { type: "address" }, { type: "address" }, { type: "address" }, { type: "uint256" }], [elsewhereRun.newT, elsewhereRun.usdc, HOOK, OUTSIDER, HELD]).slice(2)}` as Hex));
  launchTxOf.set(elsewhereRun.mig, toOther.transactionHash);
  const toOtherRun = planner(rpc, baseArgs(elsewhereRun.mig, elsewhereRun.newT, HELD));
  assert(toOtherRun.status === 2 && /Z2 DEV_BUY_NOT_TO_SAFE/.test(toOtherRun.stderr), `dev buy elsewhere: ${toOtherRun.status} ${toOtherRun.stderr}`);
  pass("a dev buy delivered to someone else: refused, DEV_BUY_NOT_TO_SAFE");
  const noBuy = await withdrawnMigration(client, { tokensOut: 0n });
  const noBuyRun = planner(rpc, baseArgs(noBuy.mig, noBuy.newT, HELD));
  assert(noBuyRun.status === 2 && /Z2 NO_DEV_BUY/.test(noBuyRun.stderr), `no dev buy: ${noBuyRun.status} ${noBuyRun.stderr}`);
  pass("a launch with no dev buy: refused, NO_DEV_BUY");
  const early2 = await withdrawnMigration(client, { stopBeforeWithdraw: true });
  await c.raw("evm_increaseTime", [86400]);
  await c.raw("evm_mine", []);
  await c.tx(OWNER, early2.mig, call(MIG.abi, "withdrawDeposits", [OWNER]) as Hex);
  const early2Run = planner(rpc, baseArgs(early2.mig, early2.newT, HELD));
  assert(early2Run.status === 2 && /Z2 LAUNCH_BEFORE_WITHDRAWAL/.test(early2Run.stderr), `early launch: ${early2Run.status} ${early2Run.stderr}`);
  pass("a launch before the withdrawal: refused, LAUNCH_BEFORE_WITHDRAWAL");
  const missing = planner(rpc, baseArgs(mismatched.mig, mismatched.newT, HELD).slice(0, -2));
  assert(missing.status === 1 && /--launch-tx/.test(missing.stderr), `no --launch-tx: ${missing.status} ${missing.stderr}`);
  pass("no --launch-tx: exit 1");
  const unknownTx = planner(rpc, [...baseArgs(relayed.mig, relayed.newT, HELD).slice(0, -2), "--launch-tx", `0x${"ab".repeat(32)}`]);
  assert(unknownTx.status === 2 && /Z2 TX_NOT_FOUND/.test(unknownTx.stderr), `unknown tx: ${unknownTx.status} ${unknownTx.stderr}`);
  pass("a hash the chain doesn't know: refused by Z2, exit 2");

  // ---- 7. someone donates to the contract first
  const don = await withdrawnMigration(client);
  await c.tx(OWNER, don.newT, call(TOKEN.abi, "mint", [OUTSIDER, 1n]) as Hex);
  await c.raw("anvil_setBalance", [OUTSIDER, "0x56BC75E2D63100000"]);
  await c.tx(OUTSIDER, don.newT, call(TOKEN.abi, "transfer", [don.mig, 1n]) as Hex);
  const donated = planner(rpc, baseArgs(don.mig, don.newT, HELD));
  assert(donated.status === 3 && /already holds 1/.test(donated.stderr), `donation: ${donated.status} ${donated.stderr}`);
  const accepted = planner(rpc, [...baseArgs(don.mig, don.newT, HELD), "--accept-existing-balance", "1"]);
  assert(accepted.status === 0, `accepted donation: ${accepted.status} ${accepted.stderr}`);
  pass("a 1-unit donation stops the plan until stated");

  // ---- 8. wrong phase, no deposits, nonsense input, no RPC
  const early = await withdrawnMigration(client, { stopBeforeWithdraw: true });
  const earlyRun = planner(rpc, baseArgs(early.mig, early.newT, HELD));
  assert(earlyRun.status === 2 && /needs Withdrawn/.test(earlyRun.stderr), `phase: ${earlyRun.status} ${earlyRun.stderr}`);
  pass("before withdrawDeposits: refused, exit 2");
  const empty = await withdrawnMigration(client, { deposit: false });
  const emptyRun = planner(rpc, baseArgs(empty.mig, empty.newT, HELD));
  assert(emptyRun.status === 2 && /NOTHING_TO_MIGRATE/.test(emptyRun.stderr), `empty: ${emptyRun.status} ${emptyRun.stderr}`);
  pass("HH5: no on-time deposits and a root stating L = 0: refused NOTHING_TO_MIGRATE, exit 2 (D + L = 0, the contract refuses it too)");
  const stale = join(tmp, "stale.json");
  writeFileSync(stale, "old");
  const staleRun = planner(rpc, [...baseArgs(mig, newT, HELD), "--rate", "1", "--json", stale]);
  assert(staleRun.status === 1 && !existsSync(stale), "a refused flag left an older plan behind");
  pass("a refused flag removes any older --json plan");
  const typo = planner(rpc, baseArgs(mig, newT, HELD).map((v) => (v === HELD.toString() ? "1e27" : v)));
  assert(typo.status === 2 && /digits only/.test(typo.stderr), `typo: ${typo.status} ${typo.stderr}`);
  pass("an amount written 1e27 is refused: digits only");
  const noRpc = planner(undefined, baseArgs(mig, newT, HELD));
  assert(noRpc.status === 1 && !/SKIPPED/.test(noRpc.stdout), `no rpc: ${noRpc.status}`);
  pass("no ARC_RPC_URL: exit 1, not a skip");
  const dead = planner("http://127.0.0.1:1/SECRETKEY", baseArgs(mig, newT, HELD));
  assert(dead.status === 1 && !(dead.stdout + dead.stderr).includes("SECRETKEY"), "a failing endpoint leaked its URL or passed");
  pass("a dead endpoint: exit 1, URL not printed");

  // ---- 9. the printed parameters themselves, sent for real on the base anvil
  await c.tx(OWNER, newT, plan.approveData as Hex);
  await c.tx(OWNER, mig, plan.depositData as Hex);
  assert((await read<number>("phase")) === 3, "not Claiming");
  assert((await read<bigint>("rateWad")) === BigInt(plan.rateWad), "rate");
  assert((await read<bigint>("outstanding")) === BigInt(plan.outstanding), "outstanding");
  pass("the printed calldata, sent from the owner on this anvil, gives the planned rate and outstanding");
  const again = planner(rpc, baseArgs(mig, newT, HELD));
  assert(again.status === 2, `after the deposit: ${again.status} ${again.stderr}`);
  pass("planning again after the deposit: refused, wrong phase");

  // ---- HH1 (PRD v2.1): the plan's feeBps. 0 waives it: then no USDC may leave the Safe between the sale and the launch.
  {
    const FW = getAddress("0x00000000000000000000000000000000000fee01");
    const planWith = (o: Record<string, unknown>, name: string) => {
      const path = join(tmp, `plan-hh1-${name}.json`);
      writeFileSync(path, JSON.stringify({ allowedModules: [], ...o }));
      return path;
    };
    const ok = (await withdrawnMigration(client));
    for (const [o, line, name] of [[{ feeBps: 0 }, "Migration fee: none (0 bps), so there is no step 7", "0"], [{ feeBps: 250, feeWallet: FW }, `Migration fee: 2.5% (250 bps) to ${FW}`, "250"], [{ feeBps: 500, feeWallet: FW }, `Migration fee: 5% (500 bps) to ${FW}`, "500"]] as const) {
      const r = planner(rpc, [...baseArgs(ok.mig, ok.newT, HELD), "--plan", planWith(o, name)]);
      assert(r.status === 0 && /PLAN OK/.test(r.stdout), `feeBps ${name}: ${r.status} ${r.stderr}`);
      assert(r.stdout.split("\n").includes(line), `feeBps ${name}: the fee line wasn't printed on its own line`);
      pass(`HH1: feeBps ${name}: PLAN OK, and the fee printed on its own line`);
    }
    for (const [o, c, name] of [[{ feeWallet: FW }, "FEE_FIELDS_AT_ZERO", "no feeBps (HH2: 0) but a fee wallet"], [{ feeBps: 501, feeWallet: FW }, "FEE_BPS_OUT_OF_RANGE", "501"], [{ feeBps: -1, feeWallet: FW }, "FEE_BPS_OUT_OF_RANGE", "-1"], [{ feeBps: 2.5, feeWallet: FW }, "FEE_BPS_OUT_OF_RANGE", "2.5"], [{ feeBps: 0, feeWallet: FW }, "FEE_FIELDS_AT_ZERO", "0 with a fee wallet"], [{ feeBps: 0, feeTx: `0x${"ab".repeat(32)}` }, "FEE_FIELDS_AT_ZERO", "0 with a feeTx"]] as const) {
      const r = planner(rpc, [...baseArgs(ok.mig, ok.newT, HELD), "--plan", planWith(o, `bad-${c}-${name.replace(/\W/g, "")}`)]);
      assert(r.status === 2 && r.stderr.includes(c), `${name}: ${r.status} ${r.stderr}`);
      pass(`HH1: a plan with ${name}: refused, ${c}`);
    }
    const out = await withdrawnMigration(client, { usdcOutBeforeLaunch: 1n });
    const refusedOut = planner(rpc, [...baseArgs(out.mig, out.newT, HELD), "--plan", planWith({ feeBps: 0 }, "out")]);
    assert(refusedOut.status === 2 && /FEE_WAIVED_USDC_OUT/.test(refusedOut.stderr), `usdc out, waived: ${refusedOut.status} ${refusedOut.stderr}`);
    pass("HH1: a waived migration where one raw USDC left the Safe between the sale and the launch: refused, FEE_WAIVED_USDC_OUT");
  }

  console.log(`\nPROOF PASSED: ${cases} cases.`);
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message.replace(/https?:\/\/\S+/g, "<url>") : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await Promise.all(anvils.map(stopChild));
    rmSync(tmp, { recursive: true, force: true });
    process.exit(process.exitCode ?? 0);
  });
