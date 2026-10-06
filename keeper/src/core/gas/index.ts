/**
 * Explicit gas for every transaction (GK-PRD R-SND-3, R-SND-3b, R-SND-6).
 *
 * HOW ARC PRICES GAS, AND WHAT THIS DOES ABOUT IT
 *  - Gas is paid in native USDC. eth_getBalance reports it with 18 decimals,
 *    so gas × gasPrice (wei) compares directly with the balance (1,000,000 gas
 *    at 40 gwei = 0.04 USDC: contracts-ark/ARC_KEEPER_REPORT.md:145).
 *  - The base fee was measured pinned at 20 gwei over 200 blocks; eth_gasPrice
 *    read 25 gwei; real cranks paid 20–48 gwei; the PRD saw 117 gwei on 09-15.
 *    So the price is read live every time, never assumed.
 *  - service/chain.mjs sends LEGACY (type 0) transactions at eth_gasPrice ×1.00,
 *    with explicit gas and gas-price ceilings and eth_estimateGas × 1.2. Legacy
 *    is the only transaction type with a record of being sent on Arc from this
 *    repo, so GK-2 keeps it. It changes two things:
 *      1. Gas is the SIMULATED gasUsed × margin, from eth_createAccessList
 *         executed from the signer, not eth_estimateGas. estimateGas
 *         binary-searches the least gas at which the OUTER call succeeds, and
 *         in a failure-tolerant Multicall3 batch that is a limit at which the
 *         last inner call runs out of gas under a green receipt (R-SND-3b).
 *      2. The price gets headroom (eth_gasPrice × headroom%), capped at the
 *         ceiling. If eth_gasPrice ITSELF is above the ceiling, nothing is
 *         signed: a transaction priced below the market only sits in a mempool.
 *  - The cost of legacy on an EIP-1559 chain is that the whole gasPrice is paid,
 *    headroom included. At 25 gwei × 1.10 that is 2.5 gwei per gas over the
 *    market. Type 2 would refund it; it is not used until it is measured on Arc.
 *
 * Every refusal here happens BEFORE signing, so nothing is journaled for it.
 */
import { ExecutionRevert } from "../rpc/errors.ts";

export interface GasReader {
  request<T = unknown>(method: string, params?: unknown[]): Promise<T>;
}

export interface GasLimits {
  /** Per-transaction gas ceiling. */
  maxGas: bigint;
  /** Preserve this native balance after maximum gas cost and transferred value. */
  balanceFloorWei?: bigint;
  /** Gas-price ceiling, wei. */
  maxGasPriceWei: bigint;
  /** gas = simulated × marginPct / 100. ≥ 100. */
  marginPct: number;
  /** gasPrice = eth_gasPrice × headroomPct / 100, capped at maxGasPriceWei. ≥ 100. */
  headroomPct: number;
}

export interface CallSpec {
  from: string;
  to: string;
  data: string;
  value?: bigint;
}

export interface GasPlan {
  simulatedGas: bigint;
  gas: bigint;
  gasPrice: bigint;
  /** gas × gasPrice: the most this transaction can cost. */
  maxCost: bigint;
  balance: bigint;
}

export type GasRefusalReason = "simulated-revert" | "gas-ceiling" | "gas-price-ceiling" | "underfunded";

export class GasRefusal extends Error {
  readonly reason: GasRefusalReason;
  constructor(reason: GasRefusalReason, message: string) {
    super(message);
    this.name = "GasRefusal";
    this.reason = reason;
  }
}

export const CANCEL_GAS = 21_000n;

const big = (v: unknown, what: string): bigint => {
  if (typeof v !== "string" || !/^0x[0-9a-fA-F]+$/.test(v)) throw new Error(`${what}: not a quantity`);
  return BigInt(v);
};

export class GasPlanner {
  readonly #rpc: GasReader;
  readonly limits: GasLimits;

