#!/usr/bin/env python3
"""IA-F3b: verify the Safe's CREATION TRANSACTION, off chain (READ-ONLY; Python 3 standard library only).

Why (IA_R3_REPORT.md, IA-F3 question 1; M: Medium, fixed before G-IA): Safe's `setup(owners, threshold, to, data, ...)`
DELEGATECALLs `to` with `data` inside the new Safe. A creator can use it to write `modules[KEY] = 1`, or an owner
entry, without linking it from the sentinel: `getModulesPaginated` / `getOwners` walk the linked lists and never see
it, while `execTransactionFromModule` / `checkSignatures` accept it. Mappings are not enumerable, so no on-chain check
can find it (contracts-portal9/test/deploy/fork/SafeSetupDelegatecallFork.t.sol: such a Safe passes every check of the
gate). What can be checked is how the Safe was created. This tool requires addresses.safeCreationTx to be EXACTLY the
Safe UI's creation and nothing else:
  - the receipt succeeded, on the config's chain, value 0;
  - tx.to is a config `safeChecks.proxyFactories` entry (a canonical SafeProxyFactory), its live code hash the
    `proxyFactoryCodeHashes` entry; that entry's `proxyVersions` entry is the Safe's version;
  - the call is createProxyWithNonce or createChainSpecificProxyWithNonce, canonically ABI-encoded, and its singleton
    is a config `singletons` entry of that version;
  - its initializer is setup(owners, threshold, to, data, fallbackHandler, paymentToken, payment, paymentReceiver),
    canonically encoded, with: (to, data) = (0, empty), OR to = the version's `toL2Setups` entry (live code hash its
    `toL2SetupCodeHashes` entry, = safe-deployments) with data EXACTLY setupToL2(the version's SafeL2 singleton) on the
    version's plain Safe singleton; fallbackHandler zero or the version's `fallbackHandlers` entry; payment 0 and
    paymentToken 0 (paymentReceiver is then inert, and printed);
  - the receipt's logs: exactly one from the factory, ProxyCreation(addresses.safe, that singleton); from the Safe,
    exactly SafeSetup(factory, owners, threshold, to, fallbackHandler) as decoded, plus exactly one
    ChangedMasterCopy(SafeL2) when SafeToL2Setup ran, and nothing else; no log from any other contract.
Then the deploy gate's check 15 (the Safe's nonce() is 0 at stages A and B) proves that nothing has executed since, so
the Safe's storage is the creation's. Tooling D1 I6 (M 2026-10-08/10): the forge gate (`_verifySafeCreation`, last in
`_requireReady`) now checks the same rule on the receipt's logs itself: one ProxyCreation(addresses.safe) from a canonical
factory, one SafeSetup whose `to` is zero or the version's SafeToL2Setup (pinned address and code hash; then one
ChangedMasterCopy), nothing else from the Safe. Its rows are generated (Portal9ArcConstants.safeProxyFactories /
safeToL2Setups) from the same measure.py SAFE_PROXY_FACTORIES / SAFE_TO_L2_SETUPS this tool trusts. Fails closed: a null or malformed safeCreationTx, a missing transaction or
receipt, or any failed point exits 1 (every failure printed).

Usage (from the repo root):
    python3 tools/deploy-config/safe_creation.py [--config <path>] [--rpc-url arc]   # verify addresses.safeCreationTx
    python3 tools/deploy-config/safe_creation.py --samples                          # IA-F3b measurement: decode the
                                                    # creation of every measure.py SAFE_PROXY_SAMPLES proxy
tools/portal9-deploy runs the first form as `safe-creation --rpc-url arc`, and before `check`. Tests:
python3 -m unittest discover -s tools/deploy-config -p 'test_*.py'.
"""
import argparse
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from rpc import Rpc, RpcError, keccak256, selector, topic  # noqa: E402
import rpc as rpc_mod  # noqa: E402  (AF-13: the --rpc-url alias type)

