"""Arc mainnet's known infrastructure addresses, and the config checks that pin a deploy config to them (2026-10-06 (i),
pre-handoff Lows 11 and 13). Python 3 standard library only; offline (one file read: the canary script's Permit2).

Used by preflight.py (offline problems) and tools/portal9-deploy (refused before every subcommand). Neither the forge
gate (`_requireReady`, script/Portal9DeployBase.sol) nor the checker compares these values to constants: they read
them from the config. A config edited to another router, PoolManager or USDC therefore deploys and checks green
against itself; this module is the guard in front of that.

Sources (each value is copied from one, and test_arc_constants.py re-reads the source):
  SPEC_HEADER   docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.26_2026-10-06.md, header table, row "Chain": PoolManager,
                PositionManager, Permit2, Universal Router.
  SPEC_USDC     the same spec, §3 Definitions, "Quote:" (and §8, "Arc USDC logs Transfer twice"): USDC 0x3600…0000.
  SPEC_CREATE2  the same spec, §10 (and §13 X3): the canonical CREATE2 deployer.
  measure.py    the quote tokens, venue factories, price pools (TWAP pool addresses; each v4 pool's full key and id),
                the DEX factories and their kind ids, the standard baskets' constituents and the Zap whitelist (its constants are what `--write` emits; spec §6.8
                R-QR-3 / R-QR-4, §6.7 R-LC-3).
"""
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from rpc import keccak256  # noqa: E402
import measure  # noqa: E402  (constants only; its main() runs only as a script)

REPO = os.path.dirname(os.path.dirname(HERE))
SPEC = os.path.join(REPO, "docs", "portal9", "ARGUS_PORTAL9_PRD_FINAL_v2.26_2026-10-06.md")
CANARY_SCRIPT = os.path.join(REPO, "contracts-portal9", "script", "CanaryPortal9.s.sol")

SPEC_HEADER = "spec v2.26 header, row Chain"
SPEC_USDC = "spec v2.26 §3 Definitions, Quote"
SPEC_CREATE2 = "spec v2.26 §10 / §13 X3"

POOL_MANAGER = "0x8366a39CC670B4001A1121B8F6A443A643e40951"
POSITION_MANAGER = "0x6049c9a0e26405C0985f9E3685C87d0aE917f82B"
PERMIT2 = "0x000000000022D473030F116dDEE9F6B43aC78BA3"
UNIVERSAL_ROUTER = "0x4fcA4a51Ab4F23A7447b3284fBd7D73289A89Fb1"
USDC = "0x3600000000000000000000000000000000000000"
CREATE2_DEPLOYER = "0x4e59b44847b379578588920ca78fbf26c0b4956c"

# config path -> (the known value, its source). Compared case-insensitively; the case is checked by eip55_problems.
FIXED = {
    ".addresses.poolManager": (POOL_MANAGER, SPEC_HEADER),
    ".addresses.positionManager": (POSITION_MANAGER, SPEC_HEADER),
    ".addresses.universalRouter": (UNIVERSAL_ROUTER, SPEC_HEADER),
    ".deploy.usdc": (USDC, SPEC_USDC),
    ".addresses.create2Deployer": (CREATE2_DEPLOYER, SPEC_CREATE2),
    ".addresses.argusFeeOnTransferException": (measure.ARGUS_TOKEN, "measure.py ARGUS_TOKEN"),
}
VENUE_FACTORY = {kind: factory for kind, factory in measure.VENUE.values()}  # UNI_V3_TWAP / AERO_LITE_TWAP / UNI_V4_SPOT
DEX_FACTORY = {"V3_FEE": measure.UNI_V3_FACTORY, "CL_TICKSPACING": measure.AERO_LITE_FACTORY, "V2": measure.UNI_V2_FACTORY}
DEX_KIND_ID = {"V2": 0, "V3_FEE": 1, "CL_TICKSPACING": 2}  # ArgusV6Types VenueKind, as measure.py writes kindId
ZERO = "0x" + "0" * 40

ADDRESS = re.compile(r"0x[0-9a-fA-F]{40}")
ADDRESS_ANY_PREFIX = re.compile(r"0[xX][0-9a-fA-F]{40}")


MAX_DEPTH = 64


class ConfigLoadError(ValueError):
    """The config file does not load cleanly (a duplicated key, not UTF-8, not JSON, nested too deep)."""


DuplicateKey = ConfigLoadError


def _no_duplicates(pairs):
    keys = [k for k, _ in pairs]
    dup = sorted({k for k in keys if keys.count(k) > 1})
    if dup:
        raise DuplicateKey(f"duplicate JSON key(s) {dup}: a reader may take either value")
    return dict(pairs)


