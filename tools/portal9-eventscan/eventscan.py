#!/usr/bin/env python3
"""Portal 9 post-deploy event scan (IA3-006's open item; IA_R3_REPORT.md question 8: "the absence of anything extra").

The checker (`tools/portal9-deploy check`) reads views, so it can confirm every entry the config names but not that
nothing ELSE was added: quotes, venues, readers, DEX factories, baskets and Zap pools live in mappings, which cannot be
enumerated. Only events show them. This tool replays every log the deployed line emitted over the deploy's block range,
rebuilds each registry's final state, and compares it with the set the deploy config implies.

READ-ONLY: `eth_chainId`, `eth_blockNumber`, `eth_getLogs` and `eth_getBlockByNumber` (the dev lock's block
timestamp, R2-T-9) only; no key, no signing, nothing sent.
Python 3 standard library only.

  tools/portal9-eventscan/eventscan.py --dry-run
      Print the event / topic0 table derived from contracts-portal9/src (no network) and exit.
  tools/portal9-eventscan/eventscan.py --from-block <first deploy block> --to-block <checker block> --stage final
      [--rpc-url arc [--rpc-url arc2]] [--config PATH] [--predicted PATH] [--report PATH] [--chunk N]
  tools/portal9-eventscan/eventscan.py ... --stage post-unpause --after 12.11|12.11a|12.11b      (run A21, T6)

Exit 0: no difference. Exit 1: at least one EXTRA, MISSING, CHANGED or UNKNOWN entry. Exit 2: bad input or RPC failure.
"""
import argparse
import hashlib
import json
import os
import re
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, "..", ".."))
sys.path.insert(0, HERE)
sys.path.insert(1, os.path.join(REPO, "tools", "deploy-config"))
import abi  # noqa: E402
import rpc as deploy_rpc  # noqa: E402  (Tooling D1 I9a: the official-endpoint rule, one definition)
import scan  # noqa: E402
from solevents import Sources, SolParseError, keccak256  # noqa: E402

SRC = os.path.join(REPO, "contracts-portal9", "src")
# Vesting vault V5: the canary's dev-lock terms, read from the canary script (`canary_dev_lock`), one definition.
CANARY_SCRIPT = os.path.join(REPO, "contracts-portal9", "script", "CanaryPortal9.s.sol")
DEPLOY = os.path.join(REPO, "docs", "portal9", "deploy")
DEFAULT_CONFIG = os.path.join(DEPLOY, "portal9-deploy-config.json")
DEFAULT_PREDICTED = os.path.join(DEPLOY, "portal9-predicted-addresses.json")

# Every contract the deploy creates (predicted.line + predicted.portal), and its source unit.
ROLES = ["LineControl", "QuoteRegistry", "FeeRouter", "VestingVault", "LaneExecutor", "IdentityClaims",
         "CreatorRegistry", "TakeoverDesk", "TokenFactory", "PartsFactory", "HookFactory", "UniV3TwapReader",
         "AeroLiteTwapReader", "UniV4SpotReader", "BasketFactory", "Zap", "LaunchMath", "Portal"]

# Linked libraries a role runs by DELEGATECALL: their logs carry the role's address, so their events are the role's.
# Since the V0 size pass ArgusV6LaunchMath emits the Portal's `Launched` (`emitLaunched`). The library itself emits
# nothing at its own address: its non-view public functions refuse a direct CALL (Solidity's library call guard).
DELEGATES = {"Portal": ["LaunchMath"]}
DELEGATE_ONLY = {lib for libs in DELEGATES.values() for lib in libs}

# Class of every event each contract can emit. REGISTRY: adds, removes or changes a Safe-held entry or setting, compared
# with the config. WIRING: one-shot deploy wiring, compared with the predicted addresses. ADMIN: a Safe action on a
# launch; none is expected before the final unpause. LAUNCH: Portal.Launched, compared per --stage. ACTIVITY: users,
# keepers and launches; counted, not compared. An event in src that is not classified here is an error, so a new event
# cannot be skipped silently.
# DEVLOCK (Vesting vault V5): ArgusV6VestingVault.Locked. Audit round 2 R2-T-1: the vault is permissionless (R-VV-2),
# so only a lock whose depositor is the Portal is compared per --stage (none before the canary; then exactly the
# dev-lock canary's, `canary_dev_lock`). Every other Locked is a third-party lock: activity, listed in the report and
# printed, never a difference (anyone can lock any token for anyone; it cannot concern the line).
REGISTRY, WIRING, ADMIN, LAUNCH, ACTIVITY, DEVLOCK = "registry", "wiring", "admin", "launch", "activity", "devlock"
CLASSES = {
    "QuoteRegistry": {"QuoteAdmitted": REGISTRY, "QuoteRevokedSet": REGISTRY, "MinCrankRawSet": REGISTRY,
                      "PriceVenueSet": REGISTRY, "PriceReaderSet": REGISTRY, "PricePoolsSet": REGISTRY,
                      "PriceReadGasCapSet": REGISTRY, "BasketFactorySet": REGISTRY, "BasketAdmitted": REGISTRY,
                      "BondPriceUpdated": ACTIVITY},
    "LineControl": {"LaunchesPausedSet": REGISTRY, "PauserSet": REGISTRY, "TreasuryBpsSet": REGISTRY,
                    "LaunchFeeSet": REGISTRY, "DexFactoryAdded": REGISTRY, "DexFactoryKindCorrected": REGISTRY},
    "BasketFactory": {"BasketCreated": REGISTRY},
    "Zap": {"PoolWhitelistSet": REGISTRY, "ZapBuy": ACTIVITY, "ZapSell": ACTIVITY},
    "FeeRouter": {"WalletsSet": REGISTRY, "BuybackBpsSet": REGISTRY, "BasketFactorySet": REGISTRY,
                  "Redeemed": ACTIVITY, "Distributed": ACTIVITY, "Withdrawn": ACTIVITY, "NativeDustSwept": ACTIVITY,
                  "BasketUnwrapped": ACTIVITY, "BasketUnwrapFailed": ACTIVITY},
    "TakeoverDesk": {"Wired": WIRING, "HoldBpsSet": REGISTRY, "BurnBpsSet": REGISTRY, "FeeSet": REGISTRY,
                     "LapseSet": REGISTRY, "MinAgeSet": REGISTRY, "InactivityWindowSet": REGISTRY,
                     "Approved": ADMIN, "Rejected": ADMIN, "Applied": ACTIVITY, "Expired": ACTIVITY,
                     "Cancelled": ACTIVITY, "RefundCredited": ACTIVITY, "RefundWithdrawn": ACTIVITY,
                     "RouterFeesWithdrawn": ACTIVITY},
    "IdentityClaims": {"Wired": WIRING, "SignerSetChanged": REGISTRY, "SignerPaused": REGISTRY,
                       "ProviderAdded": REGISTRY, "Reassigned": ADMIN, "IdentityMigrated": ADMIN,
                       "IdentityEmergencySweep": ADMIN, "Claimed": ACTIVITY},
    "CreatorRegistry": {"Wired": WIRING, "PayoutRecovered": ADMIN, "ClosedPayoutRecovered": ADMIN,
                        "PayoutChangeApproved": ADMIN, "CtoApplied": ADMIN, "PayoutReassigned": ADMIN,
                        "PayoutMigrated": ADMIN, "CreatorOfRecordChanged": ACTIVITY, "PayoutBound": ACTIVITY,
                        "PayoutChangeRequested": ACTIVITY, "PayoutChangeCancelled": ACTIVITY,
                        "PayoutChangeCleared": ACTIVITY, "PayeeActive": ACTIVITY, "CreatorActivity": ACTIVITY},
    # Lane removal (2026-10-10): the executor's Locked and LockDeferred are gone with the lock lane.
    "LaneExecutor": {"PortalSet": WIRING, "Cranked": ACTIVITY, "Burned": ACTIVITY, "LiquidityAdded": ACTIVITY,
                     "CrankSkipped": ACTIVITY},
    "TokenFactory": {"PortalSet": WIRING},
    "PartsFactory": {"PortalSet": WIRING},
    "HookFactory": {"PortalSet": WIRING},
    "Portal": {"Wired": WIRING, "Launched": LAUNCH, "OpeningBuy": ACTIVITY, "SeedBurned": ACTIVITY},
    # Vesting vault V5: anyone may lock or release (permissionless); a Locked is compared only when the Portal deposited
    # it (R2-T-1, `compare`); the sweeper (the Safe) sweeping surplus is a Safe action, none expected before the final
    # unpause.
    "VestingVault": {"Locked": DEVLOCK, "Released": ACTIVITY, "SurplusSwept": ADMIN},
    "UniV3TwapReader": {}, "AeroLiteTwapReader": {}, "UniV4SpotReader": {}, "LaunchMath": {},
}

# Registry each REGISTRY / WIRING / ADMIN / LAUNCH event feeds, for the table and the report.
REGISTRY_OF = {
    "QuoteAdmitted": "quotes", "QuoteRevokedSet": "quotes", "MinCrankRawSet": "quotes",
    "BasketAdmitted": "baskets", "BasketCreated": "baskets",
    "PricePoolsSet": "pricePools", "PriceVenueSet": "priceVenues", "PriceReaderSet": "priceReaders",
    "PriceReadGasCapSet": "registrySettings", "BasketFactorySet": "basketFactory",
    "DexFactoryAdded": "dexFactories", "DexFactoryKindCorrected": "dexFactories", "LaunchesPausedSet": "pause", "PauserSet": "lineSettings",
    "TreasuryBpsSet": "lineSettings", "LaunchFeeSet": "lineSettings", "PoolWhitelistSet": "zapPools",
    "WalletsSet": "routerSettings", "BuybackBpsSet": "routerSettings",
    "HoldBpsSet": "deskSettings", "BurnBpsSet": "deskSettings", "FeeSet": "deskSettings", "LapseSet": "deskSettings",
    "MinAgeSet": "deskSettings", "InactivityWindowSet": "deskSettings",
    "SignerSetChanged": "identitySigners", "SignerPaused": "identitySigners", "ProviderAdded": "identityProviders",
    "Wired": "wiring", "PortalSet": "wiring", "Launched": "launches", "Locked": "devLocks",
}

