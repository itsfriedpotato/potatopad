/**
 * WHAT DIFFERS BETWEEN THE LINES, IN ONE PLACE, SO A THIRD LINE CANNOT BE HALF
 * ADDED.
 *
 * 🔴 THE DEFECT THIS FILE EXISTS TO MAKE UNEXPRESSIBLE. Until this file existed
 * the keeper knew two lines and asked about them with `kind === "v4"`, in nine
 * places across three modules. Every one of those has an ELSE, and every one of
 * those elses is the V3 PATH. So adding a third kind string is not an additive
 * change: it silently re-routes every site the author did not visit onto the
 * oldest line's selectors.
 *
 * That is not hypothetical and it is not cosmetic. `holders.mjs` picks the
 * "what is this holder owed" selector on exactly that comparison. A v4-hooked
 * launch falling to the else sends `withdrawableDividendOf(address)` to an
 * `ArgusV4RewardTracker`, which does not declare it, so the call REVERTS - and
 * `readOwed` records `owedRaw: null` per holder, and `planDistribute` filters
 * `owedRaw !== null` before it counts anything, so every holder disappears and
 * the row reads:
 *
 *     ok: true, act: false, "no holder is owed anything"
 *
 * with no problem recorded and exit 0. A literal false statement about chain
 * state, produced by adding a string. That is the defect class this whole tool
 * was written to close, arriving through the door marked "small change".
 *
 * SO THERE IS NO STRING COMPARISON LEFT TO GET WRONG. Every per-line decision
 * is a NAMED FIELD on the row below, every consumer reads the field, and
 * {line} THROWS on a kind it does not know rather than returning a default.
 * A throw is the correct answer here because `keeper.mjs` already turns a throw
 * out of the plan layer into a reported problem and exit 1 - "I do not know how
 * to read this line" reaches an operator, where "I read it as v3" does not.
 *
 * AND THE TABLE IS CHECKED FOR COMPLETENESS AT IMPORT. A field added for one
 * line and forgotten on another is the same silent default in a new costume, so
 * {REQUIRED} is asserted against every row when this module loads - before any
 * chain read, before the RPC layer exists, on the run that introduces it.
 */

import {SEL} from "./abi.mjs";

/**
 * Every field a row must carry. Adding a name here breaks every incomplete row
 * at import time, which is the point: the failure lands on the author, not on
 * the operator reading a report six weeks later.
 */
const REQUIRED = [
  "kind",
  "what",
  "launchWords",
  "lockerWord",
  "positionIdWord",
  "tokenIsToken0Word",
  "bondedWord",
  "poolWord",
  "processorWord",
  "trackerWord",
  "hookWord",
  "splitterWord",
  "buyTaxWord",
  "sellTaxWord",
  "hasRewardMode",
  "hasSyncDeposit",
  "owedSel",
  "owedIsNative18",
  "distributeSel",
  "quoteSideFromLocker",
  "creatorSource",
  "parkedSel",
  "parkedIsQuote6",
  "hasSplitterStage",
  "hasHookBond",
  "perHolderGasLine",
  "fallbackFeeSel",
];

/**
 * The four lines.
 *
 * 🔴 TWO OF THEM ARE THE SAME CONTRACT NAME. `v4hooked` and `v4bond` are both
 * `ArgusV4HookedPortal`, deployed hours apart, and only ONE of them has a source
 * in this tree - the ten-word one. That is why the last row's offsets are pinned
 * to the compiled artifact in the usual way and the `v4hooked` row's are pinned
 * to a CHAIN MEASUREMENT instead, recorded on the row and asserted as literals
 * by the suite. The distinction is written down rather than smoothed over,
 * because "checked against the ABI" and "checked against the chain once" are
 * different strengths of evidence and a reader is entitled to know which one is
 * holding a given number up.
 *
 * 🔴 THE WORD OFFSETS ARE THE STRUCT'S, AND THE STRUCT IS THE COMPILED
 * ARTIFACT'S, NOT THIS COMMENT'S. `keeper.test.mjs` reads
 * `out/<Portal>.sol/<Portal>.json`, finds `launches`, and asserts BOTH the
 * output count and the NAME at each offset named here. The hooked struct was
 * eight words for about an hour on 2026-09-07 - one `taxBps` - before it became
 * nine with the buy and sell legs split, and a keeper pinned to a number in a
 * comment would have read `positionId` out of `sellTaxBps` and said nothing.
 * Pinning to the ABI is what turns the next such change into a red test instead
 * of a wrong number.
 *
 * WHY PINNED AT ALL, RATHER THAN DERIVED FROM THE RETURN. Because the dangerous
 * direction is not a short return, it is a LONG one: a ten-word v3 struct read
 * at the v4 offsets yields `tokenIsToken0` as an address. Accepting whatever
 * width arrives and indexing into it is indexing into a layout the tool does not
 * know, which is exactly the read `readLaunch`'s guard exists to refuse. A
 * pinned width refuses loudly on a struct change; a derived one reads it wrong.
 */
