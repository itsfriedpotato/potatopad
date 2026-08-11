import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CUT_DEST,
  GRAPH_VERSION,
  MAX_FEE_PIPS,
  OP,
  pctToPips,
  presetById,
  PRESETS,
  type Arg,
  type Graph,
  type Opcode,
} from "./graph";
import {
  BLOCKS_PER_SECOND,
  CREATOR_WALLET,
  DEFAULT_SCENARIO,
  runScenario,
  type ScenarioConfig,
  type ScenarioResult,
} from "./scenario";

const lit = (v: bigint | number): Arg => ({ kind: "literal", value: BigInt(v) });
const ref = (n: number): Arg => ({ kind: "ref", node: n });
const graphOf = (...nodes: Graph["nodes"]): Graph => ({ version: GRAPH_VERSION, nodes });

const cfg = (over: Partial<ScenarioConfig> = {}): ScenarioConfig => ({ ...DEFAULT_SCENARIO, ...over });

/** A plain 1% fee, for runs where the graph is meant to be out of the way. */
const flatFee = () => graphOf({ op: OP.SET_FEE, args: [lit(pctToPips(1))] });

/** Stops everything, whatever the trade. The reference case for blocked state. */
const blockEverything = () =>
  graphOf({ op: OP.BLOCK_IF, args: [lit(1)] }, { op: OP.SET_FEE, args: [lit(pctToPips(1))] });

const executedOf = (r: ScenarioResult) => r.swaps.filter((s) => !s.blocked);

describe("determinism", () => {
  it("gives a byte-identical result for the same graph and seed", () => {
    for (const p of PRESETS) {
      const a = runScenario(p.build(), DEFAULT_SCENARIO);
      const b = runScenario(p.build(), DEFAULT_SCENARIO);
      assert.deepEqual(a, b, `${p.id} drifted between two identical runs`);
    }
  });

  it("still matches when the same graph object is reused", () => {
    // Guards against the runner mutating the graph it was handed.
    const g = presetById("cooldown")!.build();
    assert.deepEqual(runScenario(g, DEFAULT_SCENARIO), runScenario(g, DEFAULT_SCENARIO));
  });

  it("changes when the seed changes, so the seed is actually doing something", () => {
    const g = presetById("whale")!.build();
    const a = runScenario(g, cfg({ seed: 1 }));
    const b = runScenario(g, cfg({ seed: 2 }));
    assert.notDeepEqual(a.swaps, b.swaps);
  });

  it("sends the identical traffic to two different graphs", () => {
    // The point of an A/B: the sizes, the timing and the buy/sell intent come
    // from the config alone, so any difference in the result is the graph.
    const a = runScenario(flatFee(), DEFAULT_SCENARIO);
    const b = runScenario(presetById("selltax")!.build(), DEFAULT_SCENARIO);
    assert.deepEqual(
      a.swaps.map((s) => [s.blockNumber, s.sizeMilli, s.isSell]),
      b.swaps.map((s) => [s.blockNumber, s.sizeMilli, s.isSell]),
    );
  });

  it("plans the traffic without consulting the graph at all", () => {
    // The stronger version of the above: a graph that stops every trade still
    // gets the same sizes at the same blocks as one that stops none. isSell is
    // excluded on purpose, because with nothing ever bought there is nothing to
    // sell, and that difference is the world reacting rather than the plan.
    const stopped = runScenario(blockEverything(), DEFAULT_SCENARIO);
    const open = runScenario(flatFee(), DEFAULT_SCENARIO);
    assert.deepEqual(
      stopped.swaps.map((s) => [s.blockNumber, s.sizeMilli]),
      open.swaps.map((s) => [s.blockNumber, s.sizeMilli]),
    );
  });

  it("does not mutate the config it was given", () => {
    const original = cfg();
    const copy = { ...original };
    runScenario(flatFee(), original);
    assert.deepEqual(original, copy);
  });
});

