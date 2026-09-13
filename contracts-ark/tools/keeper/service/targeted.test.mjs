import test from "node:test";
import assert from "node:assert/strict";
import { discoverTarget } from "../lib/discover.mjs";
import { contractAddress } from "../lib/abi.mjs";
const pad = "0x" + "1".repeat(40),
  token = "0x" + "2".repeat(40),
  creator = "0x" + "3".repeat(40);
const target = {
  pad,
  token,
  index: 17,
  kind: "malicious-hint",
  splitter: creator,
};
function readers(overrides = {}) {
  return {
    verify: async () => ({ address: pad, ok: true, kind: "v3" }),
    read: async (_r, p, k, opts) => {
      assert.equal(p, pad);
      assert.equal(k, "v3");
      assert.deepEqual(opts, { offset: 17, limit: 1 });
      return {
        pad,
        ok: true,
        launches: [{ ok: true, token, index: 17, creator, splitter: pad }],
      };
    },
    ...overrides,
  };
}
test("target revalidation reads only its authenticated registry entry and ignores cached contract hints", async () => {
  const rpc = {
    nonce: () => {
      throw Error("no seed nonce walk allowed");
    },
  };
  const out = await discoverTarget(rpc, { pads: [pad] }, target, readers());
  assert.equal(out.padLaunches[0].launches[0].splitter, pad);
  assert.equal(out.scope, "target-only");
  assert.equal(out.walks.length, 0);
});
test("target refuses untrusted Portal, missing index, changed membership and unreadable ABI", async () => {
  const never = {
    verify: () => {
      throw Error("unexpected read");
    },
  };
  await assert.rejects(
    discoverTarget({}, { pads: [] }, target, never),
    /provenance/,
  );
  await assert.rejects(
    discoverTarget({}, { pads: [pad] }, { ...target, index: undefined }, never),
    /index/,
  );
  await assert.rejects(
    discoverTarget(
      {},
      { pads: [pad] },
      target,
      readers({ verify: async () => ({ ok: false }) }),
    ),
    /authenticated/,
  );
  for (const launch of [
    { ok: true, token, creator, index: 18 },
    { ok: true, token: creator, creator },
    { ok: false, token, creator },
    { ok: true, token, creator: "0x" + "0".repeat(40) },
  ]) {
    await assert.rejects(
      discoverTarget(
        {},
        { pads: [pad] },
        target,
        readers({ read: async () => ({ ok: true, launches: [launch] }) }),
      ),
      /membership/,
    );
  }
});
test("unseeded Portal requires exact CREATE provenance from a configured deployer", async () => {
  const deployer = creator,
    nonce = 8,
    derived = contractAddress(deployer, nonce);
  const options = {
    verify: async () => ({ address: derived, kind: "v4hooked", ok: true }),
    read: async () => ({
      pad: derived,
      ok: true,
      launches: [{ ok: true, token, creator, index: 0 }],
    }),
  };
  const t = {
    pad: derived,
    token,
    index: 0,
    source: `deployer ${deployer} nonce ${nonce}`,
  };
  const seed = { pads: [], deployers: [deployer] };
  const out = await discoverTarget({ nonce: async () => 9 }, seed, t, options);
  assert.equal(out.pads[0].address, derived);
  await assert.rejects(
    discoverTarget({ nonce: async () => 8 }, seed, t, options),
    /provenance mismatch/,
  );
  await assert.rejects(
    discoverTarget({ nonce: async () => 9 }, seed, { ...t, pad }, options),
    /provenance mismatch/,
  );
  await assert.rejects(
    discoverTarget(
      { nonce: async () => 9 },
      { pads: [], deployers: [] },
      t,
      options,
    ),
    /provenance/,
  );
});

import { verifiedDiscoveryCache } from "./planner.mjs";
test("planner startup reuses canonical provenance only, never financial or holder state", async () => {
  const hash = "0x" + "a".repeat(64),
    state = {
      registryAnchor: { block: "20", hash },
      discoveredPads: { x: { source: "fixture" } },
      deployerHighWater: { x: 3 },
      holders: { x: "untrusted" },
      launchHighWater: { x: 99 },
    };
  assert.deepEqual(
    await verifiedDiscoveryCache({ send: async () => ({ hash }) }, state, 20n),
    {
      discoveredPads: state.discoveredPads,
      deployerHighWater: state.deployerHighWater,
    },
  );
  assert.deepEqual(
    await verifiedDiscoveryCache(
      { send: async () => ({ hash: "0x" + "b".repeat(64) }) },
      state,
      20n,
    ),
    {},
  );
  assert.deepEqual(await verifiedDiscoveryCache({}, {}, 20n), {});
  await assert.rejects(verifiedDiscoveryCache({}, state, 19n), /ahead/);
  await assert.rejects(
    verifiedDiscoveryCache({ send: async () => null }, state, 20n),
    /unavailable/,
  );
});

import { runKeeper } from "../keeper.mjs";
test("action filter cannot enable unpinned, untargeted, sending or creator-claim runs", async () => {
  for (const opts of [
    { argv: [], observer: {}, targetLaunch: {} },
    { argv: ["--at-block", "1"], observer: {} },
    { argv: ["--at-block", "1"], targetLaunch: {} },
    {
      argv: ["--at-block", "1"],
      observer: {},
      targetLaunch: {},
      actionFilter: "creator-claim",
    },
    { argv: ["--at-block", "1", "--send"], observer: {}, targetLaunch: {} },
  ]) {
    await assert.rejects(
      runKeeper({ actionFilter: "collect", ...opts }),
      /read-only|filtering/,
    );
  }
});
