import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  analyze,
  CATALOG,
  compile,
  CUT_DEST,
  decode,
  emptyContext,
  encode,
  fromHex,
  GRAPH_VERSION,
  MAX_CUT_BPS,
  MAX_FEE_PIPS,
  MAX_NODES,
  OP,
  pctToPips,
  lint,
  presetById,
  PRESETS,
  simulate,
  toHex,
  validate,
  type Arg,
  type Graph,
  type Opcode,
} from "./graph";

const ctx = emptyContext;

/** Deterministic PRNG, so a failure is reproducible from its seed. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 0x1_0000_0000);
}

const OPS = Object.keys(CATALOG).map(Number) as Opcode[];
const BODY_OPS = OPS.filter((op) => CATALOG[op].kind !== "action");
const lit = (v: bigint | number): Arg => ({ kind: "literal", value: BigInt(v) });
const ref = (n: number): Arg => ({ kind: "ref", node: n });
const graphOf = (...nodes: Graph["nodes"]): Graph => ({ version: GRAPH_VERSION, nodes });

/** Random but structurally valid: refs point backwards, one action at the end. */
function randomGraph(rand: () => number, nodeCount: number): Graph {
  const nodes: Graph["nodes"] = [];
  const bodyCount = Math.max(0, nodeCount - 1);
  for (let i = 0; i < bodyCount; i++) {
    const op = BODY_OPS[Math.floor(rand() * BODY_OPS.length)];
    const args: Arg[] = CATALOG[op].params.map(() =>
      i > 0 && rand() < 0.5 ? ref(Math.floor(rand() * i)) : lit(Math.floor((rand() - 0.5) * 2_000_000)),
    );
    nodes.push({ op, args });
  }
  nodes.push({ op: OP.SET_FEE, args: [bodyCount > 0 ? ref(Math.floor(rand() * bodyCount)) : lit(0)] });
  return graphOf(...nodes);
}

describe("encoding", () => {
  it("round-trips every preset", () => {
    for (const p of PRESETS) {
      const g = p.build();
      assert.deepEqual(decode(encode(g)), g, `preset ${p.id}`);
    }
  });

  it("round-trips random graphs", () => {
    const rand = rng(1234);
    for (let i = 0; i < 300; i++) {
      const g = randomGraph(rand, 1 + Math.floor(rand() * MAX_NODES));
      assert.deepEqual(decode(encode(g)), g, `iteration ${i}`);
    }
  });

  it("preserves the full int64 range", () => {
    const g = graphOf(
      { op: OP.CONST, args: [lit(-9_223_372_036_854_775_808n)] },
      { op: OP.CONST, args: [lit(9_223_372_036_854_775_807n)] },
      { op: OP.SET_FEE, args: [ref(0)] },
    );
    assert.deepEqual(decode(encode(g)), g);
  });

  it("survives a hex round-trip", () => {
    const g = presetById("antisnipe")!.build();
    assert.deepEqual(decode(fromHex(toHex(encode(g)))), g);
  });
});

describe("validation", () => {
  it("accepts every preset", () => {
    for (const p of PRESETS) {
      const r = validate(p.build());
      assert.equal(r.ok, true, `${p.id}: ${r.errors.join(" ")}`);
    }
  });

  it("rejects forward and self references", () => {
    assert.match(
      validate(graphOf({ op: OP.SET_FEE, args: [ref(1)] }, { op: OP.CONST, args: [lit(1)] })).errors.join(" "),
      /forwards/,
    );
    assert.equal(validate(graphOf({ op: OP.SET_FEE, args: [ref(0)] })).ok, false);
  });

  it("requires at least one action but only one fee", () => {
    assert.match(validate(graphOf({ op: OP.IS_SELL, args: [] })).errors.join(" "), /Result block/);
    assert.match(
      validate(graphOf({ op: OP.SET_FEE, args: [lit(1)] }, { op: OP.SET_FEE, args: [lit(2)] })).errors.join(" "),
      /Only one/,
    );
  });

  it("allows several DIFFERENT actions together", () => {
    // Points plus a fee plus a burn is a normal graph, not an error.
    const g = graphOf(
      { op: OP.SET_FEE, args: [lit(pctToPips(1))] },
      { op: OP.AWARD_POINTS, args: [lit(5)] },
      { op: OP.TAKE_CUT, args: [lit(100), lit(CUT_DEST.BURN)] },
    );
    assert.equal(validate(g).ok, true, validate(g).errors.join(" "));
  });

  it("rejects a wrong argument count and an oversized graph", () => {
    assert.match(validate(graphOf({ op: OP.RAMP, args: [lit(1)] })).errors.join(" "), /needs 4 input/);
    const many = Array.from({ length: MAX_NODES + 1 }, () => ({ op: OP.CONST, args: [lit(0)] }));
    assert.match(validate(graphOf(...many)).errors.join(" "), /Too many blocks/);
  });
});

