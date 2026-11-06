# Run C9 (2026-11-02): recompute every selector, error selector, event topic and venue kind that §2.6 of
# SITE_SPEC_FOR_POTATO.md quotes for the v4 quote add-on, and check the add-on's predicted addresses. A sibling of
# recompute-selectors-c6.py, which keeps checking the line's values (its 79 are unchanged). Nothing is built or sent.
#
#   python3 docs/portal9/site/recompute-selectors-c9.py            # checks
#   python3 docs/portal9/site/recompute-selectors-c9.py --table    # prints the spec's markdown table (§2.6.1)
#
# Environment (defaults in brackets):
#   ADDON_REPO [~/argus/p9-v4-addon]        a checkout of portal9/v4-quote-addon, with a finished build in
#                                           contracts-portal9-addon/out; read only
#   ADDON_REF  [da459cd1]                   the commit the build must match
#   LINE_OUT   [~/argus/p9-af-contracts/contracts-portal9/out]   the line's build (src identical to 3fe7f7b7's)
#   LINE_REPO  [the repository that holds LINE_OUT]; LINE_REF [3fe7f7b7]
#
# Each row: the canonical signature read from the ABI of the build, hashed with `cast sig` / `cast sig-event`, each
# function also compared with the artifact's own methodIdentifiers, and the value required in full in the spec.
# Provenance first: each of the add-on's four contracts' source keccak in the artifact's metadata must equal that file
# at ADDON_REF, and the same for the line's three contracts this script reads, at LINE_REF.
import json, os, re, subprocess, sys

ADDON_REPO = os.path.expanduser(os.environ.get('ADDON_REPO', '~/argus/p9-v4-addon'))
ADDON_REF = os.environ.get('ADDON_REF', 'da459cd1')
ADDON_OUT = os.path.join(ADDON_REPO, 'contracts-portal9-addon/out')
LINE_OUT = os.path.expanduser(os.environ.get('LINE_OUT', '~/argus/p9-af-contracts/contracts-portal9/out'))
LINE_REPO = os.path.expanduser(os.environ.get('LINE_REPO', os.path.dirname(os.path.dirname(os.path.abspath(LINE_OUT)))))
LINE_REF = os.environ.get('LINE_REF', '3fe7f7b7')
HERE = os.path.dirname(os.path.abspath(__file__))


def cast(*a, inp=None):
    return subprocess.run(['cast', *a], input=inp, capture_output=True, text=True, check=True).stdout.strip()


def art(out, c, f=None):
    return json.load(open(f'{out}/{f or c}.sol/{c}.json'))


def t(p):
    if p['type'].startswith('tuple'):
        return '(' + ','.join(t(x) for x in p['components']) + ')' + p['type'][5:]
    return p['type']


def sig(x):
    return f"{x['name']}({','.join(t(i) for i in x['inputs'])})"


def rets(x):
    return ','.join(t(o) for o in x.get('outputs', []))


rows = []
bad = 0


def row(out, contract, kind, name, why, f=None, overload=None):
    """One ABI item of a built contract: signature from the ABI, value from cast."""
    global bad
    j = art(out, contract, f)
    hits = [x for x in j['abi'] if x['type'] == kind and x.get('name') == name]
    if overload is not None:
        hits = [x for x in hits if sig(x) == overload]
    if len(hits) != 1:
        raise SystemExit(f'{contract}.{name}: {len(hits)} {kind} hits')
    x = hits[0]
    s = sig(x)
    v = cast('sig-event' if kind == 'event' else 'sig', s)
    if kind == 'function':
        mi = j.get('methodIdentifiers', {}).get(s)
        if mi is None or '0x' + mi != v:
            bad += 1
            print('DIFF ', contract, s, v, 'methodIdentifiers', mi)
    rows.append((contract, kind, s, v, rets(x) if kind == 'function' else '', why))


