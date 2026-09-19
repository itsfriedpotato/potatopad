/**
 * WHERE THE KEEPER'S ADDRESSES COME FROM. Chain state, and nothing else.
 *
 * 🔴 THE RULE THIS FILE EXISTS TO ENFORCE: every address list in this
 * repository has been wrong at least once, and one of them was wrong WHILE THIS
 * FILE WAS BEING WRITTEN. A third live pad, `0xBed9880A…`, deployed 2026-09-04,
 * appears in none of `tools/checkup.mjs`, `tools/measure/tokens.mjs`,
 * `tools/measure/creation.mjs` or `DEPLOYED.md`, and it has a live launch
 * (`ARCASH`) with a live fee locker behind it. A keeper built from those files
 * would have inherited the gap and reported "nothing to do" forever on a
 * position that was accruing fees the whole time.
 *
 * SO NOTHING BELOW IS A DESTINATION. The seed file names two kinds of thing:
 *
 *   1. PAD ADDRESSES, which are VERIFIED against chain state on every run. A
 *      seed entry that no longer answers is REPORTED, never silently dropped -
 *      "the pad I was told about is not a pad" and "there is nothing to do" are
 *      opposite facts and must not print the same way.
 *
 *   2. DEPLOYER ADDRESSES, which are WALKED. A contract address is a pure
 *      function of its deployer and that deployer's nonce, so enumerating an
 *      EOA's nonces enumerates every contract it has ever created - including
 *      the ones nobody wrote down. This is what actually closes the gap above:
 *      `0xBed9880A…` is found from `0x7d613c…`'s nonce sequence with no list
 *      involved.
 *
 * Everything past the pad - tokens, lockers, trackers, positions, modes - is
 * read out of the pad's own storage and the parts' own getters. There is no
 * second source for any of it.
 *
 * WHY A SEED IS STILL NEEDED, STATED PLAINLY RATHER THAN HIDDEN. A keeper
 * cannot scan an entire chain for "contracts that look like a pad" on every
 * tick; something has to be the root. The choice made here is that the root is
 * a DEPLOYER rather than a PAD, because a deployer is stable across
 * redeployments and a pad is exactly what changes. The residual, which is real:
 * a pad deployed by an address not in the seed is invisible. That is disclosed
 * by `keeper.mjs --report`, which prints the seed and its provenance every run.
 */

import {SEL, ZERO, addrWord, contractAddress, decodeString, encAddr, encUint, word} from "./abi.mjs";
import {FIXED_QUOTE, LINES, knownWidths, line, shape} from "./lines.mjs";

/** A seed entry that is an address, and not a placeholder wearing one's clothes. */
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/**
 * Every `launches(address)` width each line can decode, ascending.
 *
 * 🔴 A LIST, NOT A NUMBER, AND THE CHANGE OF TYPE IS THE POINT. This used to be
 * `LAUNCH_WORDS[kind] -> 9`, and `readLaunch` compared the returned width
 * against it. That comparison is correct ONLY if every pad on a line returns the
 * same width, and on the hooked line four live Portals return three different
 * widths - so the comparison refused 17 of the chain's 20 launches, which is
 * every launch on the pad that has almost all of them.
 *
 * The width is now READ FROM THE PAD ({padLaunchWidth}) and the layout looked up
 * by it. This constant survives only so a refusal message can name what the
 * keeper does know, and it is deliberately a different SHAPE from the old one so
 * that nothing which used to index it still type-checks by accident.
 */
export const LAUNCH_WIDTHS = Object.freeze(
  Object.fromEntries(Object.values(LINES).map((l) => [l.kind, Object.freeze(knownWidths(l.kind))]))
);

/**
 * The width `pad`'s `launches()` getter actually returns, read from the pad.
 *
 * 🔴 `launches(address(0))` IS THE WHOLE TRICK AND IT IS WHY THIS IS CHEAP.
 * `launches` is a public mapping getter, so an absent key returns the ZERO
 * STRUCT - and a zero struct is still encoded at the getter's true ABI width.
 * One `eth_call`, no launch required, and it therefore works on the two hooked
 * pads that have `tokenCount() == 0` exactly as well as on the one with 17.
 *
 * That matters because there is NO OTHER PAD-LEVEL DISCRIMINATOR. The census
 * probed `bondFdvUsdc6()`, `tickBondFor(address)` and `bondTick()` on all four
 * hooked Portals and none of them answers on any pad - the bond state lives on
 * the HOOK, not on the Portal - so `padKind` cannot tell the bond Portal from
 * the JOAN Portal by any getter. The ABI width is the only thing that separates
 * them, and it is a property of the deployed contract rather than of a file.
 *
 * Measured on all seven known pads at head 19,850,639: 10/10/10 on the three v3
 * pads and 8/9/9/10 on the four hooked ones. See {SHAPES} in `lines.mjs`.
 *
 * A revert is NOT a width of zero: it returns `{ok: false}` and the caller
 * refuses the pad rather than reading it at a default.
 */
export async function padLaunchWidth(rpc, pad) {
  const r = await rpc.call(pad, SEL.launches + encAddr(ZERO));
  if (!r.ok) return {ok: false, why: `launches(address(0)) reverted: ${r.err}`};
  if (r.ret.length < 2 || (r.ret.length - 2) % 64 !== 0) {
    return {ok: false, why: `launches(address(0)) returned ${r.ret.length - 2} hex chars, which is not a whole number of words`};
  }
  const words = (r.ret.length - 2) / 64;
  if (words === 0) return {ok: false, why: "launches(address(0)) returned no data at all"};
  return {ok: true, words};
}

/**
 * The Portal's own declared struct width, or `null` if it does not declare one.
 *
 * `LAUNCH_STRUCT_WORDS()` arrived with the ten-word hooked revision, so the
 * older Portals REVERT on it. A revert here is therefore an ANSWER - "I predate
 * the constant" - and not a failure, which is why it returns `null` rather than
 * an `{ok:false}`. A SHORT answer is a different thing and is also `null`: a
 * getter that returns fewer than 32 bytes is not the constant this asks for.
 */
async function padDeclaredWidth(rpc, pad, kind) {
  // 🔴 A LINE THAT DOES NOT DECLARE IS NOT PROBED AT ALL, and that is a
  // fidelity rule rather than an optimisation - the same one `padTaxCeiling`
  // states for `MAX_TAX_BPS()`. `ArgusPortal` and `ArgusV4Portal` do not declare
  // `LAUNCH_STRUCT_WORDS()`, so sending it there is sending a selector the real
  // contract cannot answer and then reading the revert as the contract's
  // considered answer. The suite's own doubles refuse to play along, which is
  // how this was caught: a v3 pad in the discovery test failed with "the keeper
  // sent a selector the real contract cannot answer".
  if (!line(kind).declaresStructWidth) return null;
  const r = await rpc.call(pad, SEL.launchStructWords);
  if (!r.ok || r.ret.length < 66) return null;
  const n = Number(word(r.ret, 0));
  // A declared width that is not a plausible struct width is not a declaration.
  // Zero would make `??` fall through to the probe silently, and a huge number
  // is a pad answering some other function that shares four bytes.
  if (!Number.isFinite(n) || n === 0 || n > 64) return null;
  return n;
}

/**
 * The layout to decode `pad` with, or a refusal naming the width.
 *
 * THE REFUSAL IS THE FEATURE. An unknown width means a Portal shape this keeper
 * has never seen, and the only two options are "refuse this pad" and "decode it
 * at some other Portal's offsets". The second returns addresses and position ids
 * that exist and belong to other launches, with `ok: true`.
 *
 * 🔴 TWO SOURCES FOR THE WIDTH, AND THE ROW THAT MATTERS IS THE THIRD ONE.
 * The Portal's own `LAUNCH_STRUCT_WORDS()` is the strongest evidence there is -
 * the contract stating its own layout - but three of the four live hooked
 * Portals revert on it, so it cannot be required. The `launches(address(0))`
 * probe works on every pad including one with no launches at all, but it is an
 * inference from a return's length rather than a statement. So:
 *
 *   declares            -> the declaration
 *   does not declare    -> the probe
 *   declares, and the probe DISAGREES -> refuse, naming both numbers
 *
 * The last row is not reachable from any contract in this tree: one getter
 * cannot have two ABI widths. Reaching it means the pad or the transport is
 * doing something this keeper cannot explain, and picking the more authoritative
 * of two numbers that cannot both be true is exactly the "answer rather than an
 * error" this tool exists to refuse. `widthSource` is returned beside the number
 * so a report can say which one held it up, the way `padTaxCeiling` does.
 */
export async function padShape(rpc, pad, kind) {
  const [declared, probe] = await Promise.all([
    padDeclaredWidth(rpc, pad, kind),
    padLaunchWidth(rpc, pad),
  ]);
  if (declared !== null && probe.ok && probe.words !== declared) {
    return {
      ok: false,
      words: declared,
      why:
        `this pad declares LAUNCH_STRUCT_WORDS() = ${declared} and its launches(address(0)) ` +
        `returns ${probe.words} words. One getter cannot have two ABI widths, so one of these ` +
        `two reads is not describing the pad it was addressed to. Refusing rather than ` +
        `preferring either number: both cannot be true and there is no evidence here for which`,
    };
  }
  // The probe is only load-bearing where there is no declaration - so a probe
  // that failed is fatal there and merely absent here.
  if (declared === null && !probe.ok) return {ok: false, why: probe.why};
  const words = declared ?? probe.words;
  const widthSource =
    declared === null ? "launches(address(0)) probe" : "the pad's own LAUNCH_STRUCT_WORDS()";
  const S = shape(kind, words);
  if (!S) {
    return {
      ok: false,
      words,
      widthSource,
      why:
        `this pad's launch struct is ${words} words (${widthSource}) and this keeper has no ` +
        `${kind} layout for that width - it knows ${knownWidths(kind).join(", ")}. Refusing to ` +
        `decode rather than indexing a struct it cannot describe: at another width's offsets ` +
        `every field still reads as a number, and a wrong positionId is a real position ` +
        `belonging to another launch. Add a shape to SHAPES.${kind} in ` +
        `tools/keeper/lib/lines.mjs, with its provenance.`,
    };
  }
  return {ok: true, words, widthSource, shape: S};
}

/**
 * The tax ceiling THIS pad enforces, read from the pad, or the line's number.
 *
 * 🔴 LIVE STATE BEATS THE TABLE, AND THE FALLBACK SAYS WHICH ONE IT USED. Every
 * hooked Portal publishes `MAX_TAX_BPS()`, and that is the number its own
 * `launch` compared against - so a launch on that pad cannot carry a tax leg
 * above it, whatever this repository believes. A pad that does not answer (an
 * older Portal, or one that renamed the constant) falls back to `bounds
 * .maxTaxBps` from `lines.mjs`, and the caller can tell the two apart because
 * the source is returned beside the number.
 *
 * Measured at block 19,872,265: all four hooked pads answer 1000 and the three
 * v3 pads revert, which is why the v3 line's ceiling is `null` rather than a
 * number nobody enforces.
 */
export async function padTaxCeiling(rpc, pad, kind) {
  const fallback = line(kind).bounds.maxTaxBps;
  // 🔴 A LINE WITH NO TAX IS NOT PROBED AT ALL, and that is a fidelity rule
  // rather than an optimisation. `ArgusPortal` does not declare
  // `MAX_TAX_BPS()`, so sending it there is sending a selector the contract
  // cannot answer and reading the revert as an answer - the exact collapse this
  // file's `readWord` header describes. The suite's own doubles refuse to play
  // along, which is how this was caught: "the keeper sent a selector the real
  // contract cannot answer".
  if (fallback === null) return {maxTaxBps: null, source: "this line declares no tax"};
  const r = await rpc.call(pad, SEL.maxTaxBps);
  if (!r.ok || r.ret.length < 66) return {maxTaxBps: fallback, source: "lines.mjs bounds"};
  const v = Number(word(r.ret, 0));
  // A ceiling that is not a plausible bps value is not a ceiling. `BPS` is
  // 10,000; anything at or above it bounds nothing and is more likely a pad
  // answering some other function that happens to share four bytes.
  if (!Number.isFinite(v) || v === 0 || v > 10_000) return {maxTaxBps: fallback, source: "lines.mjs bounds"};
  return {maxTaxBps: v, source: "the pad's own MAX_TAX_BPS()"};
}

