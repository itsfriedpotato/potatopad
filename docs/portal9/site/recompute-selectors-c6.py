# Run C6 (2026-10-19): recompute every selector, error selector and event topic that SITE_SPEC_FOR_POTATO.md and
# Appendices A and B quote, from the finished build of `portal9/audit-final-1` at 45f3f996 (`contracts-portal9/out`,
# its sources keccak-identical to that commit's `src/`), with `cast sig` / `cast sig-event`. Nothing is built or sent.
# Supersedes recompute-selectors.mjs (audit round 2, vendored keeper ABIs at e8faa2af, which predate AF-121).
#
#   OUT=<checkout of portal9/audit-final-1>/contracts-portal9/out python3 docs/portal9/site/recompute-selectors-c6.py
#
# Run C7 (2026-10-21) adds the values the docs give in full (topics, the vault salt, USDC, the rehearsal Safe,
# LaunchMath's predictions, the PoolManager; item 4 adds the chain ID and the Universal Router), read from the
# contracts branch with `git show` (REF, default 3fe7f7b7) and required to appear in full in the docs, and a check that
# no hex value in the three spec files is shortened.
#
# Each line: ok / DIFF / NEW, the item, the canonical signature from the ABI, the computed value, the value in the docs
# (after run C6), and for functions the artifact's own methodIdentifiers entry as a cross-check. Historical "was"
# values are hashed from their signature text (they are not in the ABI) in the second block.
import json, os, subprocess, sys
OUT = os.environ.get('OUT', os.path.expanduser('~/argus/p9-af-contracts/contracts-portal9/out'))
def abi(c, f=None):
    j = json.load(open(f'{OUT}/{f or c}.sol/{c}.json')); return j['abi'], j.get('methodIdentifiers', {})
def t(p):
    if p['type'].startswith('tuple'): return '(' + ','.join(t(x) for x in p['components']) + ')' + p['type'][5:]
    return p['type']
def sig(x): return f"{x['name']}({','.join(t(i) for i in x['inputs'])})"
def get(c, kind, name, f=None):
    a, mi = abi(c, f); hits = [x for x in a if x['type'] == kind and x['name'] == name]
    if len(hits) != 1: raise SystemExit(f'{c}.{name}: {len(hits)} hits')
    return hits[0], mi
def cast(*a): return subprocess.run(['cast', *a], capture_output=True, text=True, check=True).stdout.strip()
def fn(c, name, f=None):
    x, mi = get(c, 'function', name, f); s = sig(x); v = cast('sig', s)
    m = [k for k in mi if k.startswith(name + '(')]
    chk = ('mi=' + ('0x' + mi[m[0]] if m else '?')) if m else ''
    return s, v, chk
def er(c, name, f=None):
    x, _ = get(c, 'error', name, f); s = sig(x); return s, cast('sig', s), ''
def ev(c, name, f=None):
    x, _ = get(c, 'event', name, f); s = sig(x); return s, cast('sig-event', s), ''