REC, RREAD, FEED, SREAD = ('ArgusV6V4PriceRecorder', 'ArgusV6V4RecordedTwapReader', 'ArgusV6SafePriceFeed',
                           'ArgusV6SafePriceReader')
REG, POR, ZAP, BSK = 'ArgusV6QuoteRegistry', 'ArgusV6Portal', 'ArgusV6Zap', 'ArgusV6Basket'


def provenance(out, repo, ref, prefix, contracts):
    global bad
    for c in contracts:
        m = art(out, c)['metadata']
        m = m if isinstance(m, dict) else json.loads(m)
        target = list(m['settings']['compilationTarget'].keys())[0]
        want = m['sources'][target]['keccak256']
        src = subprocess.run(['git', '-C', repo, 'show', f'{ref}:{prefix}{target}'], capture_output=True, check=True).stdout
        got = cast('keccak', inp=src.decode())
        same = want == got
        bad += not same
        print('ok   ' if same else 'DIFF ', 'build matches', ref, target, got)


provenance(ADDON_OUT, ADDON_REPO, ADDON_REF, 'contracts-portal9-addon/', [REC, RREAD, FEED, SREAD])
provenance(LINE_OUT, LINE_REPO, LINE_REF, 'contracts-portal9/', [REG, POR, ZAP, BSK])

# ---- the registry's views and events (the line's; unchanged by the add-on)
for n, w in [('admitted', 'the quote list'), ('revoked', 'the quote list'), ('kind', 'TOKEN or BASKET'),
             ('isUsd', 'a USD quote has no pools'), ('decimals', 'PriceRead.quoteDecimals'),
             ('pricePools', 'the price source'), ('priceUsd', 'pricing or not'),
             ('priceSourceHash', 'the launch preview'), ('priceVenues', 'the address check'),
             ('priceReader', 'the address check'), ('isPriceReader', 'a replaced reader'),
             ('basketParts', 'a basket, by constituent')]:
    row(LINE_OUT, REG, 'function', n, w)
for n, w in [('QuoteAdmitted', 'the quote list'), ('QuoteRevokedSet', 'the quote list'),
             ('PricePoolsSet', 'a re-point: old and new hash'), ('PriceReaderSet', 'the add-on enabled'),
             ('PriceVenueSet', 'the add-on enabled')]:
    row(LINE_OUT, REG, 'event', n, w)
# ---- the Portal
for n, w in [('previewTerms', 'the price used, the terms hash'), ('quoteRegistry', 'the registry'),
             ('launches', 'a Portal 9 quote: its hook and pool'), ('isPortal9Launch', 'an Argus token')]:
    row(LINE_OUT, POR, 'function', n, w)
for n, w in [('PriceUnavailable', 'launch refused'), ('TermsChanged', 'preview out of date'),
             ('QuoteNotAdmitted', 'launch refused'), ('QuoteRevoked', 'launch refused'),
             ('SeedTooExpensive', 'seed above the bound')]:
    row(LINE_OUT, POR, 'error', n, w)
# ---- the Zap and the basket
row(LINE_OUT, ZAP, 'function', 'isWhitelisted', 'a Zap leg')
for n, w in [('mint', 'mint'), ('redeem', 'redeem'), ('amountsFor', 'what mint pulls, what redeem pays'),
             ('constituents', 'the composition'), ('unitAmounts', 'the composition')]:
    row(LINE_OUT, BSK, 'function', n, w)
row(LINE_OUT, BSK, 'error', 'Undercollateralised', 'a mint refused')

# ---- the recorder (M3)
for n, w in [('feed', 'band, maxAge, index, nativeCounter'), ('observation', 'the last sample: ts, liq'),
             ('keyOf', 'the pool key: the route'), ('assetOfPool', 'pool id to asset'),
             ('consult', 'tooling; the reader calls it'), ('isKeeper', 'operators'), ('portal', 'the address check'),
             ('poolManager', 'the address check'), ('usdc', 'the address check'), ('safe', 'the address check')]:
    row(ADDON_OUT, REC, 'function', n, w)
