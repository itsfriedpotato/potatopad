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
  measure.py    the quote tokens, venue factories and price pools (its constants are what `--write` emits; spec §6.8
                R-QR-3 / R-QR-4, §6.7 R-LC-3).
"""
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

ADDRESS = re.compile(r"0x[0-9a-fA-F]{40}")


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
    """The PERMIT2 constant the canary trade compiles in (the config has no Permit2 key), or None if not found."""
    try:
        with open(path) as f:
            m = re.search(r"address\s+internal\s+constant\s+PERMIT2\s*=\s*(0x[0-9a-fA-F]{40})\s*;", f.read())
    except OSError:
        return None
    return m.group(1) if m else None


def infra_problems(cfg, script=CANARY_SCRIPT):
    """Every infrastructure address in the config that is not Arc's known value (each with its source)."""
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
    for sym, q in quotes.items():
        want = measure.QUOTES.get(sym)
        if want is None:
            add(f"quotes.{sym} is not a quote measure.py knows ({sorted(measure.QUOTES)})")
            continue
        v = q.get("address") if isinstance(q, dict) else None
        if not _same(v, want):
            add(f".quotes.{sym}.address is {v!r}, not {want} (measure.py QUOTES; USDC: {SPEC_USDC})")
        routes = measure.ROUTES.get(sym, {"pools": []})["pools"]
        pools = q.get("pricePools", []) if isinstance(q, dict) else []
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
            if venue == "V4":
                if not _same(pool.get("poolId"), measure.SPEC_V4_IDS.get(sym, "")):
                    add(f"{at}.poolId is {pool.get('poolId')!r}, not {measure.SPEC_V4_IDS.get(sym)} (SPEC_V4_IDS)")
            elif not _same(pool.get("pool"), ref):
                add(f"{at}.pool is {pool.get('pool')!r}, not {ref} (measure.py ROUTES)")
    venues = cfg.get("priceVenues")
    if not isinstance(venues, list) or {v.get("kind") for v in venues if isinstance(v, dict)} != set(VENUE_FACTORY):
        add(f"priceVenues does not list exactly the venues {sorted(VENUE_FACTORY)}")
    for i, v in enumerate(venues if isinstance(venues, list) else []):
        want = VENUE_FACTORY.get(v.get("kind")) if isinstance(v, dict) else None
        if want and not _same(v.get("factory"), want):
            add(f".priceVenues[{i}].factory is {v.get('factory')!r}, not {want} ({v.get('kind')}, measure.py VENUE)")
    dex = (cfg.get("line") or {}).get("dexFactories")
    if not isinstance(dex, list) or {d.get("kind") for d in dex if isinstance(d, dict)} != set(DEX_FACTORY):
        add(f"line.dexFactories does not list exactly the kinds {sorted(DEX_FACTORY)}")
    for i, d in enumerate(dex if isinstance(dex, list) else []):
        want = DEX_FACTORY.get(d.get("kind")) if isinstance(d, dict) else None
        if want and not _same(d.get("factory"), want):
            add(f".line.dexFactories[{i}].factory is {d.get('factory')!r}, not {want} ({d.get('kind')}, measure.py)")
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
