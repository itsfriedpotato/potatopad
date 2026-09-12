/// Thresholds for the gas spike alarm.
///
/// The operator asked to be told about "like 20x gas". The baseline is a rolling
/// median of this panel's own readings, so the only thing worth testing here is
/// that the comparison is right at the edges and that a cold start refuses to
/// guess rather than reporting a spike or an all-clear it cannot justify.
import assert from "node:assert/strict";
import {describe, it} from "node:test";

import {gasLevel} from "./chain";

describe("gasLevel", () => {
  it("says unread when there is no baseline yet", () => {
    // A panel that restarted a minute ago has no history. Reporting "ok" there
    // would be an all-clear it has not earned, which is the exact failure this
    // panel exists to avoid.
    assert.equal(gasLevel(100n, null).level, "unread");
    assert.equal(gasLevel(100n, null).multiple, null);
  });

  it("refuses to divide by a zero baseline", () => {
    assert.equal(gasLevel(100n, 0n).level, "unread");
  });

  it("alarms at 20x and not at 19.99x", () => {
    // Measured to a hundredth on purpose: rounding 19.99 up to an alert trains
    // the operator to ignore the row.
    assert.equal(gasLevel(1999n, 100n).level, "warn");
    assert.equal(gasLevel(2000n, 100n).level, "alert");
  });

  it("warns at 5x", () => {
    assert.equal(gasLevel(499n, 100n).level, "ok");
    assert.equal(gasLevel(500n, 100n).level, "warn");
  });

  it("is ok at or below normal", () => {
    assert.equal(gasLevel(100n, 100n).level, "ok");
    assert.equal(gasLevel(10n, 100n).level, "ok");
  });

  it("reports the multiple it used", () => {
    assert.equal(gasLevel(250n, 100n).multiple, 2.5);
  });
});
