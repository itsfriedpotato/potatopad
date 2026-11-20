/**
 * A throwaway local fork of ARC_RPC_URL at the read block, and real Safe executions on it. Arc's USDC is a precompile that plain anvil
 * can't run, so this needs Circle's arc-anvil at ~/.arc-foundry/v0.8.0-2/bin, or ARC_ANVIL. The endpoint reaches the child only
 * through the read-only loopback relay, so its URL isn't in argv and nothing it could send writes upstream. Every send below goes to
 * the local fork.
 *
 * A Safe execution here is a real execTransaction, with the Safe's own signature check: its owners are impersonated, approveHash for
 * all but the last, and the last sends it. That's what the signers' signatures will do, including any guard on the Safe. No key exists.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import type { Server } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";
import { concatHex, createPublicClient, encodeFunctionData, getAddress, http, type Address, type Hex, type PublicClient, type TransactionReceipt } from "viem";
import { safeMessage } from "./lib.js";
import { freePort, scrubbedEnv, startRelay } from "./rpc-relay.js";
import { ARC_TX_GAS_CAP, SAFE_ABI, safeExecutionOutcome, type SafeCall } from "./safe-tx.js";

export class ForkFailed extends Error {}

let anvil: ChildProcess | undefined;
let relay: Server | undefined;
/**
 * Stops the child and the relay, and resolves once arc-anvil has really exited (SIGTERM, then SIGKILL after 3 s), so a caller that
 * awaits it before process.exit leaves no fork behind on its port. Calling it without awaiting still sends the signal, as before.
 * Safe to call twice.
 */
export const stopFork = (): Promise<void> => {
  const child = anvil;
  relay?.close();
  anvil = undefined;
  relay = undefined;
  if (!child || child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((done) => {
    const timer = setTimeout(() => child.kill("SIGKILL"), 3_000);
    child.once("exit", () => {
      clearTimeout(timer);
      done();
    });
    child.kill("SIGTERM");
  });
};
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.on(signal, () => void stopFork().then(() => process.exit(1)));
}
process.on("exit", () => anvil?.kill());

export interface Fork {
  client: PublicClient;
  rpc: (method: string, params: unknown[]) => Promise<unknown>;
  /** Saves state. Pass the result to `revert` to come back. */
  snapshot: () => Promise<Hex>;
  revert: (id: Hex) => Promise<void>;
}

export async function startFork(url: string, block: bigint, chainId: number): Promise<Fork> {
  const binary = process.env.ARC_ANVIL ?? join(homedir(), ".arc-foundry/v0.8.0-2/bin/arc-anvil");
  if (!existsSync(binary)) throw new Error(`arc-anvil not found at ${binary}. Plain anvil can't run Arc's USDC precompile, so nothing was simulated. Do not sign`);
  const port = await freePort();
  const started = await startRelay(url);
  relay = started.server;
  anvil = spawn(binary, ["--fork-url", started.url, "--fork-block-number", block.toString(), "--port", String(port), "--host", "127.0.0.1", "--silent", "--retries", "12", "--timeout", "60000", "--no-storage-caching"], { stdio: ["ignore", "ignore", "pipe"], env: scrubbedEnv() });
  // Its last words, if it dies: the relay's URL is loopback only, so nothing upstream is in them.
  let stderr = "";
  anvil.stderr?.on("data", (d: Buffer) => void (stderr = (stderr + d.toString()).slice(-600)));
  const spawnFailed = new Promise<never>((_, no) => {
    anvil!.once("error", (e) => no(new Error(`could not start arc-anvil: ${safeMessage(e)}`)));
    // A child that exits before it serves would otherwise be retried for a minute and reported as "fetch failed".
    anvil!.once("exit", (code, signal) => no(new ForkFailed(`arc-anvil exited ${code ?? signal} before it served${stderr ? `: ${stderr.trim().split("\n").slice(-2).join(" | ")}` : ""}`)));
  });
  spawnFailed.catch(() => undefined);
  const client = createPublicClient({ transport: http(`http://127.0.0.1:${port}`, { retryCount: 0, timeout: 300_000 }) }) as PublicClient;
  const up = (async () => {
    for (let i = 0; ; i++) {
      try {
        await client.getBlockNumber();
        return;
      } catch (error) {
        if (i > 300) throw error;
        await new Promise((r) => setTimeout(r, 200));
      }
    }
  })();
  await Promise.race([up, spawnFailed]);
  // A port race could put this on someone else's node. Confirm it's the fork asked for before believing anything from it.
  const [forkChain, forkBlock] = await Promise.all([client.getChainId(), client.getBlockNumber()]);
  if (forkChain !== chainId || forkBlock !== block) throw new ForkFailed(`the local fork is chain ${forkChain} block ${forkBlock}, expected chain ${chainId} block ${block}`);
  const rpc = (method: string, params: unknown[]) => client.request({ method: method as never, params: params as never }) as Promise<unknown>;
  return { client, rpc, snapshot: async () => (await rpc("evm_snapshot", [])) as Hex, revert: async (id) => void (await rpc("evm_revert", [id])) };
}

const FUEL = "0x56BC75E2D63100000";
/** R9-19: every fork transaction is sent with Arc's per-transaction cap, 16,777,216, so nothing passes here that Arc can't mine. */
export const FORK_TX_GAS = `0x${ARC_TX_GAS_CAP.toString(16)}`;