  constructor(rpc: GasReader, limits: GasLimits) {
    if (limits.maxGas <= 0n || limits.maxGasPriceWei <= 0n) throw new Error("explicit gas and gas-price ceilings are required");
    if (!(limits.marginPct >= 100) || !(limits.headroomPct >= 100)) throw new Error("gas margin and price headroom must be ≥ 100%");
    if ((limits.balanceFloorWei ?? 0n) < 0n) throw new Error("negative native floor");
    this.#rpc = rpc;
    this.limits = limits;
  }

  /**
   * R-SND-3: simulate from the signer. A revert at either step is a refusal; the
   * transaction is never signed. Returns gasUsed of the full execution.
   */
  async simulate(c: CallSpec): Promise<bigint> {
    if ((c.value ?? 0n) < 0n) throw new Error("negative native value");
    const call = { from: c.from, to: c.to, data: c.data, value: "0x" + (c.value ?? 0n).toString(16) };
    try {
      await this.#rpc.request("eth_call", [call, "latest"]);
      const r = await this.#rpc.request<{ gasUsed?: string; error?: string }>("eth_createAccessList", [call, "latest"]);
      // geth and reth report a revert inside the result, not as a JSON-RPC error.
      if (r && typeof r === "object" && r.error) throw new GasRefusal("simulated-revert", "simulation reverted (eth_createAccessList)");
      return big(r?.gasUsed, "eth_createAccessList gasUsed");
    } catch (e) {
      if (e instanceof ExecutionRevert) throw new GasRefusal("simulated-revert", `simulation reverted (code ${e.code})`);
      throw e;
    }
  }

  /** Live price with headroom, capped. Throws gas-price-ceiling if the market itself is above the cap. */
  async price(): Promise<bigint> {
    const market = big(await this.#rpc.request("eth_gasPrice", []), "eth_gasPrice");
    if (market > this.limits.maxGasPriceWei)
      throw new GasRefusal("gas-price-ceiling", `eth_gasPrice ${market} wei is above the ceiling ${this.limits.maxGasPriceWei}`);
    const withHeadroom = (market * BigInt(Math.round(this.limits.headroomPct * 100))) / 10_000n;
    return withHeadroom > this.limits.maxGasPriceWei ? this.limits.maxGasPriceWei : withHeadroom;
  }

  /** gas from a simulated gasUsed: × margin, ceiling-checked. */
  gasFor(simulated: bigint): bigint {
    const gas = (simulated * BigInt(Math.round(this.limits.marginPct * 100)) + 9_999n) / 10_000n;
    if (gas > this.limits.maxGas) throw new GasRefusal("gas-ceiling", `gas ${gas} (simulated ${simulated}) is above the ceiling ${this.limits.maxGas}`);
    return gas;
  }

  async balanceOf(addr: string): Promise<bigint> {
    return big(await this.#rpc.request("eth_getBalance", [addr, "latest"]), "eth_getBalance");
  }

  /** Throws underfunded unless balance ≥ gas × price. */
  async assertFunded(addr: string, gas: bigint, gasPrice: bigint, value = 0n): Promise<bigint> {
    const balance = await this.balanceOf(addr);
    if (value < 0n) throw new Error("negative native value");
    if (balance < gas * gasPrice + value + (this.limits.balanceFloorWei ?? 0n)) throw new GasRefusal("underfunded", `balance ${balance} < gas cost + value + reserved native floor`);
    return balance;
  }

  /** The full pre-signature sequence for one call. */
  async plan(c: CallSpec, o: { minGasPrice?: bigint } = {}): Promise<GasPlan> {
    const simulatedGas = await this.simulate(c);
    const gas = this.gasFor(simulatedGas);
    let gasPrice = await this.price();
    if (o.minGasPrice !== undefined && o.minGasPrice > gasPrice) {
      if (o.minGasPrice > this.limits.maxGasPriceWei)
        throw new GasRefusal("gas-price-ceiling", `replacement needs ${o.minGasPrice} wei, above the ceiling ${this.limits.maxGasPriceWei}`);
      gasPrice = o.minGasPrice;
    }
    const balance = await this.assertFunded(c.from, gas, gasPrice, c.value ?? 0n);
    return { simulatedGas, gas, gasPrice, maxCost: gas * gasPrice, balance };
  }
}
