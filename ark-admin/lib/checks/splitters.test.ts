/// Splitter clogging.
///
/// 🔴 THE DEFINITION IS THE TEST. A clog is a CARRY, read from the Distributed
/// event, not a balance. POTATO's balance looked fine the whole time its carry
/// ran to $614 with 5% of supply unburned, because the balance also holds parked
/// principal, an unswept token leg and fees that landed seconds ago.
import assert from "node:assert/strict";
import {describe, it} from "node:test";

import {carryLevel} from "./splitters";

describe("carryLevel", () => {
  it("alarms on a large carry however recently it cranked", () => {
    // $614 with a crank 30 minutes ago is what POTATO looked like, and it was
    // the real thing. Recency is not a defence at this size.
    assert.equal(carryLevel(614, 0.5), "alert");
  });

  it("is quiet on a small carry straight after a crank", () => {
    // The cap leaves a remainder by design. A dollar carried on a busy token is
    // the system working, and alarming on it teaches the operator to ignore the
    // panel.
    assert.equal(carryLevel(1.2, 0.3), "ok");
  });

  it("warns on a moderate carry", () => {
    assert.equal(carryLevel(49, 1), "ok");
    assert.equal(carryLevel(50, 1), "warn");
    assert.equal(carryLevel(250, 1), "alert");
  });

  it("escalates on crank silence, but only when something is actually carried", () => {
    // A splitter with nothing to do that has not cranked for a day is a quiet
    // token, not a fault. Silence only matters if money is waiting.
    assert.equal(carryLevel(0, 48), "ok", "nothing carried, so silence is fine");
    assert.equal(carryLevel(5, 5), "warn", "money waiting and a missed pass");
    assert.equal(carryLevel(5, 13), "alert", "money waiting and many missed passes");
  });

  it("treats an unknown last-crank time as not-silent rather than guessing", () => {
    assert.equal(carryLevel(5, null), "ok");
  });
});
