// Superseded 2026-10-19 (run C6) by recompute-selectors-c6.py, which reads the final contract build: these vendored ABIs
// predate AF-121, so the `Launched` row below (0xbeab4017…) is the pre-AF-121 topic0 and no longer the current one.
// Audit round 2 (R2-S-2, 2026-10-13): recompute every selector / topic in SITE_SPEC_FOR_POTATO.md and Appendices A, B.
// ABI items from the vendored ABIs at origin/portal9/keeper-followup (keeper/abi/p9), read with `git show`;
// items not vendored (ArgusV6LaunchMath, historical struct shapes, the salt) from the Solidity text at
// origin/portal9/vesting-vault 59143672. viem hashes only; nothing is built, nothing is sent.
//
//   ARGUS_REPO=<any checkout of iRedFox/ArgusPad> VIEM=<path to viem's _esm/index.js, e.g. keeper/node_modules/viem/_esm/index.js
//   after `npm ci` in keeper/ on portal9/keeper-followup> node docs/portal9/site/recompute-selectors.mjs
//   KEEPER_REF=<commit> reads the vendored ABIs at that keeper commit instead (default origin/portal9/keeper-followup).
//
// Each line: ok / WRONG, where the value appears, the item, the value in the docs, the computed value, the source.
// The "doc" column holds the values as corrected on 2026-10-13; before, A.3 read 0xda817e19, B.1's tuple selector
// 0xd757df6e for the current struct, and A.2 lacked SafeERC20FailedOperation.
import { execFileSync } from 'node:child_process';
const viem = await import(process.env.VIEM ?? 'viem');
const { toFunctionSelector, toEventSelector, keccak256, toHex } = viem;
const typeOf = (p) => p.type.startsWith('tuple') ? '(' + p.components.map(typeOf).join(',') + ')' + p.type.slice(5) : p.type;
const formatAbiItem = (x) => `${x.type} ${x.name}(${x.inputs.map(typeOf).join(',')})`;
const REPO = process.env.ARGUS_REPO ?? '.', REF = process.env.KEEPER_REF ?? 'origin/portal9/keeper-followup';
const abiOf = (c) => { const j = JSON.parse(execFileSync('git', ['-C', REPO, 'show', `${REF}:keeper/abi/p9/${c}.json`], { encoding: 'utf8' })); return Array.isArray(j) ? j : j.abi; };
const cache = {};
const item = (c, type, name, sig) => {
  const abi = cache[c] ??= abiOf(c);
  const hits = abi.filter(x => x.type === type && x.name === name);
  const pick = sig ? hits.filter(x => formatAbiItem(x).replace(/^(function|event|error) /, '') === sig) : hits;
  if (pick.length !== 1) throw Error(`${c}.${name}${sig ?? ''}: ${pick.length} matches of ${hits.length}`);
  return pick[0];
};
const fsel = (c, name, sig) => toFunctionSelector(item(c, 'function', name, sig));
const esel = (c, name, sig) => toFunctionSelector(formatAbiItem(item(c, 'error', name, sig)).replace(/^error /, 'function '));
// cross-check: the error selector also through viem's object path
const esel2 = (c, name) => toFunctionSelector({ ...item(c, 'error', name), type: 'function', outputs: [], stateMutability: 'view' });
const topic = (c, name) => toEventSelector(item(c, 'event', name));
const src = (s) => toFunctionSelector(`function ${s}`);
const PAY = '(uint8,address,(address,uint16)[],bytes32,uint256)';
const LP = (alloc, devLock) => `(string,string,bytes32,bytes32,bytes32,uint16,uint16,uint16[${alloc}],address,${PAY},address[],uint256,address,uint256,${devLock ? '(uint16,uint32,uint32,uint16),' : ''}uint256,bytes32,uint256,uint256)`;
const rows = [
  // [where, doc value, label, computed, source]
  ['A.1', '0x7c13a140', 'BadDevLock()', esel('ArgusV6Portal', 'BadDevLock'), 'vendored Portal'],
  ['A.1', '0xdcefb266', 'DevLockWithoutBuy()', esel('ArgusV6Portal', 'DevLockWithoutBuy'), 'vendored Portal'],
  ['A.1', '0x5f0c9684', 'DevLockTransferFailed()', src('DevLockTransferFailed()'), 'LaunchMath source :94 (not vendored)'],
  ['A.1', '0x24775e06', 'SafeCastOverflowedUintToInt(uint256)', esel('ArgusV6Portal', 'SafeCastOverflowedUintToInt'), 'vendored Portal'],
  ...[['CountOutOfRange', '0x9720a2ab'], ['IntervalOutOfRange', '0xa308282c'], ['FirstUnlockTooSoon', '0xb05f3990'], ['EndTooSoon', '0xeb32a05c'], ['EndTooFar', '0x238c04da'],
      ['ZeroAddress', '0xd92e233d'], ['BeneficiaryIsVault', '0xe93d06e7'], ['NothingReceived', '0xb5c74a27'], ['AmountBelowCount', '0xb62ee28a'], ['AmountTooLarge', '0x08083b2a'],
      ['NothingToRelease', '0xd79fffd8'], ['BalanceBelowLocked', '0x184b4bb3'], ['ReentrancyGuardReentrantCall', '0x3ee5aeb5'], ['NotSweeper', '0xb560aa7b'], ['ExceedsSweepable', '0x6747bc74'], ['ZeroAmount', '0x1f2a2005'],
      ['SafeERC20FailedOperation', '0x5274afe7']]
    .map(([n, v]) => ['A.2', v, formatAbiItem(item('ArgusV6VestingVault', 'error', n)).replace(/^error /, ''), esel('ArgusV6VestingVault', n), 'vendored VestingVault']),
  ['A.2', '0xd92e233d', 'Portal ZeroAddress() (same selector)', esel('ArgusV6Portal', 'ZeroAddress'), 'vendored Portal'],
  ['A.3', '0x6500431a', 'IdentityLaunchNotTakeoverEligible(address)', esel('ArgusV6TakeoverDesk', 'IdentityLaunchNotTakeoverEligible'), 'vendored TakeoverDesk'],
  ['A.3', '0x65f93275', 'DuplicateWiredAddress(address)', esel('ArgusV6Portal', 'DuplicateWiredAddress'), 'vendored Portal'],
  ['B.1', '0xcd922998', 'launchDigest(LaunchParams,address,address,uint256,uint256) (library, struct by name)', src('launchDigest(LaunchParams,address,address,uint256,uint256)'), 'LaunchMath source :189 (file-level struct)'],
  ['B.1', '0xada931b5', 'launchDigest(<tuple>,address,address,uint256,uint256), plain tuple, CURRENT struct', src(`launchDigest(${LP(4, true)},address,address,uint256,uint256)`), 'Types source :96-116'],
  ['B.1 (history)', '0xd757df6e', 'launchDigest plain tuple, uint16[5], no devLock (pre-lane-removal)', src(`launchDigest(${LP(5, false)},address,address,uint256,uint256)`), 'struct before the lane removal'],
  ['§1.1/§1.4/§6.1/§7', '0x78a639da', 'previewTerms(address,uint16,uint16,uint16[4])', fsel('ArgusV6Portal', 'previewTerms'), 'vendored Portal'],
  ['§1.4 was', '0x81c219cc', 'previewTerms(address,uint16,uint16,uint16[5]) (old)', src('previewTerms(address,uint16,uint16,uint16[5])'), 'old shape'],
  ['§1.1/§6.1/§7', '0xbeab4017325c44f2a1b045bfaae7f7b9beb9852acc7ebbe0a1620cb79dc24a4c', 'Launched topic0', topic('ArgusV6Portal', 'Launched'), 'vendored Portal'],
  ['§1.1', '0xb695ac4a…8b69', 'OpeningBuy topic0', topic('ArgusV6Portal', 'OpeningBuy'), 'vendored Portal'],
  ['§1.4/§6.1/§7', '0x5c093a86', 'launch(LaunchParams)', fsel('ArgusV6Portal', 'launch'), 'vendored Portal'],
  ['§1.4/§6.1/§7', '0x4ec8cc7f', 'launchWithPermit(LaunchParams,PermitData)', fsel('ArgusV6Portal', 'launchWithPermit'), 'vendored Portal'],
  ['§1.4 was', '0xe4bb3709', 'launch, uint16[4], no devLock (lane removal)', src(`launch(${LP(4, false)})`), 'old shape'],
  ['§1.4 was', '0x59a8d3e5', 'launch, uint16[5], no devLock', src(`launch(${LP(5, false)})`), 'old shape'],
  ['§1.4 was', '0xad996317', 'launchWithPermit, uint16[4], no devLock', src(`launchWithPermit(${LP(4, false)},(address,uint256,bytes))`), 'old shape'],
  ['§1.4 was', '0xe1616dda', 'launchWithPermit, uint16[5], no devLock', src(`launchWithPermit(${LP(5, false)},(address,uint256,bytes))`), 'old shape'],
  ...[['lock', '0x657f2413'], ['release', '0x37bdc99b'], ['releaseMany', '0x0715139b'], ['checkSchedule', '0xcbf22138'], ['getLock', '0xd68f4dd1'], ['releasable', '0xe4bf01a8'],
      ['vestedAt', '0xccc42e26'], ['lockedTotal', '0x0e4ac0b8'], ['locksOf', '0xe991d21d'], ['lockCountOf', '0x15e7c79d'], ['lockCount', '0x9b10b6f5'], ['sweepable', '0xf62c6cc3'],
      ['exclusionStatus', '0x2ac53358'], ['sweeper', '0x9189a59e']]
    .map(([n, v]) => ['§1.3', v, formatAbiItem(item('ArgusV6VestingVault', 'function', n)).replace(/^function /, ''), fsel('ArgusV6VestingVault', n), 'vendored VestingVault']),
  ...[['Locked', '0x0f3475a9968a25c3ab9337f554dd8a8c2b7502fa723d021ae46330b62cd4b043'], ['Released', '0xb1b9258bbacb7a165db855862dffc472df9f7de7e998193f11f7f00f5ba37d01'], ['SurplusSwept', '0x94c7777c4aa29b0a4126c52f259837bf8d876b6e0692e903f3d260ba2a8f09fd']]
    .map(([n, v]) => ['§1.3/§6.1', v, `${n} topic0`, topic('ArgusV6VestingVault', n), 'vendored VestingVault']),
  ['§1.3', '0xeb6fe444…0604', 'keccak256("argus.portal9.v1:VestingVault") (salt)', keccak256(toHex('argus.portal9.v1:VestingVault')), 'string hash'],
];
const same = (doc, got) => doc.includes('…') ? got.startsWith(doc.split('…')[0]) && got.endsWith(doc.split('…')[1]) : doc === got;
let wrong = 0, checked = 0;
for (const c of Object.keys(cache)) for (const e of cache[c].filter(x => x.type === 'error')) if (esel(c, e.name, formatAbiItem(e).replace(/^error /, '')) !== esel2(c, e.name)) throw Error('selector paths disagree ' + e.name);
for (const [w, doc, label, got, source] of rows) {
  const ok = doc === '(missing)' ? null : same(doc.toLowerCase(), got.toLowerCase());
  if (ok !== null) { checked++; if (!ok) wrong++; }
  console.log(`${ok === null ? 'MISSING' : ok ? 'ok     ' : 'WRONG  '} ${w.padEnd(18)} ${label.padEnd(70)} doc ${doc.padEnd(16)} computed ${got.length > 20 && doc.length < 20 ? got.slice(0, 10) + '…' + got.slice(-4) : got}  [${source}]`);
}
const pins = JSON.parse(execFileSync('git', ['-C', REPO, 'show', `${REF}:keeper/abi/p9/PINS.json`], { encoding: 'utf8' }));
const pinValues = Object.values(pins).flatMap(v => Object.values(v));
const pinCounts = { functions: pinValues.filter(v => v.length === 10).length, events: pinValues.filter(v => v.length === 66).length, other: pinValues.filter(v => v.length !== 10 && v.length !== 66).length };
const vaultErrors = (cache.ArgusV6VestingVault).filter(x => x.type === 'error').length;
console.log(JSON.stringify({ checked, wrong, missing: rows.filter(r => r[1] === '(missing)').map(r => r[2]), vaultErrorsInVendoredAbi: vaultErrors, pins: pinCounts }));
process.exitCode = wrong ? 1 : 0;