/**
 * WHICH PORTAL THIS IS, AT THE ONE WIDTH TWO OF THEM SHARE.
 *
 * 🔴 PORTAL #6 AND PORTAL #7 ARE INDISTINGUISHABLE BY RECORD, AND THAT IS NOT A
 * NEAR MISS - IT IS AN EXACT COLLISION. Both declare `LAUNCH_STRUCT_WORDS() =
 * 11`; both return the same eleven words, in the same order, with the same
 * names; both classify as `v4hooked` on the same three getters. A #7 pad read as
 * a #6 pad therefore decodes with `ok: true`, at the right offsets, and every
 * field it reports is TRUE. What it misses is everything #7 added:
 *
 *   - word 10 is the pool's PAIRING quote and no longer the payout asset, so a
 *     reader that treats it as both prices an ARGUS-paired launch's USDC
 *     payouts in ARGUS - the `sumByCurrency` defect in `ark-web` (review L-3);
 *   - the splitter has a keeper-only `convert`, a queue, a frozen route and a
 *     seven-day in-kind fallback, none of which anything would crank;
 *   - the creator's share can sit in a THIRD bucket a #6 claim never reads.
 *
 * So the discriminator is a getter, and it is `registry()`: `ArgusV4Portal7`
 * holds its `ArgusQuoteRouteRegistry` as an immutable and publishes it, and
 * `ArgusV4Portal6` has no such field. Measured on the two compiled ABIs, both
 * directions.
 *
 * 🔴 AND IT IS TWO-SIDED, for `padKind`'s reason. "Answers `registry()`" alone
 * would make any future Portal that grows that getter a #7 and read its launches
 * as #7 launches. So the answer must also BE a route registry: the address is
 * asked for `usdc()` - which must be the asset this whole tool scales and prices
 * against - and for `keeper()`, the forwarder every launch freezes. A pad that
 * answers `registry()` and whose registry does not answer both is REFUSED whole,
 * not read as a #6: an eleven-word record that is not the #6 record and not the
 * #7 record is a shape nobody has described.
 */
export async function padRevision(rpc, pad, S) {
  if (!S || !S.probesRegistry) {
    return {ok: true, revision: null, why: "this width is not one two Portals share, so there is nothing to ask"};
  }
  const r = await rpc.call(pad, SEL.registry);
  // A REVERT IS THE ANSWER HERE, and it is the only place in this file where
  // that is true by design rather than by accident: `ArgusV4Portal6` has no
  // `registry()` and no fallback, so an unmatched selector reverts with no data.
  if (!r.ok) {
    return {ok: true, revision: 6, why: "registry() reverts: a Portal #6, which holds no route registry"};
  }
  const a = readAddr(r, "registry()");
  if (!a.ok) {
    return {ok: false, why: `${a.why}, so whether this pad is a Portal #6 or a Portal #7 is UNKNOWN`};
  }
  if (a.value === null) {
    return {
      ok: false,
      why:
        "registry() answers address(0). Portal #7's constructor requires a registry with code, and Portal " +
        "#6 has no such getter at all, so this pad is neither - and its eleven-word record would have to be " +
        "read as one of the two to be read at all",
    };
  }
  const [k, u] = await Promise.all([rpc.call(a.value, SEL.keeper), rpc.call(a.value, SEL.usdc)]);
  const kk = readAddr(k, `the registry's keeper()`);
  const uu = readAddr(u, `the registry's usdc()`);
  if (!kk.ok || !uu.ok) {
    return {
      ok: false,
      why:
        `this pad answers registry() = ${a.value}, and at that address ${!kk.ok ? kk.why : uu.why}. A Portal ` +
        `#7 route registry answers both; refusing rather than reading an eleven-word record as a #7 on one ` +
        `getter alone`,
    };
  }
  if (uu.value !== FIXED_QUOTE.asset) {
    return {
      ok: false,
      why:
        `this pad's registry ${a.value} names usdc() = ${uu.value ?? "address(0)"}, not ${FIXED_QUOTE.asset}. ` +
        `What its launches convert INTO would not be the asset every amount in this keeper is scaled and ` +
        `priced against, and nothing here could value a payout in it`,
    };
  }
  return {
    ok: true,
    revision: 7,
    registry: a.value,
    // May be `address(0)`: a registry with no keeper refuses every new non-keep
    // launch at `initialize` (`NoKeeper`), which is a state, not a failure.
    forwarder: kk.value,
    why:
      `registry() answers ${a.value}, which names ${FIXED_QUOTE.symbol} and the keeper forwarder ` +
      `${kk.value ?? "address(0)"}`,
  };
}

/**
 * 🔴 A READ THAT DID NOT ANSWER IS NOT AN ANSWER OF ZERO.
 *
 * This is the third instance in this tool of the defect class the tool was
 * written to close, and it was found by an audit rather than by the build. The
 * shape every time: a value that could not be obtained is written into the same
 * field, with the same type, as a value that was obtained and happened to be
 * empty. Downstream, `null` reads as `address(0)`, `address(0)` reads as "this
 * launch has no reward tracker", and the keeper prints a literal false statement
 * about chain state with `ok: true` and exit 0.
 *
 * The rule these two helpers enforce is that the CALLER cannot express the
 * collapse: they return `{ok:false, why}` for a revert and for a short return,
 * and a value only when the EVM ran and answered a full word. `rpc.call` has
 * already separated a transport failure (which THROWS) from a revert (which
 * returns `{ok:false}`), so the only two things reachable here are a contract
 * that refused and a contract that answered - and those must not merge either.
 */
function readWord(r, what) {
  if (!r.ok) return {ok: false, why: `${what} reverted: ${r.err}`};
  if (r.ret.length < 66) return {ok: false, why: `${what} returned ${(r.ret.length - 2) / 2} bytes, not a 32-byte word`};
  return {ok: true, value: word(r.ret, 0)};
}

/** {readWord} for an address-shaped return. `address(0)` is an ANSWER, and says so. */
function readAddr(r, what) {
  if (!r.ok) return {ok: false, why: `${what} reverted: ${r.err}`};
  if (r.ret.length < 66) return {ok: false, why: `${what} returned ${(r.ret.length - 2) / 2} bytes, not a 32-byte word`};
  const a = addrWord(r.ret, 0);
  return {ok: true, value: a === ZERO ? null : a, isZero: a === ZERO};
}

/**
 * What kind of pad, if any, lives at `address`.
 *
 * THE DISCRIMINATOR IS `poolManager()`, AND IT IS CHECKED IN BOTH DIRECTIONS.
 * `ArgusV4Portal` stores the PoolManager singleton and publishes it; `ArgusPortal`
 * (v3) has no such getter, because on v3 the pool is a per-launch address and
 * there is no singleton to name. So:
 *
 *   answers `poolManager()`             -> v4
 *   reverts, but answers the v3 shape   -> v3
 *   neither                             -> not a pad
 *
 * A ONE-SIDED TEST WOULD BE WRONG HERE and that is not hypothetical: the two
 * lines share the `launches(address)` SELECTOR (`0x1f2d8550`) and return
 * DIFFERENT STRUCTS - ten words on v3 with the locker eighth, five on v4 with
 * the locker fourth. A keeper that guessed the line and guessed wrong would read
 * a `positionId` where it expected a locker and then send `collect()` to an
 * address that is not a contract.
 *
 * 🔴 THE WORD COUNT USED TO BE THE BACKSTOP FOR THAT AND IT NO LONGER IS. THIS
 * PARAGRAPH SAID SO FOR A DAY AFTER IT STOPPED BEING TRUE. It read: "{readLaunch}
 * therefore re-checks the returned WORD COUNT against the kind and refuses a
 * mismatch, so a wrong verdict here fails loudly one call later." That held while
 * v3 was the only ten-word line. `SHAPES.v4hooked[10]` made the two collide, and
 * an audit measured the consequence on live data: the ARGUS launch on the v3 pad
 * `0x0F1C7Cb2`, read as `v4hooked`, returns `ok: true` with `hook = 0x…01` (v3's
 * `bonded` bool), `buyTaxBps = 7.66e47`, and `shapeWitnessed: true` vouching for
 * all of it - and `launch.splitter` is a send target in `--send` mode.
 *
 * WHAT DEFENDS IT NOW IS NOT A WIDTH. {readLaunch}'s third guard bounds the
 * DECODE against quantities the contracts constrain - the hook's permission bits,
 * the pad's own `MAX_TAX_BPS()`, a bool that must be 0 or 1, a locker that must
 * exist - so a struct from another line fails on what its words MEAN rather than
 * on how many there are. Both directions are refused; see
 * `tools/remediate-live-tooling/width-collision-control.mjs`, which shows the
 * before, the after and two live launches that must keep decoding.
 *
 * ---------------------------------------------------------------------------
 * 🔴 AND `poolManager()` IS NO LONGER THE WHOLE ANSWER, BECAUSE THERE ARE TWO v4
 * LINES NOW. `ArgusV4HookedPortal` publishes the PoolManager singleton exactly
 * as `ArgusV4Portal` does, so the test above answers "v4" for a pad whose
 * `launches` struct is NINE words - and `readLaunch` then refuses every token on
 * it. Measured on the live pad `0xfA6d…` on 2026-09-07: `poolManager()` answers
 * `0x8366a39C…`, and `lockerTreasuryBps()` reverts.
 *
 * THE SECOND TEST IS TWO-SIDED FOR THE SAME REASON THE FIRST IS. Not "answers
 * `splitterImpl()`, therefore hooked": both directions are asserted, because a
 * hookless Portal that grew a `splitterImpl()` and a hooked one that grew a
 * `lockerTreasuryBps()` are both changes a future deploy can make, and each
 * would silently move a pad onto the other line's struct offsets. So:
 *
 *   splitterImpl() answers, lockerTreasuryBps() reverts   -> v4hooked
 *   lockerTreasuryBps() answers, splitterImpl() reverts   -> v4
 *   BOTH or NEITHER                                       -> not a pad we know
 *
 * The last row is the one that matters and it is a REFUSAL, not a default to
 * either line. A pad that answers both is a pad this table does not describe,
 * and reading its struct at either line's offsets is precisely the wrong-offset
 * read this file exists to prevent.
 *
 * ---------------------------------------------------------------------------
 * 🔴 AND `splitterImpl()` IS NOT THE WHOLE ANSWER EITHER, BECAUSE THERE ARE TWO
 * HOOKED LINES NOW. `0xa36c443A…` went live on 2026-09-07 with the same contract
 * NAME as `0x7A17Ab01…` and a `Launch` struct one word longer - `tickBond`,
 * appended. Measured on chain the same day, both directions:
 *
 *   0xa36c443A…  splitterImpl() 0x8557DF2c…  lockerTreasuryBps() reverts
 *                LAUNCH_STRUCT_WORDS() -> 10, launches(0) returns TEN words
 *   0x7A17Ab01…  splitterImpl() 0x0bf404b3…  lockerTreasuryBps() reverts
 *                LAUNCH_STRUCT_WORDS() reverts, launches(0) returns NINE words
 *
 * So the second test alone answers `v4hooked` for the ten-word pad, and under a
 * table with ONE width per line every launch on it was REFUSED by {readLaunch}'s
 * width guard. That refusal was the guard doing its job and it reached an
 * operator - `keeper.mjs` turned each one into a problem and exited 1 - but a
 * keeper that refuses every token on the newest line is a keeper that cannot
 * crank it.
 *
 * 🔴 AND THE FIX IS NOT A THIRD KIND. An earlier draft told the two hooked
 * Portals apart HERE, by whether `LAUNCH_STRUCT_WORDS()` answered, and called
 * the ten-word one `v4bond`. That does not survive the measurement: there are
 * FOUR live hooked Portals carrying THREE widths (8, 9, 9, 10), so a kind per
 * revision needs a new kind, a new row and a new branch in this function every
 * time the struct grows a field - and the EIGHT-word Portal, which is live and
 * which this keeper seeds, gets no kind at all.
 *
 * WHAT THE KIND IS FOR is the PARTS: which contract holds the creator, which
 * selector pays a holder, whether there is a second crank stage, what scale the
 * parked money is in. Those are identical across all three hooked revisions.
 * The WIDTH is a property of the deployed Portal, it is resolved per pad by
 * {padShape} from the declaration or the probe, and it selects a SHAPE inside
 * the kind. Folding the two into one field is what put `launchWords` on the line
 * to begin with, which is the defect `lines.mjs` was rewritten to close.
 *
 * So this function records `launchStructWords` as EVIDENCE on the row - it is
 * the strongest thing the Portal says about itself and a report should show it -
 * and decides nothing with it. An unknown width is refused in exactly one place,
 * {padShape}, where the layout table that would have to describe it lives.
 */
