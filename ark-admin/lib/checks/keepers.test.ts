/// Keeper runway.
///
/// 🔴 THE ABSOLUTE FLOOR OUTRANKS THE RUNWAY, and that is the case worth
/// pinning. A wallet holding $1 that has not been observed spending has no
/// measurable burn rate, so a pure runway calculation would return null and the
/// row would read "ok". It is not ok: it is a few hundred transactions from
/// stopping the buybacks whatever the rate turns out to be.
import assert from "node:assert/strict";
import {describe, it} from "node:test";
import {parseEther} from "viem";

import {
  burnPerDay,
  describe as describeKeeper,
  measured,
  recordBalance,
  reserveLevel,
  runwayLevel,
  sayDays,
} from "./keepers";

describe("runwayLevel", () => {
  it("alarms on an almost empty wallet even with no measured burn", () => {
    const r = runwayLevel(1, null);
    assert.equal(r.level, "alert");
  });

  it("does not alarm on a healthy balance with no measured burn", () => {
    // Not yet measurable is not the same as fine forever, but it is not an
    // alarm either. The row says the burn rate is unmeasured.
    const r = runwayLevel(500, null);
    assert.equal(r.level, "ok");
    assert.equal(r.days, null);
  });

  it("alarms under two days and warns under seven", () => {
    assert.equal(runwayLevel(100, 60).level, "alert", "1.7 days");
    assert.equal(runwayLevel(100, 20).level, "warn", "5 days");
    assert.equal(runwayLevel(100, 5).level, "ok", "20 days");
  });

  it("reports the days it computed", () => {
    const r = runwayLevel(100, 25);
    assert.equal(r.days, 4);
  });

  it("treats a zero burn rate as unmeasurable rather than infinite runway", () => {
    const r = runwayLevel(100, 0);
    assert.equal(r.level, "ok");
    assert.equal(r.days, null);
  });
});

/* ----------------------------------------------------- the burn measurement -- */

const HOUR = 3_600_000;

/// Build a history for a fresh id and return the time of the next reading.
function seed(id: string, t0: number, balances: number[]): number {
  balances.forEach((b, i) => recordBalance(id, t0 + i * HOUR, parseEther(String(b))));
  return t0 + balances.length * HOUR;
}

describe("burnPerDay", () => {
  it("REGRESSION: one outflow in a one hour window is not a daily rate", () => {
    // This is the line the operator quoted. A single ~$328 movement inside a 60
    // minute window used to be multiplied by 24 into "$7865.95/day", and the
    // runway computed from it printed "About 0.0 days left" on a wallet nobody
    // had touched in days. One hour of a wallet's life is not its habit.
    const t0 = 1_700_000_000_000;
    recordBalance("reg", t0, parseEther("328.5"));
    const b = burnPerDay("reg", t0 + HOUR, parseEther("0.5"));
    assert.equal(measured(b), false, "a one hour window must not produce a rate");
    if (!measured(b)) assert.equal(b.reason, "window");
  });

  it("refuses a rate when a long window holds only one spend", () => {
    // Six hours containing exactly one outflow is the same lie told more
    // slowly. A deployment does not become a habit by being watched for longer.
    const t0 = 1_700_100_000_000;
    const now = seed("one-drop", t0, [100, 100, 100, 100, 100, 100]);
    const b = burnPerDay("one-drop", now, parseEther("50"));
    assert.equal(measured(b), false);
    if (!measured(b)) {
      assert.equal(b.reason, "evidence");
      assert.equal(b.drops, 1);
    }
  });

  it("measures a rate once spending is spread across the window", () => {
    const t0 = 1_700_200_000_000;
    const now = seed("steady", t0, [100, 90, 80, 70, 60, 50]);
    const b = burnPerDay("steady", now, parseEther("40"));
    assert.equal(measured(b), true);
    if (measured(b)) {
      assert.equal(b.drops, 6);
      assert.equal(Math.round(b.hours), 6);
      // 60 USDC of outflow over 6 hours is 240/day.
      assert.equal(Math.round(b.perDay), 240);
    }
  });

  it("a top-up no longer destroys the measurement window", () => {
    // The old code saw a negative NET spend, threw the whole history away and
    // restarted the warm-up, so a hand-topped-up wallet lived permanently in the
    // state where the number was worst. Outflow is now the sum of the decreases,
    // so a deposit is ignored rather than confusing.
    const t0 = 1_700_300_000_000;
    const now = seed("topped", t0, [100, 90, 80, 200, 190, 180]);
    const b = burnPerDay("topped", now, parseEther("170"));
    assert.equal(measured(b), true, "a deposit must not void the window");
    if (measured(b)) {
      // Decreases only: 10 + 10 + 10 + 10 + 10 = 50 over 6h = 200/day.
      assert.equal(Math.round(b.perDay), 200);
      assert.equal(b.drops, 5);
    }
  });

  it("a wallet that only gains has no burn rate", () => {
    const t0 = 1_700_400_000_000;
    const now = seed("gaining", t0, [10, 20, 30, 40, 50, 60]);
    assert.equal(measured(burnPerDay("gaining", now, parseEther("70"))), false);
  });
});

