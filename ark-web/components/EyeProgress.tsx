import {boardingLabel} from "./ProgressBar";

import type {LaunchStage} from "@/lib/board";

/// The progress mark, drawn as an eye opening.
///
/// Argus Panoptes is the hundred eyed watchman and the logo is a sphere covered
/// in them, but the lore stopped at the logo: every status on the board was a
/// percentage or a word, and nothing on the page was recognisably this product
/// rather than any other launchpad. This is the one place the mark and the
/// meaning are the same object. A curve fills; a lid opens.
///
/// 🔴 IT IS SIX STATES, NOT A PERCENTAGE, and that is the whole difficulty.
/// {launchStage} in lib/board.ts returns six values and two of them sit at
/// exactly 10,000bps while meaning opposite things. An aperture driven by
/// `boardingBps` alone draws `bondable` and `curve-complete` identically, and
/// board.ts is explicit about what that would claim: "Nothing happened on chain
/// when it crossed, and the copy must not imply that anything did." A fully
/// open eye on the hooked line promises a `bond()` that does not exist on it.
/// So the stage picks the mark and the percentage only moves the lid.
///
/// NO <defs>, NO ids, NO masks, NO gradients. GraduatedSeal.tsx paid for that
/// rule already: its predecessor referenced a filter and two arcs by id, so two
/// seals on one board silently shared geometry. A board renders fifty of these
/// in one table. Which is why the pupil GROWS with the aperture rather than
/// being clipped by the lid: a circle no bigger than the opening needs no
/// clipPath to stay inside it.
export type EyeTone = "gold" | "laurel" | "muted";

/// What sits in the middle of the eye. The most legible element at 22px, so it
/// carries the state that colour is not allowed to carry alone.
export type EyePupil =
  /// Travelling, and at the milestone with a transaction waiting. The eye is
  /// looking at something.
  | "disc"
  /// 🔴 `curve-complete` ONLY. Wide open and nothing behind it, because
  /// nothing is behind it: no bond tick, no flag, no `bond()`, nowhere to
  /// migrate. Empty against filled is the one difference that still reads at
  /// 22px, where a hollow ring against a disc is three pixels of hole.
  | "none"
  /// Graduated. The diamond is GraduatedSeal's own bead, the terminus of a
  /// plot, and it is reused here so the eye and the seal on the same row are
  /// visibly one vocabulary rather than two marks for one state.
  | "terminus"
  /// Not measured. The bar is this interface's mark for "no reading", put where
  /// every other state puts its pupil.
  | "bar";

export type EyeMark = {
  /// 0 shut, 1 wide. NOT the percentage: three states pin it regardless of what
  /// `boardingBps` says, and one of those is deliberately mid travel.
  aperture: number;
  /// The lid outline, in the 24 unit box.
  d: string;
  pupil: EyePupil;
  /// Zero for every pupil that is not a disc.
  pupilR: number;
  tone: EyeTone;
  /// 🔴 WCAG 1.4.1 IS LEVEL A: the state has to be available in words, and
  /// these are the same words the card and the cell already use so a reader
  /// hearing the page and a reader seeing it get one product.
  label: string;
};

/// x span of the eye, its widest half height, and the pupil at full open. The
/// lid apex lands at CY - OPEN_H, so a 1.8 stroke keeps 3.6 units of margin
/// inside the box at every aperture.
const X0 = 2;
const X1 = 22;
const CX = 12;
const CY = 12;
const OPEN_H = 6.6;
const STROKE = 1.8;
const PUPIL_R = 3.3;

const round2 = (n: number) => Number(n.toFixed(2));

/// Two quadratics meeting at the corners. A quadratic's midpoint sits at half
/// its control offset, so the control goes to 2h for an apex at h.
///
/// At h = 0 both controls land ON the chord and the path is a line traversed
/// twice, which is the correct drawing of a shut eye and is why 0% needs no
/// branch of its own.
function lidPath(h: number): string {
  return `M${X0} ${CY} Q${CX} ${round2(CY - 2 * h)} ${X1} ${CY} Q${CX} ${round2(CY + 2 * h)} ${X0} ${CY} Z`;
}

