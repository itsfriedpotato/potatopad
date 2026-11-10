#!/usr/bin/env python3
"""Portal 9 deploy preflight (DEPLOY_RUNBOOK.md §2). READ-ONLY: no key, no signing, no broadcast, no forge.

It lists EVERY reason the config is not ready for P7 at once, then exits 1 if there is any (0 only when there are
none). It is a pre-check for the hand-off, not the gate: the authoritative gates stay where they are and still run
(forge `_requireReady` in script/Portal9DeployBase.sol at every entry point, `tools/portal9-deploy safe-creation`,
and `tools/portal9-deploy check`). Python 3 standard library only; keccak-256 and the read-only RPC client come from
rpc.py beside it.

    python3 tools/deploy-config/preflight.py                          # offline: the config alone
    # ARC_RPC_URL and ARC_RPC_URL_2 in the environment (runbook §2), never a URL on argv (AF-13):
    python3 tools/deploy-config/preflight.py --rpc-url arc --rpc-url-2 arc2
                                                                      # + live reads on Arc (chain, code, the Safe)
    python3 tools/deploy-config/preflight.py --rpc-url arc --rpc-url-2 arc2 --safe-nonce N
                                                                      # run A14 (AF-202): after bundle 1 only, with an
                                                                      # extension approval (AF-110): nonce() must be N

Offline it refuses: any null outside the by-design list (`BY_DESIGN_NULL`), a stand-in or anvil address, a
rehearsal-marked config, the wrong chain id, an un-re-measured config (still at the R12b pin), the identity signer set
not 3 ascending addresses, line values that differ from spec §10 step 4, and the address-role rules of
PORTAL9_DEPLOY_SCRIPTS_REPORT.md §5.1, an infrastructure address that is not Arc's known value (arc_constants.py:
the spec header's PoolManager / PositionManager / Universal Router / Permit2, USDC, the quotes, factories and pools),
a mixed-case address that fails its EIP-55 checksum, and a headCheck whose proposedValuesHold is not true; it notes
every all-lowercase input address (no checksum). With --rpc-url it also refuses: an RPC that is not chain 5042 or is a local
node (anvil, hardhat, ganache), no code at the Safe, a Safe whose own code is not a listed SafeProxy
runtime, whose VERSION() is not 1.4.1 (round 8, T2: a v1.5.0 Safe is refused, its proxy code hash up front), whose threshold is < 2, which an operational key owns, whose nonce() is
not the expected one (0, the default, before bundle 1, gate check 15; run A14, AF-202: `--safe-nonce N` above 0 is
accepted only when the approval beside the config is an extension approval after bundle 1, AF-110, runbook §3.2, and
then nonce() must equal N exactly, as `tools/portal9-deploy check --safe-nonce`; every other check is unchanged), or
whose creation transaction does not verify (safe_creation.py, IA-F3b), a measuredAtBlock above the
RPC's head or more than MAX_MEASURE_AGE_BLOCKS (~24 h) below it ((j), M's ruling 3), and an identity cold signer that
is a Safe owner ((j), M's ruling 4). Offline, (j) also refuses a measuredAtBlockMaxAge that would raise that limit, and
an addresses.identityColdSigner that is absent, not one of the three signers, or any of the deployer, the pauser, the
keeper, the canary trader, a hotKeys entry, buybackWallet or teamWallet. teamWallet may be the Safe ((j), M's ruling 2).
AF-04 (M, 2026-10-17; DR-D-08 over all three keys): any of the three line.identitySigners.signers that is a Safe owner
(offline: addresses.safeOwners; live: the Safe's getOwners), the deployer, the pauser or any other role address
(every address in addresses.*, hotKeys included) is refused.

Round 10 (owner ruling 2026-11-09; safe_pin.py): a config whose `safePin` names addresses.safe, and only the compiled-in
arc_constants.PINNED_OPS_SAFE, is the owner's existing Safe used as it is. Offline, every problem of the pin itself is
listed; live, every pinned fact is read (singleton, owners, threshold, guard and module guard empty, fallback handler,
the modules in order with their code hashes and each kept module's denied key off, and before bundle 1 no log after
reviewedThroughBlock but SafeReceived). Its expectedLiveNonce (the history 0 .. expectedLiveNonce - 1 was reviewed) is
the nonce BASE: the expected nonce() before bundle 1 is the base (above it: unreviewed transactions), `--safe-nonce N`
defaults to it, and N above it needs the extension approval exactly as N above 0 does for a fresh Safe. buybackWallet
may be an owner of THAT Safe only, when the pin lists it and its live facts hold; every other operational key is still
refused. Without a pin nothing here changes: base 0, and the checks and messages are as before.
"""
import argparse
import json
import os
import re
import sys
import urllib.parse
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from rpc import Rpc, RpcError, keccak256, selector  # noqa: E402
import rpc as rpc_mod  # noqa: E402  (Tooling D1 I9a: the official-endpoint rule)
import arc_constants  # noqa: E402
import safe_creation  # noqa: E402
import remeasure  # noqa: E402  (AF-91: the approval's values within their bands)
import measure  # noqa: E402  (AF-144: REQUIRED_ADDRESSES, the one list)
import safe_pin  # noqa: E402  (round 10: the owner ruling's pinned Safe)

REPO = os.path.dirname(os.path.dirname(HERE))
CONFIG = os.path.join(REPO, "docs", "portal9", "deploy", "portal9-deploy-config.json")

