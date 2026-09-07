#!/usr/bin/env node
// Mutation harness for src/ArgusV4Portal.sol.
//
// A GREEN TEST IS NOT EVIDENCE THE TEST WORKS. Each entry below breaks exactly
// one guard in the Portal and names the test that must go RED as a result. A
// mutant that stays GREEN is a hole and is reported as a finding, never quietly
// patched. A mutant that does not COMPILE is NOT_APPLIED and is worth no more
// than an untested guard - it is reported as such rather than counted as killed.
//
// Usage:  node tools/v4-portal/mutate.mjs [--only <id>] [--list]
import {execFileSync} from 'node:child_process';
import {readFileSync, writeFileSync, copyFileSync, unlinkSync, existsSync} from 'node:fs';

const SRC = 'src/ArgusV4Portal.sol';
const BAK = 'src/ArgusV4Portal.sol.mutbak';

const MUTANTS = [
  {
    id: 'M1-currency-order',
    why: 'PoolKey currencies swapped: the key is no longer sorted ascending.',
    from: `        (address c0, address c1) = b.tokenIsToken0 ? (b.token, ArgusUnits.USDC) : (ArgusUnits.USDC, b.token);`,
    to: `        (address c0, address c1) = b.tokenIsToken0 ? (ArgusUnits.USDC, b.token) : (b.token, ArgusUnits.USDC);`,
    tests: 'V4PortalLaunchTest',
  },
  {
    id: 'M2-range-side-flipped-both',
    why: 'The single-sided range is placed on the WRONG side of spot in BOTH orientations.',
    from: `        (b.tickLower, b.tickUpper) =
            b.tokenIsToken0 ? (b.tickStart, MAX_USABLE_TICK) : (MIN_USABLE_TICK, b.tickStart);`,
    to: `        (b.tickLower, b.tickUpper) =
            b.tokenIsToken0 ? (MIN_USABLE_TICK, b.tickStart) : (b.tickStart, MAX_USABLE_TICK);`,
    tests: 'V4PortalLaunchTest',
  },
  {
    id: 'M3-range-side-flipped-token0-only',
    why: 'Only the token-is-currency0 branch is flipped. The other orientation still launches, so a suite that tests one orientation stays green.',
    from: `        (b.tickLower, b.tickUpper) =
            b.tokenIsToken0 ? (b.tickStart, MAX_USABLE_TICK) : (MIN_USABLE_TICK, b.tickStart);`,
    to: `        (b.tickLower, b.tickUpper) =
            b.tokenIsToken0 ? (MIN_USABLE_TICK, b.tickStart) : (MIN_USABLE_TICK, b.tickStart);`,
    tests: 'V4PortalLaunchTest',
  },
  {
    id: 'M4-range-side-flipped-token1-only',
    why: 'Only the token-is-currency1 branch is flipped.',
    from: `        (b.tickLower, b.tickUpper) =
            b.tokenIsToken0 ? (b.tickStart, MAX_USABLE_TICK) : (MIN_USABLE_TICK, b.tickStart);`,
    to: `        (b.tickLower, b.tickUpper) =
            b.tokenIsToken0 ? (b.tickStart, MAX_USABLE_TICK) : (b.tickStart, MAX_USABLE_TICK);`,
    tests: 'V4PortalLaunchTest',
  },
  {
    id: 'M5-hooks-nonzero',
    why: 'The pool is opened WITH a hook. The locker refuses to bind a hooked position, so the supply would leave and the launch would die after it.',
    from: `    address public constant HOOKS = address(0);`,
    to: `    address public constant HOOKS = address(0x0000000000000000000000000000000000004444);`,
    tests: 'V4PortalLaunchTest',
    expectNotApplied: true,
    note: 'NOT_APPLIED IS THE STRONGEST OUTCOME HERE, NOT A GAP. The constructor check `if (HOOKS != address(0)) revert InvalidConfig()` makes the constructor unconditionally revert when HOOKS is non-zero, so solc raises error 1284 - "some immutables were read from but never assigned" - and a hooked Portal CANNOT BE COMPILED, let alone deployed. M5b removes the constructor check as well, which is the mutant that can actually run.',
  },
  {
    id: 'M5b-hooks-nonzero-constructor-check-gone',
    why: 'A hooked pool that COMPILES: the constructor assertion is deleted and HOOKS is non-zero. The per-launch check and the locker are what is left.',
    from: `    address public constant HOOKS = address(0);`,
    to: `    address public constant HOOKS = address(0x0000000000000000000000000000000000004444);`,
    from2: `        if (HOOKS != address(0)) revert InvalidConfig();`,
    to2: `        if (HOOKS == address(1)) revert InvalidConfig();`,
    tests: 'V4PortalLaunchTest',
  },
  {
    id: 'M6-quote-ceiling-removed',
    why: 'THE TEETH. The quote leg amountMax goes from 0 to max, so v4 stops enforcing single-sidedness.',
    from: `                b.tokenIsToken0 ? uint128(b.supply) : uint128(0),
                b.tokenIsToken0 ? uint128(0) : uint128(b.supply),`,
    to: `                type(uint128).max,
                type(uint128).max,`,
    tests: 'V4PortalLaunchTest',
    expectSurvive: true,
    note: 'SURVIVES, AND THE CONTRACT NATSPEC CALLED THIS GUARD "THE TEETH" BEFORE THE MUTATION RUN SAID OTHERWISE. With the range on the CORRECT side no quote is ever offered, so the ceiling has nothing to refuse and deleting it changes nothing at all. It bites only when something else is already wrong - which is what M20 measures, and where the ceiling really is the first line to fire.',
  },
  {
    id: 'M7-single-sided-delta-check-removed',
    why: 'The balance-delta receipt is deleted. Expected to SURVIVE for the same reason M6 does - on a correct launch there is no quote movement for either to see.',
    from: `        if (quoteUsed != 0) revert NotSingleSided();`,
    to: `        if (quoteUsed == type(uint256).max) revert NotSingleSided();`,
    tests: 'V4PortalLaunchTest',
    expectSurvive: true,
    note: 'The receipt behind the ceiling. Both survive alone for the same reason, and the honest reading is that single-sidedness on this Portal is enforced FOUR deep - the ceiling, the absent Permit2 allowance on the quote leg, the Portal holding no quote at all, and this delta - of which only the first two are reachable by a mutant that changes one line.',
  },
  {
    id: 'M20-wrong-side-and-no-ceiling',
    why: 'COMPOUND: the range is on the wrong side of spot AND the quote ceiling is gone. Establishes what is left underneath.',
    from: `        (b.tickLower, b.tickUpper) =
            b.tokenIsToken0 ? (b.tickStart, MAX_USABLE_TICK) : (MIN_USABLE_TICK, b.tickStart);`,
    to: `        (b.tickLower, b.tickUpper) =
            b.tokenIsToken0 ? (MIN_USABLE_TICK, b.tickStart) : (b.tickStart, MAX_USABLE_TICK);`,
    from2: `                b.tokenIsToken0 ? uint128(b.supply) : uint128(0),
                b.tokenIsToken0 ? uint128(0) : uint128(b.supply),`,
    to2: `                type(uint128).max,
                type(uint128).max,`,
    tests: 'V4PortalLaunchTest',
    note: 'KILLED, but by Permit2 rather than by anything this contract wrote: 0xd81b2f2e AllowanceExpired. The Portal never arms a Permit2 allowance on the quote asset and holds no quote, so it CANNOT pay a two-sided mint even with every check removed. With the ceiling intact the same mutant dies at 0x31e30ad0 MaximumAmountExceeded instead - so the ceiling really is the first line, and this is the second.',
  },
  {
    id: 'M8-supply-floor-removed',
    why: 'THE DUST-LOCK GUARD. Without it a position holding a fraction of the supply is bound and published as a lock (decoy 1).',
    from: `        if (b.tokenUsed < b.supply - b.supply / 1000) revert SeedFailed();`,
    to: `        if (b.tokenUsed < 0) revert SeedFailed();`,
    tests: 'V4PortalLaunchTest',
    expectSurvive: true,
    note: 'NO INPUT REACHES THE FLOOR. test_L6_theSupplyFloorHasFourteenOrdersOfHeadroom measures the worst residue across the grid at 0 ppb against a 1,000,000 ppb floor, because v4 rounds the amount a mint OWES upward. The floor guards a CODE defect, so a code defect is what has to kill it - see M17 and M18.',
  },
  {
    id: 'M9-verifyPosition-not-called',
    why: 'The whole decoy screen is skipped and bindPosition is reached directly.',
    from: `        _verifyPosition(b);`,
    to: `        if (b.positionId == type(uint256).max) _verifyPosition(b);`,
    tests: 'V4PortalVerifyReachedTest',
  },
  {
    id: 'M10-poolId-checked-against-itself',
    why: 'verifyPosition compares the minted pool against the key it minted with instead of against poolIdFor. A Portal that built its key wrong then agrees with itself.',
    from: `        if (keccak256(abi.encode(got)) != poolIdFor(b.token)) revert PositionPoolMismatch();`,
    to: `        if (keccak256(abi.encode(got)) != b.poolId) revert PositionPoolMismatch();`,
    tests: 'V4PortalLaunchTest',
    expectSurvive: true,
    note: 'REDUNDANT WITH THE _openPool CROSS-CHECK, WHICH IS THE LOAD-BEARING ONE. _openPool already asserts b.poolId == poolIdFor(b.token), so at the point _verifyPosition runs the two anchors are provably the same value and swapping them changes nothing. M19 mutates the key construction itself and IS killed, by that cross-check.',
  },
  {
    id: 'M11-initializePool-swallows',
    why: 'D-3. The pool is opened through the PositionManager, which SWALLOWS PoolAlreadyInitialized and returns type(int24).max.',
    from: `        if (poolManager.initialize(b.key, sqrtStart) != b.tickStart) revert PoolMispriced();`,
    to: `        (bool _ok, bytes memory _r) = address(positionManager)
            .call(abi.encodeWithSelector(bytes4(0xf7020405), b.key, sqrtStart));
        if (!_ok) revert PoolMispriced();
        if (abi.decode(_r, (int24)) != b.tickStart && abi.decode(_r, (int24)) != type(int24).max) {
            revert PoolMispriced();
        }`,
    tests: 'V4PortalInheritedPoolTest',
  },
  {
    id: 'M12-grind-ignores-existing-pools',
    why: 'The salt loop stops checking whether the predicted pool already exists.',
    from: `            (uint160 sqrtPriceX96,,,) = stateView.getSlot0(poolIdFor(predicted));
            if (sqrtPriceX96 == 0) return (predicted, salt);`,
    to: `            return (predicted, salt);`,
    tests: 'V4PortalGriefTest',
  },
  {
    id: 'M13-align-floors-instead-of-rounds',
    why: 'Tick alignment truncates toward zero instead of rounding to nearest, doubling the FDV error on the negative half.',
    from: `        if (r >= spacing / 2) q += 1;
        else if (r <= -spacing / 2) q -= 1;`,
    to: `        r = r;`,
    tests: 'ArgusV4PortalUnitTest',
  },
  {
    id: 'M14-ratio-guard-removed',
    why: 'The mulDiv ratio guard is deleted, restoring the unnamed panic on a legal input.',
    from: `        if (amount0 == 0 || amount1 / amount0 >= (1 << 128)) revert PriceOutOfRange();`,
    to: `        if (amount0 == 0) revert PriceOutOfRange();`,
    tests: 'V4PortalRefusalTest',
  },
  {
    id: 'M15-supply-bound-back-to-uint128',
    why: 'The supply ceiling goes back to type(uint128).max, where v4 SafeCasts it into an int128 four calls later.',
    from: `        if (p.totalSupply > uint256(uint128(type(int128).max))) revert SupplyTooLarge();`,
    to: `        if (p.totalSupply > type(uint128).max) revert SupplyTooLarge();`,
    tests: 'V4PortalRefusalTest',
  },
  {
    id: 'M16-liquidity-cast-unchecked',
    why: 'The checked uint128 cast on the computed liquidity becomes a silent truncation.',
    from: `        if (liq > type(uint128).max) revert LiquidityOverflow();
        return uint128(liq);`,
    to: `        return uint128(liq);`,
    tests: 'ArgusV4PortalUnitTest',
  },
  {
    id: 'M17-liquidity-forced-to-one',
    why: 'The curve is minted with ONE unit of liquidity - decoy 1, produced by the Portal itself rather than by a hostile minter. The supply floor must refuse it.',
    from: `        b.liquidity = _liquidityForWholeSupply(b.tokenIsToken0, sqrtLower, sqrtUpper, b.supply);`,
    to: `        b.liquidity = 1;`,
    tests: 'V4PortalLaunchTest',
  },
  {
    id: 'M18-dust-lock-compound',
    why: 'COMPOUND: M17 and M8 together. The Portal mints one unit of liquidity AND the floor that would have caught it is gone, so a dust lock reaches bindPosition and is published. This is the mutant M8 alone cannot be.',
    from: `        b.liquidity = _liquidityForWholeSupply(b.tokenIsToken0, sqrtLower, sqrtUpper, b.supply);`,
    to: `        b.liquidity = 1;`,
    from2: `        if (b.tokenUsed < b.supply - b.supply / 1000) revert SeedFailed();`,
    to2: `        if (b.tokenUsed < 0) revert SeedFailed();`,
    tests: 'V4PortalLaunchTest',
  },
  {
    id: 'M23-supply-anchor-removed',
    why: "THE F3 FIX. The launch stops reading the TOKEN's own totalSupply() and goes back to trusting p.totalSupply, the caller's argument.",
    from: `        if (IERC20(b.token).totalSupply() != b.supply) revert SupplyNotAnchored();`,
    to: `        if (IERC20(b.token).totalSupply() == type(uint256).max) revert SupplyNotAnchored();`,
    tests: 'V4PortalSupplyAnchorTest',
    note: "A REFUSAL IS ONLY EVIDENCE IF SOMETHING WOULD HAVE PASSED WITHOUT IT. Without this row, `test_L8_aHiddenPremintIsRefusedAndTheHonestTwinLaunches` could be green because the premint mock is simply broken. The mutation keeps the line, the error and the read - so the ABI and the gas shape are unchanged - and only neuters the comparison, which is the narrowest possible way to ask whether the comparison is what refuses. Note the mutant leaves the SECOND L8 test green on purpose: nothing in this contract bounds a post-launch mint, and that test says so.",
  },
  {
    id: 'M22-align-floors-against-the-opened-price',
    why: 'The SAME alignment defect as M13, aimed at the instrument that measures the OPENED PRICE against the target through a real launch.',
    from: `        if (r >= spacing / 2) q += 1;
        else if (r <= -spacing / 2) q -= 1;`,
    to: `        r = r;`,
    tests: 'V4PortalOpenedPriceMarginTest',
    note: "M13 already kills this mutation with a unit test. This row exists so the REPLACEMENT ENVELOPE INSTRUMENT is itself mutation-covered, because the instrument it replaced was not: `test_U1_fdvEnvelopeAcrossTheWholeReachableRange` measured `_align(t) - t` through the TEST'S OWN COPY of _alignToSpacing, so no mutation of the Portal could ever move it, and it published a pricing bound on that basis. Measured: this mutant takes the worst margin from 100 to 123 and the L7 assertion goes red. An instrument nothing can kill is not evidence, and that is now checked rather than argued.",
  },
  {
    id: 'M21-constructor-crosslink-inverted',
    why: "The constructor's StateView/PoolManager cross-link is inverted, so the ONE address set that is real is the one it refuses.",
    from: `        if (stateView_.poolManager() != address(poolManager_)) revert InvalidConfig();`,
    to: `        if (stateView_.poolManager() == address(poolManager_)) revert InvalidConfig();`,
    tests: 'V4PortalLaunchTest',
    note: "KILLED AT setUp(), AGAINST A HEALTHY ENDPOINT, AND THAT IS WHY IT IS HERE. The audit (F1) proposed fixing the baseline-gate defeat with one line: refuse any result whose failing set is exactly {setUp()}. Measured on this branch, this mutant produces exactly `[FAIL: InvalidConfig()] setUp()` and nothing else, with rpc.arc-scan.org answering normally - so that rule would have turned a genuine kill into a false SURVIVED, which is the same dead-instrument class pointed the other way. The discriminator is therefore the CANARY suite, never the name of the failing test, and this mutant is the control that goes red if anyone ever swaps one for the other. It also closes one entry on the audit's B.4 list of load-bearing lines with no mutant at all.",
  },
  {
    id: 'M19-key-fee-diverges-from-the-constant',
    why: 'The PoolKey is built at fee 3000 while poolIdFor still names POOL_FEE - the divergence the _openPool cross-check and _verifyPosition exist to catch.',
    from: `        b.key =
            V4PoolKey({currency0: c0, currency1: c1, fee: POOL_FEE, tickSpacing: TICK_SPACING, hooks: HOOKS});`,
    to: `        b.key =
            V4PoolKey({currency0: c0, currency1: c1, fee: 3000, tickSpacing: TICK_SPACING, hooks: HOOKS});`,
    tests: 'V4PortalLaunchTest',
    note: 'THE ANCHOR CARRIES ITS ASSIGNMENT LINE, and that is not decoration. `unlockCallback` builds a second PoolKey from an identical expression, and `String.replace` takes the FIRST hit - so the bare expression silently stopped meaning "the launch key" the day the dev buy landed. M24 mutates the other one.',
  },

  // ---- the dev buy ---------------------------------------------------------
  //
  // ALL SIX ARE REACHED ONLY THROUGH A VENUE DOUBLE. Arc's real PoolManager
  // never over-reports a spend, never flips a sign and never moves the Portal's
  // balance behind its back, so every one of these mutants survives the twelve
  // real-venue dev-buy tests untouched. `test/fork/ArgusV4DevBuyVenue.t.sol`
  // is what kills them, and each names ONE suite so a kill attributes to one
  // guard rather than to "something in the dev buy".
  {
    id: 'M24-callback-key-fee-diverges',
    why: 'The dev buy swaps a PoolKey built at fee 3000 - a pool this Portal never opened, and on Arc one that does not exist.',
    from: `        V4PoolKey memory key =
            V4PoolKey({currency0: c0, currency1: c1, fee: POOL_FEE, tickSpacing: TICK_SPACING, hooks: HOOKS});`,
    to: `        V4PoolKey memory key =
            V4PoolKey({currency0: c0, currency1: c1, fee: 3000, tickSpacing: TICK_SPACING, hooks: HOOKS});`,
    tests: 'ArgusV4DevBuyTest',
  },
  {
    id: 'M25-devbuy-spend-reconciliation-removed',
    why: 'CHECK 1. The equality between what the venue SAID it spent and what actually left the Portal is deleted, so the refunded and emitted figure becomes the venue self-report the natspec says it is not.',
    from: `        if (address(this).balance + ArgusUnits.toNative18(reportedSpend6) != nativeBefore) {
            revert QuoteConsumed();
        }`,
    to: `        if (address(this).balance + ArgusUnits.toNative18(reportedSpend6) == type(uint256).max) {
            revert QuoteConsumed();
        }`,
    tests: 'ArgusV4DevBuyMidSwapFeedTest',
  },
  {
    id: 'M26-devbuy-offer-bound-removed',
    why: 'CHECK 2. Without it a venue can spend past the offer into whatever the Portal happens to be holding, which belongs to nobody.',
    from: `        if (reportedSpend6 > offered6) revert QuoteConsumed();`,
    to: `        if (reportedSpend6 > type(uint256).max) revert QuoteConsumed();`,
    tests: 'ArgusV4DevBuyOverspendTest',
    note: 'Kills with a PANIC rather than a clean revert, because the refund subtraction underflows once this bound is gone. That is the ordering the natspec states, confirmed by the mutant rather than asserted.',
  },
  {
    id: 'M27-devbuy-sign-check-removed',
    why: 'The delta is no longer required to describe a purchase - a quote credit or a token debt is accepted and then settled as if it were the other sign.',
    from: `        if (quoteDelta > 0 || tokenDelta < 0) revert NotSingleSided();`,
    to: `        if (quoteDelta > 0 && tokenDelta < 0) revert NotSingleSided();`,
    tests: 'ArgusV4DevBuySignTest',
    note: 'AND rather than a deletion, so each leg has to be checked on its own. A deletion is killed by either test; this one is killed only if both are there.',
  },
  {
    id: 'M28-devbuy-cap-removed',
    why: 'The ceiling on measured tokens out stops binding, so a creator can take the whole supply at the opening tick before the pool is visible to anyone.',
    from: `        if (tokensOut > (b.supply * devBuyMaxBps) / ArgusConstants.BPS) revert DevBuyExceedsCap();`,
    to: `        if (tokensOut > type(uint256).max) revert DevBuyExceedsCap();`,
    tests: 'ArgusV4DevBuyCapTest',
  },
  {
    id: 'M29-devbuy-refund-failure-ignored',
    why: 'A refund that could not be delivered is swallowed, and the unspent quote stays in a Portal with no function to move it.',
    from: `            if (!ok) revert RefundFailed();`,
    to: `            ok;`,
    tests: 'ArgusV4DevBuyRefundTest',
  },
  {
    id: 'M30-callback-sender-check-removed',
    why: 'The callback stops caring WHO called it and trusts the guard flag alone - so anyone can drive the swap while a dev buy is in flight.',
    from: `        if (msg.sender != address(poolManager) || !_reentrancyGuardEntered()) {`,
    to: `        if (!_reentrancyGuardEntered()) {`,
    tests: 'ArgusV4DevBuyCallbackGuardTest',
  },
  {
    id: 'M31-devbuy-price-ceiling-removed',
    why: 'The sqrt limit goes back to the domain extreme, which is where the dev buy shipped. v4 then absorbs the WHOLE offer rather than stopping at a price - measured at 99.99% of supply for an oversized offer, with nothing refunded.',
    from: `                sqrtPriceLimitX96: _devBuyPriceLimit(zeroForOne, poolIdFor(token))`,
    to: `                sqrtPriceLimitX96: zeroForOne ? MIN_SQRT_LIMIT : MAX_SQRT_LIMIT`,
    tests: 'ArgusV4DevBuyPriceCeilingTest',
  },
  {
    id: 'M32-devbuy-ceiling-direction-fixed-upward',
    why: 'The ceiling stops following the orientation and always adds the offset. In the token1 ordering buys push the tick DOWN, so an upward limit is on the wrong side of spot and v4 refuses the swap outright.',
    from: `        int24 limitTick = zeroForOne
            ? tickNow - DEV_BUY_MAX_TICK_MOVE
            : tickNow + DEV_BUY_MAX_TICK_MOVE;`,
    to: `        int24 limitTick = tickNow + DEV_BUY_MAX_TICK_MOVE;`,
    tests: 'ArgusV4DevBuyPriceCeilingTest',
    note: 'The complementary half - the flag alone, with an honest sender - is not a mutant here because deleting it is what `unlockCallback` would do if it were `nonReentrant`, and that shape is covered by the stranger case in ArgusV4DevBuyTest.',
  },
];

