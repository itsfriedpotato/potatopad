#!/usr/bin/env python3
"""Tooling D1 DEPLOY-1..4: verify a Safe batch before anyone signs it (READ-ONLY; Python 3 standard library only).

A Safe Transaction Builder batch (`portal9-safe-bundle-*.json`) becomes ONE Safe transaction: a single call is sent as
it is (operation CALL); two or more go as one DELEGATECALL to Safe v1.4.1's MultiSendCallOnly (`multiSend(bytes)`, the
address `contracts-portal9/script/CanaryPortal9.s.sol` compiles in). This tool rebuilds that Safe transaction from the
batch, computes its EIP-712 SafeTx hash (domain: chain id and the Safe), and refuses unless:

  1. the config names the Safe, its expected owners and its threshold (`addresses.safeOwners`, `addresses.safeThreshold`:
     null until Potato supplies them, and while null the tool refuses to run at all);
  2. the batch is for the config's chain and Safe (`chainId`, `meta.createdFromSafeAddress`);
  3. no call targets the Safe itself (an owner, threshold, module, guard or fallback-handler change has no place in a
     deploy batch), and the outer transaction does not either;
  4. every call decodes completely against the Portal 9 build's ABIs (or ERC-20's): selector, every argument, nothing
     left over; an unknown selector or a short / long calldata is a refusal;
  5. all five gas fields are 0 (safeTxGas, baseGas, gasPrice, gasToken, refundReceiver): checked on the transaction the
     Safe UI proposes when `--safe-tx` gives it (its to / value / data / operation / nonce must also equal the batch's),
     and always 0 in the hash this tool computes;
  6. the SafeTx hash equals the anchor sheet's entry for this batch file (by its sha256) and nonce. The anchor sheet is
     generated here (`anchors`), and reaches each signer OUT OF BAND (runbook §3.1): a signer signs only when the hash
     the hardware wallet shows equals the sheet's, which a compromised UI or a swapped file cannot change;
  7. with `--rpc-url` (ARC_RPC_URL or an official Arc endpoint, Tooling D1 I9a): the chain is 5042, the Safe's
     `getOwners()` equals the config's owners (as a set), `getThreshold()` its threshold, and `nonce()` is at most
     `--nonce` (a queued batch signs ahead; the Safe executes nonces in order);
  8. audit round 2 R2-T-7: every call's `to` is a KNOWN address: the predicted line and Portal, the config's quotes,
     basket constituents and pinned infrastructure (create2Deployer, poolManager, positionManager, universalRouter,
     argusFeeOnTransferException), or, read on chain, a basket of the line's BasketFactory (`isBasket`) or a Portal 9
     launch's escrow (`Portal.launches(escrow.token()).escrow`); every call's `value` is 0 (no deploy, canary or
     claims batch sends value); the MultiSendCallOnly is the canonical `MULTISEND_CALL_ONLY` (no override) and, on
     chain, its runtime code hash is `MULTISEND_CODE_HASH` and every target has code.
     DECISION (R2-T-7, recorded in the register): `verify` REFUSES without `--rpc-url` (the owners, the threshold,
     the nonce, the targets' code and the MultiSend's code are read on chain, or nothing counts as verified).
     `anchors` runs offline for a batch whose every target is static, and needs `--rpc-url` for one with a basket or
     escrow target; its sheet is only an expected hash, which a signer's `verify` (always on chain) must reproduce.

Signers are confirmed out of band (runbook §3.1): this tool checks the owner SET on chain; that each owner key is held
by the person it should be is a phone call, not a tool.

Usage (from the repo root; the forge build must exist for the ABIs: `cd contracts-portal9 && forge build script`):
    python3 tools/deploy-config/verify_batch.py anchors --bundle B.json [--bundle B2.json ...] --nonce N --out SHEET
                                                [--rpc-url URL]
    python3 tools/deploy-config/verify_batch.py verify --bundle B.json --nonce N --anchors SHEET --rpc-url URL
                                                [--safe-tx TX.json] [--config PATH] [--predicted PATH]
Exit 0 only when every check passed (the decoded calls are printed either way).
"""
import argparse
import glob
import hashlib
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)
sys.path.insert(1, os.path.join(REPO, "tools", "portal9-eventscan"))
from rpc import Rpc, RpcError, keccak256, require_allowed, selector  # noqa: E402
import abi as abicodec  # noqa: E402  (tools/portal9-eventscan/abi.py: the minimal ABI codec)

