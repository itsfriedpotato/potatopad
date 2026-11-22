import { expect, test } from "vitest";
import { PHASE } from "./abi";
import { BURN_WARNING_SECONDS, stageOf, tabOf, urgent } from "./stage";

const base = { now: 1_000n, depositEnd: 2_000n, burnAt: 0n };

test("every contract phase maps to one design stage, by the chain's clock", () => {
  expect(stageOf({ ...base, phase: PHASE.Created })).toBe("created");
  expect(stageOf({ ...base, phase: PHASE.Open })).toBe("deposits");
  expect(stageOf({ ...base, phase: PHASE.Open, now: 1_999n })).toBe("deposits");
  // deposit() reverts at block.timestamp >= depositEnd, so the boundary second is already migrating.
  expect(stageOf({ ...base, phase: PHASE.Open, now: 2_000n })).toBe("migrating");
  expect(stageOf({ ...base, phase: PHASE.Withdrawn, now: 1_500n })).toBe("migrating");
  expect(stageOf({ ...base, phase: PHASE.Claiming, now: 5_000n, burnAt: 9_000n })).toBe("claims");
  // burnAll() opens at block.timestamp >= burnAt.
  expect(stageOf({ ...base, phase: PHASE.Claiming, now: 9_000n, burnAt: 9_000n })).toBe("ended");
  expect(stageOf({ ...base, phase: PHASE.Burned, now: 9_500n, burnAt: 9_000n })).toBe("ended");
  expect(stageOf({ ...base, phase: PHASE.Cancelled })).toBe("cancelled");
  expect(stageOf({ ...base, phase: 9 })).toBe("created");
});

test("urgent: only while claims are open, from 14 days before the burn, and it follows a running clock", () => {
  const burnAt = 100n * 86_400n;
  const m = { phase: PHASE.Claiming, depositEnd: 0n, burnAt, now: burnAt - BURN_WARNING_SECONDS - 1n };
  expect(urgent(m)).toBe(false);
  expect(urgent({ ...m, now: burnAt - BURN_WARNING_SECONDS })).toBe(true);
  expect(urgent(m, burnAt - 5n)).toBe(true);
  expect(urgent(m, burnAt)).toBe(false);
  expect(urgent({ ...m, phase: PHASE.Open, depositEnd: burnAt, now: burnAt - 5n })).toBe(false);
  expect(BURN_WARNING_SECONDS).toBe(1_209_600n);
});

test("tabs: Live holds deposits and migrating, Claim holds claims, Ended holds ended and cancelled", () => {
  expect([tabOf("deposits"), tabOf("migrating"), tabOf("claims"), tabOf("ended"), tabOf("cancelled"), tabOf("created")]).toEqual(["live", "live", "claim", "ended", "ended", null]);
});
