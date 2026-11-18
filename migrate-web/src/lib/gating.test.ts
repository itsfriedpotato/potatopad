import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { abi as artifactAbi } from "@contracts-out/ArgusMigration.sol/ArgusMigration.json";
import { PHASE, PHASES } from "./abi";
import { burnAllEarlySentence, burnAllGate, PHASE_CANCELLED, PHASE_CLAIMING, PHASE_OPEN, proofFreeAction } from "./gating";
import { holderPanel } from "../views/panel";

const m = (o: Partial<{ phase: number; now: bigint; depositEnd: bigint; cancelGrace: bigint; burnAt: bigint }> = {}) => ({ phase: PHASE_CLAIMING, now: 100n, depositEnd: 50n, cancelGrace: 30n, burnAt: 1_000n, ...o });
const w = (o: Partial<{ deposited: bigint; claimed: boolean; refunded: boolean }> = {}) => ({ deposited: 5n, claimed: false, refunded: false, ...o });

test("page audit round 2, M-1: claim, refund and cancelStale need no snapshot file", () => {
  expect(proofFreeAction(m(), w())).toBe("claim");
  expect(proofFreeAction(m({ phase: PHASE_CANCELLED }), w())).toBe("refund");
  expect(proofFreeAction(m({ phase: PHASE_OPEN, now: 80n }), null)).toBe("cancelStale");
  expect(proofFreeAction(m({ phase: PHASE_OPEN, now: 79n }), w())).toBeNull();
  expect(proofFreeAction(m(), w({ claimed: true }))).toBeNull();
  expect(proofFreeAction(m({ now: 1_000n }), w())).toBeNull();
  expect(proofFreeAction(m({ phase: PHASE_CANCELLED }), w({ refunded: true }))).toBeNull();
});

test("page audit round 2, M-1: the panel offers the claim when the snapshot file failed, is refused, or hasn't loaded", () => {
  for (const snap of [{ snapshotError: "down" }, { eligibility: { kind: "refused", reason: "x" } as const }, { eligibility: { kind: "not-in-snapshot" } as const }, {}]) {
    const plan = holderPanel({ m: m(), w: w(), eligibility: null, snapshotError: null, ...snap });
    expect(plan.proofFree).toBe("claim");
  }
  // With a verified entry, the full action set is used instead.
  expect(holderPanel({ m: m(), w: w(), eligibility: { kind: "eligible", snapshotBalance: 5n, proof: [] }, snapshotError: null }).full).toBe(true);
});

test("page audit round 3, M-1: with only the owner check failing, the panel offers the claim and never deposit or late claim", () => {
  const plan = holderPanel({ m: m(), w: w(), eligibility: { kind: "eligible", snapshotBalance: 5n, proof: [] }, snapshotError: null, ownerProblem: "PENDING_OWNER: 0xabc" });
  expect(plan.full).toBe(false);
  expect(plan.proofFree).toBe("claim");
});

test("M1.9: burnAll is offered in Claiming from burnAt on, refused with a sentence before, and absent in every other phase", () => {
  expect(burnAllGate({ phase: PHASE_CLAIMING, now: 1_000n, burnAt: 1_000n })).toEqual({ kind: "open" });
  expect(burnAllGate({ phase: PHASE_CLAIMING, now: 2_000n, burnAt: 1_000n })).toEqual({ kind: "open" });
  expect(burnAllGate({ phase: PHASE_CLAIMING, now: 999n, burnAt: 1_000n })).toEqual({ kind: "early", burnAt: 1_000n });
  for (const phase of [0, PHASE_OPEN, 2, 4, PHASE_CANCELLED]) expect(burnAllGate({ phase, now: 2_000n, burnAt: 1_000n })).toBeNull();
  const s = burnAllEarlySentence("2026-12-01 00:00:00 UTC");
  expect(s).toMatch(/^Nothing can be burned yet: the claim window is open until 2026-12-01 00:00:00 UTC, /);
  // Page audit M1.9 round 1, L-1: "Nothing was sent." only after a click.
  expect(s).not.toContain("Nothing was sent.");
  expect(burnAllEarlySentence("2026-12-01 00:00:00 UTC", true)).toMatch(/Nothing was sent\.$/);
});

/**
 * R9-35: the page's phase numbers are the contract's. The order is read from ArgusMigration.sol's own `enum Phase` declaration (Solidity
 * numbers an enum's members from 0 in declaration order), never restated here, and the build's ABI must say phase() returns that enum.
 */
test("R9-35: the phase numbers in gating.ts and abi.ts are the contract's Phase enum, read from its source", () => {
  const source = readFileSync(fileURLToPath(new URL("../../../contracts-migrate/src/ArgusMigration.sol", import.meta.url)), "utf8");
  const body = /\benum\s+Phase\s*\{([^}]*)\}/.exec(source)?.[1];
  expect(body, "ArgusMigration.sol declares enum Phase").toBeTruthy();
  const members = body!.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, "").split(",").map((x) => x.trim()).filter(Boolean);
  expect(members.length).toBeGreaterThanOrEqual(6);
  const phaseFn = (artifactAbi as Array<{ type: string; name?: string; outputs?: Array<{ type: string; internalType?: string }> }>).find((x) => x.type === "function" && x.name === "phase");
  expect(phaseFn?.outputs?.[0]).toMatchObject({ type: "uint8", internalType: "enum ArgusMigration.Phase" });
  expect(PHASE_OPEN).toBe(members.indexOf("Open"));
  expect(PHASE_CLAIMING).toBe(members.indexOf("Claiming"));
  expect(PHASE_CANCELLED).toBe(members.indexOf("Cancelled"));
  expect([...PHASES]).toEqual(members);
  for (const [name, n] of Object.entries(PHASE)) expect(n, name).toBe(members.indexOf(name));
});
