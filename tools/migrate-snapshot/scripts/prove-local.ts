/**
 * Proves the snapshot tool against a local anvil with no mainnet and no key: anvil --auto-impersonate signs
 * nothing, it accepts eth_sendTransaction from any address. Each balance the tool reports is then checked
 * against the chain's own balanceOf, which is the measurement the tool's self-check cannot make about itself.
 *
 * It also runs the tool in the two ways that must fail, and writes the Solidity parity fixture.
 *   Prerequisite: `forge build` in contracts-migrate (the mock token's artifact).
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createPublicClient, createWalletClient, getAddress, http, keccak256, parseAbi, toHex, type Address, type Hex } from "viem";
import { foundry } from "viem/chains";
import { DEAD, KAIRO_V3_POOL, MULTICALL3, MULTICALL3_CODEHASH, ZERO } from "../src/lib.js";

const here = dirname(fileURLToPath(import.meta.url));
const toolRoot = resolve(here, "..");
const contractsRoot = resolve(toolRoot, "../../contracts-migrate");
const fixturePath = join(contractsRoot, "test/fixtures/merkle-parity.json");

const ABI = parseAbi([
  "function mint(address to, uint256 amount)",
  "function transfer(address to, uint256 amount) returns (bool)",
  "function burnFromForTest(address account)",
  "function balanceOf(address) view returns (uint256)",
  "function totalSupply() view returns (uint256)",
]);

/** Round 8 T13: node with the tsx loader, not npx. One process, and it runs on Windows too. */
const TSX_NODE = ["--import", pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href];

const artifact = JSON.parse(readFileSync(join(contractsRoot, "out/MockERC20.sol/MockERC20.json"), "utf8"));
const LP_POOL = JSON.parse(readFileSync(join(contractsRoot, "out/MockLpVenue.sol/MockLpPool.json"), "utf8"));
const LP_NPM = JSON.parse(readFileSync(join(contractsRoot, "out/MockLpVenue.sol/MockPositionManager.json"), "utf8"));
const abiConstructor = artifact.abi as readonly unknown[];

function freePort(): Promise<number> {
  return new Promise((ok, no) => {
    const server = createServer();
    server.once("error", no);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => ok(port));
    });
  });
}

/** Seeded so that repeated runs give the same transfers, hence the same fixture. */
function rng(seed: bigint) {
  let state = seed;
  return (bound: bigint) => {
    state = BigInt(keccak256(toHex(state, { size: 32 })));
    return state % bound;
  };
}

function runTool(rpc: string, args: string[]) {
  return spawnSync(process.execPath, [...TSX_NODE, "src/snapshot.ts", ...args], {
    cwd: toolRoot,
    env: { ...process.env, ARC_RPC_URL: rpc },
    encoding: "utf8",
  });
}

/** For a tool run through the proxy below, which lives in this process: spawnSync would block it, so this waits without blocking. */
function runToolAsync(rpc: string, args: string[]): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise((ok) => {
    const child = spawn(process.execPath, [...TSX_NODE, "src/snapshot.ts", ...args], { cwd: toolRoot, env: { ...process.env, ARC_RPC_URL: rpc }, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.once("exit", (status) => ok({ status, stdout, stderr }));
  });
}

/**
 * Round 8 T15: a loopback endpoint in front of anvil that answers everything truly but rewrites eth_getLogs, as a faulty provider
 * might: drops a log, or repeats one. The tool must refuse both.
 */
function logRewritingProxy(upstream: string, rewrite: (logs: Array<{ transactionHash: string }>) => Array<{ transactionHash: string }>): Promise<{ url: string; close: () => void }> {
  const server = createHttpServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", async () => {
      const answer = await fetch(upstream, { method: "POST", headers: { "content-type": "application/json" }, body });
      const json = (await answer.json()) as { id?: unknown; result?: unknown } | Array<{ id?: unknown; result?: unknown }>;
      const call = JSON.parse(body) as { id?: unknown; method?: string } | Array<{ id?: unknown; method?: string }>;
      // R9-25: the tool sends getLogs in JSON-RPC batches, so each answer in a batch is matched to its request by id.
      const calls = Array.isArray(call) ? call : [call];
      const answers = Array.isArray(json) ? json : [json];
      for (const a of answers) {
        const c = calls.find((x) => x.id === a.id);
        if (c?.method === "eth_getLogs" && Array.isArray(a.result)) a.result = rewrite(a.result as Array<{ transactionHash: string }>);
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(json));
    });
  });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => ok({ url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, close: () => (server.close(), server.closeAllConnections()) })));
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`PROOF FAILED: ${message}`);
}