PROJ = os.path.join(REPO, "contracts-portal9")
OUT = os.path.join(PROJ, "out")
CONFIG = os.path.join(REPO, "docs", "portal9", "deploy", "portal9-deploy-config.json")
PREDICTED = os.path.join(REPO, "docs", "portal9", "deploy", "portal9-predicted-addresses.json")
CANARY_SCRIPT = os.path.join(PROJ, "script", "CanaryPortal9.s.sol")
ZERO = "0x" + "00" * 20
CALL, DELEGATECALL = 0, 1
GAS_FIELDS = ("safeTxGas", "baseGas", "gasPrice", "gasToken", "refundReceiver")
SAFE_TX_TYPEHASH = keccak256(b"SafeTx(address to,uint256 value,bytes data,uint8 operation,uint256 safeTxGas,"
                             b"uint256 baseGas,uint256 gasPrice,address gasToken,address refundReceiver,uint256 nonce)")
DOMAIN_TYPEHASH = keccak256(b"EIP712Domain(uint256 chainId,address verifyingContract)")  # Safe >= 1.3.0
# R2-T-7: Safe v1.4.1 MultiSendCallOnly's runtime code hash on Arc (410 bytes; read 2026-10-13 from
# rpc.mainnet.arc.io at 0x9641d764fc13c8B624c04430C7356C1C7C8102e2, two reads equal).
MULTISEND_CODE_HASH = "0xecd5bd14a08c5d2122379900b2f272bdf107a7e92423c10dd5fe3254386c9939"
# R2-T-7: the config's pinned infrastructure a deploy batch may call (with the predicted line, the Portal and the quotes).
PINNED_TARGETS = ("create2Deployer", "poolManager", "positionManager", "universalRouter", "argusFeeOnTransferException")
ERC20_ABI = [{"type": "function", "name": n, "inputs": [{"name": a, "type": "address"}, {"name": "amount",
                                                                                        "type": "uint256"}]}
             for n, a in (("approve", "spender"), ("transfer", "to"))]


class Refused(Exception):
    pass


def lo(a):
    return (a or "").lower()


def word(v):
    if isinstance(v, str):
        v = int(v, 16)
    return int(v).to_bytes(32, "big")


def multisend_call_only(script=CANARY_SCRIPT):
    """The MultiSendCallOnly the canary script compiles in (one definition: the Safe UI's batches go through it)."""
    with open(script) as f:
        m = re.search(r"MULTISEND_CALL_ONLY\s*=\s*(0x[0-9a-fA-F]{40})\s*;", f.read())
    if not m:
        raise Refused(f"{os.path.relpath(script, REPO)}: MULTISEND_CALL_ONLY not found")
    return m.group(1)


# ---------------------------------------------------------------- the Safe transaction and its hash
def safe_tx(batch, multisend):
    """The one Safe transaction the batch becomes, with every gas field 0."""
    txs = batch.get("transactions")
    if not isinstance(txs, list) or not txs:
        raise Refused("the batch has no transactions")
    for i, t in enumerate(txs):
        if not (isinstance(t, dict) and re.fullmatch(r"0x[0-9a-fA-F]{40}", t.get("to") or "")
                and re.fullmatch(r"0x([0-9a-fA-F]{2})*", t.get("data") or "") and str(t.get("value", "")).isdigit()):
            raise Refused(f"transactions[{i}] is not {{to, value (decimal), data (hex)}}")
    base = {k: (0 if k in ("safeTxGas", "baseGas", "gasPrice") else ZERO) for k in GAS_FIELDS}
    if len(txs) == 1:
        t = txs[0]
        return dict(base, to=t["to"], value=int(t["value"]), data=t["data"].lower(), operation=CALL)
    packed = b"".join(bytes([CALL]) + bytes.fromhex(t["to"][2:]) + word(int(t["value"]))
                      + word(len(bytes.fromhex(t["data"][2:]))) + bytes.fromhex(t["data"][2:]) for t in txs)
    data = bytes.fromhex(selector("multiSend(bytes)")[2:]) + word(32) + word(len(packed)) + packed + b"\0" * (-len(packed) % 32)
    return dict(base, to=multisend, value=0, data="0x" + data.hex(), operation=DELEGATECALL)


