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
  // 🔴 NOT `launchWords` AND NOT THE ELEVEN OFFSETS THAT USED TO SIT HERE. Every
  // one of them moved into {SHAPES}, keyed by the width the PAD actually
  // returns, because they are a property of the deployed Portal and not of the
  // line. `abiPinnedWidth` is the width of THIS TREE's compiled Portal and is
  // the only width the ABI-pinning test can check by name; it is a pin on the
  // SOURCE, not an expectation about any pad.
  "shapes",
  "abiPinnedWidth",
  // 🔴 WHETHER THIS LINE'S PORTAL DECLARES ITS OWN STRUCT WIDTH, AND WHY THAT
  // IS A FIELD RATHER THAN A TRY-AND-SEE. `padShape` prefers
  // `LAUNCH_STRUCT_WORDS()` over its own probe, and sending that selector to a
  // Portal that does not declare it is sending a selector the real contract
  // cannot answer and reading the revert as an answer - the exact collapse this
  // file's siblings exist to prevent, and the one `padTaxCeiling` already
  // refuses to make with `MAX_TAX_BPS()`. Measured against the compiled ABIs:
  // `ArgusPortal` false, `ArgusV4Portal` false, `ArgusV4HookedPortal` true. The
  // suite asserts each of these against the artifact, so the field cannot drift
  // away from the contracts.
  //
  // `true` does NOT mean every pad on the line answers: the eight- and
  // nine-word hooked Portals predate the constant and revert on it, which
  // `padShape` reads as "no declaration" and falls back to the probe. It means
  // the line is one where ASKING is a question the contract may legitimately be
  // asked.
  "declaresStructWidth",
  // 🔴 THE DECODE BOUNDS, AND WHY THEY ARE A REQUIRED FIELD RATHER THAN AN
  // OPTIONAL ONE. Until 2026-09-08 the only thing standing between a misrouted
  // `kind` and a wrong-offset decode was the WORD COUNT, and `discover.mjs`
  // said so in prose: "readLaunch re-checks the returned WORD COUNT against the
  // kind and refuses a mismatch, so a wrong verdict here fails loudly one call
  // later". Adding the ten-word hooked shape made v3 and v4hooked collide at 10
  // and quietly retired that backstop - measured on live data, a v3 launch read
  // as v4hooked returns `ok: true` with `hook = 0x…01` (v3's `bonded` bool),
  // `buyTaxBps = 7.66e47`, and `witnessed: true` vouching for all of it.
  //
  // These bounds are what replaces it, and they are NOT a width: they are
  // quantities the CONTRACTS constrain, so a struct read at another line's
  // offsets fails them. `null` is a line that constrains nothing, which is a
  // statement about that line and is checked at import like every other field.
  "bounds",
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
  "perHolderGasLine",
  "fallbackFeeSel",
];