/// The unknown mark's fixed aperture.
///
/// 🔴 NOT SHUT, AND NOT WIDE. Both ends of this scale are load bearing
/// elsewhere: shut is a launch at 0% and wide is a launch at its milestone, so
/// either would state a position for a token whose position was never
/// recorded, which is a false sentence about somebody's launch. The middle
/// states no position, and the bar in the pupil's place is what stops a reader
/// reading the middle as 50%.
///
/// A dashed outline was the obvious way to say "not a measurement" and it was
/// tried at two dash lengths. Both failed at the size this actually renders:
/// on a 20 unit lens at 22px the dashes collapse into a striped blob that
/// reads as a rendering fault, and it drew the eye hardest to the row carrying
/// the least information. Muted ink, a mid lid and a flat centre say the same
/// thing quietly and stay legible.
const UNKNOWN_APERTURE = 0.5;

/// Stage to geometry, and the only place that decision is made.
///
/// PURE, and split from the component for the same reason {launchStage} is
/// split from the read: the board's Curve column, the King of the Hill card and
/// whatever renders it next must not each invent their own answer to "how open
/// is this". Four surfaces each writing the same ternary is how the same bug
/// came to be in four places, which board.ts documents having already happened.
///
/// `stage` is passed IN rather than derived here, so the mark cannot disagree
/// with the words the same cell prints beside it. Both come from one
/// {launchStage} call at the call site.
export function eyeMark(stage: LaunchStage, boardingBps: number | null): EyeMark {
  const bps = boardingBps === null ? null : Math.max(0, Math.min(10_000, boardingBps));

  if (stage === "boarding" || stage === "curve") {
    // 🔴 A TRAVELLING STAGE WITH NO READING FALLS BACK TO UNKNOWN rather
    // than to zero. `launchStage` never returns "boarding" or "curve" for a
    // null `boardingBps`, so this is a caller having taken the stage from one
    // row and the number from another, and drawing a shut eye for it would
    // announce "Boarding, 0%" for a token that may be anywhere on its curve.
    // The board already made this exact mistake once, with the card announcing
    // "Boarding, 0%" for a v4 line that has no curve at all.
    if (bps === null) return unknownMark();

    // The two travelling stages are one mark on purpose: at 40% the hooked
    // line and the bonding line are making the same claim about where the
    // price is, and what differs is where they END, which is the branches
    // below. A second travelling mark would be a distinction with nothing
    // behind it at the moment a reader looks.
    const h = OPEN_H * (bps / 10_000);
    return {
      // 🔴 NOT ROUNDED, AND THE TEST CAUGHT THIS ONE. `round2` on the ratio
      // sends 9,999bps to exactly 1, which is the drawn form of the bug that
      // put "BOARDING 100%" on $ARCASH: a token whose flag is still false
      // reporting the same aperture as one that is done. Rounding belongs to
      // the path coordinates, where a hundredth of a unit is a hundredth of a
      // pixel, and nowhere near the number anything else compares against 1.
      aperture: bps / 10_000,
      d: lidPath(round2(h)),
      pupil: "disc",
      // The pupil is never wider than the opening, which is what buys the mark
      // its way out of a clipPath. It caps at PUPIL_R around 83% so the last
      // sixth of the curve is the lid moving alone.
      pupilR: round2(Math.min(PUPIL_R, h * 0.6)),
      tone: "gold",
      label:
        stage === "curve"
          ? `On the curve, ${boardingLabel(bps).spoken} to the milestone`
          : `Boarding, ${boardingLabel(bps).spoken}`,
    };
  }

  if (stage === "bonded") {
    return {
      aperture: 1,
      d: lidPath(OPEN_H),
      pupil: "terminus",
      pupilR: 0,
      // LAUREL, matching the "Graduated" badge this row already carries in
      // app/page.tsx. Violet marks what you can DO on this page and there is
      // nothing left to do here. The list row and this mark are the same claim
      // in the same colour, which is the point of not picking a third one.
      tone: "laurel",
      label: "Left the curve",
    };
  }

  if (stage === "bondable") {
    return {
      aperture: 1,
      d: lidPath(OPEN_H),
      pupil: "disc",
      pupilR: PUPIL_R,
      // GOLD, because gold is what you can act on and `bond()` is
      // permissionless: anyone reading this row may press it. That is exactly
      // the thing `curve-complete` below must not borrow.
      tone: "gold",
      label: "Ready to bond",
    };
  }

  if (stage === "curve-complete") {
    return {
      // Wide, because the position is real and it is at the top of its scale.
      aperture: 1,
      d: lidPath(OPEN_H),
      // 🔴 AND EMPTY, WHICH IS THE ENTIRE POINT OF THIS BRANCH. Same
      // aperture as `bondable` above, because they are at the same place;
      // different centre, because one has a transaction waiting and the other
      // has nothing at all. Colour is not allowed to be the difference and
      // here it is not even available: laurel would group this with `bonded`,
      // and reading a line that structurally NEVER graduates as graduated is a
      // worse sentence than reading it as actionable, which the cell's own
      // "Past milestone" already blocks.
      pupil: "none",
      pupilR: 0,
      tone: "gold",
      label: "Past the milestone",
    };
  }

  if (stage === "unknown") return unknownMark();

  // 🔴 EXHAUSTIVE ON PURPOSE. All six return above, so this line stops
  // COMPILING if lib/board.ts grows a seventh state. That matters more here
  // than in most places: the sixth was added to a board whose four surfaces
  // each carried their own ternary, and the state a surface had not been
  // taught inherited whichever branch happened to be last. A new state must
  // not silently inherit a drawn eye.
  const drawn: never = stage;
  void drawn;
  return unknownMark();
}