const args = process.argv.slice(2);
if (args.includes('--list')) {
  for (const m of MUTANTS) console.log(`${m.id}\t${m.tests}\t${m.why}`);
  process.exit(0);
}
// ---------------------------------------------------------------------------
// ARGUMENT PARSING, AND WHY IT IS THIS DEFENSIVE FOR TWO FLAGS.
// ---------------------------------------------------------------------------
// 🔴 `--only=M28` USED TO RUN THE ENTIRE MANIFEST, SILENTLY. This file took
// `--only <id>` with a SPACE; the sibling harness
// `tools/hooked-line/prove-hooked-mutants.mjs` takes `--only=<id>` with an
// EQUALS. Two tools, one flag name, two syntaxes. Handed the wrong one, this
// script did not complain: `args.includes('--only')` was simply false, `only`
// stayed null, and it swept the whole manifest over a couple of hours while the
// operator believed they had asked for one mutant. That happened on 2026-09-07,
// and it is the same defect class as everything else in this directory, a tool
// whose failure mode is looking like it worked.
//
// Both spellings are accepted now, because refusing one of two plausible ones
// helps nobody, and anything else is fatal before a single file is touched.
//
// 🔴 DO NOT PIPE THIS INTO `head`. The sweep is synchronous, so it cannot be
// interrupted safely (see the note above `restore`), and `head` closing the
// pipe SIGPIPEs the process. On one run that landed between a mutation and its
// restore and left `src/ArgusV4Portal.sol` mutated on disk; the `existsSync`
// refusal is what caught it on the next run. Redirect to a file instead.
function argValue(name) {
  const eq = args.find((a) => a.startsWith(name + '='));
  if (eq) return eq.slice(name.length + 1);
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : null;
}

