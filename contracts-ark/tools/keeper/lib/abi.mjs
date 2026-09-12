/**
 * Hashing, selectors, ABI coding and address derivation for the Arc keeper.
 *
 * PURE. Nothing in this file reaches the network, reads a file, or signs
 * anything, which is what makes every function here testable without a fork and
 * mutable without a chain.
 *
 * The keccak implementation is lifted verbatim from `tools/sweep.mjs`, which
 * gives its own reason for existing: node has no keccak-256 (`crypto`'s "sha3"
 * is the FIPS variant with different padding, and it produces a different digest
 * for the same input), and the alternative - shelling out to `cast` once per
 * selector - is forty processes at startup. It is copied rather than imported
 * because `sweep.mjs` does not export it and this run may not edit that file's
 * export surface without re-testing every one of its callers.
 *
 * {selfTest} runs before the keeper does anything else and refuses the run on a
 * mismatch. An unverified hash function silently producing wrong selectors would
 * make every capability verdict in this tool a lie, and the failure would look
 * like "the contract does not have that function" rather than like a broken
 * hash.
 */

// ---------------------------------------------------------------- keccak --

const MASK64 = (1n << 64n) - 1n;
const rotl64 = (x, n) => ((x << n) | (x >> (64n - n))) & MASK64;

const KECCAK_RC = [
  0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an, 0x8000000080008000n,
  0x000000000000808bn, 0x0000000080000001n, 0x8000000080008081n, 0x8000000000008009n,
  0x000000000000008an, 0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
  0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n,
  0x8000000000008002n, 0x8000000000000080n, 0x000000000000800an, 0x800000008000000an,
  0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n,
];
const KECCAK_ROT = [
  [0n, 36n, 3n, 41n, 18n],
  [1n, 44n, 10n, 45n, 2n],
  [62n, 6n, 43n, 15n, 61n],
  [28n, 55n, 25n, 21n, 56n],
  [27n, 20n, 39n, 8n, 14n],
];

function keccakF(a) {
  for (let round = 0; round < 24; round++) {
    const c = new Array(5);
    for (let x = 0; x < 5; x++) c[x] = a[x] ^ a[x + 5] ^ a[x + 10] ^ a[x + 15] ^ a[x + 20];
    for (let x = 0; x < 5; x++) {
      const d = c[(x + 4) % 5] ^ rotl64(c[(x + 1) % 5], 1n);
      for (let y = 0; y < 5; y++) a[x + 5 * y] ^= d;
    }
    const b = new Array(25).fill(0n);
    for (let x = 0; x < 5; x++) {
      for (let y = 0; y < 5; y++) {
        b[y + 5 * ((2 * x + 3 * y) % 5)] = rotl64(a[x + 5 * y], KECCAK_ROT[x][y]);
      }
    }
    for (let x = 0; x < 5; x++) {
      for (let y = 0; y < 5; y++) {
        a[x + 5 * y] = b[x + 5 * y] ^ (~b[((x + 1) % 5) + 5 * y] & b[((x + 2) % 5) + 5 * y] & MASK64);
      }
    }
    a[0] ^= KECCAK_RC[round];
  }
  return a;
}

/** @param {Buffer} msg @returns {string} 0x-prefixed 32-byte digest */
export function keccak256(msg) {
  const RATE = 136;
  const padLen = RATE - (msg.length % RATE);
  const buf = Buffer.concat([msg, Buffer.alloc(padLen)]);
  buf[msg.length] |= 0x01;
  buf[buf.length - 1] |= 0x80;

  const a = new Array(25).fill(0n);
  for (let off = 0; off < buf.length; off += RATE) {
    for (let i = 0; i < RATE / 8; i++) a[i] ^= buf.readBigUInt64LE(off + i * 8);
    keccakF(a);
  }
  const out = Buffer.alloc(32);
  for (let i = 0; i < 4; i++) out.writeBigUInt64LE(a[i], i * 8);
  return "0x" + out.toString("hex");
}

export const sig4 = (signature) => keccak256(Buffer.from(signature, "utf8")).slice(0, 10);
export const topic0 = (signature) => keccak256(Buffer.from(signature, "utf8"));

