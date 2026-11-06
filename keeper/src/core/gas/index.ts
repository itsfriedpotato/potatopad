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
 *      1. Gas is a refund/access-list corrected bound × margin, from eth_createAccessList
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
import { ExecutionRevert, DeterministicRpcError } from "../rpc/errors.ts";
import { decodeFunctionResult, toFunctionSelector } from "viem";
import type { Hex } from "viem";
import { AGGREGATE3, MULTICALL3 } from "../rpc/multicall.ts";
import { ARC_MAX_TX_GAS } from "./cap.ts";

/** KEEP-5: the refusal detail names the failed inner calls (bundle indices), so a caller can back off just those. */
export const INNER_CALLS_FAILED = "aggregate3 inner call(s) failed at the final gas: ";
const AGGREGATE3_SELECTOR = toFunctionSelector(AGGREGATE3[0]);
/**
 * KEEP-5 (Portal 9 audit, 2026-10-07): an allowFailure aggregate3 never reverts, so a plain eth_call cannot see a
 * starved or reverting inner call. For a Multicall3 aggregate3 call, the indices whose `success` is false; else [].
 */
export function failedInnerCalls(to: string, data: string, result: unknown): number[] {
  if (to.toLowerCase() !== MULTICALL3 || !data.toLowerCase().startsWith(AGGREGATE3_SELECTOR)) return [];
  if (typeof result !== "string") throw new GasRefusal("simulated-revert", "aggregate3 final check returned no data");
  const rows = decodeFunctionResult({ abi: AGGREGATE3, functionName: "aggregate3", data: result as Hex });
  return rows.flatMap((r, i) => (r.success ? [] : [i]));
}

export interface GasReader {
  request<T = unknown>(method: string, params?: unknown[]): Promise<T>;
  /** Present on RpcPool: the same read on every endpoint (K-1's cross-check). */
  allAnswers?<T = unknown>(method: string, params: unknown[]): Promise<T[]>;
  /** Day-one D1 item 11: present on RpcPool — does any live endpoint serve this method? */
  supports?(method: string): boolean;
}

/** Day-one D1 item 11: an -32601 (method not found) everywhere, robust to fake rpcs in tests. */
function unsupportedMethod(e: unknown): boolean {
  return e instanceof DeterministicRpcError ? e.kind === "unsupported" : typeof e === "object" && e !== null && (e as { kind?: unknown }).kind === "unsupported";
}

/**
 * Audit K-1 (step 3b): eth_gasPrice above this many times the head base fee is not taken from one endpoint on trust.
 * Arc's base fee was measured pinned at 20 gwei with eth_gasPrice 25 gwei: a 3x gap is far outside normal.
 */
export const GAS_PRICE_SKEW_K = 3n;

export interface GasSkew {
  market: bigint;
  baseFee: bigint;
  /** The lowest eth_gasPrice across endpoints, when more than one answered. */
  second?: bigint;
  used: bigint;
}

export interface GasLimits {
  /** Per-transaction gas ceiling. */
  maxGas: bigint;
  /** Preserve this native balance after maximum gas cost and transferred value. */
  balanceFloorWei?: bigint;
  /** Gas-price ceiling, wei. */
  maxGasPriceWei: bigint;
  /** gas = gross legacy bound × marginPct / 100. ≥ 100. */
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
export { ARC_MAX_TX_GAS } from "./cap.ts";

const big = (v: unknown, what: string): bigint => {
  if (typeof v !== "string" || !/^0x[0-9a-fA-F]+$/.test(v)) throw new Error(`${what}: not a quantity`);
  return BigInt(v);
};

export class GasPlanner {
  readonly #rpc: GasReader;
  readonly limits: GasLimits;
  readonly #onSkew: ((s: GasSkew) => void) | undefined;
  /** Day-one D1 item 11: reported once when eth_createAccessList is unsupported and the planner degrades. */
  readonly #onAccessListUnsupported: (() => void) | undefined;
  /** Once an endpoint has answered -32601 to eth_createAccessList, skip it and use eth_estimateGas directly. */
  #accessListUnsupported = false;