def safe_tx_hash(tx, nonce, safe, chain_id):
    domain = keccak256(DOMAIN_TYPEHASH + word(chain_id) + word(safe))
    body = keccak256(SAFE_TX_TYPEHASH + word(tx["to"]) + word(tx["value"]) + keccak256(bytes.fromhex(tx["data"][2:]))
                     + word(tx["operation"]) + word(tx["safeTxGas"]) + word(tx["baseGas"]) + word(tx["gasPrice"])
                     + word(tx["gasToken"]) + word(tx["refundReceiver"]) + word(nonce))
    return "0x" + keccak256(b"\x19\x01" + domain + body).hex()


# ---------------------------------------------------------------- decoding every call
def tree(inp):
    """An ABI JSON input -> abi.py's type tree."""
    t = inp["type"]
    m = re.fullmatch(r"(.*)\[(\d*)\]", t)
    if m:
        return ("array", tree(dict(inp, type=m.group(1))), int(m.group(2)) if m.group(2) else None)
    if t == "tuple":
        return ("tuple", [(c.get("name") or f"_{i}", tree(c)) for i, c in enumerate(inp["components"])])
    return ("elem", t)


def canon(inp):
    t = inp["type"]
    if t.startswith("tuple"):
        return "(" + ",".join(canon(c) for c in inp["components"]) + ")" + t[len("tuple"):]
    return t


def abi_index(out=OUT):
    """selector -> (signature, inputs, contracts naming it), from every Portal 9 artifact (src/) and ERC-20."""
    idx = {}

    def add(name, fn):
        sig = f"{fn['name']}({','.join(canon(i) for i in fn['inputs'])})"
        e = idx.setdefault(selector(sig), {"signature": sig, "inputs": fn["inputs"], "contracts": []})
        if name not in e["contracts"]:
            e["contracts"].append(name)
    arts = [p for p in glob.glob(os.path.join(out, "*.sol", "*.json"))
            if os.path.basename(os.path.dirname(p)).startswith(("ArgusV6", "IArgusV6"))]
    if not arts:
        raise Refused(f"no Portal 9 build in {os.path.relpath(out, REPO)} (cd contracts-portal9 && forge build script)")
    for p in sorted(arts):
        with open(p) as f:
            for fn in json.load(f).get("abi", []):
                if fn.get("type") == "function":
                    add(os.path.splitext(os.path.basename(p))[0], fn)
    for fn in ERC20_ABI:
        add("ERC20", fn)
    return idx


def jsonable(v):
    if isinstance(v, (bytes, bytearray)):
        return "0x" + bytes(v).hex()
    if isinstance(v, dict):
        return {k: jsonable(x) for k, x in v.items()}
    if isinstance(v, (list, tuple)):
        return [jsonable(x) for x in v]
    return v


