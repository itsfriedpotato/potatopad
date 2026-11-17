import { expect, test } from "vitest";
import { demoAccounts, loopbackRpc } from "./wallet";

test("M1.9: the demo wallet only accepts a loopback RPC", () => {
  expect(loopbackRpc("http://127.0.0.1:8545")).toBe("http://127.0.0.1:8545");
  expect(loopbackRpc("http://localhost:8545")).toBe("http://localhost:8545");
  for (const bad of [undefined, "", "https://127.0.0.1:8545", "http://10.0.0.1:8545", "https://rpc.example", "http://127.0.0.1.example:80"]) expect(loopbackRpc(bad)).toBeNull();
});

test("M1.9: demo accounts must be addresses", () => {
  expect(demoAccounts({ VITE_DEMO_ACCOUNTS: JSON.stringify([{ label: "a", address: "0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB" }, { label: "b", address: "nope" }]) })).toHaveLength(1);
  expect(demoAccounts({ VITE_DEMO_ACCOUNTS: "{" })).toEqual([]);
});