ZERO32 = "0x" + "00" * 32


class InputError(Exception):
    pass


def lo(a):
    return a.lower() if isinstance(a, str) else a


def ascii32(s):
    b = s.encode()
    if len(b) > 32:
        raise InputError(f"{s!r} is longer than 32 bytes")
    return "0x" + b.ljust(32, b"\0").hex()


def kecc(s):
    return "0x" + keccak256(s.encode()).hex()


def sha256_file(path):
    with open(path, "rb") as f:
        return hashlib.sha256(f.read()).hexdigest()


# ==================================================================== event table
def event_table(src_dir=SRC):
    """{role: {event: {signature, topic0, params, declaredIn, class}}}; refuses an unclassified event."""
    srcs = Sources(src_dir)
    table = {}
    for role in ROLES:
        if role in DELEGATE_ONLY:  # its code runs only in its callers' frames: its events are theirs (DELEGATES)
            srcs.contract_events("ArgusV6" + role)  # still parsed (fail closed on what it cannot resolve)
            evs = {}
        else:
            evs = srcs.contract_events("ArgusV6" + role, ["ArgusV6" + d for d in DELEGATES.get(role, [])])
        cls = CLASSES[role]
        unclassified = sorted(set(evs) - set(cls))
        if unclassified:
            raise SolParseError(f"ArgusV6{role} emits {unclassified}, which eventscan.py does not classify")
        stale = sorted(set(cls) - set(evs))
        if stale:
            raise SolParseError(f"eventscan.py classifies {stale} for ArgusV6{role}, which src no longer emits")
        for name, ev in evs.items():
            ev["class"] = cls[name]
        table[role] = evs
    return table


def source_defaults(src_dir=SRC):
    """Initial values a constructor sets WITHOUT an event, read from src (fail closed if the pattern moved)."""
    import re
    with open(os.path.join(src_dir, "ArgusV6TakeoverDesk.sol")) as f:
        desk = f.read()
    m = re.search(r"_params\s*=\s*Params\(\{(.*?)\}\)", desk, re.S)
    if not m:
        raise SolParseError("ArgusV6TakeoverDesk: the constructor's `_params = Params({...})` was not found")
    units = {"days": 86400, "hours": 3600, "minutes": 60, "seconds": 1}
    desk_defaults = {}
    for part in m.group(1).split(","):
        k, v = (x.strip() for x in part.split(":"))
        num, *unit = v.replace("_", "").split()
        mant, _, exp = num.partition("e")
        desk_defaults[k] = int(mant) * 10 ** int(exp or 0) * (units[unit[0]] if unit else 1)
    with open(os.path.join(src_dir, "ArgusV6QuoteRegistry.sol")) as f:
        qr = f.read()
    m = re.search(r"DEFAULT_PRICE_READ_GAS_CAP\s*=\s*([\d_]+)\s*;", qr)
    if not m:
        raise SolParseError("ArgusV6QuoteRegistry: DEFAULT_PRICE_READ_GAS_CAP not found")
    with open(os.path.join(src_dir, "ArgusV6LineControl.sol")) as f:
        lc = f.read()
    # Delta D1 (I9): the constructor sets launchesPaused = true (and emits LaunchesPausedSet(false, true, deployer));
    # launchFee stays zero-initialised.
    ctor = re.search(r"constructor\s*\([^)]*\)[^{]*\{(.*?)\n    \}", lc, re.S)
    if (not re.search(r"\bbool public launchesPaused;", lc) or not ctor
            or not re.search(r"\blaunchesPaused\s*=\s*true\s*;", ctor.group(1))
            or not re.search(r"\buint256 public launchFee;", lc) or re.search(r"\blaunchFee\s*=", ctor.group(1))):
        raise SolParseError("ArgusV6LineControl: the constructor no longer pauses launches, or launchFee is no longer "
                            "zero-initialised")
    return {"desk": desk_defaults, "priceReadGasCap": int(m.group(1).replace("_", "")),
            "launchesPaused": True, "launchFee": 0}


def canary_dev_lock(path=CANARY_SCRIPT):
    """Vesting vault V5: the canary's dev-lock terms, read from script/CanaryPortal9.s.sol (fail closed if moved)."""
    import re
    with open(path) as f:
        src = f.read()
    units = {"days": 86400, "hours": 3600, "minutes": 60, "seconds": 1}
    out = {}
    m = re.search(r'string internal constant DEV_LOCK_QUOTE = "(\w+)";', src)
    if not m:
        raise SolParseError("CanaryPortal9.s.sol: DEV_LOCK_QUOTE not found")
    out["quote"] = m.group(1)
    for key, name in (("lockBps", "DEV_LOCK_BPS"), ("firstUnlockAfter", "DEV_LOCK_FIRST_UNLOCK_AFTER"),
                      ("interval", "DEV_LOCK_INTERVAL"), ("count", "DEV_LOCK_COUNT")):
        m = re.search(r"uint\d+ internal constant " + name + r" = ([\d_]+)(?: (days|hours|minutes|seconds))?;", src)
        if not m:
            raise SolParseError(f"CanaryPortal9.s.sol: {name} not found")
        out[key] = int(m.group(1).replace("_", "")) * (units[m.group(2)] if m.group(2) else 1)
    return out


def print_table(table, out=None):
    out = out or sys.stdout
    out.write("| Contract | Event | Class | Registry | topic0 |\n|---|---|---|---|---|\n")
    order = {REGISTRY: 0, WIRING: 1, ADMIN: 2, LAUNCH: 3, DEVLOCK: 4, ACTIVITY: 5}
    for role in ROLES:
        for name, ev in sorted(table[role].items(), key=lambda kv: (order[kv[1]["class"]], kv[0])):
            out.write(f"| {role} | `{ev['signature']}` | {ev['class']} | {REGISTRY_OF.get(name, '-')} | "
                      f"`{ev['topic0']}` |\n")


# ==================================================================== inputs
def load_inputs(config_path, predicted_path):
    with open(config_path) as f:
        cfg = json.load(f)
    with open(predicted_path) as f:
        pred = json.load(f)
    if pred.get("chainId") != cfg.get("chainId"):
        raise InputError(f"chainId: config {cfg.get('chainId')}, predicted {pred.get('chainId')}")
    addrs = cfg["addresses"]
    for k in ("safe", "pauser", "buybackWallet", "teamWallet"):
        if not addrs.get(k):
            raise InputError(f"config addresses.{k} is null (fill it before the scan, runbook §5.3 step 1)")
    if "lockVault" in addrs or "lockVault" in pred:  # Vesting vault V5: the vault is a stage-A contract (line)
        raise InputError("the config or the predicted file names a lockVault input: both predate Vesting vault V5 "
                         "(re-run measure.py --write and predict)")
    if lo(pred.get("safe")) != lo(addrs["safe"]):
        raise InputError(f"safe: config {addrs['safe']}, predicted {pred.get('safe')} (re-run predict)")
    contracts = {}
    for role in ROLES:
        a = pred["portal"]["address"] if role == "Portal" else pred["line"].get(role)
        if not a:
            raise InputError(f"predicted file has no {role}")
        contracts[role] = lo(a)
    if len(set(contracts.values())) != len(contracts):
        raise InputError("two predicted contracts share an address")
    return cfg, pred, contracts


def canary_manifest_excluded(path):
    """Run A12: the canary manifest's `skipped` and `dropped` names (no canary launch expected on them); () without a
    file. The quotes stay admitted (bundle 1 admitted them): only the launch comparison excludes them."""
    if not path or not os.path.exists(path):
        return ()
    with open(path) as f:
        man = json.load(f)
    if not isinstance(man.get("skipped"), list) or not isinstance(man.get("dropped"), list):
        raise InputError(f"{os.path.basename(path)} is not a canary manifest (skipped, dropped)")
    return tuple(sorted({x["name"] for x in man["skipped"]} | {x["name"] for x in man["dropped"]}))


# Run D3 (T6): `--after addon` is 12.11b's set, plus the v4 quote add-on as the --config's `addon` block plans it. Only that
# stage reads the add-on's contracts and their events: every other stage scans what it scanned before.
POST_UNPAUSE_STEPS = ("12.11", "12.11a", "12.11b", "addon")
ADDON = "addon"
ADDON_SRC = os.path.join(REPO, "contracts-portal9-addon", "src")
ADDON_DOCS = os.path.join(REPO, "docs", "portal9", "addon")
ADDON_ROLES = {"V4PriceRecorder": "ArgusV6V4PriceRecorder", "V4RecordedTwapReader": "ArgusV6V4RecordedTwapReader",
               "SafePriceFeed": "ArgusV6SafePriceFeed", "SafePriceReader": "ArgusV6SafePriceReader"}