export async function padKind(rpc, address) {
  const tc = await rpc.call(address, SEL.tokenCount);
  if (!tc.ok || tc.ret === "0x" || tc.ret.length < 66) {
    return {kind: "not-a-pad", why: "tokenCount() does not answer"};
  }
  const pm = await rpc.call(address, SEL.poolManager);
  if (pm.ok && pm.ret.length >= 66) {
    const poolManager = addrWord(pm.ret, 0);
    // Destructured, one name per call, so there is no index arithmetic between
    // what is pushed and what is read. The three probes are independent and the
    // pad answers all three or refuses them individually; adding a fourth means
    // adding a fourth name here and nowhere else.
    const [si, ltb, lsw] = await Promise.all([
      rpc.call(address, SEL.splitterImpl),
      rpc.call(address, SEL.lockerTreasuryBps),
      rpc.call(address, SEL.launchStructWords),
    ]);
    const hooked = si.ok && si.ret.length >= 66;
    const hookless = ltb.ok && ltb.ret.length >= 66;
    if (hooked && !hookless) {
      const splitterImpl = addrWord(si.ret, 0);
      // The struct width the Portal DECLARES, recorded on the row as evidence.
      // It does NOT pick the kind: the width is which revision of one Portal
      // this is, and `padShape` is where a width becomes a layout. A short
      // answer is not an answer, for the reason `readWord` gives.
      const declared = lsw.ok && lsw.ret.length >= 66 ? Number(word(lsw.ret, 0)) : null;
      return {
        kind: "v4hooked",
        why:
          "poolManager() and splitterImpl() answer, lockerTreasuryBps() does not" +
          (declared === null
            ? ", and LAUNCH_STRUCT_WORDS() does not answer - a Portal that predates the constant"
            : `, and LAUNCH_STRUCT_WORDS() is ${declared}`),
        poolManager,
        splitterImpl,
        launchStructWords: declared,
      };
    }
    if (hookless && !hooked) {
      return {
        kind: "v4",
        why: "poolManager() and lockerTreasuryBps() answer, splitterImpl() does not",
        poolManager,
      };
    }
    return {
      kind: "not-a-pad",
      why:
        `answers poolManager() but ${hooked ? "BOTH" : "NEITHER"} of splitterImpl() and ` +
        `lockerTreasuryBps() - so it is a v4 pad of a line this keeper does not have a ` +
        `struct layout for. Reading its launches() at either line's offsets would be a guess.`,
      poolManager,
    };
  }
  // Positive control for the v3 verdict: it is not merely "not v4". A pad on
  // either line publishes its locker split; a contract that answers
  // `tokenCount()` and nothing else is not a pad we know how to crank.
  const lb = await rpc.call(address, SEL.lockerTreasuryBps);
  if (lb.ok && lb.ret.length >= 66) {
    return {kind: "v3", why: "poolManager() reverts, lockerTreasuryBps() answers"};
  }
  return {kind: "not-a-pad", why: "answers tokenCount() but neither poolManager() nor lockerTreasuryBps()"};
}

/**
 * The pad's own branding, which is how two live pads on the same line are told
 * apart in a report.
 *
 * A LABEL, AND NOTHING DECIDES ON IT. Said plainly because the fallback below
 * reads a DIFFERENT QUANTITY under the same field name, and a number that means
 * two things is worth a sentence: `argusFeeBps()` and `arkFeeBps()` are the
 * per-swap protocol fee, while the hooked line's `treasuryBps()` is the
 * protocol's share of a HARVEST. Both are "the protocol's cut in bps" and
 * neither feeds a decision - `feeBps` appears in exactly one place, the pad line
 * of the printed report.
 *
 * 🔴 THE FALLBACK IS GATED ON `kind`, NOT TRIED BLIND. `treasuryBps()` is
 * declared by the hooked Portal AND by its splitter, and a blind third probe
 * would relabel anything else that happens to publish it. So the selector comes
 * from the line table, which has it for `v4hooked` and `null` for the two lines
 * that answer one of the two brand getters properly.
 */
export async function padBranding(rpc, address, kind) {
  const a = await rpc.call(address, SEL.argusFeeBps);
  if (a.ok && a.ret.length >= 66) return {brand: "argus", feeBps: Number(word(a.ret, 0))};
  const k = await rpc.call(address, SEL.arkFeeBps);
  if (k.ok && k.ret.length >= 66) return {brand: "ark", feeBps: Number(word(k.ret, 0))};
  const fallback = kind ? line(kind).fallbackFeeSel : null;
  if (fallback) {
    const f = await rpc.call(address, fallback);
    if (f.ok && f.ret.length >= 66) {
      return {brand: "argus", feeBps: Number(word(f.ret, 0)), feeBpsIsTreasuryShare: true};
    }
  }
  return {brand: "unknown", feeBps: null};
}

/**
 * Verify a seeded pad address.
 *
 * Returns a row in every case. A seed entry that has gone stale produces
 * `{ok:false, why}` and is REPORTED - see the rule at the top of this file.
 */
export async function verifySeedPad(rpc, address) {
  const code = await rpc.code(address);
  if (code === "0x") return {address, ok: false, why: "no code at this address"};
  const k = await padKind(rpc, address);
  if (k.kind === "not-a-pad") return {address, ok: false, why: k.why, codeBytes: (code.length - 2) / 2};
  const b = await padBranding(rpc, address, k.kind);
  return {address, ok: true, kind: k.kind, why: k.why, ...b, codeBytes: (code.length - 2) / 2, source: "seed"};
}

/**
 * Every pad `deployer` has ever created, by walking its nonces.
 *
 * ONE `eth_call` PER NONCE, not two. A `tokenCount()` call against an address
 * with no code returns `0x`, which is the same answer `eth_getCode` would give
 * one call later, so the code check is redundant for the negative case and the
 * positive case is verified properly by {padKind} anyway.
 *
 * `fromNonce` lets a second run skip what the first already walked. The state
 * file carries the high-water mark; a deployer whose nonce has not moved costs
 * nothing.
 */
export async function walkDeployer(rpc, deployer, {fromNonce = 0, concurrency = 16} = {}) {
  const nonce = await rpc.nonce(deployer);
  const found = [];
  const candidates = [];
  for (let i = fromNonce; i < nonce; i++) candidates.push({i, addr: contractAddress(deployer, i)});

  // 🔴 A NONCE THAT COULD NOT BE PROBED IS RECORDED, NOT SKIPPED. An unreadable
  // probe and an address with no contract are the same silence, and the walk's
  // whole value is that it is EXHAUSTIVE - a walk with holes in it that reports
  // like a complete one is worse than no walk, because it is trusted.
  const unreadable = [];
  for (let off = 0; off < candidates.length; off += concurrency) {
    const slice = candidates.slice(off, off + concurrency);
    const rets = await Promise.all(
      slice.map((c) => rpc.call(c.addr, SEL.tokenCount).catch((e) => ({thrown: e})))
    );
    for (let j = 0; j < slice.length; j++) {
      const r = rets[j];
      if (r.thrown) {
        unreadable.push({nonce: slice[j].i, address: slice[j].addr, why: r.thrown.message});
        continue;
      }
      if (!r.ok || r.ret === "0x" || r.ret.length < 66) continue;
      candidates[off + j].hit = true;
      found.push(slice[j]);
    }
  }

  const pads = [];
  for (const f of found) {
    const k = await padKind(rpc, f.addr);
    if (k.kind === "not-a-pad") continue;
    const b = await padBranding(rpc, f.addr, k.kind);
    pads.push({
      address: f.addr,
      ok: true,
      kind: k.kind,
      why: k.why,
      ...b,
      source: `deployer ${deployer} nonce ${f.i}`,
    });
  }
  // Do not permanently skip a nonce whose probe failed. Keep the earliest
  // unresolved nonce as the next start, even when later candidates succeeded.
  const nextNonce = unreadable.length ? Math.min(...unreadable.map(x => x.nonce)) : nonce;
  return {deployer, nonce, nextNonce, scannedFrom: fromNonce, pads, unreadable};
}

/**
 * One launch, read from the pad's own storage.
 *
 * 🔴 THE WORD-COUNT CHECK IS A GUARD, NOT A SANITY ASSERT. Both lines answer
 * `0x1f2d8550`; only the struct differs. Indexing a five-word v4 return at word
 * 8 reads past the end (and JS gives an empty slice, which `BigInt("0x")`
 * throws on - loudly, by luck rather than by design); indexing a ten-word v3
 * return at word 3 silently returns `tokenIsToken0` AS AN ADDRESS. The second
 * is the dangerous direction: it yields `0x000…001` or `0x000…000`, which is not
 * a contract, and the keeper would then simulate `collect()` against it and
 * report "this launch has no fees" forever. So the count is asserted BEFORE any
 * word is read.
 *
 * 🔴 THREE LINES AND SIX SHAPES, AND THE OFFSETS COME FROM `lines.mjs` RATHER
 * THAN FROM AN `if/else` ON THE KIND. The nine-word hooked struct -
 * `(creator, tickStart, tokenIsToken0, locker, hook, splitter, buyTaxBps,
 * sellTaxBps, positionId)` - shares the locker's offset with the hookless
 * five-word struct and puts `positionId` at 8 instead of 4. Under the old
 * two-branch shape the hooked line fell into the `else`, matched neither width,
 * and every token on it was refused. Under a branch that had been "fixed" by
 * widening the `else` it would have read `positionId` out of `sellTaxBps`.
 *
 * AND THE HOOKED LINE HAS THREE REVISIONS, NOT ONE: eight words (one `taxBps`,
 * both sides), nine (the legs split), and ten (`tickBond` appended). All three
 * are live on chain across four Portals. The ten-word case is the one this guard
 * handles WELL and it is worth saying which way: because the new word is
 * APPENDED, a nine-word reader would not shift a field - it would refuse, right
 * here, on the width. That is the correct outcome for a struct nobody had
 * described yet, and it is why the ten-word pad read nothing at all until its
 * shape was written down. The refusal is not silent: `keeper.mjs` pushes each
 * one into `problems` and exits 1.
 *
 * THE COLLISION THAT WOULD BE SILENT IS `v3` AGAINST THE TEN-WORD HOOKED SHAPE,
 * which are BOTH ten words and share not one field meaning. Nothing in either
 * return separates them, so nothing here tries: `padKind` settles the LINE from
 * getters first, and {decodeBounds} - guard three - refuses a struct whose words
 * do not MEAN what that line's words mean. Width is not an identity and is not
 * used as one.
 *
 * The width was EIGHT words for about an hour on 2026-09-07, before the tax
 * split into a buy leg and a sell leg. That is why the numbers live in a table
 * the test suite pins against the compiled ABI, offset by offset and by NAME,
 * rather than in the branch below.
 */