const KNOWN = ['--only', '--list'];
const unknown = args.filter((a, i) => {
  if (KNOWN.some((k) => a === k || a.startsWith(k + '='))) return false;
  // The value after a space-form flag is not itself an argument.
  return !(i > 0 && KNOWN.includes(args[i - 1]));
});
if (unknown.length) {
  console.error('*** unrecognised argument(s): ' + unknown.join(', '));
  console.error('    Refusing to run. This script edits a tracked source file, so an');
  console.error('    argument it does not understand must not fall through to a sweep.');
  console.error('    Usage: mutate.mjs [--only <id>|--only=<id>] [--list]');
  process.exit(3);
}

const only = argValue('--only');
if (only !== null && !MUTANTS.some((m) => m.id === only)) {
  console.error('*** --only names an id that is not in the manifest: ' + only);
  console.error('    Refusing to run. Selecting nothing and sweeping everything are');
  console.error('    the two worst answers to a typo. Use --list to see the ids.');
  process.exit(3);
}

// ---------------------------------------------------------------------------
// THE PER-MUTANT POSITIVE CONTROL. READ test/fork/V4PortalMutationCanary.t.sol
// BEFORE CHANGING ANYTHING BELOW.
//
// The baseline gate this replaces ran every selector against the unmutated
// source ONCE, before the loop, and never again - so it closed the START of a
// run and nothing after it. An independent audit defeated it with a proxy that
// returns 429 six seconds in: green gate, then M6 and M8 - both GENUINE
// SURVIVORS - reported KILLED with `killers: setUp(), setUp()`. Under a mid-run
// trip all four true survivors flip and the run prints a BETTER score than the
// truth. Reproduced on this branch, both variants, before this was written.
//
// The audit's proposed one-liner - refuse any result whose failing set is
// exactly {setUp()} - WAS MEASURED AND REJECTED. M21 breaks the constructor and
// kills at `setUp()` against a HEALTHY endpoint; that rule would have scored it
// a false SURVIVED. The failing test's NAME cannot separate a broken
// environment from a mutant that breaks construction.
//
// So the environment is measured directly, by a suite that CANNOT be affected
// by any mutation (it never imports src/) - and it is measured TWICE, once on
// each side of the subject.
//
// THE CONTROL IS SAMPLED BEFORE AND AFTER, AND THAT IS NOT COSMETIC. An
// independent verification of THIS harness defeated it a third time: forge runs
// the canary LAST in every one of the eight selector combinations used here
// (measured; forge's ordering rule is not specified and is not relied on).
// A single control taken after the subject bounds the environment at one
// instant on the WRONG SIDE of the measurement, so a proxy that is broken
// FIRST and recovers lands its fault entirely on the subject and is gone by the
// time the control runs. Demonstrated end to end with a mutant that NOTHING can
// kill - `tools/v4-portal/verify-harness-probe.mjs null` - which came back
// `KILLED (expected KILLED) as expected`, `canary: GREEN`, exit 0. That is the
// original defect's exact signature: score-improving and silent.
//
//   pre-control   a forge invocation containing ONLY the canary, run BEFORE
//                 the mutant's suite. Its own invocation, because ordering
//                 inside one invocation is forge's to choose, not ours.
//   post-control  the canary in the SAME invocation as the subject, where
//                 forge places it last.
//
// EITHER sample red is treated as a red control. Five outcomes:
//
//   both GREEN + suite RED    -> KILLED      (the guard fired)
//   both GREEN + suite GREEN  -> SURVIVED    (a hole, reported as one)
//   either RED + suite RED    -> ENV_FAULT   (unattributable - NOT a kill)
//   either RED + suite GREEN  -> SURVIVED    (sound in the only direction that
//                                matters: a degraded endpoint cannot make a
//                                test PASS. Flagged with the side that went
//                                red, and NOT explained away as a unit-only
//                                selector - measured false: a fault aimed at
//                                the pre-control clears before the subject
//                                runs, and a FORK suite comes back green)
//   pre RED, run abandoned    -> ENV_FAULT   (the pre-control did not even run)
//
// 🔴 THIS IS A PARTIAL FIX AND IT IS LABELLED AS ONE. Bracketing narrows the
// undetectable window from "everything before the control" to "exactly the
// subject's own window" - which for a warm cache is about 2 requests and 0.8 s
// out of a bracketed span - but it does not close the class. A fault aimed
// INSIDE the bracket still produces a false kill behind two green controls, and
// that was measured against this very fix rather than argued: see
// V4_PORTAL_VERIFICATION.md, CLOSING PASS - THE RESIDUAL. Nothing that SAMPLES
// the environment closes the class; only ATTRIBUTING the failure does, and the
// discriminator for that is already in this harness's output - a subject whose
// failure text is a cheat-code error (`vm.createSelectFork: ... Max retries
// exceeded`) rather than a contract revert (`[FAIL: InvalidConfig()]`, M21).
// That rule is NOT implemented here. It is the next step, deliberately not
// taken in the same pass as this one.
//
// ENV_FAULT is a non-zero exit for the whole run. A mutation score computed
// across an unattributable result is not a measurement, and the failure mode
// this replaces was score-IMPROVING, so it must be loud.
// ---------------------------------------------------------------------------
const CANARY = 'V4PortalMutationCanary';