function unknownMark(): EyeMark {
  return {
    aperture: UNKNOWN_APERTURE,
    d: lidPath(round2(OPEN_H * UNKNOWN_APERTURE)),
    pupil: "bar",
    pupilR: 0,
    // MUTED, out of both accent families. Neither "you can act" nor
    // "achieved" is true of a launch nobody can measure.
    tone: "muted",
    // 🔴 "NOT MEASURED", NOT "NO CURVE". The cell beside this says "No
    // curve" because every unknown row on the board today is the v4 hooked
    // line, but `launchStage` returns "unknown" for ANY launch with no bond
    // tick, and telling a v3 creator their token has no bonding curve because
    // we failed to read one is a claim about their launch rather than about
    // our reading.
    label: "Curve not measured",
  };
}

/// Literal class strings, because Tailwind scans this file as text. A computed
/// `text-${tone}` is emitted by nothing and the mark renders in the inherited
/// colour, which fails silently and looks like a design decision.
const TONE_CLASS: Record<EyeTone, string> = {
  gold: "text-gold",
  laurel: "text-laurel",
  muted: "text-muted",
};

export type EyeProgressProps = {
  /// From {launchStage}, at the call site, alongside the words the cell prints.
  stage: LaunchStage;
  boardingBps: number | null;
  /// Box side in px. 20 in the board's Curve cell, which is what app/page.tsx
  /// passes, and 40 on the King of the Hill card.
  ///
  /// The eye spans 20 of the 24 units, so 20px draws it at 16.7px wide and a
  /// 1.5px stroke. That is the smallest size checked against every state; the
  /// empty lens, the terminus and the bar all still resolve there. Below it the
  /// centres start to merge and the mark stops carrying anything.
  size?: number;
  className?: string;
};

/// 🔴 REINFORCEMENT, NEVER REPLACEMENT. The visible percentage stays in the
/// Curve column beside this. An eye is a picture of a state and WCAG 1.4.1 is
/// Level A, so the words go on the mark as well: `role="img"` with the state
/// spelled out, which is also what a reader gets who has the column but not the
/// hue.
export function EyeProgress({stage, boardingBps, size = 22, className}: EyeProgressProps) {
  const mark = eyeMark(stage, boardingBps);
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      role="img"
      aria-label={mark.label}
      className={`inline-block shrink-0 align-middle ${TONE_CLASS[mark.tone]}${className ? ` ${className}` : ""}`}
    >
      <path
        d={mark.d}
        stroke="currentColor"
        strokeWidth={STROKE}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {mark.pupil === "disc" && mark.pupilR > 0 && (
        <circle cx={CX} cy={CY} r={mark.pupilR} fill="currentColor" />
      )}
      {mark.pupil === "terminus" && (
        // The bead on the bezel from GraduatedSeal, at the scale this box
        // gives it. Pointed rather than round so it reads as a scale marker,
        // which is the one thing that keeps a graduated eye off the shape a
        // filled pupil already owns.
        <path d={`M${CX} 8.3 L15.7 ${CY} L${CX} 15.7 L8.3 ${CY} Z`} fill="currentColor" />
      )}
      {mark.pupil === "bar" && (
        <path d={`M8.6 ${CY} H15.4`} stroke="currentColor" strokeWidth={STROKE} strokeLinecap="round" />
      )}
    </svg>
  );
}