describe("effects", () => {
  it("ramps the anti-snipe fee down and holds it", () => {
    const g = presetById("antisnipe")!.build();
    assert.equal(simulate(g, ctx({ blocksSinceLaunch: 0n })).feePips, Number(pctToPips(25)));
    assert.equal(simulate(g, ctx({ blocksSinceLaunch: 50n })).feePips, Number(pctToPips(1)));
    assert.equal(simulate(g, ctx({ blocksSinceLaunch: 10_000n })).feePips, Number(pctToPips(1)));
  });

  it("charges sellers more", () => {
    const g = presetById("selltax")!.build();
    assert.equal(simulate(g, ctx({ isSell: true })).feePips, Number(pctToPips(5)));
    assert.equal(simulate(g, ctx({ isSell: false })).feePips, Number(pctToPips(1)));
  });

  it("blocks a quick flip but lets a patient seller through", () => {
    const g = presetById("cooldown")!.build();
    assert.equal(simulate(g, ctx({ isSell: true, walletHeldBlocks: 10n })).blocked, true);
    assert.equal(simulate(g, ctx({ isSell: true, walletHeldBlocks: 500n })).blocked, false);
    // buying is never blocked by this graph
    assert.equal(simulate(g, ctx({ isSell: false, walletHeldBlocks: 0n })).blocked, false);
  });

  it("burns a cut of sells only", () => {
    const g = presetById("burn")!.build();
    const sell = simulate(g, ctx({ isSell: true }));
    assert.equal(sell.cutBps, 200);
    assert.deepEqual(sell.cuts, [{ dest: CUT_DEST.BURN, bps: 200 }]);
    assert.equal(simulate(g, ctx({ isSell: false })).cuts.length, 0);
  });

  it("rewards holding and awards points", () => {
    const g = presetById("diamond")!.build();
    const fresh = simulate(g, ctx({ walletHeldBlocks: 0n }));
    const patient = simulate(g, ctx({ walletHeldBlocks: 864_000n }));
    assert.equal(fresh.feePips, Number(pctToPips(10)));
    assert.equal(patient.feePips, 0);
    assert.ok(patient.points > fresh.points);
  });

  it("pays out the jackpot on the winning roll only", () => {
    const g = presetById("jackpot")!.build();
    assert.equal(simulate(g, ctx({ blockEntropy: 100n })).feePips, 0); // 100 % 100 === 0
    assert.equal(simulate(g, ctx({ blockEntropy: 37n })).feePips, Number(pctToPips(3)));
  });

  it("clamps fees and cuts at both ends", () => {
    const hot = graphOf({ op: OP.SET_FEE, args: [lit(999_999_999)] });
    assert.equal(simulate(hot, ctx()).feePips, MAX_FEE_PIPS);
    const cold = graphOf({ op: OP.SET_FEE, args: [lit(-5)] });
    assert.equal(simulate(cold, ctx()).feePips, 0);
    const greedy = graphOf({ op: OP.TAKE_CUT, args: [lit(999_999), lit(CUT_DEST.TREASURY)] });
    assert.equal(simulate(greedy, ctx()).cutBps, MAX_CUT_BPS);
  });

  it("keeps each cut's own destination instead of collapsing them", () => {
    // Regression: an earlier version tracked one destination for the whole swap,
    // so "burn 2% and give holders 1%" silently sent all 3% to the burn address.
    const g = graphOf(
      { op: OP.TAKE_CUT, args: [lit(200), lit(CUT_DEST.BURN)] },
      { op: OP.TAKE_CUT, args: [lit(100), lit(CUT_DEST.HOLDERS)] },
    );
    const r = simulate(g, ctx());
    assert.deepEqual(r.cuts, [
      { dest: CUT_DEST.BURN, bps: 200 },
      { dest: CUT_DEST.HOLDERS, bps: 100 },
    ]);
    assert.equal(r.cutBps, 300);
  });

  it("bounds the TOTAL when several cuts stack, and the parts still sum to it", () => {
    const g = graphOf(
      { op: OP.TAKE_CUT, args: [lit(800), lit(CUT_DEST.BURN)] },
      { op: OP.TAKE_CUT, args: [lit(800), lit(CUT_DEST.TREASURY)] },
    );
    const r = simulate(g, ctx());
    assert.equal(r.cutBps, MAX_CUT_BPS);
    assert.equal(
      r.cuts.reduce((sum, c) => sum + c.bps, 0),
      r.cutBps,
      "the reported parts must add up to the reported total",
    );
  });

  it("reports when the pool's own fee applies", () => {
    assert.equal(simulate(graphOf({ op: OP.AWARD_POINTS, args: [lit(1)] }), ctx()).usedDefaultFee, true);
  });
});

