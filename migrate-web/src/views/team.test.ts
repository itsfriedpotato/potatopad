import { expect, test } from "vitest";
import { getAddress } from "viem";
import { runbook } from "./Team";
import type { MigrationState } from "../lib/reads";

const m = (o: Partial<MigrationState>): MigrationState => ({ block: 1n, now: 1_000n, chainId: 5042, phase: 0, owner: getAddress("0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB"), portal: getAddress("0x4B3E00D773BF865804acDb956aFB5993285d50EB"), oldToken: getAddress("0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA"), quoteToken: getAddress("0x3600000000000000000000000000000000000000"), sourcePool: getAddress("0xe59c7FaDA87C866cfFC9261c4E7Cb19848f0F3Db"), poolManager: getAddress("0x8366a39CC670B4001A1121B8F6A443A643e40951"), newToken: "0x0000000000000000000000000000000000000000", depositDuration: 1n, claimDuration: 1n, cancelGrace: 1n, latePenaltyBps: 2500, merkleRoot: `0x${"0".repeat(64)}`, snapshotBlock: 0n, snapshotUri: "", depositEnd: 0n, claimStart: 0n, burnAt: 0n, rateWad: 0n, totalDeposited: 0n, withdrawnAmount: 0n, newTokenDeposited: 0n, outstanding: 0n, totalClaimed: 0n, totalRefunded: 0n, totalLateDeposited: 0n, totalLatePaid: 0n, totalPenaltyHeld: 0n, old: { symbol: "KAIRO", decimals: 18 }, fresh: null, ...o });
const config = { rpcUrl: "x", migration: getAddress("0x00000000000000000000000000000000000000aa"), snapshotUrl: "/p", deployTx: `0x${"ab".repeat(32)}` as `0x${string}`, allowedModules: null, lateRangeText: "", carryOverText: "" };

test("the next command for each phase names the migration, the pins and --plan where a Safe transaction is built", () => {
  const created = runbook(m({ phase: 0 }), config);
  expect(created.next).toMatch(/open-check\.ts .*--migration 0x0{38}aa .*--plan plan\.json/i);
  expect(created.steps.find((s) => s.id === "3")!.status).toBe("next");
  const open = runbook(m({ phase: 1, depositEnd: 500n }), config);
  expect(open.next).toMatch(/bundle-sell\.ts .*--plan plan\.json/);
  expect(open.steps.find((s) => s.id === "5-6")!.status).toBe("next");
  const withdrawn = runbook(m({ phase: 2 }), config);
  expect(withdrawn.next).toMatch(/check-launch\.ts --fee-expected --plan plan\.json/);
  expect(withdrawn.next).toMatch(/plan-step10\.ts .*--plan plan\.json/);
  const claiming = runbook(m({ phase: 3, burnAt: 2_000n }), config);
  expect(claiming.steps.find((s) => s.id === "9")!.status).toBe("done");
  expect(claiming.steps.find((s) => s.id === "10")!.status).toBe("next");
  const cancelled = runbook(m({ phase: 5 }), config);
  expect(cancelled.steps.find((s) => s.id === "9")!.status).toBe("skipped");
  expect(runbook(m({ phase: 4 }), config).steps.find((s) => s.id === "10")!.status).toBe("done");
});