REPO = os.path.dirname(os.path.dirname(HERE))
CONFIG_PATH = os.path.join(REPO, "docs", "portal9", "deploy", "portal9-deploy-config.json")
ZERO = "0x" + "00" * 20
CREATE_CALLS = {selector("createProxyWithNonce(address,bytes,uint256)"): "createProxyWithNonce",
                selector("createChainSpecificProxyWithNonce(address,bytes,uint256)"): "createChainSpecificProxyWithNonce"}
CREATE_TYPES = ["address", "bytes", "uint256"]
SETUP = selector("setup(address[],uint256,address,bytes,address,address,uint256,address)")
SETUP_TYPES = ["address[]", "uint256", "address", "bytes", "address", "address", "uint256", "address"]
SETUP_TO_L2 = selector("setupToL2(address)")
T_PROXY_CREATION = topic("ProxyCreation(address,address)")
T_SAFE_SETUP = topic("SafeSetup(address,address[],uint256,address,address)")
T_CHANGED_MASTER_COPY = topic("ChangedMasterCopy(address)")
SAFE_SETUP_DATA = ["address[]", "uint256", "address", "address"]


class Refused(Exception):
    """The creation is not admitted; `failures` lists every point that failed."""

    def __init__(self, failures):
        self.failures = list(failures)
        super().__init__("; ".join(self.failures))


# ---------------------------------------------------------------- the four ABI types these calls use
def _addr(word: bytes) -> str:
    return "0x" + word[12:].hex()


def word(a) -> bytes:
    """An address (hex string) or an int as one ABI word."""
    return (int(a, 16) if isinstance(a, str) else a).to_bytes(32, "big")


def encode(types, values) -> bytes:
    head, tail = [], b""
    size = 32 * len(types)
    for t, v in zip(types, values, strict=True):
        if t in ("address", "uint256"):
            head.append(word(v))
        elif t == "bytes":
            head.append(word(size + len(tail)))
            tail += word(len(v)) + v + b"\x00" * (-len(v) % 32)
        elif t == "address[]":
            head.append(word(size + len(tail)))
            tail += word(len(v)) + b"".join(word(a) for a in v)
        else:
            raise ValueError(t)
    return b"".join(head) + tail


def decode(types, raw: bytes, suffix=False):
    """Strict: the values, only if re-encoding them gives `raw` byte for byte (no dirty padding, no odd offsets, no
    trailing bytes). Raises ValueError otherwise. With `suffix`, bytes after the canonical encoding are allowed and
    returned: (values, suffix)."""
    def w(off):
        if off + 32 > len(raw):
            raise ValueError("short")
        return raw[off:off + 32]

    out = []
    for i, t in enumerate(types):
        h = w(32 * i)
        if t == "address":
            out.append(_addr(h))
        elif t == "uint256":
            out.append(int.from_bytes(h, "big"))
        else:
            off = int.from_bytes(h, "big")
            n = int.from_bytes(w(off), "big")
            if t == "bytes":
                if off + 32 + n > len(raw):
                    raise ValueError("short")
                out.append(raw[off + 32:off + 32 + n])
            else:
                if n > len(raw) // 32:
                    raise ValueError("short")
                out.append([_addr(w(off + 32 * (k + 1))) for k in range(n)])
    enc = encode(types, out)
    if raw[:len(enc)] != enc or (len(raw) != len(enc) and not suffix):
        raise ValueError("not the canonical ABI encoding")
    return (out, raw[len(enc):]) if suffix else out


def is_safe_identifier(tail: bytes) -> bool:
    """IA-F3b, measured: 1 of the 13 SAFE_PROXY_SAMPLES creations (0x3c84...0cb0c, by the Safe UI) carries 32 bytes after
    createProxyWithNonce's canonical arguments: 0x5afe00 then 29 ASCII hex characters, the Safe{Wallet} on-chain
    identifier. The factory's ABI decoder never reads past its arguments, so the suffix is inert; it is admitted only
    in this shape, only on the outer call (the initializer must be exactly canonical), and printed."""
    return tail[:2] == b"\x5a\xfe" and len(tail) <= 64


# ---------------------------------------------------------------- the verification
def _cfg_list(sc, *keys):
    missing = [k for k in keys if k not in sc]
    if missing:
        raise Refused([f"config safeChecks has no {', '.join(missing)} (re-run measure.py --safe-only --write)"])
    return [sc[k] for k in keys]


