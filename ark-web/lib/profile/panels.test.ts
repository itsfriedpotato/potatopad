import {describe, it} from "node:test";
import assert from "node:assert/strict";

import {
  PANEL_PARAM,
  PROFILE_PANELS,
  panelHref,
  profilePanelFor,
  type ProfilePanelKey,
} from "./panels";

/*//////////////////////////////////////////////////////////////////////////
    WHICH PANEL A URL ASKS FOR

    The value comes off a query string, so it is whatever a visitor typed. The
    properties worth pinning are that nothing a stranger can put in a URL takes
    the page down, and that the fallback is a real panel rather than a blank.
//////////////////////////////////////////////////////////////////////////*/

describe("a URL picks a panel, and junk picks the default", () => {
  it("takes a known key", () => {
    assert.equal(profilePanelFor("positions"), "positions");
    assert.equal(profilePanelFor("launches"), "launches");
  });

  it("falls back when nothing is asked for", () => {
    assert.equal(profilePanelFor(undefined), "positions");
    assert.equal(profilePanelFor(""), "positions");
  });

  it("falls back rather than throwing on anything else", () => {
    // A query parameter is attacker controlled in the boring sense: anyone can
    // paste a link. None of these may reach a switch that assumes a valid key.
    for (const junk of ["history", "activity", "POSITIONS", "../../etc", "<script>", "0"]) {
      assert.equal(profilePanelFor(junk), "positions", junk);
    }
  });

  it("🔴 refuses a repeated parameter instead of guessing", () => {
    // `?tab=a&tab=b` arrives as an array. It is not a request for `a`; it is
    // malformed, and picking a half is how a caller starts trusting the guess.
    assert.equal(profilePanelFor(["launches", "positions"]), "positions");
    assert.equal(profilePanelFor([]), "positions");
  });

  it("always returns a key that exists in the list", () => {
    // The fallback has to BE a panel, or the page renders a tab bar with
    // nothing selected and a body with nothing in it.
    for (const raw of [undefined, "", "nope", ["a"], "launches"]) {
      const key: ProfilePanelKey = profilePanelFor(raw as string | string[] | undefined);
      assert.ok(PROFILE_PANELS.some((p) => p.key === key), `${key} is not a panel`);
    }
  });
});

describe("the panel list is the design decision, so it is asserted", () => {
  it("🔴 ships no panel that opens onto nothing", () => {
    // The reference carries Positions / History / Activity / Launches. History
    // and Activity need a ledger index Arc does not have, and an EMPTY tab is
    // a claim: it says we looked and there is nothing, about a history that
    // exists on chain and that we simply cannot see. A missing tab says only
    // that we do not offer it, which is true.
    const keys = PROFILE_PANELS.map((p) => p.key);
    assert.deepEqual(keys, ["positions", "launches"]);
    assert.ok(!keys.includes("history" as ProfilePanelKey));
    assert.ok(!keys.includes("activity" as ProfilePanelKey));
  });

  it("lands on positions, because that is what the page is for", () => {
    assert.equal(PROFILE_PANELS[0].key, "positions");
    assert.equal(profilePanelFor(undefined), PROFILE_PANELS[0].key);
  });

  it("has a label for every key and no duplicates", () => {
    const keys = PROFILE_PANELS.map((p) => p.key);
    assert.equal(new Set(keys).size, keys.length);
    for (const p of PROFILE_PANELS) assert.ok(p.label.length > 0, `${p.key} has no label`);
  });
});

describe("the href a tab points at", () => {
  it("leaves the default panel clean", () => {
    // `/u/name` and `/u/name?tab=positions` are the same page, and the shorter
    // one is what somebody pastes.
    assert.equal(panelHref("gold-arcadia", "positions"), "/u/gold-arcadia");
  });

  it("names the panel otherwise", () => {
    assert.equal(panelHref("gold-arcadia", "launches"), `/u/gold-arcadia?${PANEL_PARAM}=launches`);
  });

  it("escapes the handle, which is user supplied", () => {
    // A username is `[a-z0-9-]` today, but this builds a URL and the validator
    // is not this function's to assume. An address handle is hex and safe; a
    // future handle rule that admitted more would break the link silently.
    assert.equal(panelHref("a b", "launches"), `/u/a%20b?${PANEL_PARAM}=launches`);
    assert.ok(!panelHref("a/../b", "positions").includes("/../"));
  });

  it("🔴 drops every other parameter, and `?x=` is the one that matters", () => {
    // The X connect result is a ONE TIME message. Carrying it across a tab
    // click would re-announce "X connected." on every panel change, long after
    // the round trip that earned it.
    for (const key of PROFILE_PANELS.map((p) => p.key)) {
      assert.ok(!panelHref("gold-arcadia", key).includes("x="), key);
    }
  });
});