/**
 * EVERY STRUCT LAYOUT THIS KEEPER CAN DECODE, KEYED BY THE WIDTH THE PAD
 * ACTUALLY RETURNS.
 *
 * 🔴 THE DEFECT THIS TABLE EXISTS TO CLOSE. `launchWords` used to be a field on
 * the LINE. It is a property of the PORTAL. Measured on Arc mainnet 5042 at head
 * 19,850,639, over every pad this keeper knows, via `launches(address(0))` -
 * which returns the zero-struct at the getter's true ABI width and therefore
 * works on a pad with no launches at all:
 *
 *     0x0F1C7Cb2  v3         10 words   tokenCount  1
 *     0x31198FF0  v3         10 words   tokenCount  0
 *     0xBed9880A  v3         10 words   tokenCount  1
 *     0x056B278e  v4hooked    8 words   tokenCount  0
 *     0xfA6d6aB9  v4hooked    9 words   tokenCount  0
 *     0x7A17Ab01  v4hooked    9 words   tokenCount  1   (JOAN)
 *     0xa36c443a  v4hooked   10 words   tokenCount 17   (the bond pad)
 *
 * THREE WIDTHS ACROSS FOUR PORTALS OF ONE LINE. `lines.mjs` named one of them -
 * nine - so `readLaunch` refused all 17 launches on `0xa36c443a` and all 17
 * reached the action planner as problems with zero plans. The guard was right to
 * refuse; what was wrong was that it had one number to compare against.
 *
 * 🔴 AND WIDTH ALONE IS NOT A LINE DISCRIMINATOR - THE v3 PADS ALSO RETURN TEN.
 * That is why the shape is looked up INSIDE the kind `padKind` already
 * established from getters, never from the width on its own. A ten-word v3
 * struct and a ten-word hooked struct share nothing but their length.
 *
 * ---------------------------------------------------------------------------
 * 🔴 WHERE THE WIDTH COMES FROM: THE PORTAL'S OWN DECLARATION WHERE IT EXISTS,
 * THE PROBE WHERE IT DOES NOT, AND A REFUSAL IF THEY DISAGREE.
 * ---------------------------------------------------------------------------
 * `ArgusV4HookedPortal` gained a public `LAUNCH_STRUCT_WORDS()` with the
 * ten-word revision. That is the strongest source there is - the contract
 * stating its own layout, answerable before anything is decoded - but it exists
 * on exactly ONE of the four hooked Portals: measured 2026-09-07, both
 * directions, it answers 10 on `0xa36c443A…` and REVERTS on `0x7A17Ab01…` and
 * `0xfA6d6aB9…`. A keeper that required the declaration could not read three of
 * the four; a keeper that ignored it throws away the only self-describing pad.
 *
 * So `padShape` uses BOTH and says which it used:
 *
 *   declares  -> that number, `source: "the pad's own LAUNCH_STRUCT_WORDS()"`
 *   reverts   -> `launches(address(0))`, `source: "launches(address(0)) probe"`
 *   both, and they DISAGREE -> a REFUSAL naming both numbers
 *
 * The third row is the one worth the code. It is not reachable from any
 * contract in this tree - one getter cannot have two ABI widths - so reaching
 * it means the pad or the transport is doing something this keeper cannot
 * explain, and the honest answer is to refuse that pad rather than to pick the
 * more authoritative of two numbers that cannot both be true.
 *
 * 🔴 AND THE DECLARATION IS A WIDTH, NOT A KIND. An earlier draft of this merge
 * made the ten-word hooked Portal its own line - `v4bond` - told apart from
 * `v4hooked` by whether `LAUNCH_STRUCT_WORDS()` answered. That does not survive
 * contact with the measurement at the top of this comment: there are FOUR hooked
 * Portals carrying THREE widths, and a kind per revision needs a new kind, a new
 * row and a new branch in `padKind` every time the struct grows a field - while
 * the EIGHT-word Portal, which is live, has no kind at all under that scheme.
 * The line is what the parts are (locker, splitter, tracker, tax, crank stages);
 * the width is which revision of one Portal you are talking to. Keeping them in
 * one field is what put `launchWords` on the line in the first place, which is
 * the defect this table was written to close.
 *
 * ---------------------------------------------------------------------------
 * WHERE EACH LAYOUT COMES FROM. Provenance per row, because a layout nobody can
 * source is a guess with a table around it.
 * ---------------------------------------------------------------------------
 * The three hooked shapes are the three revisions of one struct, recovered from
 * this repository's own history:
 *
 *   8 words   `e5ab247~1`  ... uint16 taxBps; uint256 positionId;
 *   9 words   `e5ab247`    ... uint16 buyTaxBps; uint16 sellTaxBps; uint256 positionId;
 *  10 words   `87138d9`    ... uint256 positionId; int24 tickBond;   (HEAD)
 *
 * 🔴 GIT IS THE WEAKER SOURCE AND IS NOT THE ONE RELIED ON WHERE A STRONGER ONE
 * EXISTS. Both layouts that have live launches were decoded against a REAL
 * launch on chain before being written here:
 *
 *   10 words, `0xa36c443a` token `0xA4824D19` - words 3/4/5 all hold code
 *   (45, 5,175 and 45 bytes: two EIP-1167 clones and the hook), the hook's low
 *   bits are `0x2044`, which is the mined permission set; words 6 and 7 are 300
 *   and 300, inside `MAX_TAX_BPS` 1000; word 8 is 181, a plausible position id;
 *   word 9 is 376,400 against a `tickStart` of 405,400 - BOTH exact multiples of
 *   the 200 tick spacing, 29,000 ticks apart, which is the bond milestone the
 *   census measured independently.
 *
 *   9 words, `0x7A17Ab01` token JOAN - buy 100 bps, sell 300 bps, position 180,
 *   hook low bits `0x2044`. The buy/sell pair matches what `pads.json` recorded
 *   for JOAN from a different run on a different day.
 *
 * 🔴 THE 8-WORD SHAPE HAS NEVER BEEN DECODED AGAINST A LAUNCH AND CANNOT BE.
 * `0x056B278e` has `tokenCount() == 0`, so there is no live instance anywhere on
 * this chain and its layout rests on git alone. It is marked `witnessed: false`
 * and {shape} says so in the row it returns, so a consumer can tell a layout
 * somebody checked from a layout somebody read. n = 0 is disclosed, not hidden
 * behind a table that looks equally confident on every row.
 */