/**
 * GUARD THREE: THE DECODE HAS TO MEAN SOMETHING, NOT JUST FIT.
 *
 * 🔴 THIS IS THE BACKSTOP THE TEN-WORD HOOKED SHAPE TOOK AWAY. {padKind}'s
 * header promised, in prose, that "readLaunch re-checks the returned WORD COUNT
 * against the kind and refuses a mismatch, so a wrong verdict here fails loudly
 * one call later". That was true while v3 was the only ten-word line. It is not
 * true now: v3 and v4hooked both return ten, so a misrouted `kind` produces a
 * width the layout table accepts and the read succeeds at the wrong offsets.
 *
 * MEASURED on live data before this existed - the ARGUS launch on the v3 pad
 * `0x0F1C7Cb2`, read as `v4hooked`:
 *
 *     ok: true   witnessed: true                       <- the confidence field vouches for it
 *     hook   0x0000000000000000000000000000000000000001  <- v3's `bonded` bool, as an address
 *     buyTaxBps 7.663094487259474e+47                    <- Number() of a 256-bit word
 *     positionId 472035471999010235001134595937169411076269236979
 *
 * and `launch.splitter` is a SEND TARGET (`plan.mjs`, `keeper.mjs`), so a
 * wrong-offset decode is a transaction destination and not only a bad row.
 *
 * WHAT THESE CHECKS ARE NOT: they are not a width, and they are not a second
 * copy of the layout. Each one is a quantity a CONTRACT constrains, so it holds
 * for every real launch on its line and fails for a struct that belongs to
 * another one. The provenance of each number is in `lines.mjs.bounds`.
 *
 * THEY RUN ONLY ON A LAUNCH THAT EXISTS. `launches()` on an unknown key returns
 * the zero struct - every field zero, no creator - and that is an answer, not a
 * malformed one. Bounding it would turn "this pad has never launched this token"
 * into a refusal.
 */
function decodeBounds(out, S, B, maxTaxBps) {
  if (out.creator === ZERO) return null; // no such launch; nothing to bound
  const at = (w) => `word ${w}`;

  if (B.hookFlagsRequired !== null && S.hookWord !== null) {
    if (out.hook === null) {
      return `the hook at ${at(S.hookWord)} is address(0), and a ${out.kind} launch cannot exist without one`;
    }
    const bits = Number(BigInt(out.hook) & BigInt(B.hookFlagMask));
    if (bits !== B.hookFlagsRequired) {
      return (
        `the hook at ${at(S.hookWord)} is ${out.hook}, whose low permission bits are ` +
        `0x${bits.toString(16).padStart(4, "0")} and not 0x${B.hookFlagsRequired.toString(16)}. ` +
        `The hook's own constructor asserts those bits about its address, so a launch that exists ` +
        `cannot carry a hook without them - this is not a hook, it is another line's word read at ` +
        `this line's offset`
      );
    }
  }

  if (maxTaxBps !== null && S.buyTaxWord !== null) {
    for (const [name, w, v] of [
      ["buyTaxBps", S.buyTaxWord, out.buyTaxBps],
      ["sellTaxBps", S.sellTaxWord, out.sellTaxBps],
    ]) {
      if (w === null || v === undefined) continue;
      if (!(v <= maxTaxBps)) {
        return (
          `${name} at ${at(w)} is ${v}, over the ${maxTaxBps} bps ceiling this pad enforces at ` +
          `launch. A word this large is not a tax rate`
        );
      }
    }
  }

  if (B.boolWords) {
    for (const [name, w] of [["tokenIsToken0", S.tokenIsToken0Word], ["bonded", S.bondedWord]]) {
      if (w === null) continue;
      const raw = out[`${name}Raw`];
      if (raw !== undefined && raw !== 0n && raw !== 1n) {
        return `${name} at ${at(w)} is ${raw}, which is not a bool - this struct is not a ${out.kind} Launch`;
      }
    }
  }

  if (B.lockerMustExist && S.lockerWord !== null && out.locker === null) {
    return `the locker at ${at(S.lockerWord)} is address(0), and a launch that exists always has one`;
  }
  // A Portal that records its quote cannot have launched without one: #6 admits
  // only an approved quote, and `address(0)` has no code to approve.
  if (S.quoteAssetWord !== null && out.quoteAsset === null) {
    return (
      `the quote asset at ${at(S.quoteAssetWord)} is address(0), and a launch on a Portal that records ` +
      `its quote cannot exist without an approved one`
    );
  }
  return null;
}

export async function readLaunch(rpc, pad, kind, token, padWidth = null, maxTaxBps = undefined) {
  const L = line(kind); // throws on a kind this keeper does not know, before any read
  const r = await rpc.call(pad, SEL.launches + encAddr(token));
  if (!r.ok) return {token, ok: false, why: `launches() reverted: ${r.err}`};
  const words = (r.ret.length - 2) / 64;

  // 🔴 GUARD ONE, AND IT IS THE ONE THAT USED TO BE THE ONLY ONE. The layout is
  // chosen by the width THIS RETURN carries, so a width with no layout is a
  // refusal. What changed is only which set it is compared against: one number
  // taken from the line, before; every width the line can actually decode, now.
  const S = shape(kind, words);
  if (!S) {
    return {
      token,
      ok: false,
      why:
        `launches() returned ${words} words; this keeper has no ${kind} layout for that width ` +
        `(it knows ${knownWidths(kind).join(", ")})`,
    };
  }

  // 🔴 GUARD TWO, WHICH IS NEW AND IS NOT REDUNDANT. Guard one asks "can I
  // decode this width at all"; this asks "is this the width the PAD said it
  // uses". Both can pass separately and still be wrong together: a hooked pad
  // probed at 9 whose token answers at 10 is decodable at both, and the ten-word
  // reading of a nine-word struct is exactly the silent mis-decode the whole
  // table exists to prevent. One pad answers one width for every key it holds,
  // so a disagreement is not a shape question - it is the pad or the transport
  // behaving in a way this keeper cannot explain, and it refuses.
  if (padWidth !== null && words !== padWidth) {
    return {
      token,
      ok: false,
      why:
        `launches(${token}) returned ${words} words but launches(address(0)) on the same pad ` +
        `returned ${padWidth}. One getter cannot have two ABI widths, so one of these two reads ` +
        `is not describing the pad it was addressed to`,
    };
  }

  const at = (i) => (addrWord(r.ret, i) === ZERO ? null : addrWord(r.ret, i));
  const out = {
    token,
    ok: true,
    kind,
    launchWords: words,
    // Carried so a consumer can tell a layout that was decoded against a live
    // launch from one that rests on this repository's history alone. The
    // eight-word hooked shape has n = 0 on chain and can never be checked.
    shapeWitnessed: S.witnessed,
    shapeSource: S.source,
    creator: addrWord(r.ret, 0),
    locker: at(S.lockerWord),
  };
  out.positionId = word(r.ret, S.positionIdWord);
  // 🔴 THE RAW WORD IS KEPT BESIDE THE BOOL. `word === 1n` collapses "false" and
  // "this is not a bool at all" into the same `false`, and the second is the
  // shape of a struct read at the wrong offsets - a hook ADDRESS in a bool's
  // word reads as `false` and says nothing. {decodeBounds} reads the raw.
  if (S.tokenIsToken0Word !== null) {
    out.tokenIsToken0Raw = word(r.ret, S.tokenIsToken0Word);
    out.tokenIsToken0 = out.tokenIsToken0Raw === 1n;
  }
  if (S.bondedWord !== null) {
    out.bondedRaw = word(r.ret, S.bondedWord);
    out.bonded = out.bondedRaw === 1n;
  }
  if (S.poolWord !== null) out.pool = at(S.poolWord);
  if (S.processorWord !== null) out.processor = at(S.processorWord);
  if (S.trackerWord !== null) out.tracker = at(S.trackerWord);
  // Hooked only. The hook is the pool key's fifth field on this line, so the
  // launch cannot be located in the PoolManager without it; the splitter is
  // where the creator, the parked payouts and the second crank stage live.
  if (S.hookWord !== null) out.hook = at(S.hookWord);
  if (S.splitterWord !== null) out.splitter = at(S.splitterWord);
  if (S.buyTaxWord !== null) out.buyTaxBps = Number(word(r.ret, S.buyTaxWord));
  if (S.sellTaxWord !== null) out.sellTaxBps = Number(word(r.ret, S.sellTaxWord));
  // int24, so it is signed and the negative side is reachable: JOAN's own
  // `tickStart` is negative on chain. A tick read as an unsigned 256-bit word is
  // 1.157e77 and would read as "the milestone is unreachable" rather than as a
  // price below the current one.
  if (S.tickBondWord !== null) out.tickBond = asInt24(word(r.ret, S.tickBondWord));
  // Portal #6 only: the approved quote THIS launch trades against. The address
  // only - its decimals are a read against another contract, made by
  // {readQuoteAsset}, so this stays a decode of one return. Absent on every
  // other shape, whose quote is `lines.mjs` {FIXED_QUOTE} by construction.
  if (S.quoteAssetWord !== null) out.quoteAsset = at(S.quoteAssetWord);

  // GUARD THREE. A decode that fits the width and means nothing is refused with
  // the field, the word and the reason - not returned with `ok: true` and a
  // `shapeWitnessed` flag vouching for it.
  const ceiling = maxTaxBps === undefined ? L.bounds.maxTaxBps : maxTaxBps;
  const bad = decodeBounds(out, S, L.bounds, ceiling);
  if (bad) {
    return {
      token,
      ok: false,
      why:
        `launches() on this ${kind} pad returned ${words} words and decoded, but ${bad}. ` +
        `Refusing the launch rather than reporting it: every field here is either a send target ` +
        `or a number an operator would act on`,
      launchWords: words,
      boundsRefusal: true,
    };
  }
  return out;
}

/** A 256-bit word holding a two's-complement `int24`, as a signed BigInt. */
function asInt24(w) {
  const m = w & 0xffffffn;
  return m >= 0x800000n ? m - 0x1000000n : m;
}

/**
 * Every token a pad has launched, and the parts behind each one.
 *
 * The v4 pad does not record the reward tracker at all - it does not know the
 * tracker exists, because `ArgusV4RewardTracker` is cloned by the TOKEN during
 * its own `initialize` and the Portal's `Launch` struct has no field for it. So
 * the v4 tracker is read from the token (`rewardTracker()`), and the v3 tracker
 * from the pad's struct, and neither is inferred from the other.
 */
/**
 * 🔴 CONCURRENCY IS TUNABLE BECAUSE THE RIGHT VALUE DEPENDS ON THE ENDPOINT,
 * AND THE ENDPOINT IS NOT A CONSTANT. Four overlapping reads do NOT raise the
 * request RATE - `Rpc._slot` reserves slots `minIntervalMs` apart whatever the
 * caller does, so the rate is pinned at 1/interval either way - but they do
 * raise the number of connections a host is asked to hold open at once, and
 * endpoints differ on that far more than they differ on rate.
 *
 * Set `FEE_LAUNCH_CONCURRENCY=1` to make discovery strictly serial against a
 * fragile host without editing code or redeploying a different default.
 */
export function defaultLaunchConcurrency(env = process.env) {
  if (env.FEE_LAUNCH_CONCURRENCY === undefined) return 4;
  const value = Number(env.FEE_LAUNCH_CONCURRENCY);
  if (!Number.isSafeInteger(value) || value < 1 || value > 16) {
    throw new Error("FEE_LAUNCH_CONCURRENCY must be an integer from 1 to 16");
  }
  return value;
}

