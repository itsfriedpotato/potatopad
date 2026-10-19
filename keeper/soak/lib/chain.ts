/**
 * SOAK HARNESS ONLY. Starts the local anvil, deploys the soak mocks from the committed artifact
 * (soak/artifacts/SoakMocks.json, nothing is compiled), and drives the synthetic workload with anvil
 * dev keys. Harness traffic goes straight to anvil, never through the keeper's proxy, so the proxy's
 * counts are the keeper's alone.
 */
import { anvilHome } from "./anvil-home.ts";
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { createPublicClient, createWalletClient, decodeEventLog, encodeFunctionData, http, keccak256, toHex } from "viem";
import type { Abi, Address, Hex, PublicClient, WalletClient } from "viem";
import { privateKeyToAccount, nonceManager } from "viem/accounts";
import { ARTIFACT } from "./fidelity.ts";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { ANVIL_ADDRESSES, ANVIL_CHAIN_ID, ANVIL_KEYS, assertLocalAnvil } from "./guard.ts";

export const ROLES = {
  deployer: 0, workload: 4, creator: 8, payee: 9,
  /** Keeper crank lanes: anvil accounts 1..3. */
  keeper: [1, 2, 3],
} as const;

const chain = { id: ANVIL_CHAIN_ID, name: "soak-anvil", nativeCurrency: { name: "ETH", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [] as string[] } } } as const;
export const abiOf = (name: string): Abi => ARTIFACT.contracts[name]!.abi;

export async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.listen(0, "127.0.0.1", () => { const a = s.address(); s.close(() => (typeof a === "object" && a ? resolve(a.port) : reject(new Error("no port")))); });
  });
}

/** The chain the harness drives: a local anvil process, or the anvil in the Docker chain container. */
export interface ChainHandle { readonly url: string; rpc<T = unknown>(method: string, params?: unknown[]): Promise<T>; stop(): void }

export class SoakAnvil implements ChainHandle {
  readonly url: string;
  readonly proc: ChildProcess;
  #id = 1;
  private constructor(url: string, proc: ChildProcess) { this.url = url; this.proc = proc; }
  /** Never port 8545 (CLAUDE.md: never assume it is free); a fresh OS-assigned port, loopback only. */
  static async start(blockTimeS: number, extra: string[] = []): Promise<SoakAnvil> {
    const port = await freePort();
    // R2-K-14: a per-instance HOME, removed when anvil exits: nothing accumulates in ~/.foundry/anvil/tmp.
    const home = anvilHome();
    const proc = spawn("anvil", ["--host", "127.0.0.1", "--port", String(port), "--silent", "--block-time", String(blockTimeS), "--chain-id", String(ANVIL_CHAIN_ID), ...extra], { stdio: "ignore", env: home.env });
    home.own(proc);
    const a = new SoakAnvil(`http://127.0.0.1:${port}`, proc);
    for (let i = 0; i < 200; i++) {
      try { await a.rpc("eth_chainId"); await assertLocalAnvil(a.url, (m, p) => a.rpc(m, p)); return a; } catch (e) { if ((e as Error).name === "GuardError") { proc.kill("SIGKILL"); throw e; } await new Promise(r => setTimeout(r, 50)); }
    }
    proc.kill("SIGKILL");
    throw new Error("anvil did not start");
  }
  rpc<T = unknown>(method: string, params: unknown[] = []): Promise<T> { return jsonRpc<T>(this.url, method, params, this.#id++); }
  stop(): void { this.proc.kill("SIGKILL"); }
}

export async function jsonRpc<T>(url: string, method: string, params: unknown[] = [], id = 1): Promise<T> {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id, method, params }) });
  const j = await r.json() as { result?: T; error?: { message: string } };
  if (j.error) throw new Error(`${method}: ${j.error.message}`);
  return j.result as T;
}

export interface Deployment {
  portal: Address; executor: Address; router: Address; registry: Address; desk: Address; hook: Address; quote: Address; manager: Address; identity: Address;
  deploymentBlock: number;
  /** Step 3b: Multicall3 at the canonical address, as on Arc; sha256 of its runtime code. */
  multicall3?: { address: Address; codeBytes: number; sha256: string; matchesArc: boolean };
}

