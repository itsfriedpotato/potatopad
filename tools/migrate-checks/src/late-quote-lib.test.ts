import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { getAddress, keccak256, parseAbi, type Abi, type Address, type Hex, type PublicClient } from "viem";
import { ARC_PINS, ARC_PORTAL } from "./migration-checks.js";
import { isPinnedMigration } from "./migration-code.js";
import { LateQuoteRefused, quoteLateClaim, readV4Pool } from "./late-quote-lib.js";
import { POOL_ABI } from "./pool-state.js";
import { fakeChain } from "./test-support/fake-chain.js";
import { tickAtSqrtRatio } from "./launch-curve.js";
import { sqrtRatioAtTick } from "./v3-math.js";

const HOOK_ABI = parseAbi(["function buyTaxBps() view returns (uint16)", "function currentSurchargeBps(address origin, bool isBuy) view returns (uint256)", "function extsload(bytes32 slot) view returns (bytes32)"]);

const artifact = join(dirname(fileURLToPath(import.meta.url)), "../../../contracts-migrate/out/ArgusMigration.sol/ArgusMigration.json");
const runtime = JSON.parse(readFileSync(artifact, "utf8")).deployedBytecode.object as Hex;
/** The second KAIRO pool (exclusions.kairo.txt): token0 USDC, token1 KAIRO, on another factory, so ArgusMigration's constructor takes it. */
const SECOND_POOL = getAddress("0xCdC0a6E36e775d5070A381e5eAf7C712B81255E7");

function fakeMigration(over: Record<string, unknown>): PublicClient {
  const values: Record<string, unknown> = { phase: 3, burnAt: 10n ** 12n, oldToken: ARC_PINS.oldToken, quoteToken: ARC_PINS.quoteToken, sourcePool: ARC_PINS.sourcePool, poolManager: ARC_PINS.poolManager, newToken: getAddress("0x00000000000000000000000000000000000000aa"), latePenaltyBps: 2500, newTokenPoolKey: [ARC_PINS.quoteToken, getAddress("0x00000000000000000000000000000000000000aa"), 0x800000, 200, getAddress("0x00000000000000000000000000000000000028ec")], portal: ARC_PORTAL, ...over };
  return {
    getBlock: async () => ({ timestamp: 1_000n }),
    getCode: async () => runtime,
    readContract: async (r: { functionName: string }) => {
      if (!(r.functionName in values)) throw new Error(`unexpected read ${r.functionName}`);
      return values[r.functionName];
    },
  } as unknown as PublicClient;
}

test("the build's runtime passes the code pin, so the fake reaches the immutables", () => {
  assert.ok(isPinnedMigration(runtime));
});

test("page audit round 1, M-1 (tools): on Arc, a forged sourcePool behind the pinned runtime is refused, MIGRATION_IMMUTABLES", async () => {
  await assert.rejects(quoteLateClaim(fakeMigration({ sourcePool: SECOND_POOL }), { chainId: 5042, migration: getAddress("0x00000000000000000000000000000000000000bb"), amount: 10n ** 18n, blockNumber: 1n }), (e: unknown) => e instanceof LateQuoteRefused && /MIGRATION_IMMUTABLES: .*sourcePool/.test(String(e)));
  await assert.rejects(quoteLateClaim(fakeMigration({ latePenaltyBps: 0 }), { chainId: 5042, migration: getAddress("0x00000000000000000000000000000000000000bb"), amount: 10n ** 18n, blockNumber: 1n }), (e: unknown) => e instanceof LateQuoteRefused && /latePenaltyBps 0/.test(String(e)));
});

test("tools audit round 2, L-4: on Arc a stale head is refused whether or not --block is given; only --rehearsal output passes", async () => {
  const lib = (await import("./late-quote-lib.js")) as Record<string, unknown>;
  const staleHeadProblem = lib.staleHeadProblem as ((a: { chainId: number; headAge: bigint; rehearsal: boolean }) => string | null) | undefined;
  assert.ok(staleHeadProblem, "late-quote-lib has a stale-head rule that doesn't depend on --block");
  assert.match(staleHeadProblem({ chainId: 5042, headAge: 3_600n, rehearsal: false }) ?? "", /seconds old/);
  assert.equal(staleHeadProblem({ chainId: 5042, headAge: 3_600n, rehearsal: true }), null, "--rehearsal output is marked NOT FOR SENDING");
  assert.equal(staleHeadProblem({ chainId: 5042, headAge: 30n, rehearsal: false }), null);
});