def decode_call(data, idx):
    raw = bytes.fromhex(data[2:])
    if len(raw) < 4:
        raise Refused(f"calldata {data} has no selector")
    e = idx.get("0x" + raw[:4].hex())
    if e is None:
        raise Refused(f"selector 0x{raw[:4].hex()} is not in the Portal 9 build's ABIs or ERC-20's: cannot decode")
    trees = [tree(i) for i in e["inputs"]]
    try:
        vals = abicodec.decode(trees, raw[4:])
    except (ValueError, IndexError, UnicodeDecodeError) as ex:
        raise Refused(f"{e['signature']}: the arguments do not decode ({ex})")
    if "0x" + abicodec.encode(trees, vals).hex() != "0x" + raw[4:].hex():  # canonical, nothing left over
        raise Refused(f"{e['signature']}: the calldata is not the canonical encoding of its arguments")
    return e["signature"], {(i.get("name") or f"_{n}"): jsonable(v) for n, (i, v) in enumerate(zip(e["inputs"], vals))}


def names(cfg, predicted):
    """address -> a readable name (the predicted line and Portal, the config's quotes and roles)."""
    n = {}
    for k, v in (predicted.get("line") or {}).items():
        n[lo(v)] = k
    if isinstance(predicted.get("portal"), dict):
        n[lo(predicted["portal"].get("address"))] = "Portal"
    for k, q in (cfg.get("quotes") or {}).items():
        n.setdefault(lo(q.get("address")), k)
    for k, v in (cfg.get("addresses") or {}).items():
        if isinstance(v, str):
            n.setdefault(lo(v), f"addresses.{k}")
    return n


# ---------------------------------------------------------------- the checks
def expected_signers(cfg):
    a = cfg.get("addresses") or {}
    owners, threshold = a.get("safeOwners"), a.get("safeThreshold")
    if owners is None or threshold is None:
        raise Refused("addresses.safeOwners / addresses.safeThreshold are null: the expected Safe owners and threshold "
                      "are Potato's to supply (Tooling D1 DEPLOY-1..4); verify-batch does not run without them")
    if not (isinstance(owners, list) and owners and all(re.fullmatch(r"0x[0-9a-fA-F]{40}", o or "") for o in owners)
            and len({lo(o) for o in owners}) == len(owners)):
        raise Refused("addresses.safeOwners is not a list of distinct addresses")
    if not (type(threshold) is int and 2 <= threshold <= len(owners)):
        raise Refused(f"addresses.safeThreshold {threshold!r} is not an integer in [2, {len(owners)}]")
    return sorted(lo(o) for o in owners), threshold


def static_targets(cfg, predicted):
    """R2-T-7: the addresses a batch may call without an on-chain lookup (lower case)."""
    t = {lo(v) for v in (predicted.get("line") or {}).values() if isinstance(v, str)}
    if isinstance(predicted.get("portal"), dict) and predicted["portal"].get("address"):
        t.add(lo(predicted["portal"]["address"]))
    for q in (cfg.get("quotes") or {}).values():
        t.add(lo(q.get("address")))
    for b in cfg.get("baskets") or []:
        t.update(lo(x) for x in b.get("constituentAddresses") or [])
    a = cfg.get("addresses") or {}
    t.update(lo(a.get(k)) for k in PINNED_TARGETS if isinstance(a.get(k), str))
    t.discard("")
    t.discard(lo(a.get("safe")))
    return t


def dynamic_target(rpc, predicted, to):
    """R2-T-7, on chain: `to` is a basket of the line's BasketFactory, or a Portal 9 launch's escrow; else None."""
    line, portal = predicted.get("line") or {}, (predicted.get("portal") or {}).get("address")

    def call(target, data):
        try:
            return bytes.fromhex((rpc.call("eth_call", [{"to": target, "data": data}, "latest"], cache=False) or "0x")[2:])
        except RpcError:
            return b""
    bf = line.get("BasketFactory")
    if bf:
        r = call(bf, selector("isBasket(address)") + word(to).hex())
        if len(r) == 32 and int.from_bytes(r, "big") == 1:
            return "basket"
    r = call(to, selector("token()"))
    if portal and len(r) == 32 and not int.from_bytes(r[:12], "big"):
        token = "0x" + r[12:].hex()
        rec = call(portal, selector("launches(address)") + word(token).hex())  # LaunchRecord: hook, escrow, ...
        if len(rec) >= 64 and lo("0x" + rec[44:64].hex()) == lo(to) and not int.from_bytes(rec[32:44], "big"):
            return "escrow"
    return None