const SHAPE_FIELDS = [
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
  "tickBondWord",
  // 🔴 THE LAUNCH'S OWN QUOTE ASSET, AND WHY `null` HERE MEANS USDC RATHER THAN
  // "UNKNOWN". Every Portal before #6 pins `quoteAsset` to `0x3600` in its
  // constructor, so a shape without this word trades against {FIXED_QUOTE} by
  // construction. Portal #6 lets each launch name an approved quote and records
  // it as word 11 (index 10), so on that shape the quote - and with it the
  // decimals every quote amount is scaled by - is a per-launch read. A shape
  // that dropped the word would value an 18-decimal quote at six, which is a
  // 1e12 error that decodes cleanly.
  "quoteAssetWord",
  // 🔴 WHETHER A PAD AT THIS WIDTH MAY LEGITIMATELY BE ASKED `registry()`, AND
  // WHY THAT IS A SHAPE FIELD RATHER THAN A TRY-AND-SEE.
  //
  // Portal #6 and Portal #7 return the SAME eleven words, in the same order,
  // with the same meanings, and both declare `LAUNCH_STRUCT_WORDS() = 11`. So
  // the record separates them from nothing and the width separates them from
  // each other not at all: a #7 pad read as a #6 pad decodes cleanly, at the
  // right offsets, and every field is true - except that the launch's PAYOUT
  // asset is not word 10 and its splitter has a second crank stage nobody
  // planned. `registry()` is the discriminator (`discover.mjs.padRevision`).
  //
  // It is gated here, and not simply sent to every pad, for the reason
  // `padTaxCeiling` gives about `MAX_TAX_BPS()` and `declaresStructWidth` gives
  // about `LAUNCH_STRUCT_WORDS()`: a selector sent to a contract that cannot
  // answer it comes back as a revert, and a revert read as an answer is this
  // tool's own defect class. At every OTHER width the answer is already known
  // from the Portal's constructor - there is no registry and there never was -
  // so the question is not asked.
  "probesRegistry",
  // 🔴 A PROPERTY OF THE REVISION, WHICH IS WHY IT IS HERE AND NOT ON THE LINE.
  // The bond latch arrived WITH the tenth word: the ten-word Portal deploys
  // hooks that answer `bonded()`/`bondBound()`, and the nine-word Portal's hook
  // does not declare either. Measured, both directions - `0x586824bF…` (JOAN's
  // hook, nine-word pad) REVERTS on both while answering `buyTaxBps()` with 100,
  // and the ten-word pad's hooks answer `bondBound: true, bonded: false`. A
  // field on the LINE would have to be true or false for all three revisions at
  // once, and asking a hook that predates the feature turns "this hook has no
  // milestone" into "this launch has not bonded" - different facts.
  "hasHookBond",
  "witnessed",
  "source",
];

