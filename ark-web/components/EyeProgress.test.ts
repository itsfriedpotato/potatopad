/// The eye, checked against the six states it claims to describe.
///
/// The failure these exist to prevent is a MARK THAT PROMISES A TRANSACTION.
/// `launchStage` returns six values and two of them sit at exactly 10,000bps:
/// `bondable`, where anyone may call `bond()`, and `curve-complete`, where
/// lib/board.ts says "Nothing happened on chain when it crossed, and the copy
/// must not imply that anything did". An aperture driven by `boardingBps` alone
/// draws those two identically and type-checks perfectly, which is why the
/// boundary is asserted through {launchStage} itself rather than by passing the
/// stage strings in by hand: the mark's 10,000 and the board's 10,000 have to be
/// the same 10,000.
///
/// The other half is that three of the six states are ABSENCES, and an absence
/// renders as a small quiet drawing exactly like a real reading does. "At the
/// milestone with a button waiting", "at the milestone with nothing behind it"
/// and "never measured" are three different sentences, and this file is the
/// only place they can be confused.
import {strict as assert} from "node:assert";
import {test} from "node:test";
import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";

import {EyeProgress, eyeMark, type EyeMark} from "./EyeProgress";
import {launchStage} from "../lib/board";

/// A v4 hooked row. Non-null `poolId` is what puts a launch on the line that
/// has no bond tick, no flag and no `bond()`.
const HOOKED = `0x${"a".repeat(64)}` as `0x${string}`;

/// Read the apex back OUT of the drawn path, so a mark whose number and whose
/// drawing disagree fails here rather than on screen. The control point sits at
/// twice the apex offset, which is the one piece of arithmetic in the component
/// that a reader of the path would have to redo.
function apexOf(d: string): number {
  const m = /^M2 12 Q12 (-?[\d.]+) 22 12 Q12 (-?[\d.]+) 2 12 Z$/.exec(d);
  assert.ok(m, `path is not the two quadratic lid: ${d}`);
  // The two control points are rounded to the path independently, so halving
  // them back reintroduces float noise that belongs to this arithmetic and not
  // to the mark. Six places is far below anything a 24 unit box can draw.
  const half = (n: number) => Number((n / 2).toFixed(6));
  const upper = half(12 - Number(m![1]));
  const lower = half(Number(m![2]) - 12);
  assert.equal(upper, lower, "the lid is not symmetric about the midline");
  return upper;
}

/// Everything a reader can actually see, minus the words. Two states that
/// collapse to one of these are one mark on the board however differently they
/// are spelled in the source.
const shape = (m: EyeMark) => ({aperture: m.aperture, pupil: m.pupil, pupilR: m.pupilR, tone: m.tone});

const markFor = (row: {boardingBps: number | null; graduated: boolean; poolId?: `0x${string}` | null}) =>
  eyeMark(launchStage(row), row.boardingBps);

test("bondable and curve-complete sit at the same aperture and are NOT the same mark", () => {
  // Both are at 10,000bps. Both are wide open, because both are at the top of
  // the scale and a lid that stopped short would understate a real position.
  const bondable = markFor({boardingBps: 10_000, graduated: false});
  const complete = markFor({boardingBps: 10_000, graduated: false, poolId: HOOKED});

  assert.equal(bondable.aperture, 1);
  assert.equal(complete.aperture, 1);
  assert.equal(bondable.d, complete.d, "the lid should agree; it is the centre that differs");

  // 🔴 THE ONE ASSERTION THIS FILE EXISTS FOR. A fully open eye on both
  // would offer a `bond()` that does not exist on the hooked line.
  assert.notDeepEqual(shape(bondable), shape(complete), "the two 10,000bps states draw the same mark");
  assert.equal(bondable.pupil, "disc");
  assert.equal(complete.pupil, "none");
  assert.notEqual(bondable.label, complete.label);
});

test("curve-complete is not painted as graduated", () => {
  // Laurel is the board row's Graduated badge (app/page.tsx). The hooked line
  // structurally never graduates, so borrowing that colour would state the one
  // thing about it that can never become true.
  const complete = markFor({boardingBps: 10_000, graduated: false, poolId: HOOKED});
  assert.notEqual(complete.tone, "laurel");
  assert.equal(markFor({boardingBps: 10_000, graduated: true}).tone, "laurel");
});