def load_config(path):
    """The config, refusing a duplicated JSON key (round-1 I2: Python keeps the last value; forge's reader need not).
    Any file that does not load (not UTF-8, not JSON, nested too deep) is a DuplicateKey-class refusal too (round 2)."""
    try:
        with open(path, encoding="utf-8") as f:
            cfg = json.load(f, object_pairs_hook=_no_duplicates)
    except ConfigLoadError:
        raise
    except (UnicodeDecodeError, ValueError, RecursionError) as e:
        raise ConfigLoadError(f"the config does not load as JSON ({type(e).__name__}: {e})") from None
    stack = [(cfg, 1)]  # iterative: the checks walk recursively, so a config nested absurdly deep is refused here
    while stack:
        o, d = stack.pop()
        if d > MAX_DEPTH:
            raise ConfigLoadError(f"the config nests deeper than {MAX_DEPTH} levels (measure.py writes 7)")
        stack.extend((v, d + 1) for v in (o.values() if isinstance(o, dict) else o if isinstance(o, list) else ()))
    return cfg


def eip55(a):
    """The EIP-55 mixed-case checksum spelling of a 0x + 40-hex address."""
    h = a[2:].lower()
    k = keccak256(h.encode()).hex()
    return "0x" + "".join(c.upper() if c.isalpha() and int(k[i], 16) >= 8 else c for i, c in enumerate(h))


def _get(cfg, path):
    o = cfg
    for k in path.strip(".").split("."):
        if not isinstance(o, dict) or k not in o:
            return None
        o = o[k]
    return o


def _same(v, want):
    return isinstance(v, str) and v.lower() == want.lower()


def permit2_in_script(path=CANARY_SCRIPT):
    """The PERMIT2 constant the canary trade compiles in (the config has no Permit2 key), or None if not found or not
    declared exactly once. Comments are stripped first (round-1 I1: a commented-out declaration is not the constant)."""
    try:
        with open(path) as f:
            src = f.read()
    except OSError:
        return None
    src = re.sub(r"/\*.*?\*/", "", src, flags=re.S)
    src = re.sub(r"//[^\n]*", "", src)
    m = re.findall(r"address\s+internal\s+constant\s+PERMIT2\s*=\s*(0x[0-9a-fA-F]{40})\s*;", src)
    return m[0] if len(m) == 1 else None


def infra_problems(cfg, script=CANARY_SCRIPT):
    """Every infrastructure address in the config that is not Arc's known value (each with its source). A config whose
    shape the checks cannot read is one problem, never a traceback (round-1 L1)."""
    try:
        return _infra_problems(cfg, script)
    except (AttributeError, TypeError, KeyError, IndexError, ValueError) as e:
        return [f"the config's shape is not what measure.py writes ({type(e).__name__}: {e}); the known-value checks "
                "could not run"]