test("R9-18: a fresh head is at most 60 s old, as --block may lag only about 60 s: 61 s is refused, 60 s is allowed", async () => {
  const { MAX_HEAD_AGE_SECONDS, staleHeadProblem } = await import("./late-quote-lib.js");
  assert.equal(MAX_HEAD_AGE_SECONDS, 60n);
  assert.match(staleHeadProblem({ chainId: 5042, headAge: 61n, rehearsal: false }) ?? "", /61 seconds old/);
  assert.equal(staleHeadProblem({ chainId: 5042, headAge: 60n, rehearsal: false }), null);
  assert.equal(staleHeadProblem({ chainId: 5042, headAge: 0n, rehearsal: false }), null);
  assert.equal(staleHeadProblem({ chainId: 5042, headAge: 61n, rehearsal: true }), null, "--rehearsal output is marked NOT FOR SENDING");
  assert.equal(staleHeadProblem({ chainId: 31337, headAge: 61n, rehearsal: false }), null, "a local chain prints NOT FOR SENDING");
  assert.equal(staleHeadProblem({ chainId: 31337, headAge: 3_600n, rehearsal: false }), null, "a local chain prints NOT FOR SENDING");
});

// R9-33: the whole quote on a fake chain. The source pool is the real KAIRO pool's state at block 29,194,401 (its sells are held to a
// real pool.swap there, v3-math.test.ts); the new token's pool is written into a fake PoolManager's storage by this test, laid out the
// way v4-core lays it out; the expected numbers are worked by hand.
const TWO_96 = 79228162514264337593543950336n;
const BLOCK = 2_000n;
const MIGRATION = getAddress("0x00000000000000000000000000000000000a1600");
const NEW_TOKEN = getAddress("0x9000000000000000000000000000000000000009");
const HOOK = getAddress("0x00000000000000000000000000000000000028ec");
const OTHER = getAddress("0x00000000000000000000000000000000000b0b00");
const migrationAbi = JSON.parse(readFileSync(artifact, "utf8")).abi as Abi;
const kairo = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "test-support/kairo-pool-29194401.json"), "utf8"));
const g2 = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../../contracts-migrate/test/fixtures/g2-recovery.json"), "utf8"));

/** v4-core's layout, written out: 32-byte big-endian words, signed values two's complement, keccak256 of key ++ slot (Solidity mappings). */
const w32 = (v: bigint, bits = 256) => (v < 0n ? (1n << BigInt(bits)) + v : v).toString(16).padStart(64, "0");
const slotOf = (key: bigint, base: bigint) => BigInt(keccak256(`0x${w32(key)}${w32(base)}`));
const poolIdOf = (c0: Address, c1: Address, fee: number, spacing: number, hooks: Address) => keccak256(`0x${w32(BigInt(c0))}${w32(BigInt(c1))}${w32(BigInt(fee))}${w32(BigInt(spacing))}${w32(BigInt(hooks))}`);