const SHAPES = {
  v3: {
    // struct Launch { creator, name?, ..., bonded, pool, processor, tracker, locker, positionId }
    10: {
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
      tickBondWord: null,
      quoteAssetWord: null,
      probesRegistry: false,
      // No hook on this line at all, so there is nothing to ask.
      hasHookBond: false,
      witnessed: true,
      source: "HEAD ArgusPortal; live on 0x0F1C7Cb2 and 0xBed9880A",
    },
  },
  v4: {
    // struct Launch { creator, tickStart, tokenIsToken0, locker, positionId }
    5: {
      lockerWord: 3,
      positionIdWord: 4,
      tokenIsToken0Word: 2,
      bondedWord: null,
      poolWord: null,
      processorWord: null,
      // 🔴 NOT IN THE STRUCT AT ALL, and that is a fact about the contract rather
      // than an omission here: `ArgusV4RewardTracker` is cloned by the TOKEN
      // during its own `initialize`, so the Portal never learns the address.
      trackerWord: null,
      hookWord: null,
      splitterWord: null,
      buyTaxWord: null,
      sellTaxWord: null,
      tickBondWord: null,
      quoteAssetWord: null,
      probesRegistry: false,
      // The HOOKLESS v4 line - there is no hook by definition.
      hasHookBond: false,
      // 🔴 n = 0. `ArgusV4Portal` has NEVER BEEN DEPLOYED - the census walked the
      // deployer and scanned the chain and found no pad on this line. The layout
      // is HEAD's compiled ABI, which the pinning test checks by name, but no pad
      // has ever answered at this width.
      witnessed: false,
      source: "HEAD ArgusV4Portal ABI; population zero, never deployed",
    },
  },
  v4hooked: {
    // ... uint16 taxBps; uint256 positionId;   -- one tax leg, both sides
    8: {
      lockerWord: 3,
      positionIdWord: 7,
      tokenIsToken0Word: 2,
      bondedWord: null,
      poolWord: null,
      processorWord: null,
      trackerWord: null,
      hookWord: 4,
      splitterWord: 5,
      // ONE leg, charged on both sides. Reported as BOTH, because "the buy tax is
      // 300 and the sell tax is unknown" is false: the contract charges one rate
      // on both directions and that is what this pad would do.
      buyTaxWord: 6,
      sellTaxWord: 6,
      tickBondWord: null,
      quoteAssetWord: null,
      probesRegistry: false,
      // Predates the milestone by two revisions. n = 0 on chain, so unlike the
      // nine-word row below this one has never been asked - it is inferred from
      // the revision order and is marked `witnessed: false` like the rest of it.
      hasHookBond: false,
      witnessed: false,
      source: "git e5ab247~1; 0x056B278e answers at this width with tokenCount 0",
    },
    // ... uint16 buyTaxBps; uint16 sellTaxBps; uint256 positionId;
    9: {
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
      tickBondWord: null,
      quoteAssetWord: null,
      probesRegistry: false,
      // MEASURED on the hook behind JOAN, `0x586824bF…`: `bonded()` and
      // `bondBound()` both REVERT while `buyTaxBps()` answers 100, so the revert
      // is the contract's shape and not a dead endpoint.
      hasHookBond: false,
      witnessed: true,
      source: "git e5ab247; decoded against JOAN on 0x7A17Ab01",
    },
    // ... uint256 positionId; int24 tickBond;
    10: {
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
      // The bond milestone tick. Read because it is the difference between this
      // shape and the nine-word one, and a shape that ignored its own last word
      // would be indistinguishable from the shape below it.
      tickBondWord: 9,
      quoteAssetWord: null,
      probesRegistry: false,
      // 🔴 THE PORTAL RECORDS THE MILESTONE'S PRICE AND THE HOOK RECORDS WHETHER
      // IT WAS REACHED, because the hook is the only contract here that runs on
      // a trade. So `tickBond` at word 9 is NOT an answer to "has it bonded" and
      // `bondedWord` stays null; `readHookBond` asks the hook. Measured on
      // `0xa36c443A…`: CURVE and ARK both answer `bondBound: true, bonded: false`.
      hasHookBond: true,
      witnessed: true,
      source: "HEAD ArgusV4HookedPortal ABI; decoded against 0xa36c443a token 0xA4824D19",
    },
    // ... uint256 positionId; int24 tickBond; address quoteAsset;   -- Portal #6
    11: {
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
      tickBondWord: 9,
      // 🔴 THE ONE NEW WORD, APPENDED, SO WORDS 0..9 ARE THE TEN-WORD SHAPE'S.
      // `ArgusV4Portal6` records the approved quote THIS launch trades against
      // after `tickBond`, per the struct's own append-only rule. Every quote
      // amount on the launch - the harvest leg, the splitter's quote leg, the
      // parked creator share, a tracker's payout - is in that asset's own
      // decimals, which `readQuoteAsset` reads off it rather than assuming six.
      quoteAssetWord: 10,
      // 🔴 THE ONE WIDTH TWO PORTALS SHARE, so it is the one width where
      // `registry()` is a question worth asking. #6 reverts it and #7 answers
      // it; `padRevision` turns that into the revision, and everything #7 adds -
      // the payout asset, the conversion queue, the keeper forwarder - hangs off
      // that one read. See `probesRegistry` in SHAPE_FIELDS.
      probesRegistry: true,
      // Same hook blob as the ten-word Portal: #6 deploys
      // `type(ArgusV4TaxHook).creationCode` bound to the launch's quote, so the
      // hook answers `bonded()`/`bondBound()` exactly as it does there.
      hasHookBond: true,
      // 🔴 n = 0, AND NOT IN THIS TREE. `ArgusV4Portal6.sol` lives on
      // `feat/portal6-quote-allowlist` and has not been deployed, so this layout
      // has never been decoded against a launch and cannot be pinned against an
      // artifact this tree compiles. Its eleven output names are recorded from
      // that branch's compiled ABI and asserted by name in `keeper.test.mjs`.
      witnessed: false,
      source:
        "feat/portal6-quote-allowlist 763b8fd ArgusV4Portal6 ABI (11 outputs, quoteAsset last); " +
        "ArgusV4Portal7 (feat/portal7) returns the same eleven words with the same names and is told " +
        "apart by registry(), not by this layout; neither is deployed",
    },
  },
};