def _infra_problems(cfg, script):
    p = []
    add = p.append
    for path, (want, src) in FIXED.items():
        v = _get(cfg, path)
        if not _same(v, want):
            add(f"{path} is {v!r}, not Arc's {want} ({src})")
    got = permit2_in_script(script)
    if not _same(got, PERMIT2):
        add(f"{os.path.relpath(script, REPO)} PERMIT2 is {got!r}, not Arc's {PERMIT2} ({SPEC_HEADER})")
    quotes = cfg.get("quotes")
    if not isinstance(quotes, dict) or not quotes:
        add("quotes is absent or empty")
        quotes = {}
    elif set(quotes) != set(measure.QUOTES):  # round-1 M2 (Info): a removed or added quote
        add(f"quotes has {sorted(quotes)}, not measure.py's {sorted(measure.QUOTES)}")
    if cfg.get("quoteOrder") != measure.QUOTE_ORDER:  # round 2: the admission order and set (Portal9SafeBundle)
        add(f"quoteOrder is {cfg.get('quoteOrder')!r}, not measure.py's {measure.QUOTE_ORDER}")
    for sym, q in quotes.items():
        want = measure.QUOTES.get(sym)
        if want is None:
            add(f"quotes.{sym} is not a quote measure.py knows ({sorted(measure.QUOTES)})")
            continue
        v = q.get("address") if isinstance(q, dict) else None
        if not _same(v, want):
            add(f".quotes.{sym}.address is {v!r}, not {want} (measure.py QUOTES; USDC: {SPEC_USDC})")
        if not isinstance(q, dict):
            add(f".quotes.{sym} is not an object")
            continue
        # Round 2: the admission fields the Safe bundle sends (admitQuote), as measure.py writes them.
        fields = {"isUsd": sym == "USDC", "kind": "TOKEN", "admitAtDeploy": sym not in measure.NOT_AT_DEPLOY,
                  "flags": measure.FLAG_FEE_ON_TRANSFER if sym == "ARGUS" else 0,
                  "maxDeviationBps": measure.ROUTES[sym]["maxDeviationBps"] if sym in measure.ROUTES else 0}
        for k, w in fields.items():
            if type(q.get(k)) is not type(w) or q.get(k) != w:
                add(f".quotes.{sym}.{k} is {q.get(k)!r}, not {w!r} (measure.py)")
        routes = measure.ROUTES.get(sym, {"pools": []})["pools"]
        pools = q.get("pricePools", []) if isinstance(q, dict) else None
        if not isinstance(pools, list):
            add(f".quotes.{sym}.pricePools is not a list")
            continue
        if len(pools) != len(routes):
            add(f".quotes.{sym}.pricePools has {len(pools)} pool(s), not measure.py's {len(routes)} (ROUTES)")
            continue
        for i, ((venue, ref), pool) in enumerate(zip(routes, pools)):
            kind, factory = measure.VENUE[venue]
            at = f".quotes.{sym}.pricePools[{i}]"
            if not isinstance(pool, dict) or pool.get("venue") != kind:
                add(f"{at}.venue is {pool.get('venue') if isinstance(pool, dict) else pool!r}, not {kind} (ROUTES)")
                continue
            if not _same(pool.get("factory"), factory):
                add(f"{at}.factory is {pool.get('factory')!r}, not {factory} (measure.py VENUE)")
            key = pool.get("v4Key")
            key = key if isinstance(key, dict) else {}
            if venue == "V4":
                # Round-1 M1: forge builds the PoolKey from v4Key (Portal9SafeBundle._specs), not from poolId, so the
                # key itself is pinned: the currencies, fee and tick spacing measure.py derives, no hook, no address.
                fee, spacing = ref
                pid, c0, c1 = measure.v4_pool_id(measure.QUOTES[sym], fee, spacing)
                want_key = {"currency0": c0, "currency1": c1, "fee": fee, "tickSpacing": spacing, "hooks": ZERO}
                if not _same(pool.get("poolId"), measure.SPEC_V4_IDS.get(sym, "")) or not _same(pid, pool.get("poolId")):
                    add(f"{at}.poolId is {pool.get('poolId')!r}, not {measure.SPEC_V4_IDS.get(sym)} (SPEC_V4_IDS)")
                if not _same(pool.get("pool"), ZERO):
                    add(f"{at}.pool is {pool.get('pool')!r}, not the zero address (a v4 pool is keyed, not addressed)")
            else:
                want_key = {"currency0": ZERO, "currency1": ZERO, "fee": 0, "tickSpacing": 0, "hooks": ZERO}
                if not _same(pool.get("pool"), ref):
                    add(f"{at}.pool is {pool.get('pool')!r}, not {ref} (measure.py ROUTES)")
            for k, want in want_key.items():
                v = key.get(k)
                if not (_same(v, want) if isinstance(want, str) else (type(v) is int and v == want)):
                    add(f"{at}.v4Key.{k} is {v!r}, not {want!r} (measure.py ROUTES / v4_pool_id)")
            if set(key) != set(want_key):
                add(f"{at}.v4Key has keys {sorted(key)}, not {sorted(want_key)}")
    venues = cfg.get("priceVenues")
    if not isinstance(venues, list) or len(venues) != len(VENUE_FACTORY) or \
            {v.get("kind") for v in venues if isinstance(v, dict) and isinstance(v.get("kind"), str)} != set(VENUE_FACTORY):
        add(f"priceVenues does not list exactly the venues {sorted(VENUE_FACTORY)}, once each")
    for i, v in enumerate(venues if isinstance(venues, list) else []):
        want = VENUE_FACTORY.get(v.get("kind")) if isinstance(v, dict) else None
        if want and not _same(v.get("factory"), want):
            add(f".priceVenues[{i}].factory is {v.get('factory')!r}, not {want} ({v.get('kind')}, measure.py VENUE)")
    dex = (cfg.get("line") or {}).get("dexFactories")
    if not isinstance(dex, list) or len(dex) != len(DEX_FACTORY) or \
            {d.get("kind") for d in dex if isinstance(d, dict) and isinstance(d.get("kind"), str)} != set(DEX_FACTORY):
        add(f"line.dexFactories does not list exactly the kinds {sorted(DEX_FACTORY)}, once each")
    for i, d in enumerate(dex if isinstance(dex, list) else []):
        kind = d.get("kind") if isinstance(d, dict) else None
        want = DEX_FACTORY.get(kind) if isinstance(kind, str) else None
        if want and not _same(d.get("factory"), want):
            add(f".line.dexFactories[{i}].factory is {d.get('factory')!r}, not {want} ({kind}, measure.py)")
        if want and not (type(d.get("kindId")) is int and d.get("kindId") == DEX_KIND_ID[kind]):
            add(f".line.dexFactories[{i}].kindId is {d.get('kindId')!r}, not {DEX_KIND_ID[kind]} ({kind}; round-1 M2)")
    # Round-1 M2: the Safe bundles also send these to the chain (Portal9SafeBundle.s.sol: Zap.setPoolWhitelisted per
    # zapPoolWhitelist entry; approve(BasketFactory) per basket constituent address).
    want_baskets = [(sym, cs) for _, sym, cs in measure.STANDARD_BASKETS]
    baskets = cfg.get("baskets")
    got_baskets = [(b.get("symbol"), b.get("constituents")) for b in baskets if isinstance(b, dict)] \
        if isinstance(baskets, list) else None
    if got_baskets != want_baskets:
        add(f"baskets are {got_baskets!r}, not measure.py's STANDARD_BASKETS {want_baskets!r}")
    else:
        for i, (b, (sym, cs)) in enumerate(zip(baskets, want_baskets)):
            got = b.get("constituentAddresses")
            if not (isinstance(got, list) and len(got) == len(cs) and all(_same(g, measure.QUOTES[c])
                                                                           for g, c in zip(got, cs))):
                add(f".baskets[{i}].constituentAddresses is {got!r}, not {[measure.QUOTES[c] for c in cs]} ({sym})")
    want_zap = []
    for _, _, cs in measure.STANDARD_BASKETS:
        for c in cs:
            if c != "USDC" and measure.ROUTES[c]["pools"][0][1] not in want_zap:
                want_zap.append(measure.ROUTES[c]["pools"][0][1])
    zap = cfg.get("zapPoolWhitelist")
    if not (isinstance(zap, list) and len(zap) == len(want_zap) and all(_same(z, w) for z, w in zip(zap, want_zap))):
        add(f"zapPoolWhitelist is {zap!r}, not {want_zap} (each basket constituent's primary pool, measure.py)")
    return p