ARC_CHAIN_ID = 5042
R12B_PIN = 23926200  # measuredAtBlock as committed (R12b); P7 re-measures at the head (runbook §5.3 step 1)
SPEC_LINE = arc_constants.SPEC_LINE  # spec §10 step 4, R-FR-2; (j): one definition, also generated for forge
SIGNER_COUNT, SIGNER_THRESHOLD = 3, 2  # spec §10 step 4, R-ID-3
# (j) M's ruling 3: measuredAtBlock may be at most ~24 hours old at the live preflight: 170,000 blocks at ~0.508 s
# (86,360 s). The config may only LOWER it (`measuredAtBlockMaxAge`, optional; measure.py keeps it on --write).
MAX_MEASURE_AGE_BLOCKS = arc_constants.MAX_MEASURE_AGE_BLOCKS  # 170,000; one definition, also the forge gate's (I9b)
MAX_AGE_KEY = "measuredAtBlockMaxAge"
SAFE_OWNERS, SAFE_THRESHOLD = "safeOwners", "safeThreshold"  # Tooling D1 DEPLOY-1..4 (verify_batch.py)
TREASURY_ADD_ON = "treasuryAddOn"  # Tooling D1 DEPLOY-5..8: null until Potato supplies it (the add-on check is pending)
# (j) M's ruling 4: the cold signer key, one of line.identitySigners.signers: the backup key, which does not sign in
# normal operation (a claim it signs alerts, R-ID-11). AF-70 (P9 audit final changes; M's I4 ruling, RULED 2026-10-15):
# the three keys are held by three independent signing services, one each, not option A (one service holding two); the
# check below is unchanged (text only). It is never any of these roles (nor a Safe owner, checked live); a Safe signer
# PERSON may hold it, as a separate key.
COLD_SIGNER = "identityColdSigner"
COLD_SIGNER_NOT = ("deployer", "pauser", "keeper", "canaryTrader", "buybackWallet", "teamWallet")

# Every address the preflight requires, with the input it is (DEPLOY_RUNBOOK.md §1): safe, pauser, deployer,
# buybackWallet, teamWallet, canaryTrader, keeper. AF-144 (run A8): measure.py's list, which --write also puts in the
# config's deploy.requiredAddresses, so the two cannot drift.
# Vesting vault V5 (design E15): no lockVault input; the vault is a stage-A contract (CREATE2, constructor (Safe)).
REQUIRED_ADDRESSES = measure.REQUIRED_ADDRESSES

# Anvil's ten default accounts (the public test mnemonic) and every stand-in this repo uses (the anvil config, the
# rehearsal, test/deploy/ArgusV6DeployScripts.t.sol). Lower-case.
ANVIL_ACCOUNTS = {
    "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266", "0x70997970c51812dc3a010c7d01b50e0d17dc79c8",
    "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc", "0x90f79bf6eb2c4f870365e785982e1f101e93b906",
    "0x15d34aaf54267db7d7c367839aaf71a00a2c6a65", "0x9965507d1a55bcc2695c58ba16fb37d819b0a4dc",
    "0x976ea74026e726554db657fa54763abd0c3a0aa9", "0x14dc79964da2c08b23698b3d3cc7ca32193d9955",
    "0x23618e81e3f5cdf7f54c3d65f7fbc0abf5b21e8f", "0xa0ee7a142d267c1f36714e4a8f75612f20a79720",
}
KNOWN_STAND_INS = {
    "0xb0b0000000000000000000000000000000000b0b", "0x7ea000000000000000000000000000000000007e",
    "0xde91000000000000000000000000000000000de9", "0x9a05e00000000000000000000000000000009a05",
    "0xc4ea700000000000000000000000000000c4ea70", "0x00000000000000000000000000000000000a11ce",
    "0x00000000000000000000000000000000000b0b01", "0x1818000000000000000000000000000000001818",
}
LOCAL_CLIENTS = ("anvil", "hardhat", "ganache")


def by_design_null(cfg, path):
    """Nulls that are not inputs: a v4 spot cross-check pool has no TWAP, so measure.py writes null for its observation
    and window fields (pricePools[i].measured.*, and headCheck's harmonic* for its pool id)."""
    m = re.fullmatch(r"\.quotes\.([^.]+)\.pricePools\[(\d+)\]\.measured\..+", path)
    if m:
        pools = cfg.get("quotes", {}).get(m.group(1), {}).get("pricePools", [])
        i = int(m.group(2))
        return i < len(pools) and pools[i].get("venue") == "UNI_V4_SPOT"
    m = re.fullmatch(r"\.headCheck\.headroomOfPinFloors\.(0x[0-9a-fA-F]{64})\.harmonic\w+", path)
    if m:  # a 32-byte key is a v4 pool id (v3 / Aero pools are keyed by their 20-byte address)
        return any(p.get("poolId") == m.group(1) and p.get("venue") == "UNI_V4_SPOT"
                   for q in cfg.get("quotes", {}).values() for p in q.get("pricePools", []))
    # Tooling D1 DEPLOY-5..8: the treasury add-on's address is pending (Potato to supply it and its type); its null is
    # not an input the deploy waits for, and no check uses it yet.
    if path == f".addresses.{TREASURY_ADD_ON}":
        return True
    # PH-5: `measure.py --block <head> --no-head --write` (runbook §1 row 15, §5.3 step 1) writes "headCheck": null by
    # design (the pin IS the head, so there is no separate head re-measurement). Only the whole object, exactly null.
    if path == ".headCheck":
        return cfg.get("headCheck", 0) is None
    return False


def walk(o, path=""):
    if isinstance(o, dict):
        for k, v in o.items():
            yield from walk(v, f"{path}.{k}")
    elif isinstance(o, list):
        for i, v in enumerate(o):
            yield from walk(v, f"{path}[{i}]")
    else:
        yield path, o