rows = []
def R(doc, label, r): rows.append((doc, label, *r))
P='ArgusV6Portal'; V='ArgusV6VestingVault'; L='ArgusV6LaunchMath'
R('0x5c093a86','launch', fn(P,'launch'))
R('0x4ec8cc7f','launchWithPermit', fn(P,'launchWithPermit'))
R('0x78a639da','previewTerms', fn(P,'previewTerms'))
R('0x9ad211c1348d630e40d203775284d9a4f7fb8a8fd5afc7395c3525bbcd210c73','Launched (20 data words, launcher last; AF-121)', ev(P,'Launched'))
R('0xb695ac4af2b34c8481e16007ca9268230c5943047ca4f2a9267803c5657a8b69','OpeningBuy (full since run C7)', ev(P,'OpeningBuy'))
R('0x7c13a140','BadDevLock', er(P,'BadDevLock'))
R('0xdcefb266','DevLockWithoutBuy', er(P,'DevLockWithoutBuy'))
R('0x24775e06','SafeCastOverflowedUintToInt (Portal)', er(P,'SafeCastOverflowedUintToInt'))
R('0xd92e233d','ZeroAddress (Portal)', er(P,'ZeroAddress'))
R('0x65f93275','DuplicateWiredAddress', er(P,'DuplicateWiredAddress'))
R('0x2be2bdbd','ContractLauncherWithoutWallet (new, AF-101)', er(P,'ContractLauncherWithoutWallet'))
R('0x24775e06','SafeCastOverflowedUintToInt (Zap, AF-103)', er('ArgusV6Zap','SafeCastOverflowedUintToInt'))
R('0x5f0c9684','DevLockTransferFailed (LaunchMath)', er(L,'DevLockTransferFailed'))
# launchDigest: a library function; its selector names the file-level struct (`LaunchParams`), so the ABI tuple
# hash is not it. The artifact's methodIdentifiers carries the library selector; cast sig of the named form below.
R('0xcd922998','launchDigest (LaunchMath; library selector = methodIdentifiers)', fn(L,'launchDigest'))
R('0x6500431a','IdentityLaunchNotTakeoverEligible', er('ArgusV6TakeoverDesk','IdentityLaunchNotTakeoverEligible'))
for d,n in [('0x657f2413','lock'),('0x37bdc99b','release'),('0x0715139b','releaseMany'),('0xcbf22138','checkSchedule'),('0xd68f4dd1','getLock'),('0xe4bf01a8','releasable'),('0xccc42e26','vestedAt'),('0x0e4ac0b8','lockedTotal'),('0xe991d21d','locksOf'),('0x15e7c79d','lockCountOf'),('0x9b10b6f5','lockCount'),('0xf62c6cc3','sweepable'),('0x2ac53358','exclusionStatus'),('0x9189a59e','sweeper')]:
    R(d,n,fn(V,n))
for d,n in [('0x0f3475a9968a25c3ab9337f554dd8a8c2b7502fa723d021ae46330b62cd4b043','Locked'),('0xb1b9258bbacb7a165db855862dffc472df9f7de7e998193f11f7f00f5ba37d01','Released'),('0x94c7777c4aa29b0a4126c52f259837bf8d876b6e0692e903f3d260ba2a8f09fd','SurplusSwept')]:
    R(d,n,ev(V,n))
for n,d in [('CountOutOfRange','0x9720a2ab'),('IntervalOutOfRange','0xa308282c'),('FirstUnlockTooSoon','0xb05f3990'),('EndTooSoon','0xeb32a05c'),('EndTooFar','0x238c04da'),('ZeroAddress','0xd92e233d'),('BeneficiaryIsVault','0xe93d06e7'),('NothingReceived','0xb5c74a27'),('AmountBelowCount','0xb62ee28a'),('AmountTooLarge','0x08083b2a'),('NothingToRelease','0xd79fffd8'),('BalanceBelowLocked','0x184b4bb3'),('ReentrancyGuardReentrantCall','0x3ee5aeb5'),('NotSweeper','0xb560aa7b'),('ExceedsSweepable','0x6747bc74'),('ZeroAmount','0x1f2a2005'),('SafeERC20FailedOperation','0x5274afe7')]:
    R(d,n+' (vault)',er(V,n))
# BundleCrossedTheBond must be gone
for c in [P,'IArgusV6Portal',L]:
    a,_=abi(c); print(c,'BundleCrossedTheBond' , any(x.get('name')=='BundleCrossedTheBond' for x in a))
bad = 0
for doc,label,s,v,chk in rows:
    hit = v==doc or (('…' in doc) and v.startswith(doc.split('…')[0]) and v.endswith(doc.split('…')[1]))
    if label.startswith('launchDigest'): hit = chk == 'mi=' + doc
    bad += not hit
    print('ok   ' if hit else 'DIFF ', label, '|', s, '|', v, '| doc', doc, chk)