interface V4Layout {
  sqrtPriceX96: bigint;
  tick: number;
  protocolFee?: number;
  lpFee?: number;
  liquidity: bigint;
  spacing: number;
  ticks: Array<{ tick: number; liquidityNet: bigint }>;
}
/** StateLibrary: pools at slot 6, keyed by PoolId; slot0 = price(160) | tick(24) | protocolFee(24) | lpFee(24); liquidity +3; ticks +4; bitmap +5. */
function writePool(storage: Map<bigint, bigint>, poolId: Hex, p: V4Layout) {
  const state = BigInt(keccak256(`0x${poolId.slice(2)}${w32(6n)}`));
  storage.set(state, p.sqrtPriceX96 | (BigInt(p.tick < 0 ? p.tick + 0x1000000 : p.tick) << 160n) | (BigInt(p.protocolFee ?? 0) << 184n) | (BigInt(p.lpFee ?? 0x800000) << 208n));
  storage.set(state + 3n, p.liquidity | (0xdeadn << 128n)); // the upper half isn't liquidity
  for (const t of p.ticks) {
    const compressed = Math.floor(t.tick / p.spacing);
    const word = slotOf(BigInt(compressed >> 8), state + 5n);
    storage.set(word, (storage.get(word) ?? 0n) | (1n << BigInt(compressed & 255)));
    // Tick.Info's first slot: liquidityGross in the low 128 bits, liquidityNet (int128) in the high 128.
    storage.set(slotOf(BigInt(t.tick), state + 4n), (BigInt(`0x${w32(t.liquidityNet, 128)}`) << 128n) | 12_345n);
  }
}

/** Active liquidity exactly 2^96 at price 1, from two positions, so the buy is the hand-worked one in v4-math.test.ts. */
const Y = 10n ** 20n;
const UNIT_POOL: V4Layout = { sqrtPriceX96: TWO_96, tick: 0, liquidity: TWO_96, spacing: 200, ticks: [{ tick: -887_200, liquidityNet: TWO_96 - Y }, { tick: -600, liquidityNet: Y }, { tick: 600, liquidityNet: -Y }, { tick: 887_200, liquidityNet: -(TWO_96 - Y) }] };

interface QuoteWorld {
  chainId?: number;
  migration?: Record<string, unknown>;
  code?: Hex;
  token1?: Address;
  v4?: V4Layout;
  buyTaxBps?: number;
  surchargeBps?: bigint;
}
function quoteWorld(o: QuoteWorld = {}) {
  const key = [ARC_PINS.quoteToken, NEW_TOKEN, 0x800000, 200, HOOK] as const;
  const values: Record<string, unknown> = { phase: 3, burnAt: 1_000n + BLOCK + 1n, oldToken: ARC_PINS.oldToken, quoteToken: ARC_PINS.quoteToken, sourcePool: ARC_PINS.sourcePool, poolManager: ARC_PINS.poolManager, newToken: NEW_TOKEN, latePenaltyBps: 2500, newTokenPoolKey: key, portal: ARC_PORTAL, ...o.migration };
  const storage = new Map<bigint, bigint>();
  const k = values.newTokenPoolKey as typeof key;
  writePool(storage, poolIdOf(k[0], k[1], k[2], k[3], k[4]), o.v4 ?? UNIT_POOL);
  const bitmap = (word: number) => kairo.initialized.reduce((bits: bigint, t: { tick: number }) => ((t.tick / kairo.tickSpacing) >> 8 === word ? bits | (1n << BigInt((t.tick / kairo.tickSpacing) & 255)) : bits), 0n);
  const poolRead = (fn: string, args: readonly unknown[]) => {
    switch (fn) {
      case "factory": return kairo.factory;
      case "token0": return kairo.token0;
      case "token1": return o.token1 ?? kairo.token1;
      case "fee": return kairo.feePips;
      case "tickSpacing": return kairo.tickSpacing;
      case "liquidity": return BigInt(kairo.liquidity);
      case "slot0": return [BigInt(kairo.sqrtPriceX96), kairo.tick, 0, 1, 1, kairo.feeProtocol, true];
      case "tickBitmap": return bitmap(Number(args[0]));
      case "ticks": {
        const t = kairo.initialized.find((x: { tick: number }) => x.tick === Number(args[0]));
        return t ? [1n, BigInt(t.liquidityNet), 0n, 0n, 0n, 0n, 0, true] : undefined;
      }
    }
  };
  const hookRead = (fn: string, args: readonly unknown[]) => (fn === "buyTaxBps" ? (o.buyTaxBps ?? 100) : fn === "currentSurchargeBps" && args[0] === "0x0000000000000000000000000000000000000000" && args[1] === true ? (o.surchargeBps ?? 0n) : undefined);
  return fakeChain({
    chainId: o.chainId ?? 5042,
    head: BLOCK + 5n,
    contracts: {
      [MIGRATION]: { abi: migrationAbi, code: o.code ?? runtime, read: (fn, _a, block) => (block === BLOCK ? values[fn] : undefined) },
      [values.sourcePool as Address]: { abi: POOL_ABI, code: "0x01", read: poolRead },
      [HOOK]: { abi: HOOK_ABI, code: "0x01", read: hookRead },
      [values.poolManager as Address]: { abi: HOOK_ABI, code: "0x01", storage },
    },
  });
}
const quote = (o: QuoteWorld = {}, a: { amount?: bigint; slippageBps?: number } = {}) => quoteLateClaim(quoteWorld(o).client, { chainId: o.chainId ?? 5042, migration: MIGRATION, amount: a.amount ?? BigInt(g2.sells[0]), blockNumber: BLOCK, slippageBps: a.slippageBps });
const refused = (re: RegExp) => (e: unknown) => e instanceof LateQuoteRefused && re.test(e.message);