def stand_in_reason(a):
    """Why `a` (a 0x address string) is a stand-in, or None."""
    lo = a.lower()
    if int(lo, 16) == 0:
        return "the zero address"
    if lo in ANVIL_ACCOUNTS:
        return "an anvil default account"
    if lo in KNOWN_STAND_INS:
        return "a rehearsal / test stand-in"
    if int(lo, 16) < 2 ** 32:
        return "a low placeholder address"
    if "0" * 16 in lo[2:]:  # 64 zero bits in a row: a hand-written placeholder, not a real key or contract
        return "a placeholder pattern (16 zero hex digits in a row)"
    return None


def is_address(v):
    return isinstance(v, str) and re.fullmatch(r"0x[0-9a-fA-F]{40}", v) is not None


def offline_problems(cfg):
    """Every offline problem; a config whose shape the checks cannot read is one problem, never a traceback (round 2)."""
    try:
        return _offline_problems(cfg)
    except (AttributeError, TypeError, KeyError, IndexError, ValueError) as e:
        return [f"the config's shape is not what measure.py writes ({type(e).__name__}: {e}); the offline checks "
                "could not run"]


def _offline_problems(cfg):
    p = []
    add = p.append
    if cfg.get("chainId") != ARC_CHAIN_ID:
        add(f"chainId is {cfg.get('chainId')!r}, not Arc mainnet {ARC_CHAIN_ID}")
    # A rehearsal config is never the deploy config.
    if "_standIns" in cfg:
        add("the config has a _standIns block: it is a rehearsal config (use portal9-deploy-config.json)")
    for path, v in walk(cfg):
        if isinstance(v, str) and ("STAND-IN" in v.upper() or "LOCAL ANVIL" in v.upper()):
            add(f"{path} is marked {'STAND-IN' if 'STAND-IN' in v.upper() else 'LOCAL ANVIL'}: {v[:80]!r}")
    # Every null outside the by-design list is a missing input.
    for path, v in walk(cfg):
        if v is None and not by_design_null(cfg, path):
            add(f"{path} is null")
    a = cfg.get("addresses", {})
    # PH-4: a deleted key is as missing as a null one (the null walk sees only keys that exist).
    for k in REQUIRED_ADDRESSES + ["safeCreationTx", "hotKeys", COLD_SIGNER]:
        if k not in a:
            add(f"addresses.{k} is absent (a required input: set it, or null while unknown)")
    for k in ("chainId", "measuredAtBlock", "line", "safeChecks"):
        if k not in cfg:
            add(f"{k} is absent")
    # Vesting vault V5: a config that still names the old input is stale (the forge loader refuses it too), and stage A
    # needs the vault's salt (`_lineSpec` reads deploy.salts.VestingVault).
    if "lockVault" in a:
        add("addresses.lockVault is present: since Vesting vault V5 the vesting vault is deployed at stage A "
            "(constructor (addresses.safe)), not an input; remove the key")
    dep = cfg.get("deploy", {})
    want_salt = "0x" + keccak256(f"{dep.get('saltNamespace')}:VestingVault".encode()).hex()
    if "VestingVault" not in dep.get("order", []) or dep.get("salts", {}).get("VestingVault") != want_salt:
        add("deploy.order / deploy.salts have no VestingVault with salt keccak256(saltNamespace ':VestingVault') "
            "(Vesting vault V5: re-run measure.py --write)")
    for k in REQUIRED_ADDRESSES:
        v = a.get(k)
        if v is None:
            continue  # reported by the null walk or the absence check
        if not is_address(v):
            add(f"addresses.{k} {v!r} is not a 20-byte hex address")
        elif stand_in_reason(v):
            add(f"addresses.{k} {v} is {stand_in_reason(v)}")
    txh = a.get("safeCreationTx")
    if txh is not None and not (isinstance(txh, str) and re.fullmatch(r"0x[0-9a-fA-F]{64}", txh)):
        add(f"addresses.safeCreationTx {txh!r} is not a 32-byte transaction hash")
    # Address roles (PORTAL9_DEPLOY_SCRIPTS_REPORT.md §5.1; spec §10 steps 1-2, R-FR-3).
    lo = {k: a[k].lower() for k in REQUIRED_ADDRESSES if is_address(a.get(k))}
    if "safe" in lo:
        for k in ("deployer", "pauser", "canaryTrader", "keeper", "buybackWallet"):
            if lo.get(k) == lo["safe"]:
                add(f"addresses.{k} is the Safe (§5.1: an operational key is never the Safe)")
    if "deployer" in lo and lo.get("buybackWallet") == lo["deployer"]:
        add("addresses.deployer is buybackWallet, the ARGUS dev wallet (spec §10 step 2: the deploy key is not the hot EOA)")
    for k in ("teamWallet", "buybackWallet"):  # Tooling D1 DEPLOY-5..8
        if lo.get(k) == arc_constants.PORTAL8_TREASURY_SAFE.lower():
            add(f"addresses.{k} is the Portal 8 treasury Safe {arc_constants.PORTAL8_TREASURY_SAFE} (Tooling D1 "
                "DEPLOY-5..8: never Portal 9's team or buyback wallet)")
    if TREASURY_ADD_ON not in a:
        add(f"addresses.{TREASURY_ADD_ON} is absent (Tooling D1 DEPLOY-5..8: null until Potato supplies it)")
    elif a[TREASURY_ADD_ON] is not None and not is_address(a[TREASURY_ADD_ON]):
        add(f"addresses.{TREASURY_ADD_ON} {a[TREASURY_ADD_ON]!r} is not a 20-byte hex address")
    if "buybackWallet" in lo and lo.get("teamWallet") == lo["buybackWallet"]:
        add("addresses.teamWallet equals buybackWallet (R-FR-3: the team wallet is a NEW team treasury)")
    if "deployer" in lo and lo.get("pauser") == lo["deployer"]:
        add("addresses.pauser equals the deployer (§5.1: the pauser is a separate key)")
    for k in ("keeper", "canaryTrader"):  # (i) Low 14: §5.1, the deploy key signs stages A and B only
        if "deployer" in lo and lo.get(k) == lo["deployer"]:
            add(f"addresses.{k} equals the deployer (§5.1: the deploy key signs stages A and B only)")
    hot = a.get("hotKeys")
    if not isinstance(hot, list):
        add("addresses.hotKeys is not a list")
        hot = []
    for i, h in enumerate(hot):
        if not is_address(h):
            add(f"addresses.hotKeys[{i}] {h!r} is not a 20-byte hex address")
        elif stand_in_reason(h):
            add(f"addresses.hotKeys[{i}] {h} is {stand_in_reason(h)}")
        elif h.lower() == lo.get("safe"):
            add(f"addresses.hotKeys[{i}] is the Safe")
    # (j) M's ruling 3: the config may only lower the live freshness limit.
    if MAX_AGE_KEY in cfg:
        m = cfg[MAX_AGE_KEY]
        if not (type(m) is int and 0 < m <= MAX_MEASURE_AGE_BLOCKS):
            add(f"{MAX_AGE_KEY} is {m!r}: it may only lower the limit, to an integer from 1 to "
                f"{MAX_MEASURE_AGE_BLOCKS:,} blocks (~24 h at ~0.508 s; M's ruling, 2026-10-06 (j))")
    # Re-measured at P7 (runbook §5.3 step 1).
    mab = cfg.get("measuredAtBlock")
    if not isinstance(mab, int) or isinstance(mab, bool) or mab <= R12B_PIN:
        if mab != R12B_PIN:
            add(f"measuredAtBlock is {mab!r}: not a block number after the R12b pin {R12B_PIN:,}")
    if mab == R12B_PIN:
        add(f"measuredAtBlock is still the R12b pin {R12B_PIN:,}: re-measure at the head "
            "(tools/deploy-config/measure.py --block <head> --no-head --write) and have M approve the diff")
    hc = cfg.get("headCheck")
    if hc is not None and not (isinstance(hc, dict) and hc.get("proposedValuesHold") is True):
        # (i) Low 15: measure.py's head re-measurement says the pinned values no longer hold at the head. A config written
        # with --no-head has headCheck null (PH-5): there is no head re-measurement to read, and nothing is checked here.
        add(f"headCheck.proposedValuesHold is {hc.get('proposedValuesHold') if isinstance(hc, dict) else hc!r}, not "
            "true: the values do not hold at the head; re-measure (runbook §1 row 15)")
    line = cfg.get("line", {})
    for k, want in SPEC_LINE.items():
        if line.get(k) != want:
            add(f"line.{k} is {line.get(k)!r}, not spec §10 step 4's {want} (a different value needs M's spec ruling)")
    ids = line.get("identitySigners", {})
    signers = ids.get("signers") or []
    if ids.get("count") != SIGNER_COUNT or ids.get("threshold") != SIGNER_THRESHOLD:
        add(f"line.identitySigners count/threshold is {ids.get('count')}/{ids.get('threshold')}, not "
            f"{SIGNER_COUNT}/{SIGNER_THRESHOLD} (R-ID-3)")
    if len(signers) != SIGNER_COUNT:
        add(f"line.identitySigners.signers has {len(signers)} address(es), not {SIGNER_COUNT} "
            "(the Safe's setSignerSet, runbook §5.3 step 9; the checker requires them)")
    elif not all(is_address(s) for s in signers):
        add("line.identitySigners.signers has an entry that is not a 20-byte hex address")
    else:
        ints = [int(s, 16) for s in signers]
        if ints != sorted(ints) or len(set(ints)) != len(ints):
            add("line.identitySigners.signers is not strictly ascending (setSignerSet requires it)")
        for s in signers:
            if stand_in_reason(s):
                add(f"line.identitySigners signer {s} is {stand_in_reason(s)}")
    signer_role_problems(a, signers if isinstance(signers, list) else [], add)
    cold_problems(a, signers, hot, add)
    signer_set_problems(a, hot, add, buyback_owner_ok=safe_pin.buyback_owner_exempt(cfg))
    p += safe_pin.problems(cfg)  # round 10: the owner ruling's pin, when the config has one
    # PH-7: the Safe facts every gate trusts are measure.py's canonical deployments, not just this file's say-so.
    p += safe_creation.canonical_problems(cfg.get("safeChecks", {}))
    # (i) Lows 11 and 13: infrastructure addresses pinned to Arc's known values; mixed-case addresses EIP-55 valid.
    p += arc_constants.infra_problems(cfg)
    p += arc_constants.eip55_problems(cfg)[0]
    return p