for n, w in [('UnknownFeed', 'no feed'), ('WindowTooThin', 'bad feed setting'), ('ShortHistory', 'history short'),
             ('Stale', 'feed stale'), ('TooFewSamples', 'too few samples'), ('LiquidityBelowFloor', 'latest liquidity'),
             ('WindowLiquidityBelowFloor', 'window liquidity')]:
    row(ADDON_OUT, REC, 'error', n, w)
for n, w in [('FeedAdded', 'indexed'), ('FeedParamsSet', 'indexed'), ('BandSet', 'indexed'), ('FeedRemoved', 'indexed'),
             ('KeeperSet', 'indexed'), ('NamedHookSet', 'indexed'), ('Sampled', 'NOT indexed')]:
    row(ADDON_OUT, REC, 'event', n, w)
# ---- the recorded reader (M3)
for n, w in [('read', 'the refusal'), ('venueKind', 'the address check'), ('currentPriceOnly', 'the address check')]:
    row(ADDON_OUT, RREAD, 'function', n, w)
for n, w in [('BandNotSet', 'no band'), ('OutsideBand', 'outside the band'), ('LiquidityTooLow', 'route floor'),
             ('NoPrice', 'no price'), ('BadWindow', 'bad window'), ('PoolNotConfirmed', 'no pool')]:
    row(ADDON_OUT, RREAD, 'error', n, w)
# ---- the feed (M1)
for n, w in [('priceOf', 'value and expiry'), ('usdc', 'the address check'), ('safe', 'the address check'),
             ('maxExpirySpan', 'operators')]:
    row(ADDON_OUT, FEED, 'function', n, w)
for n, w in [('PriceSet', 'indexed'), ('PriceCleared', 'indexed')]:
    row(ADDON_OUT, FEED, 'event', n, w)
# ---- the Safe reader (M1)
for n, w in [('read', 'the refusal'), ('venueKind', 'the address check'), ('currentPriceOnly', 'the address check')]:
    row(ADDON_OUT, SREAD, 'function', n, w)
row(ADDON_OUT, SREAD, 'error', 'Expired', 'expired')

# ---- the Universal Router and v4-periphery (the line's lib, as the two-hop fork test builds it)
LIB = os.path.join(LINE_REPO, 'contracts-portal9/lib/v4-periphery/src')
router_text = {
    'execute(bytes,bytes[],uint256)': ('function', 'the send, and the quote under an impossible floor'),
    'V4TooLittleReceived(uint256,uint256)': ('error', 'the quote and the floor'),
}
for s, (k, w) in router_text.items():
    rows.append(('Universal Router', k, s, cast('sig', s), '', w))
v4 = open(os.path.join(LIB, 'V4Router.sol')).read() + open(os.path.join(LIB, 'interfaces/IV4Router.sol')).read()
actions = open(os.path.join(LIB, 'libraries/Actions.sol')).read()
for name, want in [('SWAP_EXACT_IN', '0x07'), ('SETTLE_ALL', '0x0c'), ('TAKE_ALL', '0x0f')]:
    m = re.search(rf'uint256 internal constant {name} = (0x[0-9a-f]+);', actions)
    same = bool(m) and m.group(1) == want
    bad += not same
    print('ok   ' if same else 'DIFF ', 'Actions', name, m.group(1) if m else '?', 'doc', want)
shape = re.search(r'struct ExactInputParams \{(.*?)\}', v4, re.S).group(1)
fields = [ln.split()[-1].rstrip(';') for ln in shape.strip().splitlines()]
want_fields = ['currencyIn', 'path', 'minHopPriceX36', 'amountIn', 'amountOutMinimum']
bad += fields != want_fields
print('ok   ' if fields == want_fields else 'DIFF ', 'ExactInputParams', fields)

