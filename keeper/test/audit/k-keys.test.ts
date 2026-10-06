/**
 * Keeper audit step 2, surface (h): keys and config. Repro tests for the H/M findings in
 * docs/audit-step2/round1/h-keys.md. Skipped by default; AUDIT_RUN=1 runs them and they FAIL on the
 * current code. Step 3 un-skips each one together with its fix.
 *
 * No network, no keys, no RPC: the GasPlanner is driven by an in-memory reader.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { GasPlanner, GasRefusal } from "../../src/core/gas/index.ts";
import type { GasReader } from "../../src/core/gas/index.ts";

const RUN = process.env.AUDIT_RUN === '1';

const GWEI = 1_000_000_000n;
const hex = (n: bigint) => "0x" + n.toString(16);

/**
 * K-1 model: Arc's head base fee is pinned at 20 gwei (measured, src/core/gas/index.ts:8 and
 * docs/GK-10_LIVE_CENSUS.json baseFeePerGas 0x4a817c800), but the one endpoint the pool routed
 * eth_gasPrice to answers 190 gwei, just under the example 200 gwei ceiling
 * (config/keeper.env.example KEEPER_MAX_GAS_PRICE_WEI). Every other fee source agrees with the chain.
 */
function skewedReader(): { reader: GasReader; calls: string[] } {
  const calls: string[] = [];
  const baseFee = 20n * GWEI;
  const reader: GasReader = {
    async request<T = unknown>(method: string): Promise<T> {
      calls.push(method);
      switch (method) {
        case "eth_gasPrice":
          return hex(190n * GWEI) as T;
        case "eth_getBlockByNumber":
          return { number: hex(24_500_000n), baseFeePerGas: hex(baseFee), gasLimit: hex(30_000_000n) } as T;
        case "eth_feeHistory":
          return { oldestBlock: hex(24_499_991n), baseFeePerGas: Array(11).fill(hex(baseFee)), gasUsedRatio: Array(10).fill(0.1), reward: Array(10).fill([hex(GWEI)]) } as T;
        case "eth_maxPriorityFeePerGas":
          return hex(GWEI) as T;
        default:
          throw new Error(`unexpected ${method}`);
      }
    },
  };
  return { reader, calls };
}

test("AUDIT K-1: one endpoint's eth_gasPrice far above the head base fee does not set the signed price",
  { skip: RUN ? false : 'AUDIT K-1: repro, un-skip in step 3' }, async () => {
    const { reader, calls } = skewedReader();
    const planner = new GasPlanner(reader, { maxGas: 3_000_000n, maxGasPriceWei: 200n * GWEI, marginPct: 120, headroomPct: 110 });
    let price: bigint | undefined;
    try {
      price = await planner.price();
    } catch (e) {
      // A refusal is an acceptable fix: the planner noticed the disagreement and did not sign.
      assert.ok(e instanceof GasRefusal, `expected GasRefusal, got ${String(e)}`);
      return;
    }
    // Desired: the price is anchored to the chain (head base fee + tip, with headroom), not to a
    // single eth_gasPrice answer. 4 x base fee leaves room for any sane headroom/tip policy.
    assert.ok(price <= 80n * GWEI,
      `signed gas price ${price / GWEI} gwei was dictated by one eth_gasPrice answer ` +
      `(head base fee 20 gwei; fee sources consulted: ${[...new Set(calls)].join(", ")})`);
  });