const ROWS = [
  {
    kind: "v3",
    what: "ArgusPortal - Uniswap v3 pool, per-launch ArgusFeeLocker, ArgusDividendTracker",
    // struct Launch { creator, name?, ... , bonded, pool, processor, tracker, locker, positionId }
    launchWords: 10,
    lockerWord: 8,
    positionIdWord: 9,
    tokenIsToken0Word: null,
    bondedWord: 4,
    poolWord: 5,
    processorWord: 6,
    trackerWord: 7,
    hookWord: null,
    splitterWord: null,
    buyTaxWord: null,
    sellTaxWord: null,
    // The v3 pad's struct names the tracker, so the token is only the fallback
    // for a launch made before the pad recorded it; they are read separately and
    // disagreement is reported. See `readTokenParts`, which selects its branch
    // on this field: no `rewardMode()` means `dividendTracker()`.
    hasRewardMode: false,
    hasSyncDeposit: false,
    owedSel: SEL.withdrawableDividendOf,
    owedIsNative18: true,
    distributeSel: SEL.distributeDividend,
    // The v3 locker publishes `quoteIsToken0()` too - measured, both live ones
    // answer it - but the two-call `pool()` -> `token0()` route is kept
    // deliberately. `plan.mjs.quoteSide` states why in full.
    quoteSideFromLocker: false,
    creatorSource: "locker",
    parkedSel: SEL.claimableNative18,
    parkedIsQuote6: false,
    hasSplitterStage: false,
    // This line's bond flag IS in the struct, at word 4, so there is no hook to
    // ask - and there is no hook on this line at all.
    hasHookBond: false,
    perHolderGasLine: "v3",
    fallbackFeeSel: null,
  },
  {
    kind: "v4",
    what: "ArgusV4Portal - Uniswap v4 hookless, ArgusV4FeeLocker, no transfer tax",
    // struct Launch { creator, tickStart, tokenIsToken0, locker, positionId }
    launchWords: 5,
    lockerWord: 3,
    positionIdWord: 4,
    tokenIsToken0Word: 2,
    bondedWord: null,
    poolWord: null,
    processorWord: null,
    // 🔴 NOT IN THE STRUCT AT ALL, and that is a fact about the contract rather
    // than an omission here: `ArgusV4RewardTracker` is cloned by the TOKEN
    // during its own `initialize`, so the Portal never learns the address and
    // has no field for it. The tracker is read from the token.
    trackerWord: null,
    hookWord: null,
    splitterWord: null,
    buyTaxWord: null,
    sellTaxWord: null,
    hasRewardMode: true,
    hasSyncDeposit: true,
    owedSel: SEL.withdrawableOf,
    owedIsNative18: false,
    distributeSel: SEL.distribute,
    quoteSideFromLocker: true,
    creatorSource: "locker",
    parkedSel: SEL.claimableNative18,
    parkedIsQuote6: false,
    hasSplitterStage: false,
    // No hook on this line by definition - it is the HOOKLESS v4 Portal - so
    // there is no milestone and nothing to ask.
    hasHookBond: false,
    perHolderGasLine: "v4",
    fallbackFeeSel: null,
  },
  {
    kind: "v4hooked",
    what: "ArgusV4HookedPortal (NINE-word, pre-bond) - Uniswap v4 behind ArgusV4TaxHook, ArgusV4HookedLocker + ArgusV4HookedSplitter",
    // struct Launch {
    //   creator, tickStart, tokenIsToken0, locker, hook, splitter,
    //   buyTaxBps, sellTaxBps, positionId
    // }
    //
    // 🔴 THE ONE ROW IN THIS TABLE WITH NO SOURCE BEHIND IT, AND IT SAYS SO.
    // `src/ArgusV4HookedPortal.sol` is now the TEN-word Portal, so the artifact
    // this row used to be pinned against describes the row BELOW instead. The
    // nine-word shape is not gone from the chain, though: `0x7A17Ab01…` is live
    // and carries `JOAN`. So these offsets are pinned to a MEASUREMENT and the
    // measurement is written down - `launches(address(0))` on that pad returns
    // 576 hex characters, nine words, and `LAUNCH_STRUCT_WORDS()` reverts on it
    // (measured 2026-09-07, same for the superseded `0xfA6d6aB9…`). The suite
    // asserts these as literals and lists this kind as deliberately unpinnable
    // rather than quietly dropping it from the pin loop.
    //
    // A SECOND, CHEAPER FIX EXISTS AND IS THE CONTRACTS SIDE'S CALL: keep the
    // nine-word Portal in the tree as a frozen source (a `legacy/` copy that
    // compiles), and this row goes back to being ABI-pinned like every other.
    launchWords: 9,
    lockerWord: 3,
    positionIdWord: 8,
    tokenIsToken0Word: 2,
    bondedWord: null,
    poolWord: null,
    processorWord: null,
    trackerWord: null,
    hookWord: 4,
    splitterWord: 5,
    buyTaxWord: 6,
    sellTaxWord: 7,
    // SAME TOKEN AND SAME TRACKER AS THE HOOKLESS LINE, verified against the
    // compiled ABIs rather than assumed: this Portal's `tokenImpl` is an
    // `ArgusV4LaunchToken` (its constructor pins `quoteAsset()` on it) and that
    // token clones an `ArgusV4RewardTracker`. So every tracker-facing field
    // below is the v4 one, and it is written out rather than inherited so the
    // agreement is a statement somebody checked and not a shared default.
    hasRewardMode: true,
    hasSyncDeposit: true,
    owedSel: SEL.withdrawableOf,
    owedIsNative18: false,
    distributeSel: SEL.distribute,
    // `ArgusV4HookedLocker` declares `quoteIsToken0()`. Confirmed on the
    // compiled artifact, which is also what the suite's fake is bound to.
    quoteSideFromLocker: true,
    // 🔴 THE ONE PLACE THE PARTS ARE GENUINELY DIFFERENT SHAPES.
    // `ArgusV4HookedLocker` has NO `creator()` - its whole job is to harvest and
    // forward, and it holds nobody's share. The creator's share is the
    // SPLITTER's, and so is the `creator` address. Sending `creator()` to the
    // locker is not a soft miss: it reverts, and a keeper that read that as "no
    // creator" would skip the stranding check on the only line that has a tax.
    creatorSource: "splitter",
    // And the parked leg is 6dp QUOTE, not 18dp native, because the splitter
    // parks `claimableQuote6` where the frozen locker parks `claimableNative18`.
    // Same money on Arc, different SCALE, and a 1e12 error in either direction
    // is the one this tool exists to not make.
    parkedSel: SEL.claimableQuote6,
    parkedIsQuote6: true,
    // The second crank stage. On this line `collect()` only moves fees from the
    // position to the splitter; nothing is split, burned, paid or added to
    // liquidity until `splitter.distribute()` runs. A keeper that cranked only
    // the first stage would report a healthy harvest and leave the money one hop
    // short of everybody it is owed to.
    hasSplitterStage: true,
    // 🔴 THE HOOK ON THIS LINE HAS NO MILESTONE, MEASURED RATHER THAN INFERRED
    // FROM THE COMMIT THAT ADDED ONE. The hook behind `JOAN` on `0x7A17Ab01…` is
    // `0x586824bF…`, and it REVERTS on both `bonded()` and `bondBound()` while
    // answering `buyTaxBps()` with 100 - so the revert is the contract's shape
    // and not a dead RPC. Asking it anyway would turn "this hook predates the
    // feature" into "this launch has not bonded", which are different facts.
    hasHookBond: false,
    perHolderGasLine: "v4",
    // 🔴 NEITHER `argusFeeBps()` NOR `arkFeeBps()`, which is why both live
    // hooked pads print `unknown feeBps=null` in the report today. It publishes
    // `treasuryBps()` instead - the same quantity the other two lines call
    // `lockerTreasuryBps()`, renamed because on this line the share is the
    // SPLITTER's and not a locker's. `padBranding` falls back to this so the
    // only v4 pads on the chain are named rather than labelled unknown. It is
    // a REPORT LABEL and nothing decides on it.
    fallbackFeeSel: SEL.treasuryBps,
  },
  {
    kind: "v4bond",
    what: "ArgusV4HookedPortal (TEN-word, bond milestone) - the hooked line plus tickBond, latched in the hook",
    // struct Launch {
    //   creator, tickStart, tokenIsToken0, locker, hook, splitter,
    //   buyTaxBps, sellTaxBps, positionId, tickBond
    // }
    // Read off `src/ArgusV4HookedPortal.sol:433-449` and pinned, offset by
    // offset and by NAME, against `out/ArgusV4HookedPortal.sol/…json`.
    //
    // 🔴 THE DANGEROUS RELATIVE IS NOT THE ROW ABOVE, IT IS THE ROW AT THE TOP.
    // `tickBond` is APPENDED, so words 0..8 mean exactly what they mean on
    // `v4hooked` and the nine-word decoder does not shift - it is REFUSED by
    // `readLaunch`'s width guard, loudly, which is the guard working. The v3
    // struct is the one that also returns TEN words, and it means something
    // different at every offset: `locker` at 8 where this has `positionId`, a
    // `bool bonded` at 4 where this has an address. Two decoders, either
    // succeeding against the other's bytes, returning plausible garbage. Nothing
    // in the RETURN separates them, which is the whole reason
    // `LAUNCH_STRUCT_WORDS()` exists and why `padKind` asks it. (In practice
    // `poolManager()` separates v3 from either hooked line one probe earlier,
    // and that is a second lock rather than a reason to skip the first.)
    launchWords: 10,
    lockerWord: 3,
    positionIdWord: 8,
    tokenIsToken0Word: 2,
    // 🔴 NOT WORD 9, AND WORD 9 IS THE TRAP THAT MAKES IT WORTH A PARAGRAPH.
    // Word 9 is `tickBond`, the milestone's PRICE - an `int24`, measured at
    // 376,400 on `CURVE` and negative on any launch whose pair is reversed.
    // `bondedWord` is an index into `launches` that `readLaunch` decodes as
    // `=== 1n`, so pointing it at word 9 would report every token as "not
    // bonded" while looking like a real read - and on a reversed pair the two's
    // complement makes it an enormous positive word, which is not 1 either.
    // Whether the price ever REACHED the milestone is latched by the hook, and
    // `hasHookBond` below is how it is asked. See `readHookBond`.
    bondedWord: null,
    poolWord: null,
    processorWord: null,
    trackerWord: null,
    hookWord: 4,
    splitterWord: 5,
    buyTaxWord: 6,
    sellTaxWord: 7,
    // SAME PARTS AS THE NINE-WORD HOOKED LINE, and checked rather than inherited
    // from the row above: this Portal's `tokenImpl` is an `ArgusV4LaunchToken`,
    // which clones an `ArgusV4RewardTracker`; its `lockerImpl` is an
    // `ArgusV4HookedLocker`, which has no `creator()`; its `splitterImpl` is an
    // `ArgusV4HookedSplitter`, which parks in 6dp quote and holds the creator.
    // Every field below is therefore the hooked line's, written out in full so
    // the agreement is a statement somebody made and not a default somebody
    // inherited - which is the rule the whole table is built on.
    hasRewardMode: true,
    hasSyncDeposit: true,
    owedSel: SEL.withdrawableOf,
    owedIsNative18: false,
    distributeSel: SEL.distribute,
    quoteSideFromLocker: true,
    creatorSource: "splitter",
    parkedSel: SEL.claimableQuote6,
    parkedIsQuote6: true,
    hasSplitterStage: true,
    // 🔴 THE ONE FIELD THAT IS GENUINELY NEW ON THIS LINE. The Portal records
    // the milestone as a tick and the HOOK records whether it was ever reached,
    // because the hook is the only contract in the system that runs on a trade.
    // So this cannot be a word offset, and a keeper that tried to make it one
    // would be reading a price where it wanted a flag.
    hasHookBond: true,
    perHolderGasLine: "v4",
    // Same as the nine-word Portal: it publishes neither brand getter, and
    // `treasuryBps()` is the label `padBranding` falls back to. Measured on
    // `0xa36c443A…`: `treasuryBps()` answers 1000.
    fallbackFeeSel: SEL.treasuryBps,
  },
];

