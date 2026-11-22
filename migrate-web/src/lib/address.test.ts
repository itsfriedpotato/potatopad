import { expect, test } from "vitest";
import { parseHolderAddress } from "./address";
import { parseHolderAddress as fromPanel } from "../views/ContractHolder";

const HOLDER = "0xDcAD33Fc4103C52e10c3c0258ee6f2550F5456F5";

test("the address field's parse: strict checksum, lower case accepted, v1's two sentences", () => {
  expect(parseHolderAddress(` ${HOLDER} `)).toEqual({ ok: true, holder: HOLDER });
  expect(parseHolderAddress(HOLDER.toLowerCase())).toEqual({ ok: true, holder: HOLDER });
  expect(parseHolderAddress("0x1234")).toEqual({ ok: false, problem: "That isn't an address." });
  expect(parseHolderAddress(HOLDER.replace("DcAD", "dcAD"))).toEqual({ ok: false, problem: "That address has a wrong checksum: copy it again, or type it all in lower case." });
});

test("the contract-holder panel still exports the same function", () => {
  expect(fromPanel).toBe(parseHolderAddress);
});