export async function readPadLaunches(rpc, pad, kind, {limit = 500, offset = 0, concurrency = defaultLaunchConcurrency(), registryOnly = false, feePlanning = false} = {}) {
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1) throw new Error("Invalid launch page");
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 16) throw new Error("Invalid launch concurrency");
  const tc = await rpc.call(pad, SEL.tokenCount);
  if (!tc.ok) return {pad, kind, ok: false, why: `tokenCount() reverted: ${tc.err}`, launches: []};
  const n = Number(word(tc.ret, 0));
  if (!Number.isSafeInteger(n) || n < 0) return {pad, kind, ok:false, why:"Invalid token count", launches:[]};

  // 🔴 THE WIDTH IS READ ONCE PER PAD, BEFORE ANY TOKEN, AND A PAD WHOSE SHAPE
  // IS UNKNOWN IS REFUSED WHOLE. One extra `eth_call` per pad per run - seven
  // calls across this entire chain - and it is what makes the refusal land on
  // the PAD, where an operator can act on it, instead of being repeated
  // identically against all 17 of its launches.
  //
  // It runs even when `tokenCount()` is 0. That is deliberate and it is the
  // half that would have caught this defect early: two of the four hooked pads
  // have never launched anything, and the eight-word Portal among them is
  // invisible to any check that needs a launch to look at.
  const sh = await padShape(rpc, pad, kind);
  if (!sh.ok) {
    return {
      pad,
      kind,
      ok: false,
      why: sh.why,
      launchWords: sh.words ?? null,
      launchWordsSource: sh.widthSource ?? null,
      tokenCount: n,
      launches: [],
    };
  }
  // One more call per pad per run, beside the width probe and for the same
  // reason: the ceiling the decode is bounded against is the one THIS Portal
  // enforces, not the one this repository last wrote down.
  const ceiling = await padTaxCeiling(rpc, pad, kind);
  // WHICH PORTAL THIS IS, at the one width two of them share, and once per pad
  // rather than once per launch. A pad that answers `registry()` with something
  // that is not a route registry is refused WHOLE, for {padShape}'s reason: the
  // alternative is reading every launch on it as a Portal #6 launch, which is a
  // decode that succeeds and is wrong about what the launch pays out.
  const rev = await padRevision(rpc, pad, sh.shape);
  if (!rev.ok) {
    return {
      pad,
      kind,
      ok: false,
      why: rev.why,
      launchWords: sh.words,
      launchWordsSource: sh.widthSource,
      tokenCount: n,
      launches: [],
    };
  }

  const count = Math.max(0, Math.min(n, offset + limit) - offset);
  let tokens;
  /**
   * Why the batched page was not used, when it was not. Carried onto the result
   * so an operator sees the degradation rather than inferring it from a run
   * that merely took longer.
   */
  let pageFellBack = null;
  if (count) {
    const page = await rpc.call(pad, SEL.getTokens + encUint(offset) + encUint(count));
    if (!page.ok || page.ret.length !== 2 + 64 * (count + 2) || word(page.ret, 0) !== 32n || word(page.ret, 1) !== BigInt(count)) {
      pageFellBack = "getTokens() returned an incomplete registry page";
    } else {
      tokens = Array.from({length:count}, (_, j) => addrWord(page.ret, j + 2));
      if (tokens.some(t => t === ZERO) || new Set(tokens).size !== tokens.length) {
        pageFellBack = "getTokens() returned zero or duplicate registry entries";
        tokens = undefined;
      }
    }
  }
  // 🔴 A BAD BATCH PAGE DEGRADES TO ONE READ PER INDEX. IT USED TO BLACK OUT
  // THE WHOLE PORTAL. Both checks above `return`ed `ok:false, launches:[]`, so
  // one malformed or duplicate-bearing page meant no collect, no syncDeposit
  // and no distribute for EVERY token on that pad - 268 launches on Portal #6
  // lost to one bad word. That is the opposite of the intended failure
  // direction: the strictness is right, and the blast radius was wrong.
  //
  // The per-index path already existed below for the unbatched case, so the
  // fallback costs nothing to build. It costs one `eth_call` per launch instead
  // of one per page, which is slow and paced, and slow beats absent. The batch
  // result is still not trusted: it is discarded entirely, not repaired.
  if (pageFellBack) {
    // eslint-disable-next-line no-console -- the keeper's report is stdout
    console.error(`  ${pad}: ${pageFellBack}; falling back to one read per index`);
  }
  const readOne = async i => {
    let token;
    if (tokens) token = tokens[i - offset];
    else {
      const g = await rpc.call(pad, SEL.getTokens + encUint(i) + encUint(1));
      if (!g.ok || g.ret.length < 2 + 64 * 3) {
        return {index: i, ok: false, why: "getTokens() did not return a one-element page"};
      }
      token = addrWord(g.ret, 2);
    }
    const L = await readLaunch(rpc, pad, kind, token, sh.words, ceiling.maxTaxBps);
    L.index = i;
    L.pad = pad;
    if (L.ok && registryOnly) {
      L.metadataScope = "registry";
      L.portalRevision = rev.revision;
      if (sh.shape.quoteAssetWord === null) L.quoteAsset = FIXED_QUOTE.asset;
      return L;
    }
    if (L.ok) {
      Object.assign(L, await readTokenParts(rpc, kind, token, {feePlanning}));
      const st = await readSplitterTracker(rpc, kind, L);
      Object.assign(L, st.fields);
      if (st.problems.length) L.readProblems = [...(L.readProblems ?? []), ...st.problems];
      // Bond status is report-only; never pretend an omitted observation is false.
      if (feePlanning) L.metadataScope = "fees";
      const hb = feePlanning ? {fields:{}, problems:[]} : await readHookBond(rpc, kind, L);
      Object.assign(L, hb.fields);
      if (hb.problems.length) L.readProblems = [...(L.readProblems ?? []), ...hb.problems];
      const qa = await readQuoteAsset(rpc, kind, L);
      Object.assign(L, qa.fields);
      if (qa.problems.length) L.readProblems = [...(L.readProblems ?? []), ...qa.problems];
      // PORTAL #7 ONLY, and gated on the PAD's revision rather than on any field
      // of the launch: the splitter's #7 getters do not exist on #6's splitter,
      // so asking a #6 launch for them is a selector the real contract cannot
      // answer - the collapse `padTaxCeiling` refuses to make with MAX_TAX_BPS().
      const cn = await readConversion(rpc, L, rev);
      Object.assign(L, cn.fields);
      if (cn.problems.length) L.readProblems = [...(L.readProblems ?? []), ...cn.problems];
    }
    return L;
  };
  const launches = await mapReads(
    Array.from({length: count}, (_, j) => offset + j),
    concurrency, readOne
  );
  return {
    pad,
    kind,
    ok: true,
    // The degradation has to be visible on the result and not only on stderr:
    // `ok: true` over a page that was discarded is the same answer as a page
    // that was trusted, and the difference is one `eth_call` per launch.
    pageFellBack,
    tokenCount: n,
    nextIndex: offset + launches.length < n ? offset + launches.length : null,
    portalRevision: rev.revision,
    registry: rev.registry ?? null,
    registryKeeper: rev.forwarder ?? null,
    portalRevisionWhy: rev.why,
    launchWords: sh.words,
    // WHICH SOURCE HELD THE WIDTH UP, beside the width, for the same reason
    // `maxTaxBpsSource` sits beside the ceiling: "the Portal says 10" and "a
    // return was 10 words long" are different strengths of evidence.
    launchWordsSource: sh.widthSource,
    shapeWitnessed: sh.shape.witnessed,
    shapeSource: sh.shape.source,
    maxTaxBps: ceiling.maxTaxBps,
    maxTaxBpsSource: ceiling.source,
    launches,
  };
}

/**
 * WHO THE SPLITTER WILL ACTUALLY FUND, WHICH IS NOT NECESSARILY WHO THE TOKEN
 * NAMES.
 *
 * 🔴 TWO CONTRACTS HOLD A `rewardTracker` ON THE HOOKED LINE AND ONLY ONE OF
 * THEM DECIDES WHERE MONEY GOES. `readTokenParts` reads the TOKEN's, which is
 * the tracker that accounts every holder's share. But the dividend bucket of
 * every harvest is delivered by `ArgusV4HookedSplitter._fundTracker`, and that
 * reads the SPLITTER's own field - set once in `initialize`, inside a `try`
 * around `IArgusV4HookedTokenMin(token_).rewardTracker()`. A splitter
 * initialized before the token wired its rewards holds `address(0)` while the
 * token holds a real tracker, and `_weights` has a live reroute for exactly that
 * state: the dividend allocation folds into liquidity and the splitter emits
 * `DividendRerouted`.
 *
 * In that state a keeper reading only the token would crank `syncDeposit()` and
 * `distribute()` against a tracker nothing will ever fund, forever, and report
 * it `ok: true`. That is the creator-on-the-locker defect in a second costume:
 * the authoritative source for "who gets paid" is the contract that does the
 * paying, and it is not the one being read.
 *
 * SO BOTH ARE READ AND DISAGREEMENT IS REPORTED RATHER THAN RESOLVED. This
 * function does not pick a winner, because picking one silently is the whole
 * failure mode - an operator needs to know the two halves of a launch disagree
 * about who its holders are.
 *
 * Measured on `JOAN` at head 19,676,281, the first live launch in this system
 * with a funded tracker: both answer `0xb9df68b8…` and they agree.
 */
export async function readSplitterTracker(rpc, kind, launch) {
  const L = line(kind);
  if (!L.hasSplitterStage) return {fields: {}, problems: []};
  if (!launch.splitter) return {fields: {}, problems: []}; // already a refusal elsewhere
  const r = await rpc.call(launch.splitter, SEL.rewardTracker);
  const a = readAddr(r, "splitter.rewardTracker()");
  if (!a.ok) {
    return {
      fields: {splitterTracker: null, splitterTrackerUnreadable: a.why},
      problems: [
        `${launch.token}: ${a.why}, so WHICH tracker this launch's dividend share will be delivered to ` +
          `is UNKNOWN. The token's answer is not a substitute: the splitter funds its own field.`,
      ],
    };
  }
  const fields = {splitterTracker: a.value, splitterTrackerUnreadable: null};
  const fromToken = launch.tracker ?? null;
  if ((a.value ?? null) === fromToken) return {fields, problems: []};
  return {
    fields,
    problems: [
      `${launch.token}: the TOKEN names reward tracker ${fromToken ?? "address(0)"} and the SPLITTER will ` +
        `fund ${a.value ?? "address(0)"}. These are the same launch's two halves disagreeing about who its ` +
        `holders are paid through, and this keeper will not pick one. Cranking distribute() on the token's ` +
        `tracker pays out of an accumulator the splitter is not filling.`,
    ],
  };
}

/**
 * WHETHER THIS LAUNCH HAS REACHED ITS BOND MILESTONE, ASKED OF THE ONLY
 * CONTRACT THAT KNOWS.
 *
 * 🔴 IT IS NOT IN THE PORTAL'S STRUCT AND `bondedWord` CANNOT REACH IT. On the
 * v3 line `bonded` is word 4 of `launches` and one read gets it. On the ten-word
 * hooked revision the Portal records the milestone's PRICE (`tickBond`, word 9)
 * and nothing else:
 * whether the price ever got there is latched by `ArgusV4TaxHook`, because the
 * hook is the only contract in this system that runs on a trade. So this is a
 * SECOND read, to the per-launch hook at word 4 - one hook per launch, mined to
 * a salt inside `_deployParts`, holding its own `bonded`/`bondBound`/`bondTick`
 * (`ArgusV4HookedPortal.sol:937`, read rather than assumed).
 *
 * 🔴 AND `bonded()` IS READ WITH `bondBound()`, NEVER ALONE. The hook's own
 * source says why at `ArgusV4TaxHook.sol:471`: `bonded` is meaningless until
 * `bondBound`, and a pool whose range was never bound answers `false` to a
 * question it was never asked. Reporting that bare `false` as "has not bonded
 * yet" is a value that could not be obtained wearing the costume of one that
 * was - the same shape as `readTokenParts` collapsing a revert into `null`, and
 * the reason every field here carries its read's outcome.
 *
 * 🔴 GATED ON THE SHAPE, NOT ON THE LINE AND NOT ON A KIND STRING. All three
 * hooked revisions are one line and they do NOT agree about this: the milestone
 * arrived with the tenth word. The nine-word Portal's hook has no milestone -
 * measured, not inferred from the commit: `0x586824bF…`, the hook behind `JOAN`,
 * reverts on both selectors while answering `buyTaxBps()` with 100. Asking it
 * anyway would turn "this hook predates the feature" into "this launch has not
 * bonded". So the flag is read from the SHAPE the launch was decoded at, which
 * is the only thing here that knows which revision answered.
 *
 * A REPORT FIELD. Nothing decides on it, and it is named `hookBonded` rather
 * than `bonded` because the v3 line fills `bonded` from its own struct and this
 * file does not put two provenances under one name.
 */