  constructor(rpc: GasReader, limits: GasLimits, o: { onSkew?: (s: GasSkew) => void; onAccessListUnsupported?: () => void } = {}) {
    if (limits.maxGas <= 0n || limits.maxGasPriceWei <= 0n) throw new Error("explicit gas and gas-price ceilings are required");
    if (limits.maxGas > ARC_MAX_TX_GAS) throw new Error(`gas ceiling ${limits.maxGas} is above Arc's per-transaction gas cap ${ARC_MAX_TX_GAS}`);
    if (!(limits.marginPct >= 100) || !(limits.headroomPct >= 100)) throw new Error("gas margin and price headroom must be ≥ 100%");
    if ((limits.balanceFloorWei ?? 0n) < 0n) throw new Error("negative native floor");
    this.#rpc = rpc;
    this.limits = limits;
    this.#onSkew = o.onSkew;
    this.#onAccessListUnsupported = o.onAccessListUnsupported;
  }

  /**
   * K-1 (step 3b): one validated market price, shared by new sends, replacements and gap fills. eth_gasPrice is
   * read with the head block's base fee. When it is more than GAS_PRICE_SKEW_K × the base fee, it is cross-checked:
   * with several endpoints the lowest answer is used; with one source it is capped at K × base fee + tip (the
   * tip itself capped at the base fee). Either way `onSkew` reports it (the crank raises `gas-price-skew`).
   */
  async market(): Promise<bigint> {
    const [gp, head] = await Promise.all([
      this.#rpc.request("eth_gasPrice", []),
      this.#rpc.request<{ baseFeePerGas?: unknown } | null>("eth_getBlockByNumber", ["latest", false]).catch(() => null),
    ]);
    const market = big(gp, "eth_gasPrice");
    const baseFee = typeof head?.baseFeePerGas === "string" && /^0x[0-9a-fA-F]+$/.test(head.baseFeePerGas) ? BigInt(head.baseFeePerGas) : undefined;
    if (baseFee === undefined || baseFee === 0n || market <= baseFee * GAS_PRICE_SKEW_K) return market;
    let used = market, second: bigint | undefined;
    const answers = this.#rpc.allAnswers ? await this.#rpc.allAnswers<string>("eth_gasPrice", []).catch(() => undefined) : undefined;
    if (answers && answers.length > 1) {
      second = answers.map((a) => big(a, "eth_gasPrice")).reduce((x, y) => (x < y ? x : y));
      used = second < market ? second : market;
    } else {
      const tipRaw = await this.#rpc.request("eth_maxPriorityFeePerGas", []).catch(() => undefined);
      const tip = typeof tipRaw === "string" && /^0x[0-9a-fA-F]+$/.test(tipRaw) ? BigInt(tipRaw) : 0n;
      const anchor = baseFee * GAS_PRICE_SKEW_K + (tip < baseFee ? tip : baseFee);
      used = anchor < market ? anchor : market;
    }
    this.#onSkew?.({ market, baseFee, ...(second !== undefined ? { second } : {}), used });
    return used;
  }

