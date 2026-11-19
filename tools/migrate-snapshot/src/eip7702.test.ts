import assert from "node:assert/strict";
import { test } from "node:test";
import type { Hex } from "viem";
import { eip7702Delegate } from "./lib.js";

const DEL = "000000000000000000000000000000000000dead"; // 20 bytes
const code = (s: string) => `0x${s}` as Hex;

test("R9-22: exactly 0xef0100 + 20 bytes is a delegated EOA, reported apart from contracts; anything else is not", () => {
  assert.equal(eip7702Delegate(code(`ef0100${DEL}`)), "0x000000000000000000000000000000000000dEaD");
  assert.equal(eip7702Delegate(code(`EF0100${DEL.toUpperCase()}`)), "0x000000000000000000000000000000000000dEaD", "upper-case hex");
  assert.equal(eip7702Delegate(code(`ef0100${DEL}00`)), null, "one byte longer: a contract");
  assert.equal(eip7702Delegate(code(`ef0100${DEL.slice(2)}`)), null, "one byte short");
  assert.equal(eip7702Delegate(code(`ef0200${DEL}`)), null, "another prefix");
  assert.equal(eip7702Delegate(code("6080604052")), null, "ordinary runtime code");
  assert.equal(eip7702Delegate("0x"), null);
  assert.equal(eip7702Delegate(undefined), null);
});