function forge(a) {
  return execFileSync('forge', a, {encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 28});
}

/// Run one or more suites and attribute every PASS/FAIL to the suite it came
/// from. Parsed from forge's own grouping - `Ran N tests for <path>:<Contract>`
/// ... `Suite result:` - because a flat list of failing test names cannot say
/// which contract failed, and that attribution is the entire fix.
function runSuites(contracts) {
  const pattern = contracts.join('|');
  let out = '', threw = false;
  try {
    out = forge(['test', '--match-contract', pattern, '--threads', '1']);
  } catch (e) {
    threw = true;
    out = (e.stdout || '') + (e.stderr || '');
  }
  // forge repeats every failure in a trailing "Failing tests:" block; parsing
  // past it would double-count and mis-attribute.
  const head = out.split(/^Failing tests:$/m)[0];
  const suites = {};
  let current = null;
  for (const line of head.split('\n')) {
    const ran = line.match(/^Ran \d+ tests? for \S+:(\S+)$/);
    if (ran) { current = ran[1]; suites[current] = {failing: [], passing: 0}; continue; }
    if (!current) continue;
    const fail = line.match(/^\[FAIL[^\]]*\] (\S+)/);
    if (fail) { suites[current].failing.push(fail[1]); continue; }
    if (/^\[PASS\]/.test(line)) { suites[current].passing++; continue; }
    if (/^Suite result:/.test(line)) { current = null; }
  }
  return {suites, out, threw};
}