def verify(safe, tx, receipt, sc, chain_id, code_hash):
    """Every point of the module docstring, or Refused with every failure. `code_hash(address)` is that address's live
    runtime code hash (rpc), or the fixture's (tests). Returns what was decoded."""
    if not tx or not receipt:
        raise Refused(["the creation transaction or its receipt was not found (not mined, or the wrong hash)"])
    fails = []

    def need(cond, msg):
        if not cond:
            fails.append(msg)
        return cond

    safe = safe.lower()
    factory = (tx.get("to") or "").lower()
    need(receipt.get("status") == "0x1", f"the receipt's status is {receipt.get('status')}, not 0x1 (success)")
    need((receipt.get("transactionHash") or tx.get("hash", "")).lower() == tx.get("hash", "").lower(),
         "the receipt is not this transaction's")
    if tx.get("chainId") is not None:
        need(int(tx["chainId"], 16) == chain_id, f"the transaction's chainId is {int(tx['chainId'], 16)}, not {chain_id}")
    need(int(tx.get("value") or "0x0", 16) == 0, "the transaction sends value")

    pf, pv, pfh = _cfg_list(sc, "proxyFactories", "proxyVersions", "proxyFactoryCodeHashes")
    factories = {f.lower(): (v, h.lower()) for f, v, h in zip(pf, pv, pfh, strict=True)}
    if not need(factory in factories, f"tx.to {factory or '(none: a contract creation)'} is not a config "
                                      "safeChecks.proxyFactories entry (a canonical SafeProxyFactory)"):
        raise Refused(fails)
    ver, fch = factories[factory]
    need(code_hash(factory) == fch, f"the v{ver} SafeProxyFactory {factory}'s code hash is not the config's {fch}")

    sn, sname, sver = _cfg_list(sc, "singletons", "singletonNames", "singletonVersions")
    singletons = {a.lower(): (n, v) for a, n, v in zip(sn, sname, sver, strict=True)}
    plain = next((a.lower() for a, n, v in zip(sn, sname, sver) if v == ver and n == "Safe"), None)
    l2 = next((a.lower() for a, n, v in zip(sn, sname, sver) if v == ver and n == "SafeL2"), None)

    inp = bytes.fromhex((tx.get("input") or "0x")[2:])
    call = CREATE_CALLS.get("0x" + inp[:4].hex())
    if not need(call, f"the call's selector is 0x{inp[:4].hex()}, not createProxyWithNonce / "
                      "createChainSpecificProxyWithNonce"):
        raise Refused(fails)
    try:
        (singleton, init, salt), tail = decode(CREATE_TYPES, inp[4:], suffix=True)
    except ValueError as e:
        raise Refused(fails + [f"{call}'s arguments do not decode ({e})"]) from None
    need(not tail or is_safe_identifier(tail),
         f"{len(tail)} bytes follow {call}'s arguments (0x{tail.hex()[:16]}...): not a Safe{{Wallet}} on-chain "
         "identifier (0x5afe..., at most 64 bytes)")
    need(singletons.get(singleton, (None, None))[1] == ver,
         f"the singleton {singleton} is not a config safeChecks.singletons entry of v{ver}")

    if not need(init[:4] == bytes.fromhex(SETUP[2:]), f"the initializer's selector is 0x{init[:4].hex()}, not setup"):
        raise Refused(fails)
    try:
        owners, threshold, to, data, handler, ptoken, payment, preceiver = decode(SETUP_TYPES, init[4:])
    except ValueError as e:
        raise Refused(fails + [f"setup's arguments do not decode ({e})"]) from None

    fh, fhv = _cfg_list(sc, "fallbackHandlers", "fallbackHandlerVersions")
    handlers = {a.lower(): v for a, v in zip(fh, fhv, strict=True)}
    need(handler == ZERO or handlers.get(handler) == ver,
         f"setup's fallbackHandler {handler} is neither zero nor the config's v{ver} fallbackHandlers entry")
    need(payment == 0, f"setup's payment is {payment}, not 0")
    need(ptoken == ZERO, f"setup's paymentToken is {ptoken}, not zero")

    t2, t2v, t2h = _cfg_list(sc, "toL2Setups", "toL2SetupVersions", "toL2SetupCodeHashes")
    to_l2 = {a.lower(): (v, h.lower()) for a, v, h in zip(t2, t2v, t2h, strict=True)}
    mode = None
    if to == ZERO:
        if need(data == b"", f"setup's to is zero but its data is {len(data)} bytes, not empty"):
            mode = "none"
    elif to in to_l2 and to_l2[to][0] == ver:
        want = bytes.fromhex(SETUP_TO_L2[2:]) + word(l2 or ZERO)
        ok = need(code_hash(to) == to_l2[to][1], f"the v{ver} SafeToL2Setup {to}'s code hash is not the config's")
        ok &= need(l2 is not None and data == want,
                   f"setup delegatecalls the v{ver} SafeToL2Setup with data 0x{data.hex()}, not exactly "
                   f"setupToL2({l2})")
        ok &= need(singleton == plain, f"SafeToL2Setup on the singleton {singleton}, not the v{ver} plain Safe {plain}")
        mode = "SafeToL2Setup" if ok else None
    else:
        need(False, f"setup DELEGATECALLs {to} with {len(data)} bytes of data: neither none (to = 0, empty data) nor "
                    f"the v{ver} SafeToL2Setup. It can write anything into the Safe's storage, including a module or "
                    "an owner no view lists (IA-F3b)")

    logs = receipt.get("logs") or []
    by = lambda a: [lg for lg in logs if lg["address"].lower() == a]  # noqa: E731
    others = sorted({lg["address"].lower() for lg in logs} - {factory, safe})
    need(not others, f"the receipt has logs from other contracts: {others}")
    flogs = by(factory)
    need(len(flogs) == 1 and [t.lower() for t in flogs[0]["topics"]] == [T_PROXY_CREATION, "0x" + word(safe).hex()]
         and flogs[0]["data"].lower() == "0x" + word(singleton).hex(),
         f"the factory's logs are not exactly one ProxyCreation({safe}, {singleton})")
    slogs = by(safe)
    setup_logs = [lg for lg in slogs if lg["topics"] and lg["topics"][0].lower() == T_SAFE_SETUP]
    cmc_logs = [lg for lg in slogs if lg["topics"] and lg["topics"][0].lower() == T_CHANGED_MASTER_COPY]
    rest = [lg for lg in slogs if lg not in setup_logs and lg not in cmc_logs]
    want_setup = "0x" + encode(SAFE_SETUP_DATA, [owners, threshold, to, handler]).hex()
    need(len(setup_logs) == 1 and [t.lower() for t in setup_logs[0]["topics"]] == [T_SAFE_SETUP,
                                                                                   "0x" + word(factory).hex()]
         and setup_logs[0]["data"].lower() == want_setup,
         "the Safe's logs do not hold exactly one SafeSetup(factory, owners, threshold, to, fallbackHandler) as decoded")
    want_cmc = 1 if mode == "SafeToL2Setup" else 0
    need(len(cmc_logs) == want_cmc and all([t.lower() for t in lg["topics"]] == [T_CHANGED_MASTER_COPY]
                                           and lg["data"].lower() == "0x" + word(l2 or ZERO).hex() for lg in cmc_logs),
         f"the Safe's ChangedMasterCopy logs are not exactly {want_cmc} (to its v{ver} SafeL2)")
    need(not rest, f"the Safe emitted {len(rest)} other log(s) in its creation transaction "
                   f"(topics {[lg['topics'][0] if lg['topics'] else None for lg in rest]})")
    if fails:
        raise Refused(fails)
    return {"tx": tx["hash"], "block": int(receipt["blockNumber"], 16), "from": tx.get("from"), "factory": factory,
            "version": ver, "call": call, "singleton": singleton, "singletonName": singletons[singleton][0],
            "saltNonce": salt, "calldataSuffix": "0x" + tail.hex() if tail else None, "owners": owners, "threshold": threshold, "setupTo": to, "setupMode": mode,
            "fallbackHandler": handler, "payment": payment, "paymentReceiver": preceiver,
            "finalSingleton": l2 if mode == "SafeToL2Setup" else singleton,
            "logs": len(logs)}