ADDON_CLASSES = {"V4PriceRecorder": {"KeeperSet": ADDON, "NamedHookSet": ADDON, "FeedAdded": ADDON, "FeedParamsSet": ADDON,
                                     "BandSet": ADDON, "FeedRemoved": ADDON, "Sampled": ACTIVITY,
                                     # round 8 (C4, C1): the pin comes with each NamedHookSet(on); a gap's end is a sample
                                     "NamedHookPinned": ADDON, "GapRecorded": ACTIVITY},
                 "SafePriceFeed": {"PriceSet": ADDON, "PriceCleared": ADDON},
                 "V4RecordedTwapReader": {}, "SafePriceReader": {}}


def post_unpause_plan(path, after):
    """Run A21 (T6; Andrew's round 7: "the event scan ... fail[s] after the unpause and do[es] not see 12.11a's
    factory"): the canary manifest's 12.11a (`dexFactory`) and 12.11b (`priceVenue`) entries the post-unpause stage
    expects, through step `after` (12.11: neither; 12.11a: the DEX factory; 12.11b: both). Their factory and kinds are
    the manifest's (tools/portal9-deploy writes them from arc_constants), never a constant here."""
    if after not in POST_UNPAUSE_STEPS:
        raise InputError(f"--after {after!r}: one of {', '.join(POST_UNPAUSE_STEPS)}")
    if not path or not os.path.exists(path):
        raise InputError("--stage post-unpause reads 12.11a / 12.11b from the canary manifest: none beside the config "
                         "(pass --canary-manifest)")
    with open(path) as f:
        man = json.load(f)
    if not isinstance(man.get("dexFactory"), dict) or not isinstance(man.get("priceVenue"), dict):
        raise InputError(f"{os.path.basename(path)} has no dexFactory / priceVenue (a manifest from before run A21)")
    dex, venue = man["dexFactory"], man["priceVenue"]
    return {"after": after,
            "dexFactory": {"factory": lo(dex["factory"]), "kind": int(dex["kind"])} if after != "12.11" else None,
            "priceVenue": {"factory": lo(venue["factory"]), "kind": ascii32(venue["venueKind"])}
            if after in ("12.11b", "addon") else None}


def addon_event_table(src_dir=ADDON_SRC, line_src=SRC):
    """Run D3 (T6): the add-on's roles' events, classified as `event_table` classifies the line's (fail closed either way).
    The line's sources resolve the add-on's bases."""
    srcs = Sources(src_dir)
    srcs.units.update(Sources(line_src).units)
    table = {}
    for role, name in ADDON_ROLES.items():
        evs = srcs.contract_events(name)
        cls = ADDON_CLASSES[role]
        if sorted(set(evs)) != sorted(cls):
            raise SolParseError(f"{name} emits {sorted(evs)}, and eventscan.py classifies {sorted(cls)}")
        for ev_name, ev in evs.items():
            ev["class"] = cls[ev_name]
        table[role] = evs
    return table


def addon_contracts(path):
    """Run D3 (T6): the add-on's roles and addresses, from its predicted file."""
    if not os.path.exists(path):
        raise InputError(f"--after addon reads {os.path.basename(path)}, which does not exist (tools/portal9-addon-deploy predict)")
    with open(path) as f:
        doc = json.load(f)
    return {role: lo(doc["contracts"][name]["address"]) for role, name in ADDON_ROLES.items()}


def addon_plan(cfg, contracts):
    """Run D3 (T6): what --config's `addon` block implies on chain after the add-on's steps (ADDON_CONTRACTS.md §5): its two
    readers and venues; each asset with a route admitted (a committed quote keeps its committed fields) with that route;
    the recorder's keepers, named hooks, feeds and bands; the assets the feed may price."""
    a = cfg.get("addon")
    if not isinstance(a, dict):
        raise InputError("--after addon reads --config's `addon` block: this config has none")
    rec, feed = contracts["V4PriceRecorder"], contracts["SafePriceFeed"]
    rec_kind, safe_kind = ascii32("V4_RECORDED_TWAP"), ascii32("SAFE_SET_PRICE")
    readers = {rec_kind: contracts["V4RecordedTwapReader"], safe_kind: contracts["SafePriceReader"]}
    plan = {"recorder": rec, "feed": feed, "readers": readers, "venues": {rec: rec_kind, feed: safe_kind},
            "quotes": {}, "pools": {},
            "keepers": sorted(lo(k) for k, on in (a.get("keepers") or {}).items() if on is True),
            "namedHooks": sorted(lo(k) for k, on in (a.get("namedHooks") or {}).items() if on is True),
            "feeds": {}, "bands": {}, "priced": [], "prices": {}}
    quotes = cfg.get("quotes") or {}
    assets = a.get("assets") or {}
    for name, blk in assets.items():
        addr = lo((quotes.get(name) or {}).get("address") or blk.get("address"))
        if isinstance(blk.get("price"), dict) or blk.get("clearPrice") is True:
            plan["priced"].append(addr)
            # Round 8 (T11): the Safe's price and expiry are the config's (the last event of the asset), or it is cleared
            if blk.get("clearPrice") is True:
                plan["prices"][addr] = {"cleared": True}
            else:
                plan["prices"][addr] = {"cleared": False, "price": int(blk["price"]["priceUsd1e18"]),
                                        "expiry": int(blk["price"]["expiry"])}
        f = blk.get("feed")
        if isinstance(f, dict) and blk.get("removeFeed") is not True:
            k = f["key"]
            enc = (bytes.fromhex(lo(k["currency0"])[2:].rjust(64, "0")) + bytes.fromhex(lo(k["currency1"])[2:].rjust(64, "0"))
                   + int(k["fee"]).to_bytes(32, "big") + int(k["tickSpacing"]).to_bytes(32, "big")
                   + bytes.fromhex(lo(k["hooks"])[2:].rjust(64, "0")))
            plan["feeds"][addr] = {"poolId": "0x" + keccak256(enc).hex(), "hooks": lo(k["hooks"]),
                                   "minSpacing": int(f["minSpacing"]), "maxAge": int(f["maxAge"]),
                                   "minSamples": int(f["minSamples"]), "minLiquidity": int(f["minLiquidity"])}
            if isinstance(blk.get("band"), dict):
                plan["bands"][addr] = {"lo": int(blk["band"]["lo"]), "hi": int(blk["band"]["hi"])}
    for name in list(quotes) + [n for n in assets if n not in quotes]:
        q = quotes.get(name) or dict(assets[name], isUsd=False)
        pools = q.get("pricePools") or []
        if q.get("isUsd") or not any(p.get("venue") in ("V4_RECORDED_TWAP", "SAFE_SET_PRICE") for p in pools):
            continue
        addr = lo(q["address"])
        plan["quotes"][addr] = {"name": name, "kind": 0, "isUsd": False, "decimals": int(q["decimals"]),
                                "symbolHash": kecc(q.get("symbol") or name), "minCrankRaw": int(q["minCrankRaw"]),
                                "flags": int(q["flags"]), "revoked": False}
        entries = []
        for p in pools:
            if p["venue"] == "V4_RECORDED_TWAP":
                pool, pid = rec, plan["feeds"].get(addr, {}).get("poolId", ZERO32)
            elif p["venue"] == "SAFE_SET_PRICE":
                pool, pid = feed, "0x" + addr[2:].rjust(64, "0")
            else:
                pool, pid = lo(p["pool"]) if int(p["pool"], 16) else lo(p["factory"]), lo(p.get("poolId") or ZERO32)
            entries.append({"kind": ascii32(p["venue"]), "pool": pool, "poolId": pid, "twapWindow": int(p["twapWindow"]),
                            "minLiquidity": int(p["minLiquidity"]), "reader": None})
        plan["pools"][addr] = {"maxDeviationBps": int(q["maxDeviationBps"]), "pools": entries}
    return plan


def apply_addon_plan(exp, plan):
    """The expected state with the add-on's plan folded in; its own registries under exp["addon"]."""
    exp["priceReaders"].update(plan["readers"])
    exp["priceVenues"].update(plan["venues"])
    for addr, q in plan["quotes"].items():
        was_admitted = addr in exp["quotes"]
        exp["notAdmittedInConfig"].pop(addr, None)
        if not was_admitted:  # admitted after the deploy: no canary launch on it
            exp["quotes"][addr] = q
            exp["canaryExcluded"] = sorted(set(exp["canaryExcluded"]) | {q["name"]})
    for addr, p in plan["pools"].items():
        for e in p["pools"]:
            e["reader"] = exp["priceReaders"].get(e["kind"])
        exp["pricePools"][addr] = p
    exp["addon"] = {k: plan[k] for k in ("recorder", "feed", "keepers", "namedHooks", "feeds", "bands", "priced", "prices")}
    return exp


def manifest_beside(cfg_path):
    """The canary manifest beside a config (portal9-canary-manifest<variant>.json), or None."""
    d, base = os.path.split(os.path.abspath(cfg_path))
    m = re.fullmatch(r"portal9-deploy-config(\.[a-z0-9]+)?\.json", base)
    return os.path.join(d, f"portal9-canary-manifest{m.group(1) or ''}.json") if m else None


