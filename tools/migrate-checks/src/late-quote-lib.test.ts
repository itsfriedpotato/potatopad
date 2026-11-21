import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { getAddress, type Hex, type PublicClient } from "viem";
import { ARC_PINS, ARC_PORTAL } from "./migration-checks.js";
import { isPinnedMigration } from "./migration-code.js";
import { LateQuoteRefused, latePayout, quoteLateClaim } from "./late-quote-lib.js";

const artifact = join(dirname(fileURLToPath(import.meta.url)), "../../../contracts-migrate/out/ArgusMigration.sol/ArgusMigration.json");
const runtime = JSON.parse(readFileSync(artifact, "utf8")).deployedBytecode.object as Hex;
/** The second KAIRO pool (exclusions.kairo.txt): token0 USDC, token1 KAIRO, on another factory, so ArgusMigration's constructor takes it. */
const SECOND_POOL = getAddress("0xCdC0a6E36e775d5070A381e5eAf7C712B81255E7");

const RATE = 1_134_773_627_673_113_795n; // the Arc-fork test's measured rate at ~98% turnout (Portal9Migration.fork.t.sol)
const MIG = getAddress("0x00000000000000000000000000000000000000bb");

/** A migration that answers like the contract: latePayoutOf is the contract's arithmetic unless the test overrides it. */
function fakeMigration(over: Record<string, unknown> = {}, o: { timestamp?: bigint; code?: Hex } = {}): PublicClient {
  const values: Record<string, unknown> = { phase: 3, burnAt: 10n ** 12n, oldToken: ARC_PINS.oldToken, quoteToken: ARC_PINS.quoteToken, sourcePool: ARC_PINS.sourcePool, newToken: getAddress("0x00000000000000000000000000000000000000aa"), latePenaltyBps: 2500, rateWad: RATE, lateReserve: 10n ** 30n, portal: ARC_PORTAL, ...over };
  return {
    getBlock: async () => ({ timestamp: o.timestamp ?? 1_000n }),
    getCode: async () => o.code ?? runtime,
    readContract: async (r: { functionName: string; args?: readonly unknown[] }) => {
      if (r.functionName === "latePayoutOf" && !("latePayoutOf" in values)) {
        const p = latePayout(r.args![0] as bigint, values.rateWad as bigint, values.latePenaltyBps as number);
        return [p.gross, p.payout, p.penalty];
      }
      if (!(r.functionName in values)) throw new Error(`unexpected read ${r.functionName}`);
      return values[r.functionName];
    },
  } as unknown as PublicClient;
}
const q = (client: PublicClient, amount = 10n ** 18n, chainId = 5042) => quoteLateClaim(client, { chainId, migration: MIG, amount, blockNumber: 1n });

test("the build's runtime passes the code pin, so the fake reaches the immutables", () => {
  assert.ok(isPinnedMigration(runtime));
});

test("page audit round 1, M-1 (tools): on Arc, a forged sourcePool behind the pinned runtime is refused, MIGRATION_IMMUTABLES", async () => {
  await assert.rejects(q(fakeMigration({ sourcePool: SECOND_POOL })), (e: unknown) => e instanceof LateQuoteRefused && /MIGRATION_IMMUTABLES: .*sourcePool/.test(String(e)));
  await assert.rejects(q(fakeMigration({ latePenaltyBps: 0 })), (e: unknown) => e instanceof LateQuoteRefused && /latePenaltyBps 0/.test(String(e)));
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

test("HH5: the payout is fixed: floor(floor(amount * rate / 1e18) * 7,500 / 10,000), worked by hand, with no pool read at all", async () => {
  // 10,000,000 KAIRO at the fork's measured rate. Python: g = 10**25 * 1134773627673113795 // 10**18; p = g * 7500 // 10000.
  const r = await q(fakeMigration(), 10_000_000n * 10n ** 18n);
  assert.equal(r.gross, 11_347_736_276_731_137_950_000_000n);
  assert.equal(r.payout, 8_510_802_207_548_353_462_500_000n);
  assert.equal(r.penalty, 2_836_934_069_182_784_487_500_000n);
  assert.equal(r.lateRateWad, 851_080_220_754_835_346n);
  assert.equal(r.payout, 8_510_802_207_548_353_462_500_000n, "the Arc-fork test's carol payout, to the raw unit");
  assert.deepEqual([r.oldToken, r.quoteToken], [ARC_PINS.oldToken, ARC_PINS.quoteToken]);
});

test("HH5: the contract's own latePayoutOf must agree, to the raw unit", async () => {
  await assert.rejects(q(fakeMigration({ latePayoutOf: [1n, 1n, 0n] })), (e: unknown) => e instanceof LateQuoteRefused && /latePayoutOf/.test(String(e)));
});

test("HH5: a draw above the remaining reserve is refused, LATE_RESERVE; exactly the reserve passes", async () => {
  const g = latePayout(10n ** 18n, RATE, 2500).gross;
  await assert.rejects(q(fakeMigration({ lateReserve: g - 1n })), (e: unknown) => e instanceof LateQuoteRefused && /LATE_RESERVE/.test(String(e)));
  assert.equal((await q(fakeMigration({ lateReserve: g }))).gross, g);
});

test("HH5: an amount that pays nothing is refused (the contract's ZeroPayout); one raw unit at rate 2 pays 1", async () => {
  await assert.rejects(q(fakeMigration({ rateWad: 10n ** 18n }), 1n), (e: unknown) => e instanceof LateQuoteRefused && /ZeroPayout/.test(String(e)));
  assert.equal((await q(fakeMigration({ rateWad: 2n * 10n ** 18n }), 1n)).payout, 1n);
});

test("quoteLateClaim refuses a non-positive amount, code that isn't the pin, and a phase other than Claiming", async () => {
  await assert.rejects(q(fakeMigration(), 0n), /must be positive/);
  await assert.rejects(q(fakeMigration({}, { code: "0x6000" })), (e: unknown) => e instanceof LateQuoteRefused && /isn't the audited ArgusMigration/.test(String(e)));
  await assert.rejects(q(fakeMigration({ phase: 2 })), /phase 2/);
  await assert.rejects(q(fakeMigration({ phase: 4 })), /phase 4/);
});

test("on Arc quoteLateClaim refuses a Portal that isn't the pin and each immutable alone; a local chain checks neither", async () => {
  const other = getAddress("0x0000000000000000000000000000000000000c0c");
  await assert.rejects(q(fakeMigration({ portal: other })), LateQuoteRefused);
  for (const k of ["oldToken", "quoteToken", "sourcePool"]) await assert.rejects(q(fakeMigration({ [k]: other })), (e: unknown) => e instanceof LateQuoteRefused && new RegExp(`MIGRATION_IMMUTABLES: .*${k}`).test(String(e)));
  assert.ok((await q(fakeMigration({ portal: other, sourcePool: other }), 10n ** 18n, 31337)).payout > 0n);
});

test("the claim window: open one second before burnAt, closed at it (burnAll's day 90)", async () => {
  assert.ok((await q(fakeMigration({ burnAt: 1_001n }, { timestamp: 1_000n }))).payout > 0n);
  await assert.rejects(q(fakeMigration({ burnAt: 1_000n }, { timestamp: 1_000n })), /claim window closed/);
});
