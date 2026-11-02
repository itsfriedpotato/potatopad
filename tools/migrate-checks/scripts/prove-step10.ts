/**
 * Proves plan-step10 on a local anvil against a real ArgusMigration with mock tokens. No mainnet and no key. The tool
 * forks this anvil exactly as it would fork Arc. Prerequisite: `forge build` in contracts-migrate.
 *
 * With ARC_RPC_URL set, the last case repeats the happy path with the base anvil itself forked from Arc, so the same
 * code path also runs over Arc's real state (chain 5042, mock contracts deployed only inside the fork).
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createPublicClient, encodeAbiParameters, encodeFunctionData, getAddress, http, keccak256, parseAbi, type Abi, type Address, type Hex, type PublicClient } from "viem";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const out = resolve(root, "../../contracts-migrate/out");
const artifact = (file: string, name: string) => JSON.parse(readFileSync(join(out, file, `${name}.json`), "utf8"));
const MIG = artifact("ArgusMigration.sol", "ArgusMigration");
const TOKEN = artifact("MockERC20.sol", "MockERC20");
const WAD = 10n ** 18n;
const tmp = mkdtempSync(join(tmpdir(), "step10-"));

const OWNER = getAddress("0x00000000000000000000000000000000000000a1");
const HOLDER = getAddress("0x00000000000000000000000000000000000000b2");
const OUTSIDER = getAddress("0x00000000000000000000000000000000000000c3");
const TOTAL = 832412140939783456914851565n; // real-sized, so the rate's rounding is real
const HELD = 1_000_000_000n * WAD;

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

function chain(client: PublicClient) {
  const raw = (method: string, params: unknown[]) => client.request({ method: method as never, params: params as never });
  const tx = async (from: Address, to: Address | null, data: Hex) => {
    const hash = (await raw("eth_sendTransaction", [{ from, ...(to ? { to } : {}), data, gas: "0x1C9C380" }])) as Hex;
    const receipt = await client.waitForTransactionReceipt({ hash, timeout: 120_000 });
    assert(receipt.status === "success", `tx to ${to} reverted`);
    return receipt;
  };
  const tryTx = async (from: Address, to: Address, data: Hex) => {
    const hash = (await raw("eth_sendTransaction", [{ from, to, data, gas: "0x1C9C380" }])) as Hex;
    return (await client.waitForTransactionReceipt({ hash, timeout: 120_000 })).status === "success";
  };
  const deploy = async (a: { abi: Abi; bytecode: { object: Hex } }, args: unknown[]) => {
    const ctor = a.abi.find((x) => x.type === "constructor") as { inputs: never } | undefined;
    const encoded = ctor ? encodeAbiParameters(ctor.inputs, args as never) : "0x";
    const receipt = await tx(OWNER, null, (a.bytecode.object + encoded.slice(2)) as Hex);
    return getAddress(receipt.contractAddress!);
  };
  return { raw, tx, tryTx, deploy };
}

const call = (abi: Abi, functionName: string, args: unknown[]) => encodeFunctionData({ abi, functionName, args } as never);

/** A migration at the phase depositNewToken needs, with TOTAL deposited through the real deposit path. */
async function withdrawnMigration(client: PublicClient, opts: { deposit?: boolean; newTokenFeeBps?: bigint; stopBeforeWithdraw?: boolean } = {}) {
  const c = chain(client);
  await c.raw("anvil_setBalance", [OWNER, "0x56BC75E2D63100000"]);
  await c.raw("anvil_setBalance", [HOLDER, "0x56BC75E2D63100000"]);
  const oldT = await c.deploy(TOKEN, [18, 0n]);
  const newT = await c.deploy(TOKEN, [18, opts.newTokenFeeBps ?? 0n]);
  const mig = await c.deploy(MIG, [oldT, OWNER, 86400n, 90n * 86400n, 2500, 30n * 86400n]);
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
  return { mig, newT, oldT, c };
}

function planner(rpc: string | undefined, args: string[]) {
  const r = spawnSync("npx", ["tsx", "src/plan-step10.ts", ...args], { cwd: root, env: { ...process.env, ARC_RPC_URL: rpc }, encoding: "utf8" });
  if (rpc) assert(!(r.stdout + r.stderr).includes(rpc), "the RPC URL reached the output");
  return r;
}
const OPERATOR = getAddress("0x00000000000000000000000000000000000000d4");
const baseArgs = (mig: Address, newT: Address, held: bigint, reserve: bigint) => ["--migration", mig, "--new-token", newT, "--operator", OPERATOR, "--new-tokens-held", held.toString(), "--reserve-in-deposit", reserve.toString()];

