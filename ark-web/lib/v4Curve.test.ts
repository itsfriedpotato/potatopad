import assert from "node:assert/strict";
import {describe, it} from "node:test";

import {bondProgressBps} from "./v4Curve";

describe("bondProgressBps", () => {
  // A real launch's geometry: 29,000 ticks of span, which is 18.17x of price,
  // so a $2,500 open reaches its milestone at about $45,400.
  const START = 405_400;
  const BOND = 376_400; // below start: this token is currency1

  // 🔴 THE POINT OF THIS TEST IS THE MIDDLE, NOT THE ENDS. A tick ratio and
  // a market-cap ratio agree at 0% and 100% and disagree everywhere between,
  // so a test that only pinned the endpoints would pass against the OLD
  // arithmetic and prove nothing. The 25/50/75 rows are the whole guard.
  const at = (pct: number) => START + Math.round((BOND - START) * pct);

  it("is zero at the opening tick and ten thousand at the bond tick", () => {
    assert.equal(bondProgressBps(START, START, BOND), 0);
    assert.equal(bondProgressBps(BOND, START, BOND), 10_000);
  });

  it("reports market-cap progress, not tick progress, in the middle", () => {
    // Three quarters of the TICK span is 8.80x, i.e. $22,003 against a $45,429
    // milestone from a $2,500 open: (22003-2500)/(45429-2500) = 45.4%.
    // The old arithmetic printed 75% there, beside a market cap of $22K and a
    // milestone quoted as $45K.
    const bps = bondProgressBps(at(0.75), START, BOND);
    assert.ok(bps !== null);
    assert.ok(Math.abs(bps - 4_543) <= 20, `three quarters of the ticks should read ~45%, got ${bps}`);
    assert.ok(bps < 7_500, "this is the old tick-linear answer and it must not come back");
  });

  it("halfway in ticks is well under halfway in money", () => {
    // 4.26x = $10,657, which is (10657-2500)/42929 = 19%.
    const bps = bondProgressBps(at(0.5), START, BOND);
    assert.ok(bps !== null);
    assert.ok(Math.abs(bps - 1_900) <= 30, `half the ticks should read ~19%, got ${bps}`);
  });

  it("works in BOTH orientations, since two Arc pools in five sort the other way", () => {
    // Same span, token as currency0: the bond tick sits ABOVE the start and
    // price rises with the tick. The answer must be identical.
    const up = bondProgressBps(START + 29_000 * 0.75, START, START + 29_000);
    const down = bondProgressBps(at(0.75), START, BOND);
    assert.equal(up, down);
  });

  it("clamps, and returns null for a launch with no milestone", () => {
    // AWAY from the milestone is UP here, not down: this token is currency1, so
    // its bond tick sits BELOW its start and price rises as the tick falls.
    // My first version of this line asserted `START - 5_000` was the wrong way
    // and went red - that tick is 3.8% of the way THERE. Worth leaving written
    // down, because getting this backwards is how a direction bug ships.
    assert.equal(bondProgressBps(START + 5_000, START, BOND), 0);
    assert.equal(bondProgressBps(BOND - 5_000, START, BOND), 10_000); // past it
    assert.equal(bondProgressBps(START, START, START), null); // equal ticks: no milestone
  });
});