describe("a blocked swap did not happen", () => {
  it("moves no price, no money and no volume", () => {
    const r = runScenario(blockEverything(), DEFAULT_SCENARIO);
    assert.equal(r.totals.blockedCount, DEFAULT_SCENARIO.swapCount);
    assert.equal(executedOf(r).length, 0);
    assert.equal(r.totals.volumeMilli, 0n);
    assert.equal(r.totals.lpFeesMilli, 0n);
    assert.equal(r.totals.hookChargesMilli, 0n);
    assert.equal(r.totals.pointsAwarded, 0n);
    assert.equal(r.totals.avgFeePips, 0);
    assert.equal(r.totals.maxFeePips, 0);
    // Price never moved, so every swap saw launch price.
    for (const s of r.swaps) assert.equal(s.priceChangeBps, 0n, `swap ${s.index} saw a moved price`);
    // Attempts still count, which is the whole reason blockedCount is useful.
    assert.equal(r.totals.attemptedVolumeMilli, DEFAULT_SCENARIO.totalVolumeMilli);
  });

  it("leaves balances and the holder count untouched", () => {
    // The fee reads the world back out. If a blocked swap had credited a bag or
    // a holder, the fee would climb away from zero and this would catch it.
    const g = graphOf(
      { op: OP.BLOCK_IF, args: [lit(1)] },
      { op: OP.WALLET_BALANCE, args: [] },
      { op: OP.HOLDER_COUNT, args: [] },
      { op: OP.ADD, args: [ref(1), ref(2)] },
      { op: OP.SET_FEE, args: [ref(3)] },
    );
    const r = runScenario(g, DEFAULT_SCENARIO);
    for (const s of r.swaps) assert.equal(s.feePips, 0, `swap ${s.index} saw a world that had changed`);
  });

  it("does not advance the trade count", () => {
    const g = graphOf(
      { op: OP.BLOCK_IF, args: [lit(1)] },
      { op: OP.TRADE_COUNT, args: [] },
      { op: OP.SET_FEE, args: [ref(1)] },
    );
    // Trade number counts THIS trade, so a run where nothing lands reads 1 every
    // time rather than climbing.
    for (const s of runScenario(g, DEFAULT_SCENARIO).swaps) assert.equal(s.feePips, 1);
  });

  it("does not restart the holding clock", () => {
    // Blocking every buy means nobody ever starts holding, so the held-blocks
    // reading must stay at zero for the whole run.
    const g = graphOf(
      { op: OP.IS_SELL, args: [] },
      { op: OP.NOT, args: [ref(0)] },
      { op: OP.BLOCK_IF, args: [ref(1)] },
      { op: OP.WALLET_HELD_BLOCKS, args: [] },
      { op: OP.SET_FEE, args: [ref(3)] },
    );
    const r = runScenario(g, DEFAULT_SCENARIO);
    for (const s of r.swaps) assert.equal(s.feePips, 0);
    assert.equal(r.totals.volumeMilli, 0n, "nobody could buy, so nobody could sell either");
  });

  it("keeps the decided cut on the row but out of the totals", () => {
    // The row says what the graph DECIDED. The totals say what happened. Anyone
    // summing the rows themselves needs to see these disagree on purpose.
    const g = graphOf(
      { op: OP.TAKE_CUT, args: [lit(500), lit(CUT_DEST.TREASURY)] },
      { op: OP.BLOCK_IF, args: [lit(1)] },
      { op: OP.SET_FEE, args: [lit(pctToPips(5))] },
    );
    const r = runScenario(g, DEFAULT_SCENARIO);
    assert.ok(r.swaps[0].cuts.length > 0, "the graph still decided on a cut");
    assert.equal(r.swaps[0].feePips, Number(pctToPips(5)));
    assert.equal(r.totals.hookChargesMilli, 0n, "a cut from a trade that never happened is not money");
    assert.equal(r.totals.lpFeesMilli, 0n);
  });
});