/**
 * The three lines.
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
    shapes: SHAPES.v3,
    // `ArgusPortal` declares no such constant - measured on the artifact.
    declaresStructWidth: false,
    abiPinnedWidth: 10,
    // The v3 struct has no tax and no hook. What it does have is a `bool
    // bonded`, and a bool is the cheapest impossible-value check there is: a
    // ten-word HOOKED struct read at these offsets puts the HOOK ADDRESS in
    // word 4, which is not 0 or 1. That is the direction the width collision
    // made reachable, and it is the one this row closes.
    bounds: {
      maxTaxBps: null,
      hookFlagMask: null,
      hookFlagsRequired: null,
      boolWords: true,
      lockerMustExist: true,
    },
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
    perHolderGasLine: "v3",
    fallbackFeeSel: null,
  },
  {
    kind: "v4",
    what: "ArgusV4Portal - Uniswap v4 hookless, ArgusV4FeeLocker, no transfer tax",
    shapes: SHAPES.v4,
    // `ArgusV4Portal` declares no such constant - measured on the artifact.
    declaresStructWidth: false,
    abiPinnedWidth: 5,
    // Five words, `tokenIsToken0` at 2, no tax, no hook. n = 0 on chain: this
    // line has never been deployed, so these bounds have never fired against a
    // real launch and are here for the same reason the shape is.
    bounds: {
      maxTaxBps: null,
      hookFlagMask: null,
      hookFlagsRequired: null,
      boolWords: true,
      lockerMustExist: true,
    },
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
    perHolderGasLine: "v4",
    fallbackFeeSel: null,
  },
  {
    kind: "v4hooked",
    what: "ArgusV4HookedPortal - Uniswap v4 behind ArgusV4TaxHook, ArgusV4HookedLocker + ArgusV4HookedSplitter",
    // FOUR widths: 8/9/10 deployed, and 11 for Portal #6, which is not. See
    // {SHAPES} for the measurement that established the first three and for
    // which of the four has ever been decoded against a live launch.
    shapes: SHAPES.v4hooked,
    // `ArgusV4HookedPortal` declares it. The two older revisions revert, and
    // `padShape` reads that as "no declaration" rather than as a failure.
    declaresStructWidth: true,
    // 🔴 THE TWO NUMBERS THAT MAKE A MISROUTED DECODE FAIL, AND WHERE EACH IS
    // FROM. Neither is a width and neither can be satisfied by a struct that
    // belongs to another line.
    //
    //   maxTaxBps 1000       `ArgusV4HookedPortal.MAX_TAX_BPS`, a public
    //                        constant. Every launch on this line was checked
    //                        against it AT LAUNCH, on chain, so a tax leg above
    //                        it is not a large tax - it is a word that is not a
    //                        tax. A v3 struct read here puts the `processor`
    //                        ADDRESS in the buy-tax word: 7.66e47.
    //   hookFlagsRequired    `ArgusV4HookFlags.REQUIRED` under `ALL_MASK`. The
    //     0x2044 / 0x3fff    hook's own constructor asserts its address carries
    //                        these bits, and a launch exists only if that
    //                        constructor ran - so on this line the hook field
    //                        is the strongest invariant on chain. A v3 struct
    //                        read here puts `bonded` (0x…01) in the hook word.
    //
    // MEASURED at block 19,872,265: all 19 hooked launches carry hook bits
    // 0x2044 and every tax leg is <= 1000, and the misrouted v3 read fails both
    // - so the bound accepts every real launch and refuses the wrong decode.
    // `readPadLaunches` prefers the pad's OWN `MAX_TAX_BPS()` when it answers,
    // and this number is the floor under a pad that does not.
    bounds: {
      maxTaxBps: 1_000,
      hookFlagMask: 0x3fff,
      hookFlagsRequired: 0x2044,
      boolWords: true,
      lockerMustExist: true,
    },
    // 🔴 TEN, NOT NINE, AND IT IS A STATEMENT ABOUT THIS TREE ONLY. HEAD's
    // `Launch` gained `int24 tickBond` in 87138d9. The live pad carrying 17 of
    // the chain's 20 launches also returns ten - but that is a coincidence of
    // timing, not a rule, and `readLaunch` still probes every pad rather than
    // assuming this number applies to any of them.
    abiPinnedWidth: 10,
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
      // The shapes get the SAME treatment as the lines, and for the same
      // reason: a shape missing `tickBondWord` reads as `undefined`, and
      // `undefined !== null` is true, so `readLaunch` would index word
      // `undefined` and hand `BigInt("0x")` a slice that throws. A shape that
      // carries a field no other shape has is the silent-default defect wearing
      // the new table's clothes.
      const widths = Object.keys(r.shapes);
      if (widths.length === 0) {
        throw new Error(`tools/keeper/lib/lines.mjs: line "${r.kind}" declares no shapes at all.`);
      }
      for (const wds of widths) {
        const sh = r.shapes[wds];
        for (const f of SHAPE_FIELDS) {
          if (!Object.hasOwn(sh, f)) {
            throw new Error(
              `tools/keeper/lib/lines.mjs: ${r.kind} shape ${wds} is missing "${f}". ` +
                `Every shape must answer every question; a missing offset reads as undefined ` +
                `and undefined is not null, so the guard that skips a null field would not skip it.`
            );
          }
        }
        for (const f of Object.keys(sh)) {
          if (!SHAPE_FIELDS.includes(f)) {
            throw new Error(
              `tools/keeper/lib/lines.mjs: ${r.kind} shape ${wds} carries "${f}", which is not in ` +
                `SHAPE_FIELDS. A field only one shape has is a field the others silently default.`
            );
          }
        }
        // An offset cannot point past the end of the struct it describes. This
        // is the cheapest check that would have caught the nine-word table being
        // handed a ten-word return, in the direction that matters.
        const n = Number(wds);
        for (const f of SHAPE_FIELDS) {
          const at = sh[f];
          if (typeof at === "number" && at >= n) {
            throw new Error(
              `tools/keeper/lib/lines.mjs: ${r.kind} shape ${wds} puts ${f} at word ${at}, ` +
                `which is past the end of a ${n}-word struct.`
            );
          }
        }
        Object.freeze(sh);
      }
      if (!Object.hasOwn(r.shapes, String(r.abiPinnedWidth))) {
        throw new Error(
          `tools/keeper/lib/lines.mjs: ${r.kind} pins its compiled ABI at ${r.abiPinnedWidth} ` +
            `words and has no shape for that width. The tree cannot decode its own Portal.`
        );
      }
      Object.freeze(r.shapes);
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

/** Every width this keeper can decode for `kind`, ascending. For messages. */
export function knownWidths(kind) {
  return Object.keys(line(kind).shapes).map(Number).sort((a, b) => a - b);
}

