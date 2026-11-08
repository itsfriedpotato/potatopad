/**
 * The fork both AA proofs share: arc-anvil on Arc at the M1.1 pin, so Arc's real USDC runs, with the Portal 9 line from the pinned
 * bytecode, real KAIRO and its real pool, and real Safes from Arc's own singletons and factory. Everything is sent to the local fork,
 * by impersonation, so no key exists. ARC_RPC_URL only serves reads to it, through the read-only relay.
 * Prerequisite: `forge build` in contracts-migrate, and arc-anvil at ~/.arc-foundry/v0.8.0-2/bin (or ARC_ANVIL).
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { concatHex, createPublicClient, encodeAbiParameters, encodeDeployData, encodeFunctionData, getAddress, http, keccak256, parseAbi, parseAbiParameters, parseEventLogs, type Abi, type Address, type Hex, type PublicClient, type TransactionReceipt } from "viem";
import { execThroughSafe } from "../src/fork-sim.js";
import { freePort, scrubbedEnv } from "../src/rpc-relay.js";
import { plainCall, SAFE_ABI, type SafeCall } from "../src/safe-tx.js";
import { startRelayProcess } from "./relay-process.js";
import { deployPortal9Line, PORTAL, TEAM, USDC, type SendTx } from "./portal9-line.js";

const here = dirname(fileURLToPath(import.meta.url));
export const root = resolve(here, "..");
const contracts = resolve(root, "../../contracts-migrate");
const artifact = (file: string, name: string) => JSON.parse(readFileSync(join(contracts, "out", file, `${name}.json`), "utf8"));
export const MIG = artifact("ArgusMigration.sol", "ArgusMigration");

export const PIN = 29_194_401n;
export const KAIRO = getAddress("0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA");
export const KAIRO_POOL = getAddress("0xe59c7FaDA87C866cfFC9261c4E7Cb19848f0F3Db");
export const ROUTER = getAddress("0x53BF6B0684Ec7eF91e1387Da3D1a1769bC5A6F77");
export const HOLDER = getAddress("0x34Ba6e273D8B41D02920864f0AEf0F5EB9f9474E"); // a real holder at the pin, from the W6 review
export const WHALE = getAddress("0x00000000Cf1cD5867BE5D90B99A6EBd683BC031c"); // a real holder of over 13M at the pin, from prove:sell-floor
export const USDC_FUNDER = getAddress("0x000000000000000000000000000000000000f00d");
export const DEPLOYER = getAddress("0x000000000000000000000000000000000000de91");
export const SIGNER_A = getAddress("0x00000000000000000000000000000000000051e1");
export const SIGNER_B = getAddress("0x00000000000000000000000000000000000051e2");
export const STRANGER = getAddress("0x00000000000000000000000000000000000bad01");
export const FEE_WALLET = getAddress("0x00000000000000000000000000000000000fee01");
const SAFE_FACTORY = getAddress("0xa6B71E26C5e0845f74c812102Ca7114b6a896AB2");
export const SAFE_L2_141 = getAddress("0x29fcB43b46531BcA003ddC8FCB67FFE91900C762");
export const SAFE_L2_130 = getAddress("0x3E5c63644E683549055b9Be8653de26E0B4CD36E");
export const SAFE_L2_150 = getAddress("0xEdd160fEBBD92E350D4D398fb636302fccd67C7e");
export const DEPOSIT_WINDOW = 86_400n; // the least ruling V3 allows
const ZERO = "0x0000000000000000000000000000000000000000" as Address;
export const ERC20 = parseAbi(["function approve(address,uint256) returns (bool)", "function allowance(address,address) view returns (uint256)", "function balanceOf(address) view returns (uint256)", "function transfer(address,uint256) returns (bool)"]);
const SAFE_SETUP = parseAbi(["function setup(address[] owners, uint256 threshold, address to, bytes data, address fallbackHandler, address paymentToken, uint256 payment, address paymentReceiver)"]);
const FACTORY = parseAbi(["function createProxyWithNonce(address singleton, bytes initializer, uint256 saltNonce) returns (address)", "event ProxyCreation(address proxy, address singleton)"]);
export const ROUTER_ABI = parseAbi(["function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96)) payable returns (uint256)"]);

export function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`PROOF FAILED: ${message}`);
}

let node: ChildProcess | undefined;
let relay: Awaited<ReturnType<typeof startRelayProcess>> | undefined;
export const stopRig = () => {
  node?.kill();
  relay?.stop();
};

export async function startRig() {
  const upstream = process.env.ARC_RPC_URL;
  if (!upstream) throw new Error("ARC_RPC_URL is not set, so nothing was proven");
  const binary = process.env.ARC_ANVIL ?? join(homedir(), ".arc-foundry/v0.8.0-2/bin/arc-anvil");
  if (!existsSync(binary)) throw new Error(`arc-anvil not found at ${binary}. Plain anvil can't run Arc's USDC precompile, so this proof needs it`);
  const port = await freePort();
  console.log(`arc-anvil on 127.0.0.1:${port}, fork of Arc at block ${PIN}`);
  relay = await startRelayProcess(upstream);
  node = spawn(binary, ["--fork-url", relay.url, "--fork-block-number", PIN.toString(), "--port", String(port), "--host", "127.0.0.1", "--auto-impersonate", "--silent", "--retries", "20", "--timeout", "60000", "--no-storage-caching"], { stdio: "ignore", env: scrubbedEnv() });
  const rpcUrl = `http://127.0.0.1:${port}`;
  const client = createPublicClient({ transport: http(rpcUrl, { timeout: 300_000, retryCount: 0 }) }) as PublicClient;
  for (let i = 0; ; i++) {
    try {
      await client.getBlockNumber();
      break;
    } catch (error) {
      if (i > 300) throw error;
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  assert((await client.getChainId()) === 5042, "not Arc");
  const raw = (method: string, params: unknown[]) => client.request({ method: method as never, params: params as never }) as Promise<unknown>;
  const send = async (from: Address, to: Address | null, data: Hex) => {
    const hash = (await raw("eth_sendTransaction", [{ from, ...(to ? { to } : {}), data, gas: "0x1BA8140" }])) as Hex;
    return client.waitForTransactionReceipt({ hash, timeout: 300_000 });
  };
  const tx: SendTx = async (from, to, data, what) => {
    const receipt = await send(from, to, data);
    assert(receipt.status === "success", `${what} reverted`);
    return receipt;
  };
  const balance = (token: Address, who: Address) => client.readContract({ address: token, abi: ERC20, functionName: "balanceOf", args: [who] });
  // The tools check that their head is fresh, and the pin is older than that. So the fork's clock starts at now.
  await raw("evm_setNextBlockTimestamp", [Math.floor(Date.now() / 1000)]);
  await raw("evm_mine", []);
  for (const a of [DEPLOYER, SIGNER_A, SIGNER_B, STRANGER, HOLDER, WHALE]) await raw("anvil_setBalance", [a, "0x3635C9ADC5DEA00000"]);
  await raw("anvil_setBalance", [USDC_FUNDER, `0x${(5_000_000n * 10n ** 18n).toString(16)}`]);

  let saltNonce = 0n;
  const newSafe = async (singleton: Address = SAFE_L2_141, owners: Address[] = [SIGNER_A, SIGNER_B], threshold = 2n) => {
    const initializer = encodeFunctionData({ abi: SAFE_SETUP, functionName: "setup", args: [owners, threshold, ZERO, "0x", ZERO, ZERO, 0n, ZERO] });
    const r = await tx(SIGNER_A, SAFE_FACTORY, encodeFunctionData({ abi: FACTORY, functionName: "createProxyWithNonce", args: [singleton, initializer, saltNonce++] }), "create a Safe");
    const [created] = parseEventLogs({ abi: FACTORY, eventName: "ProxyCreation", logs: r.logs });
    return getAddress(created.args.proxy);
  };
  /** Through the Safe's real execTransaction, with its owners' approvals. Returns the receipt even if it reverted. */
  const safeCall = async (safe: Address, call: SafeCall) => (await execThroughSafe(raw, client, safe, call)).receipt;
  const safeExec = async (safe: Address, to: Address, data: Hex, what: string) => {
    const r = await safeCall(safe, plainCall(to, data, 0));
    assert(r.status === "success", `${what} reverted through the Safe`);
    return r;
  };
  const fundUsdc = (to: Address, amount: bigint) => tx(USDC_FUNDER, USDC, encodeFunctionData({ abi: ERC20, functionName: "transfer", args: [to, amount] }), "fund USDC");

  const firstSafe = await newSafe();
  // The line's admin calls are sent from this Safe by impersonation, so it needs gas. On Arc gas is USDC, so that's taken back after.
  await raw("anvil_setBalance", [firstSafe, "0x3635C9ADC5DEA00000"]);
  const line = await deployPortal9Line({ tx, deployer: DEPLOYER, lineSafe: firstSafe });
  await raw("anvil_setBalance", [firstSafe, "0x0"]);
  const { portal, hookFactory, lineControl } = line;
  console.log(`  the Portal 9 line from the pinned bytecode, on Arc's real PoolManager and USDC: Portal ${portal}, its admin Safe ${firstSafe}`);

  /** Y7: chain 5042 needs the Portal's admin Safe to be the owner. For a proof with more Safes, rewrite LineControl's immutable. */
  const setLineSafe = async (safe: Address) => {
    const code = (await client.getCode({ address: lineControl }))!;
    const from = (await client.readContract({ address: lineControl, abi: parseAbi(["function safe() view returns (address)"]), functionName: "safe" })).slice(2).toLowerCase();
    assert(code.toLowerCase().includes(from), "LineControl's safe isn't in its code");
    await raw("anvil_setCode", [lineControl, code.toLowerCase().replaceAll(from, safe.slice(2).toLowerCase())]);
  };

  /** Writes a KAIRO balance into the fork, as forge's `deal` does. The point is its size: real holders can't all be made to deposit. */
  const dealKairo = async (who: Address, amount: bigint) => {
    for (let i = 0n; i < 16n; i++) {
      const slot = keccak256(encodeAbiParameters(parseAbiParameters("address,uint256"), [who, i]));
      await raw("anvil_setStorageAt", [KAIRO, slot, `0x${amount.toString(16).padStart(64, "0")}`]);
      if ((await balance(KAIRO, who)) === amount) return;
      await raw("anvil_setStorageAt", [KAIRO, slot, `0x${"0".repeat(64)}`]);
    }
    throw new Error("KAIRO's balance slot wasn't found");
  };

  /** A real migration owned by `safe`, with a real holder's KAIRO deposited through the real path, still inside its window. */
  const newOpenMigration = async (safe: Address, depositShare = 8n, holder: Address = HOLDER) => {
    const deployed = await tx(DEPLOYER, null, encodeDeployData({ abi: MIG.abi, bytecode: MIG.bytecode.object, args: [KAIRO, USDC, KAIRO_POOL, portal, safe, DEPOSIT_WINDOW, 90n * 86400n, 2500, 30n * 86400n] }), "deploy the migration");
    const mig = getAddress(deployed.contractAddress!);
    const M = MIG.abi as Abi;
    const mcall = (name: string, args: unknown[]) => encodeFunctionData({ abi: M, functionName: name, args } as never);
    const held = await balance(KAIRO, holder);
    const deposit = held / depositShare;
    const leaf = keccak256(keccak256(encodeAbiParameters(parseAbiParameters("address,uint256"), [holder, held])));
    await safeExec(safe, mig, mcall("openDeposits", [leaf, PIN, "proof"]), "openDeposits");
    await tx(holder, KAIRO, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [mig, deposit] }), "approve KAIRO");
    await tx(holder, mig, mcall("deposit", [deposit, held, []]), "deposit");
    return { mig, deployTx: deployed.transactionHash, deposit };
  };
  const passWindow = async () => {
    await raw("evm_increaseTime", [Number(DEPOSIT_WINDOW) + 1]);
    await raw("evm_mine", []);
  };
  const whaleSells = async (amount: bigint) => {
    await tx(WHALE, KAIRO, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [ROUTER, amount] }), "approve the router");
    return tx(WHALE, ROUTER, encodeFunctionData({ abi: ROUTER_ABI, functionName: "exactInputSingle", args: [{ tokenIn: KAIRO, tokenOut: USDC, fee: 10000, recipient: WHALE, amountIn: amount, amountOutMinimum: 0n, sqrtPriceLimitX96: 0n }] }), "the whale's sale");
  };
  /** Runs a tool against this fork as if it were Arc. Fails the proof if the upstream URL reaches its output. */
  const tool = (script: string, args: string[]) => {
    const r = spawnSync("npx", ["tsx", `src/${script}.ts`, ...args], { cwd: root, env: { ...process.env, ARC_RPC_URL: rpcUrl }, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    assert(!(r.stdout + r.stderr).includes(upstream), "the upstream URL reached the output");
    return r;
  };
  const deployMigrationData = (safe: Address) => encodeDeployData({ abi: MIG.abi, bytecode: MIG.bytecode.object, args: [KAIRO, USDC, KAIRO_POOL, portal, safe, DEPOSIT_WINDOW, 90n * 86400n, 2500, 30n * 86400n] });
  const openDepositsData = () => encodeFunctionData({ abi: MIG.abi as Abi, functionName: "openDeposits", args: [keccak256("0x01"), PIN, "proof"] } as never);
  return { DEPLOYER_ADDRESS: DEPLOYER, deployMigrationData, openDepositsData, client, raw, tx, send, balance, newSafe, safeCall, safeExec, fundUsdc, line, portal, hookFactory, lineControl, firstSafe, setLineSafe, newOpenMigration, passWindow, whaleSells, dealKairo, tool, TEAM, rpcUrl };
}

export type Rig = Awaited<ReturnType<typeof startRig>>;

/** Salts for a launch by `launcher`, mined the way the Portal's hook needs. `wantQuoteFirst` picks the pool's orientation. */
export async function mineLaunch(r: Rig, launcher: Address, a: { name: string; symbol: string; sellTax?: number; buyTax?: number; alloc?: readonly [number, number, number, number]; wantQuoteFirst?: boolean; skip?: ReadonlySet<string> }) {
  const buyTax = a.buyTax ?? 100;
  const sellTax = a.sellTax ?? 100;
  const alloc = a.alloc ?? ([10_000, 0, 0, 0] as const);
  let tokenSalt: Hex = "0x";
  let token: Address = ZERO;
  for (let i = 0n; ; i++) {
    tokenSalt = keccak256(encodeAbiParameters(parseAbiParameters("string,uint256,address"), [a.symbol, i, launcher]));
    token = await r.client.readContract({ address: r.portal, abi: PORTAL, functionName: "predictToken", args: [launcher, tokenSalt, a.name, a.symbol] });
    const quoteFirst = BigInt(USDC) < BigInt(token);
    if ((a.wantQuoteFirst === undefined || a.wantQuoteFirst === quoteFirst) && !a.skip?.has(token)) break;
  }
  const partsSalt = keccak256(encodeAbiParameters(parseAbiParameters("string,string,address"), ["parts", `${a.symbol}${tokenSalt}`, launcher]));
  const [terms, seed] = await r.client.readContract({ address: r.portal, abi: PORTAL, functionName: "previewTerms", args: [USDC, buyTax, sellTax, alloc] });
  const initHash = await r.client.readContract({ address: r.portal, abi: PORTAL, functionName: "hookInitCodeHash", args: [launcher, partsSalt, USDC, buyTax, sellTax] });
  let hookSalt: Hex = "0x";
  for (let i = 0n; ; i++) {
    hookSalt = `0x${i.toString(16).padStart(64, "0")}`;
    if (BigInt(keccak256(concatHex(["0xff", r.hookFactory, hookSalt, initHash]))) % 16384n === 0x28ecn) break;
  }
  return { token, tokenSalt, partsSalt, hookSalt, terms, seed, alloc, buyTax, sellTax };
}

export { SAFE_ABI, plainCall };