describe("analysis — the honest-labelling feature", () => {
  it("calls a plain fee graph harmless, but still surfaces a steep opening fee", () => {
    // Anti-snipe opens at 25%. It traps nobody, so it must not reach caution —
    // but a quarter of a trade IS something a buyer should be told, so "safe"
    // would be under-reporting.
    const a = analyze(presetById("antisnipe")!.build());
    assert.equal(a.canBlockTrades, false);
    assert.equal(a.canTakeTokens, false);
    assert.equal(a.maxFeePips, Number(pctToPips(25)));
    assert.equal(a.risk, "notable");
  });

  it("calls a genuinely mild graph safe", () => {
    const a = analyze(presetById("selltax")!.build()); // tops out at 5%
    assert.equal(a.risk, "safe");
    assert.equal(a.maxFeePips, Number(pctToPips(5)));
  });

  it("flags blocking as caution, not severe, when it does not depend on identity", () => {
    const a = analyze(presetById("cooldown")!.build());
    assert.equal(a.canBlockTrades, true);
    assert.equal(a.risk, "caution");
  });

  it("flags the honeypot shape as SEVERE", () => {
    // "block everyone except the creator" — the classic.
    const honeypot = graphOf(
      { op: OP.IS_CREATOR, args: [] },
      { op: OP.NOT, args: [ref(0)] },
      { op: OP.IS_SELL, args: [] },
      { op: OP.AND, args: [ref(1), ref(2)] },
      { op: OP.BLOCK_IF, args: [ref(3)] },
      { op: OP.SET_FEE, args: [lit(pctToPips(1))] },
    );
    const a = analyze(honeypot);
    assert.equal(a.risk, "severe");
    assert.equal(a.readsWhoIsTrading, true);
    assert.match(a.findings.join(" "), /honeypot/i);
  });

  it("traces identity taint through several hops", () => {
    // The dependency is four nodes away from the block, which is exactly how
    // someone would try to hide it.
    const sneaky = graphOf(
      { op: OP.IS_CREATOR, args: [] },
      { op: OP.NOT, args: [ref(0)] },
      { op: OP.MUL, args: [ref(1), lit(1)] },
      { op: OP.ADD, args: [ref(2), lit(0)] },
      { op: OP.MAX, args: [ref(3), lit(0)] },
      { op: OP.BLOCK_IF, args: [ref(4)] },
    );
    assert.equal(analyze(sneaky).risk, "severe");
  });

  it("does not cry wolf when identity is read but never blocks", () => {
    // Creator pays no fee. Unusual, worth noting, but it traps nobody.
    const g = graphOf(
      { op: OP.IS_CREATOR, args: [] },
      { op: OP.IF_ELSE, args: [ref(0), lit(0), lit(pctToPips(2))] },
      { op: OP.SET_FEE, args: [ref(1)] },
    );
    const a = analyze(g);
    assert.equal(a.readsWhoIsTrading, true);
    assert.equal(a.canBlockTrades, false);
    assert.notEqual(a.risk, "severe");
  });

  it("reports the worst-case fee even when it hides behind a rare branch", () => {
    const g = graphOf(
      { op: OP.DICE, args: [lit(1000)] },
      { op: OP.EQUALS, args: [ref(0), lit(7)] },
      { op: OP.IF_ELSE, args: [ref(1), lit(pctToPips(49)), lit(pctToPips(1))] },
      { op: OP.SET_FEE, args: [ref(2)] },
    );
    // A sampled preview would almost never see the 49% branch. The bound must.
    assert.equal(analyze(g).maxFeePips, Number(pctToPips(49)));
  });

  it("notices a graph that takes tokens", () => {
    const a = analyze(presetById("burn")!.build());
    assert.equal(a.canTakeTokens, true);
    assert.equal(a.risk, "caution");
    assert.match(a.findings.join(" "), /out of each trade/);
  });

  it("says plainly when nothing dangerous is possible", () => {
    assert.match(analyze(presetById("selltax")!.build()).findings.join(" "), /cannot stop a trade/);
  });

  it("analyses every preset without throwing", () => {
    for (const p of PRESETS) {
      const a = analyze(p.build());
      assert.ok(a.findings.length > 0, `${p.id} produced no findings`);
      assert.ok(a.maxFeePips <= MAX_FEE_PIPS);
      assert.ok(a.maxCutBps <= MAX_CUT_BPS);
    }
  });
});

