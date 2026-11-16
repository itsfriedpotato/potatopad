import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { getAddress, type Hex, type PublicClient } from "viem";
import { ARC_PINS, ARC_PORTAL } from "./migration-checks.js";
import { isPinnedMigration } from "./migration-code.js";
import { LateQuoteRefused, quoteLateClaim } from "./late-quote-lib.js";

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
  assert.equal(staleHeadProblem({ chainId: 31337, headAge: 3_600n, rehearsal: false }), null, "a local chain prints NOT FOR SENDING");
});