/** Arc (5042), measured 2026-10-06 on two endpoints: eth_getCode at the canonical Multicall3 address. */
export const MULTICALL3 = "0xca11bde05977b3631167028862be2a173976ca11" as Address;
export const ARC_MULTICALL3 = { codeBytes: 3808, sha256Prefix: "2756d7c52baee85c" };
/** creator: the creator of record; launcher: the address key, who launched (AF-121). The soak's EOA workload is both. */
export interface LaunchInfo { token: Address; escrow: Address; poolId: Hex; salt: Hex; positionId: bigint; holders: Address[]; creator: Address; launcher: Address }

export class Workload {
  readonly anvil: ChainHandle;
  readonly pub: PublicClient;
  readonly deployer: WalletClient;
  readonly sender: WalletClient;
  d!: Deployment;
  readonly launches: LaunchInfo[] = [];
  /** Workload transactions sent, by kind. */
  readonly sent: Record<string, number> = {};
  failures = 0;
  /** Every holder the workload ever accrued a dividend to, by token (kept when a launch leaves `launches`). */
  readonly holdersByToken = new Map<Address, Set<Address>>();
  #salt = 0;
  /** Workload operations started and not yet returned (a dividend is two sends: mint, then accrue). */
  #ops = 0;
  #op<T>(f: () => Promise<T>): Promise<T> { this.#ops++; return f().finally(() => { this.#ops--; }); }

  /**
   * Wait until no workload operation is in progress and every transaction the workload and deployer
   * accounts sent is mined (pending nonce == latest nonce). The caller must have stopped starting new
   * operations. A registry reorg needs this: anvil DROPS the transactions of the blocks it orphans, and
   * a dropped workload transaction is work that never existed, or worse, half of a dividend (the mint
   * dropped, the accrue mined: owed to a holder the keeper can never learn of).
   */
  async quiesce(timeoutMs = 60_000): Promise<number> {
    const t0 = Date.now();
    const settled = async () => {
      if (this.#ops > 0) return false;
      for (const c of [this.deployer, this.sender]) {
        const [p, l] = await Promise.all(["pending", "latest"].map(tag => this.anvil.rpc<string>("eth_getTransactionCount", [c.account!.address, tag])));
        if (BigInt(p!) !== BigInt(l!)) return false;
      }
      return true;
    };
    while (Date.now() - t0 < timeoutMs) { if (await settled()) return Date.now() - t0; await new Promise(r => setTimeout(r, 100)); }
    throw new Error(`workload did not quiesce within ${timeoutMs} ms (ops in progress: ${this.#ops})`);
  }

  constructor(anvil: ChainHandle) {
    this.anvil = anvil;
    const transport = http(anvil.url, { timeout: 30_000, retryCount: 0 });
    // cacheTime 0: viem otherwise caches getBlockNumber for the polling interval (4 s over HTTP). The overnight
    // soak of 2026-10-06 read a head one block stale before 6 of 20 anvil_reorg calls, so the reorg removed the
    // block AFTER the launch and left the launch canonical (measured: 8 of 20 stale reads in soak/runs/_diag).
    this.pub = createPublicClient({ chain, transport, cacheTime: 0 }) as PublicClient;
    this.deployer = createWalletClient({ chain, transport, account: privateKeyToAccount(ANVIL_KEYS[ROLES.deployer], { nonceManager }) });
    this.sender = createWalletClient({ chain, transport, account: privateKeyToAccount(ANVIL_KEYS[ROLES.workload], { nonceManager }) });
    // viem's nonceManager is process-wide: a second Workload (a new anvil) would otherwise reuse the last one's nonces.
    this.resyncNonces();
  }

  async #deploy(name: string, args: unknown[] = []): Promise<Address> {
    const hash = await this.deployer.deployContract({ abi: abiOf(name), bytecode: ARTIFACT.contracts[name]!.bytecode, args, account: this.deployer.account!, chain });
    const r = await this.pub.waitForTransactionReceipt({ hash, pollingInterval: 100 });
    if (r.status !== "success" || !r.contractAddress) throw new Error(`deploy ${name} failed`);
    return r.contractAddress.toLowerCase() as Address;
  }