/**
 * Refuse the run rather than compute a wrong selector.
 *
 * Two vectors, not one, and the second is load-bearing: the empty-string digest
 * exercises the padding path only, so a rotation table with a transposed row can
 * pass it. `transfer(address,uint256)` is checked against the selector every
 * ERC-20 on earth publishes.
 */
export function selfTest() {
  const empty = keccak256(Buffer.alloc(0));
  const KNOWN_EMPTY = "0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470";
  if (empty !== KNOWN_EMPTY) {
    throw new Error(`keccak self-test failed on the empty string: ${empty}`);
  }
  const t = sig4("transfer(address,uint256)");
  if (t !== "0xa9059cbb") throw new Error(`keccak self-test failed on transfer(): ${t}`);
  return true;
}

// ------------------------------------------------------------- ABI words --

export const ZERO = "0x0000000000000000000000000000000000000000";

/** The i-th 32-byte word of a return, as a bigint. */
export const word = (hexStr, i) => BigInt("0x" + hexStr.slice(2).slice(i * 64, (i + 1) * 64));

/** The i-th word read as an address. Lowercased - addresses are compared here. */
export const addrWord = (hexStr, i) =>
  "0x" + hexStr.slice(2).slice(i * 64, (i + 1) * 64).slice(24).toLowerCase();

export const encAddr = (a) => a.slice(2).toLowerCase().padStart(64, "0");
export const encUint = (v) => BigInt(v).toString(16).padStart(64, "0");

/** `address[]` as a single dynamic argument at offset 0x20. */
export function encAddrArray(list) {
  return encUint(32n) + encUint(BigInt(list.length)) + list.map(encAddr).join("");
}

/** A `string` return, or null when the return is not shaped like one. */
export function decodeString(ret) {
  try {
    const off = Number(word(ret, 0)) / 32;
    const len = Number(word(ret, off));
    const hex = ret.slice(2).slice((off + 1) * 64, (off + 1) * 64 + len * 2);
    return Buffer.from(hex, "hex").toString("utf8");
  } catch {
    return null;
  }
}

// ------------------------------------------------------ address derivation --

/**
 * Minimal RLP for the ONE shape this tool needs: `[address, nonce]`.
 *
 * Deliberately not a general RLP encoder. A general one would need long-string
 * and nested-list handling that nothing here exercises, so it would be code
 * whose correctness rests on tests that do not exist. This encodes exactly the
 * 20-byte address and the nonce, and refuses anything else.
 */
function rlpSenderNonce(sender, nonce) {
  if (!/^0x[0-9a-fA-F]{40}$/.test(sender)) throw new Error(`not an address: ${sender}`);
  const addr = Buffer.concat([Buffer.from([0x80 + 20]), Buffer.from(sender.slice(2), "hex")]);

  let n = BigInt(nonce);
  if (n < 0n) throw new Error("negative nonce");
  let nb;
  if (n === 0n) {
    nb = Buffer.from([0x80]); // the empty string, NOT 0x00
  } else if (n < 0x80n) {
    nb = Buffer.from([Number(n)]);
  } else {
    let h = n.toString(16);
    if (h.length % 2) h = "0" + h;
    const raw = Buffer.from(h, "hex");
    if (raw.length > 8) throw new Error("nonce too large for this encoder");
    nb = Buffer.concat([Buffer.from([0x80 + raw.length]), raw]);
  }

  const payload = Buffer.concat([addr, nb]);
  if (payload.length > 55) throw new Error("payload too long for this encoder");
  return Buffer.concat([Buffer.from([0xc0 + payload.length]), payload]);
}

/**
 * The address a `CREATE` from `sender` at `nonce` lands at.
 *
 * WHY THIS IS IN A KEEPER AT ALL. Pad discovery must not start from a
 * hand-maintained list of pad addresses - the list in this repository was
 * missing a live pad on the day this was written. An EOA's contract creations
 * are a pure function of its address and its nonce, so walking the nonces of a
 * known DEPLOYER enumerates every pad it has ever deployed, including ones
 * nobody wrote down. See `discover.mjs`.
 */