def expected_state(cfg, contracts, stage, dev_lock=None, canary_excluded=(), post=None):
    """The registries' final state the config implies at the given stage. Run A12: `canary_excluded` (the manifest's
    skipped and dropped canaries) have no launch at --stage final; everything else about them is unchanged. Run A21
    (T6): --stage post-unpause is final's after 12.11's unpause (`launchesPaused` false), plus `post`
    (`post_unpause_plan`): 12.11a's DEX factory and 12.11b's price venue, each from exactly one event."""
    dev_lock = dev_lock or canary_dev_lock()
    a = cfg["addresses"]
    line = cfg["line"]
    kind_reader = {"ArgusV6UniV3TwapReader": "UniV3TwapReader", "ArgusV6AeroLiteTwapReader": "AeroLiteTwapReader",
                   "ArgusV6UniV4SpotReader": "UniV4SpotReader"}
    venues, readers, venue_kind = {}, {}, {}
    for v in cfg["priceVenues"]:
        venues[lo(v["factory"])] = ascii32(v["kind"])
        venue_kind[v["kind"]] = lo(v["factory"])
        readers[ascii32(v["kind"])] = contracts[kind_reader[v["reader"]]]
    quotes, pools, not_admitted = {}, {}, {}
    for name in cfg["quoteOrder"]:
        q = cfg["quotes"][name]
        addr = lo(q["address"])
        if not q.get("admitAtDeploy"):
            not_admitted[addr] = name
            continue
        quotes[addr] = {"name": name, "kind": 0, "isUsd": bool(q["isUsd"]), "decimals": int(q["decimals"]),
                        "symbolHash": kecc(name), "minCrankRaw": int(q["minCrankRaw"]), "flags": int(q["flags"]),
                        "revoked": False}
        if q["isUsd"]:
            continue
        entries = []
        for p in q["pricePools"]:
            pool = lo(p["pool"]) if int(p["pool"], 16) else lo(p["factory"])  # v4: the PoolManager, keyed by poolId
            entries.append({"kind": ascii32(p["venue"]), "pool": pool, "poolId": lo(p.get("poolId") or ZERO32),
                            "twapWindow": int(p["twapWindow"]), "minLiquidity": int(p["minLiquidity"]),
                            "reader": readers[ascii32(p["venue"])]})
        pools[addr] = {"maxDeviationBps": int(q["maxDeviationBps"]), "pools": entries}
    baskets = [{"name": b["name"], "symbol": b["symbol"], "constituents": [lo(x) for x in b["constituentAddresses"]],
                "unitAmounts": [int(x) for x in b["unitAmounts"]]} for b in cfg["baskets"]]
    signers = sorted(lo(s) for s in line["identitySigners"]["signers"])
    desk = line["takeoverDesk"]
    portal = contracts["Portal"]
    if dev_lock["quote"] not in cfg["quotes"]:
        raise InputError(f"the canary's dev-lock quote {dev_lock['quote']} is not a config quote")
    return {
        "stage": stage,
        "safe": lo(a["safe"]),
        # V5: the dev-lock canary: its quote's address (the canary token is the Safe's launch on it) and its terms
        "devLock": dict(dev_lock, quoteAddress=lo(cfg["quotes"][dev_lock["quote"]]["address"]), portal=portal),
        "quotes": quotes, "notAdmittedInConfig": not_admitted, "pricePools": pools,
        "canaryExcluded": sorted(set(canary_excluded)),
        "priceVenues": dict(venues, **({post["priceVenue"]["factory"]: post["priceVenue"]["kind"]}
                                       if post and post.get("priceVenue") else {})),
        "priceReaders": readers, "priceReadGasCap": int(cfg["priceReadGasCap"]),
        "basketFactory": contracts["BasketFactory"], "baskets": baskets,
        "dexFactories": dict({lo(d["factory"]): int(d["kindId"]) for d in line["dexFactories"]},
                             **({post["dexFactory"]["factory"]: post["dexFactory"]["kind"]}
                                if post and post.get("dexFactory") else {})),
        "lineSettings": {"pauser": lo(a["pauser"]), "treasuryBps": int(line["treasuryBps"]),
                         "launchFee": int(line["launchFee"])},
        "launchesPaused": stage != "post-unpause",
        "postUnpause": post,
        "zapPools": sorted(lo(p) for p in cfg["zapPoolWhitelist"]),
        "routerSettings": {"buybackWallet": lo(a["buybackWallet"]), "teamWallet": lo(a["teamWallet"]),
                           "buybackBps": int(line["buybackBps"])},
        "deskSettings": {k: int(desk[k]) for k in ("holdBps", "burnBps", "fee", "lapse", "minAge", "inactivityWindow")},
        "identityProviders": sorted(ascii32(p) for p in line["identityProviders"]),
        "identitySigners": {"signers": signers, "threshold": int(line["identitySigners"]["threshold"]) if signers else 0,
                            "paused": False},
        "wiring": {
            "TokenFactory.PortalSet": {"portal": portal}, "PartsFactory.PortalSet": {"portal": portal},
            "HookFactory.PortalSet": {"portal": portal}, "LaneExecutor.PortalSet": {"portal": portal},
            "TakeoverDesk.Wired": {"portal": portal},
            "IdentityClaims.Wired": {"registry": contracts["CreatorRegistry"], "portal": portal},
            "CreatorRegistry.Wired": {"portal": portal, "takeoverDesk": contracts["TakeoverDesk"],
                                      "identityClaims": contracts["IdentityClaims"]},
            "Portal.Wired": {"w": {"tokenFactory": contracts["TokenFactory"], "partsFactory": contracts["PartsFactory"],
                                   "hookFactory": contracts["HookFactory"], "laneExecutor": contracts["LaneExecutor"],
                                   "creatorRegistry": contracts["CreatorRegistry"],
                                   "takeoverDesk": contracts["TakeoverDesk"],
                                   "identityClaims": contracts["IdentityClaims"],
                                   "vestingVault": contracts["VestingVault"],
                                   "basketFactory": contracts["BasketFactory"], "zap": contracts["Zap"]}},
        },
    }


# ==================================================================== decode + replay
def decode_logs(logs, table, contracts):
    """Decoded events in log order, plus UNKNOWN entries for logs no src event explains."""
    by_addr = {addr: role for role, addr in contracts.items()}
    by_topic = {role: {ev["topic0"]: (name, ev) for name, ev in evs.items()} for role, evs in table.items()}
    events, unknown = [], []
    for lg in logs:
        role = by_addr[lg["address"].lower()]
        where = {"contract": role, "address": lg["address"].lower(), "block": int(lg["blockNumber"], 16),
                 "tx": lg["transactionHash"], "logIndex": int(lg["logIndex"], 16)}
        if lg.get("blockHash"):
            where["blockHash"] = lg["blockHash"]
        topics = lg.get("topics") or []
        hit = by_topic[role].get(topics[0].lower()) if topics else None
        if not hit:
            unknown.append(dict(where, topic0=topics[0] if topics else None,
                                why=f"no event of ArgusV6{role} in src has this topic0"))
            continue
        name, ev = hit
        idx = [p for p in ev["params"] if p["indexed"]]
        data_params = [p for p in ev["params"] if not p["indexed"]]
        try:
            if len(topics) != 1 + len(idx):
                raise ValueError(f"{len(topics) - 1} indexed topics, the declaration has {len(idx)}")
            args = {p["name"]: abi.decode_topic(p["tree"], t) for p, t in zip(idx, topics[1:])}
            vals = abi.decode([p["tree"] for p in data_params], bytes.fromhex(lg["data"][2:]))
            args.update({p["name"]: v for p, v in zip(data_params, vals)})
        except (ValueError, UnicodeDecodeError) as e:
            unknown.append(dict(where, topic0=topics[0], why=f"{name}: does not decode ({e})"))
            continue
        events.append(dict(where, event=name, cls=ev["class"], args=args))
    return events, unknown


