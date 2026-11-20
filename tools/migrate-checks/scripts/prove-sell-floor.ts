/**
 * Holds sell-floor's checks to real state. On a local arc-anvil fork of Arc at the M1.1 pin, so the pool, KAIRO, the router and
 * USDC are real: a real ArgusMigration taken to Withdrawn, then the tool, then real swaps. The fork test
 * contracts-migrate/test/fork/SellFloor.fork.t.sol sends the rehearsal fixture's calldata at three sizes.
 *
 * The deposit's balance is written into the fork, as forge's `deal` does: the point is its size. The attacker is a real holder at
 * the pin selling its real 13.27M KAIRO. Everything is sent to the local fork. Upstream reads go through the read-only relay.
 *
 * M1.10: R9-04 (M's ruling) removed the 5% below-reference check and its two flags, which are now refused as unknown. R9-18: the
 * signing output is one Safe batch, approve and sale, with its safeTxHash, a simulation through the Safe, and --verify-tx. R9-09: it
 * carries safeTxGas ceil(1.2x) its measured gas, so a sale that fails inside uses the nonce and the signed batch can't run again.
 *
 *   ARC_RPC_URL=... npx tsx scripts/prove-sell-floor.ts
 */
import { withFeeBps } from "./fee-flag.js";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { concatHex, encodeAbiParameters, encodeDeployData, encodeFunctionData, formatUnits, getAddress, keccak256, parseAbi, parseAbiParameters, type Abi, type Address, type Hex } from "viem";
import { exitAfterStopping, startArcFork } from "./arc-fork-node.js";
import { execThroughSafe, FORK_TX_GAS } from "../src/fork-sim.js";
import { safeExecutionOutcome, safeTxGasFromMeasured, SAFE_ABI, type SafeCall } from "../src/safe-tx.js";
import { TSX_NODE } from "./children.js";
import { readModules } from "../src/safe-modules.js";
import { LIVE_BLOCK, LIVE_SAFE, livePortal9Line, USDC } from "./portal9-line.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const contracts = resolve(root, "../../contracts-migrate");
const artifact = (file: string, name: string) => JSON.parse(readFileSync(join(contracts, "out", file, `${name}.json`), "utf8"));
const MIG = artifact("ArgusMigration.sol", "ArgusMigration");
const tmp = mkdtempSync(join(tmpdir(), "sell-floor-"));

const PIN = LIVE_BLOCK; // M1.8 (DD2): the live line, at its real addresses
const KAIRO = getAddress("0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA");
const POOL = getAddress("0xe59c7FaDA87C866cfFC9261c4E7Cb19848f0F3Db");
const ROUTER = getAddress("0x53BF6B0684Ec7eF91e1387Da3D1a1769bC5A6F77");
const SAFE = LIVE_SAFE; // DD2: the tools refuse any other Safe on Arc. Its sends below are impersonated on the fork; no key exists
const DEPOSITOR = getAddress("0x00000000000000000000000000000000000c1a1e");
const ATTACKER = getAddress("0x00000000Cf1cD5867BE5D90B99A6EBd683BC031c"); // a real holder of over 13M, from the W6 review
const STRANGER = getAddress("0x00000000000000000000000000000000000bad01");
const DEPOSIT = (832_412_141n * 10n ** 18n) / 2n; // the 50% row
const ERC20 = parseAbi(["function approve(address,uint256) returns (bool)", "function balanceOf(address) view returns (uint256)"]);
const ROUTER_ABI = parseAbi(["function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96)) payable returns (uint256)"]);

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`PROOF FAILED: ${message}`);
}
let cases = 0;
const pass = (name: string) => {
  cases++;
  console.log(`  ok ${String(cases).padStart(2)}. ${name}`);
};