describe("the presets, run for real", () => {
  it("Cooldown stops a meaningful share of the default run", () => {
    const r = runScenario(presetById("cooldown")!.build(), DEFAULT_SCENARIO);
    assert.ok(r.totals.blockedCount > 0, "the default scenario must be dense enough to trip a cooldown");
    // Only sells, and only from wallets that had just bought.
    for (const s of r.swaps.filter((x) => x.blocked)) assert.equal(s.isSell, true);
    assert.ok(executedOf(r).length > 0, "it must not stop everything either");
    assert.match(r.findings.join(" "), /stopped \d+ of the \d+ trades/);
  });

  it("Anti-snipe settles once the run outlives the window", () => {
    // 50 blocks is five seconds. A sixty second run is twelve windows long, so
    // the opening fee has to be a small part of the average by the end.
    const r = runScenario(presetById("antisnipe")!.build(), DEFAULT_SCENARIO);
    const runs = executedOf(r);
    const first = runs[0];
    const last = runs[runs.length - 1];
    assert.equal(first.blockNumber, 0n, "the launch trade is the first one");
    assert.equal(first.feePips, Number(pctToPips(25)));
    assert.equal(last.feePips, Number(pctToPips(1)));
    assert.ok(r.totals.avgFeePips < first.feePips / 2, `average ${r.totals.avgFeePips} did not fall`);
    assert.equal(r.totals.maxFeePips, Number(pctToPips(25)));
  });

  it("Anti-snipe reports the window when the run is too short to leave it", () => {
    // Two seconds is inside the 50 block window from end to end, so the fee never
    // settles and the run should say so rather than looking like a 25% coin.
    const r = runScenario(presetById("antisnipe")!.build(), cfg({ durationSeconds: 2 }));
    assert.ok(r.totals.avgFeePips > 200_000, "the whole run sat in the opening window");
    assert.match(r.findings.join(" "), /lasted long enough to see it settle/);
  });

  it("Deflationary burns its cut and keeps it out of the LP fee", () => {
    const r = runScenario(presetById("burn")!.build(), DEFAULT_SCENARIO);
    const t = r.totals;
    assert.ok(t.byDest.burnMilli > 0n, "the burn never happened");
    assert.equal(t.byDest.treasuryMilli, 0n);
    assert.equal(t.byDest.holdersMilli, 0n);
    assert.equal(t.hookChargesMilli, t.byDest.burnMilli);
    // The fee is a flat 1% of everything that executed, and the burn is nowhere
    // in it. Conflating the two is the single most misleading thing this could do.
    assert.equal(t.lpFeesMilli, t.volumeMilli / 100n);
    assert.ok(t.lpFeesMilli !== t.hookChargesMilli, "the two must be tracked apart");
    assert.match(r.findings.join(" "), /burned/);
  });

  it("Diamond hands awards points and never charges more than its ceiling", () => {
    const r = runScenario(presetById("diamond")!.build(), cfg({ durationSeconds: 600 }));
    assert.ok(r.totals.pointsAwarded > 0n);
    assert.ok(r.totals.maxFeePips <= Number(pctToPips(10)));
  });

  it("Sell tax charges sellers more, and the run says so", () => {
    const r = runScenario(presetById("selltax")!.build(), DEFAULT_SCENARIO);
    for (const s of executedOf(r)) {
      assert.equal(s.feePips, Number(pctToPips(s.isSell ? 5 : 1)));
    }
    assert.match(r.findings.join(" "), /getting out costs a lot more/);
  });

  it("runs every preset without throwing and keeps every number in range", () => {
    for (const p of PRESETS) {
      const r = runScenario(p.build(), DEFAULT_SCENARIO);
      assert.equal(r.swaps.length, DEFAULT_SCENARIO.swapCount, p.id);
      assert.ok(r.totals.avgFeePips >= 0 && r.totals.avgFeePips <= MAX_FEE_PIPS, p.id);
      assert.ok(r.totals.maxFeePips >= 0 && r.totals.maxFeePips <= MAX_FEE_PIPS, p.id);
      assert.ok(r.totals.pointsAwarded >= 0n, p.id);
      for (const s of r.swaps) {
        assert.ok(s.feePips >= 0 && s.feePips <= MAX_FEE_PIPS, `${p.id} swap ${s.index}`);
        assert.ok(s.wallet >= 0 && s.wallet < DEFAULT_SCENARIO.walletCount, `${p.id} swap ${s.index}`);
      }
    }
  });
});