// ---------------------------------------------------------------------------
// INTERRUPT SAFETY. FOUND IN THE CLOSING PASS, BY DOING IT.
//
// The `finally` below restores `src/` after a normal run and after a throw. It
// does NOT run on a signal. MEASURED: this harness was killed mid-sweep and left
// `M20-wrong-side-and-no-ceiling` - the range on the WRONG SIDE with the quote
// ceiling DELETED, the most dangerous mutant in the set - sitting in the working
// tree as an ordinary `M src/ArgusV4Portal.sol`, with `.mutbak` beside it. One
// `git commit -a` away from shipping a mutant.
//
// The compound is worse than the first-order hazard and it is why the guard
// below REFUSES rather than recovers: run the harness again from that state and
// `copyFileSync(SRC, BAK)` overwrites the good backup WITH THE MUTANT, making it
// the new `original`. Every anchor then misses, and `PATCH_DID_NOT_MATCH` exits
// 0 and is counted nowhere - so a run that measures nothing looks like a clean
// run while the mutant is cemented in the tree.
// ---------------------------------------------------------------------------
if (existsSync(BAK)) {
  console.error(`REFUSING TO RUN: ${BAK} already exists.`);
  console.error('A previous run did not finish, so the source on disk may be MUTATED.');
  console.error('Running now would overwrite the good backup with the mutant. Restore first:');
  console.error(`  cp ${BAK} ${SRC} && rm ${BAK}`);
  console.error('then check the hash against the one the reports pin before re-running.');
  process.exit(2);
}
copyFileSync(SRC, BAK);
const original = readFileSync(SRC, 'utf8');