test("the mark's milestone is the board's milestone, on both lines", () => {
  // One basis point below, and both lines are still travelling with a lid that
  // is open but not wide. `boardingBps` CLAMPS at 10,000, so a mark that
  // rounded before it compared would draw 9,999 as done - which is the exact
  // shape of the bug that put "BOARDING 100%" on $ARCASH.
  for (const poolId of [null, HOOKED]) {
    const nearly = markFor({boardingBps: 9_999, graduated: false, poolId});
    assert.ok(nearly.aperture < 1, `9,999bps drew a wide eye on ${poolId ? "the hooked" : "the bonding"} line`);
    assert.equal(nearly.pupil, "disc");
  }

  assert.equal(markFor({boardingBps: 10_000, graduated: false}).label, "Ready to bond");
  assert.equal(markFor({boardingBps: 10_000, graduated: false, poolId: HOOKED}).label, "Past the milestone");
});

test("a launch with no bond tick is not drawn as a launch at zero", () => {
  // 🔴 A SHUT EYE IS 0%, WHICH IS A STATEMENT ABOUT SOMEBODY'S LAUNCH. There
  // is no reading here at all, so the mark has to sit off both ends of the
  // scale: shut is a token that has not moved, wide is a token at its
  // milestone, and this is neither.
  const unknown = markFor({boardingBps: null, graduated: false});
  assert.equal(unknown.pupil, "bar");
  assert.equal(unknown.tone, "muted");
  assert.ok(unknown.aperture > 0 && unknown.aperture < 1, `unknown sat at an end of the scale: ${unknown.aperture}`);
  // The centre is the whole of the difference from a token genuinely at half
  // its curve, which draws the same lid in gold with a round pupil.
  assert.notEqual(unknown.pupil, markFor({boardingBps: 5_000, graduated: false}).pupil);
  assert.equal(unknown.label, "Curve not measured");

  // The hooked line reaches the same state by the same route, and must not
  // acquire a reading on the way.
  assert.deepEqual(shape(markFor({boardingBps: null, graduated: false, poolId: HOOKED})), shape(unknown));
});

test("a travelling stage handed no reading falls back to not-measured, never to zero", () => {
  // `launchStage` never pairs "boarding" with a null figure, so this is a
  // caller having taken the stage from one row and the number from another.
  // Drawing it shut would announce "Boarding, 0%" for a token that may be
  // anywhere on its curve, which the card did once for real.
  for (const stage of ["boarding", "curve"] as const) {
    const m = eyeMark(stage, null);
    assert.equal(m.pupil, "bar");
    assert.equal(m.label, "Curve not measured");
  }
});

test("the lid tracks the reading, and the drawing agrees with the number", () => {
  const zero = markFor({boardingBps: 0, graduated: false});
  assert.equal(zero.aperture, 0);
  assert.equal(apexOf(zero.d), 0, "0% is not a shut eye");
  assert.equal(zero.pupilR, 0, "a shut eye is looking at something");

  const half = markFor({boardingBps: 5_000, graduated: false});
  assert.equal(half.aperture, 0.5);
  assert.equal(apexOf(half.d), apexOf(markFor({boardingBps: 10_000, graduated: false}).d) / 2);

  // Monotone, so a row that moved up the board cannot draw a smaller eye.
  let last = -1;
  for (let bps = 0; bps <= 10_000; bps += 250) {
    const m = markFor({boardingBps: bps, graduated: false, poolId: HOOKED});
    assert.ok(m.aperture >= last, `aperture went backwards at ${bps}bps`);
    last = m.aperture;
  }
});

test("the pupil never outgrows the opening, which is what buys us out of a clipPath", () => {
  // A board renders fifty of these in one table and GraduatedSeal.tsx already
  // paid for what shared ids do there. The pupil stays inside the lid by
  // arithmetic instead: if this ever fails, the mark needs a clip and the clip
  // needs an id per instance.
  for (let bps = 0; bps <= 10_000; bps += 100) {
    const m = markFor({boardingBps: bps, graduated: false});
    assert.ok(m.pupilR <= apexOf(m.d) + 1e-9, `pupil spilled past the lid at ${bps}bps`);
  }
});