LP = lambda alloc, dl: f"(string,string,bytes32,bytes32,bytes32,uint16,uint16,uint16[{alloc}],address,(uint8,address,(address,uint16)[],bytes32,uint256),address[],uint256,address,uint256,{'(uint16,uint32,uint32,uint16),' if dl else ''}uint256,bytes32,uint256,uint256)"
PD = '(address,uint256,bytes)'
HIST = [('0xcd922998', 'launchDigest(LaunchParams,address,address,uint256,uint256)', 'sig'),
        ('0xada931b5', f'launchDigest({LP(4,True)},address,address,uint256,uint256)', 'sig'),
        ('0xd757df6e', f'launchDigest({LP(5,False)},address,address,uint256,uint256)', 'sig'),
        ('0xe4bb3709', f'launch({LP(4,False)})', 'sig'), ('0x59a8d3e5', f'launch({LP(5,False)})', 'sig'),
        ('0xad996317', f'launchWithPermit({LP(4,False)},{PD})', 'sig'), ('0xe1616dda', f'launchWithPermit({LP(5,False)},{PD})', 'sig'),
        ('0x81c219cc', 'previewTerms(address,uint16,uint16,uint16[5])', 'sig'),
        ('0xda817e19', 'IdentityLaunchNotTakeoverEligible()', 'sig'),
        ('0xbeab4017325c44f2a1b045bfaae7f7b9beb9852acc7ebbe0a1620cb79dc24a4c', 'Launched(address,address,address,bytes32,address,address,address,uint256,uint8,bytes32,bytes32,uint16,uint16,uint16[4],uint16,int24,int24,uint256,uint256)', 'sig-event')]
for doc, s, k in HIST:
    v = cast(k, s); bad += v != doc
    print('ok   ' if v == doc else 'DIFF ', 'was/text', '|', s[:60] + ('…' if len(s) > 60 else ''), '|', v, '| doc', doc)
