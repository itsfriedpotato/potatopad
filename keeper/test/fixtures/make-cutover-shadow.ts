/**
 * Generates test/fixtures/cutover-shadow.json (committed): a small chain and Global Keeper history that exercise
 * every category of scripts/cutover-compare.ts shadow. Re-run only to change the fixture:
 *   node test/fixtures/make-cutover-shadow.ts
 * Every address is synthetic. Block b has timestamp T0 + 60·(b − 100) seconds (wider than the default 120 s skew, so the edges are tested).
 */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { encodeAbiParameters, encodeFunctionData, keccak256, parseAbiParameters, toEventSelector } from "viem";
import type { Hex } from "viem";
import { P6P7_EVENTS } from "../../src/modules/p6p7/actions.ts";
import { ACTIONS } from "../../src/modules/p8/abi.ts";
import { AGGREGATE3 } from "../../src/core/rpc/multicall.ts";

const a = (n: number) => ("0x" + n.toString(16).padStart(40, "0")) as Hex;
const word = (n: bigint) => n.toString(16).padStart(64, "0");
const T0 = 1_791_500_000; // seconds; 2026-10-09
const W1 = a(0xa11), W2 = a(0xa12), MC = "0xca11bde05977b3631167028862be2a173976ca11";
const launch = (i: number) => ({ token: a(0x7000 + i), locker: a(0x1000 + i), splitter: a(0x2000 + i), creator: a(0x3000 + i) });
const A = launch(1), B = launch(2), C = launch(3);
const D = { token: a(0x8001), escrow: a(0x8101), burn: a(0x8201), liquidity: a(0x8301), lock: a(0x8401) };
const UNKNOWN = a(0xeeee);
const collect = "0xe5225381", distribute = "0xe4fc6b6d";
const claim = (who: Hex) => ("0x1e83409a" + who.slice(2).padStart(64, "0")) as Hex;
const ev = {
  collect: (to: Hex, x = 5n, y = 7n) => ({ address: to, topics: [P6P7_EVENTS.collect, "0x" + word(1n)], data: "0x" + word(x) + word(y) }),
  distribute: (to: Hex) => ({ address: to, topics: [P6P7_EVENTS.distribute], data: "0x" + word(1n) + word(2n) + word(3n) + word(4n) }),
  claim: (to: Hex, creator: Hex) => ({ address: to, topics: [P6P7_EVENTS.claim, "0x" + creator.slice(2).padStart(64, "0"), "0x" + word(9n)], data: "0x" + word(11n) }),
};
const treasury = ACTIONS.find((e) => e.type === "event" && e.name === "TreasuryClaimed")!;