export function contractAddress(sender, nonce) {
  return "0x" + keccak256(rlpSenderNonce(sender, nonce)).slice(-40);
}

// ------------------------------------------------------------- selectors --

/**
 * Every selector this tool sends or simulates, computed rather than pasted.
 *
 * A pasted selector is a claim nothing checks. These are derived from the
 * signature strings, and the signature strings are what a reader compares
 * against `src/`.
 */
export const SEL = {
  // --- pad, both lines
  tokenCount: sig4("tokenCount()"),
  getTokens: sig4("getTokens(uint256,uint256)"),
  launches: sig4("launches(address)"),
  argusFeeBps: sig4("argusFeeBps()"),
  arkFeeBps: sig4("arkFeeBps()"),
  lockerTreasuryBps: sig4("lockerTreasuryBps()"),
  treasury: sig4("treasury()"),
  // --- ONLY on a v4 pad, EITHER v4 line. The first discriminator; see `padKind`.
  poolManager: sig4("poolManager()"),
  // 🔴 THE SECOND DISCRIMINATOR, NEEDED BECAUSE `poolManager()` STOPPED BEING ONE.
  // It separated v3 from v4 while there was exactly one v4 line. There are two
  // now - `ArgusV4Portal` and `ArgusV4HookedPortal` - and BOTH publish the
  // PoolManager singleton, so on its own it answers "v4" for a pad whose
  // `launches` struct is NINE words rather than five. `splitterImpl()` is on the
  // hooked Portal and on nothing else in this tree; `lockerTreasuryBps()` is on
  // the hookless Portal (and on the v3 pad) and NOT on the hooked one. Both
  // directions are checked, for the reason `padKind`'s own header gives.
  splitterImpl: sig4("splitterImpl()"),
  // 🔴 THE THIRD DISCRIMINATOR, NEEDED BECAUSE `splitterImpl()` SEPARATES HOOKED
  // FROM HOOKLESS AND NOTHING FURTHER. Two hooked Portals are live at once and
  // BOTH answer it, so on its own it says "v4hooked" for a pad whose `launches`
  // struct is TEN words rather than nine. The newer Portal publishes this
  // constant precisely so a reader can learn the shape before it decodes
  // anything, and the older hooked Portals REVERT on it - which is the other
  // half of the test and the half that makes it two-sided.
  //
  // MEASURED ON CHAIN 2026-09-07, not taken from the natspec that promises it:
  //
  //   0xa36c443A…  answers 0x…0a,  `launches(0)` returns TEN words
  //   0x7A17Ab01…  REVERTS,        `launches(0)` returns NINE words
  //   0xfA6d6aB9…  REVERTS,        `launches(0)` returns NINE words
  //
  // The two hooked structs differ ONLY by an APPENDED `tickBond`, so words 0..8
  // keep their meanings and a decoder for either shape decodes the other without
  // complaint. Nothing but this selector tells them apart. See `padKind`.
  launchStructWords: sig4("LAUNCH_STRUCT_WORDS()"),

  // --- fee locker, all three lines
  collect: sig4("collect()"),
  positionId: sig4("positionId()"),
  lockerToken: sig4("token()"),
  creator: sig4("creator()"),
  treasuryBps: sig4("treasuryBps()"),
  claimableNative18: sig4("claimableNative18(address)"),
  // 🔴 NOT v4-ONLY. This comment used to say "ONLY on the v4 locker" and that is
  // false: `ArgusFeeLocker` (v3) declares `bool public quoteIsToken0` at `:138`
  // and BOTH live v3 lockers answer it - measured 2026-09-06 at head 19,498,866,
  // ARGUS `true` and ARCASH `false`, which agree with what `quoteSide()` derives
  // the long way through `pool()` -> `token0()`. `tools/sweep.mjs:1273` already
  // uses this getter as its single authority. The v3 path in `plan.mjs` is left
  // on its two-call derivation deliberately - see the note there - but the
  // premise recorded here was simply wrong.
  quoteIsToken0: sig4("quoteIsToken0()"),
  // ONLY on the v3 locker.
  lockerPool: sig4("pool()"),

  // --- v4 HOOKED: the splitter, which is where this line keeps everything the
  //     other two keep on the locker.
  //
  // 🔴 `distribute()` AND `distribute(address[])` ARE DIFFERENT FUNCTIONS ON
  // DIFFERENT CONTRACTS AND THEY DO NOT MEAN THE SAME THING. The array form is
  // the reward tracker's, and pays a named list of holders. This one is the
  // SPLITTER's, takes nothing, and moves one launch's whole harvest through the
  // treasury / creator / burn / dividend / liquidity split. Their selectors
  // differ, so a mix-up reverts rather than misfiring - but they are named apart
  // here anyway, because "distribute" appearing twice in a plan row is how an
  // operator comes to believe one crank did the other's job.
  splitterDistribute: sig4("distribute()"),
  // 🔴 THE ACCESSOR THE SPLITTER BUILT FOR KEEPERS, WHICH THE KEEPER DID NOT READ.
  // `swapBudgetRemainingPpm()` answers "will the next crank be capped", in ppm of
  // the pool's CURRENT in-range depth. It exists because {SWAP_CAP_PPM} is a
  // budget over {SWAP_WINDOW_BLOCKS}, not a per-call limit, so a second crank in
  // the same window swaps NOTHING and burns gas proving it. See `drainCarry`.
  swapBudgetRemainingPpm: sig4("swapBudgetRemainingPpm()"),
  // The splitter refuses to do anything at all until its range is bound, and it
  // refuses by RETURNING (0,0) rather than reverting - the same shape as
  // "nothing accrued". Read separately so the two do not print the same way.
  rangeBound: sig4("rangeBound()"),
  // Where a failed creator push parks on this line. 6dp QUOTE, where the frozen
  // locker parks 18dp native in `claimableNative18`.
  claimableQuote6: sig4("claimableQuote6(address)"),
  // 🔴 TWO CLAIM SELECTORS, BECAUSE TWO SPLITTER GENERATIONS ARE LIVE AT ONCE.
  // The frozen splitters carry `claim()`, which pays `msg.sender`. The build in
  // PR #44 REPLACES it with `claim(address)`, which is permissionless and pays
  // the named account. They are different functions with different selectors,
  // not an overload of one: a splitter has exactly one of them, and calling the
  // wrong one hits the fallback and reverts with no data.
  //
  // So the keeper may not hardcode either. It probes for the one that exists
  // and says which it found. See {probeClaimRoute}.
  claimFor: sig4("claim(address)"),
  claimSelf: sig4("claim()"),
  claimableToken18: sig4("claimableToken18(address)"),
  splitterLocker: sig4("locker()"),
  // 🔴 THE THIRD MEANING OF `(0, 0)`. `distribute()` spends a parked principal
  // and returns the NEW revenue, so a crank whose whole purpose is to retry a
  // failed liquidity add returns zeros while doing real work. These two are what
  // tell that apart from "nothing to do"; see `planSplitterDistribute`.
  pendingPrincipalQuote6: sig4("pendingPrincipalQuote6()"),
  pendingPrincipalToken18: sig4("pendingPrincipalToken18()"),

  // --- v4 HOOKED, the bonded line only: the hook's own bond milestone.
  //
  // 🔴 THE BOND FLAG IS NOT IN THE PORTAL'S STRUCT AND CANNOT BE. The Portal
  // records the milestone as a TICK (`tickBond`, word 9); whether the price ever
  // REACHED it is latched by the hook, because the hook is the only contract in
  // the system that runs on a trade. So `bondedWord` - an index into `launches`
  // - cannot reach it on this line and stays `null`; the read is a second call,
  // to the per-launch hook named at word 4. See `readHookBond`.
  //
  // BOTH ARE READ, NEVER ONLY `bonded()`. `ArgusV4TaxHook.sol:471` says it in
  // the source: `bonded` is meaningless until `bondBound`, and a pool whose
  // range was never bound answers `false` to a question it was never asked.
  // Printing that as "not bonded yet" is a value-that-could-not-be-obtained
  // wearing the costume of a value that was, which is the defect this whole
  // tool exists to refuse.
  //
  // ABSENT FROM THE OLDER HOOK, measured rather than inferred from the commit
  // that added them: the hook behind `JOAN` on `0x7A17Ab01…`,
  // `0x586824bF…`, REVERTS on both selectors while answering
  // `buyTaxBps()` with 100. That is why `hasHookBond` is a line-table field and
  // false on `v4hooked`.
  bonded: sig4("bonded()"),
  bondBound: sig4("bondBound()"),

  // --- v3 token / tracker
  dividendTracker: sig4("dividendTracker()"),
  taxProcessor: sig4("taxProcessor()"),
  distributeDividend: sig4("distributeDividend(address[])"),
  withdrawableDividendOf: sig4("withdrawableDividendOf(address)"),

  // --- v4 token / tracker
  rewardTracker: sig4("rewardTracker()"),
  // 🔴 THESE TWO ARE NOT THE SAME GETTER AND THEY LIVE ON DIFFERENT CONTRACTS.
  // The reward MODE is declared twice in this system, under two names:
  //
  //   ArgusV4LaunchToken.sol:183    `RewardMode public rewardMode;`  -> rewardMode() 0x978c51a5
  //   ArgusV4RewardTracker.sol:211  `RewardMode public mode;`        -> mode()       0x295a5212
  //
  // So `rewardMode()` answers ON THE TOKEN and NOWHERE ELSE, and `mode()` answers
  // ON THE TRACKER and nowhere else - read off the compiled ABIs, not from memory:
  // the tracker's 35 functions include `mode` and `payoutAsset` and do NOT include
  // `rewardMode`; the token's 20 include `rewardMode` and do NOT include either
  // other name. Sending the wrong one is not a soft miss: the tracker has a
  // `receive()` and NO `fallback()` (its ABI carries exactly `constructor` and
  // `receive`), so an unknown selector REVERTS, and a probe that treats a revert
  // as "not a tracker" silently answers no about every real tracker there is.
  // That is exactly what `inspectCreatorRoute` did until 2026-09-06.
  rewardMode: sig4("rewardMode()"),
  trackerMode: sig4("mode()"),
  distribute: sig4("distribute(address[])"),
  withdrawableOf: sig4("withdrawableOf(address)"),
  withdrawFor: sig4("withdrawFor(address)"),
  syncDeposit: sig4("syncDeposit()"),
  flushBank: sig4("flushBank()"),
  heldPayout: sig4("heldPayout()"),
  accountedBalance: sig4("accountedBalance()"),
  payoutAsset: sig4("payoutAsset()"),
  payoutDecimals: sig4("payoutDecimals()"),
  minimumShareBalance: sig4("minimumShareBalance()"),
  strandedSince: sig4("strandedSince(address)"),

  // The tax ceiling a hooked Portal enforces at launch. Read from the PAD so
  // the decode bound is the deployed contract's own number rather than this
  // repository's copy of it; a pad that does not answer falls back to the line
  // table, which says so.
  maxTaxBps: sig4("MAX_TAX_BPS()"),

  // --- pricing a quote that is not the gas token. See `lib/price.mjs`.
  //
  // THE VENUES, NOT OURS. Uniswap v3's factory and pools and v4's StateView are
  // third-party contracts; the in-tree interfaces for them (`IUniswapV3Pool`,
  // `IV4StateView`) are minimal and omit `observations()` and `getLiquidity()`,
  // which is why the suite's doubles for these two say they are unbound.
  v3GetPool: sig4("getPool(address,address,uint24)"),
  v3Slot0: sig4("slot0()"),
  v3Liquidity: sig4("liquidity()"),
  v3Fee: sig4("fee()"),
  v3Observations: sig4("observations(uint256)"),
  token0: sig4("token0()"),
  token1: sig4("token1()"),
  svGetSlot0: sig4("getSlot0(bytes32)"),
  svGetLiquidity: sig4("getLiquidity(bytes32)"),
  // Portal #6's own venue and its own answer for a launch's pool id, beside the
  // locker's. Two contracts deriving one id two ways; see `priceLaunchToken`.
  stateView: sig4("stateView()"),
  poolIdFor: sig4("poolIdFor(address,address,address)"),
  lockerPoolId: sig4("poolId()"),

  // --- PORTAL #7: the quote that is not keep-listed, converted to USDC.
  //
  // 🔴 `registry()` IS THE ONLY THING THAT TELLS #7 FROM #6, AND IT IS A
  // CAPABILITY PROBE LIKE `poolManager()`. Both Portals declare
  // `LAUNCH_STRUCT_WORDS() = 11` and both return the SAME eleven named words, so
  // the record cannot separate them and neither can the width: a #7 pad decodes
  // as a #6 pad without erroring, at the right offsets, with `ok: true`. What
  // differs is a getter - `ArgusV4Portal7` holds an `ArgusQuoteRouteRegistry`
  // immutable and publishes it; `ArgusV4Portal6` has no such field and REVERTS.
  // Measured against the two compiled ABIs: #7's declares `registry()`, #6's
  // does not (the suite asserts both directions against the artifacts it has).
  //
  // The probe is sent ONLY at the eleven-word shape, which is the only width the
  // two share - `lines.mjs` gates it with `probesRegistry` for the reason
  // `padTaxCeiling` states about `MAX_TAX_BPS()`: a selector sent to a contract
  // that cannot answer it is a revert read as an answer.
  registry: sig4("registry()"),
  // The registry's own two reads: what a non-keep quote converts INTO, and the
  // keeper every launch freezes (the `ArgusKeeperForwarder` the registry
  // creates in its constructor and cannot replace).
  usdc: sig4("usdc()"),
  keeper: sig4("keeper()"),

  // --- Splitter7: the second hop. Everything below is absent from Splitter6,
  //     so a double bound to #6 REFUSES them - which is what makes "a #6 launch
  //     is never read as a #7 launch" a test rather than a hope.
  converts: sig4("converts()"),
  route: sig4("route()"),
  convertWindow: sig4("convertWindow()"),
  convertCapPpm: sig4("convertCapPpm()"),
  convertClock: sig4("convertClock()"),
  staleAfter: sig4("STALE_AFTER()"),
  toConvertTreasury: sig4("toConvertTreasury()"),
  toConvertCreator: sig4("toConvertCreator()"),
  toConvertDividend: sig4("toConvertDividend()"),
  // WHO THE TRACKER PAYS, off the splitter that funds it. On a converting
  // launch this is `0x3600` while the launch's PAIRING quote is something else,
  // which is the whole point of #7 and the one thing a #6 reader gets wrong.
  trackerPayoutAsset: sig4("trackerPayoutAsset()"),
  converter: sig4("converter()"),
  // The creator's (and a failed treasury or tracker push's) USDC, the THIRD
  // claim bucket. `claimableQuote6` is still the launch's own quote.
  claimableUsdc6: sig4("claimableUsdc6(address)"),
  accountedUsdc6: sig4("accountedUsdc6()"),

  // 🔴 TWO `convert` FUNCTIONS ON TWO CONTRACTS, AND THE KEEPER MAY ONLY EVER
  // SEND THE FIRST. `ArgusKeeperForwarder.convert(address,uint256,uint256)` is
  // the one the Safe's accepted keys call; `ArgusV4HookedSplitter7
  // .convert(uint256,uint256)` is what the forwarder then calls AS the launch's
  // frozen keeper, and it refuses everybody else (`NotKeeper`). The second is
  // SIMULATED from the forwarder's address to measure what a conversion would
  // realise, and it is never a send target - `lib/broadcast.mjs` refuses a
  // convert row whose target is not the forwarder.
  forwarderConvert: sig4("convert(address,uint256,uint256)"),
  // THE ROUTE'S BUDGET, AND A PLAIN VIEW. Four words: remaining, ceiling, spent,
  // openedAt. It is the figure `convert` itself clamps `amountIn` against one
  // frame later, and it carries no `nonReentrant`, reads no lock and writes
  // nothing - so it answers the same inside a convert frame as outside one,
  // which is what lets the keeper read a route's budget ONCE per pass instead of
  // summing each launch's own frozen window and under-using the route.
  remainingFor: sig4("remainingFor(address)"),
  splitterConvert: sig4("convert(uint256,uint256)"),
  isKeeper: sig4("isKeeper(address)"),

  // The converter's depth read: the denominator of the ppm cap, and a static
  // tuple argument (`QuoteRoute`), so it encodes inline like five addresses.
  quoteDepth: sig4("quoteDepth((uint8,address,address,address,uint24,int24,uint16,uint256))"),

  // --- shared
  totalShares: sig4("totalShares()"),
  shareOf: sig4("shareOf(address)"),
  isExcluded: sig4("isExcluded(address)"),
  symbol: sig4("symbol()"),
  decimals: sig4("decimals()"),
  totalSupply: sig4("totalSupply()"),
  balanceOf: sig4("balanceOf(address)"),
};