describe("the books balance", () => {
  const check = (r: ScenarioResult, label: string) => {
    const t = r.totals;
    const ran = executedOf(r);
    const blocked = r.swaps.filter((s) => s.blocked);

    assert.equal(ran.length + blocked.length, r.config.swapCount, `${label}: swap count`);
    assert.equal(t.blockedCount, blocked.length, `${label}: blockedCount`);
    assert.equal(
      t.volumeMilli,
      ran.reduce((sum, s) => sum + s.sizeMilli, 0n),
      `${label}: executed volume is the sum of what executed`,
    );
    assert.equal(
      t.attemptedVolumeMilli,
      r.swaps.reduce((sum, s) => sum + s.sizeMilli, 0n),
      `${label}: attempted volume is the sum of everything tried`,
    );
    assert.equal(t.attemptedVolumeMilli, r.config.totalVolumeMilli, `${label}: attempts match the config`);
    assert.ok(t.volumeMilli <= t.attemptedVolumeMilli, `${label}: executed cannot exceed attempted`);
    assert.equal(
      t.byDest.treasuryMilli + t.byDest.burnMilli + t.byDest.holdersMilli,
      t.hookChargesMilli,
      `${label}: destinations must sum to the hook charges`,
    );
    assert.equal(
      t.pointsAwarded,
      ran.reduce((sum, s) => sum + s.points, 0n),
      `${label}: points come only from trades that happened`,
    );
    assert.equal(
      t.maxFeePips,
      ran.reduce((max, s) => Math.max(max, s.feePips), 0),
      `${label}: max fee is over what executed`,
    );
    if (ran.length > 0) {
      const mean = Math.round(ran.reduce((sum, s) => sum + s.feePips, 0) / ran.length);
      assert.equal(t.avgFeePips, mean, `${label}: average fee is over what executed`);
    }
    // Fees and cuts are both taken out of the trades that happened, so neither
    // can be larger than the volume that happened.
    assert.ok(t.lpFeesMilli <= t.volumeMilli, `${label}: LP fees exceed volume`);
    assert.ok(t.hookChargesMilli <= t.volumeMilli, `${label}: cuts exceed volume`);
  };

  it("reconciles for every preset", () => {
    for (const p of PRESETS) check(runScenario(p.build(), DEFAULT_SCENARIO), p.id);
  });

  it("reconciles when several cuts stack on one swap", () => {
    const g = graphOf(
      { op: OP.TAKE_CUT, args: [lit(300), lit(CUT_DEST.BURN)] },
      { op: OP.TAKE_CUT, args: [lit(200), lit(CUT_DEST.HOLDERS)] },
      { op: OP.TAKE_CUT, args: [lit(400), lit(CUT_DEST.TREASURY)] },
      { op: OP.SET_FEE, args: [lit(pctToPips(2))] },
    );
    const r = runScenario(g, DEFAULT_SCENARIO);
    check(r, "three cuts");
    assert.ok(r.totals.byDest.burnMilli > 0n);
    assert.ok(r.totals.byDest.holdersMilli > 0n);
    assert.ok(r.totals.byDest.treasuryMilli > 0n);
  });

  it("reconciles when everything is blocked and when nothing is", () => {
    check(runScenario(blockEverything(), DEFAULT_SCENARIO), "all blocked");
    check(runScenario(flatFee(), DEFAULT_SCENARIO), "none blocked");
  });

  it("reconciles across a range of configs", () => {
    const configs: ScenarioConfig[] = [
      cfg({ swapCount: 1 }),
      cfg({ swapCount: 0 }),
      cfg({ sellRatio: 0 }),
      cfg({ sellRatio: 1 }),
      cfg({ walletCount: 1 }),
      cfg({ durationSeconds: 0 }),
      cfg({ totalVolumeMilli: 0n }),
      cfg({ totalVolumeMilli: 5_000_000n, swapCount: 400, durationSeconds: 86_400 }),
    ];
    for (const c of configs) {
      check(runScenario(presetById("burn")!.build(), c), JSON.stringify({ ...c, totalVolumeMilli: String(c.totalVolumeMilli) }));
    }
  });
});