def replay(events, defaults):
    """Fold the events into each registry's final state (and its history for the report)."""
    st = {
        "quotes": {}, "pricePools": {}, "priceVenues": {}, "priceReaders": {}, "priceReadersEver": set(),
        "priceReadGasCap": defaults["priceReadGasCap"], "registryBasketFactory": [], "routerBasketFactory": [],
        "basketsCreated": {}, "basketsAdmitted": {}, "dexFactories": {}, "dexFactoryEvents": [], "priceVenueEvents": [],
        "lineSettings": {"pauser": None, "treasuryBps": None, "launchFee": defaults["launchFee"]},
        "launchesPaused": defaults["launchesPaused"], "pauseEvents": [],
        "zapPools": {}, "routerSettings": {"buybackWallet": None, "teamWallet": None, "buybackBps": None},
        "deskSettings": dict(defaults["desk"]), "identityProviders": [],
        "identitySigners": {"signers": [], "threshold": 0, "paused": False},
        "wiring": {}, "admin": [], "launches": [], "activity": {}, "devLocks": [], "openingBuys": [],
    }

    def ref(e):
        return {"block": e["block"], "tx": e["tx"], "logIndex": e["logIndex"]}

    for e in events:
        n, a, c = e["event"], e["args"], e["contract"]
        if e["cls"] == ADDON:  # run D3 (T6): only at --after addon does a log of this class exist
            ad = st.setdefault("addon", {"keepers": {}, "namedHooks": {}, "feeds": {}, "params": {}, "bands": {},
                                         "pricedAssets": {}, "overrides": []})
            if n == "KeeperSet":
                ad["keepers"][a["keeper"]] = dict(ref(e), on=a["on"])
            elif n == "NamedHookSet":
                ad["namedHooks"][a["hook"]] = dict(ref(e), on=a["on"])
            elif n == "FeedAdded":
                ad["feeds"][a["asset"]] = dict(ref(e), poolId=a["poolId"], hooks=a["hooks"])
                ad["params"][a["asset"]] = {k: a[k] for k in ("minSpacing", "maxAge", "minSamples", "minLiquidity")}
                ad["bands"].pop(a["asset"], None)
            elif n == "FeedParamsSet":
                ad["params"][a["asset"]] = {k: a[k] for k in ("minSpacing", "maxAge", "minSamples", "minLiquidity")}
            elif n == "BandSet":
                ad["bands"][a["asset"]] = dict(ref(e), lo=a["lo"], hi=a["hi"])
            elif n == "FeedRemoved":
                ad["feeds"].pop(a["asset"], None)
            elif n == "PriceSet":
                ad["pricedAssets"][a["asset"]] = dict(ref(e), cleared=False, price=a["price"], expiry=a["expiry"])
                if a["overrideUsed"]:
                    ad["overrides"].append(dict(ref(e), asset=a["asset"], oldPrice=a["oldPrice"], price=a["price"]))
            elif n == "PriceCleared":
                ad["pricedAssets"][a["asset"]] = dict(ref(e), cleared=True)
        elif e["cls"] == ACTIVITY:
            st["activity"][f"{c}.{n}"] = st["activity"].get(f"{c}.{n}", 0) + 1
            if n == "OpeningBuy":  # V5: the dev-lock canary's amount is checked against its opening buy
                st["openingBuys"].append(dict(ref(e), token=a["token"], recipient=a["recipient"],
                                              tokensOut=a["tokensOut"]))
        elif e["cls"] == DEVLOCK:
            st["devLocks"].append(dict(ref(e), blockHash=e.get("blockHash"), id=a["id"], token=a["token"],
                                       beneficiary=a["beneficiary"],
                                       depositor=a["depositor"], amount=a["amount"], firstUnlock=a["firstUnlock"],
                                       interval=a["interval"], count=a["count"]))
        elif e["cls"] == ADMIN:
            st["admin"].append(dict(ref(e), event=f"{c}.{n}", args=a))
        elif e["cls"] == LAUNCH:
            # AF-121 (v2.32): `launcher` is who launched; `creator` (the creator of record) can name anyone.
            st["launches"].append(dict(ref(e), token=a["token"], creator=a["creator"], launcher=a["launcher"],
                                       quote=a["quote"]))
        elif e["cls"] == WIRING:
            st["wiring"].setdefault(f"{c}.{n}", []).append(dict(ref(e), args=a))
        elif n == "QuoteAdmitted":
            q = a["quote"]
            if q in st["quotes"]:
                st["quotes"][q]["readmitted"] = True
            st["quotes"][q] = {"kind": a["kind"], "isUsd": a["isUsd"], "decimals": a["decimals"],
                               "symbolHash": a["symbolHash"], "minCrankRaw": a["minCrankRaw"], "flags": a["flags"],
                               "revoked": False, "at": ref(e)}
        elif n == "QuoteRevokedSet":
            st["quotes"].setdefault(a["quote"], {"orphan": True, "at": ref(e)})["revoked"] = a["newRevoked"]
        elif n == "MinCrankRawSet":
            st["quotes"].setdefault(a["quote"], {"orphan": True, "at": ref(e)})["minCrankRaw"] = a["newMinCrankRaw"]
        elif n == "PricePoolsSet":
            st["pricePools"][a["quote"]] = {"maxDeviationBps": a["newMaxDeviationBps"], "pools": a["newPools"],
                                           "at": ref(e)}
        elif n == "PriceVenueSet":
            st["priceVenues"][a["factory"]] = {"approved": a["newApproved"], "kind": a["newKind"], "at": ref(e)}
            st["priceVenueEvents"].append(dict(ref(e), factory=a["factory"], oldApproved=a["oldApproved"],
                                               oldKind=a["oldKind"], newApproved=a["newApproved"], newKind=a["newKind"]))
        elif n == "PriceReaderSet":
            st["priceReaders"][a["kind"]] = {"reader": a["newReader"], "currentPriceOnly": a["currentPriceOnly"],
                                            "at": ref(e)}
            st["priceReadersEver"].add(a["newReader"])
        elif n == "PriceReadGasCapSet":
            st["priceReadGasCap"] = a["newCap"]
        elif n == "BasketFactorySet":
            key = "registryBasketFactory" if c == "QuoteRegistry" else "routerBasketFactory"
            st[key].append(dict(ref(e), factory=a["newFactory"]))
        elif n == "BasketCreated":
            st["basketsCreated"][a["basket"]] = {"constituents": a["constituents"], "unitAmounts": a["unitAmounts"],
                                                 "compositionHash": a["compositionHash"], "name": a["name"],
                                                 "symbol": a["symbol"], "at": ref(e)}
        elif n == "BasketAdmitted":
            st["basketsAdmitted"][a["basket"]] = {"constituents": a["constituents"], "unitAmounts": a["unitAmounts"],
                                                  "compositionHash": a["compositionHash"], "at": ref(e)}
        elif n == "DexFactoryAdded":
            st["dexFactories"][a["factory"]] = a["kind"]
            st["dexFactoryEvents"].append(dict(ref(e), factory=a["factory"], kind=a["kind"]))
        elif n == "DexFactoryKindCorrected":  # Delta D1 (I8d): the Safe's one correction of a listed factory's kind
            st["dexFactories"][a["factory"]] = a["newKind"]
            st["dexFactoryEvents"].append(dict(ref(e), factory=a["factory"], kind=a["newKind"], oldKind=a["oldKind"],
                                               corrected=True))
        elif n == "LaunchesPausedSet":
            st["launchesPaused"] = a["newPaused"]
            st["pauseEvents"].append(dict(ref(e), paused=a["newPaused"], by=a["by"]))
        elif n == "PauserSet":
            st["lineSettings"]["pauser"] = a["newPauser"]
        elif n == "TreasuryBpsSet":
            st["lineSettings"]["treasuryBps"] = a["newBps"]
        elif n == "LaunchFeeSet":
            st["lineSettings"]["launchFee"] = a["newFee"]
        elif n == "PoolWhitelistSet":
            st["zapPools"][a["pool"]] = a["newAllowed"]
        elif n == "WalletsSet":
            st["routerSettings"].update(buybackWallet=a["newBuyback"], teamWallet=a["newTeam"])
        elif n == "BuybackBpsSet":
            st["routerSettings"]["buybackBps"] = a["newBps"]
        elif n in ("HoldBpsSet", "BurnBpsSet", "FeeSet", "LapseSet", "MinAgeSet", "InactivityWindowSet"):
            key = {"HoldBpsSet": "holdBps", "BurnBpsSet": "burnBps", "FeeSet": "fee", "LapseSet": "lapse",
                   "MinAgeSet": "minAge", "InactivityWindowSet": "inactivityWindow"}[n]
            st["deskSettings"][key] = a["newValue"]
        elif n == "SignerSetChanged":
            st["identitySigners"].update(signers=sorted(a["signers"]), threshold=a["threshold"])
        elif n == "SignerPaused":
            st["identitySigners"]["paused"] = a["paused"]
        elif n == "ProviderAdded":
            st["identityProviders"].append(a["provider"])
        else:
            raise SolParseError(f"registry event {c}.{n} has no replay rule")
    return st


