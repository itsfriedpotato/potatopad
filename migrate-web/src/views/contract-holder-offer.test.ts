import { expect, test } from "vitest";
import { getAddress } from "viem";
import { contractHolderOffer, parseHolderAddress } from "./ContractHolder";

const base = {
  eligibility: { kind: "eligible" as const, snapshotBalance: 1_000n, proof: [] as `0x${string}`[] },
  looked: { holder: getAddress("0x00000000000000000000000000000000000000b1"), kind: "contract" as const, deposited: 0n, balance: 1_000n },
  amountText: "",
  migration: getAddress("0x00000000000000000000000000000000000000aa"),
  oldToken: getAddress("0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA"),
  decimals: 18,
  depositOpen: true,
};

test("M1.10 audit: the contract-holder panel offers calls when nothing stands against deposits", () => {
  const o = contractHolderOffer({ ...base, ownerProblem: null });
  expect(o.calls).not.toBeNull();
  expect(o.problem).toBeNull();
});

test("M1.10 audit: under the owner-only verdict (a pending owner) the panel offers no approve or deposit calls, and says why", () => {
  const o = contractHolderOffer({ ...base, ownerProblem: "PENDING_OWNER: 0x…dead could accept ownership of this migration and withdraw the deposits to itself" });
  expect(o.calls).toBeNull();
  expect(o.problem).toMatch(/not offered.*PENDING_OWNER/);
});

test("M1.10 audit round 2: outside the deposit window the panel offers no calls", () => {
  const o = contractHolderOffer({ ...base, depositOpen: false, ownerProblem: null });
  expect(o.calls).toBeNull();
  expect(o.problem).toMatch(/deposit window isn't open/);
});

test("R10-25: a mixed-case address with a wrong checksum gets the checksum sentence; all lower case is accepted", () => {
  const good = "0x50Cb023F47433D4089949c44DB29cE5348585c57";
  expect(parseHolderAddress(good)).toEqual({ ok: true, holder: good });
  expect(parseHolderAddress(good.toLowerCase())).toEqual({ ok: true, holder: good });
  const wrong = good.replace("Cb0", "cB0");
  expect(parseHolderAddress(wrong)).toEqual({ ok: false, problem: "That address has a wrong checksum: copy it again, or type it all in lower case." });
  expect(parseHolderAddress("0x12")).toEqual({ ok: false, problem: "That isn't an address." });
});
