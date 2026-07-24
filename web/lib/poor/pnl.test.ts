import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  NATIVE,
  computeStats,
  tierFor,
  type RawTransfer,
  type TierThresholds,
} from "./classify";

const W = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const WETH = "0x0bd7d308f8e1639fab988df18a8011f41eacad73";
const POOL = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const OTHER = "0xcccccccccccccccccccccccccccccccccccccccc";
const TOKEN_A = "0x1111111111111111111111111111111111111111";
const TOKEN_B = "0x2222222222222222222222222222222222222222";
const E18 = 10n ** 18n;

let block = 100;
let txN = 0;
function leg(partial: Omit<RawTransfer, "txHash" | "blockNumber"> & { tx?: string; block?: number }): RawTransfer {
  const { tx, block: b, ...rest } = partial;
  return { txHash: tx ?? `0xtx${txN}`, blockNumber: b ?? block, ...rest };
}

/** A buy: wallet sends `eth` (native or WETH), receives `tokens`. */
function buyTx(token: string, ethAmt: bigint, tokenAmt: bigint, viaWeth = false): RawTransfer[] {
  txN++;
  return [
    leg({ token: viaWeth ? WETH : NATIVE, from: W, to: POOL, value: ethAmt }),
    leg({ token, from: POOL, to: W, value: tokenAmt }),
  ];
}

/** A sell: wallet sends tokens, receives ETH (router-unwrap style: native leg in). */
function sellTx(token: string, ethAmt: bigint, tokenAmt: bigint): RawTransfer[] {
  txN++;
  return [
    leg({ token, from: W, to: POOL, value: tokenAmt }),
    leg({ token: NATIVE, from: POOL, to: W, value: ethAmt }),
  ];
}

const PRICES = new Map<string, bigint>([
  [TOKEN_A, 10n ** 9n], // 1e-9 WETH per token
  [TOKEN_B, 10n ** 12n], // 1e-6 WETH per token
]);

describe("computeStats", () => {
  it("counts buys and sells with correct cashflow directions", () => {
    const transfers = [
      ...buyTx(TOKEN_A, 2n * E18, 1000n * E18),
      ...buyTx(TOKEN_B, 1n * E18, 500n * E18),
      ...sellTx(TOKEN_A, 1n * E18, 1000n * E18),
    ];
    const s = computeStats(W, transfers, PRICES);
    assert.equal(s.trades, 3);
    assert.equal(s.spentWeth, 3n * E18);
    assert.equal(s.receivedWeth, 1n * E18);
    assert.equal(s.realizedWeth, -2n * E18);
  });

  it("captures sells that pay out native ETH (router-unwrap path)", () => {
    // The whole reason this classifier exists: pool Swap recipient heuristics
    // miss these; the native leg must make them visible.
    const transfers = [
      ...buyTx(TOKEN_A, 5n * E18, 2000n * E18),
      ...sellTx(TOKEN_A, 4n * E18, 2000n * E18),
    ];
    const s = computeStats(W, transfers, PRICES);
    assert.equal(s.receivedWeth, 4n * E18);
    assert.equal(s.realizedWeth, -1n * E18);
  });

  it("WETH legs work the same as native legs", () => {
    const transfers = [
      ...buyTx(TOKEN_A, 2n * E18, 1000n * E18, true),
      ...sellTx(TOKEN_A, 1n * E18, 1000n * E18),
    ];
    const s = computeStats(W, transfers, PRICES);
    assert.equal(s.trades, 2);
    assert.equal(s.spentWeth, 2n * E18);
  });

  it("airdrops are not trades and count as 0-cost holdings (conservative)", () => {
    const transfers = [
      ...buyTx(TOKEN_A, 1n * E18, 1000n * E18),
      leg({ token: TOKEN_B, from: OTHER, to: W, value: 10_000n * E18 }), // airdrop
    ];
    const s = computeStats(W, transfers, PRICES);
    assert.equal(s.trades, 1);
    // 10k TOKEN_B * 1e-6 = 0.01 ETH of free value, plus 1000 TOKEN_A * 1e-9
    assert.equal(s.holdingsWeth, 10n ** 16n + 10n ** 12n);
  });

  it("plain ETH transfers are not trades", () => {
    const transfers = [
      leg({ token: NATIVE, from: OTHER, to: W, value: 3n * E18 }),
      ...buyTx(TOKEN_A, 1n * E18, 1000n * E18),
    ];
    const s = computeStats(W, transfers, PRICES);
    assert.equal(s.trades, 1);
    assert.equal(s.spentWeth, 1n * E18);
  });

  it("values remaining holdings at the given prices; unsold inventory counts", () => {
    const transfers = [
      ...buyTx(TOKEN_B, 1n * E18, 2_000_000n * E18), // 2M TOKEN_B @ 1e-6 = 2 ETH
    ];
    const s = computeStats(W, transfers, PRICES);
    assert.equal(s.holdingsWeth, 2n * E18);
    assert.equal(s.totalPnlWeth, 1n * E18); // -1 realized + 2 holdings
  });

  it("tokens without a price count as zero-value holdings", () => {
    const transfers = [...buyTx(TOKEN_A, 1n * E18, 1000n * E18)];
    const s = computeStats(W, transfers, new Map());
    assert.equal(s.holdingsWeth, 0n);
  });

  it("tracks firstSeenBlock from the earliest transfer", () => {
    const a = buyTx(TOKEN_A, 1n * E18, 1n * E18);
    block += 500;
    const b = buyTx(TOKEN_A, 1n * E18, 1n * E18);
    const s = computeStats(W, [...b, ...a], PRICES); // out of order on purpose
    assert.equal(s.firstSeenBlock, 100);
  });
});

describe("tierFor", () => {
  const T: TierThresholds = { minTrades: 3, poorMaxWethWei: E18, minAgeBlocks: 1000 };
  const poorStats = {
    address: W,
    trades: 5,
    spentWeth: 3n * E18,
    receivedWeth: 2n * E18,
    realizedWeth: -1n * E18,
    holdingsWeth: 0n,
    totalPnlWeth: -1n * E18,
    firstSeenBlock: 100,
    balances: new Map<string, bigint>(),
  };

  it("qualifies an established losing trader", () => {
    assert.equal(tierFor(poorStats, T, 5000), 1);
  });

  it("rejects below the trade floor", () => {
    assert.equal(tierFor({ ...poorStats, trades: 2 }, T, 5000), 0);
  });

  it("rejects above the PnL ceiling (whale)", () => {
    assert.equal(tierFor({ ...poorStats, totalPnlWeth: 2n * E18 }, T, 5000), 0);
  });

  it("rejects wallets that are too new (sybil floor)", () => {
    assert.equal(tierFor(poorStats, T, 500), 0);
    // boundary: exactly minAgeBlocks old qualifies
    assert.equal(tierFor(poorStats, T, 1100), 1);
  });

  it("rejects wallets with no history at all", () => {
    assert.equal(tierFor({ ...poorStats, firstSeenBlock: 0 }, T, 5000), 0);
  });

  it("a rich-in-profit wallet with holdings over the ceiling is out", () => {
    assert.equal(tierFor({ ...poorStats, totalPnlWeth: E18 + 1n }, T, 5000), 0);
    assert.equal(tierFor({ ...poorStats, totalPnlWeth: E18 }, T, 5000), 1); // boundary inclusive
  });
});