let restored = false;
function restore() {
  if (restored) return;
  restored = true;
  try { copyFileSync(BAK, SRC); unlinkSync(BAK); } catch (e) {}
}

// 🔴 AND THE OBVIOUS FIX FOR THE ABOVE - A SIGNAL HANDLER - CANNOT WORK HERE.
// I wrote one, and it was a dead instrument. `process.on('SIGTERM', restore)`
// registers a callback ON THE EVENT LOOP, and this harness's sweep is a single
// SYNCHRONOUS top-level `for` loop over blocking `execFileSync` calls, so the
// loop never turns until the whole sweep is over and the handler cannot run
// while there is anything to protect. MEASURED, not reasoned: with the handler
// installed, `kill -TERM` at 8 s produced NO handler output, 24 of 24 mutants
// still ran, and exit was 0 - the restore that followed was the `finally`
// below, from a run that simply finished. It was deleted rather than kept as
// decoration, because a guard that does nothing is worse than none: it is read
// as protection.
//
// Making it real means rewriting the sweep async, which is a bigger change than
// this pass is allowed. THE `existsSync` REFUSAL ABOVE IS THE PROTECTION, and
// it is the half that matters: it cannot stop a kill from leaving a mutant on
// disk, but it stops the SECOND run from cementing it, and it tells the
// operator the one command that fixes it.
const results = [];
let envFaults = 0;
let unmeasured = 0;