def check_targets(batch, cfg, predicted, rpc=None):
    """R2-T-7: every call's `to` is known (static, or with `rpc` a basket / escrow on chain) and its `value` is 0;
    with `rpc`, every target has code."""
    static = static_targets(cfg, predicted)
    for i, t in enumerate(batch["transactions"]):
        if str(t.get("value")) != "0":
            raise Refused(f"transactions[{i}] sends value {t.get('value')}: no deploy, canary or claims batch sends "
                          "value (R2-T-7)")
        to = lo(t["to"])
        if to not in static:
            if rpc is None:
                raise Refused(f"transactions[{i}] calls {t['to']}, which is not in the predicted file or the config: "
                              "a basket or escrow target is identified on chain only (pass --rpc-url; R2-T-7)")
            if dynamic_target(rpc, predicted, to) is None:
                raise Refused(f"transactions[{i}] calls {t['to']}, which is not the predicted line, the config, a basket "
                              "of the line's BasketFactory or a Portal 9 launch's escrow (R2-T-7)")
        if rpc is not None and len(rpc.call("eth_getCode", [t["to"], "latest"], cache=False) or "0x") <= 2:
            raise Refused(f"transactions[{i}] calls {t['to']}, which has no code on chain (R2-T-7)")


def check_multisend(multisend, rpc=None):
    """R2-T-7: the canonical MultiSendCallOnly only, and with `rpc` its pinned runtime code hash."""
    if lo(multisend) != lo(multisend_call_only()):
        raise Refused(f"--multisend {multisend} is not the canonical MultiSendCallOnly {multisend_call_only()} (R2-T-7)")
    if rpc is not None:
        code = rpc.call("eth_getCode", [multisend, "latest"], cache=False) or "0x"
        got = "0x" + keccak256(bytes.fromhex(code[2:])).hex()
        if got != MULTISEND_CODE_HASH:
            raise Refused(f"the MultiSendCallOnly's code hash on chain is {got}, not {MULTISEND_CODE_HASH} (R2-T-7)")


def make_rpc(url):
    return Rpc(endpoints=[require_allowed(url, "--rpc-url")])


def check_batch(batch, cfg, idx, labels, multisend):
    """The offline checks (2-4) and the decoded calls. Returns (lines, the Safe transaction)."""
    safe, chain = cfg["addresses"]["safe"], int(cfg["chainId"])
    if str(batch.get("chainId")) != str(chain):
        raise Refused(f"the batch is for chain {batch.get('chainId')!r}, the config's is {chain}")
    made_for = (batch.get("meta") or {}).get("createdFromSafeAddress")
    if lo(made_for) != lo(safe):
        raise Refused(f"the batch was made for Safe {made_for!r}, the config's is {safe}")
    lines = []
    for i, t in enumerate(batch["transactions"]):
        if lo(t.get("to")) == lo(safe):
            raise Refused(f"transactions[{i}] calls the Safe itself ({t.get('data', '')[:10]}): refused (DEPLOY-1..4)")
        sig, args = decode_call(t["data"], idx)
        lines.append(f"  {i + 1:>3}. {labels.get(lo(t['to']), t['to'])} {sig} value={t['value']} "
                     f"{json.dumps(args, sort_keys=True)}")
    tx = safe_tx(batch, multisend)
    if lo(tx["to"]) == lo(safe):
        raise Refused("the Safe transaction targets the Safe itself")
    return lines, tx


