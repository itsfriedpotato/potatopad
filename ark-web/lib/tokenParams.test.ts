import {describe, it} from "node:test";
import assert from "node:assert/strict";

import {mergeParams} from "./tokenParams";

/*//////////////////////////////////////////////////////////////////////////
    THE CLOBBER, ASSERTED IN BOTH DIRECTIONS

    `ChartRange` shipped `href={`?range=${key}`}` and it was correct while the
    route had exactly one parameter. The defect only exists once a second one
    does, which is why no test caught it: there was nothing to lose. These
    assert the property that a merge is FOR - that touching one control leaves
    the others where the reader put them - rather than asserting the shape of
    the string, which would go green on a helper that merged nothing.
//////////////////////////////////////////////////////////////////////////*/

describe("mergeParams carries the parameters a link does not touch", () => {
  it("keeps the tab when the chart range changes", () => {
    // The ChartRange bug, in the direction that loses the reader's panel.
    const href = mergeParams({range: "1d", tab: "trades"}, {range: "7d"});
    assert.match(href, /range=7d/);
    assert.match(href, /tab=trades/);
  });

  it("keeps the range when the panel changes", () => {
    // And the same bug in the other direction: a bare `?tab=fees` would send a
    // reader who had waited through a 7d walk back to the default range.
    const href = mergeParams({range: "7d", tab: "trades"}, {tab: "fees"});
    assert.match(href, /range=7d/);
    assert.match(href, /tab=fees/);
  });

  it("survives a round trip through both controls", () => {
    // The failure was cumulative: each control looked fine alone and the pair
    // lost state on every other click.
    let p = {range: "1d"};
    const a = mergeParams(p, {tab: "trades"});
    const b = mergeParams({range: "1d", tab: "trades"}, {range: "7d"});
    assert.match(a, /tab=trades/);
    assert.match(b, /range=7d/);
    assert.match(b, /tab=trades/);
  });
});

describe("mergeParams distinguishes 'leave it' from 'remove it'", () => {
  it("removes a key given null", () => {
    // The tab links need this: moving to another panel must drop the trades
    // slice, or Taxes carries an index that means nothing there and coming back
    // lands the reader on page 3 instead of on the newest trades.
    const href = mergeParams({range: "1d", tab: "trades", page: "3"}, {
      tab: "taxes",
      page: null,
    });
    assert.match(href, /tab=taxes/);
    assert.doesNotMatch(href, /page/);
    assert.match(href, /range=1d/, "removing one key dropped an unrelated one");
  });

  it("leaves a key alone when the patch does not mention it", () => {
    const href = mergeParams({range: "1d", page: "3"}, {tab: "trades"});
    assert.match(href, /page=3/);
  });

  it("treats an empty string as a removal, not as a value", () => {
    // `?tab=` is a URL every reader of `tab` would have to handle forever, and
    // it says nothing that the key's absence does not.
    const href = mergeParams({range: "1d", tab: "trades"}, {tab: ""});
    assert.doesNotMatch(href, /tab=/);
    assert.match(href, /range=1d/);
  });
});

describe("mergeParams is conservative about keys it does not know", () => {
  it("drops an unknown key rather than propagating it", () => {
    // A parameter that survives navigation is one every downstream reader has
    // to understand. A hand-typed or stale key gets dropped at the first link
    // rather than threaded through the whole page.
    const href = mergeParams({range: "1d", junk: "x"} as never, {tab: "trades"});
    assert.doesNotMatch(href, /junk/);
    assert.match(href, /range=1d/);
  });
});

describe("mergeParams builds a URL that behaves", () => {
  it("orders keys deterministically, so one state is one cache entry", () => {
    // Two links differing only in key order are two entries for one page, and
    // this route's cache keys off the full URL.
    const a = mergeParams({}, {tab: "trades", range: "7d"});
    const b = mergeParams({tab: "trades"}, {range: "7d"});
    assert.equal(a, b);
    assert.equal(a, "?range=7d&tab=trades");
  });

  it("returns '?' rather than '' when nothing is set", () => {
    // An empty href means "this URL" to the browser, so on a page that already
    // carries parameters it would render a link that appears to do nothing -
    // which is the bug this file exists to prevent, arriving from the far end.
    assert.equal(mergeParams({}, {}), "?");
    assert.equal(mergeParams({tab: "trades"}, {tab: null}), "?");
  });

  it("encodes a value rather than trusting it", () => {
    const href = mergeParams({}, {tab: "a&b=c"});
    assert.match(href, /tab=a%26b%3Dc/);
  });
});