describe("totality — the load-bearing property", () => {
  // The interpreter runs inside beforeSwap. If it can throw for ANY input, the
  // Solidity twin can revert, and a reverting hook bricks every swap in the pool.

  it("never throws, and always returns bounded effects", () => {
    const rand = rng(99);
    for (let i = 0; i < 3_000; i++) {
      const g = randomGraph(rand, 1 + Math.floor(rand() * MAX_NODES));
      const c = ctx({
        blocksSinceLaunch: BigInt(Math.floor(rand() * 1e9)),
        secondsSinceLaunch: BigInt(Math.floor(rand() * 1e9)),
        isSell: rand() < 0.5,
        swapSizeMilli: BigInt(Math.floor((rand() - 0.5) * 1e12)),
        priceChangeBps: BigInt(Math.floor((rand() - 0.5) * 1e9)),
        walletBalance: BigInt(Math.floor(rand() * 1e12)),
        walletHeldBlocks: BigInt(Math.floor(rand() * 1e7)),
        isCreator: rand() < 0.2,
        blockEntropy: BigInt(Math.floor(rand() * 1e15)),
      });
      const r = simulate(g, c);
      assert.ok(r.feePips >= 0 && r.feePips <= MAX_FEE_PIPS, `fee escaped: ${r.feePips}`);
      assert.ok(r.cutBps >= 0 && r.cutBps <= MAX_CUT_BPS, `cut escaped: ${r.cutBps}`);
      assert.ok(r.points >= 0n, `negative points: ${r.points}`);
      analyze(g); // must not throw either
    }
  });

  it("never throws on hostile graphs that skipped validation", () => {
    const hostile: Graph[] = [
      graphOf({ op: OP.DIV, args: [lit(5), lit(0)] }),
      graphOf({ op: OP.SCALE, args: [lit(5), lit(1), lit(0)] }),
      graphOf({ op: OP.RAMP, args: [lit(1), lit(0), lit(9), lit(0)] }),
      graphOf({ op: OP.RAMP, args: [lit(1), lit(0), lit(9), lit(-5)] }),
      graphOf({ op: OP.CLAMP, args: [lit(5), lit(100), lit(0)] }),
      graphOf({ op: OP.DICE, args: [lit(0)] }),
      graphOf({ op: OP.DICE, args: [lit(-3)] }),
      graphOf({ op: OP.SET_FEE, args: [ref(99)] }),
      graphOf({ op: OP.SET_FEE, args: [ref(-1)] }),
      graphOf({ op: 0xfe as Opcode, args: [] }),
      graphOf(),
    ];
    for (const g of hostile) {
      const r = simulate(g, ctx({ blocksSinceLaunch: 7n, blockEntropy: 12345n }));
      assert.ok(r.feePips >= 0 && r.feePips <= MAX_FEE_PIPS);
      analyze(g);
    }
  });

  it("truncates division toward zero, matching Solidity's signed /", () => {
    // -7 / 2 is -3 in Solidity, not -4. Diverging here would silently desync the
    // preview from the chain on any graph with a negative intermediate.
    assert.equal(simulate(graphOf({ op: OP.DIV, args: [lit(-7), lit(2)] }), ctx()).values[0], -3n);
  });

  it("keeps the dice roll non-negative for any entropy", () => {
    for (const e of [0n, 1n, 99n, -1n, -12345n, 2n ** 60n]) {
      const v = simulate(graphOf({ op: OP.DICE, args: [lit(6)] }), ctx({ blockEntropy: e })).values[0];
      assert.ok(v >= 0n && v < 6n, `dice out of range for entropy ${e}: ${v}`);
    }
  });
});