def signer_role_problems(a, signers, add):
    """AF-04 (M, 2026-10-17; DR-D-08 over all three keys, independent services): no identity signer key, the cold one
    included, is a Safe owner (`addresses.safeOwners`; the live check reads the Safe), the deployer, the pauser or any
    other role address: every address in `addresses.*` (the cold-signer slot aside: it names one of the signers),
    `hotKeys` and `safeOwners` entries included. One problem per signer, naming the first role it matches."""
    roles = {}
    for k, v in a.items():
        if k == COLD_SIGNER:
            continue
        for i, x in (enumerate(v) if isinstance(v, list) else [(None, v)]):
            if is_address(x):
                roles.setdefault(x.lower(), f"addresses.{k}" + ("" if i is None else f"[{i}]"))
    for s in signers:
        if is_address(s) and s.lower() in roles:
            add(f"line.identitySigners signer {s} is {roles[s.lower()]} (AF-04, DR-D-08: a signer key is never a Safe "
                "owner, the deployer, the pauser or another role address)")


def cold_signer(a):
    """addresses.identityColdSigner in lower case, or None when it is not an address."""
    v = a.get(COLD_SIGNER)
    return v.lower() if is_address(v) else None


def expected_safe_signers(a):
    """Tooling D1 DEPLOY-1..4: (owners lowercased and sorted, threshold) when both are set and well formed, else None."""
    owners, t = a.get(SAFE_OWNERS), a.get(SAFE_THRESHOLD)
    if not (isinstance(owners, list) and owners and all(is_address(o) for o in owners)
            and len({o.lower() for o in owners}) == len(owners) and type(t) is int and 2 <= t <= len(owners)):
        return None
    return sorted(o.lower() for o in owners), t


