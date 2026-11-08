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
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createPublicClient, createWalletClient, getAddress, http, keccak256, parseAbi, toHex, type Address, type Hex } from "viem";
import { foundry } from "viem/chains";
import { DEAD, KAIRO_V3_POOL, ZERO } from "../src/lib.js";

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

const artifact = JSON.parse(readFileSync(join(contractsRoot, "out/MockERC20.sol/MockERC20.json"), "utf8"));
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
  return spawnSync("npx", ["tsx", "src/snapshot.ts", ...args], {
    cwd: toolRoot,
    env: { ...process.env, ARC_RPC_URL: rpc },
    encoding: "utf8",
  });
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

  copyFileSync(join(out, "proofs.json"), fixturePath);

  const unique = new Set<Address>([...population, ...destinations]).size;
  console.log("\nCOUNTED INSTANCES (measured from this run):");
  console.log(`  transfers sent before the snapshot: ${counts.transfers - 1}, plus 24 mints, 1 burn and 2 after the snapshot`);
  console.log(`  distinct addresses touched:         ${unique}`);
  console.log(`  awkward cases: to dead ${counts.toDead}, to pool ${counts.toPool}, self ${counts.selfTransfers}, zero value ${counts.zeroValue}, full balance ${counts.fullBalance}, burn ${counts.burns}`);
  console.log(`  holders in the tree:                ${proofs.holderCount}`);
  console.log(`  balances matched against balanceOf: ${checked} of ${checked}`);
  console.log(`  must-fail runs that failed:         3 of 3 (late replay exit 2, self-check exit 3, bad exclusions exit 2)`);
  console.log(`  fixture written:                    ${fixturePath}`);
  assert(counts.transfers - 1 >= 50, "needed at least 50 transfers");
  assert(unique >= 20, "needed at least 20 addresses");
  assert(proofs.holderCount >= 20, "needed at least 20 holders in the fixture");
}

main()
  .then(() => process.exitCode = 0)
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => anvil?.kill());