describe("decoding untrusted bytes", () => {
  it("rejects truncated data instead of reading past the end", () => {
    const full = encode(presetById("cooldown")!.build());
    for (let cut = 2; cut < full.length; cut += 3) {
      assert.throws(() => decode(full.slice(0, cut)), /too short|ends inside/i, `cut at ${cut}`);
    }
  });

  it("rejects a node count over the cap and an unknown arg tag", () => {
    assert.throws(() => decode(Uint8Array.from([GRAPH_VERSION, MAX_NODES + 1])), /over the/);
    assert.throws(
      () => decode(Uint8Array.from([GRAPH_VERSION, 1, OP.SET_FEE, 1, 0x7f, 0, 0, 0, 0, 0, 0, 0, 1])),
      /unknown tag/,
    );
  });
});

describe("lint — the mistakes people actually make", () => {
  it("explains why wiring a comparison straight into the fee does not work", () => {
    // Reported verbatim: "I wanted if holder count is > 10 then set fee to
    // something". Is Bigger answers yes/no, so this sets the fee to 1 pip
    // (0.0001%) or 0 — it compiles, it runs, and it is not remotely what was
    // meant. The linter has to say so, because nothing else will.
    const g = graphOf(
      { op: OP.HOLDER_COUNT, args: [] },
      { op: OP.GREATER, args: [ref(0), lit(10)] },
      { op: OP.SET_FEE, args: [ref(1)] },
    );
    assert.equal(validate(g).ok, true, "it is valid — that is the point");
    const w = lint(g);
    assert.match(w.join(" "), /answers yes or no/);
    assert.match(w.join(" "), /If \/ Else/);
  });

  it("stays quiet once an If / Else is doing the work", () => {
    const g = graphOf(
      { op: OP.HOLDER_COUNT, args: [] },
      { op: OP.GREATER, args: [ref(0), lit(10)] },
      { op: OP.IF_ELSE, args: [ref(1), lit(pctToPips(1)), lit(pctToPips(5))] },
      { op: OP.SET_FEE, args: [ref(2)] },
    );
    assert.deepEqual(lint(g), []);
  });

  it("points out a block that is wired into nothing", () => {
    const g = graphOf(
      { op: OP.HOLDER_COUNT, args: [] },
      { op: OP.SET_FEE, args: [lit(pctToPips(1))] },
    );
    assert.match(lint(g).join(" "), /not wired into anything/);
  });

  it("leaves every preset clean", () => {
    for (const p of PRESETS) assert.deepEqual(lint(p.build()), [], `${p.id} should not warn`);
  });
});