def walk(o, path=""):
    if isinstance(o, dict):
        for k, v in o.items():
            yield from walk(v, f"{path}.{k}")
    elif isinstance(o, list):
        for i, v in enumerate(o):
            yield from walk(v, f"{path}[{i}]")
    else:
        yield path, o


def eip55_problems(cfg):
    """(problems, notes). A mixed-case address must be its EIP-55 spelling: anything else is a typo the checksum caught.
    An all-lowercase (or all-uppercase) address carries no checksum: allowed, and listed as a note. Values only (the
    headCheck keys are pool ids and addresses measure.py writes in lower case)."""
    problems, notes = [], []
    for path, v in walk(cfg):
        if isinstance(v, str) and ADDRESS_ANY_PREFIX.fullmatch(v) and not v.startswith("0x"):
            problems.append(f"{path} {v} has an uppercase 0X prefix: write 0x (round-1 L2)")
            continue
        if not (isinstance(v, str) and ADDRESS.fullmatch(v)):
            continue
        h = v[2:]
        if h == h.lower() or h == h.upper():
            if any(c.isalpha() for c in h):
                notes.append(path)
        elif v != eip55(v):
            problems.append(f"{path} {v} fails its EIP-55 checksum (a mistyped character?); the checksummed spelling "
                            f"of these 40 digits is {eip55(v)}, but check the source before using it")
    return problems, notes


INPUT_PATH = re.compile(r"\.addresses\.\w+(\[\d+\])?|\.line\.identitySigners\.signers\[\d+\]")


def report_notes(notes, out):
    """Print the unchecksummed addresses: each operator input by path, the measured rest as one count."""
    inputs = [n for n in notes if INPUT_PATH.fullmatch(n) and n not in FIXED]  # FIXED paths are pinned by value
    for n in inputs:
        print(f"  NOTE: {n} is all one case, so it has no EIP-55 checksum to catch a typo: paste the checksummed "
              "form from the source", file=out)
    if len(notes) > len(inputs):
        print(f"  NOTE: {len(notes) - len(inputs)} {'other ' if inputs else ''}address(es) are all one case (as measure.py writes them); "
              "the known-value checks pin the infrastructure ones", file=out)