/**
 * The struct layout for a pad of `kind` whose `launches()` returns `words`
 * words, or NULL.
 *
 * 🔴 NULL IS A REFUSAL AND EVERY CALLER MUST TREAT IT AS ONE. It does not throw,
 * because unlike an unknown KIND - which is a bug in this keeper's own routing -
 * an unknown WIDTH is a thing the CHAIN can hand you at any time: it is what a
 * Portal redeploy with one more struct field looks like from out here. That is
 * an operator-facing fact about one pad, not a crash, so it becomes a per-pad
 * refusal with the width in it and the other pads keep running.
 *
 * What it must never do is fall back to `abiPinnedWidth`. That is exactly the
 * defect this table was built to remove, one level up: decoding an unknown
 * layout at a known layout's offsets returns numbers rather than an error, and
 * on this line word 8 of a ten-word struct read as a nine-word struct's
 * `positionId` is a DIFFERENT position that exists and belongs to someone else.
 */
export function shape(kind, words) {
  return line(kind).shapes[String(words)] ?? null;
}

/**
 * The quote every shape WITHOUT a `quoteAssetWord` trades against.
 *
 * Not a default and not a guess: Portals #1 to #5 pin `quoteAsset` to
 * `ArgusUnits.USDC` in their constructors, so a launch decoded at any shape but
 * the eleven-word one is a `0x3600` launch by construction. And `0x3600` is the
 * ERC-20 view of Arc's GAS TOKEN - native 18dp and its 6dp balance are one
 * balance (`economics.mjs` `USDC_SCALE`) - which is the only reason a quote
 * value and a gas cost can be compared at all.
 */