async function main() {
  const upstream = process.env.ARC_RPC_URL;
  if (!upstream) throw new Error("ARC_RPC_URL is not set, so nothing was proven");
  const { rpcUrl: rpc, client } = await startArcFork(upstream, PIN);
  assert((await client.getChainId()) === 5042, "not Arc");
  const raw = (method: string, params: unknown[]) => client.request({ method: method as never, params: params as never });
  const tx = async (from: Address, to: Address | null, data: Hex, what: string) => {
    const hash = (await raw("eth_sendTransaction", [{ from, ...(to ? { to } : {}), data, gas: FORK_TX_GAS }])) as Hex;
    const receipt = await client.waitForTransactionReceipt({ hash, timeout: 300_000 });
    assert(receipt.status === "success", `${what} reverted`);
    return receipt;
  };
  const balance = (token: Address, who: Address) => client.readContract({ address: token, abi: ERC20, functionName: "balanceOf", args: [who] });
  // DD3: a signing run needs --plan stating the Safe's modules. Added here, where a run names --safe and no plan of its own.
  const planFile = join(tmp, "plan.json");
  writeFileSync(planFile, JSON.stringify({ allowedModules: await readModules(client, SAFE), feeBps: 250, feeWallet: "0x00000000000000000000000000000000000fee01" }));
  const run = (args: string[], env: Record<string, string> = { ARC_RPC_URL: rpc }) => {
    const full = args.includes("--safe") && !args.includes("--rehearsal") && !args.includes("--plan") ? [...args, "--plan", planFile] : args;
    const r = spawnSync(process.execPath, [...TSX_NODE, "src/sell-floor.ts", ...withFeeBps("sell-floor", full)], { cwd: root, env: { ...process.env, ...env }, encoding: "utf8" });
    assert(!(r.stdout + r.stderr).includes(upstream), "the upstream URL reached the output");
    return r;
  };
  const expect = (r: ReturnType<typeof run>, status: number, pattern: RegExp, name: string) => {
    assert(r.status === status && pattern.test(r.stdout + r.stderr), `${name}: exit ${r.status}: ${r.stderr.slice(0, 400)}${r.stdout.slice(0, 200)}`);
    pass(name);
  };

  for (const a of [SAFE, DEPOSITOR, ATTACKER, STRANGER]) await raw("anvil_setBalance", [a, "0x3635C9ADC5DEA00000"]);

  // A real migration on the real Portal 9 line, past withdrawDeposits, with the 50% row's deposit written and deposited through the
  // real path. SAFE is the line's admin Safe, as Y7 has it.
  const { portal } = await livePortal9Line({ read: (address, abi, functionName) => client.readContract({ address, abi, functionName } as never) });
  const deployTxOf = new Map<Address, Hex>();
  const newMigration = async (o: { owner?: Address; claimDuration?: bigint } = {}) => {
    const r = await tx(STRANGER, null, encodeDeployData({ abi: MIG.abi, bytecode: MIG.bytecode.object, args: [KAIRO, USDC, POOL, portal, o.owner ?? SAFE, 1_209_600n, o.claimDuration ?? 90n * 86400n, 2500, 30n * 86400n] }), "migration");
    const address = getAddress(r.contractAddress!);
    deployTxOf.set(address, r.transactionHash);
    return address;
  };
  const M = MIG.abi as Abi;
  const mcall = (name: string, args: unknown[]) => encodeFunctionData({ abi: M, functionName: name, args } as never);
  const slotProbe = 0x1234567890n;
  let balanceSlot: Hex | undefined;
  for (let i = 0n; i < 16n && !balanceSlot; i++) {
    const slot = keccak256(encodeAbiParameters(parseAbiParameters("address,uint256"), [DEPOSITOR, i]));
    await raw("anvil_setStorageAt", [KAIRO, slot, `0x${slotProbe.toString(16).padStart(64, "0")}`]);
    if ((await balance(KAIRO, DEPOSITOR)) === slotProbe) balanceSlot = slot;
    else await raw("anvil_setStorageAt", [KAIRO, slot, `0x${"0".repeat(64)}`]);
  }
  assert(balanceSlot, "KAIRO's balance slot wasn't found");
  await raw("anvil_setStorageAt", [KAIRO, balanceSlot, `0x${DEPOSIT.toString(16).padStart(64, "0")}`]);
  const leaf = keccak256(keccak256(encodeAbiParameters(parseAbiParameters("address,uint256"), [DEPOSITOR, DEPOSIT])));
  const mig = await newMigration();
  const snapshotBlock = PIN;
  await tx(SAFE, mig, mcall("openDeposits", [leaf, snapshotBlock, "proof"]), "open");
  await tx(DEPOSITOR, KAIRO, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [mig, DEPOSIT] }), "approve");
  await tx(DEPOSITOR, mig, mcall("deposit", [DEPOSIT, DEPOSIT, []]), "deposit");
  const provenance = (m: Address) => ["--migration-deploy-tx", deployTxOf.get(m)!];
  const signing = ["--amount", DEPOSIT.toString(), "--safe", SAFE, "--portal", portal, "--migration", mig, ...provenance(mig)];
  // ---- M-4: the fork's clock is still at the pin, so this is an endpoint that's behind
  expect(run(signing), 2, /STALE_HEAD/, "round 1 M-4: a stale endpoint is refused, STALE_HEAD, not labelled head");
  await raw("evm_increaseTime", [1_209_601]);
  await raw("evm_mine", []);
  await tx(SAFE, mig, mcall("withdrawDeposits", [SAFE]), "withdraw");
  const unwithdrawn = await newMigration();
  await tx(SAFE, unwithdrawn, mcall("openDeposits", [leaf, snapshotBlock, "proof"]), "open");
  // R9-18: the tools now refuse a head over 60 s old, and this proof runs for many minutes, so the fork's clock is put six hours
  // ahead of now: every run below sees a fresh head. (The stale case above ran with the clock still at the pin.)
  await raw("evm_setNextBlockTimestamp", [Math.max(Number((await client.getBlock()).timestamp) + 1, Math.floor(Date.now() / 1000) + 21_600)]);
  await raw("evm_mine", []);

  // ---- a clean sale
  const out = join(tmp, "floor.json");
  const flatPath = join(tmp, "flat.json");
  const builderPath = join(tmp, "builder.json");
  const clean = run([...signing, "--json", out, "--flat-json", flatPath, "--builder-json", builderPath]);
  assert(!/NOT FOR SIGNING/.test(clean.stdout), "a signing run says nothing about not signing");
  assert(clean.stdout.includes(`Portal ${portal}`) && !/NOT PINNED/.test(clean.stdout) && /Pinned \(PRD v1\.9 DD2\)/.test(clean.stdout) && /claimDuration 7776000 s, 90 days/.test(clean.stdout), `round 5: the sale's output must name the Portal and every duration: exit ${clean.status}\n${clean.stderr.slice(0, 600)}\n${clean.stdout.slice(0, 1500)}`);
  pass("round 5 M-1, M-2: the sale's output names the Portal, says it isn't pinned, and prints every duration");
  expect(clean, 0, /NO EARLIER PRICE IS CHECKED \(R9-04[\s\S]*SAFE TRANSACTION, ONE BATCH[\s\S]*safeTxHash 0x[0-9a-f]{64}/, "R9-04 and R9-18: the sale: exit 0, no reference, one Safe batch with its safeTxHash");
  const floor = JSON.parse(readFileSync(out, "utf8"));
  assert(!("referenceOutput" in floor) && !("belowReferenceBps" in floor) && !("recentReferenceOverridden" in floor), "R9-04: no reference fields in the output");
  const safeTxGas = BigInt(floor.safeTxGas);
  assert(safeTxGas === safeTxGasFromMeasured(BigInt(floor.measuredGas)), `R9-09: safeTxGas ${floor.safeTxGas} isn't ceil(1.2x) the measured ${floor.measuredGas}`);
  assert(clean.stdout.includes("IT HAS NO safeTxGas FIELD") && clean.stdout.includes(`set safeTxGas to exactly ${safeTxGas}`) && clean.stdout.includes("THE NONCE IS USED AND THE SIGNATURES ARE SPENT: RE-SIGN"), "R9-09: what to set for the builder file, and re-sign on ExecutionFailure");
  console.log(`       MEASURED: sell-floor's batch (approve and sale of ${formatUnits(DEPOSIT, 18)} KAIRO) used ${floor.measuredGas} gas on the fork; safeTxGas ${floor.safeTxGas}`);
  const snap = (await raw("evm_snapshot", [])) as Hex;
  await tx(SAFE, KAIRO, floor.approveData, "printed approve");
  const before = await balance(USDC, POOL);
  await tx(SAFE, ROUTER, floor.swapData, "printed swap");
  const paid = before - (await balance(USDC, POOL));
  assert(paid === BigInt(floor.expectedUsdcOut), `tool ${floor.expectedUsdcOut}, real ${paid}`);
  await raw("evm_revert", [snap]);
  pass(`the printed calldata sold ${formatUnits(DEPOSIT, 18)} KAIRO for ${formatUnits(paid, 6)} USDC, equal to the tool to the raw unit`);

  // ---- R9-18: the batch, through the Safe's real execTransaction, at the printed hash and safeTxGas
  const batch: SafeCall = { to: getAddress(floor.multiSend), value: 0n, data: floor.data, operation: 1, safeTxGas, baseGas: 0n, gasPrice: 0n, gasToken: "0x0000000000000000000000000000000000000000", refundReceiver: "0x0000000000000000000000000000000000000000" };
  const nonceOf = () => client.readContract({ address: SAFE, abi: SAFE_ABI, functionName: "nonce" });
  const safeHash = await client.readContract({ address: SAFE, abi: SAFE_ABI, functionName: "getTransactionHash", args: [batch.to, 0n, batch.data, 1, safeTxGas, 0n, 0n, batch.gasToken, batch.refundReceiver, await nonceOf()] });
  assert(safeHash === floor.safeTxHash, "the printed safeTxHash isn't the Safe's own");
  const forkRpc = (method: string, params: unknown[]) => raw(method, params) as Promise<unknown>;
  const snapBatch = (await raw("evm_snapshot", [])) as Hex;
  const kairoBefore = await balance(KAIRO, SAFE);
  const usdcBefore = await balance(USDC, SAFE);
  const ran = await execThroughSafe(forkRpc, client, SAFE, batch);
  assert(safeExecutionOutcome(ran.receipt, SAFE) === "success", "the printed batch didn't succeed through the Safe");
  assert(kairoBefore - (await balance(KAIRO, SAFE)) === DEPOSIT && (await balance(USDC, SAFE)) - usdcBefore === BigInt(floor.expectedUsdcOut), "the batch must sell exactly the amount for exactly the math");
  await raw("evm_revert", [snapBatch]);
  pass(`R9-18: the printed batch, ${floor.multiSend} DELEGATECALL with safeTxGas ${safeTxGas}, has the Safe's own safeTxHash and runs through its real execTransaction: ${formatUnits(DEPOSIT, 18)} KAIRO out, exactly ${floor.expectedUsdcOut} raw USDC in`);

  // ---- R9-18: every other signer's --verify-tx
  const writeFile = (name: string, o: unknown) => {
    const path = join(tmp, name);
    writeFileSync(path, JSON.stringify(o));
    return path;
  };
  const flatOut = JSON.parse(readFileSync(flatPath, "utf8"));
  expect(run([...signing, "--verify-tx", flatPath]), 0, new RegExp(`VERIFYING[\\s\\S]*safeTxHash ${floor.safeTxHash}`), "R9-18: --verify-tx on the printed flat file gives the proposer's safeTxHash");
  expect(run([...signing, "--verify-tx", builderPath, "--safe-tx-gas", floor.safeTxGas]), 0, new RegExp(`safeTxHash ${floor.safeTxHash}`), "R9-18: --verify-tx on the builder file, with the printed --safe-tx-gas, gives the same hash");
  expect(run([...signing, "--verify-tx", builderPath]), 2, /VERIFY_MISMATCH: a Transaction Builder file has no safeTxGas/, "R9-09: the builder file with no --safe-tx-gas is refused");
  expect(run([...signing, "--verify-tx", writeFile("gas0.json", { ...flatOut, safeTxGas: "0" })]), 2, /SAFE_TX_GAS/, "R9-09: a flat file with safeTxGas 0 is refused");
  expect(run([...signing, "--verify-tx", writeFile("gaslow.json", { ...flatOut, safeTxGas: (BigInt(floor.measuredGas) / 2n).toString() })]), 2, /SAFE_TX_GAS: safeTxGas is \d+, under 1\.1x/, "R9-09: a safeTxGas under 1.1x this signer's measurement is refused");
  const minOutWord = BigInt(floor.minOut).toString(16).padStart(64, "0");
  assert(flatOut.data.includes(minOutWord), "minOut isn't in the batch's bytes");
  expect(run([...signing, "--verify-tx", writeFile("wide.json", { ...flatOut, data: flatOut.data.replace(minOutWord, ((BigInt(floor.minOut) * 95n) / 100n).toString(16).padStart(64, "0")) })]), 2, /FLOOR_TOO_WIDE/, "R9-18: a proposed floor 5% under W3's is refused");
  expect(run([...signing.map((v) => (v === DEPOSIT.toString() ? (DEPOSIT - 1n).toString() : v)), "--verify-tx", flatPath]), 2, /not what the migration withdrew/, "R9-18: --verify-tx with another --amount is refused");
  expect(run([...signing, "--verify-tx", writeFile("other-nonce.json", { ...flatOut, nonce: (BigInt(flatOut.nonce) + 1n).toString() })]), 2, /VERIFY_MISMATCH: the batch's Safe nonce/, "R9-18: a batch for another nonce is refused");
  // R10-09: the same legs, re-encoded: multiSend(bytes) with its bytes at offset 0x40 behind a zero word. It decodes to the right legs, and the
  // Safe would hash these bytes, not the tool's, so it is refused.
  assert(flatOut.data.slice(10, 74) === `${"0".repeat(62)}20`, "the flat file's multiSend(bytes) isn't at the canonical offset 0x20");
  const reencoded = `${flatOut.data.slice(0, 10)}${"0".repeat(62)}40${"0".repeat(64)}${flatOut.data.slice(74)}`;
  expect(run([...signing, "--verify-tx", writeFile("reencoded.json", { ...flatOut, data: reencoded })]), 2, /VERIFY_MISMATCH: the file's data decodes to the right legs, but isn't this tool's encoding/, "R10-09: a flat file whose calldata is re-encoded non-canonically (offset 0x40) is refused");
  if (BigInt(flatOut.nonce) > 0n) expect(run([...signing, "--verify-tx", writeFile("other-nonce-down.json", { ...flatOut, nonce: (BigInt(flatOut.nonce) - 1n).toString() })]), 2, /VERIFY_MISMATCH: the batch's Safe nonce/, "R10-09: a batch for the nonce before the Safe's is refused");
  // R10-08: --floor-bps as bundle-sell's, and --multi-send beside --verify-tx for a builder export.
  expect(run([...signing, "--floor-bps", "101"]), 2, /FLOOR_TOO_WIDE: --floor-bps 101 is past W3's 100 bps/, "R10-08: --floor-bps 101 widens the floor: FLOOR_TOO_WIDE");
  expect(run([...signing, "--min-out", "1"]), 2, /FLOOR_TOO_WIDE: --min-out isn't a flag here/, "R10-08: any other floor flag is refused by name");
  const tightJson = join(tmp, "tight.json");
  expect(run([...signing, "--floor-bps", "50", "--json", tightJson]), 0, /--floor-bps 50: tighter than W3's 1%/, "R10-08: --floor-bps 50 tightens the floor");
  const tight = JSON.parse(readFileSync(tightJson, "utf8"));
  assert(BigInt(tight.minOut) === (BigInt(tight.expectedUsdcOut) * 9_950n) / 10_000n && BigInt(tight.minOut) > BigInt(floor.minOut), `R10-08: --floor-bps 50's minOut ${tight.minOut} isn't floor(output * 0.995)`);
  expect(run([...signing, "--verify-tx", builderPath, "--safe-tx-gas", floor.safeTxGas, "--multi-send", getAddress(floor.multiSend)]), 0, new RegExp(`safeTxHash ${floor.safeTxHash}`), "R10-08: --verify-tx on the builder file with --multi-send naming the app's MultiSend gives the same hash");
  expect(run([...signing, "--verify-tx", flatPath, "--multi-send", getAddress(floor.multiSend)]), 1, /takes the MultiSend from the file/, "R10-08: a flat file names its own MultiSend, so --multi-send beside it is refused");
  expect(run([...signing, "--verify-tx", flatPath, "--floor-bps", "50"]), 1, /takes the floor and the deadline from the file/, "R10-08: --verify-tx takes the floor from the file");
  expect(run(["--rehearsal", "--amount", DEPOSIT.toString(), "--block", PIN.toString(), "--verify-tx", flatPath]), 1, /don't apply to --rehearsal/, "R9-18: --verify-tx doesn't apply to --rehearsal");

  // ---- round 8 T15: the signed sale has a deadline, and past it the router refuses the very same calldata
  const head = (await client.getBlock()).timestamp;
  assert(floor.deadline !== null && BigInt(floor.deadline) > head && BigInt(floor.deadline) <= head + 900n, `the default deadline should be within 15 minutes of the read: ${floor.deadline}, head ${head}`);
  assert(floor.swapData.startsWith("0x5ae401dc") && floor.swapData.includes(floor.innerSwapData.slice(2)), "the printed swap isn't multicall(deadline, [the exactInputSingle])");
  assert(/DEADLINE \d+: 900 s after this block/.test(clean.stdout) && !/NO DEADLINE:/.test(clean.stdout), "the output must state the deadline");
  const snapLate = (await raw("evm_snapshot", [])) as Hex;
  await tx(SAFE, KAIRO, floor.approveData, "printed approve");
  await raw("evm_setNextBlockTimestamp", [Number(BigInt(floor.deadline) + 1n)]);
  const lateHash = (await raw("eth_sendTransaction", [{ from: SAFE, to: ROUTER, data: floor.swapData, gas: FORK_TX_GAS }])) as Hex;
  const late = await client.waitForTransactionReceipt({ hash: lateHash, timeout: 300_000 });
  assert(late.status === "reverted", "past its deadline the printed sale must revert");
  assert((await balance(KAIRO, SAFE)) >= DEPOSIT, "the reverted sale must leave the KAIRO in the Safe");
  await raw("evm_revert", [snapLate]);
  pass("round 8 T15: the printed sale is multicall(deadline, [exactInputSingle]), 15 minutes by default, and one second past it the router reverts it with the KAIRO left in the Safe");
  expect(run([...signing, "--deadline-seconds", "3601"]), 1, /--deadline-seconds must be from 1 to 3600/, "round 8 T15 and M1.7 Q4: a deadline past an hour is refused");
  expect(run([...signing, "--deadline-seconds", "0"]), 1, /--deadline-seconds must be from 1 to 3600/, "round 8 T15: a deadline of 0 s is refused");
  expect(run(["--rehearsal", "--amount", DEPOSIT.toString(), "--deadline-seconds", "60"]), 1, /doesn't apply to --rehearsal/, "round 8 T15: --deadline-seconds doesn't apply to --rehearsal");

  // ---- inputs
  expect(run(signing.map((v) => (v === DEPOSIT.toString() ? (DEPOSIT - 1n).toString() : v))), 2, /not what the migration withdrew/, "round 1 L-5: one base unit less than withdrawnAmount is refused");
  expect(run(signing.map((v) => (v === SAFE ? STRANGER : v))), 2, /SAFE_NOT_PINNED/, "DD2: a --safe that isn't the pinned Safe is refused");
  const notLineOwner = await newMigration({ owner: STRANGER });
  expect(run(["--amount", DEPOSIT.toString(), "--safe", SAFE, "--portal", portal, "--migration", notLineOwner, ...provenance(notLineOwner)]), 2, /OWNER_NOT_SAFE/, "round 4 M-1: a migration whose owner isn't the pinned Safe: refused at step 6, before the sale, not first at step 9");
  {
    const plan = join(tmp, "plan-empty.json");
    writeFileSync(plan, JSON.stringify({ allowedModules: [], feeBps: 250, feeWallet: "0x00000000000000000000000000000000000fee01" }));
    expect(run([...signing, "--plan", plan]), 2, /MODULES_NOT_STATED/, "DD3: a plan stating [] while the real Safe has two modules is refused");
  }
  const shortClaim = await newMigration({ claimDuration: 86_400n });
  expect(run(["--amount", DEPOSIT.toString(), "--safe", SAFE, "--portal", portal, "--migration", shortClaim, ...provenance(shortClaim)]), 2, /MIGRATION_IMMUTABLES: claimDuration/, "round 4 M-1: a one-day claim window: refused at step 6, before the sale, not first at step 9");
  expect(run(["--amount", DEPOSIT.toString(), "--safe", SAFE, "--portal", STRANGER, "--migration", mig, ...provenance(mig)]), 2, /PORTAL_NOT_PINNED/, "DD2: --portal that isn't the pinned Portal: refused, PORTAL_NOT_PINNED (on Arc the pin is checked before the migration's own Portal)");
  expect(run(["--amount", DEPOSIT.toString(), "--safe", SAFE, "--portal", portal, "--migration", unwithdrawn, ...provenance(unwithdrawn)]), 2, /in phase 1/, "before withdrawDeposits is refused");
  expect(run(["--amount", DEPOSIT.toString(), "--safe", SAFE, "--portal", portal, "--migration", KAIRO, ...provenance(mig)]), 2, /MIGRATION_CODE/, "a --migration that isn't the audited contract is refused");
  expect(run(["--amount", DEPOSIT.toString(), "--safe", SAFE, "--portal", portal, "--migration", mig, ...provenance(unwithdrawn)]), 2, /MIGRATION_PROVENANCE/, "another migration's deployment: refused, MIGRATION_PROVENANCE");
  expect(run(["--amount", DEPOSIT.toString(), "--safe", SAFE, "--portal", portal, "--migration", mig]), 1, /--migration-deploy-tx/, "no --migration-deploy-tx: exit 1");
  expect(run(["--amount", DEPOSIT.toString(), "--safe", SAFE, "--portal", portal, ...provenance(mig)]), 1, /are required/, "no --migration: exit 1");
  expect(run(["--amount", DEPOSIT.toString(), "--portal", portal, "--migration", mig, ...provenance(mig)]), 1, /are required/, "no --safe: exit 1");
  expect(run([...signing, "--block", PIN.toString()]), 1, /only exist with --rehearsal/, "--block without --rehearsal: exit 1");
  expect(run([...signing, "--pool", POOL]), 1, /Unknown option/, "--pool is gone");
  expect(run(["--amount", DEPOSIT.toString(), "--safe", SAFE, "--portal", portal, ...provenance(mig), "--migration", mig.replace(/[A-Fa-f]/, (c) => (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase()))]), 1, /checksum/, "round 1 L-3: a bad checksum: exit 1");

  // ---- rehearsal
  expect(run(["--rehearsal", "--amount", DEPOSIT.toString(), "--block", PIN.toString()]), 0, /NOT FOR SIGNING/, "--rehearsal says it isn't for signing, and the fixture is built with it");
  expect(run(["--rehearsal", "--amount", "1", "--safe", SAFE]), 1, /don't apply/, "--rehearsal refuses the signing options");
  expect(run(["--rehearsal", "--amount", DEPOSIT.toString(), "--recipient", ROUTER]), 2, /would lose the USDC/, "the router as recipient is refused");
  expect(run(["--rehearsal", "--amount", DEPOSIT.toString(), "--recipient", "0x0000000000000000000000000000000000000002"]), 2, /would lose the USDC/, "round 1 L-4: address(2), the router's alias for itself, is refused");
  expect(run(["--rehearsal", "--amount", DEPOSIT.toString(), "--recipient", "0x0000000000000000000000000000000000000000"]), 2, /would lose the USDC/, "the zero address is refused");
  expect(run(["--rehearsal", "--amount", "0", "--block", PIN.toString()]), 2, /must be positive/, "zero is refused");
  expect(run(["--rehearsal", "--amount", "1e18"]), 1, /digits only/, "an amount written 1e18 is refused");
  expect(run(["--rehearsal", "--amount", "1", "--block", "0x10"]), 1, /digits only/, "a block in hex is refused");
  expect(run(signing, { ARC_RPC_URL: "" }), 1, /not set/, "no ARC_RPC_URL: exit 1, not a skip");
  expect(run(signing, { ARC_RPC_URL: "http://127.0.0.1:1/SECRETKEY" }), 1, /ERROR/, "a dead endpoint: exit 1");
  assert(!run(signing, { ARC_RPC_URL: "http://127.0.0.1:1/SECRETKEY" }).stderr.includes("SECRETKEY"), "the URL was printed");

  // ---- R9-04 (M's ruling, 2026-11-18): the below-reference check and its flags are gone
  for (const flag of ["--recent-reference-blocks", "--ack-below-reference-bps"]) expect(run([...signing, flag, "1"]), 1, new RegExp(`Unknown option '${flag}'`), `R9-04: ${flag} is refused as an unknown option, not ignored`);

  // ---- a real holder sells ahead of the read. Measured with the tool's own printed calldata.
  const attackerHeld = await balance(KAIRO, ATTACKER);
  assert(attackerHeld > 13n * 10n ** 24n, "the attacker should hold 13M");
  await tx(ATTACKER, KAIRO, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [ROUTER, attackerHeld] }), "attacker's approve");
  const sellAhead = (amount: bigint) => tx(ATTACKER, ROUTER, encodeFunctionData({ abi: ROUTER_ABI, functionName: "exactInputSingle", args: [{ tokenIn: KAIRO, tokenOut: USDC, fee: 10000, recipient: ATTACKER, amountIn: amount, amountOutMinimum: 0n, sqrtPriceLimitX96: 0n }] }), "attacker's sell");

  const bigAttack = (await raw("evm_snapshot", [])) as Hex;
  await sellAhead(13n * 10n ** 24n);
  const afterJson = join(tmp, "after-sell.json");
  const ahead = run([...signing, "--json", afterJson]);
  const afterSell = JSON.parse(readFileSync(afterJson, "utf8"));
  assert(BigInt(afterSell.expectedUsdcOut) < BigInt(floor.expectedUsdcOut) && BigInt(afterSell.minOut) === (BigInt(afterSell.expectedUsdcOut) * 99n) / 100n, "after the sell, the floor is 1% below the lower pool");
  expect(ahead, 0, /NO EARLIER PRICE IS CHECKED/, `R9-04: a real holder's 13M sold just before the read is no longer refused: exit 0, minOut 1% below the pool as it now is (${formatUnits(BigInt(afterSell.expectedUsdcOut), 6)} against ${formatUnits(BigInt(floor.expectedUsdcOut), 6)} USDC before the sell)`);
  await raw("evm_revert", [bigAttack]);

  // ---- R9-09: a sell after the read, past the 1% floor. The signed batch fails inside, uses the nonce, and can't be executed again.
  const failCase = (await raw("evm_snapshot", [])) as Hex;
  await sellAhead(13n * 10n ** 24n);
  const nonceBefore = await nonceOf();
  const kairoHeld = await balance(KAIRO, SAFE);
  const usdcHeld = await balance(USDC, SAFE);
  const failed = await execThroughSafe(forkRpc, client, SAFE, batch);
  assert(failed.receipt.status === "success" && safeExecutionOutcome(failed.receipt, SAFE) === "failed-inside", "the sale paying under minOut must fail inside, with ExecutionFailure");
  assert((await nonceOf()) === nonceBefore + 1n, "an ExecutionFailure must use the nonce");
  const unmoved = async () => (await balance(KAIRO, SAFE)) === kairoHeld && (await balance(USDC, SAFE)) === usdcHeld && (await client.readContract({ address: KAIRO, abi: parseAbi(["function allowance(address,address) view returns (uint256)"]), functionName: "allowance", args: [SAFE, ROUTER] })) === 0n;
  assert(await unmoved(), "a failed batch must move nothing and leave no allowance");
  const replayHash = (await raw("eth_sendTransaction", [{ from: failed.from, to: SAFE, data: failed.input, gas: FORK_TX_GAS }])) as Hex;
  const replay = await client.waitForTransactionReceipt({ hash: replayHash, timeout: 300_000 });
  assert(replay.status === "reverted" && (await nonceOf()) === nonceBefore + 1n && (await unmoved()), "the same signed batch must not execute again");
  await raw("evm_revert", [failCase]);
  pass(`R9-09: a sell after the read past the 1% floor: the signed batch (safeTxGas ${safeTxGas}) fails inside with ExecutionFailure, the nonce goes ${nonceBefore} to ${nonceBefore + 1n}, the KAIRO stays with no allowance, and the same signed execTransaction sent again reverts`);
  console.log(`\nPROOF PASSED: ${cases} cases. No anvil state left: the node stops with this script.`);
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message.replace(/https?:\/\/\S+/g, "<url>") : error);
    process.exitCode = 1;
  })
  .finally(() => exitAfterStopping(() => rmSync(tmp, { recursive: true, force: true })));