# ---- the venue kinds, as bytes32, each from its source's text
KINDS = {}
for name, path, repo, ref, pat in [
    ('V4_RECORDED_TWAP', 'contracts-portal9-addon/src/ArgusV6V4RecordedTwapReader.sol', ADDON_REPO, ADDON_REF, r'KIND = "(\w+)"'),
    ('SAFE_SET_PRICE', 'contracts-portal9-addon/src/ArgusV6SafePriceReader.sol', ADDON_REPO, ADDON_REF, r'KIND = "(\w+)"'),
]:
    text = subprocess.run(['git', '-C', repo, 'show', f'{ref}:{path}'], capture_output=True, text=True, check=True).stdout
    m = re.search(pat, text)
    same = bool(m) and m.group(1) == name
    bad += not same
    KINDS[name] = cast('format-bytes32-string', name)
    print('ok   ' if same else 'DIFF ', 'kind', name, KINDS[name])
line_kinds = subprocess.run(['git', '-C', LINE_REPO, 'show', f'{LINE_REF}:contracts-portal9/src/libraries/ArgusV6PriceVenueKinds.sol'],
                            capture_output=True, text=True).stdout
for name in ('UNI_V3_TWAP', 'AERO_LITE_TWAP', 'UNI_V4_SPOT'):
    same = f'"{name}"' in line_kinds
    bad += not same
    KINDS[name] = cast('format-bytes32-string', name)
    print('ok   ' if same else 'DIFF ', 'kind', name, KINDS[name])

# ---- the markdown table for the spec
if '--table' in sys.argv:
    print('| Contract | Kind | Signature | Selector / topic0 | Returns | Why the site needs it |')
    print('|---|---|---|---|---|---|')
    for c, k, s, v, r, w in rows:
        print(f"| `{c}` | {k} | `{s}` | `{v}` | {'`(' + r + ')`' if r else ''} | {w} |")
    print()
    for n, v in KINDS.items():
        print(f'| `{n}` | `{v}` |')
    sys.exit(0)

# ---- every value in full in the spec
SPEC = open(os.path.join(HERE, 'SITE_SPEC_FOR_POTATO.md')).read()
for c, k, s, v, r, w in rows:
    hit = v in SPEC and f'`{s}`' in SPEC
    bad += not hit
    print('ok   ' if hit else 'DIFF ', c, k, s, v, '' if hit else '(NOT IN SPEC)')
for n, v in KINDS.items():
    hit = v in SPEC
    bad += not hit
    print('ok   ' if hit else 'DIFF ', 'kind in spec', n, v)

# ---- the add-on's predicted file at ADDON_REF (the rehearsal's; production comes from `predict --production`)
pf = json.loads(subprocess.run(['git', '-C', ADDON_REPO, 'show', f'{ADDON_REF}:docs/portal9/addon/addon-predicted-addresses.anvil.json'],
                               capture_output=True, text=True, check=True).stdout)
for c in (REC, RREAD, FEED, SREAD):
    a = pf['contracts'][c]['address']
    h = pf['contracts'][c]['runtimeCodeHash']
    salt = pf['contracts'][c]['salt']
    want_salt = cast('keccak', f'argus.portal9.addon.v1:{c}')
    hit = a in SPEC and salt == want_salt
    bad += not hit
    print('ok   ' if hit else 'DIFF ', 'predicted', c, a, 'salt', 'matches' if salt == want_salt else 'DIFFERS', '' if a in SPEC else '(NOT IN SPEC)')
for label, v in [('create2 deployer', pf['create2Deployer'])]:
    hit = v in SPEC
    bad += not hit
    print('ok   ' if hit else 'DIFF ', label, v)

n = len(rows) + len(KINDS)
print(f'{n} add-on and line values checked (plus provenance, the router actions and the predicted file), {bad} not matching')
sys.exit(1 if bad else 0)