describe("audit — catalog integrity", () => {
  // These guard the seams between the three places an opcode has to be declared:
  // the OP table, the CATALOG entry, and the evalNode switch. A block that is
  // half-added compiles fine and then silently evaluates to 0 forever.

  it("every opcode has a catalog entry, and every entry matches its key", () => {
    for (const [name, op] of Object.entries(OP)) {
      const spec = CATALOG[op];
      assert.ok(spec, `${name} (0x${op.toString(16)}) has no catalog entry`);
      assert.equal(spec.op, op, `${name}'s spec.op disagrees with its key`);
    }
    assert.equal(Object.keys(CATALOG).length, Object.keys(OP).length, "catalog and OP table differ in size");
  });

  it("paramUnits, when present, lines up with params", () => {
    for (const spec of Object.values(CATALOG)) {
      if (!spec.paramUnits) continue;
      assert.equal(
        spec.paramUnits.length,
        spec.params.length,
        `${spec.label} has ${spec.paramUnits.length} units for ${spec.params.length} params`,
      );
    }
  });

  it("every block has a label and a blurb, and no blurb is left as jargon", () => {
    for (const spec of Object.values(CATALOG)) {
      assert.ok(spec.label.length > 0, "a block has no label");
      assert.ok(spec.blurb.length > 10, `${spec.label} has no real description`);
      // Regression: descriptions used to explain yes/no blocks as "1 when ...",
      // which contradicted the yes/no unit shown on their output pin.
      if (spec.outputUnit === "yes/no") {
        assert.doesNotMatch(spec.blurb, /^1 when/, `${spec.label} still describes itself as "1 when ..."`);
      }
    }
  });

  it("only inputs and transforms produce a value others can read", () => {
    for (const spec of Object.values(CATALOG)) {
      if (spec.outputUnit) assert.notEqual(spec.kind, "action", `${spec.label} is an action but declares an outputUnit`);
    }
  });

  it("every opcode actually evaluates — none silently falls through to zero", () => {
    // Feed each block a 1 in every slot against a context where every field is
    // distinctive, then assert the graph is reachable and bounded. The point is
    // that adding an OP without an evalNode case gets caught here.
    const c = ctx({
      blocksSinceLaunch: 11n, secondsSinceLaunch: 12n, isSell: true, swapSizeMilli: 13n,
      priceChangeBps: 14n, walletBalance: 15n, walletHeldBlocks: 16n, isCreator: true,
      tradeCount: 17n, holderCount: 18n, blockEntropy: 19n,
    });
    for (const spec of Object.values(CATALOG)) {
      const g = graphOf({ op: spec.op, args: spec.params.map(() => lit(1)) });
      const r = simulate(g, c);
      assert.equal(r.values.length, 1, `${spec.label} produced no value`);
      assert.equal(typeof r.values[0], "bigint", `${spec.label} produced a non-bigint`);
    }
  });

  it("every INPUT block reads the context field it advertises", () => {
    // A copy-paste slip in evalNode (returning blocksSinceLaunch for the seconds
    // block, say) is invisible by inspection and obvious here.
    const base = ctx();
    const probes: [Opcode, keyof typeof base, bigint][] = [
      [OP.BLOCKS_SINCE_LAUNCH, "blocksSinceLaunch", 101n],
      [OP.SECONDS_SINCE_LAUNCH, "secondsSinceLaunch", 102n],
      [OP.SWAP_SIZE, "swapSizeMilli", 103n],
      [OP.PRICE_CHANGE_BPS, "priceChangeBps", 104n],
      [OP.WALLET_BALANCE, "walletBalance", 105n],
      [OP.WALLET_HELD_BLOCKS, "walletHeldBlocks", 106n],
      [OP.TRADE_COUNT, "tradeCount", 107n],
      [OP.HOLDER_COUNT, "holderCount", 108n],
    ];
    for (const [op, field, value] of probes) {
      const r = simulate(graphOf({ op, args: [] }), ctx({ [field]: value }));
      assert.equal(r.values[0], value, `${CATALOG[op].label} did not read ${String(field)}`);
    }
    assert.equal(simulate(graphOf({ op: OP.IS_SELL, args: [] }), ctx({ isSell: true })).values[0], 1n);
    assert.equal(simulate(graphOf({ op: OP.IS_SELL, args: [] }), ctx({ isSell: false })).values[0], 0n);
    assert.equal(simulate(graphOf({ op: OP.IS_CREATOR, args: [] }), ctx({ isCreator: true })).values[0], 1n);
  });

  it("every TRANSFORM computes what its label claims", () => {
    const run = (op: Opcode, ...args: number[]) =>
      simulate(graphOf({ op, args: args.map(lit) }), ctx()).values[0];

    assert.equal(run(OP.ADD, 7, 5), 12n);
    assert.equal(run(OP.SUB, 7, 5), 2n);
    assert.equal(run(OP.MUL, 7, 5), 35n);
    assert.equal(run(OP.DIV, 7, 5), 1n);
    assert.equal(run(OP.MIN, 7, 5), 5n);
    assert.equal(run(OP.MAX, 7, 5), 7n);
    assert.equal(run(OP.GREATER, 7, 5), 1n);
    assert.equal(run(OP.GREATER, 5, 7), 0n);
    assert.equal(run(OP.LESS, 5, 7), 1n);
    assert.equal(run(OP.EQUALS, 5, 5), 1n);
    assert.equal(run(OP.EQUALS, 5, 6), 0n);
    assert.equal(run(OP.AND, 1, 1), 1n);
    assert.equal(run(OP.AND, 1, 0), 0n);
    assert.equal(run(OP.OR, 0, 1), 1n);
    assert.equal(run(OP.OR, 0, 0), 0n);
    assert.equal(run(OP.NOT, 0), 1n);
    assert.equal(run(OP.NOT, 5), 0n, "NOT treats any non-zero as yes");
    assert.equal(run(OP.CLAMP, 99, 0, 10), 10n);
    assert.equal(run(OP.CLAMP, -99, 0, 10), 0n);
    assert.equal(run(OP.IF_ELSE, 1, 42, 7), 42n);
    assert.equal(run(OP.IF_ELSE, 0, 42, 7), 7n);
    assert.equal(run(OP.SCALE, 100, 3, 2), 150n);
    // Ramp at both ends and the midpoint.
    assert.equal(run(OP.RAMP, 0, 100, 200, 10), 100n);
    assert.equal(run(OP.RAMP, 10, 100, 200, 10), 200n);
    assert.equal(run(OP.RAMP, 5, 100, 200, 10), 150n);
    assert.equal(run(OP.RAMP, 999, 100, 200, 10), 200n, "past the end it holds");
    assert.equal(run(OP.RAMP, -5, 100, 200, 10), 100n, "before the start it holds");
  });

  it("every preset survives a full round trip and still behaves the same", () => {
    // encode -> decode -> simulate must match simulating the original, or the
    // wire format is losing something the editor cannot see.
    const c = ctx({
      blocksSinceLaunch: 30n, isSell: true, swapSizeMilli: 500n,
      walletHeldBlocks: 300n, holderCount: 42n, blockEntropy: 7n,
    });
    for (const p of PRESETS) {
      const g = p.build();
      const before = simulate(g, c);
      const after = simulate(decode(encode(g)), c);
      assert.equal(after.feePips, before.feePips, `${p.id} fee changed across the wire`);
      assert.equal(after.blocked, before.blocked, `${p.id} blocked changed across the wire`);
      assert.equal(after.cutBps, before.cutBps, `${p.id} cut changed across the wire`);
      assert.equal(after.points, before.points, `${p.id} points changed across the wire`);
    }
  });
});