const selectors = [...new Set(MUTANTS.filter(m => !only || m.id === only).map(m => m.tests))];
console.error(`baseline: ${selectors.length} selector(s) + the ${CANARY} control must be green before mutating`);
try { forge(['build']); } catch (e) {
  console.error('BASELINE FAILED: the unmutated source does not compile');
  copyFileSync(BAK, SRC);
  unlinkSync(BAK);
  process.exit(2);
}
{
  const {suites} = runSuites([...selectors, CANARY]);
  let bad = false;
  for (const sel of [...selectors, CANARY]) {
    const s = suites[sel];
    if (!s) { console.error(`BASELINE FAILED: ${sel} did not run at all`); bad = true; continue; }
    if (s.failing.length) { console.error(`BASELINE FAILED: ${sel} is red before any mutation: ${s.failing.join(', ')}`); bad = true; continue; }
    console.error(`  baseline ${sel}: green (${s.passing} passed)`);
  }
  if (bad) {
    console.error('Refusing to run. A mutant "killed" by a broken environment is a dead instrument, not evidence.');
    copyFileSync(BAK, SRC);
    unlinkSync(BAK);
    process.exit(2);
  }
}

try {
  for (const m of MUTANTS) {
    if (only && m.id !== only) continue;
    if (!original.includes(m.from)) {
      results.push({id: m.id, status: 'PATCH_DID_NOT_MATCH', note: 'the anchor text is not in the source'});
      console.error(`[${m.id}] PATCH_DID_NOT_MATCH *** this mutant was NOT MEASURED ***`);
      unmeasured++;
      continue;
    }
    let mutated = original.replace(m.from, m.to);
    if (m.from2) {
      if (!mutated.includes(m.from2)) {
        results.push({id: m.id, status: 'PATCH_DID_NOT_MATCH', note: 'the second anchor is not in the source'});
        console.error(`[${m.id}] PATCH_DID_NOT_MATCH (second anchor) *** NOT MEASURED ***`);
        unmeasured++;
        continue;
      }
      mutated = mutated.replace(m.from2, m.to2);
    }
    writeFileSync(SRC, mutated);

    let compiled = true;
    try { forge(['build']); } catch (e) { compiled = false; }
    if (!compiled) {
      results.push({id: m.id, status: 'NOT_APPLIED', note: 'the mutant does not compile'});
      // NOT_APPLIED is a legitimate, and for M5 the STRONGEST, outcome: a mutant
      // that cannot compile cannot be deployed either. It counts as unmeasured
      // only when the entry did not say to expect it.
      if (m.expectNotApplied) {
        console.error(`[${m.id}] NOT_APPLIED (does not compile) - expected`);
      } else {
        console.error(`[${m.id}] NOT_APPLIED (does not compile) *** this mutant was NOT MEASURED ***`);
        unmeasured++;
      }
      continue;
    }

    // PRE-CONTROL. Its own forge invocation, taken BEFORE the subject, because
    // inside one invocation forge decides the order and it puts the canary
    // last - which is the hole this closes half of. See the header.
    const preSuite = runSuites([CANARY]).suites[CANARY];
    const preRed = !preSuite || preSuite.failing.length > 0;
    const preFailing = preSuite ? preSuite.failing : ['<did not run>'];

    const {suites} = runSuites([m.tests, CANARY]);
    const subject = suites[m.tests];
    const control = suites[CANARY];

    // A suite that did not run at all is not a result either way.
    if (!subject || !control) {
      envFaults++;
      const missing = !subject ? m.tests : CANARY;
      results.push({
        id: m.id, status: 'ENV_FAULT', tests: m.tests, note: `${missing} did not run`, failing: [],
        canary: 'DID_NOT_RUN', canaryPre: preRed ? 'RED' : 'GREEN', canaryPost: 'DID_NOT_RUN',
      });
      console.error(`[${m.id}] ENV_FAULT *** ${missing} did not run - NOT counted as a kill ***`);
      continue;
    }

    const subjectRed = subject.failing.length > 0;
    const postRed = control.failing.length > 0;
    // EITHER sample red is a red control. The pre-control is the half that
    // catches a fault which lands on the subject and clears before the post.
    const canaryRed = preRed || postRed;

    if (canaryRed && subjectRed) {
      envFaults++;
      const which = preRed && postRed ? 'BOTH' : preRed ? 'PRE' : 'POST';
      const failing = preRed ? preFailing : control.failing;
      results.push({
        id: m.id, status: 'ENV_FAULT', tests: m.tests, why: m.why, note: m.note,
        failing: subject.failing, canary: 'RED', canaryRedSide: which,
        canaryPre: preRed ? 'RED' : 'GREEN', canaryPost: postRed ? 'RED' : 'GREEN',
        canaryFailing: failing,
      });
      console.error(`[${m.id}] ENV_FAULT *** the ${which} control suite is RED - this is the environment, not the mutant. NOT counted as a kill ***  canary(${which}): ${failing.slice(0, 2).join(', ')}`);
      continue;
    }

    const status = subjectRed ? 'KILLED' : 'SURVIVED';
    const expected = m.expectSurvive ? 'SURVIVED' : 'KILLED';
    const verdict = status === expected ? 'as expected' : '*** UNEXPECTED ***';
    results.push({
      id: m.id, status, expected, verdict, tests: m.tests, why: m.why, note: m.note,
      failing: subject.failing, canary: canaryRed ? 'RED_BUT_SUBJECT_GREEN' : 'GREEN',
      canaryPre: preRed ? 'RED' : 'GREEN', canaryPost: postRed ? 'RED' : 'GREEN',
    });
    // A degraded endpoint cannot manufacture a PASS, so a green subject is a
    // sound SURVIVED whichever side went red - but do NOT restate the old
    // "so this is a unit-only selector" here. MEASURED FALSE: with the fault
    // aimed at requests 5-22 the PRE control goes red, the endpoint recovers,
    // and the FORK suite V4PortalLaunchTest comes back green. Recovery explains
    // it as well as scope does, and this line cannot tell them apart.
    const flag = canaryRed
      ? `  [control red (${preRed && postRed ? 'BOTH' : preRed ? 'PRE' : 'POST'}), subject green: SURVIVED stands - a red endpoint cannot make a test pass - but the environment was degraded around this mutant]`
      : '';
    console.error(`[${m.id}] ${status} (expected ${expected}) ${verdict}  killers: ${subject.failing.slice(0, 4).join(', ')}${flag}`);
  }
} finally {
  restore();
  try { forge(['build']); } catch (e) {}
}