def signer_set_problems(a, hot, add, buyback_owner_ok=False):
    """Tooling D1 DEPLOY-1..4: the expected Safe owners and threshold (verify_batch.py and the live check compare the
    Safe with them). Null: reported by the null walk; absent: refused here. Round 10: `buyback_owner_ok`
    (safe_pin.buyback_owner_exempt: the owner ruling's pin is honoured and lists buybackWallet among its owners) drops
    buybackWallet, and only it, from the operational keys an owner may not be."""
    for k in (SAFE_OWNERS, SAFE_THRESHOLD):
        if k not in a:
            add(f"addresses.{k} is absent (Tooling D1 DEPLOY-1..4: null until Potato supplies it)")
    owners, t = a.get(SAFE_OWNERS), a.get(SAFE_THRESHOLD)
    if owners is None or t is None:
        return
    if expected_safe_signers(a) is None:
        add(f"addresses.{SAFE_OWNERS} / {SAFE_THRESHOLD} are not distinct addresses and an integer threshold in "
            f"[2, owners] ({owners!r}, {t!r})")
        return
    ops = [a.get(k) for k in ("deployer", "pauser", "canaryTrader", "keeper", "buybackWallet", COLD_SIGNER)
           if not (buyback_owner_ok and k == "buybackWallet")] + list(hot)
    for o in owners:
        if stand_in_reason(o):
            add(f"addresses.{SAFE_OWNERS} entry {o} is {stand_in_reason(o)}")
        if any(is_address(x) and x.lower() == o.lower() for x in ops):
            add(f"addresses.{SAFE_OWNERS} lists {o}, an operational key (§5.1: no operational key owns the Safe)")


def cold_problems(a, signers, hot, add):
    """(j) M's ruling 4: the offline half of the cold-signer rule (the Safe owners are compared live)."""
    v = a.get(COLD_SIGNER)
    if v is None:
        return  # null: reported by the null walk; absent: by the absence check
    if not is_address(v):
        add(f"addresses.{COLD_SIGNER} {v!r} is not a 20-byte hex address")
        return
    if stand_in_reason(v):
        add(f"addresses.{COLD_SIGNER} {v} is {stand_in_reason(v)}")
    cold = v.lower()
    if cold not in [s.lower() for s in (signers if isinstance(signers, list) else []) if is_address(s)]:
        add(f"addresses.{COLD_SIGNER} {v} is not one of line.identitySigners.signers (the cold key is the "
            "third of the three signers, runbook §1 row 9)")
    # Defense in depth: a signer equal to any role address is already refused above (the signer check), and the cold
    # key must be a signer; these name the rule M gave. hotKeys and the Safe owners (live) are checked only here.
    for k in COLD_SIGNER_NOT:
        if is_address(a.get(k)) and a[k].lower() == cold:
            add(f"addresses.{COLD_SIGNER} is addresses.{k} (the cold signer is its own key, M's ruling 4)")
    for i, h in enumerate(hot):
        if is_address(h) and h.lower() == cold:
            add(f"addresses.{COLD_SIGNER} is addresses.hotKeys[{i}] (the cold signer is never a hot key)")


def endpoint_key(url):
    """PH-L1: two spellings of one endpoint compare equal (scheme / host case, default port, trailing slash, spaces)."""
    u = urllib.parse.urlsplit(url.strip())
    port = u.port or {"http": 80, "https": 443}.get(u.scheme.lower())
    return (u.hostname or "", port, u.path.rstrip("/"), u.query)


def is_local_host(url):
    """Loopback only (a rehearsal fork on this Mac). A LAN host stays allowed: §5.3 step 10 suggests M's own node
    for the second RPC; it must still answer chain 5042 and not be anvil / hardhat / ganache (round-2 I-1). Round-2 N6:
    the host is parsed as an address (decimal / hex / IPv4-mapped forms), not matched by string prefix."""
    import ipaddress
    h = (urllib.parse.urlsplit(url.strip()).hostname or "").lower().rstrip(".")
    if h == "localhost" or h.endswith(".localhost"):
        return True
    import socket
    # (i) Low 20: inet_aton also reads the short and octal IPv4 forms a URL host may use (127.1, 0177.0.0.1, 0x7f.1).
    for parse in (lambda x: ipaddress.ip_address(x), lambda x: ipaddress.ip_address(int(x, 0)),
                  lambda x: ipaddress.ip_address(socket.inet_aton(x))):
        try:
            ip = parse(h)
        except (ValueError, OSError):
            continue
        ip = getattr(ip, "ipv4_mapped", None) or ip
        return ip.is_loopback or ip.is_unspecified
    return False