# ==================================================================== compare
def compare(exp, st):
    diffs = []

    def d(kind, registry, key, expected=None, actual=None, at=None, note=None):
        x = {"kind": kind, "registry": registry, "key": key}
        if expected is not None:
            x["expected"] = expected
        if actual is not None:
            x["actual"] = actual
        if at is not None:
            x["at"] = at
        if note:
            x["note"] = note
        diffs.append(x)

    def scalar(registry, key, want, got, at=None):
        if want != got:
            d("CHANGED", registry, key, want, got, at)

    # --- baskets: match the factory's creations to the config by composition
    matched = {}
    for addr, b in st["basketsCreated"].items():
        hit = [i for i, cb in enumerate(exp["baskets"])
               if [lo(x) for x in b["constituents"]] == cb["constituents"] and b["unitAmounts"] == cb["unitAmounts"]]
        if not hit or hit[0] in matched.values():
            d("EXTRA", "baskets", addr, actual={"symbol": b["symbol"], "constituents": b["constituents"],
                                                "unitAmounts": b["unitAmounts"]}, at=b["at"],
              note="BasketFactory created a basket the config does not list")
            continue
        matched[addr] = hit[0]
        cb = exp["baskets"][hit[0]]
        scalar("baskets", f"{addr}.name", cb["name"], b["name"], b["at"])
        scalar("baskets", f"{addr}.symbol", cb["symbol"], b["symbol"], b["at"])
        adm = st["basketsAdmitted"].get(addr)
        if not adm:
            d("MISSING", "baskets", f"{addr}.BasketAdmitted", note="created but no QuoteRegistry.BasketAdmitted")
        elif adm["compositionHash"] != b["compositionHash"]:
            d("CHANGED", "baskets", f"{addr}.compositionHash", b["compositionHash"], adm["compositionHash"], adm["at"])
    for i, cb in enumerate(exp["baskets"]):
        if i not in matched.values():
            d("MISSING", "baskets", cb["symbol"], expected={"constituents": cb["constituents"],
                                                            "unitAmounts": cb["unitAmounts"]})
    for addr, adm in st["basketsAdmitted"].items():
        if addr not in st["basketsCreated"]:
            d("EXTRA", "baskets", addr, at=adm["at"], note="BasketAdmitted with no BasketCreated from the BasketFactory")

    # --- quotes: tokens from the config, plus the matched baskets
    want_quotes = dict(exp["quotes"])
    for addr, i in matched.items():
        cb = exp["baskets"][i]
        want_quotes[addr] = {"name": cb["symbol"], "kind": 1, "isUsd": False, "symbolHash": kecc(cb["symbol"]),
                             "flags": 0, "revoked": False}  # decimals / minCrankRaw: the basket's own (price-derived)
    for addr, q in st["quotes"].items():
        if q.get("orphan"):
            d("EXTRA", "quotes", addr, at=q["at"], note="a setter event for a quote never admitted")
            continue
        w = want_quotes.get(addr)
        if w is None:
            name = exp["notAdmittedInConfig"].get(addr)
            d("EXTRA", "quotes", addr, actual={"kind": q["kind"], "symbolHash": q["symbolHash"]}, at=q["at"],
              note=f"{name}: admitAtDeploy is false in the config" if name else "not in the config")
            continue
        for f in ("kind", "isUsd", "decimals", "symbolHash", "minCrankRaw", "flags", "revoked"):
            if f in w:
                scalar("quotes", f"{w['name']}.{f}", w[f], q.get(f), q["at"])
        if q.get("readmitted"):
            d("EXTRA", "quotes", f"{w['name']}", note="QuoteAdmitted more than once")
    for addr, w in want_quotes.items():
        if addr not in st["quotes"]:
            d("MISSING", "quotes", f"{w['name']} {addr}")

    # --- price pools
    for addr, p in st["pricePools"].items():
        w = exp["pricePools"].get(addr)
        name = exp["quotes"].get(addr, {}).get("name", addr)
        if w is None:
            d("EXTRA", "pricePools", addr, at=p["at"], note="pools set for a quote the config gives none")
            continue
        scalar("pricePools", f"{name}.maxDeviationBps", w["maxDeviationBps"], p["maxDeviationBps"], p["at"])
        got = [{"kind": x["kind"], "pool": lo(x["pool"]), "poolId": lo(x["poolId"]), "twapWindow": x["twapWindow"],
                "minLiquidity": x["minLiquidity"], "reader": lo(x["reader"])} for x in p["pools"]]
        if got != w["pools"]:
            d("CHANGED", "pricePools", f"{name}.pools", w["pools"], got, p["at"])
    for addr, w in exp["pricePools"].items():
        if addr not in st["pricePools"]:
            d("MISSING", "pricePools", exp["quotes"][addr]["name"])

    # --- venues and readers
    got_venues = {f: v["kind"] for f, v in st["priceVenues"].items() if v["approved"]}
    for f, k in got_venues.items():
        if f not in exp["priceVenues"]:
            d("EXTRA", "priceVenues", f, actual=k, at=st["priceVenues"][f]["at"])
        else:
            scalar("priceVenues", f, exp["priceVenues"][f], k, st["priceVenues"][f]["at"])
    for f in exp["priceVenues"]:
        if f not in got_venues:
            d("MISSING", "priceVenues", f, expected=exp["priceVenues"][f])
    for k, r in st["priceReaders"].items():
        if k not in exp["priceReaders"]:
            d("EXTRA", "priceReaders", k, actual=r["reader"], at=r["at"])
        else:
            scalar("priceReaders", k, exp["priceReaders"][k], lo(r["reader"]), r["at"])
    for k in exp["priceReaders"]:
        if k not in st["priceReaders"]:
            d("MISSING", "priceReaders", k, expected=exp["priceReaders"][k])
    for r in sorted(st["priceReadersEver"]):
        if lo(r) not in exp["priceReaders"].values():
            d("EXTRA", "priceReaders", r, note="registered at some point: isPriceReader stays true (Portal.isReserved)")
    scalar("registrySettings", "priceReadGasCap", exp["priceReadGasCap"], st["priceReadGasCap"])

    # --- the v4 quote add-on's own contracts (run D3, T6): --after addon only
    if exp.get("addon"):
        want, got = exp["addon"], st.get("addon") or {"keepers": {}, "namedHooks": {}, "feeds": {}, "params": {}, "bands": {},
                                                      "pricedAssets": {}}
        for reg, wants in (("keepers", want["keepers"]), ("namedHooks", want["namedHooks"])):
            on = sorted(lo(k) for k, x in got[reg].items() if x["on"])
            for k in on:
                if k not in wants:
                    d("EXTRA", "addon", f"{reg}.{k}", at=got[reg][k])
            for k in wants:
                if k not in on:
                    d("MISSING", "addon", f"{reg}.{k}")
        for asset, f in got["feeds"].items():
            w = want["feeds"].get(lo(asset))
            if w is None:
                d("EXTRA", "addon", f"feeds.{asset}", at=f, note="a feed the config's addon block does not plan")
                continue
            scalar("addon", f"feeds.{asset}.poolId", w["poolId"], lo(f["poolId"]), f)
            scalar("addon", f"feeds.{asset}.hooks", w["hooks"], lo(f["hooks"]), f)
            for k in ("minSpacing", "maxAge", "minSamples", "minLiquidity"):
                scalar("addon", f"feeds.{asset}.{k}", w[k], got["params"][asset][k], f)
        for asset in want["feeds"]:
            if asset not in {lo(x) for x in got["feeds"]}:
                d("MISSING", "addon", f"feeds.{asset}")
        for asset, b in got["bands"].items():
            w = want["bands"].get(lo(asset))
            if w is None:
                d("EXTRA", "addon", f"bands.{asset}", at=b, note="a band the config's addon block does not plan")
                continue
            scalar("addon", f"bands.{asset}.lo", w["lo"], b["lo"], b)
            scalar("addon", f"bands.{asset}.hi", w["hi"], b["hi"], b)
        for asset in want["bands"]:
            if asset not in {lo(x) for x in got["bands"]}:
                d("MISSING", "addon", f"bands.{asset}")
        for asset, x in got["pricedAssets"].items():
            if lo(asset) not in want["priced"]:
                d("EXTRA", "addon", f"prices.{asset}", at=x, note="a price for an asset the config's addon block does not name")
                continue
            w = (want.get("prices") or {}).get(lo(asset))  # round 8 (T11): the Safe's price and expiry are the config's
            if w is None:
                continue
            at = {k: x[k] for k in ("block", "tx", "logIndex") if k in x}
            if w["cleared"] or x.get("cleared"):
                scalar("addon", f"prices.{asset}.cleared", w["cleared"], bool(x.get("cleared")), at)
            else:
                scalar("addon", f"prices.{asset}.price", w["price"], x.get("price"), at)
                scalar("addon", f"prices.{asset}.expiry", w["expiry"], x.get("expiry"), at)
        for asset in (want.get("prices") or {}):
            if asset not in {lo(x) for x in got["pricedAssets"]}:
                d("MISSING", "addon", f"prices.{asset}")

    # --- one-shot basket-factory pointers
    for key, label in (("registryBasketFactory", "QuoteRegistry"), ("routerBasketFactory", "FeeRouter")):
        evs = st[key]
        if not evs:
            d("MISSING", "basketFactory", label, expected=exp["basketFactory"])
        for x in evs:
            scalar("basketFactory", label, exp["basketFactory"], lo(x["factory"]), x)
        if len(evs) > 1:
            d("EXTRA", "basketFactory", label, note=f"{len(evs)} BasketFactorySet events on a one-shot setter")

    # --- LineControl
    for f, k in st["dexFactories"].items():
        if f not in exp["dexFactories"]:
            d("EXTRA", "dexFactories", f, actual=k)
        else:
            scalar("dexFactories", f, exp["dexFactories"][f], k)
    for f, k in exp["dexFactories"].items():
        if f not in st["dexFactories"]:
            d("MISSING", "dexFactories", f, expected=k)
    for x in st["dexFactoryEvents"]:  # no deploy step corrects a kind: each correction is reported for review
        if x.get("corrected"):
            d("EXTRA", "dexFactories", x["factory"], actual=x["kind"], at={k: x[k] for k in ("block", "tx", "logIndex")},
              note=f"DexFactoryKindCorrected {x['oldKind']} -> {x['kind']}: no deploy step corrects a kind")
    post = exp.get("postUnpause") or {}
    if post.get("dexFactory"):  # run A21 (T6): 12.11a is exactly one DexFactoryAdded(factory, kind)
        f, k = post["dexFactory"]["factory"], post["dexFactory"]["kind"]
        evs = [x for x in st["dexFactoryEvents"] if lo(x["factory"]) == f]
        if [(x["kind"], bool(x.get("corrected"))) for x in evs] != [(k, False)]:
            d("CHANGED" if evs else "MISSING", "dexFactories", f"{f}.12.11a", expected=[{"event": "DexFactoryAdded",
                                                                                         "kind": k}],
              actual=[{"event": "DexFactoryKindCorrected" if x.get("corrected") else "DexFactoryAdded", "kind": x["kind"],
                       "block": x["block"], "tx": x["tx"]} for x in evs],
              note="step 12.11a: exactly one DexFactoryAdded(factory, kind) (the canary manifest's dexFactory)")
    if post.get("priceVenue"):  # run A21 (T6): 12.11b is exactly one PriceVenueSet(factory, false, 0, true, kind)
        f, k = post["priceVenue"]["factory"], post["priceVenue"]["kind"]
        want = [{"oldApproved": False, "oldKind": ZERO32, "newApproved": True, "newKind": k}]
        evs = [x for x in st["priceVenueEvents"] if lo(x["factory"]) == f]
        got = [{"oldApproved": x["oldApproved"], "oldKind": lo(x["oldKind"]), "newApproved": x["newApproved"],
                "newKind": lo(x["newKind"])} for x in evs]
        if got != want:
            d("CHANGED" if evs else "MISSING", "priceVenues", f"{f}.12.11b", expected=want, actual=got,
              note="step 12.11b: exactly one PriceVenueSet(factory, false, 0, true, kind) (the canary manifest's "
                   "priceVenue)")
    for k, v in exp["lineSettings"].items():
        scalar("lineSettings", k, v, lo(st["lineSettings"][k]))
    scalar("pause", "launchesPaused", exp["launchesPaused"], st["launchesPaused"])

    # --- Zap
    got_zap = sorted(p for p, ok in st["zapPools"].items() if ok)
    for p in got_zap:
        if p not in exp["zapPools"]:
            d("EXTRA", "zapPools", p)
    for p in exp["zapPools"]:
        if p not in got_zap:
            d("MISSING", "zapPools", p)

    # --- FeeRouter, TakeoverDesk
    for k, v in exp["routerSettings"].items():
        scalar("routerSettings", k, v, lo(st["routerSettings"][k]))
    for k, v in exp["deskSettings"].items():
        scalar("deskSettings", k, v, st["deskSettings"].get(k))

    # --- IdentityClaims
    provs = st["identityProviders"]
    for p in sorted(set(provs)):
        if p not in exp["identityProviders"]:
            d("EXTRA", "identityProviders", p)
    for p in exp["identityProviders"]:
        if p not in provs:
            d("MISSING", "identityProviders", p)
    for k, v in exp["identitySigners"].items():
        got = st["identitySigners"][k]
        scalar("identitySigners", k, v, [lo(x) for x in got] if k == "signers" else got)

    # --- wiring (one-shot)
    for key, want in exp["wiring"].items():
        evs = st["wiring"].get(key, [])
        if not evs:
            d("MISSING", "wiring", key, expected=want)
            continue
        if len(evs) > 1:
            d("EXTRA", "wiring", key, note=f"{len(evs)} events on a one-shot setter")
        got = evs[-1]["args"]
        got = {k: ({kk: lo(vv) for kk, vv in v.items()} if isinstance(v, dict) else lo(v)) for k, v in got.items()}
        scalar("wiring", key, want, got, {k: evs[-1][k] for k in ("block", "tx", "logIndex")})

    # --- Safe actions on launches: none before the final unpause
    for x in st["admin"]:
        d("EXTRA", "adminActions", x["event"], actual=x["args"], at={k: x[k] for k in ("block", "tx", "logIndex")},
          note="a Safe action on a launch before the final unpause")

    # --- launches, per stage
    if exp["stage"] == "configured":
        for x in st["launches"]:
            d("EXTRA", "launches", x["token"],
              actual={"creator": x["creator"], "launcher": x["launcher"], "quote": x["quote"]},
              at={k: x[k] for k in ("block", "tx", "logIndex")}, note="--stage configured expects no launch yet")
    else:
        excluded = set(exp.get("canaryExcluded") or [])  # run A12: the manifest's skipped / dropped canaries
        want = {a for a, w in want_quotes.items() if w["name"] not in excluded}
        seen = {}
        for x in st["launches"]:
            at = {k: x[k] for k in ("block", "tx", "logIndex")}
            q = lo(x["quote"])
            if exp["stage"] == "post-unpause" and lo(x["launcher"]) != exp["safe"]:
                continue  # run A21 (T6): a launch after the unpause by anyone but the Safe: listed, never compared
            if lo(x["creator"]) != exp["safe"]:
                d("EXTRA", "launches", x["token"], actual={"creator": x["creator"], "quote": q}, at=at,
                  note="a launch whose creator is not the Safe")
            elif lo(x["launcher"]) != exp["safe"]:
                # AF-121: a contract launcher's WALLET launch can name the Safe as creator of record; a canary is the
                # Safe's only if the Safe also launched it.
                d("EXTRA", "launches", x["token"], actual={"creator": x["creator"], "launcher": x["launcher"],
                                                           "quote": q}, at=at,
                  note="a launch naming the Safe as creator that the Safe did not launch")
            elif q not in want:
                d("EXTRA", "launches", x["token"], actual={"quote": q}, at=at, note="a canary on a quote not expected")
            elif q in seen:
                d("EXTRA", "launches", x["token"], actual={"quote": q}, at=at, note="a second canary on this quote")
            else:
                seen[q] = x["token"]
        for q in sorted(want - set(seen)):
            d("MISSING", "launches", want_quotes[q]["name"], note="no canary launch on this quote")

    # --- dev locks (Vesting vault V5), per stage: no Portal-deposited lock before the canary; then exactly the dev-lock
    # canary's. R2-T-1: only a lock whose depositor is the Portal is compared (`third_party_locks` lists the others).
    dl = exp["devLock"]
    at = lambda x: {k: x[k] for k in ("block", "tx", "logIndex")}  # noqa: E731
    portal_locks = [x for x in st["devLocks"] if lo(x["depositor"]) == dl["portal"]
                    and (exp["stage"] != "post-unpause" or lo(x["token"]) in safe_launch_tokens(exp, st))]
    if exp["stage"] == "configured":
        for x in portal_locks:
            d("EXTRA", "devLocks", str(x["id"]), actual={"token": x["token"], "beneficiary": x["beneficiary"]},
              at=at(x), note="--stage configured expects no Portal-deposited lock in the vesting vault yet")
    else:
        token = lo(seen.get(dl["quoteAddress"])) if seen.get(dl["quoteAddress"]) else None
        mine = [x for x in portal_locks if token and lo(x["token"]) == token]
        for x in portal_locks:
            if x not in mine:
                d("EXTRA", "devLocks", str(x["id"]), actual={"token": x["token"], "beneficiary": x["beneficiary"],
                                                             "depositor": x["depositor"]}, at=at(x),
                  note=f"a Portal-deposited lock other than the {dl['quote']} canary's dev lock before the final unpause")
        if token and not mine:
            d("MISSING", "devLocks", dl["quote"], note=f"the {dl['quote']} canary has no dev lock (Locked)")
        for x in mine[1:]:
            d("EXTRA", "devLocks", str(x["id"]), at=at(x),
              note=f"a second Portal-deposited lock of the {dl['quote']} canary token")
        if mine:
            x = mine[0]
            buys = [b for b in st["openingBuys"] if lo(b["token"]) == token and b["tx"] == x["tx"]]
            # R2-T-9: the first tranche, `firstUnlock`, is the lock's block timestamp + DEV_LOCK_FIRST_UNLOCK_AFTER
            ts = x.get("blockTimestamp")
            want_lock = {"beneficiary": exp["safe"], "depositor": dl["portal"], "interval": dl["interval"],
                         "count": dl["count"], "firstUnlock": None if ts is None else ts + dl["firstUnlockAfter"]}
            got_lock = {"beneficiary": lo(x["beneficiary"]), "depositor": lo(x["depositor"]),
                        "interval": x["interval"], "count": x["count"], "firstUnlock": x["firstUnlock"]}
            if len(buys) != 1:
                d("MISSING", "devLocks", f"{dl['quote']}.OpeningBuy", at=at(x),
                  note="the dev lock's launch transaction has no single OpeningBuy of the token")
            else:
                want_lock["amount"] = buys[0]["tokensOut"] * dl["lockBps"] // 10_000  # the Portal's floor split
                got_lock["amount"] = x["amount"]
                scalar("devLocks", f"{dl['quote']}.openingBuyRecipient", exp["safe"], lo(buys[0]["recipient"]), at(x))
            scalar("devLocks", f"{dl['quote']}", want_lock, got_lock, at(x))
    return diffs