describe("the world evolves the way a chain would", () => {
  it("puts the launch trade at block zero and never goes backwards", () => {
    const r = runScenario(flatFee(), DEFAULT_SCENARIO);
    assert.equal(r.swaps[0].blockNumber, 0n);
    for (let i = 1; i < r.swaps.length; i++) {
      assert.ok(r.swaps[i].blockNumber >= r.swaps[i - 1].blockNumber, `swap ${i} went back in time`);
    }
    const last = r.swaps[r.swaps.length - 1];
    assert.ok(last.blockNumber <= BigInt(DEFAULT_SCENARIO.durationSeconds) * BLOCKS_PER_SECOND);
  });

  it("derives seconds from blocks at ten blocks a second", () => {
    for (const s of runScenario(flatFee(), cfg({ durationSeconds: 300 })).swaps) {
      assert.equal(s.secondsSinceLaunch, s.blockNumber / BLOCKS_PER_SECOND);
    }
  });

  it("lets price climb on buy pressure and fall on sell pressure", () => {
    const buys = runScenario(flatFee(), cfg({ sellRatio: 0 }));
    const sells = runScenario(flatFee(), cfg({ sellRatio: 0.95 }));
    const end = (r: ScenarioResult) => r.swaps[r.swaps.length - 1].priceChangeBps;
    assert.ok(end(buys) > 0n, `buy-only run ended at ${end(buys)}`);
    assert.ok(end(sells) < end(buys), "a run full of sells must end below a run full of buys");
    assert.equal(runScenario(flatFee(), DEFAULT_SCENARIO).swaps[0].priceChangeBps, 0n, "launch is the baseline");
  });

  it("only ever sells from a wallet that holds something", () => {
    // Charge a distinctive fee for the impossible case, then assert it never
    // happened. Nobody can sell tokens they were never given.
    const g = graphOf(
      { op: OP.IS_SELL, args: [] },
      { op: OP.WALLET_BALANCE, args: [] },
      { op: OP.EQUALS, args: [ref(1), lit(0)] },
      { op: OP.AND, args: [ref(0), ref(2)] },
      { op: OP.IF_ELSE, args: [ref(3), lit(pctToPips(5)), lit(pctToPips(1))] },
      { op: OP.SET_FEE, args: [ref(4)] },
    );
    const r = runScenario(g, DEFAULT_SCENARIO);
    for (const s of r.swaps) {
      assert.equal(s.feePips, Number(pctToPips(1)), `swap ${s.index} sold from an empty wallet`);
    }
    // The first trade cannot be a sell, because nobody holds anything yet.
    assert.equal(r.swaps[0].isSell, false);
  });

  it("shares one dice roll between trades in the same block", () => {
    // Ten blocks a second means dense traffic collides, and the jackpot preset
    // pays out per block rather than per trade. Worth knowing before launching it.
    const r = runScenario(presetById("jackpot")!.build(), cfg({ swapCount: 400, durationSeconds: 10 }));
    const byBlock = new Map<string, Set<number>>();
    for (const s of r.swaps) {
      const key = s.blockNumber.toString();
      if (!byBlock.has(key)) byBlock.set(key, new Set());
      byBlock.get(key)!.add(s.feePips);
    }
    const crowded = [...byBlock.values()].filter((fees) => fees.size > 1);
    assert.equal(crowded.length, 0, "one block, one roll, one fee");
    assert.ok(r.swaps.length > byBlock.size, "this config must actually crowd trades into shared blocks");
    assert.match(r.findings.join(" "), /same block/);
  });

  it("counts a wallet as a holder only while it holds", () => {
    // Offset by one so an underflow reads as zero rather than hiding in the
    // clamp that SET_FEE applies to negatives.
    const g = graphOf(
      { op: OP.HOLDER_COUNT, args: [] },
      { op: OP.ADD, args: [ref(0), lit(1)] },
      { op: OP.SET_FEE, args: [ref(1)] },
    );
    const r = runScenario(g, cfg({ walletCount: 5 }));
    for (const s of r.swaps) {
      assert.ok(s.feePips >= 1 && s.feePips <= 6, `holder count ${s.feePips - 1} is outside the wallet set`);
    }
    assert.equal(r.swaps[0].feePips, 1, "nobody holds anything at launch");
  });
});