export const FIXED_QUOTE = Object.freeze({
  asset: "0x3600000000000000000000000000000000000000",
  decimals: 6,
  symbol: "USDC",
});

/**
 * What `row`'s quote amounts are denominated in, or a REFUSAL.
 *
 * `row` is a launch from `readLaunch` or a plan row copied from one:
 *
 *   names no quote at all    -> {FIXED_QUOTE}: a launch from a Portal that pins
 *                               its quote (every shape but eleven words), or a
 *                               fixture standing in for one. REFUSED instead if
 *                               the row says it was decoded at a shape that
 *                               carries a quote word, because there an absent
 *                               quote is a read that never happened.
 *   names one, decimals read -> that asset, its decimals, its symbol.
 *   names one, decimals not  -> `{ok: false}`. Every amount in it has an UNKNOWN
 *                               scale, and six is a 1e12 error in whichever
 *                               direction it slips.
 *
 * `isGasToken` is whether a value in this quote can be set against a gas cost
 * without a price. On Arc that is `0x3600` and nothing else.
 */
export function quoteOf(row) {
  const named = row.quoteAsset !== undefined || row.quoteDecimals !== undefined;
  if (!named) {
    const S = row.kind !== undefined && row.launchWords !== undefined ? shape(row.kind, row.launchWords) : null;
    if (S && S.quoteAssetWord !== null) {
      return {
        ok: false,
        why:
          `this launch was decoded at the ${row.launchWords}-word ${row.kind} shape, which records its own ` +
          `quote asset at word ${S.quoteAssetWord}, and the row names none. Refusing rather than assuming ` +
          `${FIXED_QUOTE.symbol}: that shape is the one that is NOT pinned to it.`,
      };
    }
    return {ok: true, fixed: true, ...FIXED_QUOTE, isGasToken: true};
  }
  if (!row.quoteAsset) {
    return {ok: false, why: "the launch's quote asset is address(0), so what its quote amounts are denominated in is UNKNOWN"};
  }
  const d = row.quoteDecimals;
  if (!Number.isInteger(d) || d < 0 || d > 18) {
    return {
      ok: false,
      why:
        `the quote asset ${row.quoteAsset} has no usable decimals on this row ` +
        `(${row.quoteDecimalsUnreadable ?? `decimals ${d}`}), so every amount in it has an UNKNOWN scale. ` +
        `Guessing is a 1e12 error in whichever direction it slips.`,
    };
  }
  return {
    ok: true,
    fixed: false,
    asset: row.quoteAsset,
    decimals: d,
    symbol: row.quoteSymbol ?? row.quoteAsset,
    isGasToken: row.quoteAsset.toLowerCase() === FIXED_QUOTE.asset,
  };
}