interface Tx { from: Hex; nonce: number; block: number; to: Hex | null; input: Hex; status: 0 | 1; gasUsed: number; logs: { address: Hex; topics: string[]; data: string }[] }
const txs: Tx[] = [
  // Before the window (block 99): excluded by the nonce bounds.
  { from: W1, nonce: 5, block: 99, to: A.locker, input: collect, status: 1, gasUsed: 61_000, logs: [ev.collect(A.locker)] },
  // matched: collect A, direct.
  { from: W1, nonce: 6, block: 101, to: A.locker, input: collect, status: 1, gasUsed: 60_000, logs: [ev.collect(A.locker)] },
  // Two sends in one block: matched distribute B; missed claim(creator) B (no Global Keeper episode).
  { from: W1, nonce: 7, block: 103, to: B.splitter, input: distribute, status: 1, gasUsed: 96_000, logs: [ev.distribute(B.splitter)] },
  { from: W1, nonce: 8, block: 103, to: B.splitter, input: claim(B.creator), status: 1, gasUsed: 40_000, logs: [ev.claim(B.splitter, B.creator)] },
  // A Multicall3 bundle: collect A proves nothing (zero amounts: a no-op), collect C proves (matched).
  { from: W2, nonce: 0, block: 105, to: MC, status: 1, gasUsed: 130_000,
    input: encodeFunctionData({ abi: AGGREGATE3, functionName: "aggregate3", args: [[A.locker, C.locker].map((target) => ({ target, allowFailure: true, callData: collect as Hex }))] }),
    logs: [ev.collect(A.locker, 0n, 0n), ev.collect(C.locker)] },
  // Reverted distribute C.
  { from: W2, nonce: 1, block: 107, to: C.splitter, input: distribute, status: 0, gasUsed: 30_000, logs: [] },
  // collect() on an address the Global Keeper does not know: unclassified.
  { from: W2, nonce: 2, block: 110, to: UNKNOWN, input: collect, status: 1, gasUsed: 55_000, logs: [] },
  // P8 claimTreasury on D's escrow: not compared (the Global Keeper runs P8 as MONITOR).
  { from: W1, nonce: 9, block: 112, to: D.escrow, input: encodeFunctionData({ abi: ACTIONS, functionName: "claimTreasury" }), status: 1, gasUsed: 45_000,
    logs: [{ address: D.escrow, topics: [toEventSelector(treasury)], data: "0x" + word(100n) }] },
  // A foreign transaction in a window block from another sender: never listed.
  { from: a(0xbad), nonce: 0, block: 104, to: A.locker, input: collect, status: 1, gasUsed: 60_000, logs: [ev.collect(A.locker)] },
  // After the window (block 121): excluded.
  { from: W2, nonce: 3, block: 121, to: C.locker, input: collect, status: 1, gasUsed: 60_000, logs: [ev.collect(C.locker)] },
];
const hashOf = (t: Tx) => keccak256(encodeAbiParameters(parseAbiParameters("address,uint256"), [t.from, BigInt(t.nonce)]));
const blocks = Array.from({ length: 23 }, (_, i) => 99 + i).map((number) => ({
  number, timestamp: T0 + 60 * (number - 100),
  transactions: txs.filter((t) => t.block === number).map((t) => ({ hash: hashOf(t), from: t.from, to: t.to, nonce: t.nonce, input: t.input })),
}));
const receipts = Object.fromEntries(txs.map((t) => [hashOf(t), { status: t.status, gasUsed: t.gasUsed, logs: t.logs }]));
/** Nonce of each wallet before block 99. */
const baseNonce = { [W1]: 5, [W2]: 0, [a(0xbad)]: 0 };
const ms = (b: number) => (T0 + 60 * (b - 100)) * 1000;
// Global Keeper history (target_history rows) for the window 100..120.
const episodes = [
  { target_id: 11, module: "p6p7", kind: "collect", token: A.token, opened_at: ms(95), last_seen_at: ms(100), first_value_usd: 0.4, max_value_usd: 0.5, closed_at: ms(102) },
  { target_id: 12, module: "p6p7", kind: "distribute", token: B.token, opened_at: ms(90), last_seen_at: ms(102), first_value_usd: 3, max_value_usd: 3.5, closed_at: ms(104) },
  { target_id: 13, module: "p6p7", kind: "collect", token: C.token, opened_at: ms(100), last_seen_at: ms(104), first_value_usd: 1, max_value_usd: 1.2, closed_at: ms(106) },
  // extra: open through the window, never served by the old keeper.
  { target_id: 14, module: "p6p7", kind: "distribute", token: A.token, opened_at: ms(102), last_seen_at: ms(118), first_value_usd: 7, max_value_usd: 9.25, closed_at: null },
  // Closed before the window starts: neither matched nor extra.
  { target_id: 9, module: "p6p7", kind: "claim", token: B.token, opened_at: ms(60), last_seen_at: ms(70), first_value_usd: 2, max_value_usd: 2, closed_at: ms(80) },
];
export const FIXTURE = {
  note: "Generated by test/fixtures/make-cutover-shadow.ts; synthetic addresses. Window 100..120.",
  wallets: [W1, W2], window: { fromBlock: 100, toBlock: 120 }, coverageFrom: ms(50),
  registry: { p6p7: [A, B, C].map((l) => ({ ...l, portal: "0xa5628a11c412596e1f63b75a2c0284f843c549d6" })),
    p8: [{ ...D, portal: a(0x8000) }] },
  baseNonce, blocks, receipts, episodes,
  expected: { matched: 3, missed: 1, unclassified: 1, noop: 1, reverted: 1, notCompared: 1, extra: 1, oldTxs: 7, oldDuties: 7 },
};
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  writeFileSync(fileURLToPath(new URL("./cutover-shadow.json", import.meta.url)), JSON.stringify(FIXTURE, null, 1) + "\n");
}