describe("findings", () => {
  const noEmDashes = (findings: string[]) => {
    for (const f of findings) {
      assert.doesNotMatch(f, /—|--/, `house style: "${f}"`);
      assert.ok(f.length > 0);
    }
  };

  it("leads with the worst thing it found", () => {
    const r = runScenario(blockEverything(), DEFAULT_SCENARIO);
    assert.match(r.findings[0], /Not one trade got through/);
    noEmDashes(r.findings);
  });

  it("names the honeypot when the creator is the only one who can sell", () => {
    const honeypot = graphOf(
      { op: OP.IS_CREATOR, args: [] },
      { op: OP.NOT, args: [ref(0)] },
      { op: OP.IS_SELL, args: [] },
      { op: OP.AND, args: [ref(1), ref(2)] },
      { op: OP.BLOCK_IF, args: [ref(3)] },
      { op: OP.SET_FEE, args: [lit(pctToPips(1))] },
    );
    const r = runScenario(honeypot, DEFAULT_SCENARIO);
    assert.match(r.findings.join(" "), /honeypot/i);
    // And it was observed, not assumed: the creator really did get out.
    const creatorSells = executedOf(r).filter((s) => s.isSell && s.wallet === CREATOR_WALLET);
    assert.ok(creatorSells.length > 0);
  });

  it("does not cry honeypot at a cooldown that happens to spare the creator", () => {
    // A cooldown blocks hasty sellers and lets patient ones through, including
    // the creator. Calling that a honeypot would teach people to ignore the word.
    const r = runScenario(presetById("cooldown")!.build(), DEFAULT_SCENARIO);
    assert.doesNotMatch(r.findings.join(" "), /honeypot/i);
  });

  it("says when a cut earns more than the pool does", () => {
    const g = graphOf(
      { op: OP.TAKE_CUT, args: [lit(1000), lit(CUT_DEST.TREASURY)] },
      { op: OP.SET_FEE, args: [lit(pctToPips(0.3))] },
    );
    const r = runScenario(g, DEFAULT_SCENARIO);
    assert.ok(r.totals.hookChargesMilli > r.totals.lpFeesMilli);
    assert.match(r.findings.join(" "), /never reaches liquidity providers/);
  });

  it("calls out a punitive average fee", () => {
    const r = runScenario(graphOf({ op: OP.SET_FEE, args: [lit(pctToPips(40))] }), DEFAULT_SCENARIO);
    assert.match(r.findings.join(" "), /average trade paid 40%/);
  });

  it("says when a max-buy limit is stopping people getting in", () => {
    // A 0.08 ETH cap on buys reads as reasonable on the canvas. Run against real
    // order flow it turns away a large minority of buyers, which is the sort of
    // thing only a sequence of trades can show you.
    const maxBuy = graphOf(
      { op: OP.SWAP_SIZE, args: [] },
      { op: OP.GREATER, args: [ref(0), lit(80)] },
      { op: OP.IS_SELL, args: [] },
      { op: OP.NOT, args: [ref(2)] },
      { op: OP.AND, args: [ref(1), ref(3)] },
      { op: OP.BLOCK_IF, args: [ref(4)] },
      { op: OP.SET_FEE, args: [lit(pctToPips(1))] },
    );
    const r = runScenario(maxBuy, DEFAULT_SCENARIO);
    assert.ok(r.totals.blockedCount > 0 && executedOf(r).length > 0);
    for (const s of r.swaps.filter((x) => x.blocked)) assert.equal(s.isSell, false);
    assert.match(r.findings.join(" "), /attempted buys were stopped/);
  });

  it("notices a graph that reacted to nothing", () => {
    const r = runScenario(flatFee(), DEFAULT_SCENARIO);
    assert.match(r.findings.join(" "), /reacted to anything/);
  });

  it("stays quiet about a graph that behaved well", () => {
    // Anti-snipe over a long run is a plain fee curve that traps nobody. Padding
    // this panel with something reassuring would train people to skim it.
    const r = runScenario(presetById("antisnipe")!.build(), DEFAULT_SCENARIO);
    assert.deepEqual(r.findings, []);
  });

  it("never runs long and never breaks house style", () => {
    for (const p of PRESETS) {
      const r = runScenario(p.build(), DEFAULT_SCENARIO);
      assert.ok(r.findings.length <= 6, `${p.id} produced ${r.findings.length} findings`);
      noEmDashes(r.findings);
    }
  });
});

