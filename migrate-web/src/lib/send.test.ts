import { expect, test } from "vitest";
import type { Address, Chain, PublicClient, WalletClient } from "viem";
import { MIGRATION_ABI } from "./abi";
import { sendChecked } from "./send";

const ME = "0x1111111111111111111111111111111111111111" as Address;
const SOMEONE_ELSE = "0x2222222222222222222222222222222222222222" as Address;
const MIGRATION = "0x3333333333333333333333333333333333333333" as Address;
const HASH = `0x${"ab".repeat(32)}` as const;

/** A wallet and an RPC that record what they were asked. */
function fakes(o: { walletChain?: number; accounts?: Address[]; status?: "success" | "reverted"; accountsAfterSimulation?: Address[] } = {}) {
  const log: string[] = [];
  let simulated = false;
  const wallet = {
    getChainId: async () => (log.push("getChainId"), o.walletChain ?? 5042),
    getAddresses: async () => (log.push("getAddresses"), simulated && o.accountsAfterSimulation ? o.accountsAfterSimulation : (o.accounts ?? [ME])),
    writeContract: async () => (log.push("writeContract"), HASH),
  } as unknown as WalletClient;
  const read = {
    simulateContract: async () => (log.push("simulate"), (simulated = true), { request: { address: MIGRATION, functionName: "claim", args: [] } }),
    waitForTransactionReceipt: async () => (log.push("receipt"), { status: o.status ?? "success" }),
  } as unknown as PublicClient;
  const args = { read, wallet, chain: { id: 5042 } as Chain, account: ME, address: MIGRATION, abi: MIGRATION_ABI, functionName: "claim", args: [] as const };
  return { log, args };
}

test("R9-35: a wallet on another chain is refused, and nothing is sent", async () => {
  const f = fakes({ walletChain: 1 });
  const r = await sendChecked(f.args);
  expect(r.ok).toBe(false);
  expect(!r.ok && r.message).toMatch(/Your wallet is on chain 1\. Switch it to Arc \(chain 5042\)\. Nothing was sent\./);
  expect(f.log).not.toContain("writeContract");
});

test("R9-35: a mined but reverted receipt is a failure, never ok", async () => {
  const f = fakes({ status: "reverted" });
  const r = await sendChecked(f.args);
  expect(r.ok).toBe(false);
  expect(!r.ok && r.message).toMatch(/mined but reverted/);
  expect(f.log).toContain("writeContract");
  const good = await sendChecked(fakes().args);
  expect(good).toEqual({ ok: true, hash: HASH });
});

test("R9-18: the account is re-read from the wallet right before the send; a switched account sends nothing", async () => {
  const f = fakes({ accounts: [SOMEONE_ELSE] });
  const r = await sendChecked(f.args);
  expect(r.ok).toBe(false);
  expect(!r.ok && r.switched).toBe(true);
  expect(!r.ok && r.message).toMatch(new RegExp(`now ${SOMEONE_ELSE}.*not ${ME}.*Nothing was sent`));
  // The message never tells the new account that an approval "still stands".
  expect(!r.ok && r.message).not.toMatch(/still stands/);
  expect(f.log).not.toContain("writeContract");
  // Read after the simulation, immediately before the wallet is asked: a switch during the simulation is caught too.
  const late = fakes({ accounts: [ME], accountsAfterSimulation: [SOMEONE_ELSE] });
  const r2 = await sendChecked(late.args);
  expect(r2.ok).toBe(false);
  expect(late.log).not.toContain("writeContract");
  expect(late.log.indexOf("getAddresses")).toBeGreaterThan(late.log.indexOf("simulate"));
  // A locked wallet (no account) sends nothing.
  const none = fakes({ accounts: [] });
  expect((await sendChecked(none.args)).ok).toBe(false);
  expect(none.log).not.toContain("writeContract");
});
