import test from "node:test";
import assert from "node:assert/strict";
import {
  readTokenParts,
  readAllPadLaunches,
  discoverTarget,
} from "../lib/discover.mjs";
import { SEL } from "../lib/abi.mjs";
const token = "0x" + "1".repeat(40),
  pad = "0x" + "2".repeat(40);
const word = (n) => "0x" + BigInt(n).toString(16).padStart(64, "0");
for (const kind of ["v3", "v4", "v4hooked"]) {
  test(`${kind}: fee scope retains fresh tracker/mode, omits display labels and report quantities`, async () => {
    let tracker = 0n,
      broken = false;
    const calls = [];
    const rpc = {
      call: async (_to, data) => {
        calls.push(data);
        if (data === SEL.symbol)
          return {
            ok: true,
            ret: word(32) + word(5).slice(2) + Buffer.from("TOKEN").toString("hex").padEnd(64, "0"),
          };
        if ([SEL.rewardTracker, SEL.dividendTracker].includes(data))
          return broken
            ? { ok: false, err: "refused" }
            : { ok: true, ret: word(tracker) };
        return { ok: true, ret: word(data === SEL.decimals ? 18 : 0) };
      },
    };
    const full = await readTokenParts(rpc, kind, token);
    calls.length = 0;
    const fees = await readTokenParts(rpc, kind, token, { feePlanning: true });
    const {
      symbol,
      symbolUnreadable,
      decimals,
      decimalsUnreadable,
      totalSupply,
      totalSupplyUnreadable,
      ...required
    } = full;
    assert.deepEqual(fees, required);
    assert.ok(
      !calls.includes(SEL.decimals) && !calls.includes(SEL.totalSupply),
    );
    assert.ok(!calls.includes(SEL.symbol));
    tracker = BigInt(pad);
    const next = await readTokenParts(rpc, kind, token, { feePlanning: true });
    assert.equal(next[kind === "v3" ? "tokenTracker" : "tracker"], pad);
    broken = true;
    assert.ok(
      (await readTokenParts(rpc, kind, token, { feePlanning: true }))
        .readProblems.length > 0,
    );
  });
}
test("fee scope reaches each streamed page and authenticated targeted read", async () => {
  const scopes = [];
  await readAllPadLaunches({}, pad, "v3", {
    pageSize: 1,
    feePlanning: true,
    readPage: async (_r, _p, _k, o) => {
      scopes.push(o.feePlanning);
      return {
        ok: true,
        tokenCount: 2,
        launches: [],
        nextIndex: o.offset === 0 ? 1 : null,
      };
    },
  });
  assert.deepEqual(scopes, [true, true]);
  let options;
  await discoverTarget(
    {},
    { pads: [pad] },
    { pad, token, index: 0 },
    {
      feePlanning: true,
      verify: async () => ({ ok: true, kind: "v3" }),
      read: async (_r, _p, _k, o) => {
        options = o;
        return {
          ok: true,
          launches: [{ ok: true, index: 0, token, creator: pad }],
        };
      },
    },
  );
  assert.equal(options.feePlanning, true);
});

test("hooked fee page omits report bond reads but preserves quote and splitter failures", async () => {
  const { readPadLaunches } = await import("../lib/discover.mjs");
  const hook = "0x" + "0".repeat(36) + "2044";
  const quote = "0x" + "4".repeat(40),
    splitter = "0x" + "5".repeat(40);
  const words = (...xs) =>
    "0x" + xs.map((x) => BigInt(x).toString(16).padStart(64, "0")).join("");
  let brokenQuote = false,
    brokenSplitter = false;
  const calls = [];
  const rpc = {
    call: async (to, data) => {
      calls.push([to, data]);
      if (data === SEL.registry) return { ok: false, err: "absent on six" };
      if (data === SEL.tokenCount) return { ok: true, ret: word(1) };
      if (data === SEL.launchStructWords) return { ok: true, ret: word(11) };
      if (data.startsWith(SEL.getTokens))
        return { ok: true, ret: words(32, 1, token) };
      if (data.startsWith(SEL.launches))
        return {
          ok: true,
          ret: words(pad, 0, 0, pad, hook, splitter, 100, 100, 1, 0, quote),
        };
      if (data === SEL.maxTaxBps) return { ok: true, ret: word(1000) };
      if (to === quote && data === SEL.decimals && brokenQuote)
        return { ok: false, err: "no quote decimals" };
      if (to === splitter && data === SEL.rewardTracker && brokenSplitter)
        return { ok: false, err: "no splitter tracker" };
      if (data === SEL.symbol)
        return {
          ok: true,
          ret: word(32) + word(5).slice(2) + Buffer.from("TOKEN").toString("hex").padEnd(64, "0"),
        };
      return { ok: true, ret: word(data === SEL.decimals ? 18 : 0) };
    },
  };
  const full = await readPadLaunches(rpc, pad, "v4hooked", { limit: 1 });
  assert.equal(full.launches[0].ok, true);
  assert.ok(calls.some(([to, s]) => to === hook && s === SEL.bonded));
  calls.length = 0;
  const fees = await readPadLaunches(rpc, pad, "v4hooked", {
    limit: 1,
    feePlanning: true,
  });
  assert.equal(fees.launches[0].metadataScope, "fees");
  assert.ok(!calls.some(([to]) => to === hook));
  assert.ok(calls.some(([to, s]) => to === quote && s === SEL.decimals));
  const strip = (l) => {
    const {
      metadataScope,
      symbol,
      symbolUnreadable,
      decimals,
      decimalsUnreadable,
      totalSupply,
      totalSupplyUnreadable,
      hookBonded,
      hookBondBound,
      hookBondUnreadable,
      ...required
    } = l;
    return required;
  };
  assert.deepEqual(strip(fees.launches[0]), strip(full.launches[0]));
  brokenQuote = true;
  brokenSplitter = true;
  const failed = (
    await readPadLaunches(rpc, pad, "v4hooked", { limit: 1, feePlanning: true })
  ).launches[0];
  assert.ok(failed.readProblems.some((x) => x.includes("no quote decimals")));
  assert.ok(failed.readProblems.some((x) => x.includes("no splitter tracker")));
});
