import {test} from "node:test";
import assert from "node:assert/strict";

import {
  FRESHNESS_SENTENCE,
  FRESHNESS_WORD,
  freshness,
  reachesIndexPass,
  type LiveQuote,
} from "./arcLive.js";

/// Tests for the one thing on the Arc token page that a typecheck and a 200
/// cannot see: whether the freshness line beside the price is telling the truth.
///
/// The failure this exists to catch is not a crash. It is a page that prints a
/// four-day-old figure under a green dot reading "live", or the mirror of it, a
/// page that flags a perfectly current price as stale because the pool it
/// belongs to has simply not traded. Both render, both typecheck, and neither
/// looks wrong.
///
/// The numbers below are the real ones, measured against the running index on
/// 2026-09-04: the pass sat at block 18,366,526, the chain at 19,141,943, and
/// /api/live-prices reported coverage from 18,842,907 - so 476,381 blocks
/// between the pass and the walk went unread, and 220 of the 534 indexed tokens
/// had a quote. That state is what the page ships into today, and it is the
/// state in which "no quote" must NOT be read as "has not traded".

const QUOTE: LiveQuote = {
  priceUsdc6X18: "1774637060237313244984",
  marketCapUsdc6: "1774637060237",
  block: 19_141_830,
};

/// The measured production shape: a live route whose catch-up walk stopped short
/// of the index pass.
const HOLED = {live: true as const, coveredFrom: 18_842_907, indexBlock: 18_366_526};

/// The same route once the index has been regenerated recently enough that the
/// 24-page walk spans the gap. Coverage starts at the block after the pass.
const WHOLE = {live: true as const, coveredFrom: 18_366_527, indexBlock: 18_366_526};

test("a quote under a live feed is the price of that swap, at that swap's block", () => {
  const f = freshness(HOLED, QUOTE);
  assert.deepEqual(f, {kind: "live", block: 19_141_830});
  // The block named is the SWAP's, never the index pass's. Naming the pass while
  // showing a swap's price is the exact mislabel this whole type exists to stop.
  assert.notEqual(f.kind === "live" ? f.block : 0, HOLED.indexBlock);
  assert.equal(FRESHNESS_WORD[f.kind], "live");
});

test("a feed that stopped answering keeps the quote but drops the claim", () => {
  // The merged quote is deliberately not discarded on failure - the last swap we
  // saw is nearer the chain than the snapshot - so the line cannot revert to the
  // index's age either. It has to say the number is real and no longer being
  // refreshed, which is a fourth thing.
  const f = freshness({...HOLED, live: false}, QUOTE);
  assert.deepEqual(f, {kind: "lost", block: 19_141_830});
  assert.equal(FRESHNESS_WORD[f.kind], "not updating");
});

test("a route that has not finished its first read is not a failure", () => {
  const f = freshness({...HOLED, live: null}, QUOTE);
  assert.deepEqual(f, {kind: "checking", block: 19_141_830});
  assert.notEqual(f.kind, "lost");
});

test("no quote over a HOLE falls back to the index, and never to 'has not traded'", () => {
  // The case the page ships into today. 476,381 blocks between the pass and the
  // walk are unread, so a pool with no quote may perfectly well have traded, and
  // the only honest line is the snapshot's age.
  assert.equal(reachesIndexPass(HOLED), false);
  assert.deepEqual(freshness(HOLED, undefined), {kind: "index"});
});

test("no quote over CONTIGUOUS coverage means the indexed price is still current", () => {
  // The branch that cannot be reached against today's four-day-old snapshot, and
  // the reason it is asserted here rather than in a browser. Before it existed,
  // an untraded pool rendered exactly like an unreachable chain: red, stale, and
  // wrong about a price that had not moved because nobody had moved it.
  assert.equal(reachesIndexPass(WHOLE), true);
  assert.deepEqual(freshness(WHOLE, undefined), {kind: "untraded", block: 18_366_526});
});

test("a walk one block short of the pass is a hole, not a rounding difference", () => {
  // The +1 boundary. Coverage from indexBlock+1 is contiguous because the pass
  // itself priced its own block; from indexBlock+2 there is a block nobody read,
  // and one unread block is enough to hide a swap.
  assert.equal(reachesIndexPass({coveredFrom: 18_366_527, indexBlock: 18_366_526}), true);
  assert.equal(reachesIndexPass({coveredFrom: 18_366_528, indexBlock: 18_366_526}), false);
});

test("a walk that has not finished is not a truncation", () => {
  // coveredFrom is 0 until the route's first walk lands. Reading that as a hole
  // would be defensible; reading it as one would ALSO be indistinguishable from
  // a genuine truncation, and it is neither. It only matters alongside live:true,
  // which is the state a cold route cannot be in.
  assert.equal(reachesIndexPass({coveredFrom: 0, indexBlock: 18_366_526}), true);
  assert.deepEqual(freshness({live: null, coveredFrom: 0, indexBlock: 1}, undefined), {
    kind: "index",
  });
});

test("no live answer at all leaves the page exactly as it rendered", () => {
  // Both of these are the pre-existing behaviour, and the point of the assertion
  // is that the live layer cannot make the page WORSE than the snapshot it was
  // rendered from when the layer itself is down.
  assert.deepEqual(freshness({live: false, coveredFrom: 0, indexBlock: 1}, undefined), {
    kind: "index",
  });
  assert.equal(FRESHNESS_WORD.index, "");
});

test("every verdict carries a sentence, because the four-word line cannot", () => {
  for (const kind of ["live", "lost", "checking", "untraded", "index"] as const) {
    const sentence = FRESHNESS_SENTENCE[kind];
    assert.ok(sentence.length > 20, `${kind} has no sentence`);
    assert.ok(sentence.endsWith("."), `${kind}'s sentence is not one`);
  }
  // `index` is the only verdict with no short form: it renders the snapshot's
  // block and age instead, so an empty string there is the contract and not a
  // gap. Every other verdict must have one or the line says "block N ·" and
  // stops.
  for (const kind of ["live", "lost", "checking", "untraded"] as const) {
    assert.ok(FRESHNESS_WORD[kind].length > 0, `${kind} has no short form`);
  }
});
