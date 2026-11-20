/**
 * The fork the rig proofs share: arc-anvil on Arc at LIVE_BLOCK, so Arc's real USDC runs, with the LIVE Portal 9 line at its real
 * address, real KAIRO and its real pool, and the REAL owner Safe (PRD v1.9 DD2: on chain 5042 the tools refuse any other Portal or
 * Safe). The real Safe executes through its own execTransaction, its real owners approving by impersonation: no key exists, and its
 * owners and threshold are not changed. Strangers' Safes come from Arc's own singletons and factory. Everything is sent to the local
 * fork. ARC_RPC_URL only serves reads to it, through the read-only relay.
 *
 * The real Safe holds 30 USDC of protocol money at LIVE_BLOCK. The rig zeroes it on the fork, so each proof's exact-amount checks see
 * only the proof's money (the live rehearsal, scripts/rehearse-live.ts, keeps it and states it instead).
 *
 * DD3: every Safe-transaction tool needs --plan with allowedModules. `tool()` adds `--plan <the rig's plan file>`, which states the
 * real Safe's live modules, read at the fork block, unless the call passes its own --plan or { noPlan: true }; it prints that it did.
 * Prerequisite: `forge build` in contracts-migrate, and arc-anvil at ~/.arc-foundry/v0.8.0-2/bin (or ARC_ANVIL).
 */
import { withFeeBps } from "./fee-flag.js";
import { step9Args, stubCheckpointAtSale } from "./checkpoint-stub.js";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { concatHex, encodeAbiParameters, encodeDeployData, encodeFunctionData, getAddress, keccak256, parseAbi, parseAbiParameters, parseEventLogs, type Abi, type Address, type Hex, type PublicClient, type TransactionReceipt } from "viem";
import { mineLaunchSalts, type SaltReads } from "../src/build-launch-lib.js";
import { assertWithinGasCap, execThroughSafe, FORK_TX_GAS, measureThroughSafe } from "../src/fork-sim.js";
import { readModules } from "../src/safe-modules.js";
import { plainCall, SAFE_ABI, safeTxGasFromMeasured, type SafeCall } from "../src/safe-tx.js";
import { exitAfterStopping, startArcFork, stopArcFork } from "./arc-fork-node.js";
import { TSX_NODE } from "./children.js";
import { LIVE_BLOCK, LIVE_SAFE, livePortal9Line, PORTAL, TEAM, USDC, type SendTx } from "./portal9-line.js";

const here = dirname(fileURLToPath(import.meta.url));
export const root = resolve(here, "..");
const contracts = resolve(root, "../../contracts-migrate");
const artifact = (file: string, name: string) => JSON.parse(readFileSync(join(contracts, "out", file, `${name}.json`), "utf8"));
export const MIG = artifact("ArgusMigration.sol", "ArgusMigration");

/** The fork block. Was the M1.1 pin (29,194,401), before Portal 9 existed on Arc; now the live line's block (M1.8, DD2). */
export const PIN = LIVE_BLOCK;
export const KAIRO = getAddress("0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA");
export const KAIRO_POOL = getAddress("0xe59c7FaDA87C866cfFC9261c4E7Cb19848f0F3Db");
export const ROUTER = getAddress("0x53BF6B0684Ec7eF91e1387Da3D1a1769bC5A6F77");
export const HOLDER = getAddress("0x34Ba6e273D8B41D02920864f0AEf0F5EB9f9474E"); // a real holder, from the W6 review
export const WHALE = getAddress("0x00000000Cf1cD5867BE5D90B99A6EBd683BC031c"); // a real holder of over 13M, from prove:sell-floor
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
export const DEPOSIT_WINDOW = 1_209_600n; // R10-21: the Arc pin (14 days), the only deposit window the tools accept on chain 5042
const ZERO = "0x0000000000000000000000000000000000000000" as Address;
export const ERC20 = parseAbi(["function approve(address,uint256) returns (bool)", "function allowance(address,address) view returns (uint256)", "function balanceOf(address) view returns (uint256)", "function transfer(address,uint256) returns (bool)"]);
const SAFE_SETUP = parseAbi(["function setup(address[] owners, uint256 threshold, address to, bytes data, address fallbackHandler, address paymentToken, uint256 payment, address paymentReceiver)"]);
const FACTORY = parseAbi(["function createProxyWithNonce(address singleton, bytes initializer, uint256 saltNonce) returns (address)", "event ProxyCreation(address proxy, address singleton)"]);
export const ROUTER_ABI = parseAbi(["function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96)) payable returns (uint256)"]);