def check_proposed(proposed, tx, nonce):
    """Check 5: the transaction the Safe UI proposes equals the batch's, with every gas field 0."""
    bad = [k for k in GAS_FIELDS if str(proposed.get(k, "")).lower() not in ("0", ZERO, "0x0")]
    if bad:
        raise Refused(f"the proposed Safe transaction sets {bad} (all five gas fields must be 0)")
    for k in ("to", "value", "data", "operation"):
        if str(proposed.get(k)).lower() != str(tx[k]).lower():
            raise Refused(f"the proposed Safe transaction's {k} is not the batch's")
    if int(proposed.get("nonce", -1)) != nonce:
        raise Refused(f"the proposed Safe transaction's nonce is {proposed.get('nonce')!r}, not {nonce}")


def check_chain(rpc, cfg, nonce, owners, threshold):
    safe = cfg["addresses"]["safe"]
    if int(rpc.call("eth_chainId", [], cache=False), 16) != int(cfg["chainId"]):
        raise Refused("the RPC is not the config's chain")

    def call(sig):
        return bytes.fromhex(rpc.call("eth_call", [{"to": safe, "data": selector(sig)}, "latest"],
                                      cache=False)[2:])
    got = sorted("0x" + x.hex() if isinstance(x, bytes) else lo(x)
                 for x in abicodec.decode([("array", ("elem", "address"), None)], call("getOwners()"))[0])
    if got != owners:
        raise Refused(f"the Safe's owners on chain {got} are not addresses.safeOwners {owners}")
    t = int.from_bytes(call("getThreshold()")[:32], "big")
    if t != threshold:
        raise Refused(f"the Safe's threshold on chain is {t}, not addresses.safeThreshold {threshold}")
    n = int.from_bytes(call("nonce()")[:32], "big")
    if n > nonce:
        raise Refused(f"the Safe's nonce() is {n}, past --nonce {nonce}: this batch's nonce is used")
    return n


def file_sha256(path):
    with open(path, "rb") as f:
        return hashlib.sha256(f.read()).hexdigest()


def load(path):
    with open(path) as f:
        return json.load(f)


def anchors(a):
    cfg = load(a.config)
    expected_signers(cfg)
    if not cfg.get("addresses", {}).get("safe"):
        raise Refused("addresses.safe is null")
    predicted = load(a.predicted) if os.path.exists(a.predicted) else {}
    idx, labels, ms = abi_index(), names(cfg, predicted), a.multisend
    rpc = make_rpc(a.rpc_url) if a.rpc_url else None
    check_multisend(ms, rpc)
    rows = []
    for i, path in enumerate(a.bundle):
        b = load(path)
        check_targets(b, cfg, predicted, rpc)
        _, tx = check_batch(b, cfg, idx, labels, ms)
        n = a.nonce + i
        rows.append({"bundle": os.path.basename(path), "bundleSha256": file_sha256(path), "nonce": n,
                     "to": tx["to"], "operation": tx["operation"],
                     "dataKeccak": "0x" + keccak256(bytes.fromhex(tx["data"][2:])).hex(),
                     "safeTxHash": safe_tx_hash(tx, n, cfg["addresses"]["safe"], int(cfg["chainId"]))})
    sheet = {"_comment": "Tooling D1 DEPLOY-1..4: the expected SafeTx hash of each batch. Generated by "
                         "tools/deploy-config/verify_batch.py anchors; distributed to every signer OUT OF BAND "
                         "(runbook §3.1). Sign only when the hardware wallet shows exactly this hash.",
             "chainId": int(cfg["chainId"]), "safe": cfg["addresses"]["safe"], "anchors": rows}
    with open(a.out, "w") as f:
        json.dump(sheet, f, indent=2)
        f.write("\n")
    for r in rows:
        print(f"nonce {r['nonce']:>3}  {r['safeTxHash']}  {r['bundle']}")
    return 0