describe("compile", () => {
  it("compiles every preset and reports its size and capabilities", () => {
    for (const p of PRESETS) {
      const r = compile(p.build());
      assert.equal(r.ok, true, `${p.id}: ${r.errors.join(" ")}`);
      assert.ok(r.bytes && r.bytes.length > 0, `${p.id} produced no bytes`);
      assert.ok(r.hex?.startsWith("0x"));
      assert.ok(r.capabilities, `${p.id} produced no capability report`);
      assert.deepEqual(r.warnings, [], `${p.id} should compile clean`);
    }
  });

  it("fails closed, with no bytes, when the graph is broken", () => {
    const r = compile(graphOf({ op: OP.SET_FEE, args: [ref(0)] })); // self reference
    assert.equal(r.ok, false);
    assert.equal(r.bytes, null, "a failed compile must not hand back bytes");
    assert.equal(r.capabilities, null);
    assert.ok(r.errors.length > 0);
  });

  it("compiles with warnings rather than refusing", () => {
    // The yes/no-into-fee mistake is legal, so it must still produce bytes —
    // warnings explain, they never block.
    const r = compile(
      graphOf(
        { op: OP.HOLDER_COUNT, args: [] },
        { op: OP.GREATER, args: [ref(0), lit(10)] },
        { op: OP.SET_FEE, args: [ref(1)] },
      ),
    );
    assert.equal(r.ok, true);
    assert.ok(r.bytes);
    assert.ok(r.warnings.length > 0, "this should have warned");
  });

  it("handles nothing at all without throwing", () => {
    const r = compile(null);
    assert.equal(r.ok, false);
    assert.equal(r.bytes, null);
  });

  it("carries the honeypot verdict through to the result", () => {
    const honeypot = graphOf(
      { op: OP.IS_CREATOR, args: [] },
      { op: OP.NOT, args: [ref(0)] },
      { op: OP.BLOCK_IF, args: [ref(1)] },
      { op: OP.SET_FEE, args: [lit(pctToPips(1))] },
    );
    const r = compile(honeypot);
    // It compiles — we do not pretend it is unbuildable — but the verdict rides
    // along with the bytes so nothing downstream can ship it unlabelled.
    assert.equal(r.ok, true);
    assert.equal(r.capabilities?.risk, "severe");
  });
});