export function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`PROOF FAILED: ${message}`);
}

/** Stops arc-anvil and the relay, and resolves once both have exited (round 8 T13). */
export const stopRig = stopArcFork;
/** Every rig proof ends here, pass or fail: both children gone, then exit with the code set so far. */
export const endRig = exitAfterStopping;

export async function startRig() {
  const upstream = process.env.ARC_RPC_URL;
  if (!upstream) throw new Error("ARC_RPC_URL is not set, so nothing was proven");
  const { rpcUrl, client } = await startArcFork(upstream, PIN);
  assert((await client.getChainId()) === 5042, "not Arc");
  const raw = (method: string, params: unknown[]) => client.request({ method: method as never, params: params as never }) as Promise<unknown>;
  const send = async (from: Address, to: Address | null, data: Hex) => {
    // R9-19: Arc's per-transaction cap, as fork-sim sends.
    const hash = (await raw("eth_sendTransaction", [{ from, ...(to ? { to } : {}), data, gas: FORK_TX_GAS }])) as Hex;
    const receipt = await client.waitForTransactionReceipt({ hash, timeout: 900_000 });
    assertWithinGasCap(receipt);
    return receipt;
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
  /** R9-09: the safeTxGas build-launch would set for `call`: 1.2x what it uses through the Safe here, measured on a snapshot and undone. */
  const safeTxGasFor = async (safe: Address, call: SafeCall) => {
    const m = await measureThroughSafe(raw, client, safe, call);
    assert(m.outcome === "success", `measuring safeTxGas: the call didn't succeed through the Safe (${m.outcome}, gas ${m.gasUsed})`);
    return { safeTxGas: safeTxGasFromMeasured(m.gasUsed), gasUsed: m.gasUsed };
  };
  const safeExec = async (safe: Address, to: Address, data: Hex, what: string) => {
    const r = await safeCall(safe, plainCall(to, data, 0));
    assert(r.status === "success", `${what} reverted through the Safe`);
    return r;
  };
  const fundUsdc = (to: Address, amount: bigint) => tx(USDC_FUNDER, USDC, encodeFunctionData({ abi: ERC20, functionName: "transfer", args: [to, amount] }), "fund USDC");

  const line = await livePortal9Line({ read: (address, abi, functionName) => client.readContract({ address, abi, functionName } as never) });
  const { portal, hookFactory, lineControl } = line;
  const firstSafe = LIVE_SAFE;
  // Arc's native coin is USDC: zero the real Safe's 30 USDC on the fork so each proof's exact checks see only its own money.
  await raw("anvil_setBalance", [firstSafe, "0x0"]);
  const allowedModules = await readModules(client, firstSafe);
  const planDir = mkdtempSync(join(tmpdir(), "rig-plan-"));
  const planFile = join(planDir, "plan.json");
  // HH1: every plan states feeBps; the rig's is the 2.5% example, paid to the test fee wallet. Proofs of 0 and 500 pass their own --plan.
  writeFileSync(planFile, JSON.stringify({ allowedModules, feeBps: 250, feeWallet: FEE_WALLET }));
  console.log(`  the LIVE Portal 9 line ${portal} on Arc's real PoolManager and USDC, block ${PIN}; the REAL owner Safe ${firstSafe} (its 30 USDC zeroed on this fork); its modules ${allowedModules.join(", ") || "none"}, stated in the rig's plan file`);

  /** Rewrites LineControl's `safe` immutable on the fork. Only for refusal cases: the tools refuse any line Safe but the pin (DD2). */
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
  /** Runs a tool against this fork as if it were Arc. Fails the proof if the upstream URL reaches its output. Adds the rig's --plan (DD3) where it's due. */
  const SAFE_TX_TOOLS = new Set(["open-check", "bundle-sell", "plan-step10", "sell-floor"]);
  const tool = (script: string, args: string[], o: { noPlan?: boolean; noAnnounce?: boolean } = {}) => {
    // R9-18: the tools refuse a head over 60 s old. A proof's last block may be older than that, so a fresh empty one is mined first.
    mineNow(rpcUrl);
    const needsPlan = SAFE_TX_TOOLS.has(script) && !args.includes("--plan") && !args.includes("--preflight") && !args.includes("--rehearsal") && !o.noPlan;
    const planned = needsPlan ? [...args, "--plan", planFile] : args;
    // Tools audit round 1, M-2: the announced fee, as the plan in use states it, unless the case is about leaving it out.
    const full = o.noAnnounce ? planned : withFeeBps(script, planned);
    // HH3: step 9 needs the sale-block checkpoint; these proofs aren't about it, so a stub root is written on the fork (checkpoint-stub.ts).
    const step9 = script === "plan-step10" ? step9Args(full) : null;
    if (step9) stubCheckpointAtSale(rpcUrl, step9.migration, step9.saleTx);
    const r = spawnSync(process.execPath, [...TSX_NODE, `src/${script}.ts`, ...full], { cwd: root, env: { ...process.env, ARC_RPC_URL: rpcUrl }, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    assert(!(r.stdout + r.stderr).includes(upstream), "the upstream URL reached the output");
    return r;
  };
  const deployMigrationData = (safe: Address) => encodeDeployData({ abi: MIG.abi, bytecode: MIG.bytecode.object, args: [KAIRO, USDC, KAIRO_POOL, portal, safe, DEPOSIT_WINDOW, 90n * 86400n, 2500, 30n * 86400n] });
  const openDepositsData = () => encodeFunctionData({ abi: MIG.abi as Abi, functionName: "openDeposits", args: [keccak256("0x01"), PIN, "proof"] } as never);
  /** Points the real Safe's proxy at another singleton on the fork (same storage layout, same owners); returns the restore. For version cases only. */
  const SINGLETON_SLOT = `0x${"0".repeat(64)}` as Hex;
  const setSafeSingleton = async (singleton: Address) => {
    const before = (await client.getStorageAt({ address: firstSafe, slot: SINGLETON_SLOT }))!;
    await raw("anvil_setStorageAt", [firstSafe, SINGLETON_SLOT, `0x${singleton.slice(2).toLowerCase().padStart(64, "0")}`]);
    return async () => void (await raw("anvil_setStorageAt", [firstSafe, SINGLETON_SLOT, before]));
  };
  return { DEPLOYER_ADDRESS: DEPLOYER, allowedModules, planFile, setSafeSingleton, deployMigrationData, openDepositsData, client, raw, tx, send, balance, newSafe, safeCall, safeExec, safeTxGasFor, fundUsdc, line, portal, hookFactory, lineControl, firstSafe, setLineSafe, newOpenMigration, passWindow, whaleSells, dealKairo, tool, TEAM, rpcUrl };
}

export type Rig = Awaited<ReturnType<typeof startRig>>;

/**
 * Mines one empty block on the LOCAL fork, synchronously, so a tool run next sees a head as fresh as Arc's (R9-18: 60 s). It's a child
 * process because the tools run through spawnSync, which a pending RPC call can't interleave with. Loopback only: nothing here can reach
 * ARC_RPC_URL.
 */
export function mineNow(rpcUrl: string): void {
  const host = new URL(rpcUrl).hostname;
  if (host !== "127.0.0.1" && host !== "localhost") throw new Error("mineNow: a loopback fork only");
  // The fork's clock doesn't follow the wall clock by itself (measured: a head 93 s old after evm_mine), so the block is stamped
  // max(head + 1, now): never backwards, past a warp.
  const script = `const u = ${JSON.stringify(rpcUrl)}; const call = (method, params) => fetch(u, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }).then((r) => r.json()).then((j) => { if (j.error) throw new Error(JSON.stringify(j.error)); return j.result; });
(async () => { const head = await call("eth_getBlockByNumber", ["latest", false]); const t = Math.max(Number(BigInt(head.timestamp)) + 1, Math.floor(Date.now() / 1000)); await call("evm_setNextBlockTimestamp", [t]); await call("evm_mine", []); })().then(() => process.exit(0), (e) => { console.error(String(e)); process.exit(1); });`;
  const r = spawnSync(process.execPath, ["-e", script], { encoding: "utf8", env: {} });
  if (r.status !== 0) throw new Error(`mineNow: evm_mine on the fork failed: ${r.stderr.slice(0, 200)}`);
}

/**
 * Salts for a launch by `launcher`, mined by build-launch's own miner (src/build-launch-lib.ts), so the proofs, rehearse:live and
 * build-launch mine one way. `wantQuoteFirst` picks the pool's orientation; `skip` drops tokens a proof has already used.
 */
export async function mineLaunch(r: Rig, launcher: Address, a: { name: string; symbol: string; sellTax?: number; buyTax?: number; alloc?: readonly [number, number, number, number]; wantQuoteFirst?: boolean; skip?: ReadonlySet<string> }) {
  const buyTax = a.buyTax ?? 100;
  const sellTax = a.sellTax ?? 100;
  const alloc = a.alloc ?? ([10_000, 0, 0, 0] as const);
  const salts = await mineLaunchSalts(rigSaltReads(r.client, r.portal), { chainId: 5042, portal: r.portal, hookFactory: r.hookFactory, launcher, name: a.name, symbol: a.symbol, quote: USDC, buyTaxBps: buyTax, sellTaxBps: sellTax }, { wantQuoteFirst: a.wantQuoteFirst, skip: a.skip ? (t) => a.skip!.has(t) : undefined });
  const [terms, seed] = await r.client.readContract({ address: r.portal, abi: PORTAL, functionName: "previewTerms", args: [USDC, buyTax, sellTax, alloc] });
  return { token: salts.token, tokenSalt: salts.tokenSalt, partsSalt: salts.partsSalt, hookSalt: salts.hookSalt, terms, seed, alloc, buyTax, sellTax };
}

/** The Portal's predictions and the code check, at the fork's latest block. */
export function rigSaltReads(client: PublicClient, portal: Address): SaltReads {
  return {
    predictToken: (launcher, tokenSalt, name, symbol) => client.readContract({ address: portal, abi: PORTAL, functionName: "predictToken", args: [launcher, tokenSalt, name, symbol] }),
    predictEscrow: (launcher, partsSalt) => client.readContract({ address: portal, abi: PORTAL_PREDICT_ESCROW, functionName: "predictEscrow", args: [launcher, partsSalt] }),
    hookInitCodeHash: (launcher, partsSalt, quote, buy, sell) => client.readContract({ address: portal, abi: PORTAL, functionName: "hookInitCodeHash", args: [launcher, partsSalt, quote, buy, sell] }),
    hasCode: async (address) => {
      const code = await client.getCode({ address });
      return code !== undefined && code !== "0x";
    },
  };
}
const PORTAL_PREDICT_ESCROW = parseAbi(["function predictEscrow(address,bytes32) view returns (address)"]);

export { SAFE_ABI, plainCall };