def verify(a):
    cfg = load(a.config)
    owners, threshold = expected_signers(cfg)
    if not cfg.get("addresses", {}).get("safe"):
        raise Refused("addresses.safe is null")
    safe, chain = cfg["addresses"]["safe"], int(cfg["chainId"])
    if not a.rpc_url:  # R2-T-7 (decision): no verification without the chain
        raise Refused("verify needs --rpc-url: the owners, threshold, nonce, the targets' code and the MultiSend's code "
                      "are read on chain, or nothing counts as verified (R2-T-7)")
    rpc = make_rpc(a.rpc_url)
    n = check_chain(rpc, cfg, a.nonce, owners, threshold)  # the chain first: every later read is from it
    batch = load(a.bundle[0])
    predicted = load(a.predicted) if os.path.exists(a.predicted) else {}
    idx, labels = abi_index(), names(cfg, predicted)
    check_multisend(a.multisend, rpc)
    check_targets(batch, cfg, predicted, rpc)
    lines, tx = check_batch(batch, cfg, idx, labels, a.multisend)
    print(f"{os.path.basename(a.bundle[0])}: {len(batch['transactions'])} call(s), every argument decoded")
    print("\n".join(lines))
    h = safe_tx_hash(tx, a.nonce, safe, chain)
    print(f"Safe transaction: to {tx['to']} operation {tx['operation']} value {tx['value']} nonce {a.nonce}; "
          f"gas fields 0; SafeTx hash {h}")
    if a.safe_tx:
        proposed = load(a.safe_tx)
        check_proposed(proposed, tx, a.nonce)
        if proposed.get("safeTxHash") and lo(proposed["safeTxHash"]) != h:
            raise Refused(f"the proposed safeTxHash {proposed['safeTxHash']} is not {h}")
        print("proposed Safe transaction: equals the batch, every gas field 0")
    sheet = load(a.anchors)
    if lo(sheet.get("safe")) != lo(safe) or int(sheet.get("chainId", -1)) != chain:
        raise Refused("the anchor sheet is for another Safe or chain")
    sha = file_sha256(a.bundle[0])
    rows = [r for r in sheet.get("anchors", []) if r.get("bundleSha256") == sha and r.get("nonce") == a.nonce]
    if len(rows) != 1:
        raise Refused(f"the anchor sheet has {len(rows)} entries for this batch file (sha256 {sha}) at nonce {a.nonce}")
    if lo(rows[0].get("safeTxHash")) != h:
        raise Refused(f"the anchor sheet's SafeTx hash {rows[0].get('safeTxHash')} is not {h}")
    print(f"anchor sheet: matches ({h})")
    print(f"chain: owners and threshold ({threshold} of {len(owners)}) are the config's; nonce() {n} <= {a.nonce}; "
          "every target known and with code, every value 0, the MultiSend canonical (R2-T-7)")
    print("Portal9 verify-batch PASSED. Signers: compare the hardware wallet's SafeTx hash with the out-of-band sheet.")
    return 0


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    for name, fn in (("anchors", anchors), ("verify", verify)):
        p = sub.add_parser(name)
        p.set_defaults(f=fn)
        p.add_argument("--bundle", action="append", required=True)
        p.add_argument("--nonce", type=int, required=True, help="the Safe nonce (anchors: of the first --bundle)")
        p.add_argument("--config", default=CONFIG)
        p.add_argument("--predicted", default=PREDICTED)
        p.add_argument("--multisend", default=None, help=argparse.SUPPRESS)
        p.add_argument("--rpc-url", help="verify: required (R2-T-7); anchors: needed for a basket or escrow target")
        if name == "anchors":
            p.add_argument("--out", required=True)
        else:
            p.add_argument("--anchors", required=True)
            p.add_argument("--safe-tx", help="the Safe transaction the UI proposes (JSON: to, value, data, operation, "
                                             "the five gas fields, nonce, safeTxHash)")
    a = ap.parse_args(argv)
    try:
        if a.nonce < 0:
            raise Refused("--nonce must be >= 0")
        if a.cmd == "verify" and len(a.bundle) != 1:
            raise Refused("verify takes one --bundle")
        a.multisend = a.multisend or multisend_call_only()
        return a.f(a)
    except (Refused, RpcError, OSError, ValueError, KeyError) as e:
        print(f"Portal9 verify-batch REFUSED: {e}")
        return 1


if __name__ == "__main__":
    sys.exit(main())