/**
 * The quote fields a plan row carries forward, so the sender and the report can
 * scale and label it without the launch. EMPTY for the fixed quote: Portals #1
 * to #5 produce exactly the rows they always did, and a row with no quote fields
 * is the fixed quote to {quoteOf}.
 */
export function quoteFields(q) {
  if (q.fixed) return {};
  return {quoteAsset: q.asset, quoteDecimals: q.decimals, quoteSymbol: q.symbol, quoteIsGasToken: q.isGasToken};
}

/**
 * WHAT THIS LAUNCH'S NAMED RECIPIENTS ARE PAID IN, WHICH ON PORTAL #7 IS NOT
 * WHAT ITS POOL IS PAIRED AGAINST.
 *
 * 🔴 THE ASSUMPTION THIS BREAKS, AND IT IS AN ASSUMPTION EVERY PORTAL BEFORE #7
 * MADE TRUE. On Portals #1 to #6 one asset answers three different questions -
 * what the pool is paired against, what the treasury and creator are paid in,
 * and what the tracker pays holders - so one field could stand for all three and
 * `quoteOf` was it. Portal #7 splits them: an ARGUS-paired launch whose quote is
 * not keep-listed pays treasury, creator and holders in USDC, while
 * `quoteAsset()` and record word 10 still say ARGUS, correctly.
 *
 * So every step that asks "is this worth its gas" must ask it about the asset it
 * will actually receive. The consequence is not cosmetic: `planDistribute`
 * refuses a tracker whose `payoutAsset` is not the launch's quote, and on a
 * converting #7 launch that is EXACTLY the healthy state - the tracker pays
 * `0x3600` and the pairing is ARGUS - so keying on the quote refuses to pay
 * holders who are owed real USDC, and refuses it for want of an ARGUS price it
 * does not need.
 *
 *   row names no payout asset   -> {quoteOf}, unchanged. Every Portal before #7.
 *   the payout is `0x3600`      -> USDC at six, `isGasToken`, no price needed.
 *   the payout is the quote     -> {quoteOf}: keep-listed, or a USDC launch.
 *   anything else               -> a REFUSAL. `ArgusV4LaunchToken7.initialize`
 *                                  admits only the quote or the default, so a
 *                                  third asset is a read this keeper cannot
 *                                  explain rather than a state it should price.
 */
export function payoutOf(row) {
  const q = quoteOf(row);
  if (row.payoutAsset === undefined || row.payoutAsset === null) return q;
  const payout = String(row.payoutAsset).toLowerCase();
  if (payout === FIXED_QUOTE.asset) {
    return {ok: true, fixed: false, ...FIXED_QUOTE, isGasToken: true, converts: row.converts === true};
  }
  if (!q.ok) return q;
  if (payout !== q.asset.toLowerCase()) {
    return {
      ok: false,
      why:
        `this launch's payout asset is ${payout}, which is neither USDC (${FIXED_QUOTE.asset}) nor its own ` +
        `quote ${q.asset}. Portal #7's token admits only those two, so this is a read this keeper cannot ` +
        `explain - refusing rather than weighing a payout at a price that is not its own.`,
    };
  }
  return {...q, converts: false};
}