console.log(JSON.stringify(results, null, 1));

// ---------------------------------------------------------------------------
// AN ANCHOR THAT STOPPED MATCHING IS NOT A RESULT.
// ---------------------------------------------------------------------------
// `PATCH_DID_NOT_MATCH` used to be printed to stderr, pushed into `results` and
// counted NOWHERE, so a run in which every anchor had rotted exited 0. Line 442
// already says this out loud, but about one specific cause - a stale `.mutbak`
// becoming the new baseline. The property is general, and two other causes have
// since been observed on this repository in one day: an added function made an
// existing anchor non-unique, and `String.replace` silently took the first hit;
// and a file written CRLF by a tool matched no multi-line anchor at all, while
// `.gitattributes` normalised it only at commit time, after the harness had
// already read the working tree.
//
// A mutant whose anchor missed was never applied, so nothing was measured, so
// it is not evidence either way. Reporting it inside a JSON blob and exiting 0
// makes it read as coverage, which is the same defect this file's header is
// about, pointed at the manifest instead of at the endpoint.
if (unmeasured) {
  console.error(`
*** ${unmeasured} mutant(s) were NOT MEASURED. THIS RUN IS INCOMPLETE. ***`);
  console.error('An anchor that no longer matches, or a mutant that unexpectedly does not');
  console.error('compile, was never applied - so it is not evidence either way. Repoint the');
  console.error('anchor, or retire the entry deliberately. Exiting non-zero on purpose: the');
  console.error('failure this replaces was silent and looked like a clean run.');
  process.exit(4);
}

if (envFaults) {
  console.error(`\n*** ${envFaults} ENV_FAULT result(s). THIS RUN IS NOT A MEASUREMENT. ***`);
  console.error('The control suite went red beside the subject, so those mutants cannot be');
  console.error('attributed. Re-run against a healthy endpoint. Exiting non-zero deliberately:');
  console.error('the failure this replaces was SCORE-IMPROVING and silent.');
  process.exit(3);
}