def third_party_locks(exp, st):
    """R2-T-1: every vault Locked the Portal did not deposit (activity: reported for a human, never a difference). Run
    A21 (T6): after the unpause also every Portal-deposited lock of a token the Safe did not launch (a launch's dev lock
    by anyone else)."""
    post = exp["stage"] == "post-unpause"
    return [{k: x[k] for k in ("id", "token", "beneficiary", "depositor", "amount", "firstUnlock", "interval", "count",
                               "block", "tx", "logIndex")}
            for x in st["devLocks"] if lo(x["depositor"]) != exp["devLock"]["portal"]
            or (post and lo(x["token"]) not in safe_launch_tokens(exp, st))]


def safe_launch_tokens(exp, st):
    """The tokens the Safe launched (launcher the Safe): the canaries."""
    return {lo(x["token"]) for x in st["launches"] if lo(x["launcher"]) == exp["safe"]}


def third_party_launches(exp, st):
    """Run A21 (T6): at --stage post-unpause, every launch whose launcher is not the Safe (anyone may launch once
    12.11 unpaused): activity, listed in the report and printed, never a difference."""
    if exp["stage"] != "post-unpause":
        return []
    return [{k: x[k] for k in ("token", "creator", "launcher", "quote", "block", "tx", "logIndex")}
            for x in st["launches"] if lo(x["launcher"]) != exp["safe"]]


def stamp_portal_locks(client, exp, st):
    """R2-T-9: each Portal-deposited lock's block timestamp (its `firstUnlock` is checked against it)."""
    for x in st["devLocks"]:
        if lo(x["depositor"]) == exp["devLock"]["portal"]:
            x["blockTimestamp"] = client.block_timestamp(x["block"], x.get("blockHash"))


# ==================================================================== main
def jsonable(o):
    if isinstance(o, set):
        return sorted(o)
    raise TypeError(type(o))