describe("it never throws", () => {
  // Same rationale as graph.ts: the editor calls this while someone is mid-edit,
  // so a half-built graph or a nonsense config has to produce a report of nothing
  // happening rather than an exception.

  const hostileGraphs: Graph[] = [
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
    graphOf({ op: OP.SET_FEE, args: [lit(-999_999_999)] }),
    graphOf({ op: OP.TAKE_CUT, args: [lit(999_999), lit(77)] }),
    graphOf({ op: OP.AWARD_POINTS, args: [lit(-5)] }),
    graphOf(),
    { version: 999, nodes: [{ op: OP.SET_FEE, args: [] }] },
  ];

  it("survives a hostile graph", () => {
    for (const g of hostileGraphs) {
      const r = runScenario(g, cfg({ swapCount: 40 }));
      assert.equal(r.swaps.length, 40);
      assert.ok(r.totals.avgFeePips >= 0 && r.totals.avgFeePips <= MAX_FEE_PIPS);
      assert.ok(r.totals.hookChargesMilli >= 0n);
      assert.ok(r.totals.pointsAwarded >= 0n);
    }
  });

  it("survives a fee block with nothing plugged into it", () => {
    // Regression, and the reason nothing from simulate() is trusted raw:
    // decode() accepts a SET_FEE with no inputs, evalNode reads the missing
    // argument as undefined, and simulate() hands back a NaN fee. Turning that
    // into a bigint throws, so the whole report used to die on one bad byte.
    const r = runScenario(graphOf({ op: OP.SET_FEE, args: [] }), cfg({ swapCount: 20 }));
    for (const s of r.swaps) assert.equal(s.feePips, 0, "an unwired fee is no fee, not NaN");
    assert.equal(r.totals.lpFeesMilli, 0n);
    assert.equal(r.totals.avgFeePips, 0);
  });

  it("survives a config that is not a graph at all", () => {
    const notAGraph = { version: GRAPH_VERSION } as unknown as Graph;
    assert.equal(runScenario(notAGraph, cfg({ swapCount: 10 })).swaps.length, 10);
  });

  it("survives a hostile config", () => {
    const bad = [
      cfg({ swapCount: 0 }),
      cfg({ swapCount: -5 }),
      cfg({ swapCount: Number.NaN }),
      cfg({ swapCount: 1e9 }),
      cfg({ walletCount: 0 }),
      cfg({ walletCount: -3 }),
      cfg({ walletCount: Number.POSITIVE_INFINITY }),
      cfg({ sellRatio: 1.5 }),
      cfg({ sellRatio: -1 }),
      cfg({ sellRatio: Number.NaN }),
      cfg({ durationSeconds: -100 }),
      cfg({ durationSeconds: Number.NaN }),
      cfg({ totalVolumeMilli: -5_000n }),
      cfg({ seed: -1 }),
      cfg({ seed: Number.NaN }),
      cfg({ seed: 2 ** 40 }),
    ];
    for (const c of bad) {
      const r = runScenario(presetById("cooldown")!.build(), c);
      assert.ok(r.swaps.length >= 0);
      assert.ok(r.config.walletCount >= 1, "there is always at least one trader");
      assert.ok(r.config.sellRatio >= 0 && r.config.sellRatio <= 1);
      assert.ok(r.config.totalVolumeMilli >= 0n);
      assert.equal(r.swaps.length, r.config.swapCount);
      for (const s of r.swaps) assert.ok(s.wallet >= 0 && s.wallet < r.config.walletCount);
    }
  });

  it("survives a config that lost its bigint on the way through storage", () => {
    // JSON cannot hold a bigint, so a saved scenario comes back with a string.
    const stored = { ...DEFAULT_SCENARIO, totalVolumeMilli: "12345" } as unknown as ScenarioConfig;
    const r = runScenario(flatFee(), stored);
    assert.equal(r.config.totalVolumeMilli, 12_345n);
    assert.equal(r.totals.attemptedVolumeMilli, 12_345n);
  });

  it("reports an empty run rather than refusing", () => {
    const r = runScenario(flatFee(), cfg({ swapCount: 0 }));
    assert.deepEqual(r.swaps, []);
    assert.deepEqual(r.findings, []);
    assert.equal(r.totals.attemptedVolumeMilli, 0n, "no swaps means no volume, so the books still balance");
    assert.equal(r.totals.avgFeePips, 0);
  });
});
