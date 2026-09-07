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
import {LINES, line} from "./lines.mjs";

/**
 * How many words each line's `launches(address)` getter returns.
 *
 * DERIVED FROM `lines.mjs` RATHER THAN DECLARED HERE. These two constants used
 * to be the whole of what this keeper knew about the difference between the
 * lines, written as object literals - so adding a third line looked like editing
 * them and nothing else, while nine `kind === "v4"` comparisons in other modules
 * quietly routed the new line onto the V3 path. `lines.mjs` states that defect
 * in full. They stay exported because a word count is the thing a reader of
 * {readLaunch} wants named at the top of the file.
 */
export const LAUNCH_WORDS = Object.freeze(
  Object.fromEntries(Object.values(LINES).map((l) => [l.kind, l.launchWords]))
);

/** Where the locker sits in each line's `launches` tuple. */
export const LOCKER_WORD = Object.freeze(
  Object.fromEntries(Object.values(LINES).map((l) => [l.kind, l.lockerWord]))
);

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
 * address that is not a contract. {readLaunch} therefore re-checks the returned
 * WORD COUNT against the kind and refuses a mismatch rather than indexing into
 * it, so a wrong verdict here fails loudly one call later.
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
 * So the second test alone answers `v4hooked` for the ten-word pad, and every
 * launch on it is then REFUSED by {readLaunch}'s width guard. That refusal is
 * the guard doing its job and it reaches an operator - `keeper.mjs` turns each
 * one into `launch N on pad P: launches() returned 10 words; a v4hooked pad must
 * return 9` and exits 1 - but a keeper that refuses every token on the newest
 * line is a keeper that cannot crank it.
 *
 * WHY A DECLARED CONSTANT RATHER THAN THE RETURN'S OWN WIDTH. Because deriving
 * the kind from the width is the read this file refuses everywhere else: `v3`
 * ALSO returns ten words and means something different at every offset (`locker`
 * at 8, a `bool bonded` at 4), so width is not an identity. The Portal publishes
 * `LAUNCH_STRUCT_WORDS()` to be asked BEFORE anything is decoded, and the older
 * hooked Portals revert on it, which makes this test two-sided like the others:
 *
 *   answers `LINES.v4bond.launchWords`  -> v4bond
 *   reverts                             -> v4hooked
 *   answers anything else               -> a hooked line with no row here
 *
 * THE NUMBER IS THE LINE TABLE'S, NOT A LITERAL. A second typed `10` here is a
 * second place the struct width lives, and the two would drift the day the
 * struct grows an eleventh word - which is how this exact family of bug has
 * arrived four times in this repository. `LINES.v4bond.launchWords` is the same
 * constant {readLaunch} guards against and the suite pins to the compiled ABI.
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
      // The struct width the Portal DECLARES, not the one a return happened to
      // have. A short answer is not an answer, for the reason `readWord` gives.
      if (lsw.ok && lsw.ret.length >= 66) {
        const declared = Number(word(lsw.ret, 0));
        if (declared !== LINES.v4bond.launchWords) {
          return {
            kind: "not-a-pad",
            why:
              `is hooked and declares LAUNCH_STRUCT_WORDS() = ${declared}, and this keeper has a struct ` +
              `layout for ${LINES.v4bond.launchWords}-word hooked launches (v4bond) and for the nine-word ` +
              `Portals that revert on that selector (v4hooked). A hooked line of a third width is one ` +
              `nobody has written a row for, and decoding it at either line's offsets would be a guess.`,
            poolManager,
            splitterImpl,
            launchStructWords: declared,
          };
        }
        return {
          kind: "v4bond",
          why: `poolManager() and splitterImpl() answer, lockerTreasuryBps() does not, and LAUNCH_STRUCT_WORDS() is ${declared}`,
          poolManager,
          splitterImpl,
          launchStructWords: declared,
        };
      }
      return {
        kind: "v4hooked",
        why:
          "poolManager() and splitterImpl() answer, lockerTreasuryBps() does not, and " +
          "LAUNCH_STRUCT_WORDS() does not answer - the nine-word hooked Portal",
        poolManager,
        splitterImpl,
        launchStructWords: null,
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
  return {deployer, nonce, scannedFrom: fromNonce, pads, unreadable};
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
 * 🔴 FOUR LINES NOW, AND THE OFFSETS COME FROM `lines.mjs` RATHER THAN FROM AN
 * `if/else` ON THE KIND. The hooked struct is NINE words -
 * `(creator, tickStart, tokenIsToken0, locker, hook, splitter, buyTaxBps,
 * sellTaxBps, positionId)` - which shares the locker's offset with the hookless
 * five-word struct and puts `positionId` at 8 instead of 4. Under the old
 * two-branch shape the hooked line fell into the `else`, matched neither width,
 * and every token on it was refused. Under a branch that had been "fixed" by
 * widening the `else` it would have read `positionId` out of `sellTaxBps`.
 *
 * AND THE FOURTH LINE IS THE HOOKED STRUCT PLUS AN APPENDED `tickBond`, TEN
 * WORDS. It is the case this guard handles WELL and it is worth saying which
 * way: because the new word is appended, the nine-word reader would not shift a
 * field - it would refuse, right here, on the width. That is the correct
 * outcome for a struct nobody had described yet, and it is also why the ten-word
 * pad read nothing at all until `v4bond` existed. The refusal is not silent:
 * `keeper.mjs` pushes each one into `problems` and exits 1.
 *
 * THE COLLISION THAT WOULD BE SILENT IS `v3` AGAINST `v4bond`, which are BOTH
 * ten words and share not one field meaning. Nothing in either return separates
 * them; `padKind` does it, first on `poolManager()` and then on the width the
 * Portal DECLARES.
 *
 * The width was EIGHT words for about an hour on 2026-09-07, before the tax
 * split into a buy leg and a sell leg. That is why the number lives in a table
 * the test suite pins against the compiled ABI, offset by offset and by NAME,
 * rather than in the branch below.
 */
export async function readLaunch(rpc, pad, kind, token) {
  const L = line(kind);
  const r = await rpc.call(pad, SEL.launches + encAddr(token));
  if (!r.ok) return {token, ok: false, why: `launches() reverted: ${r.err}`};
  const words = (r.ret.length - 2) / 64;
  if (words !== LAUNCH_WORDS[kind]) {
    return {
      token,
      ok: false,
      why: `launches() returned ${words} words; a ${kind} pad must return ${LAUNCH_WORDS[kind]}`,
    };
  }
  const at = (i) => (addrWord(r.ret, i) === ZERO ? null : addrWord(r.ret, i));
  const out = {token, ok: true, kind, creator: addrWord(r.ret, 0), locker: at(L.lockerWord)};
  out.positionId = word(r.ret, L.positionIdWord);
  if (L.tokenIsToken0Word !== null) out.tokenIsToken0 = word(r.ret, L.tokenIsToken0Word) === 1n;
  if (L.bondedWord !== null) out.bonded = word(r.ret, L.bondedWord) === 1n;
  if (L.poolWord !== null) out.pool = at(L.poolWord);
  if (L.processorWord !== null) out.processor = at(L.processorWord);
  if (L.trackerWord !== null) out.tracker = at(L.trackerWord);
  // Hooked only. The hook is the pool key's fifth field on this line, so the
  // launch cannot be located in the PoolManager without it; the splitter is
  // where the creator, the parked payouts and the second crank stage live.
  if (L.hookWord !== null) out.hook = at(L.hookWord);
  if (L.splitterWord !== null) out.splitter = at(L.splitterWord);
  if (L.buyTaxWord !== null) out.buyTaxBps = Number(word(r.ret, L.buyTaxWord));
  if (L.sellTaxWord !== null) out.sellTaxBps = Number(word(r.ret, L.sellTaxWord));
  return out;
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
export async function readPadLaunches(rpc, pad, kind, {limit = 500} = {}) {
  const tc = await rpc.call(pad, SEL.tokenCount);
  if (!tc.ok) return {pad, kind, ok: false, why: `tokenCount() reverted: ${tc.err}`, launches: []};
  const n = Number(word(tc.ret, 0));
  const launches = [];
  for (let i = 0; i < Math.min(n, limit); i++) {
    const g = await rpc.call(pad, SEL.getTokens + encUint(i) + encUint(1));
    if (!g.ok || g.ret.length < 2 + 64 * 3) {
      launches.push({index: i, ok: false, why: "getTokens() did not return a one-element page"});
      continue;
    }
    const token = addrWord(g.ret, 2);
    const L = await readLaunch(rpc, pad, kind, token);
    L.index = i;
    L.pad = pad;
    if (L.ok) {
      Object.assign(L, await readTokenParts(rpc, kind, token));
      const st = await readSplitterTracker(rpc, kind, L);
      Object.assign(L, st.fields);
      if (st.problems.length) L.readProblems = [...(L.readProblems ?? []), ...st.problems];
      const hb = await readHookBond(rpc, kind, L);
      Object.assign(L, hb.fields);
      if (hb.problems.length) L.readProblems = [...(L.readProblems ?? []), ...hb.problems];
    }
    launches.push(L);
  }
  return {pad, kind, ok: true, tokenCount: n, launches};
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
 * v3 line `bonded` is word 4 of `launches` and one read gets it. On `v4bond` the
 * Portal records the milestone's PRICE (`tickBond`, word 9) and nothing else:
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
 * GATED ON THE LINE TABLE, NOT ON `kind === "v4bond"`. The nine-word hooked line
 * has a hook too and that hook has NO milestone - measured, not inferred from
 * the commit: `0x586824bF…`, the hook behind `JOAN`, reverts on both selectors
 * while answering `buyTaxBps()` with 100. Asking it anyway would turn "this hook
 * predates the feature" into "this launch has not bonded".
 *
 * A REPORT FIELD. Nothing decides on it, and it is named `hookBonded` rather
 * than `bonded` because the v3 line fills `bonded` from its own struct and this
 * file does not put two provenances under one name.
 */
export async function readHookBond(rpc, kind, launch) {
  const L = line(kind);
  if (!L.hasHookBond) return {fields: {}, problems: []};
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
export async function readTokenParts(rpc, kind, token) {
  const out = {readProblems: []};
  const fail = (why) => {
    out.readProblems.push(`${token}: ${why}`);
    return why;
  };

  const [sym, dec, sup] = await Promise.all([
    rpc.call(token, SEL.symbol),
    rpc.call(token, SEL.decimals),
    rpc.call(token, SEL.totalSupply),
  ]);

  // `symbol()` is a string, not a word, so it gets its own two-step check: the
  // call must have answered AND the answer must have decoded. A symbol that will
  // not decode is a label problem and never a money problem, so it is recorded
  // and does not stop anything - but it is still not silently `null`.
  if (!sym.ok) {
    out.symbol = null;
    out.symbolUnreadable = fail(`symbol() reverted: ${sym.err}`);
  } else {
    const decoded = decodeString(sym.ret);
    out.symbol = decoded;
    out.symbolUnreadable = decoded === null ? fail("symbol() returned bytes that do not decode as a string") : null;
  }

  const d = readWord(dec, "decimals()");
  out.decimals = d.ok ? Number(d.value) : null;
  out.decimalsUnreadable = d.ok ? null : fail(d.why);

  const t = readWord(sup, "totalSupply()");
  out.totalSupply = t.ok ? t.value : null;
  out.totalSupplyUnreadable = t.ok ? null : fail(t.why);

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
export async function discover(rpc, seed, state = {}) {
  const seenPads = new Map();
  const problems = [];
  const seedSet = new Set((seed.pads ?? []).map((p) => p.toLowerCase()));

  for (const p of seed.pads ?? []) {
    const row = await verifySeedPad(rpc, p);
    if (!row.ok) {
      problems.push(`seeded pad ${p} is not a pad right now: ${row.why}`);
      continue;
    }
    seenPads.set(row.address.toLowerCase(), row);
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
    const r = await readPadLaunches(rpc, pad.address, pad.kind);
    withLaunches.push(r);
    // Reads that did not answer, surfaced here rather than left on the row for a
    // consumer to notice. See {readTokenParts}.
    for (const L of r.launches ?? []) {
      for (const rp of L.readProblems ?? []) problems.push(`pad ${pad.address}: ${rp}`);
    }
  }

  return {pads, padLaunches: withLaunches, walks, problems, discoveredPads};
}