def client_version(url):
    """web3_clientVersion (read-only; not in rpc.py's eth_* list, so sent here), or '' when the node does not answer."""
    body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": "web3_clientVersion", "params": []}).encode()
    # round 10 (B7): rpc.py's fixed User-Agent, as every other request (the official host 403s urllib's default)
    req = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json",
                                                          "User-Agent": rpc_mod.USER_AGENT})
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            return str(json.loads(r.read()).get("result") or "")
    except Exception:  # noqa: BLE001  (a node that refuses the method is not a local one by this test)
        return ""


def _uint(hexstr):
    return int(hexstr, 16) if hexstr and hexstr != "0x" else None


def _call(rpc, to, sig, block):
    return rpc.call("eth_call", [{"to": to, "data": selector(sig)}, block], cache=False)


def max_measure_age(cfg):
    """(j) M's ruling 3: the live freshness limit, in blocks. The config may only lower it; any other value is an
    offline problem and the live check then keeps the ruled limit."""
    m = cfg.get(MAX_AGE_KEY)
    return m if type(m) is int and 0 < m <= MAX_MEASURE_AGE_BLOCKS else MAX_MEASURE_AGE_BLOCKS


def expected_safe_nonce(n, approval, base=0):
    """Run A14 (AF-202): the Safe's nonce() the live check expects, and the problems with `--safe-nonce N`.
    0 (the default) before bundle 1: gate check 15 (nothing executed since the creation transaction). N above 0 is the
    freshness extension after bundle 1 (AF-110, runbook §3.2): accepted only when `approval` (the record beside the
    config, as remeasure.load reads it) is an extension approval (`approve --by M --extension`); the live nonce() must
    then equal N exactly, as `tools/portal9-deploy check --safe-nonce N`. Anything else keeps expecting 0, so a normal
    approval, no approval (a rehearsal config: DEPLOY-15 skips it) or an unreadable one never loosens the check.
    Round 10: `base` is the nonce base (safe_pin.nonce_base: the pinned Safe's expectedLiveNonce, else 0). "0" above
    reads "the base": the default (`n` None) is the base, N above the base needs the extension approval, and N below it
    is refused. With base 0 every answer and message is as before."""
    if n is None:
        n = base
    if type(n) is not int or n < 0:
        return base, [f"--safe-nonce {n!r} is not a whole number ({base}, or the Safe's nonce() after bundle 1)"]
    if n == base:
        return base, []
    if n < base:
        return base, [f"--safe-nonce {n} is below the pinned Safe's nonce base {base} (safePin.expectedLiveNonce; "
                      f"round 10): the live check keeps expecting nonce() {base}"]
    if not isinstance(approval, dict) or approval.get("extension") is None:
        why = "absent, unreadable or a rehearsal config's" if approval is None else "not an extension approval"
        return base, [f"--safe-nonce {n} above {base} is accepted only after bundle 1, when the approval beside the config "
                      f"is an extension approval (tools/deploy-config/remeasure.py approve --by M --extension; AF-110, "
                      f"runbook §3.2, AF-202); the approval is {why}: the live check keeps expecting nonce() {base}"]
    return n, []


