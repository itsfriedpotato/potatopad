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
import {readFileSync, writeFileSync, copyFileSync, unlinkSync} from 'node:fs';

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
    id: 'M19-key-fee-diverges-from-the-constant',
    why: 'The PoolKey is built at fee 3000 while poolIdFor still names POOL_FEE - the divergence the _openPool cross-check and _verifyPosition exist to catch.',
    from: `            V4PoolKey({currency0: c0, currency1: c1, fee: POOL_FEE, tickSpacing: TICK_SPACING, hooks: HOOKS});`,
    to: `            V4PoolKey({currency0: c0, currency1: c1, fee: 3000, tickSpacing: TICK_SPACING, hooks: HOOKS});`,
    tests: 'V4PortalLaunchTest',
  },
];

const args = process.argv.slice(2);
if (args.includes('--list')) {
  for (const m of MUTANTS) console.log(`${m.id}\t${m.tests}\t${m.why}`);
  process.exit(0);
}
const only = args.includes('--only') ? args[args.indexOf('--only') + 1] : null;

function forge(a) {
  return execFileSync('forge', a, {encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 28});
}

copyFileSync(SRC, BAK);
const original = readFileSync(SRC, 'utf8');
const results = [];

// THE HARNESS'S OWN POSITIVE CONTROL, AND IT IS HERE BECAUSE IT WAS NEEDED.
// A run with ARC_RPC_URL unset reported NINETEEN mutants KILLED - every fork
// suite died in `setUp()` before reaching a single assertion, and the harness
// could not tell that from a guard firing. So: before mutating anything, every
// distinct test selector is run against the UNMUTATED source and must be GREEN.
// A mutant "killed" by a broken environment is a dead instrument, not evidence.
const selectors = [...new Set(MUTANTS.filter(m => !only || m.id === only).map(m => m.tests))];
console.error(`baseline: ${selectors.length} selector(s) must be green before mutating`);
try { forge(['build']); } catch (e) {
  console.error('BASELINE FAILED: the unmutated source does not compile');
  process.exit(2);
}
for (const sel of selectors) {
  try {
    forge(['test', '--match-contract', sel, '--threads', '1']);
    console.error(`  baseline ${sel}: green`);
  } catch (e) {
    console.error(`BASELINE FAILED: ${sel} is not green before any mutation. Refusing to run.`);
    console.error(((e.stdout || '') + (e.stderr || '')).slice(-1500));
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
      console.error(`[${m.id}] PATCH_DID_NOT_MATCH`);
      continue;
    }
    let mutated = original.replace(m.from, m.to);
    if (m.from2) {
      if (!mutated.includes(m.from2)) {
        results.push({id: m.id, status: 'PATCH_DID_NOT_MATCH', note: 'the second anchor is not in the source'});
        console.error(`[${m.id}] PATCH_DID_NOT_MATCH (second anchor)`);
        continue;
      }
      mutated = mutated.replace(m.from2, m.to2);
    }
    writeFileSync(SRC, mutated);

    let compiled = true;
    try { forge(['build']); } catch (e) { compiled = false; }
    if (!compiled) {
      results.push({id: m.id, status: 'NOT_APPLIED', note: 'the mutant does not compile'});
      console.error(`[${m.id}] NOT_APPLIED (does not compile)`);
      continue;
    }

    let red = false, out = '';
    try {
      out = forge(['test', '--match-contract', m.tests, '--threads', '1']);
    } catch (e) {
      red = true;
      out = (e.stdout || '') + (e.stderr || '');
    }
    const status = red ? 'KILLED' : 'SURVIVED';
    const expected = m.expectSurvive ? 'SURVIVED' : 'KILLED';
    const verdict = status === expected ? 'as expected' : '*** UNEXPECTED ***';
    const failing = [...out.matchAll(/^\[FAIL[^\]]*\] (\S+)/gm)].map(x => x[1]);
    results.push({id: m.id, status, expected, verdict, tests: m.tests, why: m.why, note: m.note, failing});
    console.error(`[${m.id}] ${status} (expected ${expected}) ${verdict}  killers: ${failing.slice(0, 4).join(', ')}`);
  }
} finally {
  copyFileSync(BAK, SRC);
  unlinkSync(BAK);
  try { forge(['build']); } catch (e) {}
}

console.log(JSON.stringify(results, null, 1));