/** kind -> row. Frozen, because a table a caller can edit is not a table. */
export const LINES = Object.freeze(
  Object.fromEntries(
    ROWS.map((r) => {
      for (const f of REQUIRED) {
        if (!Object.hasOwn(r, f)) {
          throw new Error(
            `tools/keeper/lib/lines.mjs: line "${r.kind}" is missing the field "${f}". ` +
              `Every line must answer every question, because a missing field reads as ` +
              `undefined and undefined reads as "the other branch".`
          );
        }
      }
      for (const f of Object.keys(r)) {
        if (!REQUIRED.includes(f)) {
          throw new Error(
            `tools/keeper/lib/lines.mjs: line "${r.kind}" carries "${f}", which is not in REQUIRED. ` +
              `A field only one line has is a field the others silently default; add it to REQUIRED.`
          );
        }
      }
      return [r.kind, Object.freeze(r)];
    })
  )
);

/** Every kind this keeper knows how to read, for a message that can name them. */
export const KINDS = Object.freeze(Object.keys(LINES));

/**
 * The line description for `kind`, or a THROW.
 *
 * 🔴 IT THROWS RATHER THAN DEFAULTING, and that is the entire point of the
 * module. A default here is a keeper that reads an unknown line as some known
 * one and reports the result with `ok: true`. `keeper.mjs` wraps every plan call
 * in a try/catch that turns a throw into a reported problem and exit 1, so this
 * failure reaches an operator with the kind's name in it.
 */
export function line(kind) {
  const l = LINES[kind];
  if (!l) {
    throw new Error(
      `unknown pad line "${kind}". This keeper knows ${KINDS.join(", ")} and refuses to ` +
        `guess: every per-line selector, word offset and payout scale would be a coin flip, ` +
        `and the wrong one answers with a number rather than with an error.`
    );
  }
  return l;
}