v = cast('keccak', 'argus.portal9.v1:VestingVault'); SALT = '0xeb6fe444a546b08c048fa9870fae9a8dab0796980b8e20bbbb585ea7d8710604'
bad += v != SALT
print('ok   ' if v == SALT else 'DIFF ', 'vault salt (full since run C7)', '|', v, '| doc', SALT)
# Run C7 (2026-10-21): the values the docs now give in full, each read or computed from the contracts branch
# (`git show REF:<path>`, REF = 3fe7f7b7 by default, the repository being OUT's grandparent), and each required to
# appear, in full, in the site docs (this script's directory). Addresses compare case-insensitively; the docs give
# them as their source does.
import re
REPO = os.environ.get('REPO', os.path.dirname(os.path.dirname(os.path.abspath(OUT)))); REF = os.environ.get('REF', '3fe7f7b7')
def show(path): return subprocess.run(['git', '-C', REPO, 'show', f'{REF}:{path}'], capture_output=True, text=True, check=True).stdout
def grab(path, pat): m = re.search(pat, show(path)); return m.group(1) if m else '?'
HERE = os.path.dirname(os.path.abspath(__file__))
DOCS = ''.join(open(os.path.join(HERE, f)).read() for f in ('SITE_SPEC_FOR_POTATO.md', 'APPENDIX_A_ERRORS.md', 'APPENDIX_B_PR144_LOGIC.md'))
CFG = json.loads(show('docs/portal9/deploy/portal9-deploy-config.json'))
RPT = 'docs/portal9/PORTAL9_DEPLOY_SCRIPTS_REPORT.md'
FULL = [
    ('OpeningBuy topic0', cast('sig-event', 'OpeningBuy(address,address,uint256,uint256)'), '0xb695ac4af2b34c8481e16007ca9268230c5943047ca4f2a9267803c5657a8b69'),
    ('vault salt', cast('keccak', 'argus.portal9.v1:VestingVault'), SALT),
    ('Launched topic0 (AF-121)', ev(P, 'Launched')[1], '0x9ad211c1348d630e40d203775284d9a4f7fb8a8fd5afc7395c3525bbcd210c73'),
    ('vault Locked topic0', ev(V, 'Locked')[1], '0x0f3475a9968a25c3ab9337f554dd8a8c2b7502fa723d021ae46330b62cd4b043'),
    ('USDC (Portal.USDC)', grab('contracts-portal9/src/ArgusV6Portal.sol', r'address public constant USDC = (0x[0-9a-fA-F]{40})'), '0x3600000000000000000000000000000000000000'),
    ('USDC (LaunchMath.USDC)', grab('contracts-portal9/src/libraries/ArgusV6LaunchMath.sol', r'address internal constant USDC = (0x[0-9a-fA-F]{40})'), '0x3600000000000000000000000000000000000000'),
    ('USDC 18-decimal log address (spec v2.32 §8)', grab('docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.32_2026-10-19.md', r'one from\s+`(0x[0-9a-fA-F]{40})` \(18 decimals\)'), '0xfffffffffffffffffffffffffffffffffffffffe'),
    ('Permit2 (LaunchMath)', grab('contracts-portal9/src/libraries/ArgusV6LaunchMath.sol', r'PERMIT2 =\s*(?:IPermit2\()?(0x[0-9a-fA-F]{40})'), '0x000000000022D473030F116dDEE9F6B43aC78BA3'),
    ('rehearsal Safe (predicted-addresses .anvil)', grab('docs/portal9/deploy/portal9-predicted-addresses.anvil.json', r'"safe": "(0x[0-9a-fA-F]{40})"'), '0xA9BF19e95cD5a03ab4E7D8aa0b7f4F7e357395c5'),
    ('LaunchMath production prediction, run A5 (report §10)', grab(RPT, r'\| LaunchMath \| `0x[0-9a-fA-F]{40}` \| `(0x[0-9a-fA-F]{40})`'), '0xf7051538CcCB7225048c97A5aDBDC08733c84497'),
    ('LaunchMath production prediction, run A5b (report §11)', grab(RPT, r'\| LaunchMath \| `0xf7051538[0-9a-fA-F]{32}` \| `(0x[0-9a-fA-F]{40})`'), '0x4D6BdAcCC1FdcD5C8626367E4F2C62fD0Edf96b9'),
    ('LaunchMath production prediction, run A5c (report §12)', grab(RPT, r'\| LaunchMath \| `0x4D6BdAcC[0-9a-fA-F]{32}` \| `(0x[0-9a-fA-F]{40})`'), '0x50B1E69522704f0cec1b0Bf3f41D0e9a9DF1E916'),
    ('PoolManager (deploy config addresses.poolManager)', CFG['addresses']['poolManager'], '0x8366a39CC670B4001A1121B8F6A443A643e40951'),
    ('PoolManager (Portal9ArcConstants.POOL_MANAGER)', grab('contracts-portal9/script/Portal9ArcConstants.sol', r'POOL_MANAGER = (0x[0-9a-fA-F]{40})'), '0x8366a39CC670B4001A1121B8F6A443A643e40951'),
    ('Universal Router (deploy config addresses.universalRouter)', CFG['addresses']['universalRouter'], '0x4fcA4a51Ab4F23A7447b3284fBd7D73289A89Fb1'),
    ('Universal Router (Portal9ArcConstants.UNIVERSAL_ROUTER)', grab('contracts-portal9/script/Portal9ArcConstants.sol', r'UNIVERSAL_ROUTER = (0x[0-9a-fA-F]{40})'), '0x4fcA4a51Ab4F23A7447b3284fBd7D73289A89Fb1'),
    ('chain ID (deploy config chainId)', str(CFG['chainId']), 'Chain ID `5042`'),
    ('chain ID (Portal9ArcConstants.CHAIN_ID)', grab('contracts-portal9/script/Portal9ArcConstants.sol', r'CHAIN_ID = (\d+)'), 'Chain ID `5042`'),
]
for label, got, doc in FULL:
    want = doc.split('`')[1] if doc.startswith('Chain ID') else doc
    hit = got.lower() == want.lower() and doc in DOCS
    bad += not hit
    print('ok   ' if hit else 'DIFF ', 'C7 full', label, '|', got, '| doc', doc, '' if doc in DOCS else '(NOT IN DOCS)')
SHORT = re.findall(r'0x[0-9a-fA-F]+(?:…|\.\.\.)[0-9a-fA-F]*', DOCS)
bad += len(SHORT)
print('ok   ' if not SHORT else 'DIFF ', 'C7 no shortened hex value in the three spec files', SHORT)
print(f'{len(rows) + len(HIST) + 1 + len(FULL) + 1} checked, {bad} not matching')