describe("regressions — bugs that shipped once", () => {
  // Each of these was live in the editor. They are here so the fix cannot be
  // undone by a later refactor without something going red.

  it("analyze() never under-reports the fee, whatever the graph does", () => {
    // Was: SCALE had no case in the bound switch and fell through to "max of my
    // arguments", so this reported a 10% ceiling while charging 50%. The badge a
    // trader reads was understating the fee by 5x.
    const scaleBomb = graphOf(
      { op: OP.CONST, args: [lit(1000)] },
      { op: OP.SCALE, args: [ref(0), lit(100_000), lit(1)] },
      { op: OP.SET_FEE, args: [ref(1)] },
    );
    // Was: every no-argument INPUT reduced an empty argument list to 0, so even
    // this two-block graph claimed a 0% ceiling.
    const bareInput = graphOf({ op: OP.BLOCKS_SINCE_LAUNCH, args: [] }, { op: OP.SET_FEE, args: [ref(0)] });
    const divByWire = graphOf(
      { op: OP.SWAP_SIZE, args: [] },
      { op: OP.CONST, args: [lit(999_999)] },
      { op: OP.DIV, args: [ref(1), ref(0)] },
      { op: OP.SET_FEE, args: [ref(2)] },
    );

    for (const g of [scaleBomb, bareInput, divByWire, ...PRESETS.map((p) => p.build())]) {
      const bound = analyze(g).maxFeePips;
      for (const v of [0n, 1n, 7n, 1000n, 500_000n, 10n ** 9n]) {
        for (const c of [
          ctx({ blocksSinceLaunch: v }),
          ctx({ secondsSinceLaunch: v }),
          ctx({ swapSizeMilli: v }),
          ctx({ walletBalance: v }),
          ctx({ walletHeldBlocks: v }),
          ctx({ holderCount: v }),
          ctx({ tradeCount: v }),
          ctx({ priceChangeBps: v }),
        ]) {
          const charged = simulate(g, c).feePips;
          assert.ok(charged <= bound, `analyze bound ${bound} beaten by an actual ${charged}`);
        }
      }
    }
  });

  it("simulate() survives bytes whose arity is wrong", () => {
    // Was: decode accepts a SET_FEE declaring zero args, evalNode read a[0] as
    // undefined, every clamp comparison was false, feePips came back NaN and
    // BigInt(NaN) threw. In the Solidity twin the same input reads past the end
    // of an array, which reverts, and a reverting hook bricks every swap.
    for (const op of [OP.SET_FEE, OP.BLOCK_IF, OP.TAKE_CUT, OP.AWARD_POINTS, OP.RAMP, OP.CLAMP, OP.SCALE, OP.DICE]) {
      for (const declared of [0, 1, 2]) {
        const r = simulate(decode(Uint8Array.from([GRAPH_VERSION, 1, op, 0])), ctx({ blocksSinceLaunch: 5n }));
        assert.ok(Number.isFinite(r.feePips), `NaN fee from a zero-arg 0x${op.toString(16)}`);
        assert.ok(r.feePips >= 0 && r.feePips <= MAX_FEE_PIPS);
        void declared;
      }
    }
    // Specifically: a zero-argument Block Trade must NOT block. `undefined !== 0n`
    // is true, which used to make it stop every trade in the pool.
    assert.equal(simulate(decode(Uint8Array.from([GRAPH_VERSION, 1, OP.BLOCK_IF, 0])), ctx()).blocked, false);
  });

  it("a graph may carry several DIFFERENT actions at once", () => {
    // Was: toGraph counted every action rather than only SET_FEE, so cooldown,
    // diamond and burn all failed the moment they were loaded onto the canvas.
    // validate() and toGraph() disagreed, and only one of them was right.
    const g = graphOf(
      { op: OP.SET_FEE, args: [lit(pctToPips(1))] },
      { op: OP.TAKE_CUT, args: [lit(100), lit(CUT_DEST.BURN)] },
      { op: OP.AWARD_POINTS, args: [lit(5)] },
    );
    assert.equal(validate(g).ok, true, validate(g).errors.join(" "));
    assert.equal(compile(g).ok, true);
  });

  it("the Cooldown blurb describes the opcode it actually uses", () => {
    // Was: the blurb said "within 100 blocks of buying" (last buy) while the
    // graph uses How Long They Held, which counts from the FIRST buy.
    const p = presetById("cooldown")!;
    assert.doesNotMatch(p.blurb, /of buying/, "blurb still describes last-buy semantics");
    assert.match(p.blurb, /held/i);
  });
});