test("boarding and curve are ONE mark, and it is not an oversight", () => {
  // At 40% the hooked line and the bonding line are making the same claim about
  // where the price is. What differs is where they END, which is asserted
  // above. A second travelling mark would be a distinction with nothing behind
  // it at the moment a reader looks.
  const v3 = markFor({boardingBps: 4_000, graduated: false});
  const v4 = markFor({boardingBps: 4_000, graduated: false, poolId: HOOKED});
  assert.deepEqual(shape(v3), shape(v4));

  // The WORDS still separate them, because only one of the two is boarding
  // anything. "Boarding" promises a transaction and the hooked line has none.
  assert.equal(v3.label, "Boarding, 40%");
  assert.equal(v4.label, "On the curve, 40% to the milestone");
});

test("every state says what it is in words", () => {
  // 🔴 WCAG 1.4.1 IS LEVEL A. The eye is a picture of a state; a reader who
  // has the column but not the hue, and a reader listening to the page, both
  // get the sentence or they get nothing.
  const labels = [
    markFor({boardingBps: 0, graduated: false}),
    markFor({boardingBps: 6_000, graduated: false, poolId: HOOKED}),
    markFor({boardingBps: 10_000, graduated: false}),
    markFor({boardingBps: 10_000, graduated: false, poolId: HOOKED}),
    markFor({boardingBps: 10_000, graduated: true}),
    markFor({boardingBps: null, graduated: false}),
  ].map((m) => m.label);

  for (const label of labels) assert.ok(/[a-z]/.test(label), `a state rendered without words: "${label}"`);
  assert.equal(new Set(labels).size, labels.length, `two states share one sentence: ${labels.join(" | ")}`);

  // Borrowed from {boardingLabel} rather than rounded here, so the eye cannot
  // say 100% on a token whose flag is still false.
  assert.equal(markFor({boardingBps: 9_999, graduated: false}).label, "Boarding, more than 99%");
  assert.equal(markFor({boardingBps: 1, graduated: false}).label, "Boarding, less than 1%");
});

const html = (props: Partial<Parameters<typeof EyeProgress>[0]> = {}) =>
  renderToStaticMarkup(createElement(EyeProgress, {stage: "boarding", boardingBps: 4_000, ...props}));

test("the rendered mark is labelled, sized and token-coloured", () => {
  const out = html();
  assert.match(out, /role="img"/);
  assert.match(out, /aria-label="Boarding, 40%"/);
  assert.match(out, /width="22"/, "the table cell default moved");
  assert.match(html({size: 40}), /width="40"/, "the King of the Hill size is not settable");

  // Tokens, not literals, in BOTH directions: the ink comes from a class and
  // the geometry inherits it. A hex here is a colour that cannot follow the
  // theme, and this codebase has shipped one before.
  assert.match(out, /class="[^"]*text-gold/);
  assert.match(out, /stroke="currentColor"/);
  assert.doesNotMatch(out, /#[0-9a-fA-F]{3,8}/, `a literal colour reached the markup: ${out}`);
  assert.doesNotMatch(out, /2xl:/);
});

test("no ids and no defs, because a board renders fifty of these", () => {
  // Two marks in one document that reference one id share geometry, and the
  // symptom is a row drawing another row's state. GraduatedSeal.tsx deleted its
  // <defs> for this and the rule travels with the vocabulary.
  const both = html() + html({stage: "bonded", boardingBps: null});
  assert.doesNotMatch(both, /<defs|\bid=|url\(#/);
});

test("each state renders its own centre, so the marks differ without colour", () => {
  // Colour is reinforcement here, not the carrier: a reader who cannot separate
  // violet from laurel still has four different things in the middle of the
  // eye plus the lid's own position.
  const centres = {
    bondable: html({stage: "bondable", boardingBps: 10_000}),
    complete: html({stage: "curve-complete", boardingBps: 10_000}),
    bonded: html({stage: "bonded", boardingBps: null}),
    unknown: html({stage: "unknown", boardingBps: null}),
  };
  assert.match(centres.bondable, /<circle/);
  assert.doesNotMatch(centres.complete, /<circle/);
  assert.equal(new Set(Object.values(centres)).size, 4, "two states rendered identical markup");
});
