/**
 * Proves both measurement scripts' mechanics on a local anvil, with no mainnet and no key. Nothing about Arc is
 * learned here. It exists so the first real run is not also the first run.
 *   Prerequisite: `forge build` in contracts-migrate.
 */
import { withAnnouncedFee } from "./announced-fee.js";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createPublicClient, createWalletClient, encodeFunctionData, getAddress, http, parseAbi, type Abi, type Address, type Hex } from "viem";
import { foundry } from "viem/chains";
import { stopChild, TSX_NODE } from "./children.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const out = resolve(root, "../../contracts-migrate/out");
const artifact = (file: string, name: string) => JSON.parse(readFileSync(join(out, file, `${name}.json`), "utf8"));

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

let anvil: ChildProcess | undefined;

async function main() {
  const port = await freePort();
  anvil = spawn("anvil", ["--port", String(port), "--auto-impersonate", "--silent"], { stdio: "ignore" });
  const rpc = `http://127.0.0.1:${port}`;
  const client = createPublicClient({ chain: foundry, transport: http(rpc) });
  const wallet = createWalletClient({ chain: foundry, transport: http(rpc) });
  for (let i = 0; ; i++) {
    try {
      await client.getChainId();
      break;
    } catch (error) {
      if (i > 50) throw error;
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  const me = getAddress("0x00000000000000000000000000000000000000a1");
  const nftHolder = getAddress("0x00000000000000000000000000000000000000b2");
  await client.request({ method: "anvil_setBalance" as never, params: [me, "0x56BC75E2D63100000"] as never });

  const deploy = async (file: string, name: string, args: unknown[]) => {
    const a = artifact(file, name);
    const hash = await wallet.deployContract({ account: me, abi: a.abi as Abi, bytecode: a.bytecode.object as Hex, args: args as never, chain: foundry });
    return (await client.waitForTransactionReceipt({ hash })).contractAddress!;
  };
  const send = async (to: Address, abi: Abi, functionName: string, args: unknown[]) => {
    const hash = await wallet.sendTransaction({ account: me, to, data: encodeFunctionData({ abi, functionName, args } as never), chain: foundry });
    const receipt = await client.waitForTransactionReceipt({ hash });
    assert(receipt.status === "success", `${functionName} reverted`);
  };

  const tokenAbi = artifact("MockERC20.sol", "MockERC20").abi as Abi;
  const poolAbi = artifact("MockV3Pool.sol", "MockV3Pool").abi as Abi;
  const npmAbi = artifact("MockV3Pool.sol", "MockPositionManager").abi as Abi;
  // Force token0 < token1 by sorting: the mock token with the 1% fee is the migrating token.
  let kairo = await deploy("MockERC20.sol", "MockERC20", [18, 100n]);
  let quote = await deploy("MockERC20.sol", "MockERC20", [6, 0n]);
  while (BigInt(kairo) > BigInt(quote)) {
    kairo = await deploy("MockERC20.sol", "MockERC20", [18, 100n]);
  }
  const factory = getAddress("0x00000000000000000000000000000000000000f0");
  const pool = await deploy("MockV3Pool.sol", "MockV3Pool", [factory, kairo, quote, 10000, 200]);
  const npm = await deploy("MockV3Pool.sol", "MockPositionManager", []);

  await send(pool, poolAbi, "initialize", [79228162514264337593543950336n, -1000]);
  const maxUsable = Math.floor(887272 / 200) * 200;
  await send(npm, npmAbi, "mintThrough", [pool, 1n, nftHolder, -1000, maxUsable, 5n * 10n ** 18n]);
  await send(kairo, tokenAbi, "mint", [me, 1000n * 10n ** 18n]);
  await send(kairo, tokenAbi, "approve", [pool, 2n ** 256n - 1n]);
  for (let i = 0; i < 5; i++) await send(pool, poolAbi, "sell", [(BigInt(i) + 1n) * 10n ** 18n]);

  const run = (script: string, args: string[], env: Record<string, string | undefined>) =>
    spawnSync(process.execPath, [...TSX_NODE, `src/${script}.ts`, ...withAnnouncedFee(script, args)], { cwd: root, env: { ...process.env, ...env }, encoding: "utf8" });

  // ---- G2 with the factory recognised as the shared one, and not
  const g2Args = ["--pool", pool, "--token", kairo, "--chunk", "3"];
  // Tolly's factory has no address on record, so the only checkable claim is whether factory() is the shared one.
  const shared = run("g2-pool-check", [...g2Args, "--uniswap-factory", factory], { ARC_RPC_URL: rpc });
  console.log(shared.stdout);
  assert(shared.status === 0, `g2 exited ${shared.status}`);
  assert(/REFUTED\s+factory\(\) is Tolly's/.test(shared.stdout), "a shared factory must refute the assumption");
  assert(/CONFIRMED\s+position is single-sided/.test(shared.stdout), "this mock's position has the PRD shape");
  assert(/CONFIRMED\s+sells pay 1%/.test(shared.stdout), "this mock burns inside the sell");
  assert(/NOT DETERMINABLE\s+LP is held by FeeLocker/.test(shared.stdout), "the mock has no launcher links to close");
  assert(shared.stdout.includes(`ownerOf at block`) && shared.stdout.includes(getAddress(nftHolder)), "LP owner was not resolved through the position manager");
  assert(!shared.stdout.includes(rpc), "the RPC URL reached the output");

  const other = run("g2-pool-check", g2Args, { ARC_RPC_URL: rpc });
  assert(other.status === 0, `bare g2 exited ${other.status}`);
  assert(/NOT DETERMINABLE\s+factory\(\) is Tolly's/.test(other.stdout), "an unknown factory is not determinable");

  const short = run("g1-block-timing", ["--blocks", "10"], { ARC_RPC_URL: rpc });
  assert(short.status === 1, "fewer than 2000 blocks must be refused");
  await client.request({ method: "anvil_mine" as never, params: ["0x7D0", "0x0"] as never }); // 2000 blocks, interval 0
  await client.request({ method: "anvil_mine" as never, params: ["0x64", "0x2"] as never }); // 100 blocks, interval 2
  const g1 = run("g1-block-timing", [], { ARC_RPC_URL: rpc });
  process.stdout.write(g1.stdout + g1.stderr);
  assert(g1.status === 0, `g1 exited ${g1.status}`);
  // Anvil's clock keeps following the wall clock while it mines, so a few of the "interval 0" blocks land one
  // second apart. They are still accounted for: 0-second + 1-second intervals must be exactly 1900.
  const zero = Number(/same timestamp as prev:\s+(\d+) of 2000/.exec(g1.stdout)?.[1] ?? -1);
  const one = Number(/\n  1: (\d+), /.exec(g1.stdout)?.[1] ?? 0);
  assert(zero > 1800 && zero + one === 1900, `expected 1900 near-zero intervals of 2000, got ${zero} + ${one}`);
  // The same clock can stretch one 2-second interval to 3 (M1.8 saw 99 + 1 once, on a loaded machine): all 100 must still be there.
  const two = Number(/\n  2: (\d+), /.exec(g1.stdout)?.[1] ?? 0);
  const three = Number(/\n  3: (\d+), /.exec(g1.stdout)?.[1] ?? 0);
  assert(two >= 99 && three <= 1 && two + three === 100, `expected 100 intervals of 2 seconds (at most one stretched to 3), got ${two} + ${three}`);

  // ---- with no URL both exit 1 and say that nothing was measured (M1.10, R9-18: a measurement that never ran isn't a pass)
  for (const script of ["g1-block-timing", "g2-pool-check"]) {
    const skipped = run(script, [], { ARC_RPC_URL: undefined });
    assert(skipped.status === 1 && (skipped.stdout + skipped.stderr).includes("NOT RUN. ARC_RPC_URL is not set"), `${script} should exit 1 without ARC_RPC_URL, got ${skipped.status}`);
  }

  // ---- a dead endpoint fails loudly and does not print its URL
  const dead = run("g1-block-timing", [], { ARC_RPC_URL: "http://127.0.0.1:1/SECRETKEY" });
  assert(dead.status === 1 && !(dead.stdout + dead.stderr).includes("SECRETKEY"), "a failing endpoint leaked its URL or passed");

  console.log("\nPROOF PASSED: G2 confirm, not-determinable and refute paths; G1 counts on a known population; exit 1 with no URL; no URL leak.");
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await stopChild(anvil);
    process.exit(process.exitCode ?? 0);
  });
