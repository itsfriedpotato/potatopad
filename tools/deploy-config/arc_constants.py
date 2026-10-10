"""Arc mainnet's known infrastructure addresses, and the config checks that pin a deploy config to them (2026-10-06 (i),
pre-handoff Lows 11 and 13). Python 3 standard library only; offline (one file read: the canary script's Permit2).

Used by preflight.py (offline problems) and tools/portal9-deploy (refused before every subcommand). It is also the ONE
source of the forge gate's pins (2026-10-06 (j), M's ruling 1): `python3 tools/deploy-config/arc_constants.py
--write-sol` generates contracts-portal9/script/Portal9ArcConstants.sol (chain id, the six config addresses below, the
canary's Permit2, the canonical safeChecks rows the gate reads, and (round 2) the measured tables the Safe bundles
send), `_requireArcPins` (every forge entry point) and `_requireMeasuredPins` (Portal9SafeBundle) compare the config
to it, and test_arc_constants.py fails while the committed file differs from what this module generates.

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
SOL_PATH = os.path.join(REPO, "contracts-portal9", "script", "Portal9ArcConstants.sol")  # generated: --write-sol
SOL_LIBRARY = "Portal9ArcConstants"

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
SPEC_LINE = {"launchFee": 0, "treasuryBps": 3000, "buybackBps": 8000}  # spec §10 step 4, R-FR-2 (preflight.py checks it)
# Tooling D1 I5 / DEPLOY-17 (M, 2026-10-08): floors on the measured numbers the configure bundle sends. Every price pool
# is a TWAP (UNI_V3_TWAP / AERO_LITE_TWAP) with a window of at least MIN_TWAP_WINDOW_S, and the price-read gas cap is at
# least MIN_PRICE_READ_GAS_CAP. Checked here (preflight, tools/portal9-deploy) and, generated, by `_requireMeasuredPins`.
MIN_PRICE_READ_GAS_CAP = 150_000
# (j) M's ruling 3, Tooling D1 I9b: measuredAtBlock at most ~24 h below the head (170,000 blocks at ~0.508 s), checked
# live by the preflight and, since I9b, by the forge gate (`_requireReady`) against block.number.
MAX_MEASURE_AGE_BLOCKS = 170_000
# Tooling D1 DEPLOY-5..8 (M, 2026-10-08): the Portal 8 treasury Safe (runbook §7; PORTAL9_P0_REPORT.md:164,
# ArgusV5Portal.treasury() live) is never Portal 9's team or buyback wallet (preflight and the forge gate refuse it).
PORTAL8_TREASURY_SAFE = "0x1D79DF4e2e8BF1847e9a07bBAa9aEd67EA09767f"
MIN_TWAP_WINDOW_S = 600
TWAP_KINDS = ("UNI_V3_TWAP", "AERO_LITE_TWAP")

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


def _constant_in(path, name):
    """The right-hand side of `address internal constant <name> = <rhs>;` in a Solidity file, or None if the file is
    unreadable or the constant is not declared exactly once. Comments are stripped first (round-1 I1: a commented-out
    declaration is not the constant)."""
    try:
        with open(path, encoding="utf-8") as f:
            src = f.read()
    except OSError:
        return None
    src = re.sub(r"/\*.*?\*/", "", src, flags=re.S)
    src = re.sub(r"//[^\n]*", "", src)
    m = re.findall(r"address\s+internal\s+constant\s+" + name + r"\s*=\s*([^;]*?)\s*;", src)
    return m[0] if len(m) == 1 else None


def permit2_in_script(path=CANARY_SCRIPT, sol=None):
    """The PERMIT2 the canary trade compiles in (the config has no Permit2 key), or None if not found or not declared
    exactly once. (j): the canary declares it as `Portal9ArcConstants.PERMIT2`, resolved here from the generated file
    (whose content test_arc_constants.py pins to this module); a 40-hex literal is read as itself."""
    rhs = _constant_in(path, "PERMIT2")
    if rhs is not None and rhs == f"{SOL_LIBRARY}.PERMIT2":
        rhs = _constant_in(sol or SOL_PATH, "PERMIT2")
    return rhs if rhs is not None and ADDRESS.fullmatch(rhs) else None


# ---------------------------------------------------------------- the forge gate's constants ((j), ruling 1)
def sol_pins():
    """(Solidity name, value, source) for every address constant the generated library declares, in file order."""
    return [
        ("POOL_MANAGER", POOL_MANAGER, SPEC_HEADER),
        ("POSITION_MANAGER", POSITION_MANAGER, SPEC_HEADER),
        ("UNIVERSAL_ROUTER", UNIVERSAL_ROUTER, SPEC_HEADER),
        ("PERMIT2", PERMIT2, SPEC_HEADER),
        ("USDC", USDC, SPEC_USDC),
        ("CREATE2_DEPLOYER", CREATE2_DEPLOYER, SPEC_CREATE2),
        ("ARGUS_TOKEN", measure.ARGUS_TOKEN, "measure.py ARGUS_TOKEN (addresses.argusFeeOnTransferException)"),
    ]


def _safe_rows():
    """The canonical safeChecks rows (PH-7's sources): singletons and handlers from measure.py, proxy code hashes from
    safe_creation.py."""
    import safe_creation  # noqa: E402  (imported here: it is heavier and only the generator needs it)
    singletons = [(a, v, h) for _, a, v, h in measure.SAFE_SINGLETONS]
    handlers = [(a, v, h) for _, a, v, h in measure.SAFE_FALLBACK_HANDLERS]
    proxies = sorted(safe_creation.CANONICAL_PROXY_CODE_HASHES.items())
    return singletons, handlers, proxies


def solidity():
    """The generated contracts-portal9/script/Portal9ArcConstants.sol, byte for byte."""
    singletons, handlers, proxies = _safe_rows()
    o = ["// SPDX-License-Identifier: MIT",
         "pragma solidity 0.8.26;",
         "",
         "// GENERATED by `python3 tools/deploy-config/arc_constants.py --write-sol`. DO NOT EDIT: edit arc_constants.py",
         "// (or the measure.py / safe_creation.py constants it reads) and regenerate. test_arc_constants.py, run by",
         "// `make ci`, fails while this file differs from what the generator writes.",
         "",
         f"/// @title {SOL_LIBRARY} - Arc mainnet's known values, pinned by the deploy gate (2026-10-06 (j), M's ruling 1)",
         "/// @notice `Portal9DeployBase._requireReady` refuses a config whose chain id, infrastructure addresses or safeChecks",
         "///         rows differ from these; the canary trade's PERMIT2 is `PERMIT2` here. One source of truth:",
         "///         tools/deploy-config/arc_constants.py.",
         f"library {SOL_LIBRARY} {{",
         f"    uint256 internal constant CHAIN_ID = {measure.CHAIN_ID}; // Arc mainnet (measure.py CHAIN_ID)",
         f"    uint256 internal constant LAUNCH_FEE = {SPEC_LINE['launchFee']}; // spec §10 step 4 (arc_constants.py SPEC_LINE)",
         f"    uint256 internal constant TREASURY_BPS = {SPEC_LINE['treasuryBps']}; // spec §10 step 4, R-LC-2 (SPEC_LINE)",
         f"    uint256 internal constant MIN_PRICE_READ_GAS_CAP = {MIN_PRICE_READ_GAS_CAP}; // Tooling D1 I5 / DEPLOY-17",
         f"    uint256 internal constant MIN_TWAP_WINDOW_S = {MIN_TWAP_WINDOW_S}; // Tooling D1 I5 / DEPLOY-17",
         f"    uint256 internal constant MAX_MEASURE_AGE_BLOCKS = {MAX_MEASURE_AGE_BLOCKS}; // (j) ruling 3, Tooling D1 I9b",
         f"    address internal constant PORTAL8_TREASURY_SAFE = {eip55(PORTAL8_TREASURY_SAFE)}; // Tooling D1 DEPLOY-5..8"]
    for name, v, src in sol_pins():
        o.append(f"    address internal constant {name} = {eip55(v)}; // {src}")
    o += ["",
          "    /// @notice The canonical Safe singletons: (address, version, runtime code hash), measure.py SAFE_SINGLETONS.",
          "    function safeSingletons() internal pure returns (address[] memory a, string[] memory v, bytes32[] memory h) {",
          f"        (a, v, h) = (new address[]({len(singletons)}), new string[]({len(singletons)}), new bytes32[]({len(singletons)}));"]
    for i, (a, v, h) in enumerate(singletons):
        o.append(f'        (a[{i}], v[{i}], h[{i}]) = ({eip55(a)}, "{v}", {h.lower()});')
    o += ["    }",
          "",
          "    /// @notice The canonical CompatibilityFallbackHandlers: (address, version, runtime code hash), measure.py",
          "    ///         SAFE_FALLBACK_HANDLERS.",
          "    function safeFallbackHandlers()",
          "        internal",
          "        pure",
          "        returns (address[] memory a, string[] memory v, bytes32[] memory h)",
          "    {",
          f"        (a, v, h) = (new address[]({len(handlers)}), new string[]({len(handlers)}), new bytes32[]({len(handlers)}));"]
    for i, (a, v, h) in enumerate(handlers):
        o.append(f'        (a[{i}], v[{i}], h[{i}]) = ({eip55(a)}, "{v}", {h.lower()});')
    o += ["    }",
          "",
          "    /// @notice The SafeProxy runtime code hash of each version, safe_creation.py CANONICAL_PROXY_CODE_HASHES.",
          "    function safeProxyCodeHashes() internal pure returns (string[] memory v, bytes32[] memory h) {",
          f"        (v, h) = (new string[]({len(proxies)}), new bytes32[]({len(proxies)}));"]
    for i, (v, h) in enumerate(proxies):
        o.append(f'        (v[{i}], h[{i}]) = ("{v}", {h.lower()});')
    o += ["    }"]
    o += ["",
          "    /// @notice Tooling D1 I6: the canonical SafeProxyFactory of each version (measure.py SAFE_PROXY_FACTORIES).",
          "    function safeProxyFactories()",
          "        internal",
          "        pure",
          "        returns (address[] memory a, string[] memory v, bytes32[] memory h)",
          "    {",
          f"        (a, v, h) = (new address[]({len(measure.SAFE_PROXY_FACTORIES)}), new string[]({len(measure.SAFE_PROXY_FACTORIES)}), new bytes32[]({len(measure.SAFE_PROXY_FACTORIES)}));"]
    for i, (v, a, h) in enumerate(measure.SAFE_PROXY_FACTORIES):
        o.append(f'        (a[{i}], v[{i}], h[{i}]) = ({eip55(a)}, "{v}", {h.lower()});')
    o += ["    }",
          "",
          "    /// @notice Tooling D1 I6: the canonical SafeToL2Setup of each version (measure.py SAFE_TO_L2_SETUPS).",
          "    function safeToL2Setups()",
          "        internal",
          "        pure",
          "        returns (address[] memory a, string[] memory v, bytes32[] memory h)",
          "    {",
          f"        (a, v, h) = (new address[]({len(measure.SAFE_TO_L2_SETUPS)}), new string[]({len(measure.SAFE_TO_L2_SETUPS)}), new bytes32[]({len(measure.SAFE_TO_L2_SETUPS)}));"]
    for i, (v, a, h) in enumerate(measure.SAFE_TO_L2_SETUPS):
        o.append(f'        (a[{i}], v[{i}], h[{i}]) = ({eip55(a)}, "{v}", {h.lower()});')
    o += ["    }"]
    o += _sol_measured()
    o += ["}", ""]
    return "\n".join(o)


def _sol_measured():
    """(j) round 2: the measured values the configure and basket bundles send on chain, for `_requireMeasuredPins`."""
    q = measure.QUOTE_ORDER
    o = ["",
         "    /// @notice (j) review round 2: what the Safe bundles send on chain, measured (measure.py; arc_constants.py",
         "    ///         quote_fields / expected_pools / expected_zap), checked by `_requireMeasuredPins`.",
         "    struct Quote {",
         "        string symbol;",
         "        address token;",
         "        bool isUsd;",
         "        bool admitAtDeploy;",
         "        uint8 flags;",
         "        uint16 maxDeviationBps;",
         "    }",
         "",
         "    struct PricePool {",
         "        uint256 quote; // index into quotes()",
         "        address factory;",
         "        address pool;",
         "        address currency0;",
         "        address currency1;",
         "        uint24 fee;",
         "        int24 tickSpacing;",
         "    }",
         "",
         "    struct Venue {",
         "        string kind;",
         "        address factory;",
         "    }",
         "",
         "    struct DexFactory {",
         "        string kind;",
         "        address factory;",
         "        uint8 kindId;",
         "    }",
         "",
         "    struct Basket {",
         "        string name;",
         "        string symbol;",
         "        address[] constituents;",
         "    }",
         "",
         "    /// @notice The quotes in `quoteOrder` (measure.py QUOTE_ORDER), each with its admission fields.",
         "    function quotes() internal pure returns (Quote[] memory q) {",
         f"        q = new Quote[]({len(q)});"]
    for i, sym in enumerate(q):
        f = quote_fields(sym)
        o.append(f'        q[{i}] = Quote("{sym}", {eip55(measure.QUOTES[sym])}, {str(f["isUsd"]).lower()}, '
                 f'{str(f["admitAtDeploy"]).lower()}, {f["flags"]}, {f["maxDeviationBps"]});')
    pools = [(i, p) for i, sym in enumerate(q) for p in expected_pools(sym)]
    o += ["    }",
          "",
          "    /// @notice Every quote's price pools in `quotes()` order, then ROUTES order (measure.py ROUTES, VENUE).",
          "    function pricePools() internal pure returns (PricePool[] memory p) {",
          f"        p = new PricePool[]({len(pools)});"]
    for j, (i, p) in enumerate(pools):
        k = p["v4Key"]
        o.append(f'        p[{j}] = PricePool({i}, {eip55(p["factory"])}, {eip55(p["pool"])}, {eip55(k["currency0"])}, '
                 f'{eip55(k["currency1"])}, {k["fee"]}, {k["tickSpacing"]});')
    venues = list(measure.VENUE.values())
    o += ["    }",
          "",
          "    /// @notice `priceVenues`, in measure.py's order.",
          "    function priceVenues() internal pure returns (Venue[] memory v) {",
          f"        v = new Venue[]({len(venues)});"]
    for i, (kind, factory) in enumerate(venues):
        o.append(f'        v[{i}] = Venue("{kind}", {eip55(factory)});')
    o += ["    }",
          "",
          "    /// @notice `line.dexFactories`, in measure.py's order (kindId: ArgusV6Types VenueKind).",
          "    function dexFactories() internal pure returns (DexFactory[] memory d) {",
          f"        d = new DexFactory[]({len(DEX_FACTORY)});"]
    for i, (kind, factory) in enumerate(DEX_FACTORY.items()):
        o.append(f'        d[{i}] = DexFactory("{kind}", {eip55(factory)}, {DEX_KIND_ID[kind]});')
    o += ["    }",
          "",
          "    /// @notice The standard baskets' names, symbols and constituents (measure.py STANDARD_BASKETS).",
          "    function baskets() internal pure returns (Basket[] memory b) {",
          f"        b = new Basket[]({len(measure.STANDARD_BASKETS)});"]
    for i, (name, sym, cs) in enumerate(measure.STANDARD_BASKETS):
        o.append(f"        b[{i}].name = \"{name}\";")
        o.append(f"        b[{i}].symbol = \"{sym}\";")
        o.append(f"        b[{i}].constituents = new address[]({len(cs)});")
        for j, c in enumerate(cs):
            o.append(f"        b[{i}].constituents[{j}] = {eip55(measure.QUOTES[c])};")
    zap = expected_zap()
    o += ["    }",
          "",
          "    /// @notice `zapPoolWhitelist`: each basket constituent's primary pool (arc_constants.py expected_zap).",
          "    function zapPoolWhitelist() internal pure returns (address[] memory z) {",
          f"        z = new address[]({len(zap)});"]
    for i, a in enumerate(zap):
        o.append(f"        z[{i}] = {eip55(a)};")
    o += ["    }"]
    return o


# ---------------------------------------------------------------- the measured pins, one definition ((j) round 2)
# infra_problems (Python) and the generated Solidity (`_requireMeasuredPins`, run by Portal9SafeBundle) both read these.
def quote_fields(sym):
    """The admission fields the configure bundle sends for `sym` (admitQuote / setPricePools), as measure.py writes."""
    return {"isUsd": sym == "USDC", "kind": "TOKEN", "admitAtDeploy": sym not in measure.NOT_AT_DEPLOY,
            "flags": measure.FLAG_FEE_ON_TRANSFER if sym == "ARGUS" else 0,
            "maxDeviationBps": measure.ROUTES[sym]["maxDeviationBps"] if sym in measure.ROUTES else 0}


def expected_pools(sym):
    """Each price pool of `sym`, in ROUTES order: venue kind, factory, pool, the full v4Key (zero for v3 / Aero pools)
    and, for a v4 pool, its pool id."""
    out = []
    for venue, ref in measure.ROUTES.get(sym, {"pools": []})["pools"]:
        kind, factory = measure.VENUE[venue]
        if venue == "V4":
            fee, spacing = ref
            pid, c0, c1 = measure.v4_pool_id(measure.QUOTES[sym], fee, spacing)
            out.append({"venue": venue, "kind": kind, "factory": factory, "pool": ZERO, "poolId": pid,
                        "v4Key": {"currency0": c0, "currency1": c1, "fee": fee, "tickSpacing": spacing, "hooks": ZERO}})
        else:
            out.append({"venue": venue, "kind": kind, "factory": factory, "pool": ref, "poolId": None,
                        "v4Key": {"currency0": ZERO, "currency1": ZERO, "fee": 0, "tickSpacing": 0, "hooks": ZERO}})
    return out


def expected_zap():
    """The Zap whitelist: each standard basket constituent's primary pool, first occurrence order."""
    want = []
    for _, _, cs in measure.STANDARD_BASKETS:
        for c in cs:
            if c != "USDC" and measure.ROUTES[c]["pools"][0][1] not in want:
                want.append(measure.ROUTES[c]["pools"][0][1])
    return want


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
        fields = quote_fields(sym)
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
        for i, ((venue, ref), pool, exp) in enumerate(zip(routes, pools, expected_pools(sym))):
            kind, factory = exp["kind"], exp["factory"]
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
                pid, want_key = exp["poolId"], exp["v4Key"]
                if not _same(pool.get("poolId"), measure.SPEC_V4_IDS.get(sym, "")) or not _same(pid, pool.get("poolId")):
                    add(f"{at}.poolId is {pool.get('poolId')!r}, not {measure.SPEC_V4_IDS.get(sym)} (SPEC_V4_IDS)")
                if not _same(pool.get("pool"), ZERO):
                    add(f"{at}.pool is {pool.get('pool')!r}, not the zero address (a v4 pool is keyed, not addressed)")
            else:
                want_key = exp["v4Key"]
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
    elif [b.get("name") for b in baskets] != [n for n, _, _ in measure.STANDARD_BASKETS]:  # (j) r2: on chain, immutable
        add(f"baskets' names are {[b.get('name') for b in baskets]!r}, not measure.py's "
            f"{[n for n, _, _ in measure.STANDARD_BASKETS]!r}")
    else:
        for i, (b, (sym, cs)) in enumerate(zip(baskets, want_baskets)):
            got = b.get("constituentAddresses")
            if not (isinstance(got, list) and len(got) == len(cs) and all(_same(g, measure.QUOTES[c])
                                                                           for g, c in zip(got, cs))):
                add(f".baskets[{i}].constituentAddresses is {got!r}, not {[measure.QUOTES[c] for c in cs]} ({sym})")
    want_zap = expected_zap()
    zap = cfg.get("zapPoolWhitelist")
    if not (isinstance(zap, list) and len(zap) == len(want_zap) and all(_same(z, w) for z, w in zip(zap, want_zap))):
        add(f"zapPoolWhitelist is {zap!r}, not {want_zap} (each basket constituent's primary pool, measure.py)")
    p += floor_problems(cfg)
    return p


def floor_problems(cfg):
    """Tooling D1 I5 / DEPLOY-17: priceReadGasCap >= MIN_PRICE_READ_GAS_CAP; every price pool a TWAP whose twapWindow
    is >= MIN_TWAP_WINDOW_S (s). Same rule as `_requireMeasuredPins`."""
    p = []
    cap = cfg.get("priceReadGasCap")
    if not (type(cap) is int and cap >= MIN_PRICE_READ_GAS_CAP):
        p.append(f".priceReadGasCap is {cap!r}, below the floor {MIN_PRICE_READ_GAS_CAP:,} (Tooling D1 I5 / DEPLOY-17)")
    quotes = cfg.get("quotes")
    for sym, q in (quotes.items() if isinstance(quotes, dict) else []):
        pools = q.get("pricePools") if isinstance(q, dict) else None
        for i, pool in enumerate(pools if isinstance(pools, list) else []):
            at = f".quotes.{sym}.pricePools[{i}]"
            venue = pool.get("venue") if isinstance(pool, dict) else None
            w = pool.get("twapWindow") if isinstance(pool, dict) else None
            if venue not in TWAP_KINDS:
                p.append(f"{at}.venue is {venue!r}, not a TWAP {TWAP_KINDS} (Tooling D1 I5 / DEPLOY-17)")
            elif not (type(w) is int and w >= MIN_TWAP_WINDOW_S):
                p.append(f"{at}.twapWindow is {w!r}, below the floor {MIN_TWAP_WINDOW_S} s (Tooling D1 I5 / DEPLOY-17)")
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


def main(argv=None):
    import argparse
    ap = argparse.ArgumentParser(description="Generate or check contracts-portal9/script/Portal9ArcConstants.sol")
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument("--write-sol", action="store_true", help="write the generated Solidity file")
    g.add_argument("--check-sol", action="store_true", help="exit 1 if the committed file differs from the generator")
    a = ap.parse_args(argv)
    want = solidity()
    if a.write_sol:
        with open(SOL_PATH, "w", encoding="utf-8") as f:
            f.write(want)
        print(f"wrote {os.path.relpath(SOL_PATH, REPO)} ({len(want.encode())} bytes)")
        return 0
    try:
        with open(SOL_PATH, encoding="utf-8") as f:
            got = f.read()
    except OSError:
        got = None
    if got != want:
        print(f"{os.path.relpath(SOL_PATH, REPO)} differs from arc_constants.py: run --write-sol", file=sys.stderr)
        return 1
    print(f"{os.path.relpath(SOL_PATH, REPO)} matches arc_constants.py")
    return 0


if __name__ == "__main__":
    sys.exit(main())
