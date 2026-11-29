import { expect, test } from "vitest";
import { burnView, resolveWalletView } from "../../lib/view";
import { afterSend, flowInput, FLOW_STAGES, FLOW_START, type FlowState } from "./Flow";

/**
 * The walk-through is the app's own resolver fed a sample state, so each step must land on the design's screen for it. These hold the
 * path a holder takes, and the two ways through it: depositing on time, and not depositing and claiming with the balance check.
 */
const id = (s: FlowState) => resolveWalletView(flowInput(s)).id;
const button = (s: FlowState) => resolveWalletView(flowInput(s)).button;

test("it opens on deposits, not connected, and Connect is the only thing offered", () => {
  expect(id(FLOW_START)).toBe("B1");
  expect(button(FLOW_START)?.kind).toBe("connect");
});

test("the on-time path: connect, deposit, wait, claim, claimed", () => {
  let s: FlowState = { ...FLOW_START, connected: true };
  expect(id(s)).toBe("B4");
  const deposit = button(s);
  expect(deposit).toMatchObject({ kind: "send", action: "deposit" });
  // The deposit asks for an exact approval first, then the deposit: the walk-through shows both steps.
  expect(resolveWalletView(flowInput(s)).signs.map((sign) => sign.call)).toEqual(["approve", "deposit"]);
  s = afterSend(s, "deposit");
  expect(id(s)).toBe("B8");
  expect(resolveWalletView(flowInput(s)).show.txLink).not.toBeNull();
  s = { ...s, stage: "migrating" };
  expect(id(s)).toBe("C1");
  expect(button(s)).toBeNull();
  s = { ...s, stage: "claims" };
  expect(id(s)).toBe("D1");
  expect(button(s)).toMatchObject({ kind: "send", action: "claim" });
  s = afterSend(s, "claim");
  expect(id(s)).toBe("D3");
});

test("the path of a holder who did not deposit: it waits, then claims with the balance check", () => {
  let s: FlowState = { ...FLOW_START, connected: true, stage: "migrating" };
  expect(id(s)).toBe("C2");
  s = { ...s, stage: "claims" };
  expect(id(s)).toBe("D4");
  expect(button(s)).toMatchObject({ kind: "send", action: "lateClaim" });
  s = afterSend(s, "lateClaim");
  expect(id(s)).toBe("D7");
});

test("ended: the burn is offered, and after it the section says it is done", () => {
  const s: FlowState = { ...FLOW_START, connected: true, deposited: true, claimed: true, stage: "ended" };
  expect(id(s)).toBe("F1");
  expect(burnView(flowInput(s).m!, flowInput(s).session)?.id).toBe("F2");
  const burned = { ...s, burned: true };
  expect(burnView(flowInput(burned).m!, flowInput(burned).session)?.id).toBe("F3");
});

test("every stage resolves for a wallet that is not connected, and a send the stage does not offer changes nothing", () => {
  for (const stage of FLOW_STAGES) expect(resolveWalletView(flowInput({ ...FLOW_START, stage })).button?.kind ?? "none", stage).toMatch(/connect|none|trade/);
  const migrating: FlowState = { ...FLOW_START, connected: true, stage: "migrating" };
  expect(afterSend(migrating, "deposit")).toBe(migrating);
  expect(afterSend(migrating, "claim")).toBe(migrating);
  const open: FlowState = { ...FLOW_START, connected: true };
  expect(afterSend(open, "claim")).toBe(open);
});

test("a deposit raises the share deposited by exactly the holder's amount", () => {
  const before = flowInput({ ...FLOW_START, connected: true }).m!.totalDeposited;
  const after = flowInput({ ...FLOW_START, connected: true, deposited: true }).m!.totalDeposited;
  expect(after - before).toBe(flowInput(FLOW_START).m ? 421_112_090_000_000_000_000_000n : 0n);
});