  async deploy(): Promise<Deployment> {
    const manager = await this.#deploy("SoakPoolManager"), identity = await this.#deploy("SoakIdentityClaims"), quote = await this.#deploy("SoakQuote");
    const registry = await this.#deploy("SoakRegistry", [ANVIL_ADDRESSES[ROLES.creator], ANVIL_ADDRESSES[ROLES.payee]]);
    const hook = await this.#deploy("SoakHook"), portal = await this.#deploy("SoakPortal", [hook, quote, ANVIL_ADDRESSES[ROLES.payee], manager]);
    const router = await this.#deploy("SoakRouter", [manager]), desk = await this.#deploy("SoakDesk");
    const executor = (await this.read<Address>(portal, "SoakPortal", "executor")).toLowerCase() as Address;
    const multicall3 = await this.#multicall3();
    const deploymentBlock = Number(await this.pub.getBlockNumber());
    this.d = { portal, executor, router, registry, desk, hook, quote, manager, identity, deploymentBlock, multicall3 };
    return this.d;
  }

  /**
   * Step 3b: Arc has Multicall3 at the canonical address; anvil does not. Place the exact runtime code read from
   * Arc (soak/artifacts/Multicall3.arc.json, eth_getCode on two endpoints, identical) at the same address.
   */
  async #multicall3(): Promise<NonNullable<Deployment["multicall3"]>> {
    const art = JSON.parse(readFileSync(fileURLToPath(new URL("../artifacts/Multicall3.arc.json", import.meta.url)), "utf8")) as { runtime: Hex; sha256: string; codeBytes: number };
    if (createHash("sha256").update(Buffer.from(art.runtime.slice(2), "hex")).digest("hex") !== art.sha256) throw new Error("Multicall3 artifact does not match its recorded sha256");
    await this.anvil.rpc("anvil_setCode", [MULTICALL3, art.runtime]);
    const code = await this.anvil.rpc<Hex>("eth_getCode", [MULTICALL3, "latest"]);
    const sha256 = createHash("sha256").update(Buffer.from(code.slice(2), "hex")).digest("hex");
    const codeBytes = (code.length - 2) / 2;
    return { address: MULTICALL3, codeBytes, sha256, matchesArc: codeBytes === ARC_MULTICALL3.codeBytes && sha256.startsWith(ARC_MULTICALL3.sha256Prefix) };
  }

  read<T>(to: Address, contract: string, functionName: string, args: unknown[] = []): Promise<T> {
    return this.pub.readContract({ address: to, abi: abiOf(contract), functionName, args }) as Promise<T>;
  }

  /** Fire-and-forget workload write from the workload account (receipt awaited only when asked). */
  async write(kind: string, to: Address, contract: string, functionName: string, args: unknown[] = [], wait = false, gas = 600_000n): Promise<Hex | undefined> {
    try {
      const hash = await this.sender.writeContract({ address: to, abi: abiOf(contract), functionName, args, account: this.sender.account!, chain, gas });
      this.sent[kind] = (this.sent[kind] ?? 0) + 1;
      if (wait) await this.pub.waitForTransactionReceipt({ hash, pollingInterval: 100, timeout: 60_000 });
      return hash;
    } catch {
      this.failures++;
      return undefined;
    }
  }

  /** anvil_reorg DROPS the orphaned transactions (measured): reset the local nonce managers to the chain. */
  resyncNonces(): void {
    for (const c of [this.deployer, this.sender]) nonceManager.reset({ address: c.account!.address, chainId: ANVIL_CHAIN_ID });
  }

  nextSalt(): Hex { return keccak256(toHex(`soak-launch-${++this.#salt}-${Date.now()}`)); }

  /** A launch from the workload account; returns once mined so its addresses are known. */
  launch(salt = this.nextSalt(), positionId = BigInt(this.launches.length + 1)): Promise<LaunchInfo | undefined> { return this.#op(() => this.#launch(salt, positionId)); }
  async #launch(salt: Hex, positionId: bigint): Promise<LaunchInfo | undefined> {
    const hash = await this.write("launch", this.d.portal, "SoakPortal", "soakLaunch", [salt, positionId], false, 8_000_000n);
    if (!hash) return undefined;
    const r = await this.pub.waitForTransactionReceipt({ hash, pollingInterval: 100, timeout: 60_000 });
    if (r.status !== "success") { this.failures++; return undefined; }
    for (const log of r.logs) {
      try {
        const d = decodeEventLog({ abi: abiOf("SoakPortal"), data: log.data, topics: log.topics });
        if (d.eventName === "Launched") {
          const a = d.args as unknown as { token: Address; escrow: Address; poolId: Hex; creator: Address; launcher: Address };
          const info = { token: a.token.toLowerCase() as Address, escrow: a.escrow.toLowerCase() as Address, poolId: a.poolId, salt, positionId, holders: [],
            creator: a.creator.toLowerCase() as Address, launcher: a.launcher.toLowerCase() as Address };
          this.launches.push(info);
          return info;
        }
      } catch { /* other log */ }
    }
    return undefined;
  }

  /** Calldata for a launch, for anvil_reorg replacement transactions. */
  launchTx(salt: Hex, positionId: bigint) {
    return { from: ANVIL_ADDRESSES[ROLES.deployer], to: this.d.portal, data: encodeFunctionData({ abi: abiOf("SoakPortal"), functionName: "soakLaunch", args: [salt, positionId] }), gas: toHex(8_000_000) };
  }

  pick(): LaunchInfo | undefined { return this.launches[Math.floor(Math.random() * this.launches.length)]; }

  fundCrank(l: LaunchInfo) { return this.#op(() => this.write("fundCrank", l.escrow, "SoakEscrow", "fund", [Math.random() < 0.5 ? 1 : 3, 1000n + BigInt(Math.floor(Math.random() * 9000))])); }
  dividend(l: LaunchInfo) { return this.#op(() => this.#dividend(l)); }
  async #dividend(l: LaunchInfo) {
    let holder = l.holders[Math.floor(Math.random() * Math.max(1, l.holders.length))];
    if (!holder || Math.random() < 0.2) {
      holder = privateKeyToAccount(keccak256(toHex(`holder-${l.token}-${l.holders.length}`))).address.toLowerCase() as Address;
      l.holders.push(holder);
      const set = this.holdersByToken.get(l.token) ?? this.holdersByToken.set(l.token, new Set()).get(l.token)!;
      set.add(holder);
      await this.write("transfer", l.token, "SoakToken", "mint", [holder, 10n ** 18n]);
    }
    return this.write("dividend", l.escrow, "SoakEscrow", "accrueDividend", [holder, 1000n + BigInt(Math.floor(Math.random() * 1000))]);
  }
  creator(l: LaunchInfo) { return this.#op(() => this.write("creator", l.escrow, "SoakEscrow", "accrueCreator", [5000n])); }
  treasury(l: LaunchInfo) { return this.#op(() => this.write("treasury", l.escrow, "SoakEscrow", "accrueTreasury", [5000n])); }
  trade(l: LaunchInfo) { return this.#op(() => this.write("trade", this.d.hook, "SoakHook", "book", [l.poolId, 100n])); }
  router() { return this.#op(() => this.write("router", this.d.router, "SoakRouter", "arrive", [this.d.quote, 10_000n])); }
  desk(l: LaunchInfo) { return this.#op(() => this.write("desk", this.d.desk, "SoakDesk", "apply_", [l.token])); }

  /** Work created vs settled vs keeper no-ops, read from the mocks' own counters at `block`. */
  async ledger(): Promise<{ created: bigint; settled: bigint; noops: bigint; owedNow: bigint; byContract: Record<string, { created: string; settled: string; noops: string }> }> {
    const byContract: Record<string, { created: string; settled: string; noops: string }> = {};
    let created = 0n, settled = 0n, noops = 0n;
    const add = (name: string, c: bigint, s: bigint, n: bigint) => {
      const prev = byContract[name] ?? { created: "0", settled: "0", noops: "0" };
      byContract[name] = { created: String(BigInt(prev.created) + c), settled: String(BigInt(prev.settled) + s), noops: String(BigInt(prev.noops) + n) };
      created += c; settled += s; noops += n;
    };
    const count = Number(await this.read<bigint>(this.d.portal, "SoakPortal", "launchCount"));
    for (let i = 0; i < count; i++) {
      const token = await this.read<Address>(this.d.portal, "SoakPortal", "tokenAt", [BigInt(i)]);
      const rec = await this.read<{ escrow: Address }>(this.d.portal, "SoakPortal", "launches", [token]);
      const [c, s, n] = await Promise.all(["created", "settled", "noops"].map(f => this.read<bigint>(rec.escrow, "SoakEscrow", f)));
      add("escrow", c!, s!, n!);
    }
    for (const [name, addr, contract] of [["router", this.d.router, "SoakRouter"], ["desk", this.d.desk, "SoakDesk"]] as const) {
      const [c, s, n] = await Promise.all(["created", "settled", "noops"].map(f => this.read<bigint>(addr, contract, f)));
      add(name, c!, s!, n!);
    }
    return { created, settled, noops, owedNow: created - settled, byContract };
  }
}