export const TOPIC = {
  transfer: topic0("Transfer(address,address,uint256)"),
  feesCollected: topic0("FeesCollected(address,uint256,uint256)"),
  paid: topic0("Paid(address,address,uint256)"),
  payFailed: topic0("PayFailed(address,uint256)"),
  // 🔴 THE SAME NAME, A DIFFERENT EVENT, A DIFFERENT TOPIC.
  // `ArgusV4RewardTracker` declares `PayFailed(address,uint256)`;
  // `ArgusV4HookedSplitter` declares `PayFailed(address,address,uint256)`,
  // because it can park either of two currencies and has to say which. Counting
  // a splitter receipt with the tracker's topic returns 0 every time, and 0
  // parked payouts is a claim rather than a count - the exact shape of "no
  // holder is owed anything" on a reverted read. Two events, two constants.
  splitterPayFailed: topic0("PayFailed(address,address,uint256)"),
  claimed: topic0("Claimed(address,address,uint256)"),
  claimFailed: topic0("ClaimFailed(address,uint256)"),
  deposited: topic0("Deposited(uint256,uint256)"),
  // The splitter's own "I did something" event. A crank that emits no
  // `Distributed` returned early and split nothing, at status 1.
  distributed: topic0("Distributed(uint256,uint256,uint256,uint256)"),
  // PORTAL #7's conversion receipts. `Converted` is the ONLY evidence a
  // conversion happened: `ArgusV4HookedSplitter7.convert` catches every
  // converter failure, emits `ConversionFailed` and RETURNS (0,0) at status 1,
  // so a receipt's status byte says nothing about whether any quote was sold.
  // Counted in `receiptOutcome` for the same reason `Distributed` is.
  converted: topic0("Converted(uint256,uint256,uint256,bool)"),
  conversionFailed: topic0("ConversionFailed(uint256,uint256)"),
  // The seven-day fallback firing: treasury and creator paid IN KIND and the
  // holders' share folded into liquidity. The keeper never sends this; it reads
  // it so a report can say the fallback has already happened.
  staleReleased: topic0("StaleReleased(uint256,uint256,uint256)"),
  // The v4 PoolManager's swap event, `PoolId` being `bytes32`. Checked against
  // live logs on 2026-09-11: 370 hits on `0x8366a39C…` in 2,000 blocks. Read
  // only to date the last trade in a v4 pool, which keeps no observations.
  v4Swap: topic0("Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)"),
};

/**
 * Solidity's `Error(string)` and `Panic(uint256)`, plus a raw custom-error
 * selector when it is neither.
 *
 * NO ERROR TEXT IS EVER MATCHED TO DECIDE ANYTHING in this tool - the same rule
 * `sweep.mjs` states. This decodes for the operator to READ; the decisions are
 * made on JSON-RPC error CODES and on simulated return values.
 */
export function describeRevert(data) {
  if (!data || data === "0x") return {kind: "empty", text: "reverted with no data"};
  if (data.startsWith("0x08c379a0")) {
    const s = decodeString("0x" + data.slice(10));
    return {kind: "Error", text: s ?? "Error(string) that would not decode"};
  }
  if (data.startsWith("0x4e487b71")) {
    return {kind: "Panic", text: `Panic(0x${BigInt("0x" + data.slice(10)).toString(16)})`};
  }
  return {kind: "custom", selector: data.slice(0, 10), text: `custom error ${data.slice(0, 10)}`};
}