def run(args, transport=None, sleep=None, log=print):
    table = event_table(args.src)
    if args.dry_run:
        print_table(table)
        return 0
    cfg, pred, contracts = load_inputs(args.config, args.predicted)
    try:
        mpath = args.canary_manifest or manifest_beside(args.config)
        excluded = canary_manifest_excluded(mpath)  # run A12
        post = post_unpause_plan(mpath, args.after) if args.stage == "post-unpause" else None  # run A21 (T6)
        exp = expected_state(cfg, contracts, args.stage, canary_excluded=excluded, post=post)
        if args.after == "addon":  # run D3 (T6): the add-on's contracts, table and plan; no other stage reads them
            variant = "anvil" if "_standIns" in cfg else "production"
            default = os.path.join(ADDON_DOCS, f"addon-predicted-addresses{'.anvil' if variant == 'anvil' else ''}.json")
            added = addon_contracts(args.addon_predicted or default)
            table = dict(table, **addon_event_table())
            contracts = dict(contracts, **added)
            apply_addon_plan(exp, addon_plan(cfg, contracts))
    except KeyError as e:
        raise InputError(f"{args.config} has no {e} (the scan needs every field bundle 1 and the checker use)")
    defaults = source_defaults(args.src)
    endpoints = args.rpc_url or ([os.environ["ARC_RPC_URL"]] if os.environ.get("ARC_RPC_URL") else []) + \
        [e for e in cfg.get("rpc", {}).get("endpoints", []) if e != os.environ.get("ARC_RPC_URL")]
    rehearsal = "_standIns" in cfg  # RA-T-3: a loopback node (a local fork) only for a rehearsal config
    bad = [deploy_rpc.host_of(e) for e in endpoints if not deploy_rpc.endpoint_allowed(e, rehearsal)]
    if bad:  # Tooling D1 I9a: ARC_RPC_URL or Arc's official endpoints, nothing else (host only in the message)
        raise InputError(f"refusing RPC host(s) {bad}: the scan uses only ARC_RPC_URL, "
                         f"{' or '.join(deploy_rpc.OFFICIAL_ENDPOINTS)} (Tooling D1 I9a); a loopback node only with "
                         "a rehearsal config (_standIns, RA-T-3)")
    kw = {"log": log}
    if transport:
        kw["transport"] = transport
    if sleep:
        kw["sleep"] = sleep
    client = scan.Client(endpoints, int(cfg["chainId"]), **kw)
    client.min_head = args.to_block  # R2-T-9: an endpoint whose own head is below --to-block is refused
    head = client.head()
    if args.to_block > head:
        raise InputError(f"--to-block {args.to_block} is past the head {head}")
    log(f"scan: chain {cfg['chainId']}, blocks {args.from_block}..{args.to_block} ({args.to_block - args.from_block + 1}),"
        f" {len(contracts)} contracts, chunk {args.chunk}, head {head}")
    logs, stats = scan.scan(client, list(contracts.values()), args.from_block, args.to_block, args.chunk, log=log)
    events, unknown = decode_logs(logs, table, contracts)
    st = replay(events, defaults)
    stamp_portal_locks(client, exp, st)
    third = third_party_locks(exp, st)
    launches3 = third_party_launches(exp, st)
    diffs = compare(exp, st)
    for u in unknown:
        diffs.append({"kind": "UNKNOWN", "registry": "events", "key": u["topic0"], "at": u, "note": u["why"]})

    by_class = {}
    for e in events:
        by_class[e["cls"]] = by_class.get(e["cls"], 0) + 1
    report = {
        "tool": "tools/portal9-eventscan/eventscan.py",
        "inputs": {"config": os.path.relpath(args.config, REPO), "configSha256": sha256_file(args.config),
                   "predicted": os.path.relpath(args.predicted, REPO), "predictedSha256": sha256_file(args.predicted),
                   "stage": args.stage, "after": args.after},
        "chainId": int(cfg["chainId"]), "fromBlock": args.from_block, "toBlock": args.to_block, "head": head,
        "endpoints": [scan.host(e) for e in client.endpoints],  # DEPLOY-9: hosts only (the report is committed)
        "rpc": dict(stats, requests=client.requests, retries=client.retries),
        "contracts": contracts,
        "logs": {"total": len(logs), "decoded": len(events), "unknown": len(unknown), "byClass": by_class},
        "expected": exp, "state": st, "thirdPartyLocks": third, "thirdPartyLaunches": launches3, "differences": diffs,
        "result": "CLEAN" if not diffs else "DIFFERENCES",
    }
    report_path = args.report or os.path.join(tempfile.gettempdir(),
                                              f"portal9-eventscan-{args.from_block}-{args.to_block}.json")
    with open(report_path, "w") as f:
        json.dump(report, f, indent=1, sort_keys=True, default=jsonable)
        f.write("\n")

    log(f"logs: {len(logs)} ({by_class}), unknown {len(unknown)}; rpc {client.requests} requests, "
        f"{stats['chunks']} chunks, {stats['splits']} splits, {stats['duplicatesDropped']} duplicates dropped")
    regs = ["quotes", "baskets", "pricePools", "priceVenues", "priceReaders", "registrySettings", "basketFactory",
            "dexFactories", "lineSettings", "pause", "zapPools", "routerSettings", "deskSettings",
            "identityProviders", "identitySigners", "wiring", "adminActions", "launches", "devLocks", "events"]
    for r in regs:
        n = [x for x in diffs if x["registry"] == r]
        log(f"  {r:18} {'ok' if not n else f'{len(n)} difference(s)'}")
    if exp.get("addon"):
        n = [x for x in diffs if x["registry"] == "addon"]
        log(f"  {'addon':18} {'ok' if not n else f'{len(n)} difference(s)'}")
        for x in (st.get("addon") or {}).get("overrides", []):  # a Safe's decision, marked by the feed: seen, not a difference
            log(f"price override: {x['asset']} {x['oldPrice']} -> {x['price']} (block {x['block']} tx {x['tx']})")
    for x in third:  # R2-T-1: activity, for a human to look at; never a difference
        log(f"third-party lock (activity, not compared): id {x['id']} token {x['token']} beneficiary "
            f"{x['beneficiary']} depositor {x['depositor']} amount {x['amount']} (block {x['block']} tx {x['tx']})")
    for x in launches3:  # run A21 (T6): after the unpause, anyone's launch; activity, never a difference
        log(f"third-party launch (activity, not compared): token {x['token']} quote {x['quote']} creator {x['creator']} "
            f"launcher {x['launcher']} (block {x['block']} tx {x['tx']})")
    for x in diffs:
        at = x.get("at") or {}
        where = f" (block {at['block']} tx {at['tx']})" if isinstance(at, dict) and "block" in at else ""
        extra = "".join(f" {k}={json.dumps(x[k], default=jsonable)}" for k in ("expected", "actual") if k in x)
        log(f"{x['kind']:8} {x['registry']}: {x['key']}{extra}{where}{' - ' + x['note'] if x.get('note') else ''}")
    log(f"report: {report_path}")
    log("Portal9 eventscan CLEAN" if not diffs else f"Portal9 eventscan FAILED: {len(diffs)} difference(s)")
    return 0 if not diffs else 1


def parse_args(argv):
    p = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    p.add_argument("--dry-run", action="store_true", help="print the event / topic0 table from src and exit")
    p.add_argument("--from-block", type=int, help="the deploy's first block (stage A's first transaction)")
    p.add_argument("--to-block", type=int, help="the checker's block (the head when the checker passed)")
    p.add_argument("--stage", choices=["configured", "final", "post-unpause"],
                   help="configured: after step 10, no launch and no Portal-deposited vault lock expected; final: after the canary "
                        "(step 12.11), exactly one Safe-created canary per admitted quote and basket, and exactly one "
                        "Portal-deposited lock in the vesting vault, the dev-lock canary's (Vesting vault V5); other "
                        "depositors' locks are third-party activity (R2-T-1); post-unpause (run A21, T6): final's set "
                        "after 12.11's unpause (launchesPaused false), with --after 12.11a exactly one DexFactoryAdded "
                        "and with --after 12.11b also exactly one PriceVenueSet, from the canary manifest's dexFactory "
                        "and priceVenue; launches and their dev locks by anyone but the Safe, and trades, are listed, "
                        "never differences")
    p.add_argument("--after", choices=list(POST_UNPAUSE_STEPS),
                   help="with --stage post-unpause: the last post-unpause step executed (12.11, 12.11a or 12.11b), or addon "
                        "(run D3): after the add-on's steps, as --config's `addon` block plans them")
    p.add_argument("--addon-predicted", help="with --after addon: the add-on's predicted file (default: its file for this "
                                             "kind of config)")
    p.add_argument("--rpc-url", action="append", type=deploy_rpc.rpc_arg,  # AF-13: `arc` / `arc2`, never a URL
                   help="repeatable; default ARC_RPC_URL then the config's rpc.endpoints; only ARC_RPC_URL and Arc's "
                        "official endpoints are accepted (Tooling D1 I9a)")
    p.add_argument("--config", default=DEFAULT_CONFIG)
    p.add_argument("--predicted", default=DEFAULT_PREDICTED)
    p.add_argument("--canary-manifest", help="run A12: the canary manifest (default: the one beside --config when it "
                                             "exists); its skipped / dropped canaries have no launch at --stage final")
    p.add_argument("--report", help="JSON report path (default $TMPDIR/portal9-eventscan-<from>-<to>.json)")
    p.add_argument("--chunk", type=int, default=1000,
                   help="blocks per eth_getLogs (rpc.mainnet.arc.io serves 1,000, measured 2026-10-10)")
    p.add_argument("--src", default=SRC, help=argparse.SUPPRESS)
    a = p.parse_args(argv)
    if not a.dry_run and (a.from_block is None or a.to_block is None or a.stage is None):
        p.error("--from-block, --to-block and --stage are required (or --dry-run)")
    if (a.stage == "post-unpause") != (a.after is not None):
        p.error("--after is required with --stage post-unpause, and only with it")
    if not a.dry_run and a.from_block > a.to_block:
        p.error("--from-block is after --to-block")
    return a


def main(argv=None):
    try:
        return run(parse_args(argv))
    except (InputError, SolParseError, scan.RpcError, OSError, KeyError, ValueError) as e:
        print(f"portal9-eventscan: {type(e).__name__}: {e}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