let anvil: ChildProcess | undefined;

async function main() {
  const port = await freePort();
  anvil = spawn("anvil", ["--port", String(port), "--auto-impersonate", "--silent", "--timestamp", "1700000000"], { stdio: "ignore" });
  const rpc = `http://127.0.0.1:${port}`;
  const transport = http(rpc);
  const client = createPublicClient({ chain: foundry, transport });
  const wallet = createWalletClient({ chain: foundry, transport });
  for (let i = 0; ; i++) {
    try {
      await client.getBlockNumber({ cacheTime: 0 });
      break;
    } catch (error) {
      if (i > 50) throw error;
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  // R9-25: the tool reads through Multicall3 and refuses to run without it. Anvil has none, so the code Arc has there (fetched once,
  // multicall3.runtime.hex, held to the pinned hash here) is set at its address. The tool checks the hash again itself.
  const mc3 = readFileSync(join(here, "multicall3.runtime.hex"), "utf8").trim() as Hex;
  assert(keccak256(mc3) === MULTICALL3_CODEHASH, "multicall3.runtime.hex is not the pinned Multicall3");
  await client.request({ method: "anvil_setCode" as never, params: [MULTICALL3, mc3] as never });

  const address = (i: number): Address => getAddress(`0x${keccak256(toHex(`holder-${i}`)).slice(26)}`);
  const population = Array.from({ length: 24 }, (_, i) => address(i));
  const deployer = address(1000);
  const everyone = [deployer, ...population, DEAD, KAIRO_V3_POOL];
  for (const a of everyone) {
    await client.request({ method: "anvil_setBalance" as never, params: [a, "0x56BC75E2D63100000"] as never });
  }

  const send = async (from: Address, to: Address, data: Hex) => {
    const hash = await wallet.sendTransaction({ account: from, to, data, chain: foundry });
    const receipt = await client.waitForTransactionReceipt({ hash });
    assert(receipt.status === "success", `tx failed from ${from}`);
    return receipt;
  };

  const deploy = async (): Promise<{ token: Address; block: bigint }> => {
    const hash = await wallet.deployContract({
      account: deployer,
      abi: abiConstructor as never,
      bytecode: artifact.bytecode.object as Hex,
      args: [18, 0n] as never,
      chain: foundry,
    });
    const receipt = await client.waitForTransactionReceipt({ hash });
    return { token: receipt.contractAddress!, block: receipt.blockNumber };
  };

  const { encodeFunctionData } = await import("viem");
  const call = (fn: "mint" | "transfer" | "burnFromForTest", args: unknown[]) =>
    encodeFunctionData({ abi: ABI, functionName: fn as never, args: args as never });

  const { token, block: creationBlock } = await deploy();
  console.log(`mock token ${token} created at block ${creationBlock}`);

  const random = rng(20261102n);
  for (const [i, holder] of population.entries()) {
    await send(deployer, token, call("mint", [holder, (BigInt(i) + 1n) * 1_000n * 10n ** 18n + random(10n ** 18n)]));
  }

  const counts = { transfers: 0, toDead: 0, toPool: 0, burns: 0, selfTransfers: 0, zeroValue: 0, fullBalance: 0 };
  const destinations = new Set<Address>();
  const sendTransfer = async (from: Address, to: Address, amount: bigint) => {
    await send(from, token, call("transfer", [to, amount]));
    counts.transfers++;
    destinations.add(to);
  };

  for (let i = 0; i < 60; i++) {
    const from = population[Number(random(BigInt(population.length)))];
    const to = population[Number(random(BigInt(population.length)))];
    const balance = await client.readContract({ address: token, abi: ABI, functionName: "balanceOf", args: [from] });
    if (balance === 0n) continue;
    await sendTransfer(from, to, random(balance / 3n) + 1n);
    if (from === to) counts.selfTransfers++;
  }
  // The awkward cases the replay has to get right.
  await sendTransfer(population[0], DEAD, 11n * 10n ** 18n);
  counts.toDead++;
  await sendTransfer(population[1], KAIRO_V3_POOL, 123n * 10n ** 18n);
  counts.toPool++;
  await sendTransfer(population[2], population[3], 0n);
  counts.zeroValue++;
  const fullOf = population[4];
  await sendTransfer(fullOf, population[5], await client.readContract({ address: token, abi: ABI, functionName: "balanceOf", args: [fullOf] }));
  counts.fullBalance++;
  // burnFromForTest burns the account's whole balance: a Transfer to zero, which leaves totalSupply.
  await send(deployer, token, call("burnFromForTest", [population[6]]));
  counts.burns++;

  const snapshotBlock = await client.getBlockNumber({ cacheTime: 0 });

  // After the snapshot block: must not count.
  await sendTransfer(population[7], population[8], 500n * 10n ** 18n);
  await send(deployer, token, call("mint", [population[9], 999n * 10n ** 18n]));

  // ---- the run under proof, with auto-detected creation block and a chunk size that forces many requests
  const out = mkdtempSync(join(tmpdir(), "migrate-snapshot-"));
  const run = runTool(rpc, ["--token", token, "--block", String(snapshotBlock), "--chunk", "7", "--out", out]);
  process.stdout.write(run.stdout);
  assert(run.status === 0, `tool exited ${run.status}: ${run.stderr}`);
  assert(!run.stdout.includes(rpc) && !run.stderr.includes(rpc), "the RPC URL reached the tool's output");

  const proofs = JSON.parse(readFileSync(join(out, "proofs.json"), "utf8"));
  assert(BigInt(proofs.creationBlock) === creationBlock, "creation block was not detected correctly");

  // ---- independent check: every address the population touched, against the chain's own balanceOf
  let checked = 0;
  const reported = new Map<string, bigint>(proofs.holders.map((h: { address: string; balance: string }) => [h.address, BigInt(h.balance)]));
  const excludedSet = new Set<Address>([ZERO, DEAD, KAIRO_V3_POOL]);
  for (const a of new Set<Address>([...population, ...destinations])) {
    if (excludedSet.has(a)) continue;
    const onChain = await client.readContract({ address: token, abi: ABI, functionName: "balanceOf", args: [a], blockNumber: snapshotBlock });
    const got = reported.get(a) ?? 0n;
    assert(got === onChain, `tool says ${a} holds ${got}, chain says ${onChain}`);
    checked++;
  }
  const deadAtSnapshot = await client.readContract({ address: token, abi: ABI, functionName: "balanceOf", args: [DEAD], blockNumber: snapshotBlock });
  const poolAtSnapshot = await client.readContract({ address: token, abi: ABI, functionName: "balanceOf", args: [KAIRO_V3_POOL], blockNumber: snapshotBlock });
  assert(BigInt(proofs.excludedTotal) === deadAtSnapshot + poolAtSnapshot, "excluded total disagrees with the chain");
  assert(!reported.has(DEAD) && !reported.has(KAIRO_V3_POOL), "an excluded address made the tree");

  // ---- the exclusions file works
  const excl = join(out, "excl.txt");
  writeFileSync(excl, `# test\n${population[10]} # owner-listed\n`);
  const outExcl = mkdtempSync(join(tmpdir(), "migrate-snapshot-"));
  const runExcl = runTool(rpc, ["--token", token, "--block", String(snapshotBlock), "--exclusions", excl, "--out", outExcl]);
  assert(runExcl.status === 0, `exclusions run exited ${runExcl.status}`);
  const proofsExcl = JSON.parse(readFileSync(join(outExcl, "proofs.json"), "utf8"));
  assert(proofsExcl.holderCount === proofs.holderCount - 1 && proofsExcl.root !== proofs.root, "exclusion did not change the tree");

  // ---- must fail 1: replay started late, a debit with no prior credit
  const late = runTool(rpc, ["--token", token, "--block", String(snapshotBlock), "--creation-block", String(creationBlock + 40n), "--out", join(out, "late")]);
  assert(late.status === 2 && late.stderr.includes("went negative"), `late replay should exit 2, got ${late.status}: ${late.stderr}`);

  // ---- must fail 2: the self-check itself. A token whose only logs are mints: skip the first and the rest
  // stays consistent, so only totalSupply can catch it.
  const second = await deploy();
  await send(deployer, second.token, call("mint", [population[0], 5n]));
  const firstMintBlock = await client.getBlockNumber({ cacheTime: 0 });
  await send(deployer, second.token, call("mint", [population[1], 7n]));
  const headBlock = await client.getBlockNumber({ cacheTime: 0 });
  const selfCheck = runTool(rpc, ["--token", second.token, "--block", String(headBlock), "--creation-block", String(firstMintBlock + 1n), "--out", join(out, "sc")]);
  assert(selfCheck.status === 3 && selfCheck.stderr.includes("SELF-CHECK FAILED"), `self-check should exit 3, got ${selfCheck.status}: ${selfCheck.stderr}`);

  // ---- must fail 3: a malformed exclusions file aborts instead of skipping the line
  writeFileSync(excl, "not-an-address\n");
  const badFile = runTool(rpc, ["--token", token, "--block", String(snapshotBlock), "--exclusions", excl, "--out", join(out, "bad")]);
  assert(badFile.status === 2, `malformed exclusions should exit 2, got ${badFile.status}`);

  // ---- round 8 T15 (a): a dropped or a repeated transfer between two holders. The supply total can't see either.
  const t15: string[] = [];
  const ok15 = (name: string) => {
    t15.push(name);
    console.log(`  ok T15-${t15.length}. ${name}`);
  };
  assert(proofs.reconciled?.addresses >= 20 && proofs.reconciled.logs > 50, "the main run must record what it reconciled");
  assert(proofs.otherLp?.decision === "none" && /no code/.test(proofs.otherLp.skipped), "on this chain the KAIRO pool has no code, so the LP decision is none");
  ok15(`the main run reconciled ${proofs.reconciled.addresses} addresses over ${proofs.reconciled.logs} logs, and records no LP decision where the pool has no code`);
  const third = await deploy();
  const [a3, b3] = [population[13], population[14]];
  await send(deployer, third.token, call("mint", [a3, 1_000n]));
  await send(deployer, third.token, call("mint", [b3, 500n]));
  const target = await send(a3, third.token, call("transfer", [b3, 300n]));
  await send(b3, third.token, call("transfer", [a3, 1n]));
  const s3 = await client.getBlockNumber({ cacheTime: 0 });
  const args3 = ["--token", third.token, "--block", String(s3), "--creation-block", String(third.block), "--lp-pool", "none"];
  const clean3 = runTool(rpc, [...args3, "--out", join(out, "t15-clean")]);
  assert(clean3.status === 0, `the honest endpoint should pass: ${clean3.stderr}`);
  const drop = await logRewritingProxy(rpc, (logs) => logs.filter((l) => l.transactionHash !== target.transactionHash));
  const dropped = await runToolAsync(drop.url, [...args3, "--out", join(out, "t15-drop")]);
  drop.close();
  assert(dropped.status === 3 && /supply self-check:  PASS/.test(dropped.stdout) && dropped.stderr.includes("RECONCILE FAILED"), `a dropped transfer should pass the supply check and fail the reconciliation, exit 3: ${dropped.status} ${dropped.stderr}`);
  ok15("an endpoint that drops one transfer between two holders: the supply check still passes, and the reconciliation stops it, exit 3");
  const repeat = await logRewritingProxy(rpc, (logs) => logs.flatMap((l) => (l.transactionHash === target.transactionHash ? [l, l] : [l])));
  const repeated = await runToolAsync(repeat.url, [...args3, "--out", join(out, "t15-dup")]);
  repeat.close();
  assert(repeated.status === 2 && repeated.stderr.includes("DUPLICATE_LOG"), `a repeated transfer should be refused, exit 2: ${repeated.status} ${repeated.stderr}`);
  ok15("an endpoint that repeats one transfer: refused, DUPLICATE_LOG, exit 2");

  // ---- round 8 T15 (c): the token in other LPs' positions in the excluded pool
  const deployArtifact = async (a: { abi: unknown[]; bytecode: { object: Hex } }, args: unknown[]): Promise<Address> => {
    const hash = await wallet.deployContract({ account: deployer, abi: a.abi as never, bytecode: a.bytecode.object, args: args as never, chain: foundry });
    return (await client.waitForTransactionReceipt({ hash })).contractAddress!;
  };
  const lpCall = (abi: unknown[], fn: string, args: unknown[]) => encodeFunctionData({ abi, functionName: fn, args } as never) as Hex;
  const lpToken = await deploy();
  const usd = await deploy();
  const lpPool = await deployArtifact(LP_POOL, [usd.token, lpToken.token, 10_000]);
  const npm = await deployArtifact(LP_NPM, [lpPool]);
  const [locker, lp1, lp2, lp3, buyer] = [population[15], population[16], population[17], population[18], population[19]];
  const E = 10n ** 18n;
  const npmTx = (fn: string, args: unknown[]) => send(deployer, npm, lpCall(LP_NPM.abi, fn, args));
  await send(deployer, lpToken.token, call("mint", [lp1, 50n * E]));
  await npmTx("mint", [locker, -200, 200, 1_000n, 0n, 1_000n * E]); // 1: the locker's, excluded
  await npmTx("mint", [lp1, -400, -200, 300n, 5_000_000n, 300n * E]); // 2: an LP who also holds the token
  await npmTx("earn", [2n, 0n, 5n * E]);
  await npmTx("mint", [lp2, -600, -400, 200n, 0n, 200n * E]); // 3: an LP who holds nothing else
  await npmTx("mint", [lp3, -800, -600, 10n, 0n, 40n * E]); // 4: closed before the snapshot
  await npmTx("close", [4n]);
  await npmTx("increase", [3n, 50n, 0n, 25n * E]); // the same position again: one tokenId, two Mints
  await send(deployer, lpPool, lpCall(LP_POOL.abi, "addProtocolFees", [0n, 7n * E]));
  const s4 = await client.getBlockNumber({ cacheTime: 0 });
  const lpExcl = join(out, "lp-excl.txt");
  writeFileSync(lpExcl, `${lpPool} # the pool\n${locker} # its locker\n`);
  const lpArgs = (block: bigint, extra: string[] = []) => ["--token", lpToken.token, "--block", String(block), "--creation-block", String(lpToken.block), "--lp-pool", lpPool, "--position-manager", npm, "--exclusions", lpExcl, ...extra];
  const readProofs = (dir: string) => JSON.parse(readFileSync(join(dir, "proofs.json"), "utf8"));
  const leaf = (p: { holders: Array<{ address: string; balance: string }> }, who: Address) => BigInt(p.holders.find((h) => h.address === who)?.balance ?? "0");

  const undecided = runTool(rpc, [...lpArgs(s4), "--out", join(out, "lp-none")]);
  assert(undecided.status === 4 && undecided.stderr.includes("DECISION NEEDED") && undecided.stderr.includes(`${530n * E}`), `KAIRO in other LPs' positions needs a decision, exit 4: ${undecided.status} ${undecided.stderr}`);
  const csv = readFileSync(join(out, "lp-none", "other-lp.csv"), "utf8");
  assert(csv.includes(`2,${lp1},${305n * E},false`) && csv.includes(`3,${lp2},${225n * E},false`) && csv.includes(`1,${locker},${1_000n * E},true`) && !csv.includes(`\n4,`), `other-lp.csv: ${csv}`);
  ok15("other LPs hold 530 tokens in the excluded pool: no root without a decision, exit 4, and other-lp.csv lists every live position, the locker's marked excluded, the closed one gone");

  const excluding = runTool(rpc, [...lpArgs(s4, ["--other-lp", "exclude"]), "--out", join(out, "lp-exclude")]);
  assert(excluding.status === 0, `exclude should pass: ${excluding.stderr}`);
  const pe = readProofs(join(out, "lp-exclude"));
  assert(pe.otherLp.decision === "exclude" && pe.otherLp.kairoOutsideExcluded === `${530n * E}` && pe.otherLp.credits.length === 0 && pe.otherLp.positions.every((p: { credited: boolean }) => !p.credited), "exclude records the positions, credits nothing");
  assert(leaf(pe, lp1) === 50n * E && leaf(pe, lp2) === 0n && leaf(pe, lp3) === 40n * E, "exclude: leaves are wallets only");
  assert(pe.otherLp.poolAccount.unexplained === "0" && pe.otherLp.poolAccount.protocolFees === `${7n * E}`, "the pool's account must close exactly");
  ok15("--other-lp exclude: leaves are wallet balances only, the positions are recorded uncredited, and the pool's balance is exactly its positions and protocol fees");

  const incl = runTool(rpc, [...lpArgs(s4, ["--other-lp", "include"]), "--out", join(out, "lp-include")]);
  assert(incl.status === 0, `include should pass: ${incl.stderr}`);
  const pi = readProofs(join(out, "lp-include"));
  assert(leaf(pi, lp1) === 355n * E && leaf(pi, lp2) === 225n * E && leaf(pi, lp3) === 40n * E && leaf(pi, locker) === 0n, "include: wallet plus position, and nothing for the locker");
  assert(BigInt(pi.includedTotal) + BigInt(pi.excludedTotal) === BigInt(pi.totalSupply) && BigInt(pi.includedTotal) - BigInt(pe.includedTotal) === 530n * E, "include moves exactly the credits from excluded to included");
  assert(pi.root !== pe.root && JSON.stringify(pi.otherLp.credits) === JSON.stringify([{ address: lp1, amount: `${305n * E}` }, { address: lp2, amount: `${225n * E}` }].sort((x, y) => (x.address < y.address ? -1 : 1))), "include: the credits, per owner");
  ok15("--other-lp include: each LP's leaf is wallet plus position at the snapshot block (355 and 225), the locker gets nothing, and included + excluded is still totalSupply");

  await npmTx("transferFrom", [lp2, buyer, 3n]);
  await send(deployer, lpToken.token, call("mint", [lpPool, 2_000_000_000_000n])); // a plain transfer into the pool, past the dust
  const s5 = await client.getBlockNumber({ cacheTime: 0 });
  const unexplained = runTool(rpc, [...lpArgs(s5, ["--other-lp", "include"]), "--out", join(out, "lp-donated")]);
  assert(unexplained.status === 3 && unexplained.stderr.includes("POOL_UNEXPLAINED"), `the pool holding more than its positions should stop the run, exit 3: ${unexplained.status} ${unexplained.stderr}`);
  const wrongAck = runTool(rpc, [...lpArgs(s5, ["--other-lp", "include", "--ack-pool-unexplained-raw", "1"]), "--out", join(out, "lp-donated")]);
  assert(wrongAck.status === 3 && wrongAck.stderr.includes("POOL_UNEXPLAINED"), "a wrong statement is refused");
  const acked = runTool(rpc, [...lpArgs(s5, ["--other-lp", "include", "--ack-pool-unexplained-raw", "2000000000000"]), "--out", join(out, "lp-donated")]);
  assert(acked.status === 0, `the exact statement should pass: ${acked.stderr}`);
  const pd = readProofs(join(out, "lp-donated"));
  assert(leaf(pd, buyer) === 225n * E && leaf(pd, lp2) === 0n && pd.otherLp.poolAccount.statedByHand === "2000000000000", "the position's owner at the snapshot block is the one credited");
  ok15("KAIRO in the pool that no position explains: refused, exit 3, unless its exact amount is stated; and a position sold before the snapshot block credits its buyer, not its seller");

  await send(deployer, lpPool, lpCall(LP_POOL.abi, "mintDirect", [population[20], -1_000, -800, 5n, 3n * E]));
  const s6 = await client.getBlockNumber({ cacheTime: 0 });
  const direct = runTool(rpc, [...lpArgs(s6, ["--other-lp", "include", "--ack-pool-unexplained-raw", "2000000000000"]), "--out", join(out, "lp-direct")]);
  assert(direct.status === 2 && direct.stderr.includes("DIRECT_POSITION"), `a live position minted on the pool itself can't be valued, exit 2: ${direct.status} ${direct.stderr}`);
  ok15("a live position minted on the pool itself, not through the manager: refused, DIRECT_POSITION, exit 2");

  writeFileSync(lpExcl, `${locker} # its locker\n`);
  const notExcluded = runTool(rpc, [...lpArgs(s4, ["--other-lp", "include"]), "--out", join(out, "lp-notexcl")]);
  assert(notExcluded.status === 2 && notExcluded.stderr.includes("isn't excluded"), `an LP pool that isn't excluded would count twice, exit 2: ${notExcluded.status}`);
  const bogus = runTool(rpc, [...lpArgs(s4, ["--other-lp", "maybe"]), "--out", join(out, "lp-bogus")]);
  assert(bogus.status === 1, "--other-lp must be include or exclude");
  ok15("an LP pool that isn't excluded is refused, exit 2, and --other-lp takes only include or exclude, exit 1");

  copyFileSync(join(out, "proofs.json"), fixturePath);

  const unique = new Set<Address>([...population, ...destinations]).size;
  console.log("\nCOUNTED INSTANCES (measured from this run):");
  console.log(`  transfers sent before the snapshot: ${counts.transfers - 1}, plus 24 mints, 1 burn and 2 after the snapshot`);
  console.log(`  distinct addresses touched:         ${unique}`);
  console.log(`  awkward cases: to dead ${counts.toDead}, to pool ${counts.toPool}, self ${counts.selfTransfers}, zero value ${counts.zeroValue}, full balance ${counts.fullBalance}, burn ${counts.burns}`);
  console.log(`  holders in the tree:                ${proofs.holderCount}`);
  console.log(`  balances matched against balanceOf: ${checked} of ${checked}`);
  console.log(`  must-fail runs that failed:         3 of 3 (late replay exit 2, self-check exit 3, bad exclusions exit 2)`);
  console.log(`  round 8 T15 cases passed:           ${t15.length} of 9`);
  assert(t15.length === 9, "every T15 case must have run");
  console.log(`  fixture written:                    ${fixturePath}`);
  assert(counts.transfers - 1 >= 50, "needed at least 50 transfers");
  assert(unique >= 20, "needed at least 20 addresses");
  assert(proofs.holderCount >= 20, "needed at least 20 holders in the fixture");
}

main()
  .then(() => (process.exitCode = 0))
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => {
    // Round 8 T13: wait for anvil to be gone, then exit, so nothing outlives the proof.
    const node = anvil;
    if (!node || node.exitCode !== null || node.signalCode !== null) process.exit(process.exitCode ?? 0);
    const timer = setTimeout(() => node.kill("SIGKILL"), 3_000);
    node.once("exit", () => {
      clearTimeout(timer);
      process.exit(process.exitCode ?? 0);
    });
    node.kill();
  });