describe("saying how long is left", () => {
  it("never prints 0.0 days for a wallet that still has hours", () => {
    // `days.toFixed(1)` rendered anything under 72 minutes as "0.0", which reads
    // as empty-right-now and was half of what made the quoted line alarming.
    for (const days of [0.001, 0.01, 0.04, 0.2, 0.9]) {
      assert.ok(!sayDays(days).includes("0.0"), `${days} rendered as ${sayDays(days)}`);
    }
  });

  it("says hours under a day and days above two", () => {
    assert.match(sayDays(0.5), /hours/);
    assert.match(sayDays(5), /days/);
    assert.equal(sayDays(0.01), "under an hour");
  });
});

/* ---------------------------------------------------- the two keeper models -- */

describe("the deploy wallet is a reserve, not a rate", () => {
  it("alarms below the floor the deploy scripts themselves require", () => {
    // contracts-ark/script/*.s.sol all carry MIN_DEPLOYER_BALANCE = 3e18 and
    // refuse to run under it, so below $3 "can this pay for a fix" is a measured
    // no rather than an estimate.
    assert.equal(reserveLevel(2.99), "alert");
    assert.equal(reserveLevel(5), "warn");
    assert.equal(reserveLevel(50), "ok");
  });

  it("never quotes a runway in days for a reserve wallet, however it is spending", () => {
    const t0 = 1_700_500_000_000;
    const now = seed("res", t0, [100, 90, 80, 70, 60, 50]);
    const burn = burnPerDay("res", now, parseEther("40"));
    const out = describeKeeper("reserve", 40, burn, "the deploy wallet.");
    assert.ok(!/days left/.test(out.detail), out.detail);
    assert.match(out.detail, /lumps rather than at a rate/);
  });

  it("tells the operator to top up before a launch, in those words", () => {
    const t0 = 1_700_600_000_000;
    const burn = burnPerDay("empty-res", t0, parseEther("1"));
    const out = describeKeeper("reserve", 1, burn, "the deploy wallet.");
    assert.equal(out.level, "alert");
    assert.match(out.detail, /TOP THIS UP BEFORE THE NEXT LAUNCH/);
    assert.match(out.detail, /refuse to start/);
  });

  it("says plainly when a rate keeper has too little history, instead of guessing", () => {
    const t0 = 1_700_700_000_000;
    recordBalance("thin", t0, parseEther("500"));
    const burn = burnPerDay("thin", t0 + HOUR, parseEther("400"));
    const out = describeKeeper("rate", 400, burn, "collects LP fees.");
    assert.match(out.detail, /Runway cannot be estimated yet/);
    assert.ok(!/\/day/.test(out.detail), "no rate may be quoted from one hour");
  });

  it("still guards a rate keeper during the six hours it has no runway", () => {
    // The burn history is in memory, so every redeploy restarts it and a rate
    // keeper spends six hours with no runway estimate. Without an absolute floor
    // the only tripwire in that gap is $2, which is nothing on a wallet that
    // cranks every splitter hourly.
    const t0 = 1_700_800_000_000;
    recordBalance("warmup", t0, parseEther("15"));
    const burn = burnPerDay("warmup", t0 + HOUR, parseEther("12"));
    const out = describeKeeper("rate", 12, burn, "collects LP fees.");
    assert.equal(out.level, "warn", "a thin balance must warn even with no measurable rate");
    assert.match(out.detail, /balance alone is thin/);

    // And a healthy balance in the same warm-up stays quiet.
    recordBalance("warmup2", t0, parseEther("900"));
    const ok = describeKeeper(
      "rate",
      880,
      burnPerDay("warmup2", t0 + HOUR, parseEther("880")),
      "collects LP fees."
    );
    assert.equal(ok.level, "ok");
  });
});