# ---------------------------------------------------------------- live reads
def config_inputs(cfg):
    """addresses.safe and addresses.safeCreationTx, or Refused (fails closed while either is null)."""
    a = cfg.get("addresses", {})
    safe, txh = a.get("safe"), a.get("safeCreationTx")
    fails = []
    if not safe:
        fails.append("addresses.safe is null")
    if not txh:
        fails.append("addresses.safeCreationTx is null: record the Safe's creation transaction hash (runbook §5.1)")
    elif not re.fullmatch(r"0x[0-9a-fA-F]{64}", txh):
        fails.append(f"addresses.safeCreationTx {txh!r} is not a 32-byte transaction hash")
    if fails:
        raise Refused(fails)
    return safe, txh


def live_code_hash(rpc, block):
    return lambda a: "0x" + keccak256(bytes.fromhex(rpc.code(a, block)[2:])).hex()


def fetch(rpc, txh, cache=False):
    return (rpc.call("eth_getTransactionByHash", [txh], cache=cache),
            rpc.call("eth_getTransactionReceipt", [txh], cache=cache))


# Round 8 (T2): the deploy takes a v1.4.1 Safe only. verify_batch.py accepts only v1.4.1's MultiSendCallOnly
# (MULTISEND_CALL_ONLY in CanaryPortal9.s.sol, pinned code hash MULTISEND_CODE_HASH); a v1.5.0 Safe proposes every batch
# through v1.5.0's 0xA83c336B20401Af773B6219BA5027174338D1836, so bundle 1 would stop after the line is already bound to that
# Safe. The decoding (verify, --samples) still knows v1.5.0; only the deploy's own Safe is refused.
DEPLOY_SAFE_VERSION = "1.4.1"
V141_MULTISEND_CALL_ONLY = "0x9641d764fc13c8B624c04430C7356C1C7C8102e2"