test("the whole quote, worked by hand: the fork-measured sell, then the hand-worked buy into a v4 pool laid out by the test", async () => {
  const q = await quote();
  assert.equal(q.usdcOut, BigInt(g2.expectedUsdcOut[0]), "the source pool's sell is the real pool.swap's");
  assert.equal(q.usdcOut, 25_304_101_548n);
  assert.equal(q.tax, 253_041_016n);
  assert.equal(q.netIn, 25_051_060_532n);
  assert.equal(q.newGross, 25_051_060_531n);
  assert.equal(q.payout, 18_788_295_398n);
  assert.equal(q.penalty, 6_262_765_133n);
  assert.equal(q.minUsdcOut, 25_051_060_532n);
  assert.equal(q.minNewOut, 18_414_408_318n);
  assert.deepEqual([q.slippageBps, q.latePenaltyBps, q.buyTaxBps, q.feePips, q.blockNumber, q.amount], [100, 2500, 100, 10_000, BLOCK, BigInt(g2.sells[0])]);
  assert.deepEqual([q.oldToken, q.newToken, q.quoteToken, q.sourcePool, q.migration], [ARC_PINS.oldToken, NEW_TOKEN, ARC_PINS.quoteToken, ARC_PINS.sourcePool, MIGRATION]);
});

test("readV4Pool reads v4-core's layout: slot0's price and a negative tick, the low 128 bits of liquidity, and each side's ticks with signed liquidityNet", async () => {
  const id = poolIdOf(ARC_PINS.quoteToken, NEW_TOKEN, 0x800000, 200, HOOK);
  const storage = new Map<bigint, bigint>();
  const ticks = [{ tick: -887_200, liquidityNet: 5n }, { tick: -12_400, liquidityNet: -(7n * 10n ** 30n) }, { tick: -12_200, liquidityNet: 3n }, { tick: 51_200, liquidityNet: -(2n ** 127n) }, { tick: 887_200, liquidityNet: 2n ** 127n - 1n }];
  writePool(storage, id, { sqrtPriceX96: 123_456_789n << 64n, tick: -12_345, liquidity: 2n ** 128n - 1n, spacing: 200, ticks, protocolFee: 0 });
  const { client } = fakeChain({ chainId: 5042, head: BLOCK, contracts: { [ARC_PINS.poolManager]: { abi: HOOK_ABI, code: "0x01", storage } } });
  const down = await readV4Pool(client, ARC_PINS.poolManager, id, 200, true, BLOCK);
  assert.equal(down.sqrtPriceX96, 123_456_789n << 64n);
  assert.equal(down.tick, -12_345);
  assert.equal(down.liquidity, 2n ** 128n - 1n);
  // -12,345 / 200 floors to -62 (tick -12,400): at or below it for a zeroForOne swap, highest first; above it the other way.
  assert.deepEqual(down.ticks, [ticks[1], ticks[0]]);
  const up = await readV4Pool(client, ARC_PINS.poolManager, id, 200, false, BLOCK);
  assert.deepEqual(up.ticks, [ticks[2], ticks[3], ticks[4]]);
});