export async function readHookBond(rpc, kind, launch) {
  // The revision this launch was actually decoded at. `launch.launchWords` is
  // set by {readLaunch} from the return it decoded, so this cannot drift from
  // the shape whose offsets produced `launch.hook`.
  const S = shape(kind, launch.launchWords);
  if (!S || !S.hasHookBond) return {fields: {}, problems: []};
  if (!launch.hook) return {fields: {}, problems: []}; // already a refusal elsewhere

  const [b, bb] = await Promise.all([
    rpc.call(launch.hook, SEL.bonded),
    rpc.call(launch.hook, SEL.bondBound),
  ]);
  const rb = readWord(b, "hook.bonded()");
  const rbb = readWord(bb, "hook.bondBound()");
  if (!rb.ok || !rbb.ok) {
    const why = (rb.ok ? rbb.why : rb.why);
    return {
      fields: {hookBonded: null, hookBondBound: null, hookBondUnreadable: why},
      problems: [
        `${launch.token}: ${why}, so whether this launch has reached its bond milestone is UNKNOWN. ` +
          `The Portal's tickBond is the milestone's PRICE and not an answer to this question.`,
      ],
    };
  }
  const bound = rbb.value === 1n;
  return {
    // `hookBonded` is `null` - not `false` - while the range is unbound, because
    // until then the hook has not been asked the question and `false` is its
    // storage default rather than its answer.
    fields: {hookBonded: bound ? rb.value === 1n : null, hookBondBound: bound, hookBondUnreadable: null},
    problems: [],
  };
}

/**
 * WHAT A PORTAL #6 LAUNCH'S QUOTE AMOUNTS ARE DENOMINATED IN, READ OFF THE QUOTE.
 *
 * 🔴 SIX WAS A FACT ABOUT `0x3600`, NOT ABOUT QUOTES. Every quote amount this
 * keeper scales - the `collect()` leg, the splitter's quote leg, the parked
 * creator share, a tracker's payout - was multiplied by 1e12 on the belief that
 * the quote is USDC, which every Portal before #6 guaranteed in its
 * constructor. Portal #6 lets a launch name any approved quote, and an
 * 18-decimal one read at six is a 1e12 overstatement that decodes cleanly and
 * prints as a number.
 *
 * GATED ON THE SHAPE, like {readHookBond}: only a revision that records its
 * quote has one to ask, and every other shape's quote is `lines.mjs`
 * {FIXED_QUOTE} without a call. So Portals #1 to #5 are read exactly as before.
 *
 * `decimals()` IS THE LOAD-BEARING READ. A failure is carried as
 * `quoteDecimalsUnreadable`, and every consumer refuses on it through
 * `quoteOf`. Above 18 is refused too: `toNative18` cannot scale it, and Portal
 * #6 refuses such a quote at approval and at every launch. `symbol()` is a
 * LABEL, recorded the way the token's own is.
 */
export async function readQuoteAsset(rpc, kind, launch) {
  const S = shape(kind, launch.launchWords);
  if (!S || S.quoteAssetWord === null) return {fields: {}, problems: []};
  if (!launch.quoteAsset) return {fields: {}, problems: []}; // already a refusal in `decodeBounds`
  const q = launch.quoteAsset;
  const [dec, sym] = await Promise.all([rpc.call(q, SEL.decimals), rpc.call(q, SEL.symbol)]);
  const fields = {quoteSource: `the launch's own quoteAsset (word ${S.quoteAssetWord})`};
  const problems = [];

  const d = readWord(dec, `quote ${q} decimals()`);
  const unreadable = !d.ok
    ? d.why
    : d.value > 18n
      ? `quote ${q} decimals() answered ${d.value}, above the 18 this keeper can scale`
      : null;
  fields.quoteDecimals = unreadable ? null : Number(d.value);
  fields.quoteDecimalsUnreadable = unreadable;
  if (unreadable) {
    problems.push(
      `${launch.token}: ${unreadable}, so no quote amount on this launch can be scaled and its collect ` +
        `and splitter cranks are refused`
    );
  }

  if (!sym.ok) {
    fields.quoteSymbol = null;
    fields.quoteSymbolUnreadable = `quote ${q} symbol() reverted: ${sym.err}`;
  } else {
    const s = decodeString(sym.ret);
    fields.quoteSymbol = s;
    fields.quoteSymbolUnreadable = s === null ? `quote ${q} symbol() returned bytes that do not decode as a string` : null;
  }
  if (fields.quoteSymbolUnreadable) {
    problems.push(`${launch.token}: ${fields.quoteSymbolUnreadable}; the quote is labelled by its address`);
  }
  return {fields, problems};
}

/**
 * WHAT A PORTAL #7 LAUNCH CONVERTS, THROUGH WHAT, FOR WHOM, AND HOW LONG IT HAS
 * WAITED - READ OFF THE SPLITTER, WHICH IS THE CONTRACT THAT DOES IT.
 *
 * 🔴 WORD 10 IS THE PAIRING, NOT THE PAYOUT, AND THIS IS WHERE THE DIFFERENCE
 * ENTERS THE KEEPER. The record cannot answer "what will this launch pay its
 * treasury, its creator and its holders in" - on a converting launch that is
 * USDC while word 10 says ARGUS, and nothing in the Portal's struct or in
 * `TokenCreated` says so. The splitter says so: `converts()` is the flag it
 * froze at `initialize`, and `trackerPayoutAsset()` is the asset it will fund
 * the tracker with. Both are read here, once, and every plan downstream keys on
 * `payoutAsset` rather than on the quote.
 *
 * 🔴 AND THE FROZEN ROUTE IS KEPT AS RAW WORDS AS WELL AS DECODED FIELDS. The
 * converter's depth read takes the whole `QuoteRoute` struct back as an
 * argument, and the safest possible encoding of it is the one the splitter just
 * handed us: `route()` returns a STATIC tuple, whose return encoding is
 * byte-identical to its argument encoding, so `quoteDepth` is called with the
 * eight words verbatim rather than with eight fields re-encoded by hand. A
 * re-encoding is a second implementation of a layout, and this file's whole
 * thesis is that a second implementation of a layout is a defect waiting for a
 * struct change.
 *
 * Everything here is REFUSED rather than defaulted: a converting launch whose
 * keeper, route, cap or clock could not be read is a launch this keeper will not
 * plan a conversion for, and it says which read failed.
 */