def version_problem(ver):
    """Round 8 (T2): why a Safe of version `ver` cannot run the deploy, or None for v1.4.1."""
    if ver == DEPLOY_SAFE_VERSION:
        return None
    return (f"the Safe is v{ver}, and the deploy takes a v{DEPLOY_SAFE_VERSION} Safe only: verify_batch.py accepts only "
            f"v{DEPLOY_SAFE_VERSION}'s MultiSendCallOnly {V141_MULTISEND_CALL_ONLY}, so a v{ver} Safe would stop the deploy at "
            "bundle 1, after the line is bound to it. Create a NEW v1.4.1 Safe in the Safe UI (runbook §1 row 1)")


def safe_version_of_factory(sc, factory):
    """The Safe version the config's proxyFactories entry `factory` creates, or None (not a listed factory)."""
    pf, pv = sc.get("proxyFactories") or [], sc.get("proxyVersions") or []
    return {f.lower(): v for f, v in zip(pf, pv)}.get((factory or "").lower())


# PH-7 (pre-handoff review 2026-10-06 (h)): the SafeProxy runtime code hash of each version, as measure.py measured it
# (IA-F3: the canonical factory's proxyCreationCode and 13 real Arc proxies agree; committed config at 23,926,200).
CANONICAL_PROXY_CODE_HASHES = {
    "1.4.1": "0xd7d408ebcd99b2b70be43e20253d6d92a8ea8fab29bd3be7f55b10032331fb4c",
    "1.5.0": "0x4e381985ca68b3e5d27b4425fa581c19cf33146d3f887a3cfca96f55528ea46f",
}