test("readV4Pool refuses a missing pool and a protocol fee on the swap's own side only: low 12 bits for zeroForOne, high 12 the other way", async () => {
  const id = poolIdOf(ARC_PINS.quoteToken, NEW_TOKEN, 0x800000, 200, HOOK);
  const at = (p: Partial<V4Layout>) => {
    const storage = new Map<bigint, bigint>();
    writePool(storage, id, { ...UNIT_POOL, ...p });
    return fakeChain({ chainId: 5042, head: BLOCK, contracts: { [ARC_PINS.poolManager]: { abi: HOOK_ABI, code: "0x01", storage } } }).client;
  };
  await assert.rejects(readV4Pool(at({ sqrtPriceX96: 0n }), ARC_PINS.poolManager, id, 200, true, BLOCK), refused(/has no pool/));
  await assert.rejects(readV4Pool(at({ protocolFee: 1 }), ARC_PINS.poolManager, id, 200, true, BLOCK), refused(/protocol fee of 1 pips/));
  await assert.rejects(readV4Pool(at({ protocolFee: 1 << 12 }), ARC_PINS.poolManager, id, 200, false, BLOCK), refused(/protocol fee of 1 pips/));
  assert.equal((await readV4Pool(at({ protocolFee: 1 << 12 }), ARC_PINS.poolManager, id, 200, true, BLOCK)).liquidity, TWO_96);
  assert.equal((await readV4Pool(at({ protocolFee: 1 }), ARC_PINS.poolManager, id, 200, false, BLOCK)).liquidity, TWO_96);
});

test("quoteLateClaim's input refusals: the margin's range and a whole number, and a positive amount", async () => {
  for (const slippageBps of [-1, 10_000, 1.5]) await assert.rejects(quote({}, { slippageBps }), refused(/whole number of bps below 10,000/));
  assert.equal((await quote({}, { slippageBps: 0 })).minNewOut, 18_788_295_398n, "a zero margin asks for the payout itself");
  await assert.rejects(quote({}, { amount: 0n }), refused(/must be positive/));
});

