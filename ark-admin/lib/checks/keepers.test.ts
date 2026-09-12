/// Keeper runway.
///
/// 🔴 THE ABSOLUTE FLOOR OUTRANKS THE RUNWAY, and that is the case worth
/// pinning. A wallet holding $1 that has not been observed spending has no
/// measurable burn rate, so a pure runway calculation would return null and the
/// row would read "ok". It is not ok: it is a few hundred transactions from
/// stopping the buybacks whatever the rate turns out to be.
import assert from "node:assert/strict";
import {describe, it} from "node:test";

import {runwayLevel} from "./keepers";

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