def live_problems(cfg, rpc, url, url2=None, version=client_version, rpc2=lambda u: Rpc(endpoints=[u]),
                  safe_nonce=0):
    p = []
    add = p.append
    for flag, u in (("--rpc-url", url), ("--rpc-url-2", url2)):  # Tooling D1 I9a: official endpoints only
        if u and not rpc_mod.endpoint_allowed(u):
            add(f"{flag} (host {rpc_mod.host_of(u)}) is not ARC_RPC_URL or an official Arc endpoint "
                f"({', '.join(rpc_mod.OFFICIAL_ENDPOINTS)}; Tooling D1 I9a)")
    for u in [url] + ([url2] if url2 else []):
        v = version(u)
        if v.lower().startswith(LOCAL_CLIENTS):
            add(f"the RPC on host {rpc_mod.host_of(u)} is a local node ({v}), not Arc mainnet")
    for u in [url] + ([url2] if url2 else []):
        if is_local_host(u):
            add(f"the RPC on host {rpc_mod.host_of(u)} is a loopback address (a local node), not Arc mainnet")
    if url2 and endpoint_key(url2) == endpoint_key(url):
        add("--rpc-url-2 is the same endpoint as --rpc-url (the event scans need two independent RPCs, §5.3 step 10)")
    try:
        cid = int(rpc.call("eth_chainId", [], cache=False), 16)
    except RpcError as e:
        return p + [f"the RPC did not answer eth_chainId: {e}"]
    if cid != ARC_CHAIN_ID:
        return p + [f"the RPC's chain id is {cid}, not Arc mainnet {ARC_CHAIN_ID}"]
    if url2:  # PH-L1: the second RPC is checked for its chain too
        try:
            cid2 = int(rpc2(url2).call("eth_chainId", [], cache=False), 16)
            if cid2 != ARC_CHAIN_ID:
                add(f"--rpc-url-2's chain id is {cid2}, not Arc mainnet {ARC_CHAIN_ID}")
        except RpcError as e:
            add(f"--rpc-url-2 did not answer eth_chainId: {e}")
    mab = cfg.get("measuredAtBlock")
    try:  # (i) Low 15: a pin above the head is a typo, not a measurement
        head = int(rpc.call("eth_blockNumber", [], cache=False), 16)
        if isinstance(mab, int) and not isinstance(mab, bool) and mab > head:
            add(f"measuredAtBlock {mab:,} is above the RPC's head {head:,}")
        limit = max_measure_age(cfg)
        if isinstance(mab, int) and not isinstance(mab, bool) and head - mab > limit:
            add(f"measuredAtBlock {mab:,} is {head - mab:,} blocks below the RPC's head {head:,}, more than the limit "
                f"{limit:,} (~{limit * 0.508 / 3600:.1f} h at ~0.508 s; M's ruling 3, (j)): re-measure at the head")
    except (RpcError, ValueError, TypeError, KeyError) as e:  # round-1 L6: a null or missing result too
        add(f"the RPC did not answer eth_blockNumber: {e}")
    a = cfg.get("addresses", {})
    block = "latest"
    if is_address(a.get("safe")) and rpc.call("eth_getCode", [a["safe"], block], cache=False) in ("0x", "", None):
        add(f"addresses.safe {a['safe']} has no code on chain {cid}")
    safe = a.get("safe")
    if not is_address(safe):  # PH-4: never a silent skip of every Safe check
        return p + [f"addresses.safe {safe!r} is not an address: the live Safe checks and the creation check did not run"]
    code = rpc.call("eth_getCode", [safe, block], cache=False)
    if code in ("0x", "", None):
        return p
    sc = cfg.get("safeChecks", {})
    h = "0x" + keccak256(bytes.fromhex(code[2:])).hex()
    v150 = safe_creation.CANONICAL_PROXY_CODE_HASHES["1.5.0"]
    if h == v150:  # round 8 (T2): a v1.5.0 proxy is refused up front, with the reason
        add("addresses.safe runs the v1.5.0 SafeProxy: " + safe_creation.version_problem("1.5.0"))
        return p
    if h not in [x.lower() for x in sc.get("proxyCodeHashes", [])]:
        add(f"addresses.safe's code hash {h} is not a listed SafeProxy runtime (safeChecks.proxyCodeHashes): not a "
            "canonical Safe proxy")
        return p
    try:
        raw = _call(rpc, safe, "VERSION()", block)
        ver = bytes.fromhex(raw[2:])[64:64 + int(raw[66:130], 16)].decode()
    except (RpcError, ValueError) as e:
        ver = f"<no answer: {e}>"
    if ver == "1.5.0":  # round 8 (T2): the deploy's batches go through v1.4.1's MultiSendCallOnly only
        add("the Safe's VERSION() is '1.5.0': " + safe_creation.version_problem("1.5.0"))
    elif ver != safe_creation.DEPLOY_SAFE_VERSION:
        add(f"the Safe's VERSION() is {ver!r}, not {safe_creation.DEPLOY_SAFE_VERSION} (round 8, T2: v1.5.0 is refused too)")
    try:
        threshold = _uint(_call(rpc, safe, "getThreshold()", block))
        raw = bytes.fromhex(_call(rpc, safe, "getOwners()", block)[2:])
        n = int.from_bytes(raw[32:64], "big")
        owners = {"0x" + raw[64 + 32 * i + 12:64 + 32 * (i + 1)].hex() for i in range(n)}
        nonce = _uint(_call(rpc, safe, "nonce()", block))
    except (RpcError, ValueError) as e:
        return p + [f"the Safe did not answer getThreshold / getOwners / nonce: {e}"]
    if threshold is None or threshold < 2:
        add(f"the Safe's threshold is {threshold}, not >= 2")
    want = expected_safe_signers(a)  # Tooling D1 DEPLOY-1..4: the Safe is the one Potato named
    if want and (sorted(owners) != want[0] or threshold != want[1]):
        add(f"the Safe's owners / threshold on chain ({sorted(owners)}, {threshold}) are not addresses.{SAFE_OWNERS} / "
            f"{SAFE_THRESHOLD} ({want[0]}, {want[1]})")
    # Round 10 (owner ruling 2026-11-09): the pinned Safe's every fact, read live; [] with no pin. Before bundle 1 (the
    # expected nonce() is the base) also no log after the pin's reviewedThroughBlock but SafeReceived.
    pin_live = safe_pin.live_problems(cfg, rpc, block, before_bundle1=safe_nonce == safe_pin.nonce_base(cfg))
    p += pin_live
    # PH-6: buybackWallet is the hot ARGUS dev wallet (R-FR-3), an operational key like the deployer (runbook §1 row 2).
    ops = {k: a[k].lower() for k in ("deployer", "pauser", "canaryTrader", "keeper", "buybackWallet")
           if is_address(a.get(k))}
    if safe_pin.buyback_owner_exempt(cfg) and not pin_live:  # round 10: that Safe only, its pin honoured and live
        ops.pop("buybackWallet", None)
    ops.update({f"hotKeys[{i}]": h.lower() for i, h in enumerate(a.get("hotKeys") or []) if is_address(h)})
    for k, v in ops.items():
        if v in owners:
            add(f"addresses.{k} {v} is a Safe owner (§5.1: no operational key owns the Safe)")
    cold = cold_signer(a)
    if cold in owners:  # (j) M's ruling 4
        add(f"addresses.{COLD_SIGNER} {cold} is a Safe owner (a Safe signer person may hold the cold signer "
            "key, but as a separate key, never an owner key)")
    signers = ((cfg.get("line") or {}).get("identitySigners") or {}).get("signers") or []
    for s in signers if isinstance(signers, list) else []:  # AF-04: all three keys, against the owners on chain
        if is_address(s) and s.lower() in owners and s.lower() != cold:
            add(f"line.identitySigners signer {s.lower()} is a Safe owner on chain (AF-04, DR-D-08: no signer key is "
                "a Safe owner key)")
    base = safe_pin.nonce_base(cfg)  # round 10: the pinned Safe's expectedLiveNonce, else 0
    if nonce != safe_nonce:
        add(f"the Safe's nonce() is {nonce}, not {safe_nonce}: "
            + ("it has executed a transaction before bundle 1 (gate check 15)" if safe_nonce == 0 else
               f"the pinned Safe's nonce base is safePin.expectedLiveNonce {base} (round 10); above it, a Safe "
               "transaction nobody reviewed executed before bundle 1: review it, then move the pin" if safe_nonce == base else
               "a Safe transaction executed since the extension's nonce was read, or --safe-nonce is wrong (AF-202): "
               "read nonce() again and pass the live value; the extension approval itself stands"))
    try:
        safe_creation.verify_config(cfg, rpc)
    except safe_creation.Refused as e:
        add("the Safe's creation transaction does not verify (IA-F3b): " + "; ".join(e.failures))
    except RpcError as e:
        add(f"the Safe's creation transaction could not be read: {e}")
    return p


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--config", default=CONFIG)
    ap.add_argument("--rpc-url", type=rpc_mod.rpc_arg,
                    help="read-only: the deploy RPC, `arc` (ARC_RPC_URL, M's paid endpoint; AF-13: never a URL)")
    ap.add_argument("--rpc-url-2", type=rpc_mod.rpc_arg,
                    help="read-only: the second, independent RPC for the event scans, `arc2` (ARC_RPC_URL_2)")
    ap.add_argument("--safe-nonce", type=int, default=None,
                    help="the Safe's expected nonce() (default 0, before bundle 1). Run A14 (AF-202): above 0 only for "
                         "the freshness extension after bundle 1 (AF-110, runbook §3.2), with an extension approval "
                         "beside the config; the live nonce() must equal it exactly. Round 10: for the pinned Safe "
                         "(safePin) read 0 as its nonce base, safePin.expectedLiveNonce")
    rpc_mod.add_rpc_args(ap)  # run A18 item 8: serial, the official host's limits by default
    a = ap.parse_args(argv)
    try:
        cfg = arc_constants.load_config(a.config)
    except arc_constants.DuplicateKey as e:
        print(f"Portal 9 preflight: {a.config}\n  REFUSED: {e}\nPortal9 preflight REFUSED: 1 problem(s). Do not start stage A.")
        return 1
    problems = offline_problems(cfg)
    approval = remeasure.approval_for(a.config)  # AF-86 item 10: the approval beside --config, not always the default
    rec = None  # AF-202: the approval record, for --safe-nonce (None: absent, unreadable or a rehearsal config's)
    if "_standIns" not in cfg and not os.path.exists(approval):
        problems.append(f"no approval file {os.path.basename(approval)} beside the config (DEPLOY-15, AF-91: "
                        "tools/deploy-config/remeasure.py approve --config ... --approval ...)")
    elif "_standIns" not in cfg:  # AF-91 (and AF-11's extension)
        try:
            rec = remeasure.load(approval)
            problems += remeasure.approval_problems(cfg, rec)
            # AF-86 run A4 item 2 (DEPLOY-15): the approval is of this exact file, as every broadcast checks
            want, got = rec.get("sha256"), remeasure.approval_sha256(a.config)
            if want != got:
                problems.append(f"the approval's sha256 {want} is not the config's {got} (the 0x form; DEPLOY-15): "
                                + ("nothing is approved yet" if want is None else "the config changed since M "
                                   "approved it") + "; every broadcast refuses until M approves this file")
        except (AttributeError, TypeError, KeyError, ValueError) as e:
            rec = None
            problems.append(f"the approval file could not be read against the config ({type(e).__name__}: {e})")
    expected_nonce, nonce_problems = expected_safe_nonce(a.safe_nonce, rec, safe_pin.nonce_base(cfg))  # AF-202; round 10
    problems += nonce_problems
    # PH-L10: the forge scripts and tools/portal9-deploy honour these; a PASS must be for the file they will build from.
    for var in ("PORTAL9_CONFIG", "PORTAL9_PREDICTED"):
        if os.environ.get(var):
            problems.append(f"{var} is set ({os.environ[var]}): unset it (runbook §5.3 step 1) so every tool reads the "
                            "committed files this preflight checked")
    if a.rpc_url and not rpc_mod.endpoint_allowed(a.rpc_url):  # Tooling D1 I9a: refused before any request
        problems.append(f"--rpc-url (host {rpc_mod.host_of(a.rpc_url)}) is not ARC_RPC_URL or an official Arc endpoint "
                        f"({', '.join(rpc_mod.OFFICIAL_ENDPOINTS)}; Tooling D1 I9a): the live checks did not run")
    elif a.rpc_url:
        try:
            problems += live_problems(cfg, Rpc(endpoints=[a.rpc_url], **rpc_mod.rpc_kwargs(a)), a.rpc_url, a.rpc_url_2, safe_nonce=expected_nonce)
        except (AttributeError, TypeError, KeyError, IndexError, ValueError) as e:  # round 2: a refusal, not a traceback
            problems.append(f"the live checks could not read the config's shape ({type(e).__name__}: {e})")
    else:
        problems.append("no --rpc-url: the live checks (chain, code at the Safe, the Safe's shape, "
                        "nonce and creation transaction) did not run")
    if a.rpc_url and not a.rpc_url_2:
        problems.append("no --rpc-url-2: the event scans need a second, independent RPC (runbook §5.3 steps 10, 12.11)")
    print(f"Portal 9 preflight: {os.path.relpath(os.path.abspath(a.config), REPO)}")
    arc_constants.report_notes(arc_constants.eip55_problems(cfg)[1], sys.stdout)
    if problems:
        for x in problems:
            print(f"  REFUSED: {x}")
        print(f"Portal9 preflight REFUSED: {len(problems)} problem(s). Do not start stage A.")
        return 1
    print("Portal9 preflight PASSED (the forge gate, safe-creation and the checker still run at their steps)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