async function main() {
  const { rpc, client } = await startAnvil([]);
  const { mig, newT } = await withdrawnMigration(client);
  const c = chain(client);
  const read = <T>(functionName: string) => client.readContract({ address: mig, abi: MIG.abi, functionName } as never) as Promise<T>;
  const totalDeposited = await read<bigint>("totalDeposited");
  assert(totalDeposited === TOTAL, "setup");
  const stateBefore = await client.getBlockNumber();
  console.log(`local anvil at block ${stateBefore}, migration ${mig}, totalDeposited ${TOTAL}\n`);

  // ---- 1. a correct plan
  const reserve = HELD / 20n;
  const planJson = join(tmp, "plan.json");
  const good = planner(rpc, [...baseArgs(mig, newT, HELD, reserve), "--json", planJson]);
  console.log(good.stdout);
  assert(good.status === 0, `correct plan exited ${good.status}: ${good.stderr}`);
  const plan = JSON.parse(readFileSync(planJson, "utf8"));
  const wantRate = ((HELD - reserve) * WAD) / TOTAL;
  assert(BigInt(plan.rateWad) === wantRate, "rate differs from the formula");
  assert(BigInt(plan.outstanding) === (TOTAL * wantRate) / WAD, "outstanding differs");
  assert(/PLAN OK: 9 of 9/.test(good.stdout), "expected nine checks");
  assert(/to .*\n\s+approve\(spender/.test(good.stdout) && /depositNewToken\(newToken_/.test(good.stdout), "Safe parameters not printed");
  assert((await read<number>("phase")) === 2, "the planner changed the real chain");
  assert((await client.getBlockNumber()) === stateBefore, "the planner sent something to the chain it was pointed at");
  pass("correct plan: exit 0, formula holds, 9 fork checks, and the chain it read did not move");

  // ---- 2. reserve above 20%
  const over = planner(rpc, baseArgs(mig, newT, HELD, HELD / 5n + 1n));
  assert(over.status === 2 && /above 2000 bps/.test(over.stderr), `reserve above 20%: exit ${over.status} ${over.stderr}`);
  assert(!/SIMULATED/.test(over.stdout), "refused plans must not simulate");
  pass(`reserve one base unit above 20% is refused, exit 2: ${over.stderr.trim().slice(0, 90)}...`);

  // ---- 3. exactly 20%, where rounding the rate down would trip the contract's own bound
  const edge = planner(rpc, baseArgs(mig, newT, HELD, HELD / 5n));
  assert(edge.status === 2 && /contract's limit/.test(edge.stderr), `edge: exit ${edge.status} ${edge.stderr}`);
  const edgeRate = ((HELD - HELD / 5n) * WAD) / TOTAL;
  const edgeSnap = (await c.raw("evm_snapshot", [])) as Hex;
  await c.tx(OWNER, newT, call(TOKEN.abi, "approve", [mig, HELD]) as Hex);
  assert(!(await c.tryTx(OWNER, mig, call(MIG.abi, "depositNewToken", [newT, HELD, edgeRate]) as Hex)), "the contract should refuse this rounding");
  await c.raw("evm_revert", [edgeSnap]);
  pass("reserve at exactly 20% is refused with the rounding explained, and the contract itself reverts on those numbers");

  // ---- 4. topUpLater carries a larger reserve
  const later = HELD / 2n;
  const inDeposit = (HELD - later) / 10n;
  const noAck = planner(rpc, [...baseArgs(mig, newT, HELD, inDeposit), "--top-up-later", later.toString()]);
  assert(noAck.status === 2 && /--ack-total-reserve-bps/.test(noAck.stderr) && !noAck.stderr.includes("5500"), `topUp no ack: ${noAck.status} ${noAck.stderr}`);
  const carried = planner(rpc, [...baseArgs(mig, newT, HELD, inDeposit), "--top-up-later", later.toString(), "--ack-total-reserve-bps", "5500"]);
  console.log(carried.stdout);
  assert(carried.status === 0, `topUp plan exited ${carried.status}: ${carried.stderr}`);
  assert(/PLAN OK: 12 of 12/.test(carried.stdout) && /topUp\(amount/.test(carried.stdout), "topUp was not simulated or printed");
  pass("topUpLater carries a 55% reserve in the open: refused until stated, then 12 fork checks including the topUp");

  // ---- 5. the mistyped rate route (audit F-1)
  const typed = wantRate / 3n;
  const coverageAtTyped = (TOTAL * typed) / WAD + 1n;
  // 5a. the contract itself lets it through, which is why this tool exists. Run it, then roll it back.
  const snap = (await c.raw("evm_snapshot", [])) as Hex;
  await c.tx(OWNER, newT, call(TOKEN.abi, "approve", [mig, coverageAtTyped]) as Hex);
  assert(await c.tryTx(OWNER, mig, call(MIG.abi, "depositNewToken", [newT, coverageAtTyped, typed]) as Hex), "F-1 should pass the contract when called directly");
  assert((await read<bigint>("rateWad")) === typed, "F-1 route");
  await c.raw("evm_revert", [snap]);
  assert((await read<number>("phase")) === 2, "rollback");
  pass("F-1 is real: called by hand, a rate 3x too low with an amount worked out from it passes the contract");
  // 5b. no option takes a rate
  for (const flag of ["--rate", "--rate-wad", "--rateWad", "--rate_wad", "--amount"]) {
    const r = planner(rpc, [...baseArgs(mig, newT, HELD, reserve), flag, typed.toString()]);
    assert(r.status === 1 && /Unknown option/.test(r.stderr), `${flag} should be refused, got ${r.status}`);
  }
  pass("--rate, --rate-wad, --rateWad, --rate_wad and --amount are all refused as unknown options, exit 1");
  // 5c. typing the holdings to match the rate
  const backwards = planner(rpc, baseArgs(mig, newT, coverageAtTyped, 0n));
  assert(backwards.status === 2 && /never from a rate/.test(backwards.stderr), `backwards: ${backwards.status} ${backwards.stderr}`);
  pass("newTokensHeld worked out from the typed rate is refused: it isn't what the Safe holds");
  // 5d. the remaining door. topUpLater = held - coverage produces that low rate, and only stating the number lets it through.
  const door = (HELD - coverageAtTyped).toString();
  const shut = planner(rpc, [...baseArgs(mig, newT, HELD, 0n), "--top-up-later", door]);
  assert(shut.status === 2 && /--ack-total-reserve-bps/.test(shut.stderr), `door: ${shut.status} ${shut.stderr}`);
  // Worked out here independently: the refusal no longer prints it.
  const bps = (((HELD - coverageAtTyped) * 10_000n + HELD - 1n) / HELD).toString();
  const wrongBps = planner(rpc, [...baseArgs(mig, newT, HELD, 0n), "--top-up-later", door, "--ack-total-reserve-bps", (BigInt(bps) - 1n).toString()]);
  assert(wrongBps.status === 2, `a wrong statement must be refused: ${wrongBps.status}`);
  const open = planner(rpc, [...baseArgs(mig, newT, HELD, 0n), "--top-up-later", door, "--ack-total-reserve-bps", bps]);
  assert(open.status === 0 && /depositors get 31\.\d+% of what the Safe holds/.test(open.stdout), `door with ack: ${open.status} ${open.stderr}`);
  pass(`the same low rate via topUpLater needs the share worked out by hand (${bps} bps; the refusal won't print it), and then says depositors get about 32%. This door is reported, not closed`);

  // ---- 5e. audit round 1 H-1: step 9 leaves the buy-in on the operator, so the Safe's true balance is not everything.
  const split = await withdrawnMigration(client);
  const onOperator = (HELD * 2n) / 3n;
  await c.tx(OWNER, split.newT, call(TOKEN.abi, "transfer", [OPERATOR, onOperator]) as Hex);
  const splitRun = planner(rpc, baseArgs(split.mig, split.newT, HELD - onOperator, 0n));
  assert(splitRun.status === 2 && /still holds/.test(splitRun.stderr), `operator tokens: ${splitRun.status} ${splitRun.stderr}`);
  pass("tokens still on the operator are refused: the rate would be 3x too low with the Safe's balance matching exactly");
  await c.raw("anvil_setBalance", [OPERATOR, "0x56BC75E2D63100000"]);
  const noOperator = planner(rpc, baseArgs(mig, newT, HELD, reserve).filter((v, i, all) => v !== "--operator" && all[i - 1] !== "--operator"));
  assert(noOperator.status === 1, `--operator must be required: ${noOperator.status}`);
  pass("--operator is required");
  // Audit round 2 M-1: the same split with --operator typed wrong. The supply floor is what catches it.
  const typedWrong = planner(rpc, ["--migration", split.mig, "--new-token", split.newT, "--operator", OWNER, "--new-tokens-held", (HELD - onOperator).toString(), "--reserve-in-deposit", "0"]);
  assert(typedWrong.status === 2 && /--ack-safe-supply-bps/.test(typedWrong.stderr) && !typedWrong.stderr.includes("3333"), `typed-wrong operator: ${typedWrong.status} ${typedWrong.stderr}`);
  const stated = planner(rpc, ["--migration", split.mig, "--new-token", split.newT, "--operator", OWNER, "--new-tokens-held", (HELD - onOperator).toString(), "--reserve-in-deposit", "0", "--ack-safe-supply-bps", "3333"]);
  assert(stated.status === 0 && /The Safe holds 33\.33% of the supply/.test(stated.stdout), `stated share: ${stated.status} ${stated.stderr}`);
  pass("--operator typed wrong with 2/3 of the tokens elsewhere: refused on the 70% supply floor, and passes only with the share stated by hand");
  await c.tx(OPERATOR, split.newT, call(TOKEN.abi, "transfer", [OWNER, onOperator - 1n]) as Hex);
  const griefed = planner(rpc, baseArgs(split.mig, split.newT, HELD - 1n, 0n));
  assert(griefed.status === 0, `dust on the operator must not block: ${griefed.status} ${griefed.stderr}`);
  pass("1 base unit left on the operator doesn't block the plan, so dust can't force a bypass");

  // ---- 5f. audit round 1 M-2: a contract with a different bound isn't the audited one, and the bound is not taken from it.
  const needle = "6107d0"; // PUSH2 2000, as the optimizer emits the constant
  const patched = await withdrawnMigration(client);
  const code = (await client.getCode({ address: patched.mig }))!;
  assert(code.includes(needle), "bound constant not found in the bytecode");
  await c.raw("anvil_setCode", [patched.mig, code.replaceAll(needle, "611388")]); // PUSH2 5000
  const patchedRun = planner(rpc, baseArgs(patched.mig, patched.newT, HELD, (HELD * 2n) / 5n));
  assert(patchedRun.status === 2 && /isn't the contract that was audited/.test(patchedRun.stderr), `patched: ${patchedRun.status} ${patchedRun.stderr}`);
  pass("a contract whose bound is 5000 is refused rather than believed");

  // ---- 6. a fee-on-transfer new token
  const fee = await withdrawnMigration(client, { newTokenFeeBps: 100n });
  const feeRun = planner(rpc, baseArgs(fee.mig, fee.newT, HELD, reserve));
  assert(feeRun.status === 3 && /MISMATCH/.test(feeRun.stdout + feeRun.stderr), `fee token: ${feeRun.status} ${feeRun.stderr}`);
  pass("a new token with a 1% transfer fee fails the simulation, exit 3");

  // ---- 7. someone donates to the contract first
  const don = await withdrawnMigration(client);
  await c.tx(OWNER, don.newT, call(TOKEN.abi, "mint", [OUTSIDER, 1n]) as Hex);
  await c.raw("anvil_setBalance", [OUTSIDER, "0x56BC75E2D63100000"]);
  await c.tx(OUTSIDER, don.newT, call(TOKEN.abi, "transfer", [don.mig, 1n]) as Hex);
  const donated = planner(rpc, baseArgs(don.mig, don.newT, HELD, reserve));
  assert(donated.status === 3 && /already holds 1/.test(donated.stderr), `donation: ${donated.status} ${donated.stderr}`);
  const accepted = planner(rpc, [...baseArgs(don.mig, don.newT, HELD, reserve), "--accept-existing-balance", "1"]);
  assert(accepted.status === 0, `accepted donation: ${accepted.status} ${accepted.stderr}`);
  pass("a 1-unit donation stops the plan until stated, so it can't silently change lateReserve or block step 10");

  // ---- 8. wrong phase, no deposits, nonsense input, no RPC
  const early = await withdrawnMigration(client, { stopBeforeWithdraw: true });
  const earlyRun = planner(rpc, baseArgs(early.mig, early.newT, HELD, reserve));
  assert(earlyRun.status === 2 && /needs Withdrawn/.test(earlyRun.stderr), `phase: ${earlyRun.status} ${earlyRun.stderr}`);
  pass("before withdrawDeposits: refused, exit 2");
  const empty = await withdrawnMigration(client, { deposit: false });
  const emptyRun = planner(rpc, baseArgs(empty.mig, empty.newT, HELD, 0n));
  assert(emptyRun.status === 2 && /totalDeposited is zero/.test(emptyRun.stderr), `empty: ${emptyRun.status} ${emptyRun.stderr}`);
  pass("no on-time deposits: refused, exit 2, because no rate exists");
  const badAck = planner(rpc, [...baseArgs(mig, newT, HELD, reserve), "--ack-total-reserve-bps", "9999"]);
  assert(badAck.status === 2, `an unneeded wrong statement must be refused: ${badAck.status}`);
  pass("a wrong --ack-total-reserve-bps on a plan that doesn't need one is refused");
  const stale = join(tmp, "stale.json");
  writeFileSync(stale, "old");
  const staleRun = planner(rpc, [...baseArgs(mig, newT, HELD, reserve), "--rate", "1", "--json", stale]);
  assert(staleRun.status === 1 && !existsSync(stale), "a refused flag left an older plan behind");
  pass("a refused flag removes any older --json plan");
  const typo = planner(rpc, baseArgs(mig, newT, 1_000_000_000n * WAD, reserve).map((v) => (v === reserve.toString() ? "5e25" : v)));
  assert(typo.status === 2 && /digits only/.test(typo.stderr), `typo: ${typo.status} ${typo.stderr}`);
  pass("an amount written 5e25 is refused: digits only");
  const noRpc = planner(undefined, baseArgs(mig, newT, HELD, reserve));
  assert(noRpc.status === 1 && !/SKIPPED/.test(noRpc.stdout), `no rpc: ${noRpc.status}`);
  pass("no ARC_RPC_URL: exit 1, not a skip");
  const dead = planner("http://127.0.0.1:1/SECRETKEY", baseArgs(mig, newT, HELD, reserve));
  assert(dead.status === 1 && !(dead.stdout + dead.stderr).includes("SECRETKEY"), "a failing endpoint leaked its URL or passed");
  pass("a dead endpoint: exit 1, URL not printed");

  // ---- 9. the printed parameters themselves, sent for real on the base anvil
  await c.tx(OWNER, newT, plan.approveData as Hex);
  await c.tx(OWNER, mig, plan.depositData as Hex);
  assert((await read<number>("phase")) === 3, "not Claiming");
  assert((await read<bigint>("rateWad")) === BigInt(plan.rateWad), "rate");
  assert((await read<bigint>("outstanding")) === BigInt(plan.outstanding), "outstanding");
  assert((await read<bigint>("lateReserve")) === BigInt(plan.lateReserve), "lateReserve");
  pass("the printed calldata, sent from the owner on this anvil, gives the planned rate, outstanding and lateReserve");
  const again = planner(rpc, baseArgs(mig, newT, HELD - BigInt(plan.amount), 0n));
  assert(again.status === 2, `after the deposit: ${again.status} ${again.stderr}`);
  pass("planning again after the deposit: refused, wrong phase");

  // ---- 10. the same path over Arc's real state
  const arc = process.env.ARC_RPC_URL;
  if (arc) {
    const forked = await startAnvil(["--fork-url", arc, "--retries", "12", "--timeout", "60000", "--no-storage-caching"]);
    const chainId = await forked.client.getChainId();
    assert(chainId === 5042, `expected Arc, got ${chainId}`);
    const m = await withdrawnMigration(forked.client);
    const r = planner(forked.rpc, baseArgs(m.mig, m.newT, HELD, reserve));
    assert(r.status === 0 && /PLAN OK: 9 of 9/.test(r.stdout), `Arc fork plan: ${r.status} ${r.stderr}`);
    assert(/^chain 5042, block/m.test(r.stdout), "not chain 5042");
    assert(/READ THESE BEFORE SIGNING/.test(r.stdout), "supply line missing");
    pass("happy path repeated with the base anvil forked from Arc: chain 5042, 9 fork checks");
  } else {
    console.log("  -- SKIPPED the Arc-state case: ARC_RPC_URL is not set. This is not a pass.");
  }

  console.log(`\nPROOF PASSED: ${cases} cases.`);
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message.replace(/https?:\/\/\S+/g, "<url>") : error);
    process.exitCode = 1;
  })
  .finally(() => {
    for (const a of anvils) a.kill();
    rmSync(tmp, { recursive: true, force: true });
  });