  /**
   * EIP-3529 caps refunds at one fifth of gross gas. eth_createAccessList
   * reports net gas for its generated warm list, while we send legacy calls.
   * Removing each list address/key can add at most 200 gas: EIP-2930 charges
   * 2400/1900 intrinsic, versus EIP-2929 cold access 2600/2100. Counting
   * duplicates and unused/nonexistent entries overestimates, never discounts.
   * Gas-dependent control flow is checked again at the final explicit limit.
   */
  async simulation(c: CallSpec): Promise<{ net: bigint; grossLegacyBound: bigint }> {
    if ((c.value ?? 0n) < 0n) throw new Error("negative native value");
    const call = { from: c.from, to: c.to, data: c.data, value: "0x" + (c.value ?? 0n).toString(16) };
    try {
      await this.#rpc.request("eth_call", [call, "latest"]);
      // Day-one D1 item 11: eth_createAccessList is needed for the warm-list-corrected legacy gross bound. If
      // no endpoint serves it, degrade cleanly to eth_estimateGas instead of failing every send — padded
      // generously (no EIP-2930 correction available), and assertExecutable re-checks at the final limit.
      if (this.#accessListUnsupported || !(this.#rpc.supports?.("eth_createAccessList") ?? true))
        return this.#estimateGasFallback(call);
      const r = await this.#rpc.request<{ gasUsed?: string; error?: string; accessList?: unknown }>("eth_createAccessList", [call, "latest"]);
      if (r && typeof r === "object" && r.error) throw new GasRefusal("simulated-revert", "simulation reverted (eth_createAccessList)");
      const net = big(r?.gasUsed, "eth_createAccessList gasUsed");
      if (net <= 0n || !Array.isArray(r.accessList)) throw new Error("invalid access-list simulation");
      let entries = 0n;
      for (const item of r.accessList) {
        if (!item || typeof item !== "object" ||
            typeof item.address !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(item.address) ||
            !Array.isArray(item.storageKeys) || item.storageKeys.some((key: unknown) =>
              typeof key !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(key))) {
          throw new Error("invalid access-list entry");
        }
        entries += 1n + BigInt(item.storageKeys.length);
      }
      return { net, grossLegacyBound: (net * 5n + 3n) / 4n + entries * 200n };
    } catch (e) {
      // Day-one D1 item 11: a -32601 everywhere (DeterministicRpcError "unsupported") is not a revert: degrade.
      if (unsupportedMethod(e)) { this.#noteAccessListUnsupported(); return this.#estimateGasFallback(call); }
      if (e instanceof ExecutionRevert) throw new GasRefusal("simulated-revert", `simulation reverted (code ${e.code})`);
      throw e;
    }
  }

  /** Day-one D1 item 11: no access list to correct the legacy bound, so pad eth_estimateGas by 50 %. */
  async #estimateGasFallback(call: Record<string, unknown>): Promise<{ net: bigint; grossLegacyBound: bigint }> {
    this.#noteAccessListUnsupported();
    try {
      const est = big(await this.#rpc.request("eth_estimateGas", [call, "latest"]), "eth_estimateGas");
      if (est <= 0n) throw new Error("invalid eth_estimateGas result");
      return { net: est, grossLegacyBound: (est * 3n + 1n) / 2n };
    } catch (e) {
      if (e instanceof ExecutionRevert) throw new GasRefusal("simulated-revert", `simulation reverted (eth_estimateGas, code ${e.code})`);
      throw e;
    }
  }

  #noteAccessListUnsupported(): void {
    if (!this.#accessListUnsupported) { this.#accessListUnsupported = true; this.#onAccessListUnsupported?.(); }
  }

  /** Corrected gross bound, suitable for gasFor (not a receipt gasUsed). */
  async simulate(c: CallSpec): Promise<bigint> {
    return (await this.simulation(c)).grossLegacyBound;
  }

  /** Same legacy envelope and explicit gas as the proposed transaction. */
  async assertExecutable(c: CallSpec, gas: bigint): Promise<void> {
    let result: unknown;
    try {
      result = await this.#rpc.request("eth_call", [{ from: c.from, to: c.to, data: c.data,
        value: "0x" + (c.value ?? 0n).toString(16), gas: "0x" + gas.toString(16) }, "latest"]);
    } catch (e) {
      if (e instanceof ExecutionRevert) throw new GasRefusal("simulated-revert", `explicit-gas simulation reverted (code ${e.code})`);
      throw e;
    }
    // KEEP-5: an allowFailure bundle is executable only if every inner call succeeds at this exact gas.
    const failed = failedInnerCalls(c.to, c.data, result);
    if (failed.length) throw new GasRefusal("simulated-revert", `${INNER_CALLS_FAILED}${failed.join(",")}`);
  }

  /** Live price with headroom, capped. Throws gas-price-ceiling if the market itself is above the cap. */
  async price(): Promise<bigint> {
    const market = await this.market();
    if (market > this.limits.maxGasPriceWei)
      throw new GasRefusal("gas-price-ceiling", `eth_gasPrice ${market} wei is above the ceiling ${this.limits.maxGasPriceWei}`);
    const withHeadroom = (market * BigInt(Math.round(this.limits.headroomPct * 100))) / 10_000n;
    return withHeadroom > this.limits.maxGasPriceWei ? this.limits.maxGasPriceWei : withHeadroom;
  }

  /** Gas from a gross legacy bound: × margin, ceiling-checked. */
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
  async plan(c: CallSpec, o: { minGasPrice?: bigint; minGas?: bigint } = {}): Promise<GasPlan> {
    const simulation = await this.simulation(c);
    const simulatedGas = simulation.net;
    let gas = this.gasFor(simulation.grossLegacyBound);
    if (o.minGas !== undefined) {
      if (o.minGas < 0n || o.minGas > this.limits.maxGas) throw new GasRefusal("gas-ceiling", "requested gas floor exceeds ceiling");
      if (o.minGas > gas) gas = o.minGas;
    }
    await this.assertExecutable(c, gas);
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
