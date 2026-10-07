/**
 * The soak harness's own correctness (keeper/soak/lib), against a real local anvil with the soak mocks.
 * Overnight soak 2026-10-06/07 (soak/REPORT_2026-10-06.md, overnight addendum): 6 of its 8 H findings were
 * registry reorgs that never applied, 1 was a no-op caused by the harness's own reorg, and the owed work
 * left after the drain was a dividend to a holder whose mint the harness's reorg had dropped. These tests
 * reproduce each mechanism and pin the harness fixes. Harness only: no keeper process, no key but anvil's.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Address } from "viem";
import { keccak256, toHex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { abiOf, SoakAnvil, Workload } from "../soak/lib/chain.ts";
import { applyRegistryReorg, rawHead } from "../soak/lib/reorg.ts";
import type { ReorgRead } from "../soak/lib/reorg.ts";
import { owedReport } from "../soak/lib/accounting.ts";

async function rig() {
  const anvil = await SoakAnvil.start(1);
  const w = new Workload(anvil);
  const d = await w.deploy();
  const read: ReorgRead = {
    positionIdOf: async token => (await w.read<{ positionId: bigint }>(d.portal, "SoakPortal", "launches", [token])).positionId,
    launchCount: () => w.read<bigint>(d.portal, "SoakPortal", "launchCount"),
    tokenAt: i => w.read<Address>(d.portal, "SoakPortal", "tokenAt", [i]),
  };
  const receiptBlock = async (token: Address) => {
    const logs = await w.pub.getLogs({ address: d.portal, fromBlock: BigInt(d.deploymentBlock), toBlock: "latest" });
    const log = logs.find(x => x.topics[1] && `0x${x.topics[1].slice(26)}`.toLowerCase() === token)!;
    return Number(log.blockNumber);
  };
  return { anvil, w, d, read, receiptBlock };
}

test("soak harness: the head the harness reads is never viem's cached block number (overnight: 6 of 20 reorgs misapplied)", async () => {
  const { anvil, w } = await rig();
  try {
    await anvil.rpc("evm_setIntervalMining", [0]);
    for (let i = 0; i < 5; i++) {
      await w.pub.getBlockNumber();                  // would fill a 4 s cache with the default cacheTime
      await anvil.rpc("evm_mine");
      assert.equal(Number(await w.pub.getBlockNumber()), await rawHead(anvil), `read ${i}`);
    }
  } finally { anvil.stop(); }
});

for (const kind of ["replace", "record"] as const) {
  test(`soak harness: a ${kind} reorg from a stale head is detected as not applied, then retried from the real head`, async () => {
    const { anvil, w, read, receiptBlock } = await rig();
    try {
      const salt = w.nextSalt();
      const l = (await w.launch(salt, 1018n))!;
      await anvil.rpc("evm_setIntervalMining", [0]);
      await anvil.rpc("evm_mine");                    // the head moves one block past the launch, as overnight
      const launchBlock = await receiptBlock(l.token);
      const newPosition = kind === "replace" ? 2018n : 3018n;
      const replacement = kind === "replace" ? w.launchTx(w.nextSalt(), newPosition) : w.launchTx(salt, newPosition);
      let calls = 0;
      // First read returns the launch block (stale by one): the overnight failure, exactly.
      const out = await applyRegistryReorg(anvil, read, { kind, token: l.token, launchBlock, replacement, newPosition }, { readHead: async () => calls++ === 0 ? launchBlock : rawHead(anvil) });
      assert.equal(out.attempts.length, 2);
      assert.equal(out.attempts[0]!.ok, false, "attempt 1 reorged the block after the launch; it must not count");
      assert.equal(out.attempts[0]!.launchBlockHashAfter, out.attempts[0]!.launchBlockHashBefore);
      assert.equal(out.attempts[0]!.check.positionIdNow, "1018", "the launch is still live with its original record, as overnight");
      assert.equal(out.applied, true);
      assert.equal(out.attempts[1]!.depth, 2);
      assert.equal(await read.positionIdOf(l.token), kind === "replace" ? 0n : newPosition);
      if (kind === "replace") assert.equal(await read.positionIdOf(out.fresh!), newPosition);
      assert.equal(await read.launchCount(), 1n, "the misapplied attempt's stray launch is gone too");
    } finally { anvil.stop(); }
  });
}

test("soak harness: a reorg that never applies is reported not applied (a harness error), with every attempt", async () => {
  const { anvil, w, read, receiptBlock } = await rig();
  try {
    const salt = w.nextSalt();
    const l = (await w.launch(salt, 1001n))!;
    await anvil.rpc("evm_setIntervalMining", [0]);
    await anvil.rpc("evm_mine");
    const launchBlock = await receiptBlock(l.token);
    const out = await applyRegistryReorg(anvil, read, { kind: "record", token: l.token, launchBlock, replacement: w.launchTx(salt, 3001n), newPosition: 3001n }, { readHead: async () => launchBlock });
    assert.equal(out.applied, false);
    assert.equal(out.attempts.length, 3);
    assert.ok(out.attempts.every(x => !x.ok));
  } finally { anvil.stop(); }
});

test("soak harness: from the real head both reorg kinds apply on the first attempt", async () => {
  const { anvil, w, read, receiptBlock } = await rig();
  try {
    for (const kind of ["replace", "record"] as const) {
      const salt = w.nextSalt();
      const l = (await w.launch(salt, 1005n))!;
      await anvil.rpc("evm_setIntervalMining", [0]);
      await anvil.rpc("evm_mine"); await anvil.rpc("evm_mine");
      const launchBlock = await receiptBlock(l.token);
      const newPosition = kind === "replace" ? 2005n : 3005n;
      const out = await applyRegistryReorg(anvil, read, { kind, token: l.token, launchBlock, replacement: kind === "replace" ? w.launchTx(w.nextSalt(), newPosition) : w.launchTx(salt, newPosition), newPosition });
      assert.equal(out.applied, true, kind);
      assert.equal(out.attempts.length, 1, kind);
      assert.equal(out.attempts[0]!.depth, 3, kind);
      await anvil.rpc("evm_setIntervalMining", [1]);
      w.resyncNonces();
    }
  } finally { anvil.stop(); }
});

test("soak harness: quiesce waits for every in-flight workload operation and transaction", async () => {
  const { anvil, w } = await rig();
  try {
    const l = (await w.launch())!;
    const ops = [];
    for (let i = 0; i < 12; i++) ops.push(i % 3 === 0 ? w.dividend(l) : i % 3 === 1 ? w.fundCrank(l) : w.creator(l));
    await w.quiesce(30_000);
    const addr = w.sender.account!.address;
    assert.equal(await anvil.rpc<string>("eth_getTransactionCount", [addr, "pending"]), await anvil.rpc<string>("eth_getTransactionCount", [addr, "latest"]));
    await Promise.all(ops);
  } finally { anvil.stop(); }
});

test("soak harness: an orphaned block's dropped accrual turns a correct claim into a no-op (overnight finding 7 mechanism)", async () => {
  const { anvil, w } = await rig();
  try {
    const l = (await w.launch())!;
    await anvil.rpc("evm_setIntervalMining", [0]);
    await w.creator(l); await anvil.rpc("evm_mine");       // block H: the workload accrues a creator leg
    assert.equal(await w.read<bigint>(l.escrow, "SoakEscrow", "legOwedRaw", [0n]), 5000n);
    // A keeper planning on H would claim now. The harness reorgs H away and anvil drops the accrual.
    await anvil.rpc("anvil_reorg", [1, []]);
    w.resyncNonces();
    assert.equal(await w.read<bigint>(l.escrow, "SoakEscrow", "legOwedRaw", [0n]), 0n, "anvil dropped the orphaned accrual");
    // The claim as the keeper would send it (any caller works on the mock).
    await w.deployer.writeContract({ address: l.escrow, abi: abiOf("SoakEscrow"), functionName: "claimCreatorLeg", args: [0n, 0n], account: w.deployer.account!, chain: w.deployer.chain, gas: 200_000n });
    await anvil.rpc("evm_mine");
    assert.equal(await w.read<bigint>(l.escrow, "SoakEscrow", "noops", []), 1n);
  } finally { anvil.stop(); }
});

test("soak harness: a dropped mint with a surviving accrue is classified harness-orphaned, quarantined work separately, the rest active", async () => {
  const { anvil, w } = await rig();
  try {
    const a = (await w.launch())!, b = (await w.launch())!, c = (await w.launch())!;
    // Reproduce the overnight mechanism: the workload's first dividend to a new holder (mint, then accrue) mines in
    // block H; the harness reorgs H away and anvil drops both. The workload still lists the holder, so every later
    // dividend() that picks it accrues with no mint: owed to a holder that never received a Transfer.
    await anvil.rpc("evm_setIntervalMining", [0]);
    const holder = privateKeyToAccount(keccak256(toHex("orphan-holder"))).address.toLowerCase() as Address;
    w.holdersByToken.set(a.token, new Set([holder]));
    await w.write("transfer", a.token, "SoakToken", "mint", [holder, 10n ** 18n]);
    await w.write("dividend", a.escrow, "SoakEscrow", "accrueDividend", [holder, 1000n]);
    await anvil.rpc("evm_mine");
    await anvil.rpc("anvil_reorg", [1, []]);
    w.resyncNonces();
    await w.write("dividend", a.escrow, "SoakEscrow", "accrueDividend", [holder, 1234n]);  // a later pick of the same holder
    await w.fundCrank(b);
    await w.creator(c);
    await anvil.rpc("evm_mine");
    assert.equal(await w.read<bigint>(a.token, "SoakToken", "balanceOf", [holder]), 0n, "the mint is not canonical");
    assert.equal(await w.read<bigint>(a.token, "SoakToken", "pendingOf", [holder]), 1234n, "the accrue is");
    const r = await owedReport(w, new Set([b.token]));
    const fund = BigInt(r.byLaunch.find(x => x.token === b.token)!.owed);
    assert.equal(r.harness, 1234n);
    assert.equal(r.quarantined, fund);
    assert.equal(r.active, 5000n);
    assert.equal(r.owedNow, 1234n + fund + 5000n);
    assert.ok(r.byLaunch.every(x => x.legsMatch));
    assert.deepEqual(r.byLaunch.find(x => x.token === a.token)!.orphanedDividends, [{ holder, pending: "1234" }]);
    // A holder WITH a canonical balance is never orphaned: its unclaimed dividend stays active (a keeper miss is a finding).
    const real = privateKeyToAccount(keccak256(toHex("real-holder"))).address.toLowerCase() as Address;
    w.holdersByToken.get(a.token)!.add(real);
    await w.write("transfer", a.token, "SoakToken", "mint", [real, 10n ** 18n]);
    await w.write("dividend", a.escrow, "SoakEscrow", "accrueDividend", [real, 777n]);
    await anvil.rpc("evm_mine");
    const r2 = await owedReport(w, new Set([b.token]));
    assert.equal(r2.harness, 1234n);
    assert.equal(r2.active, 5000n + 777n);
  } finally { anvil.stop(); }
});