def canonical_problems(sc):
    """PH-7: every safeChecks entry the gate, the preflight and verify() trust is one of measure.py's compiled-in
    canonical Safe deployments (safe-deployments), not merely what the config being checked says. A config that lists
    any other factory, singleton, handler, SafeToL2Setup or code hash is refused (empty list: all canonical)."""
    from measure import SAFE_FALLBACK_HANDLERS, SAFE_PROXY_FACTORIES, SAFE_SINGLETONS, SAFE_TO_L2_SETUPS
    canon = {
        ("singletons", "singletonNames", "singletonVersions", "singletonCodeHashes"):
            {(a.lower(), n, v, h.lower()) for n, a, v, h in SAFE_SINGLETONS},
        ("fallbackHandlers", "fallbackHandlerNames", "fallbackHandlerVersions", "fallbackHandlerCodeHashes"):
            {(a.lower(), n, v, h.lower()) for n, a, v, h in SAFE_FALLBACK_HANDLERS},
        ("proxyFactories", "proxyVersions", "proxyFactoryCodeHashes"):
            {(f.lower(), v, h.lower()) for v, f, h in SAFE_PROXY_FACTORIES},
        ("toL2Setups", "toL2SetupVersions", "toL2SetupCodeHashes"):
            {(t.lower(), v, h.lower()) for v, t, h in SAFE_TO_L2_SETUPS},
        ("proxyVersions", "proxyCodeHashes"): {(v, h) for v, h in CANONICAL_PROXY_CODE_HASHES.items()},
    }
    bad = []
    for keys, allowed in canon.items():
        cols = [sc.get(k) for k in keys]
        if any(not isinstance(c, list) for c in cols) or len({len(c) for c in cols}) != 1 or not cols[0]:
            bad.append(f"safeChecks {' / '.join(keys)}: missing, empty or of unequal lengths")
            continue
        for row in zip(*cols):
            norm = tuple(x.lower() if isinstance(x, str) and x.startswith("0x") else x for x in row)
            if keys[0] == "proxyVersions":
                norm = (row[0], str(row[1]).lower())
            if norm not in allowed:
                bad.append(f"safeChecks {' / '.join(keys)} lists {row}: not a canonical Safe deployment "
                           "(measure.py SAFE_* constants; PH-7)")
    return bad


def verify_config(cfg, rpc):
    """The deploy check: addresses.safeCreationTx, read live (never from the cache). PH-7: the config's safeChecks
    must be canonical first."""
    bad = canonical_problems(cfg.get("safeChecks", {}))
    if bad:
        raise Refused(bad)
    safe, txh = config_inputs(cfg)
    cid = int(rpc.call("eth_chainId", [], cache=False), 16)
    if cid != cfg["chainId"]:
        raise Refused([f"the RPC's chain id is {cid}, not the config's {cfg['chainId']}"])
    tx, rc = fetch(rpc, txh)
    if not rc:
        raise Refused(["the creation transaction's receipt was not found (not mined, or the wrong hash)"])
    ver = safe_version_of_factory(cfg["safeChecks"], (tx or {}).get("to"))
    if ver is not None and version_problem(ver):  # round 8 (T2): up front, before the full verification
        raise Refused([version_problem(ver)])
    r = verify(safe, tx, rc, cfg["safeChecks"], cfg["chainId"], live_code_hash(rpc, int(rc["blockNumber"], 16)))
    if version_problem(r["version"]):  # round 8 (T2): whatever the lookup above saw
        raise Refused([version_problem(r["version"])])
    return r


def report(r):
    print(f"Safe creation verified: tx {r['tx']} (block {r['block']:,}, from {r['from']})")
    print(f"  {r['call']} on the canonical v{r['version']} SafeProxyFactory {r['factory']}")
    print(f"  singleton {r['singleton']} ({r['singletonName']}); setup delegatecall: {r['setupMode']} "
          f"(to {r['setupTo']}); slot 0 after creation: {r['finalSingleton']}")
    print(f"  {len(r['owners'])} owners, threshold {r['threshold']}, fallbackHandler {r['fallbackHandler']}, payment 0 "
          f"(paymentReceiver {r['paymentReceiver']}, inert); {r['logs']} logs, none unexpected")
    if r["calldataSuffix"]:
        print(f"  after the call's arguments: {r['calldataSuffix']} (a Safe{{Wallet}} on-chain identifier, inert)")