export async function readConversion(rpc, launch, rev) {
  if (!rev || rev.revision !== 7) return {fields: {}, problems: []};
  const fields = {portalRevision: 7, registry: rev.registry};
  const problems = [];
  const s = launch.splitter ?? null;
  // A #7 launch with no splitter is already a named refusal in
  // `planSplitterDistribute`; there is nothing here to add to it.
  if (!s) return {fields, problems};
  const bad = (why) => {
    fields.conversionUnreadable = why;
    problems.push(`${launch.token}: ${why}`);
    return {fields, problems};
  };

  const [cv, reg, tpa] = await Promise.all([
    rpc.call(s, SEL.converts),
    rpc.call(s, SEL.registry),
    rpc.call(s, SEL.trackerPayoutAsset),
  ]);
  const c = readWord(cv, "splitter.converts()");
  if (!c.ok) return bad(`${c.why}, so whether this launch pays in USDC or in its own quote is UNKNOWN`);
  const sr = readAddr(reg, "splitter.registry()");
  if (!sr.ok) return bad(sr.why);
  if ((sr.value ?? null) !== rev.registry) {
    return bad(
      `the Portal names route registry ${rev.registry} and its splitter names ${sr.value ?? "address(0)"}. ` +
        `Portal #7 binds the two at construction and at every pointer change, so a disagreement is a state ` +
        `this keeper cannot explain - and the registry is what says whether this launch converts at all`
    );
  }
  const pa = readAddr(tpa, "splitter.trackerPayoutAsset()");
  if (!pa.ok) return bad(pa.why);
  fields.trackerPayoutAsset = pa.value;

  if (c.value !== 1n) {
    fields.converts = false;
    fields.payoutAsset = launch.quoteAsset ?? null;
    fields.payoutSource =
      "the splitter's converts() is false: this launch's quote is USDC or keep-listed, and every named " +
      "recipient is paid in it, exactly as on Portal #6";
    return {fields, problems};
  }

  fields.converts = true;
  fields.payoutAsset = FIXED_QUOTE.asset;
  fields.payoutSource =
    "the splitter's converts() is true: the treasury, the creator and the holders are paid in USDC, " +
    "whatever the pool is paired against";

  const [kp, cap, clk, sa, tt, tc, td, rt, cw, cvt, tre] = await Promise.all([
    rpc.call(s, SEL.keeper),
    rpc.call(s, SEL.convertCapPpm),
    rpc.call(s, SEL.convertClock),
    rpc.call(s, SEL.staleAfter),
    rpc.call(s, SEL.toConvertTreasury),
    rpc.call(s, SEL.toConvertCreator),
    rpc.call(s, SEL.toConvertDividend),
    rpc.call(s, SEL.route),
    rpc.call(s, SEL.convertWindow),
    rpc.call(s, SEL.converter),
    rpc.call(s, SEL.treasury),
  ]);

  const keeper = readAddr(kp, "splitter.keeper()");
  if (!keeper.ok) return bad(keeper.why);
  if (keeper.value === null) {
    return bad(
      "this launch converts and its frozen keeper is address(0), which `_freeze` refuses (NoKeeper). " +
        "Nothing could ever call convert() on it"
    );
  }
  const converter = readAddr(cvt, "splitter.converter()");
  if (!converter.ok) return bad(converter.why);
  if (converter.value === null) return bad("splitter.converter() is address(0); nothing could sell the queue");
  const treasury = readAddr(tre, "splitter.treasury()");
  if (!treasury.ok) return bad(treasury.why);

  const clkW = readWord(clk, "splitter.convertClock()");
  if (!clkW.ok) return bad(clkW.why);
  const saW = readWord(sa, "splitter.STALE_AFTER()");
  if (!saW.ok) return bad(saW.why);
  const staleAfter = Number(saW.value);
  if (!Number.isFinite(staleAfter) || staleAfter === 0) {
    return bad(`splitter.STALE_AFTER() is ${saW.value}, which is not a delay this keeper can count against`);
  }

  const q = [];
  for (const [name, r] of [["toConvertTreasury", tt], ["toConvertCreator", tc], ["toConvertDividend", td]]) {
    const v = readWord(r, `splitter.${name}()`);
    if (!v.ok) return bad(v.why);
    q.push(v.value);
  }

  // 🔴 THE WATCH IS BUILT BEFORE THE BUDGET IS READ, AND SURVIVES IT FAILING.
  // What `watchConversion` needs is the queue, the clock and STALE_AFTER, and
  // none of those three is moving. The budget-shaped reads below - the tier cap,
  // the frozen route and the window's spend - are exactly the ones Portal #7's
  // security review is moving OFF the splitter and into `ArgusKeeperForwarder`.
  // Built the old way, a single `bad()` on any of them discarded this whole
  // record, so every converting launch would read as `conversionUnreadable` the
  // day that lands - and the stuck-launch warning, the one thing in this keeper
  // that is not merely latency, would go silent at precisely the moment the ABI
  // moved under it. A budget this keeper cannot read is a conversion it cannot
  // PLAN. It is not a queue it cannot SEE.
  fields.conversion = {
    splitter: s,
    // THE ONLY ADDRESS THAT CAN CONVERT THIS LAUNCH. Frozen at `initialize` and
    // readable nowhere else; the registry's current keeper is recorded beside it
    // so a report can say when the two have parted.
    keeper: keeper.value,
    registryKeeper: rev.forwarder ?? null,
    converter: converter.value,
    treasury: treasury.value,
    clock: Number(clkW.value),
    staleAfter,
    queue: {treasury: q[0], creator: q[1], dividend: q[2], total: q[0] + q[1] + q[2]},
  };
  if (keeper.value !== (rev.forwarder ?? null)) {
    problems.push(
      `${launch.token}: this launch froze keeper ${keeper.value} and its registry now names ` +
        `${rev.forwarder ?? "address(0)"}. The FROZEN one is the only address that can convert it; a key ` +
        `accepted by the other forwarder reaches nothing here.`
    );
  }
  // A budget-shaped read that fails leaves the launch WATCHED and unplannable,
  // named on both counts rather than dropped from the run.
  const cannotPlan = (why) => {
    fields.conversion.budgetUnreadable = why;
    problems.push(`${launch.token}: ${why}`);
    return {fields, problems};
  };

  const capW = readWord(cap, "splitter.convertCapPpm()");
  if (!capW.ok) return cannotPlan(capW.why);
  const capPpm = Number(capW.value);
  // A converting launch froze a tier cap that was non-zero (`TierDisabled`
  // otherwise) and the registry's own bound is 1,000,000 ppm - the unit's whole.
  if (!Number.isFinite(capPpm) || capPpm === 0 || capPpm > 1_000_000) {
    return cannotPlan(
      `splitter.convertCapPpm() is ${capW.value}, which is not a conversion cap: a converting launch froze ` +
        `a non-zero tier cap, and the registry's own ceiling is 1,000,000 ppm`
    );
  }
  // Each budget field lands the moment it is VALIDATED, not once all three are.
  // A later one failing must not retract an earlier one that was read correctly:
  // the route in particular is what groups this launch onto its route at all.
  fields.conversion.capPpm = capPpm;

  if (!rt.ok || rt.ret.length < 2 + 64 * 8) {
    return cannotPlan(
      `splitter.route() ${rt.ok ? `returned ${(rt.ret.length - 2) / 64} words, expected 8` : `reverted: ${rt.err}`}, ` +
        `so what this launch sells its queue on is UNKNOWN`
    );
  }
  const route = {
    venue: Number(word(rt.ret, 0)),
    quote: addrWord(rt.ret, 1),
    pool: addrWord(rt.ret, 2),
    usdc: addrWord(rt.ret, 3),
    fee: Number(word(rt.ret, 4)),
    tickSpacing: Number(asInt24(word(rt.ret, 5))),
    surchargeBps: Number(word(rt.ret, 6)),
    maxPerWindow: word(rt.ret, 7),
    // The eight words verbatim, for `quoteDepth((...))`. See this function's
    // header: the tuple is static, so this IS its argument encoding.
    words: rt.ret.slice(2),
  };
  if (route.venue === 0 || route.venue > 3) {
    return cannotPlan(`the frozen route's venue is ${route.venue}; a converting launch froze V2, V3 or V4 and never NONE`);
  }
  if (route.quote !== (launch.quoteAsset ?? null)) {
    return cannotPlan(
      `the frozen route sells ${route.quote}, and this launch's quote is ${launch.quoteAsset ?? "address(0)"}. ` +
        `The registry validates one against the other at every write, so a disagreement is a state this ` +
        `keeper cannot explain`
    );
  }
  if (route.maxPerWindow === 0n) {
    return cannotPlan("the frozen route's maxPerWindow is 0, which the registry refuses (RouteCeilingZero): nothing could convert");
  }
  if (route.surchargeBps > 1000) {
    return cannotPlan(`the frozen route's surchargeBps is ${route.surchargeBps}, above the registry's own 1000 ceiling`);
  }
  fields.conversion.route = route;

  if (!cw.ok || cw.ret.length < 2 + 64 * 3) {
    return cannotPlan(
      `splitter.convertWindow() ${cw.ok ? `returned ${(cw.ret.length - 2) / 64} words, expected 3` : `reverted: ${cw.err}`}, ` +
        `so how much of this window's budget is already spent is UNKNOWN`
    );
  }

  const [pt, pk] = await Promise.all([
    rpc.call(s, SEL.claimableUsdc6 + encAddr(treasury.value ?? ZERO)),
    rpc.call(s, SEL.claimableUsdc6 + encAddr(launch.splitterTracker ?? launch.tracker ?? ZERO)),
  ]);
  const parkedTreasury = readWord(pt, "splitter.claimableUsdc6(treasury)");
  const parkedTracker = readWord(pk, "splitter.claimableUsdc6(tracker)");

  // THE BUDGET-SHAPED HALF, merged onto the record the watch already holds. Read
  // the header above: these are the fields moving to `ArgusKeeperForwarder`, and
  // they are added here so that losing them costs a PLAN and never a WATCH.
  Object.assign(fields.conversion, {
    window: {
      openedAt: Number(word(cw.ret, 0)),
      ppmUsed: Number(word(cw.ret, 1)),
      quoteUsed: word(cw.ret, 2),
    },
    // USDC that was PUSHED and did not land. Not a plan of its own: it is paid
    // by anyone's `claim(account)`, and the report says so rather than silently
    // leaving two addresses' money out of every figure.
    parkedUsdc6: {
      treasury: parkedTreasury.ok ? parkedTreasury.value : null,
      tracker: parkedTracker.ok ? parkedTracker.value : null,
    },
  });
  return {fields, problems};
}

/**
 * The token's own view of its parts. Read from the token, never guessed.
 *
 * 🔴 EVERY FIELD HERE CARRIES ITS READ'S OUTCOME, NOT JUST ITS VALUE. Before the
 * audit that found it, this function collapsed a reverted or short read into
 * `null` for all five fields, so `rewardTracker()` failing and `rewardTracker()`
 * answering `address(0)` produced the identical row. `planDistribute` then
 * printed "this launch has no reward tracker (tracker == address(0))" for a
 * launch whose tracker it had simply failed to read - `ok: true`, no problem
 * recorded, exit 0 - and that sentence is a literal false statement about chain
 * state on the exact field this engagement's central finding rests on.
 *
 * So each read now produces either a value or a `why`, the `why` goes into
 * `readProblems`, and every consumer of a field must decide what to do about the
 * corresponding `*Unreadable`. A consumer that ignores it is a consumer that has
 * re-introduced the defect, which is why `planDistribute` and `planSync` refuse
 * rather than continuing.
 */
export async function readTokenParts(rpc, kind, token, {feePlanning = false} = {}) {
  const out = {readProblems: []};
  const fail = (why) => {
    out.readProblems.push(`${token}: ${why}`);
    return why;
  };

  const [sym, dec, sup] = await Promise.all([
    feePlanning ? undefined : rpc.call(token, SEL.symbol),
    feePlanning ? undefined : rpc.call(token, SEL.decimals),
    feePlanning ? undefined : rpc.call(token, SEL.totalSupply),
  ]);

  // `symbol()` is a string, not a word, so it gets its own two-step check: the
  // call must have answered AND the answer must have decoded. A symbol that will
  // not decode is a label problem and never a money problem, so it is recorded
  // and does not stop anything - but it is still not silently `null`.
  if (!feePlanning) {
    if (!sym.ok) {
      out.symbol = null;
      out.symbolUnreadable = fail(`symbol() reverted: ${sym.err}`);
    } else {
      const decoded = decodeString(sym.ret);
      out.symbol = decoded;
      out.symbolUnreadable = decoded === null ? fail("symbol() returned bytes that do not decode as a string") : null;
    }

    // These launch-token fields are general-report observations, not inputs to
    // fee amounts. Quote/payout decimals are separate mandatory fresh reads.
    const d = readWord(dec, "decimals()");
    out.decimals = d.ok ? Number(d.value) : null;
    out.decimalsUnreadable = d.ok ? null : fail(d.why);

    const t = readWord(sup, "totalSupply()");
    out.totalSupply = t.ok ? t.value : null;
    out.totalSupplyUnreadable = t.ok ? null : fail(t.why);
  }

  // BOTH v4 LINES TAKE THIS BRANCH, and it is a table lookup rather than
  // `kind === "v4"` so that saying so is a decision somebody recorded. The
  // hooked Portal clones the SAME `ArgusV4LaunchToken`, which clones the SAME
  // `ArgusV4RewardTracker` - checked against the compiled ABIs, not assumed - so
  // `rewardTracker()` and `rewardMode()` are its getters too. `lines.mjs` holds
  // the two selectors; if a fourth line ever disagrees, it disagrees there.
  if (line(kind).hasRewardMode) {
    const [rt, rm] = await Promise.all([
      rpc.call(token, SEL.rewardTracker),
      rpc.call(token, SEL.rewardMode),
    ]);
    const a = readAddr(rt, "rewardTracker()");
    out.tracker = a.ok ? a.value : null;
    out.trackerUnreadable = a.ok ? null : fail(a.why);

    const m = readWord(rm, "rewardMode()");
    out.rewardMode = m.ok ? Number(m.value) : null;
    out.rewardModeUnreadable = m.ok ? null : fail(m.why);
  } else {
    const dt = await rpc.call(token, SEL.dividendTracker);
    const a = readAddr(dt, "dividendTracker()");
    // The pad's struct is authoritative when it has one; the token is the
    // fallback for a launch made before the pad recorded it. They are read
    // separately and DISAGREEMENT IS REPORTED rather than resolved silently.
    out.tokenTracker = a.ok ? a.value : null;
    out.tokenTrackerUnreadable = a.ok ? null : fail(a.why);
  }
  return out;
}

/**
 * Discovery, end to end.
 *
 * 🔴 THE WALK REMEMBERS WHAT IT FINDS. It did not, and that was the severest of
 * the three silent-failure defects the audit found in this layer.
 *
 * The mechanism, stated exactly: `keeper.mjs` advances
 * `state.deployerHighWater[deployer]` to the deployer's current nonce after every
 * run, and `walkDeployer` starts from that mark next time. Nothing persisted the
 * PADS the walk found. So a pad discovered at nonce N was reported once, loudly,
 * with exit 1 - and on every subsequent run the walk started past it, found
 * nothing, and the keeper printed a clean report with zero problems and exit 0.
 * The pad was still live. The keeper had simply forgotten it.
 *
 * That inverts the file's own design. The header says the deployer is the root
 * of trust and `pads.json` is "a CACHE that saves a cold walk"; with the walk
 * amnesiac, the cache was the only thing holding the pad list up and the root of
 * trust contributed nothing after its first run.
 *
 * THE FIX IS BOTH HALVES, AND ONE WITHOUT THE OTHER IS WORSE THAN NEITHER:
 *
 *   1. Pads found by a walk are written to `state.discoveredPads` and RE-VERIFIED
 *      against chain state on every later run, exactly as a seeded pad is.
 *   2. A discovered pad that is not in the seed file is REPORTED EVERY RUN, not
 *      only on the run that found it. It is a live pad this repository's own seed
 *      does not name; that stays true, and stays a problem, until somebody edits
 *      `pads.json`. A one-shot notice is a notice that will be missed by whoever
 *      reads the report on any day but one.
 *
 * @param {object} rpc
 * @param {{pads: string[], deployers: string[]}} seed
 * @param {{deployerHighWater?: Record<string, number>, discoveredPads?: Record<string, object>}} [state]
 * @returns {{pads, padLaunches, walks, problems, discoveredPads}} `discoveredPads`
 *          is the NEXT value of that state field. This function does no IO;
 *          `keeper.mjs` owns writing it.
 */
// Bound concurrent launch readers while retaining the transport's shared pacer.
// Settle the current group before raising: no detached reads survive a failed pass.
export async function mapReads(items, concurrency, read) {
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 16) throw new Error("Invalid read concurrency");
  const out = [];
  for (let i = 0; i < items.length; i += concurrency) {
    const results = await Promise.allSettled(items.slice(i, i + concurrency).map(read));
    const failure = results.find(r => r.status === "rejected");
    if (failure) throw failure.reason;
    out.push(...results.map(r => r.value));
  }
  return out;
}

