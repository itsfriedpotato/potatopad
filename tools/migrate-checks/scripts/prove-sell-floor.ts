/**
 * Holds sell-floor's checks to real state. On a local arc-anvil fork of Arc at the M1.1 pin, so the pool, KAIRO, the router and
 * USDC are real: a real ArgusMigration taken to Withdrawn, then the tool, then real swaps. The fork test
 * contracts-migrate/test/fork/SellFloor.fork.t.sol sends the rehearsal fixture's calldata at three sizes.
 *
 * The deposit's balance is written into the fork, as forge's `deal` does: the point is its size. The attacker is a real holder at
 * the pin selling its real 13.27M KAIRO. Everything is sent to the local fork. Upstream reads go through the read-only relay.
 *
 *   ARC_RPC_URL=... npx tsx scripts/prove-sell-floor.ts
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { concatHex, encodeAbiParameters, encodeDeployData, encodeFunctionData, formatUnits, getAddress, keccak256, parseAbi, parseAbiParameters, type Abi, type Address, type Hex } from "viem";
import { exitAfterStopping, startArcFork } from "./arc-fork-node.js";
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
    const hash = (await raw("eth_sendTransaction", [{ from, ...(to ? { to } : {}), data, gas: "0x1BA8140" }])) as Hex;
    const receipt = await client.waitForTransactionReceipt({ hash, timeout: 300_000 });
    assert(receipt.status === "success", `${what} reverted`);
    return receipt;
  };
  const balance = (token: Address, who: Address) => client.readContract({ address: token, abi: ERC20, functionName: "balanceOf", args: [who] });
  // DD3: a signing run needs --plan stating the Safe's modules. Added here, where a run names --safe and no plan of its own.
  const planFile = join(tmp, "plan.json");
  writeFileSync(planFile, JSON.stringify({ allowedModules: await readModules(client, SAFE) }));
  const run = (args: string[], env: Record<string, string> = { ARC_RPC_URL: rpc }) => {
    const full = args.includes("--safe") && !args.includes("--rehearsal") && !args.includes("--plan") ? [...args, "--plan", planFile] : args;
    const r = spawnSync(process.execPath, [...TSX_NODE, "src/sell-floor.ts", ...full], { cwd: root, env: { ...process.env, ...env }, encoding: "utf8" });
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
    const r = await tx(STRANGER, null, encodeDeployData({ abi: MIG.abi, bytecode: MIG.bytecode.object, args: [KAIRO, USDC, POOL, portal, o.owner ?? SAFE, 86_400n, o.claimDuration ?? 90n * 86400n, 2500, 30n * 86400n] }), "migration");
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
  const signing = ["--amount", DEPOSIT.toString(), "--safe", SAFE, "--portal", portal, "--migration", mig, ...provenance(mig), "--recent-reference-blocks", "1"];
  // ---- M-4: the fork's clock is still at the pin, so this is an endpoint that's behind
  expect(run(signing), 2, /STALE_HEAD/, "round 1 M-4: a stale endpoint is refused, STALE_HEAD, not labelled head");
  await raw("evm_increaseTime", [86_401]);
  await raw("evm_mine", []);
  await tx(SAFE, mig, mcall("withdrawDeposits", [SAFE]), "withdraw");
  const unwithdrawn = await newMigration();
  await tx(SAFE, unwithdrawn, mcall("openDeposits", [leaf, snapshotBlock, "proof"]), "open");
  // Mining an hour of blocks on arc-anvil takes over 5 minutes, so these runs shorten the recent reference to the block before
  // the head, which is the pin's pool. The default hour runs on a real head in measure:z3.
  await raw("evm_setNextBlockTimestamp", [Math.max(Number((await client.getBlock()).timestamp) + 1, Math.floor(Date.now() / 1000))]);
  await raw("evm_mine", []);

  // ---- a clean sale
  const out = join(tmp, "floor.json");
  const clean = run([...signing, "--json", out]);
  assert(/WEAKENED. NOT FOR SIGNING/.test(clean.stdout), "a shortened recent check must say it isn't for signing");
  assert(clean.stdout.includes(`Portal ${portal}`) && !/NOT PINNED/.test(clean.stdout) && /Pinned \(PRD v1\.9 DD2\)/.test(clean.stdout) && /claimDuration 7776000 s, 90 days/.test(clean.stdout), "round 5: the sale's output must name the Portal and every duration");
  pass("round 5 M-1, M-2: the sale's output names the Portal, says it isn't pinned, and prints every duration");
  expect(clean, 0, new RegExp(`reference: .*snapshot block ${snapshotBlock}`), "the sale with nobody ahead of it: exit 0, and the reference is printed");
  const floor = JSON.parse(readFileSync(out, "utf8"));
  assert(floor.belowReferenceBps <= 1, `the same pool at the pin: ${floor.belowReferenceBps} bps`);
  const snap = (await raw("evm_snapshot", [])) as Hex;
  await tx(SAFE, KAIRO, floor.approveData, "printed approve");
  const before = await balance(USDC, POOL);
  await tx(SAFE, ROUTER, floor.swapData, "printed swap");
  const paid = before - (await balance(USDC, POOL));
  assert(paid === BigInt(floor.expectedUsdcOut), `tool ${floor.expectedUsdcOut}, real ${paid}`);
  await raw("evm_revert", [snap]);
  pass(`the printed calldata sold ${formatUnits(DEPOSIT, 18)} KAIRO for ${formatUnits(paid, 6)} USDC, equal to the tool to the raw unit`);

  // ---- round 8 T15: the signed sale has a deadline, and past it the router refuses the very same calldata
  const head = (await client.getBlock()).timestamp;
  assert(floor.deadline !== null && BigInt(floor.deadline) > head && BigInt(floor.deadline) <= head + 900n, `the default deadline should be within 15 minutes of the read: ${floor.deadline}, head ${head}`);
  assert(floor.swapData.startsWith("0x5ae401dc") && floor.swapData.includes(floor.innerSwapData.slice(2)), "the printed swap isn't multicall(deadline, [the exactInputSingle])");
  assert(/DEADLINE \d+: 900 s after this block/.test(clean.stdout) && !/NO DEADLINE:/.test(clean.stdout), "the output must state the deadline");
  const snapLate = (await raw("evm_snapshot", [])) as Hex;
  await tx(SAFE, KAIRO, floor.approveData, "printed approve");
  await raw("evm_setNextBlockTimestamp", [Number(BigInt(floor.deadline) + 1n)]);
  const lateHash = (await raw("eth_sendTransaction", [{ from: SAFE, to: ROUTER, data: floor.swapData, gas: "0x1BA8140" }])) as Hex;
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
    writeFileSync(plan, JSON.stringify({ allowedModules: [] }));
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

  // ---- H-1: a real holder sells ahead of the read. Measured with the tool's own printed calldata.
  const attackerHeld = await balance(KAIRO, ATTACKER);
  assert(attackerHeld > 13n * 10n ** 24n, "the attacker should hold 13M");
  await tx(ATTACKER, KAIRO, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [ROUTER, attackerHeld] }), "attacker's approve");
  const sellAhead = (amount: bigint) => tx(ATTACKER, ROUTER, encodeFunctionData({ abi: ROUTER_ABI, functionName: "exactInputSingle", args: [{ tokenIn: KAIRO, tokenOut: USDC, fee: 10000, recipient: ATTACKER, amountIn: amount, amountOutMinimum: 0n, sqrtPriceLimitX96: 0n }] }), "attacker's sell");

  const bigAttack = (await raw("evm_snapshot", [])) as Hex;
  await sellAhead(13n * 10n ** 24n);
  const refused = run(signing);
  expect(refused, 2, /BELOW_REFERENCE/, "round 1 H-1: a real holder's 13M sold just before the read: refused, BELOW_REFERENCE, where it used to print a plan at exit 0");
  const quoted = join(tmp, "rehearsal.json");
  // Tools audit round 1, L-1: --rehearsal on Arc refuses the head. One empty block, then the block before it, which has the sell.
  await raw("evm_mine", []);
  const afterSell = (await client.getBlockNumber({ cacheTime: 0 })) - 1n;
  assert(run(["--rehearsal", "--amount", DEPOSIT.toString(), "--block", afterSell.toString(), "--json", quoted]).status === 0, "rehearsal at the block after the sell");
  const nowOut = BigInt(JSON.parse(readFileSync(quoted, "utf8")).expectedUsdcOut);
  const reference = BigInt(floor.referenceOutput);
  const short = ((reference - nowOut) * 10_000n + reference - 1n) / reference;
  console.log(`       the sale would have paid ${formatUnits(nowOut, 6)} USDC against ${formatUnits(reference, 6)}: ${short} bps below the reference`);
  expect(run([...signing, "--ack-below-reference-bps", (short - 1n).toString()]), 2, /is not the shortfall/, "a wrong statement of the shortfall is refused");
  expect(run([...signing, "--ack-below-reference-bps", short.toString()]), 0, new RegExp(`${short} bps below the higher`), "only the exact shortfall stated by hand gets past it");
  await raw("evm_revert", [bigAttack]);

  // ---- what's left: an attack under the limit. Find the largest whole-million sell that still passes, and say what it costs.
  let residual = 0n;
  for (const millions of [1n, 2n, 3n, 4n]) {
    const s = (await raw("evm_snapshot", [])) as Hex;
    await sellAhead(millions * 10n ** 24n);
    const r = run([...signing, "--json", quoted]);
    if (r.status === 0) {
      const q = JSON.parse(readFileSync(quoted, "utf8"));
      residual = BigInt(q.expectedUsdcOut);
      console.log(`       attacker sells ${millions}M ahead: passes at ${q.belowReferenceBps} bps below the reference, ${formatUnits(reference - residual, 6)} USDC less for depositors. The limit bounds this, and doesn't remove it`);
    } else console.log(`       attacker sells ${millions}M ahead: refused`);
    await raw("evm_revert", [s]);
  }
  assert(residual > 0n, "no sell under the limit passed, so the limit wasn't measured");
  pass("the limit's residual is measured and printed above");

  // ---- round 3 M-4: a price rise during the window isn't room for a sell ahead of the read
  const buyer = getAddress("0x00000000000000000000000000000000000b0b02");
  await raw("anvil_setBalance", [buyer, `0x${(100_000n * 10n ** 18n).toString(16)}`]);
  await tx(buyer, USDC, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [ROUTER, 10_000_000_000n] }), "buyer's approve");
  await tx(buyer, ROUTER, encodeFunctionData({ abi: ROUTER_ABI, functionName: "exactInputSingle", args: [{ tokenIn: USDC, tokenOut: KAIRO, fee: 10000, recipient: buyer, amountIn: 10_000_000_000n, amountOutMinimum: 0n, sqrtPriceLimitX96: 0n }] }), "a $10k buy during the window");
  await raw("anvil_mine", ["0x6"]);
  const risen = run([...signing, "--json", quoted]);
  assert(risen.status === 0, `after a rise: ${risen.stderr}`);
  const risenOut = BigInt(JSON.parse(readFileSync(quoted, "utf8")).expectedUsdcOut);
  assert(risenOut > reference, "the buy should have raised the sale's output");
  await sellAhead(8n * 10n ** 24n);
  expect(run(signing.map((v, i, all) => (all[i - 1] === "--recent-reference-blocks" ? "3" : v))), 2, /BELOW_REFERENCE/, `round 3 M-4: after a $10k rise took the sale from ${formatUnits(reference, 6)} to ${formatUnits(risenOut, 6)} USDC, a real holder's 8M sold ahead: refused, BELOW_REFERENCE, where it printed 0 bps against the snapshot`);
  expect(run([...signing.slice(0, -2), "--recent-reference-blocks", "0"]), 1, /positive number/, "--recent-reference-blocks 0: exit 1");
  console.log(`\nPROOF PASSED: ${cases} cases. No anvil state left: the node stops with this script.`);
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message.replace(/https?:\/\/\S+/g, "<url>") : error);
    process.exitCode = 1;
  })
  .finally(() => exitAfterStopping(() => rmSync(tmp, { recursive: true, force: true })));