def samples(cfg, rpc):
    """IA-F3b measurement: each measure.py SAFE_PROXY_SAMPLES proxy's creation transaction, decoded and verified."""
    from measure import SAFE_PROXY_FACTORIES, SAFE_PROXY_SAMPLES
    fac = {v: f for v, f, _ in SAFE_PROXY_FACTORIES}
    creation = [T_PROXY_CREATION, topic("ProxyCreationL2(address,address,bytes,uint256)")]
    print("| # | v | proxy | block | tx | call | singleton | setup (to, data) | handler | payment / receiver | "
          "Safe logs | verdict |")
    print("|---|---|---|---|---|---|---|---|---|---|---|---|")
    passed = 0
    for i, (ver, proxy, blk) in enumerate(SAFE_PROXY_SAMPLES, 1):
        lg = rpc.logs(fac[ver], [creation, "0x" + word(proxy).hex()], blk, blk)
        txh = lg[0]["transactionHash"]
        tx, rc = fetch(rpc, txh, cache=True)
        inp = bytes.fromhex(tx["input"][2:])
        call = CREATE_CALLS.get("0x" + inp[:4].hex(), "0x" + inp[:4].hex())
        (singleton, init, _), tail = decode(CREATE_TYPES, inp[4:], suffix=True)
        _, _, to, data, handler, _, payment, prcv = decode(SETUP_TYPES, init[4:])
        sname = {a.lower(): n for a, n in zip(cfg["safeChecks"]["singletons"], cfg["safeChecks"]["singletonNames"])}
        tl = ("none" if to == ZERO and not data else
              f"SafeToL2Setup, setupToL2({_addr(data[4:36])[:10]}…)" if data[:4] == bytes.fromhex(SETUP_TO_L2[2:])
              else f"{to}, {len(data)} bytes")
        slogs = [lg2 for lg2 in rc["logs"] if lg2["address"].lower() == proxy.lower()]
        names = {T_SAFE_SETUP: "SafeSetup", T_CHANGED_MASTER_COPY: "ChangedMasterCopy"}
        try:
            verify(proxy, tx, rc, cfg["safeChecks"], cfg["chainId"],
                   live_code_hash(rpc, int(rc["blockNumber"], 16)))
            verdict, passed = "admitted", passed + 1
        except Refused as e:
            verdict = "REFUSED: " + str(e)
        call += f" + {len(tail)}-byte 0x{tail[:3].hex()}… suffix" if tail else ""
        print(f"| {i} | {ver} | `{proxy}` | {blk:,} | `{txh[:10]}…` | {call} (to = factory) | "
              f"{sname.get(singleton, singleton)} | {tl} | {'zero' if handler == ZERO else handler[:10] + '…'} | "
              f"{payment} / {'zero' if prcv == ZERO else prcv} | "
              f"{' + '.join(names.get(x['topics'][0], x['topics'][0][:10]) for x in slogs)} | {verdict} |")
    print(f"\n{passed} / {len(SAFE_PROXY_SAMPLES)} admitted")


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--config", default=CONFIG_PATH, help="the deploy config (default the mainnet config)")
    ap.add_argument("--rpc-url", type=rpc_mod.rpc_arg,
                    help="read-only RPC, `arc` (AF-13: never a URL; default rpc.py's: ARC_RPC_URL, then its fallbacks)")
    ap.add_argument("--samples", action="store_true", help="decode measure.py's SAFE_PROXY_SAMPLES creations")
    a = ap.parse_args(argv)
    with open(a.config) as f:
        cfg = json.load(f)
    try:
        if not a.samples:
            config_inputs(cfg)  # a null safeCreationTx refuses before any RPC is opened
        rpc = Rpc(endpoints=[a.rpc_url] if a.rpc_url else None, rehearsal="_standIns" in cfg)  # RA-T-3
    except Refused as e:
        print("Safe creation REFUSED (IA-F3b):", file=sys.stderr)
        for m in e.failures:
            print(f"  - {m}", file=sys.stderr)
        return 1
    except RpcError as e:
        print(f"Safe creation REFUSED (IA-F3b): {e}", file=sys.stderr)
        return 1
    if a.samples:
        samples(cfg, rpc)
        return 0
    try:
        report(verify_config(cfg, rpc))
    except Refused as e:
        print("Safe creation REFUSED (IA-F3b):", file=sys.stderr)
        for m in e.failures:
            print(f"  - {m}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
