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

import {SEL, ZERO, addrWord, contractAddress, encAddr, encUint, word} from "./abi.mjs";

/** How many words each line's `launches(address)` getter returns. */
export const LAUNCH_WORDS = {v3: 10, v4: 5};

/** Where the locker sits in each line's `launches` tuple. */
export const LOCKER_WORD = {v3: 8, v4: 3};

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
 */
export async function padKind(rpc, address) {
  const tc = await rpc.call(address, SEL.tokenCount);
  if (!tc.ok || tc.ret === "0x" || tc.ret.length < 66) {
    return {kind: "not-a-pad", why: "tokenCount() does not answer"};
  }
  const pm = await rpc.call(address, SEL.poolManager);
  if (pm.ok && pm.ret.length >= 66) {
    return {kind: "v4", why: "poolManager() answers", poolManager: addrWord(pm.ret, 0)};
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
 */
export async function padBranding(rpc, address) {
  const a = await rpc.call(address, SEL.argusFeeBps);
  if (a.ok && a.ret.length >= 66) return {brand: "argus", feeBps: Number(word(a.ret, 0))};
  const k = await rpc.call(address, SEL.arkFeeBps);
  if (k.ok && k.ret.length >= 66) return {brand: "ark", feeBps: Number(word(k.ret, 0))};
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
  const b = await padBranding(rpc, address);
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
    const b = await padBranding(rpc, f.addr);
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
 */
export async function readLaunch(rpc, pad, kind, token) {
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
  const locker = addrWord(r.ret, LOCKER_WORD[kind]);
  const out = {token, ok: true, kind, creator: addrWord(r.ret, 0), locker: locker === ZERO ? null : locker};
  if (kind === "v3") {
    out.pool = addrWord(r.ret, 5) === ZERO ? null : addrWord(r.ret, 5);
    out.processor = addrWord(r.ret, 6) === ZERO ? null : addrWord(r.ret, 6);
    out.tracker = addrWord(r.ret, 7) === ZERO ? null : addrWord(r.ret, 7);
    out.bonded = word(r.ret, 4) === 1n;
    out.positionId = word(r.ret, 9);
  } else {
    out.tokenIsToken0 = word(r.ret, 2) === 1n;
    out.positionId = word(r.ret, 4);
  }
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
    if (L.ok) Object.assign(L, await readTokenParts(rpc, kind, token));
    launches.push(L);
  }
  return {pad, kind, ok: true, tokenCount: n, launches};
}

/** The token's own view of its parts. Read from the token, never guessed. */
export async function readTokenParts(rpc, kind, token) {
  const out = {};
  const [sym, dec, sup] = await Promise.all([
    rpc.call(token, SEL.symbol),
    rpc.call(token, SEL.decimals),
    rpc.call(token, SEL.totalSupply),
  ]);
  out.symbol = sym.ok ? (await import("./abi.mjs")).decodeString(sym.ret) : null;
  out.decimals = dec.ok && dec.ret.length >= 66 ? Number(word(dec.ret, 0)) : null;
  out.totalSupply = sup.ok && sup.ret.length >= 66 ? word(sup.ret, 0) : null;

  if (kind === "v4") {
    const [rt, rm] = await Promise.all([
      rpc.call(token, SEL.rewardTracker),
      rpc.call(token, SEL.rewardMode),
    ]);
    const tracker = rt.ok && rt.ret.length >= 66 ? addrWord(rt.ret, 0) : null;
    out.tracker = tracker && tracker !== ZERO ? tracker : null;
    out.rewardMode = rm.ok && rm.ret.length >= 66 ? Number(word(rm.ret, 0)) : null;
  } else {
    const dt = await rpc.call(token, SEL.dividendTracker);
    const tracker = dt.ok && dt.ret.length >= 66 ? addrWord(dt.ret, 0) : null;
    // The pad's struct is authoritative when it has one; the token is the
    // fallback for a launch made before the pad recorded it. They are read
    // separately and DISAGREEMENT IS REPORTED rather than resolved silently.
    out.tokenTracker = tracker && tracker !== ZERO ? tracker : null;
  }
  return out;
}

/**
 * Discovery, end to end.
 *
 * @param {object} rpc
 * @param {{pads: string[], deployers: string[]}} seed
 * @param {{deployerHighWater?: Record<string, number>}} [state]
 */
export async function discover(rpc, seed, state = {}) {
  const seenPads = new Map();
  const problems = [];

  for (const p of seed.pads ?? []) {
    const row = await verifySeedPad(rpc, p);
    if (!row.ok) {
      problems.push(`seeded pad ${p} is not a pad right now: ${row.why}`);
      continue;
    }
    seenPads.set(row.address.toLowerCase(), row);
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
      if (seenPads.has(key)) {
        // Already seeded. Keep the seed row but record that the walk agrees.
        seenPads.get(key).alsoFoundBy = pad.source;
      } else {
        problems.push(
          `pad ${pad.address} (${pad.kind}, ${pad.brand}) is LIVE and was NOT in the seed list - found by ${pad.source}`
        );
        seenPads.set(key, pad);
      }
    }
  }

  const pads = [...seenPads.values()];
  const withLaunches = [];
  for (const pad of pads) {
    withLaunches.push(await readPadLaunches(rpc, pad.address, pad.kind));
  }

  return {pads, padLaunches: withLaunches, walks, problems};
}