/** Throws unless a fork receipt's gas is within Arc's cap. A node that let more through would prove a transaction Arc can't mine. */
export function assertWithinGasCap(receipt: Pick<TransactionReceipt, "gasUsed" | "transactionHash">): void {
  if (receipt.gasUsed > ARC_TX_GAS_CAP) throw new ForkFailed(`${receipt.transactionHash} used ${receipt.gasUsed} gas on the fork, over Arc's ${ARC_TX_GAS_CAP} per-transaction cap`);
}

export interface SafeExecution {
  receipt: TransactionReceipt;
  input: Hex;
  from: Address;
  signers: Address[];
}

/**
 * Polls the receipt directly. waitForTransactionReceipt watches the block number, and after evm_revert the fork mines numbers it has
 * already seen, so it can wait out its whole timeout on a mined transaction. M1.8's 15 minutes stays the limit; past it, what the node
 * says about the transaction is in the error.
 */
async function receiptOf(rpc: Fork["rpc"], client: PublicClient, hash: Hex): Promise<TransactionReceipt> {
  const until = Date.now() + 900_000;
  for (;;) {
    if ((await rpc("eth_getTransactionReceipt", [hash])) !== null) return client.getTransactionReceipt({ hash });
    if (Date.now() > until) {
      const [pending, head] = await Promise.all([rpc("eth_getTransactionByHash", [hash]), rpc("eth_getBlockByNumber", ["latest", false])]);
      throw new ForkFailed(`${hash} wasn't mined on the fork in 15 minutes: the node has it as ${JSON.stringify(pending)?.slice(0, 300)}; head ${JSON.stringify(head && { number: (head as { number: string }).number, gasLimit: (head as { gasLimit: string }).gasLimit })}`);
    }
    await new Promise((r) => setTimeout(r, 250));
  }
}

/**
 * Runs the call through the Safe's real execTransaction on a node that takes impersonated sends. Owners are read from the Safe,
 * sorted as the Safe requires, and the threshold's worth of them approve it. Returns the receipt even when it reverted.
 */
export async function execThroughSafe(rpc: Fork["rpc"], client: PublicClient, safe: Address, c: SafeCall): Promise<SafeExecution> {
  const [owners, threshold, nonce] = await Promise.all([client.readContract({ address: safe, abi: SAFE_ABI, functionName: "getOwners" }), client.readContract({ address: safe, abi: SAFE_ABI, functionName: "getThreshold" }), client.readContract({ address: safe, abi: SAFE_ABI, functionName: "nonce" })]);
  const signers = [...owners].map((o) => getAddress(o)).sort((a, b) => (BigInt(a) < BigInt(b) ? -1 : 1)).slice(0, Number(threshold));
  if (signers.length < Number(threshold) || signers.length === 0) throw new ForkFailed(`the Safe has ${owners.length} owners and a threshold of ${threshold}`);
  const hash = await client.readContract({ address: safe, abi: SAFE_ABI, functionName: "getTransactionHash", args: [c.to, c.value, c.data, c.operation, c.safeTxGas, c.baseGas, c.gasPrice, c.gasToken, c.refundReceiver, nonce] });
  const sender = signers[signers.length - 1];
  const send = async (from: Address, to: Address, data: Hex) => {
    await rpc("anvil_impersonateAccount", [from]);
    await rpc("anvil_setBalance", [from, FUEL]);
    const tx = (await rpc("eth_sendTransaction", [{ from, to, data, gas: FORK_TX_GAS }])) as Hex;
    // M1.8: 15 minutes. A launch on a fork of a rate-limited endpoint reads a lot of cold state through the paced relay.
    // R10-18: that time comes out of the launch's deadline window, which build-launch starts at its read: rebuild after the approval executes, then sign.
    const receipt = await receiptOf(rpc, client, tx);
    assertWithinGasCap(receipt);
    return receipt;
  };
  for (const owner of signers.slice(0, -1)) {
    const r = await send(owner, safe, encodeFunctionData({ abi: SAFE_ABI, functionName: "approveHash", args: [hash] }));
    if (r.status !== "success") throw new ForkFailed(`approveHash from owner ${owner} reverted`);
  }
  // The pre-validated form: r is the owner, s is 0, v is 1. The Safe accepts it for msg.sender or an owner that called approveHash.
  const signatures = concatHex(signers.flatMap((o) => [`0x${o.slice(2).padStart(64, "0")}` as Hex, `0x${"0".repeat(64)}` as Hex, "0x01" as Hex]));
  const input = encodeFunctionData({ abi: SAFE_ABI, functionName: "execTransaction", args: [c.to, c.value, c.data, c.operation, c.safeTxGas, c.baseGas, c.gasPrice, c.gasToken, c.refundReceiver, signatures] });
  const receipt = await send(sender, safe, input);
  return { receipt, input, from: sender, signers };
}

/**
 * R9-09: the gas the Safe's execTransaction of `c` uses on this fork with safeTxGas 0, measured on a snapshot and undone. Both
 * build-launch (which sets safeTxGas from it) and check-launch --tx (which re-measures before it accepts one) measure this way.
 */
export async function measureThroughSafe(rpc: Fork["rpc"], client: PublicClient, safe: Address, c: SafeCall): Promise<{ gasUsed: bigint; outcome: ReturnType<typeof safeExecutionOutcome> }> {
  const id = (await rpc("evm_snapshot", [])) as Hex;
  try {
    const { receipt } = await execThroughSafe(rpc, client, safe, { ...c, safeTxGas: 0n });
    return { gasUsed: receipt.gasUsed, outcome: safeExecutionOutcome(receipt, safe) };
  } finally {
    if ((await rpc("evm_revert", [id])) !== true) throw new ForkFailed("the fork didn't return from the gas measurement");
  }
}