export async function readAllPadLaunches(rpc, pad, kind, {onPage, readPage = readPadLaunches, fromIndex = 0, registryOnly = false, pageSize = 500, feePlanning = false} = {}) {
  if (!Number.isSafeInteger(fromIndex) || fromIndex < 0) throw new Error("Invalid launch cursor");
  if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 500) throw new Error("Invalid discovery page size");
  let offset = fromIndex, first;
  const launches = [];
  for (;;) {
    const page = await readPage(rpc, pad, kind, {limit:pageSize, offset, registryOnly, feePlanning});
    // A shrinking registry invalidates its append cursor; re-read it whole.
    if (!first && page.ok && offset > page.tokenCount) { offset = 0; continue; }
    if (!page.ok) { if (onPage) await onPage(page); return {...page, launches}; }
    first ??= page;
    if (page.tokenCount !== first.tokenCount) return {...page, ok:false, why:"Token count changed inside pinned discovery", launches};
    if (onPage) await onPage(page);
    launches.push(...page.launches);
    if (page.nextIndex === null || page.nextIndex === undefined) return {...first, launches, nextIndex:null};
    if (!Number.isSafeInteger(page.nextIndex) || page.nextIndex <= offset) throw new Error("Launch pagination made no progress");
    offset = page.nextIndex;
  }
}

export async function discover(rpc, seed, state = {}, {onPad, incremental = false, pageSize = 500, feePlanning = false} = {}) {
  const early = new Map();
  const pageOptions = pad => ({onPage:onPad, pageSize, feePlanning, registryOnly:incremental, fromIndex:incremental ? (state.launchHighWater?.[pad.toLowerCase()] ?? 0) : 0});
  const observe = async row => {
    const key = row.address.toLowerCase();
    if (onPad && !early.has(key)) early.set(key, await readAllPadLaunches(rpc,row.address,row.kind,pageOptions(row.address)));
  };
  const seenPads = new Map();
  const problems = [];
  const seedSet = new Set((seed.pads ?? []).map((p) => p.toLowerCase()));

  for (const p of seed.pads ?? []) {
    // 🔴 A SEED ENTRY THAT IS NOT AN ADDRESS IS A PROBLEM, NEVER A PLACEHOLDER.
    // A pad that does not exist yet belongs under `awaiting`, which is printed
    // and verified against nothing. The temptation is to let `pads` carry a
    // marker too and skip anything that does not parse - and that rule makes a
    // TYPO'D pad address indistinguishable from a deliberate placeholder, so a
    // live pad silently leaves the keeper's world. It is reported, and the run
    // is incomplete, which is what every other unreadable thing here does.
    if (typeof p !== "string" || !ADDRESS.test(p)) {
      problems.push(
        `the seed's \`pads\` list carries ${JSON.stringify(p)}, which is not a 20-byte address. This is NOT ` +
          `read as a placeholder and NOT skipped quietly: a mistyped pad address that vanished into a ` +
          `placeholder rule is a live pad nobody would ever look at again. A pad that is not deployed yet ` +
          `belongs under \`awaiting\` in tools/keeper/pads.json.`
      );
      continue;
    }
    const row = await verifySeedPad(rpc, p);
    if (!row.ok) {
      problems.push(`seeded pad ${p} is not a pad right now: ${row.why}`);
      continue;
    }
    seenPads.set(row.address.toLowerCase(), row);
    await observe(row);
  }

  // --- pads remembered from earlier runs ------------------------------------
  // Verified against chain state exactly as a seeded pad is, because "the pad I
  // remembered is not a pad any more" and "there is nothing to do" are opposite
  // facts. A remembered pad that has gone is a PROBLEM and is kept in the
  // carried-forward set, so the next run re-checks it rather than forgetting it
  // a second time.
  const remembered = {...(state.discoveredPads ?? {})};
  for (const [key, rec] of Object.entries(remembered)) {
    if (seenPads.has(key)) continue;
    const row = await verifySeedPad(rpc, rec.address ?? key);
    if (!row.ok) {
      problems.push(
        `pad ${rec.address ?? key}, discovered on an earlier run by ${rec.source ?? "a deployer walk"}, ` +
          `does not verify now: ${row.why}`
      );
      continue;
    }
    seenPads.set(key, {...row, ...rec, address: row.address, source: rec.source, remembered: true});
    await observe(row);
  }

  const walks = [];
  for (const d of seed.deployers ?? []) {
    const from = state.deployerHighWater?.[d.toLowerCase()] ?? 0;
    const walk = await walkDeployer(rpc, d, {fromNonce: from});
    walks.push(walk);
    for (const u of walk.unreadable) {
      problems.push(
        `deployer ${d} nonce ${u.nonce} (${u.address}) could NOT be probed: ${u.why}. ` +
          `The walk is incomplete, so "no new pads" is not a measurement this run.`
      );
    }
    for (const pad of walk.pads) {
      const key = pad.address.toLowerCase();
      if (seedSet.has(key)) {
        // Already seeded. Keep the seed row but record that the walk agrees.
        if (seenPads.has(key)) seenPads.get(key).alsoFoundBy = pad.source;
      } else {
        seenPads.set(key, {...pad, remembered: false});
      }
    }
  }

  // --- the carried-forward set, and the standing problem it raises ----------
  // Built from what is on the board NOW rather than from the walk alone, so a
  // pad remembered from three runs ago survives a run in which the walk found
  // nothing new. This is the field whose absence was the defect.
  const discoveredPads = {};
  for (const [key, pad] of seenPads) {
    if (seedSet.has(key)) continue;
    discoveredPads[key] = {
      address: pad.address,
      kind: pad.kind,
      brand: pad.brand,
      source: pad.source,
      firstSeenBy: remembered[key]?.firstSeenBy ?? pad.source,
    };
    problems.push(
      `pad ${pad.address} (${pad.kind}, ${pad.brand}) is LIVE and is NOT in the seed list - ` +
        `found by ${discoveredPads[key].firstSeenBy}. Add it to tools/keeper/pads.json and to ` +
        `DEPLOYED.md; until then this line repeats on EVERY run, by design.`
    );
  }
  // A remembered pad that failed verification above is still carried, so the
  // next run re-checks it instead of dropping it silently.
  for (const [key, rec] of Object.entries(remembered)) {
    if (!discoveredPads[key] && !seedSet.has(key)) discoveredPads[key] = rec;
  }

  const pads = [...seenPads.values()];
  const withLaunches = [];
  for (const pad of pads) {
    const r = early.get(pad.address.toLowerCase()) ?? await readAllPadLaunches(rpc, pad.address, pad.kind, pageOptions(pad.address));
    withLaunches.push(r);
    if (!r.ok) problems.push(`pad ${pad.address}: ${r.why ?? "launch reads unavailable"}`);
    // Reads that did not answer, surfaced here rather than left on the row for a
    // consumer to notice. See {readTokenParts}.
    for (const L of r.launches ?? []) {
      if (!L.ok) problems.push(`pad ${pad.address} launch ${L.index}: ${L.why ?? "unavailable"}`);
      for (const rp of L.readProblems ?? []) problems.push(`pad ${pad.address}: ${rp}`);
    }
  }

  // Only appended launches are skipped in incremental discovery. The planner
  // still refreshes every launch; failures and partial reads must be revisited.
  const launchHighWater = {...(incremental ? state.launchHighWater : {})};
  for (const p of withLaunches) {
    if (!p.ok) continue;
    const failed = p.launches.filter(l => !l.ok || l.readProblems?.length);
    launchHighWater[p.pad.toLowerCase()] = failed.length ? Math.min(...failed.map(l => l.index)) : p.tokenCount;
  }
  return {pads, padLaunches: withLaunches, walks, problems, discoveredPads, launchHighWater, awaiting: awaitingOf(seed, problems)};
}

/**
 * PADS THAT DO NOT EXIST YET: PRINTED EVERY RUN, VERIFIED AGAINST NOTHING, AND
 * NOT A PROBLEM.
 *
 * 🔴 WHY THIS IS NOT JUST AN ENTRY IN `pads`. A placeholder in `pads` reaches
 * {verifySeedPad}, which reports "the pad I was told about is not a pad" and
 * exits 1 - correctly, for an address that should exist. For a contract that is
 * BUILT AND NOT DEPLOYED that would mean an hourly keeper exiting non-zero
 * forever, and an exit code that is always 1 is an exit code that has stopped
 * saying anything. So the placeholder lives in its own list, where nothing is
 * verified and nothing is cranked, and the report prints it every run.
 *
 * 🔴 AND THE OTHER DIRECTION IS THE ONE THAT COULD HIDE A PAD. An `awaiting`
 * entry whose address has been FILLED IN is a live pad sitting in the one list
 * this keeper never looks at, so that is a problem with the remedy in it. The
 * deployer walk would also find it - which is the backstop, not the plan.
 */
function awaitingOf(seed, problems) {
  const out = [];
  for (const a of seed.awaiting ?? []) {
    const address = typeof a === "string" ? a : (a?.address ?? null);
    const name = typeof a === "string" ? null : (a?.name ?? null);
    const why = typeof a === "string" ? null : (a?.why ?? null);
    if (typeof address === "string" && ADDRESS.test(address)) {
      problems.push(
        `the seed's \`awaiting\` entry ${name ?? address} now carries a REAL address (${address}), and ` +
          `nothing under \`awaiting\` is verified, discovered or cranked. Move it into \`pads\` with its ` +
          `provenance so it is checked against chain state on every run.`
      );
    }
    out.push({name, address, why, verified: false});
  }
  return out;
}

/** Targeted, freshly authenticated discovery for read-only job revalidation.
 * Hints select a registry entry, never a target contract or economic value.
 * Seeded Portals retain their normal trust root; remembered Portals must prove
 * their CREATE address against a currently configured deployer.
 */
export async function discoverTarget(
  rpc,
  seed,
  target,
  { verify = verifySeedPad, read = readPadLaunches, feePlanning = false } = {},
) {
  const { pad, token, index, source } = target ?? {};
  if (
    !ADDRESS.test(pad ?? "") ||
    !ADDRESS.test(token ?? "") ||
    !Number.isSafeInteger(index) ||
    index < 0
  ) {
    throw new Error(
      "Target requires a Portal, token and authenticated registry index",
    );
  }
  const seeded = (seed.pads ?? []).some(
    (p) => typeof p === "string" && p.toLowerCase() === pad.toLowerCase(),
  );
  if (!seeded) {
    const proof = /^deployer (0x[0-9a-fA-F]{40}) nonce ([0-9]+)$/.exec(
      source ?? "",
    );
    if (
      !proof ||
      !(seed.deployers ?? []).some(
        (d) => d.toLowerCase() === proof[1].toLowerCase(),
      )
    )
      throw new Error("Target Portal has no configured provenance");
    const nonce = Number(proof[2]);
    if (
      !Number.isSafeInteger(nonce) ||
      contractAddress(proof[1], nonce).toLowerCase() !== pad.toLowerCase() ||
      nonce >= (await rpc.nonce(proof[1]))
    )
      throw new Error("Target Portal CREATE provenance mismatch");
  }
  const portal = await verify(rpc, pad);
  if (!portal.ok) throw new Error("Target Portal cannot be authenticated");
  const page = await read(rpc, pad, portal.kind, { offset: index, limit: 1, ...(feePlanning ? {feePlanning:true} : {}) });
  const launch = page.launches?.[0];
  if (
    !page.ok ||
    page.launches.length !== 1 ||
    !launch?.ok ||
    launch.index !== index ||
    !ADDRESS.test(launch.creator ?? "") ||
    launch.creator === ZERO ||
    !ADDRESS.test(launch.token ?? "") ||
    launch.token.toLowerCase() !== token.toLowerCase()
  )
    throw new Error("Target registry membership mismatch or unreadable launch");
  return {
    pads: [portal],
    padLaunches: [page],
    walks: [],
    discoveredPads: {},
    awaiting: [],
    problems: [...(launch.readProblems ?? [])],
    scope: "target-only",
  };
}