test("quoteLateClaim refuses code that isn't the pin, and a phase other than Claiming", async () => {
  await assert.rejects(quote({ code: "0x6000" }), refused(/isn't the audited ArgusMigration/));
  for (const phase of [2, 4]) await assert.rejects(quote({ migration: { phase } }), refused(new RegExp(`phase ${phase}\\. Late claims need Claiming \\(3\\)`)));
});

test("on Arc quoteLateClaim refuses a Portal that isn't the pin and each immutable alone; a local chain checks neither", async () => {
  await assert.rejects(quote({ migration: { portal: OTHER } }), refused(/^PORTAL_NOT_PINNED/));
  for (const [name, value] of [["oldToken", OTHER], ["quoteToken", OTHER], ["poolManager", OTHER], ["latePenaltyBps", 2_501]] as const) {
    await assert.rejects(quote({ migration: { [name]: value } }), refused(new RegExp(`^MIGRATION_IMMUTABLES: not what R-13 and Y6 pin on Arc: ${name} ${value}$`, "i")), name);
  }
  assert.equal((await quote({ chainId: 31337, migration: { portal: OTHER, latePenaltyBps: 0 } })).payout, 25_051_060_531n, "no penalty on a local chain that set none");
});

test("the claim window: open one second before burnAt, closed at it", async () => {
  const ts = 1_000n + BLOCK;
  assert.ok((await quote({ migration: { burnAt: ts + 1n } })).payout > 0n);
  await assert.rejects(quote({ migration: { burnAt: ts } }), refused(new RegExp(`the claim window closed at ${ts}`)));
});

test("quoteLateClaim refuses an old token that is token0, a sell the pool can't take, and one that sells for nothing", async () => {
  await assert.rejects(quote({ token1: OTHER }), refused(/is token0 of/));
  await assert.rejects(quote({}, { amount: 10n ** 50n }), refused(/source pool can't take all of it/));
  await assert.rejects(quote({}, { amount: 1n }), refused(/sells for nothing/));
});

test("quoteLateClaim refuses a buy the new pool can't take, a zero payout, and a minimum that rounds to zero", async () => {
  await assert.rejects(quote({ v4: { ...UNIT_POOL, liquidity: 0n, ticks: [] } }), refused(/new token's pool can't take all of it/), "unfilled");
  await assert.rejects(quote({ chainId: 31337, migration: { latePenaltyBps: 10_000 } }), refused(/pays nothing after the penalty/), "payout");
  await assert.rejects(quote({}, { amount: 10n ** 20n, slippageBps: 9_999 }), refused(/minimum rounds to zero/), "minimum");
  assert.ok((await quote({}, { amount: 10n ** 20n, slippageBps: 0 })).minNewOut > 0n, "the same amount at a zero margin quotes");
});

test("the hook's live tax and surcharge are the ones quoted", async () => {
  const q = await quote({ buyTaxBps: 250, surchargeBps: 1_000n });
  assert.equal(q.buyTaxBps, 250);
  assert.equal(q.tax, 632_602_539n); // ceil(25,304,101,548 * 0.025) = ceil(632,602,538.7)
  assert.equal(q.surcharge, 2_530_410_154n); // floor(25,304,101,548 * 0.1)
  assert.equal(q.netIn, 25_304_101_548n - 632_602_539n - 2_530_410_154n);
});

test("readV4Pool reads an odd price exactly, starts at the current tick's own word, and walks every word: even and odd, both ways", async () => {
  const id = poolIdOf(ARC_PINS.quoteToken, NEW_TOKEN, 0x800000, 200, HOOK);
  const storage = new Map<bigint, bigint>();
  // Tick 60,000 is compressed 300, word 1. Below it in its own word: 56,000 (compressed 280). Above: 60,200 (word 1), 102,400 (word 2).
  const ticks = [{ tick: -400_000, liquidityNet: 1n }, { tick: 56_000, liquidityNet: 2n }, { tick: 60_200, liquidityNet: -3n }, { tick: 102_400, liquidityNet: -4n }, { tick: 153_600, liquidityNet: 5n }];
  const price = sqrtRatioAtTick(60_000) + 1n;
  assert.equal(price & 1n, 1n);
  writePool(storage, id, { sqrtPriceX96: price, tick: 60_000, liquidity: 77n, spacing: 200, ticks });
  const { client } = fakeChain({ chainId: 5042, head: BLOCK, contracts: { [ARC_PINS.poolManager]: { abi: HOOK_ABI, code: "0x01", storage } } });
  const down = await readV4Pool(client, ARC_PINS.poolManager, id, 200, true, BLOCK);
  assert.equal(down.sqrtPriceX96, price);
  assert.equal(down.tick, 60_000);
  assert.deepEqual(down.ticks, [ticks[1], ticks[0]]);
  const up = await readV4Pool(client, ARC_PINS.poolManager, id, 200, false, BLOCK);
  assert.deepEqual(up.ticks, [ticks[2], ticks[3], ticks[4]]);
});

test("the buy's direction comes from the pool key: USDC as currency0 buys zeroForOne, worked by hand at price 4 (sqrt 2)", async () => {
  // L = 2^96 at sqrtP = 2 * 2^96. zeroForOne: next = ceil(2^192 * 2^97 / (2^192 + a * 2^97)) = 2^97 - 4a + 1 (8a^2 < 2^96 + 2a), out = 4a - 1.
  // oneForZero would pay about a / 4 instead.
  const v4: V4Layout = { sqrtPriceX96: 2n * TWO_96, tick: tickAtSqrtRatio(2n * TWO_96), liquidity: TWO_96, spacing: 200, ticks: [{ tick: -887_200, liquidityNet: TWO_96 }, { tick: 887_200, liquidityNet: -TWO_96 }] };
  const q = await quote({ v4 });
  assert.equal(q.netIn, 25_051_060_532n);
  assert.equal(q.newGross, 4n * 25_051_060_532n - 1n);
});
