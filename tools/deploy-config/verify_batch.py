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
  7. with `--rpc-url` (ARC_RPC_URL or an official Arc endpoint, Tooling D1 I9a; a loopback node only for a rehearsal
     config with `_standIns`, re-audit RA-T-3): the chain is 5042, the Safe's
     `getOwners()` equals the config's owners (as a set), `getThreshold()` its threshold, and `nonce()` is at most
     `--nonce` (a queued batch signs ahead; the Safe executes nonces in order);
  9. run A12 (M, 2026-10-25): the canary set is the manifest's (`--canary-manifest`, default
     `portal9-canary-manifest<variant>.json` beside the config when it exists): a quote `skipped` at the build or
     `dropped` after it (runbook 6.3) has no canary, claim or (dropped only: the signed fund batch stands) fund share;
     and a "price pools" bundle (`price_pools.py bundle`: the Safe admits a quote later or changes a quote's pools,
     runbook 6.4 / 6.5) is re-derived from the config it names and checked against the registry's rules: 1 to 3 pools,
     the primary a TWAP, at most one v4 pool, never a v4 pool next to two TWAPs, every TWAP window >= 600 s, band 0
     for one pool and in (0, 10,000] for more, `minLiquidity` > 0.
  10. run D3 (the v4 quote add-on, addon_batch.py): an `addon-<op>` batch is re-derived from the config it names, as a
     price-pools batch is, and it and any batch reaching the add-on's venues name the add-on's predicted file. All of them
     only after 12.11b: at a nonce past the canary manifest's priceVenue.nonceAfter, the chain past it and unpaused. Each
     is simulated from the Safe at `verify` when it is the Safe's next transaction.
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
                                                [--rpc-url arc]
    python3 tools/deploy-config/verify_batch.py verify --bundle B.json --nonce N --anchors SHEET --rpc-url arc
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
import rpc as rpc_mod  # noqa: E402  (AF-13: the --rpc-url alias type)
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


def is_addon_op(batch):
    """Run D3 (T3): this batch's name is an add-on op's (no refusal here: an unknown name is check 9's to refuse)."""
    m = NAME_RE.match((batch.get("meta") or {}).get("name") or "")
    return bool(m and m.group(1).startswith("addon "))


def index_for(batch, idx):
    """Run D3 (T3): the add-on's ABIs decode an add-on op only, so no other batch can carry one of its calls."""
    if not is_addon_op(batch):
        return idx
    import addon_batch  # noqa: E402  (it imports this module)
    return addon_batch.abi_index()


def check_targets(batch, cfg, predicted, rpc=None):
    """R2-T-7: every call's `to` is known (static, or with `rpc` a basket / escrow on chain) and its `value` is 0;
    with `rpc`, every target has code."""
    static = static_targets(cfg, predicted)
    if is_addon_op(batch):  # run D3 (T3): the recorder and the Safe feed, for an add-on op only
        import addon_batch  # noqa: E402  (it imports this module)
        static |= addon_batch.targets(cfg)
    if is_rejection(batch):  # run A21 (T1): the one call to the Safe itself, checked by check_rejection
        check_rejection(batch, cfg)
        return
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


def is_rehearsal(cfg):
    """A rehearsal config says so (`_standIns`, as tools/portal9-rehearsal writes; portal9-deploy's rule)."""
    return isinstance(cfg, dict) and "_standIns" in cfg


# ---------------------------------------------------------------- re-audit RA-T-2: every ARGUMENT bound
# check 9: the batch's kind comes from meta.name (every generated name below); any other name is refused. Then:
#   configure, baskets: re-derived from the config and the predicted file, byte for byte;
#   claims: re-derived (each canary's escrow from Portal.predictEscrow(Safe, the canary parts salt), on chain);
#   canary <name>: the exact call sequence (basket prelude, approve, unpause, launch, pause, approve 0) rebuilt from the
#     launch's own amounts; every LaunchParams field bound: the canary script's constants, the salts, the Safe as
#     creator / payout / opening-buy recipient, the dev-lock terms, the terms hash (Portal.previewTerms) and the hook salt
#     (the first one mined for Portal.hookInitCodeHash) exactly; only the timing-dependent fields within their sets:
#     maxSeedQuote in (0, 1.10 x the live seed], the dev-lock canary's opening buy in (0, 1.10 x $50 at the live price]
#     (AF-16, CONFIRMED 2026-10-16: was 2 x and 1.5 x, so a substituted bundle inside those ranges passed; the anchor
#     sheet carries the live values, `liveValues`, for the signers to compare out of band) and minTokensOut > 0 (both
#     0 on every other canary), the deadline in (now, now + 7 days];
#   canary fund: one transfer per token, in the generator's first-use order, each to addresses.canaryTrader, each amount
#     in (0, 1.5 x what the canary buys need at the live price] (the amounts follow the price at generation).
# Nothing else passes: an argument is either derived or inside its stated set.
CANARY_DEADLINE_MAX = 7 * 86_400  # CANARY_DEADLINE_SECONDS' default; the production gate refuses overrides
CANARY_TOL_BPS = 500  # CANARY_SEED_TOLERANCE_BPS' default (v2.22 R17c Q1)
CANARY_BUY_USD = 50  # CANARY_BUY_USD's default (R18 Q3)
# AF-16 (P9 audit final changes; `R2 J7`): a timing-dependent canary field is at most 1.10 x its live value (the drift
# between building and signing is minutes; beyond 10% the batch is rebuilt, runbook §6.3).
LIVE_BOUND_NUM, LIVE_BOUND_DEN = 110, 100
HOOK_FLAGS_MASK, HOOK_FLAGS = (1 << 14) - 1, 0x28EC  # script/HookSaltMiner.sol (R-HOOK-1 v2.24)
# AF-86 item 7: a batch rebuilt by runbook §6.3 keeps its kind; its name gains " (rebuilt, runbook 6.3)" (that suffix
# only), so it still gets every check of its kind (AF-16's live bounds included).
REBUILT_SUFFIX = " (rebuilt, runbook 6.3)"
# Run A12: a "price pools" bundle (price_pools.py): `Portal 9 price pools <QUOTE> (runbook 6.4)` admits the quote and
# sets its pools (the WETH admission); `(runbook 6.5)` sets the pools of an admitted quote.
# Run A18: a "price venue" bundle (venues.py): `Portal 9 price venue approve <KEY> (runbook 6.7)` approves a known
# POST-DEPLOY venue (setPriceVenue(factory, kind, true)); `withdraw` withdraws a known venue no live route uses.
NAME_RE = re.compile(r"^Portal 9 (configure \(10 step 4\)|standard baskets|canary (.+?) \(10 step 6\)"
                     r"|price pools (.+?) \(runbook 6\.([45])\)|price venue (approve|withdraw) (\S+) \(runbook 6\.7\)"
                     r"|rejection of canary (\S+) at Safe tx nonce (\d+) \(runbook 6\.3\)"
                     r"|addon (\S+) (\S+) \(ADDON_CONTRACTS 5\))"
                     + f"(?:{re.escape(REBUILT_SUFFIX)})?$")
MAX_PRICE_POOLS = 3  # ArgusV6QuoteRegistry.MAX_PRICE_POOLS (R-QR-3: 1 to 3 pools)
TWAP_VENUES = ("UNI_V3_TWAP", "AERO_LITE_TWAP")
# Run D3 (T4): the add-on's kinds, not current-price-only, so each may be the primary and may price alone (both readers
# declare currentPriceOnly false). Their spec names the asset as `pool`, with an empty key.
RECORDED_KIND, SAFE_PRICE_KIND = "V4_RECORDED_TWAP", "SAFE_SET_PRICE"
ADDON_KINDS = (RECORDED_KIND, SAFE_PRICE_KIND)
MIN_TWAP_WINDOW_S = 600  # Tooling D1 I5 / DEPLOY-17 (arc_constants.MIN_TWAP_WINDOW_S)


def canary_constants(script=CANARY_SCRIPT):
    """The canary script's launch constants (one definition: the bundles are generated from it)."""
    with open(script) as f:
        src = f.read()
    out = {}
    for k in ("NAME", "SYMBOL", "DEV_LOCK_QUOTE"):
        m = re.search(rf"\b{k}\s*=\s*\"([^\"]*)\"\s*;", src)
        if not m:
            raise Refused(f"{os.path.relpath(script, REPO)}: {k} not found")
        out[k] = m.group(1)
    for k in ("BUY_TAX", "SELL_TAX", "CANARY_BUYS", "DEV_LOCK_BPS", "DEV_LOCK_FIRST_UNLOCK_AFTER", "DEV_LOCK_INTERVAL",
              "DEV_LOCK_COUNT"):
        m = re.search(rf"\b{k}\s*=\s*([0-9_]+)\s*(days|hours)?\s*;", src)
        if not m:
            raise Refused(f"{os.path.relpath(script, REPO)}: {k} not found")
        out[k] = int(m.group(1).replace("_", "")) * {"days": 86_400, "hours": 3_600, None: 1}[m.group(2)]
    m = re.search(r"function _alloc\(\)[^{]*\{\s*return \[uint16\(([0-9_]+)\),\s*([0-9_]+),\s*([0-9_]+),\s*([0-9_]+)\]",
                  src)
    if not m:
        raise Refused(f"{os.path.relpath(script, REPO)}: _alloc() not found")
    out["ALLOC"] = [int(x.replace("_", "")) for x in m.groups()]
    return out


def sig_index(idx):
    """signature -> its ABI inputs (every Portal 9 function and ERC-20's approve / transfer)."""
    return {e["signature"]: e["inputs"] for e in idx.values()}


def calldata(sigs, sig, vals):
    if sig not in sigs:
        raise Refused(f"{sig} is not in the Portal 9 build's ABIs")
    return selector(sig) + abicodec.encode([tree(i) for i in sigs[sig]], vals).hex()


def b32(s):
    """A string as Solidity's bytes32(bytes(s)) (<= 32 bytes, left-aligned)."""
    raw = s.encode()
    if len(raw) > 32:
        raise Refused(f"{s!r} is longer than 32 bytes")
    return "0x" + raw.hex().ljust(64, "0")


def canary_salt(tag, quote):
    """CanaryPortal9 `_canarySalt`: keccak256(abi.encode("argus.portal9.canary.v1", tag, quote))."""
    enc = abicodec.encode([("elem", "string"), ("elem", "string"), ("elem", "address")],
                          ["argus.portal9.canary.v1", tag, lo(quote)])
    return "0x" + keccak256(enc).hex()


def is_rejection(batch):
    return (NAME_RE.match((batch.get("meta") or {}).get("name") or "") or [None, ""])[1].startswith("rejection")


def check_rejection(batch, cfg):
    """Run A21 (T1): a dropped canary's nonce is consumed by a Safe rejection, exactly what the Safe UI's "Reject"
    proposes: ONE transaction to the Safe itself, value 0, empty data (operation CALL, gas fields 0: safe_tx). Anything
    else under the rejection name is refused, so the name can never carry a call."""
    txs = batch.get("transactions")
    safe = lo((cfg.get("addresses") or {}).get("safe"))
    if not (isinstance(txs, list) and len(txs) == 1 and lo(txs[0].get("to")) == safe and str(txs[0].get("value")) == "0"
            and lo(txs[0].get("data")) in ("0x", "")):
        raise Refused("a rejection is exactly one transaction to the Safe itself with value 0 and empty data (the Safe "
                      "UI's Reject; run A21, T1)")


def batch_kind(batch):
    m = NAME_RE.match((batch.get("meta") or {}).get("name") or "")
    if not m:
        raise Refused(f"meta.name {(batch.get('meta') or {}).get('name')!r} is not a bundle this deploy generates: "
                      "its arguments cannot be bound (RA-T-2)")
    if m.group(1).startswith("configure"):
        return "configure", None
    if m.group(1) == "standard baskets":
        return "baskets", None
    if m.group(1).startswith("price pools"):
        return ("pricepools-admit" if m.group(4) == "4" else "pricepools"), m.group(3)
    if m.group(1).startswith("price venue"):  # run A18
        return f"venue-{m.group(5)}", m.group(6)
    if m.group(1).startswith("rejection"):  # run A21 (T1): a dropped canary's nonce, consumed by a Safe rejection
        return "rejection", m.group(7)
    if m.group(1).startswith("addon "):  # run D3 (T3): the add-on's Safe batches (addon_batch.py)
        import addon_batch  # noqa: E402  (it imports this module)
        if m.group(9) not in addon_batch.OPS:
            raise Refused(f"meta.name {batch['meta']['name']!r}: {m.group(9)!r} is no add-on op (RA-T-2)")
        return f"addon-{m.group(9)}", m.group(10)
    name = m.group(2)
    return ({"fund": "fund", "claims": "claims"}.get(name, "canary")), name


# ---------------------------------------------------------------- run A12: the canary manifest
def manifest_for(cfg_path):
    """The canary manifest beside a config: `portal9-canary-manifest<variant>.json` for `portal9-deploy-config<variant>
    .json` (the committed one's is portal9-canary-manifest.json)."""
    d, base = os.path.split(os.path.abspath(cfg_path))
    m = re.fullmatch(r"portal9-deploy-config(\.[a-z0-9]+)?\.json", base)
    return os.path.join(d, f"portal9-canary-manifest{m.group(1) or ''}.json") if m else None


def load_manifest(path):
    """The manifest's excluded names: (skipped, dropped), each a set of canary names; ({}, {}) without a file."""
    man = read_manifest(path)
    return {x["name"] for x in man["skipped"]}, {x["name"] for x in man["dropped"]}


def read_manifest(path):
    """The manifest as a dict ({skipped: [], dropped: []} without a file); refused unless it has both lists."""
    if not path or not os.path.exists(path):
        return {"skipped": [], "dropped": []}
    with open(path) as f:
        man = json.load(f)
    if not isinstance(man.get("skipped"), list) or not isinstance(man.get("dropped"), list):
        raise Refused(f"{os.path.basename(path)} is not a canary manifest (skipped, dropped)")
    return man


_MANIFEST = {"skipped": set(), "dropped": set(), "path": None, "man": {"skipped": [], "dropped": []}}


def use_manifest(path):
    """Run A12: the canary checks exclude the manifest's skipped and dropped canaries. Run A21 (T1): the whole manifest
    is kept, for the nonce each of its batches is bound to and the files it supersedes."""
    _MANIFEST["man"] = read_manifest(path)
    _MANIFEST["skipped"] = {x["name"] for x in _MANIFEST["man"]["skipped"]}
    _MANIFEST["dropped"] = {x["name"] for x in _MANIFEST["man"]["dropped"]}
    _MANIFEST["path"] = path if path and os.path.exists(path) else None


def manifest_nonce(path, batch):
    """Run A21 (T1, Andrew's round 7): the Safe tx nonce the manifest binds this batch file to, or None for a batch the
    manifest does not plan. A canary's is its row's (by name), the fund's and the claims' theirs (by file name), a
    dropped canary's rejection the rejection's, and 12.11b's venue batch the manifest's `priceVenue` (R1). Refused:
    a file the manifest SUPERSEDES (by sha256: the claims batch a drop rebuilt), at any nonce; a dropped or skipped
    canary's own batch (as since run A12)."""
    man = _MANIFEST["man"]
    if not _MANIFEST["path"]:
        return None
    sha = file_sha256(path)
    for x in man.get("superseded") or []:
        if x.get("sha256") == sha:
            raise Refused(f"{os.path.basename(path)} (sha256 {sha}) is SUPERSEDED in the canary manifest by "
                          f"{x.get('supersededBy')} ({x.get('reason')}): never sign or execute it; discard any signature "
                          "of it (run A21, T1)")
    kind, name = batch_kind(batch)
    base = os.path.basename(path)
    if kind == "canary":
        rows = [c for c in man.get("canaries") or [] if c.get("name") == name]
        return rows[0]["safeTxNonce"] if rows else None
    if kind == "fund":
        return (man.get("fund") or {}).get("safeTxNonce")
    if kind == "claims":
        c = man.get("claims") or {}
        if c.get("file") and base != c["file"]:
            raise Refused(f"{base} is not the manifest's claims batch {c['file']} (after a drop the rebuilt one; run A21)")
        return c.get("safeTxNonce")
    if kind == "rejection":
        rows = [r for r in man.get("rejections") or [] if r.get("name") == name]
        if not rows:
            raise Refused(f"the canary manifest records no rejection for {name} (canary-manifest --drop writes it)")
        return rows[0]["safeTxNonce"]
    pv = man.get("priceVenue") or {}
    if kind == "venue-approve" and name == pv.get("venueKey"):  # run A21 (R1): 12.11b
        return pv.get("safeTxNonce")
    return None


def require_manifest_nonce(path, batch, nonce):
    """Run A21 (T1): a batch the manifest plans verifies at its manifest nonce only."""
    _MANIFEST["current_sha"] = file_sha256(path) if os.path.exists(path) else None
    want = manifest_nonce(path, batch)
    if want is not None and want != nonce:
        raise Refused(f"{os.path.basename(path)} is planned at Safe tx nonce {want} in the canary manifest, not {nonce}: "
                      "a batch verifies only at its own nonce (no nonce moves after a drop; run A21, T1)")
    return want


def pool_rule_problems(pools, band, asset=None):
    """Run A12: the registry's setPricePools rules (ArgusV6QuoteRegistry.setPricePools, _validatePool) and the deploy
    floors, offline: 1 to MAX_PRICE_POOLS pools; the primary a TWAP; at most one v4 (current-price-only) pool; never a
    v4 pool next to two TWAPs (PRICE-1's rule, runbook); every TWAP window >= MIN_TWAP_WINDOW_S; band 0 for one pool,
    in (0, 10,000] for more; every minLiquidity > 0; no duplicate pool. Run D3 (T4): a recorded pool counts as a TWAP, with
    the same window floor; a Safe price is not current-price-only either, with a window of exactly 0; each names `asset`
    as its pool, with an empty v4Key (the readers' `confirm`)."""
    p = []
    n = len(pools)
    if not 1 <= n <= MAX_PRICE_POOLS:
        p.append(f"{n} pools, not 1 to {MAX_PRICE_POOLS} (R-QR-3)")
        return p
    venues = [x.get("venue") for x in pools]
    twaps = sum(1 for v in venues if v in TWAP_VENUES + ADDON_KINDS)
    v4s = sum(1 for v in venues if v == "UNI_V4_SPOT")
    if any(v not in TWAP_VENUES + ADDON_KINDS + ("UNI_V4_SPOT",) for v in venues):
        p.append(f"an unknown venue in {venues}")
    if venues and venues[0] not in TWAP_VENUES + ADDON_KINDS:
        p.append("the primary (first) pool is not a TWAP (PrimaryMustBeTwap)")
    if v4s > 1:
        p.append(f"{v4s} v4 pools, at most one (TooManyCurrentPricePools)")
    if v4s == 1 and twaps >= 2:
        p.append("a v4 pool next to two TWAPs (PRICE-1's rule: the median could sit on the v4 spot)")
    for i, x in enumerate(pools):
        if x.get("venue") in TWAP_VENUES + (RECORDED_KIND,) and not (type(x.get("twapWindow")) is int
                                                                     and x["twapWindow"] >= MIN_TWAP_WINDOW_S):
            p.append(f"pools[{i}].twapWindow {x.get('twapWindow')!r} under {MIN_TWAP_WINDOW_S} s (DEPLOY-17)")
        if x.get("venue") == SAFE_PRICE_KIND and x.get("twapWindow") != 0:
            p.append(f"pools[{i}] is a Safe price with a window {x.get('twapWindow')!r}: exactly 0 (BadPoolSpec)")
        if x.get("venue") in ADDON_KINDS:  # the readers' spec: `pool` = the asset, the key empty
            if asset is not None and lo(x.get("pool")) != lo(asset):
                p.append(f"pools[{i}].pool {x.get('pool')!r} is not the asset {asset} (the {x.get('venue')} reader's spec)")
            k = x.get("v4Key") or {}
            if not isinstance(k, dict) or int(k.get("fee") or 0) != 0 or int(k.get("tickSpacing") or 0) != 0 or any(
                    lo(k.get(f) or ZERO) != ZERO for f in ("currency0", "currency1", "hooks")):
                p.append(f"pools[{i}].v4Key is not empty (the {x.get('venue')} reader's spec)")
        if x.get("venue") == "UNI_V4_SPOT" and x.get("twapWindow") not in (0, None):
            p.append(f"pools[{i}] is a v4 pool with a window {x.get('twapWindow')!r} (R-QR-3: 0)")
        try:
            if int(x.get("minLiquidity")) <= 0:
                p.append(f"pools[{i}].minLiquidity {x.get('minLiquidity')!r} is not > 0")
        except (TypeError, ValueError):
            p.append(f"pools[{i}].minLiquidity {x.get('minLiquidity')!r} is not an integer")
    # Run D3 (T4): an add-on pool names the asset, so its venue tells a recorded route from a Safe price (the registry's
    # entries hold the venue as `pool`).
    keys = [(lo(x.get("factory")) if x.get("venue") in ADDON_KINDS else "", lo(x.get("pool") or ZERO),
             lo(x.get("poolId") or "")) for x in pools]
    if len(set(keys)) != len(keys):
        p.append("a pool is listed twice (DuplicatePool)")
    if not (type(band) is int):
        p.append(f"maxDeviationBps {band!r} is not an integer")
    elif n == 1 and band != 0:
        p.append(f"one pool with maxDeviationBps {band}, not 0 (BadMaxDeviation)")
    elif n > 1 and not 0 < band <= 10_000:
        p.append(f"{n} pools with maxDeviationBps {band}, not in (0, 10000] (BadMaxDeviation)")
    return p


def pool_venue_problems(pools, cfg=None):
    """Run A18: every pool's factory is a KNOWN price venue of the pool's kind (arc_constants KNOWN_VENUES, DEPLOY or
    POST-DEPLOY: a price-pools batch runs after the deploy, so a venue the Safe approved later by runbook 6.7 is allowed;
    on chain `verify` also requires the registry to approve it). An unknown factory, or a known one of another kind,
    is refused: setPricePools would revert on an unapproved venue, and the tooling never proposes an unknown one."""
    import arc_constants  # noqa: E402  (imported here: it imports measure.py)
    p = []
    for i, x in enumerate(pools):
        why = arc_constants.pool_venue_problem(x.get("venue"), x.get("factory"), cfg)  # run D3: its add-on's, for a config
        if why:
            p.append(f"pools[{i}]: {why}")
    return p


def venue_approval_problems(rpc, predicted, pools):
    """Run A18, on chain (verify): every pool's factory is approved in the registry with the pool's kind
    (`priceVenues(factory)` = (true, bytes32(kind))). A pool on a post-deploy venue (runbook 6.7) passes only once the
    venue batch has executed; setPricePools would revert VenueNotApproved before it."""
    qr = (predicted.get("line") or {}).get("QuoteRegistry")
    p = []
    for i, x in enumerate(pools):
        r = eth_call(rpc, qr, selector("priceVenues(address)") + word(lo(x.get("factory"))).hex())
        ok = len(r) == 64 and int.from_bytes(r[:32], "big") == 1 and "0x" + r[32:].hex() == b32(x.get("venue") or "")
        if not ok:
            p.append(f"pools[{i}]: the registry does not approve {x.get('factory')} as a {x.get('venue')} venue "
                     "(priceVenues; a post-deploy venue needs its runbook 6.7 batch executed first)")
    return p


def pool_specs(q):
    """A config quote's pricePools as setPricePools' PricePoolSpec tuples (as expected_configure encodes them)."""
    return [{"factory": lo(s["factory"]), "pool": lo(s.get("pool") or ZERO),
             "v4Key": {"currency0": lo(s["v4Key"]["currency0"]), "currency1": lo(s["v4Key"]["currency1"]),
                       "fee": int(s["v4Key"]["fee"]), "tickSpacing": int(s["v4Key"]["tickSpacing"]),
                       "hooks": lo(s["v4Key"]["hooks"])},
             "twapWindow": int(s["twapWindow"]), "minLiquidity": int(s["minLiquidity"])} for s in q["pricePools"]]


PPS_SIG = "setPricePools(address,(address,address,(address,address,uint24,int24,address),uint32,uint128)[],uint16)"


def quote_block(cfg, name):
    """A route's quote: the config's `quotes` entry, or run D3's new asset in `addon.assets` (no committed quote names it:
    A21 T2 pins `quotes`), never admitted at deploy. None when neither has it."""
    q = (cfg.get("quotes") or {}).get(name)
    if isinstance(q, dict):
        return q
    a = ((cfg.get("addon") or {}).get("assets") or {}).get(name) if isinstance(cfg.get("addon"), dict) else None
    return dict(a, isUsd=False, admitAtDeploy=False) if isinstance(a, dict) else None


def chain_admitted(rpc, predicted, quote):
    """Run A21 (T4): QuoteRegistry.admitted(quote) at latest."""
    qr = (predicted.get("line") or {}).get("QuoteRegistry")
    if not qr:
        raise Refused("the predicted file has no line.QuoteRegistry: admitted() cannot be read")
    r = eth_call(rpc, qr, selector("admitted(address)") + word(lo(quote)).hex())
    if len(r) != 32:
        raise Refused(f"QuoteRegistry.admitted({quote}) did not answer")
    return bool(int.from_bytes(r, "big"))


def expected_pricepools(cfg, predicted, sigs, name, admit, rpc=None):
    """Run A12 (price_pools.py bundle): [admitQuote(quote, TOKEN, isUsd, minCrankRaw, flags)] when `admit`, then
    setPricePools(quote, the config's pools, its band), re-derived from the config the signer passes (`--config`: the
    re-measured temp config of runbook 6.4 / 6.5), after the registry's rules on those pools."""
    qr = (predicted.get("line") or {}).get("QuoteRegistry")
    if not qr:
        raise Refused("the predicted file has no line.QuoteRegistry")
    q = quote_block(cfg, name)  # run D3 (T4): or a new asset in addon.assets
    if not isinstance(q, dict):
        raise Refused(f"price pools {name}: the config has no quote {name!r}")
    if q.get("isUsd"):
        raise Refused(f"price pools {name}: a USD quote has no pools (UsdQuoteHasNoPools)")
    if name not in (cfg.get("quotes") or {}):
        import addon_batch  # noqa: E402  (it imports this module)
        addon_batch.asset_of(cfg, name)  # no USDC, no other quote's address
    bad = pool_rule_problems(q.get("pricePools") or [], q.get("maxDeviationBps"), q.get("address"))
    if bad:
        raise Refused(f"price pools {name}: the config's pools break the registry's rules: " + "; ".join(bad))
    bad = pool_venue_problems(q.get("pricePools") or [], cfg)  # run A18
    if bad:
        raise Refused(f"price pools {name}: a pool is not on a known price venue of its kind: " + "; ".join(bad))
    out = []
    if rpc is not None:  # run A21 (T4): on chain, the registry decides (a quote admitted after the deploy included)
        on = chain_admitted(rpc, predicted, q["address"])
        if admit and on:
            raise Refused(f"price pools {name} (runbook 6.4): QuoteRegistry.admitted({name}) is true on chain: it is "
                          "admitted already; a pool change is runbook 6.5 (no admission)")
        if not admit and not on:
            raise Refused(f"price pools {name} (runbook 6.5): QuoteRegistry.admitted({name}) is false on chain: "
                          "setPricePools reverts NotAdmitted; admit it with runbook 6.4")
    if admit:
        if rpc is None and q.get("admitAtDeploy"):
            raise Refused(f"price pools {name} (runbook 6.4): the config says admitAtDeploy true, so bundle 1 admitted "
                          "it; a later admission is for a quote with admitAtDeploy false")
        out.append((qr, calldata(sigs, "admitQuote(address,uint8,bool,uint256,uint8)",
                                 [lo(q["address"]), 0, bool(q["isUsd"]), int(q["minCrankRaw"]), int(q["flags"])])))
    out.append((qr, calldata(sigs, PPS_SIG, [lo(q["address"]), pool_specs(q), int(q["maxDeviationBps"])])))
    return out


def expected_configure(cfg, predicted, sigs):
    """Portal9Bundles._configureTxs from the config and the predicted line (script/Portal9SafeBundle.s.sol)."""
    L = predicted.get("line") or {}
    qr, lc, fr = L["QuoteRegistry"], L["LineControl"], L["FeeRouter"]
    readers = {"UNI_V3_TWAP": L["UniV3TwapReader"], "AERO_LITE_TWAP": L["AeroLiteTwapReader"],
               "UNI_V4_SPOT": L["UniV4SpotReader"]}
    out = [(lc, calldata(sigs, "pause()", []))]
    import arc_constants  # noqa: E402  (run A18: the known venues; imported here, it imports measure.py)
    for v in cfg["priceVenues"]:
        if v["kind"] not in readers:
            raise Refused(f"price venue kind {v['kind']!r} has no reader")
        kv = arc_constants.known_venue(v["factory"])
        if kv is None or kv["kind"] != v["kind"] or kv["stage"] != arc_constants.DEPLOY:
            raise Refused(f"configure: priceVenues names {v['kind']} {v['factory']}, which is not a DEPLOY venue of that kind "
                          f"(arc_constants KNOWN_VENUES{': it is ' + kv['key'] + ', ' + kv['stage'] if kv else ''}); a "
                          "post-deploy venue is approved after the deploy by its own batch (runbook 6.7), never in bundle 1")
        k = b32(v["kind"])
        out.append((qr, calldata(sigs, "setPriceReader(bytes32,address)", [k, lo(readers[v["kind"]])])))
        out.append((qr, calldata(sigs, "setPriceVenue(address,bytes32,bool)", [lo(v["factory"]), k, True])))
    out.append((qr, calldata(sigs, "setPriceReadGasCap(uint256)", [int(cfg["priceReadGasCap"])])))
    quotes = cfg["quotes"]
    for name in cfg["quoteOrder"]:
        q = quotes[name]
        if q["admitAtDeploy"]:
            out.append((qr, calldata(sigs, "admitQuote(address,uint8,bool,uint256,uint8)",
                                     [lo(q["address"]), 0, bool(q["isUsd"]), int(q["minCrankRaw"]), int(q["flags"])])))
    pps = "setPricePools(address,(address,address,(address,address,uint24,int24,address),uint32,uint128)[],uint16)"
    for name in cfg["quoteOrder"]:
        q = quotes[name]
        if not q["admitAtDeploy"] or q["isUsd"]:
            continue
        specs = [{"factory": lo(s["factory"]), "pool": lo(s.get("pool") or ZERO),
                  "v4Key": {"currency0": lo(s["v4Key"]["currency0"]), "currency1": lo(s["v4Key"]["currency1"]),
                            "fee": int(s["v4Key"]["fee"]), "tickSpacing": int(s["v4Key"]["tickSpacing"]),
                            "hooks": lo(s["v4Key"]["hooks"])},
                  "twapWindow": int(s["twapWindow"]), "minLiquidity": int(s["minLiquidity"])} for s in q["pricePools"]]
        for s in q["pricePools"]:  # run D3 (T2): the add-on is enabled after 12.11b, never by bundle 1
            if s.get("venue") in arc_constants.ADDON_KINDS or (arc_constants.known_venue(s.get("factory")) or {}).get("addon"):
                raise Refused(f"configure: {name}'s route names the add-on's {s.get('venue')} {s.get('factory')}: never a "
                              "deploy route (the Safe enables the add-on after 12.11b)")
        out.append((qr, calldata(sigs, pps, [lo(q["address"]), specs, int(q["maxDeviationBps"])])))
    out.append((lc, calldata(sigs, "setLaunchFee(uint256)", [int(cfg["line"]["launchFee"])])))
    out.append((lc, calldata(sigs, "setTreasuryBps(uint16)", [int(cfg["line"]["treasuryBps"])])))
    for d in cfg["line"]["dexFactories"]:
        out.append((lc, calldata(sigs, "addDexFactory(address,uint8)", [lo(d["factory"]), int(d["kindId"])])))
    out.append((qr, calldata(sigs, "setBasketFactory(address)", [lo(L["BasketFactory"])])))
    out.append((fr, calldata(sigs, "setBasketFactory(address)", [lo(L["BasketFactory"])])))
    for w in cfg["zapPoolWhitelist"]:
        out.append((L["Zap"], calldata(sigs, "setPoolWhitelisted(address,bool)", [lo(w), True])))
    a = cfg["addresses"]
    out.append((fr, calldata(sigs, "setWallets(address,address)", [lo(a["buybackWallet"]), lo(a["teamWallet"])])))
    return out


def expected_baskets(cfg, predicted, sigs):
    """Portal9Bundles._basketTxs: per standard basket, approve(BasketFactory, unit) on each constituent, then create."""
    bf = predicted["line"]["BasketFactory"]
    out = []
    for b in cfg["baskets"]:
        cs, us = [lo(x) for x in b["constituentAddresses"]], [int(x) for x in b["unitAmounts"]]
        for c, u in zip(cs, us):
            out.append((c, calldata(sigs, "approve(address,uint256)", [lo(bf), u])))
        out.append((bf, calldata(sigs, "create(address[],uint256[],string,string)", [cs, us, b["name"], b["symbol"]])))
    return out


def eth_call(rpc, to, data):
    r = rpc.call("eth_call", [{"to": to, "data": data}, "latest"], cache=False) or "0x"
    return bytes.fromhex(r[2:])


def ret(rpc, to, sig, types, args=(), argtypes=()):
    """`to.sig(args)` read on chain, decoded as `types`."""
    data = selector(sig) + abicodec.encode([("elem", t) if isinstance(t, str) else t for t in argtypes],
                                           list(args)).hex()
    out = eth_call(rpc, to, data)
    try:
        return abicodec.decode([("elem", t) if isinstance(t, str) else t for t in types], out)
    except (ValueError, IndexError) as e:
        raise Refused(f"{sig} on {to} did not answer ({e})")


def canary_quotes(cfg, predicted, rpc, include_dropped=False):
    """CanaryPortal9 `_quotes`: every admitAtDeploy quote in quoteOrder, then every basket of the line's factory. Run
    A12: minus the manifest's `skipped` canaries (never built) and, unless `include_dropped`, its `dropped` ones (built
    and anchored, dropped after their batch reverted: the signed fund batch still carries their share, runbook 6.3)."""
    q = [(n, lo(cfg["quotes"][n]["address"])) for n in cfg["quoteOrder"] if cfg["quotes"][n]["admitAtDeploy"]]
    bf = predicted["line"]["BasketFactory"]
    n = ret(rpc, bf, "basketCount()", ["uint256"])[0]
    for i in range(n):
        b = ret(rpc, bf, "basketAt(uint256)", ["address"], [i], ["uint256"])[0]
        q.append((ret(rpc, b, "symbol()", ["string"])[0], lo(b)))
    out = _MANIFEST["skipped"] | (set() if include_dropped else _MANIFEST["dropped"])
    return [(n, a) for n, a in q if n not in out]


def is_basket(rpc, predicted, a):
    return ret(rpc, predicted["line"]["BasketFactory"], "isBasket(address)", ["bool"], [a], ["address"])[0]


def buy_raw(rpc, predicted, quote, usd=CANARY_BUY_USD):
    """CanaryPortal9 `_buyRaw`: `usd` dollars of `quote` at the registry's live price, rounded up."""
    qr = predicted["line"]["QuoteRegistry"]
    price, _, ok = ret(rpc, qr, "priceUsd(address)", ["uint256", "uint256", "bool"], [quote], ["address"])
    if not ok or price == 0:
        raise Refused(f"no live price for canary quote {quote}")
    dec = ret(rpc, qr, "decimals(address)", ["uint8"], [quote], ["address"])[0]
    return -(-(usd * 10 ** 18 * 10 ** dec) // price)


def amounts_for(rpc, basket, amount):
    return ret(rpc, basket, "amountsFor(uint256,bool)", [("array", ("elem", "uint256"), None)], [amount, True],
               ["uint256", "bool"])[0]


def constituents(rpc, basket):
    return [lo(x) for x in ret(rpc, basket, "constituents()", [("array", ("elem", "address"), None)])[0]]


def with_tol(x, tol=CANARY_TOL_BPS):
    return x + (x * tol + 9_999) // 10_000


def expected_claims(cfg, predicted, sigs, rpc):
    portal, safe = predicted["portal"]["address"], lo(cfg["addresses"]["safe"])
    out = []
    for _, q in canary_quotes(cfg, predicted, rpc):
        e = ret(rpc, portal, "predictEscrow(address,bytes32)", ["address"], [safe, canary_salt("parts", q)],
                ["address", "bytes32"])[0]
        out.append((e, calldata(sigs, "claimCreator()", [])))
    return out


def first_hook_salt(factory, init_hash, upto):
    """The first salt (from 0) whose CREATE2 hook address has exactly the permission bits (HookSaltMiner.mine), looked
    for up to `upto` inclusive; None when there is none."""
    pre = b"\xff" + bytes.fromhex(lo(factory)[2:])
    ih = bytes.fromhex(init_hash[2:])
    for i in range(upto + 1):
        h = keccak256(pre + i.to_bytes(32, "big") + ih)
        if int.from_bytes(h[-2:], "big") & HOOK_FLAGS_MASK == HOOK_FLAGS:
            return i
    return None


def same_calls(batch, expected, what):
    """Exact match: the same number of calls, each with the expected `to`, value 0 and the expected calldata."""
    txs = batch["transactions"]
    if len(txs) != len(expected):
        raise Refused(f"{what}: {len(txs)} calls, the re-derived bundle has {len(expected)} (RA-T-2)")
    for i, (t, (to, data)) in enumerate(zip(txs, expected)):
        if lo(t["to"]) != lo(to) or str(t.get("value")) != "0" or lo(t["data"]) != lo(data):
            raise Refused(f"{what}: transactions[{i}] is not the re-derived call (to {to}, data {data[:10]}...): "
                          "every argument must equal what the config and the predictions give (RA-T-2)")


def check_canary(batch, cfg, predicted, sigs, idx, rpc, name, k, live=None):
    safe, portal = lo(cfg["addresses"]["safe"]), lo(predicted["portal"]["address"])
    lc = predicted["line"]["LineControl"]
    quotes = dict(canary_quotes(cfg, predicted, rpc))
    if name not in quotes:
        raise Refused(f"canary {name!r} is not one of this deploy's canary quotes (RA-T-2)")
    quote = quotes[name]
    launches = [(i, t) for i, t in enumerate(batch["transactions"]) if lo(t["to"]) == portal]
    if len(launches) != 1:
        raise Refused(f"canary {name}: {len(launches)} calls to the Portal, not one launch (RA-T-2)")
    sig, args = decode_call(launches[0][1]["data"], idx)
    e = idx.get(lo(launches[0][1]["data"][:10])) or {}
    if sig.split("(")[0] != "launch" or "ArgusV6Portal" not in e.get("contracts", []):
        raise Refused(f"canary {name}: the Portal call is {sig}, not Portal.launch(LaunchParams) (RA-T-2)")
    p = args["p"]
    lock = name == k["DEV_LOCK_QUOTE"]
    bad = []

    def need(cond, what):
        if not cond:
            bad.append(what)
    need(p["name"] == k["NAME"] and p["symbol"] == k["SYMBOL"], "name / symbol are the canary's")
    need(lo(p["tokenSalt"]) == canary_salt("token", quote) and lo(p["partsSalt"]) == canary_salt("parts", quote),
         "tokenSalt / partsSalt are the canary salts of this quote")
    need((p["buyTaxBps"], p["sellTaxBps"]) == (k["BUY_TAX"], k["SELL_TAX"]) and list(p["alloc"]) == k["ALLOC"],
         "taxes and alloc are the canary's")
    need(lo(p["quote"]) == quote, "the quote is this canary's")
    pay = p["payout"]
    need(pay["mode"] == 0 and lo(pay["wallet"]) == safe and pay["split"] == [] and int(pay["provider"], 16) == 0
         and pay["subject"] == 0, "payout is WALLET = the Safe, nothing else")
    need(p["snipeList"] == [], "no snipe list")
    need(p["maxLaunchFee"] == 0, "maxLaunchFee 0")
    th, seed = ret(rpc, portal, "previewTerms(address,uint16,uint16,uint16[4])", ["bytes32", "uint256"],
                   [quote, k["BUY_TAX"], k["SELL_TAX"], k["ALLOC"]], ["address", "uint16", "uint16",
                                                                       ("array", ("elem", "uint16"), 4)])[:2]
    need(lo(p["expectedTermsHash"]) == lo(th), "expectedTermsHash is Portal.previewTerms' hash")
    seed_cap = seed * LIVE_BOUND_NUM // LIVE_BOUND_DEN
    need(0 < p["maxSeedQuote"] <= seed_cap, f"maxSeedQuote in (0, {seed_cap}] (1.10 x the live seed {seed}; AF-16)")
    if live is not None:
        live.update(canary=name, liveSeed=seed, maxSeedQuote=p["maxSeedQuote"], maxSeedQuoteCap=seed_cap)
    dl = k["DEV_LOCK_BPS"], k["DEV_LOCK_FIRST_UNLOCK_AFTER"], k["DEV_LOCK_INTERVAL"], k["DEV_LOCK_COUNT"]
    got = tuple(p["devLock"][f] for f in ("lockBps", "firstUnlockAfter", "interval", "count"))
    if lock:
        live_buy = buy_raw(rpc, predicted, quote)
        cap = live_buy * LIVE_BOUND_NUM // LIVE_BOUND_DEN
        need(0 < p["openingBuyQuote"] <= cap,
             f"the opening buy in (0, {cap}] (1.10 x ${CANARY_BUY_USD} at the live price, {live_buy}; AF-16)")
        if live is not None:
            live.update(liveOpeningBuy=live_buy, openingBuyQuote=p["openingBuyQuote"], openingBuyCap=cap)
        need(lo(p["openingBuyRecipient"]) == safe, "the opening-buy recipient is the Safe")
        need(p["minTokensOut"] > 0, "minTokensOut > 0 (DEPLOY-11)")
        need(got == dl, "the dev lock is the canary's terms")
    else:
        need(p["openingBuyQuote"] == 0 and lo(p["openingBuyRecipient"]) == ZERO and p["minTokensOut"] == 0,
             "no opening buy (only the dev-lock canary has one)")
        need(got == (0, 0, 0, 0), "no dev lock")
    now = int(rpc.call("eth_getBlockByNumber", ["latest", False], cache=False)["timestamp"], 16)
    need(now < p["deadline"] <= now + CANARY_DEADLINE_MAX, f"the deadline in (now {now}, now + 7 days]")
    ih = ret(rpc, portal, "hookInitCodeHash(address,bytes32,address,uint16,uint16)", ["bytes32"],
             [safe, canary_salt("parts", quote), quote, k["BUY_TAX"], k["SELL_TAX"]],
             ["address", "bytes32", "address", "uint16", "uint16"])[0]
    salt = int(p["hookSalt"], 16)
    need(salt < 1 << 32 and first_hook_salt(predicted["line"]["HookFactory"], ih, salt) == salt,
         "hookSalt is the first salt mined for this launch's hook")
    if bad:
        raise Refused(f"canary {name}: launch arguments outside their allowed set: {'; '.join(bad)} (RA-T-2)")
    seq = []
    if is_basket(rpc, predicted, quote):
        for c, a in zip(constituents(rpc, quote), amounts_for(rpc, quote, p["maxSeedQuote"])):
            seq.append((c, calldata(sigs, "approve(address,uint256)", [quote, a])))
        seq.append((quote, calldata(sigs, "mint(uint256,address)", [p["maxSeedQuote"], safe])))
    seq += [(quote, calldata(sigs, "approve(address,uint256)", [portal, p["maxSeedQuote"] + p["openingBuyQuote"]])),
            (lc, calldata(sigs, "unpause()", [])), (portal, launches[0][1]["data"]), (lc, calldata(sigs, "pause()", [])),
            (quote, calldata(sigs, "approve(address,uint256)", [portal, 0]))]
    same_calls(batch, seq, f"canary {name}")


def check_fund(batch, cfg, predicted, sigs, rpc):
    trader = lo(cfg["addresses"]["canaryTrader"] or "")
    if not re.fullmatch(r"0x[0-9a-f]{40}", trader):
        raise Refused("addresses.canaryTrader is null: the fund bundle has no recipient")
    need, order, unbounded = {}, [], set()
    for name, q in canary_quotes(cfg, predicted, rpc, include_dropped=True):  # run A12: the fund batch predates a drop
        try:
            per = buy_raw(rpc, predicted, q)
        except Refused:
            if name not in _MANIFEST["dropped"]:
                raise
            # Run A21 (T1; Andrew's round 7: "today both refuse after a drop"): a dropped canary's quote that no longer
            # prices (the reason it was dropped) cannot bound its share live. The signed fund batch stands as built:
            # its tokens keep their order and recipient, and its share is bounded only by the file being the one the
            # build wrote (the manifest's fund.sha256, the file the anchors were made for).
            want = (_MANIFEST["man"].get("fund") or {}).get("sha256")
            if not want or want != _MANIFEST.get("current_sha"):
                raise Refused(f"canary fund: the dropped canary {name}'s quote has no live price, and this fund batch is "
                              "not the one the build wrote (the manifest's fund.sha256): its share cannot be bounded "
                              "(run A21, T1)") from None
            for t in ([q] if not is_basket(rpc, predicted, q) else constituents(rpc, q)):
                if t not in need:
                    order.append(t)
                    need[t] = 0
                unbounded.add(t)
            continue
        parts = [(q, per)] if not is_basket(rpc, predicted, q) else \
            list(zip(constituents(rpc, q), amounts_for(rpc, q, per)))
        for t, a in parts:
            if t not in need:
                order.append(t)
                need[t] = 0
            need[t] += with_tol(k_buys() * a)
    txs = batch["transactions"]
    if [lo(t["to"]) for t in txs] != order:
        raise Refused(f"canary fund: the tokens are not the canary buys' tokens in order {order} (RA-T-2)")
    for i, t in enumerate(txs):
        sig, args = decode_call(t["data"], abi_index_cached())
        to, amount = (list(args.values()) + [None, None])[:2]  # positional: ERC-20 argument names vary by build
        if sig != "transfer(address,uint256)" or lo(to) != trader:
            raise Refused(f"canary fund: transactions[{i}] is not transfer(addresses.canaryTrader, amount) (RA-T-2)")
        cap = need[order[i]] * 3 // 2
        if order[i] in unbounded and amount > 0:  # run A21 (T1): a dropped, unpriceable share; the file is the built one
            print(f"canary fund: transactions[{i}] sends {amount} of {order[i]}: not bounded live (a dropped canary's "
                  "quote has no price); the batch is byte-identical to the build's (manifest fund.sha256)")
        elif not 0 < amount <= cap:
            raise Refused(f"canary fund: transactions[{i}] sends {amount}, outside (0, {cap}] (1.5 x the canary "
                          "buys at the live price; RA-T-2)")
        if lo(t["data"]) != lo(calldata(sigs, "transfer(address,uint256)", [trader, amount])):
            raise Refused(f"canary fund: transactions[{i}] is not canonical (RA-T-2)")


_IDX = {}


def abi_index_cached():
    if "idx" not in _IDX:
        _IDX["idx"] = abi_index()
    return _IDX["idx"]


def k_buys():
    return canary_constants()["CANARY_BUYS"]


def check_arguments(batch, cfg, predicted, idx, rpc=None, live=None):
    """Re-audit RA-T-2: every call's arguments are derived or inside their allowed set (see above). Returns the kind.
    AF-16: a canary's live values (the seed, the opening buy at the live price, each bound) go into `live`."""
    kind, name = batch_kind(batch)
    sigs = sig_index(idx)
    _IDX["idx"] = idx
    if kind == "configure":
        same_calls(batch, expected_configure(cfg, predicted, sigs), "configure")
    elif kind == "baskets":
        same_calls(batch, expected_baskets(cfg, predicted, sigs), "baskets")
    elif kind in ("pricepools", "pricepools-admit"):  # run A12: offline, from the config the signer names
        same_calls(batch, expected_pricepools(cfg, predicted, sigs, name, kind == "pricepools-admit", rpc),
                   f"price pools {name}")
        if rpc is not None:  # run A18: on chain, every pool's venue is approved with its kind
            bad = venue_approval_problems(rpc, predicted, quote_block(cfg, name)["pricePools"])
            if bad:
                raise Refused(f"price pools {name}: " + "; ".join(bad))
            import addon_batch  # noqa: E402  (it imports this module)
            bad = addon_batch.route_chain_problems(rpc, cfg, name)  # run D3 (T4): only a route onto the add-on
            if bad:
                raise Refused(f"price pools {name}: " + "; ".join(bad))
    elif kind in ("venue-approve", "venue-withdraw"):  # run A18: the known list; a withdrawal reads the live routes
        import arc_constants  # noqa: E402
        import venues  # noqa: E402
        try:
            v = arc_constants.known_venue_by_key(name, cfg)  # run D3: an add-on key is per kind of config
        except KeyError:
            raise Refused(f"price venue {name!r} is not a known venue key (arc_constants KNOWN_VENUES)") from None
        action = kind.split("-", 1)[1]
        v = venues.check(cfg, predicted, v["factory"], action, rpc)  # approve: POST-DEPLOY only; withdraw: rpc, no route
        same_calls(batch, [venues.expected_call(predicted, sigs, v, action)], f"price venue {action} {name}")
        if action == venues.APPROVE and rpc is not None:  # the signer's verify: the venue's pins read live
            _, bad = venues.evidence(rpc, v, cfg, predicted)
            if bad:
                raise Refused(f"price venue approve {name}: the venue on chain is not the pinned one: " + "; ".join(bad))
    elif kind.startswith("addon-"):  # run D3 (T3): from the config the batch names, every rule of its op
        import addon_batch  # noqa: E402  (it imports this module)
        addon_batch.check_batch(batch, cfg, predicted, sigs, kind.split("-", 1)[1], name, rpc)
    elif kind == "rejection":  # run A21 (T1): its nonce is bound by manifest_nonce; nothing else to derive
        check_rejection(batch, cfg)
        if name not in _MANIFEST["dropped"]:
            raise Refused(f"rejection of canary {name}: the canary manifest does not list {name} as dropped")
        m = NAME_RE.match(batch["meta"]["name"])
        rows = [r for r in _MANIFEST["man"].get("rejections") or [] if r.get("name") == name]
        if not rows or rows[0]["safeTxNonce"] != int(m.group(8)):
            raise Refused(f"rejection of canary {name}: its name's nonce {m.group(8)} is not the manifest's rejection nonce")
    elif kind == "canary" and name in _MANIFEST["skipped"] | _MANIFEST["dropped"]:
        raise Refused(f"canary {name} is {'skipped' if name in _MANIFEST['skipped'] else 'dropped'} in the canary manifest "
                      f"({os.path.basename(_MANIFEST['path'] or '')}): its batch is not to be signed (run A12)")
    elif rpc is None:
        raise Refused(f"the {kind} bundle's arguments are read on chain (the escrows, the live seed and prices, the hook "
                      "init code): pass --rpc-url (RA-T-2)")
    elif kind == "claims":
        same_calls(batch, expected_claims(cfg, predicted, sigs, rpc), "claims")
    elif kind == "fund":
        check_fund(batch, cfg, predicted, sigs, rpc)
    else:
        check_canary(batch, cfg, predicted, sigs, idx, rpc, name, canary_constants(), live)
    return kind


def make_rpc(url, rehearsal=False):
    """Re-audit RA-T-3: ARC_RPC_URL or an official Arc endpoint; a loopback node only for a rehearsal config."""
    return Rpc(endpoints=[require_allowed(url, "--rpc-url", rehearsal)], rehearsal=rehearsal)


def check_batch(batch, cfg, idx, labels, multisend):
    """The offline checks (2-4) and the decoded calls. Returns (lines, the Safe transaction)."""
    safe, chain = cfg["addresses"]["safe"], int(cfg["chainId"])
    if str(batch.get("chainId")) != str(chain):
        raise Refused(f"the batch is for chain {batch.get('chainId')!r}, the config's is {chain}")
    made_for = (batch.get("meta") or {}).get("createdFromSafeAddress")
    if lo(made_for) != lo(safe):
        raise Refused(f"the batch was made for Safe {made_for!r}, the config's is {safe}")
    if is_rejection(batch):  # run A21 (T1): a Safe rejection, the one transaction that targets the Safe
        check_rejection(batch, cfg)
        return [f"    1. the Safe {safe} (no call: a rejection, value 0, empty data)"], safe_tx(batch, None)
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


def check_predicted_binding(batch, predicted_path, rehearsal=False):
    """AF-93 (P9 audit final changes; DR-D-24, PRE_HANDOFF_DELTA_2026-10-06 §3 Low 5): a bundle names the sha256 of the
    predicted file it was built from (`meta.portal9PredictedSha256`, written by tools/portal9-deploy bundle), and it
    must be the predicted file this run reads. A rehearsal bundle written before AF-93 has none: a note, not a
    refusal. Returns the note or None."""
    want = (batch.get("meta") or {}).get("portal9PredictedSha256")
    if want is None:
        if rehearsal:
            return "note: a rehearsal bundle with no meta.portal9PredictedSha256 (written before AF-93)"
        raise Refused("the bundle names no predicted file (meta.portal9PredictedSha256): rebuild it with "
                      "tools/portal9-deploy bundle (AF-93)")
    if not os.path.exists(predicted_path):
        raise Refused(f"the bundle was built from a predicted file, and {predicted_path} does not exist (AF-93)")
    got = file_sha256(predicted_path)
    if str(want).lower().removeprefix("0x") != got:
        raise Refused(f"the bundle was built from another predicted file (its sha256 {want}, this one's {got}): "
                      "rebuild the bundle from the predicted file the deploy uses (AF-93)")
    return None


def config_identity(cfg, path):
    """Run A21 (T2; Andrew's round 7): every argument is taken from --config, so its quotes must be the committed deploy
    config's (each address and its decimals; arc_constants.quote_identity_problems), and since round 8 (T10) each
    quote's minCrankRaw, windows and floors within their bands (arc_constants.economic_pin_problems). Returns the --config file's
    sha256, recorded in each anchor row (`configSha256`) and checked again at every signer's `verify`."""
    import arc_constants  # noqa: E402
    bad = arc_constants.quote_identity_problems(cfg)
    if bad:
        raise Refused(f"--config {os.path.basename(path)}: its quotes are not the committed deploy config's "
                      f"({os.path.relpath(arc_constants.committed_config_path(cfg), REPO)}; run A21, T2): " + "; ".join(bad))
    bad = arc_constants.economic_pin_problems(cfg, out=sys.stdout)  # round 8 (T10): the values too, within their bands
    if bad:
        raise Refused(f"--config {os.path.basename(path)}: its values are not within their bands of the committed deploy "
                      "config's (round 8, T10; AF-91's bands): " + "; ".join(bad))
    return file_sha256(path)


def manifest_identity_problems(man, cfg, required=False):
    """Round 8 (T11): the canary manifest in use is this deploy's: its chainId and Safe are the config's (as
    tools/portal9-deploy load_manifest requires since run A13). `required` (an add-on batch): both must be present."""
    bad = []
    for k, want in (("chainId", cfg.get("chainId")), ("safe", (cfg.get("addresses") or {}).get("safe"))):
        if k not in (man or {}):
            if required:
                bad.append(f"the canary manifest names no {k}")
            continue
        if str(man[k]).lower() != str(want).lower():
            bad.append(f"the canary manifest is for {k} {man[k]}, the config's is {want}")
    return bad


def manifest_sha256():
    """Round 8 (T11): the sha256 of the canary manifest in use, or None. anchors records it in each row and verify
    requires the same file, as for the config (run A21, T2)."""
    return file_sha256(_MANIFEST["path"]) if _MANIFEST["path"] else None


def check_addon_gates(batch, cfg, nonce, predicted, rpc=None):
    """Run D3 (T3): a batch that reaches the add-on names its predicted file (AF-93's rule) and runs after 12.11b.
    Round 8 (T11): and that predicted file is recomputed here from the add-on's build (each salt, init code hash and
    CREATE2 address; before round 8 only its sha256 was compared), and the canary manifest that decides "after 12.11b"
    is this deploy's (chain and Safe; its sha256 is in the anchor row)."""
    import addon_batch  # noqa: E402  (it imports this module)
    kind, name = batch_kind(batch)
    if not addon_batch.uses_addon(kind, name, cfg):
        return
    why = addon_batch.addon_predicted_binding_problem(batch, cfg)
    if why:
        raise Refused(f"{batch['meta']['name']}: {why}")
    bad = addon_batch.ac.addon_predicted_problems(cfg)  # round 8 (T11)
    if bad:
        raise Refused(f"{batch['meta']['name']}: the add-on's predicted file is not this build's (recomputed; round 8, "
                      "T11): " + "; ".join(bad))
    if _MANIFEST["path"]:
        bad = manifest_identity_problems(_MANIFEST["man"], cfg, required=True)
        if bad:
            raise Refused(f"{batch['meta']['name']}: " + "; ".join(bad) + " (round 8, T11)")
    why = addon_batch.after_12_11b_problem(_MANIFEST["man"] if _MANIFEST["path"] else None, nonce, rpc, predicted,
                                           cfg["addresses"]["safe"], _MANIFEST["path"])
    if why:
        raise Refused(f"{batch['meta']['name']}: {why}")


def check_batch_config(batch, sha, cfg=None):
    """Run A21 (T2): a price-pools batch names the sha256 of the config it was built from (`meta.portal9ConfigSha256`,
    price_pools.py bundle), and the signer's --config must be that file. Run D3: so does every batch reaching the add-on."""
    kind, name = batch_kind(batch)
    if kind not in ("pricepools", "pricepools-admit"):
        if kind.startswith(("addon-", "venue-")):
            import addon_batch  # noqa: E402  (it imports this module)
            if not addon_batch.uses_addon(kind, name, cfg):
                return
        else:
            return
    want = (batch.get("meta") or {}).get("portal9ConfigSha256")
    if want is None:
        raise Refused(f"the {'price-pools' if kind.startswith('pricepools') else kind} batch names no config "
                      "(meta.portal9ConfigSha256): rebuild it with its tool (run A21, T2)")
    if str(want).lower() != sha:
        raise Refused(f"the {'price-pools' if kind.startswith('pricepools') else kind} batch was built from another config (its sha256 {want}, --config's {sha}): every "
                      "argument is re-derived from the config the batch was built from (run A21, T2)")


def anchors(a):
    cfg = load(a.config)
    cfg_sha = config_identity(cfg, a.config)  # run A21 (T2)
    bad = manifest_identity_problems(_MANIFEST["man"], cfg) if _MANIFEST["path"] else []  # round 8 (T11)
    if bad:
        raise Refused("; ".join(bad) + " (round 8, T11)")
    expected_signers(cfg)
    if not cfg.get("addresses", {}).get("safe"):
        raise Refused("addresses.safe is null")
    predicted = load(a.predicted) if os.path.exists(a.predicted) else {}
    idx, labels, ms = abi_index(), names(cfg, predicted), a.multisend
    rpc = make_rpc(a.rpc_url, is_rehearsal(cfg)) if a.rpc_url else None
    check_multisend(ms, rpc)
    rows = []
    for i, path in enumerate(a.bundle):
        b = load(path)
        note = check_predicted_binding(b, a.predicted, is_rehearsal(cfg))  # AF-93
        if note:
            print(f"{os.path.basename(path)}: {note}")
        check_targets(b, cfg, predicted, rpc)
        _, tx = check_batch(b, cfg, index_for(b, idx), labels, ms)
        n = a.nonce + i
        require_manifest_nonce(path, b, n)  # run A21 (T1): superseded refused; a planned batch at its own nonce only
        check_batch_config(b, cfg_sha, cfg)  # run A21 (T2)
        check_addon_gates(b, cfg, n, predicted, rpc)  # run D3 (T3)
        live = {}
        check_arguments(b, cfg, predicted, index_for(b, idx), rpc, live)  # RA-T-2: every argument derived or bounded
        row = {"bundle": os.path.basename(path), "bundleSha256": file_sha256(path), "nonce": n,
               "to": tx["to"], "operation": tx["operation"],
               "dataKeccak": "0x" + keccak256(bytes.fromhex(tx["data"][2:])).hex(),
               "safeTxHash": safe_tx_hash(tx, n, cfg["addresses"]["safe"], int(cfg["chainId"])),
               "configSha256": cfg_sha,  # run A21 (T2): the config every argument was re-derived from
               "canaryManifestSha256": manifest_sha256()}  # round 8 (T11): the manifest the nonce plan came from
        if live:  # AF-16: the live values the bounds were taken from, for the signers to compare out of band
            row["liveValues"] = live
        rows.append(row)
    sheet = {"_comment": "Tooling D1 DEPLOY-1..4: the expected SafeTx hash of each batch. Generated by "
                         "tools/deploy-config/verify_batch.py anchors; distributed to every signer OUT OF BAND "
                         "(runbook §3.1). Sign only when the hardware wallet shows exactly this hash.",
             "chainId": int(cfg["chainId"]), "safe": cfg["addresses"]["safe"], "anchors": rows}
    with open(a.out, "w") as f:
        json.dump(sheet, f, indent=2)
        f.write("\n")
    for r in rows:
        print(f"nonce {r['nonce']:>3}  {r['safeTxHash']}  {r['bundle']}")
        if r.get("liveValues"):
            print("           live values (AF-16; compare out of band): "
                  + ", ".join(f"{k} {v}" for k, v in r["liveValues"].items()))
    return 0


def verify(a):
    cfg = load(a.config)
    cfg_sha = config_identity(cfg, a.config)  # run A21 (T2)
    bad = manifest_identity_problems(_MANIFEST["man"], cfg) if _MANIFEST["path"] else []  # round 8 (T11)
    if bad:
        raise Refused("; ".join(bad) + " (round 8, T11)")
    owners, threshold = expected_signers(cfg)
    if not cfg.get("addresses", {}).get("safe"):
        raise Refused("addresses.safe is null")
    safe, chain = cfg["addresses"]["safe"], int(cfg["chainId"])
    if not a.rpc_url:  # R2-T-7 (decision): no verification without the chain
        raise Refused("verify needs --rpc-url: the owners, threshold, nonce, the targets' code and the MultiSend's code "
                      "are read on chain, or nothing counts as verified (R2-T-7)")
    rpc = make_rpc(a.rpc_url, is_rehearsal(cfg))
    n = check_chain(rpc, cfg, a.nonce, owners, threshold)  # the chain first: every later read is from it
    batch = load(a.bundle[0])
    require_manifest_nonce(a.bundle[0], batch, a.nonce)  # run A21 (T1): superseded refused; planned at its nonce only
    check_batch_config(batch, cfg_sha, cfg)  # run A21 (T2)
    note = check_predicted_binding(batch, a.predicted, is_rehearsal(cfg))  # AF-93
    if note:
        print(f"{os.path.basename(a.bundle[0])}: {note}")
    predicted = load(a.predicted) if os.path.exists(a.predicted) else {}
    idx, labels = index_for(batch, abi_index()), names(cfg, predicted)
    check_addon_gates(batch, cfg, a.nonce, predicted, rpc)  # run D3 (T3)
    check_multisend(a.multisend, rpc)
    check_targets(batch, cfg, predicted, rpc)
    lines, tx = check_batch(batch, cfg, idx, labels, a.multisend)
    live = {}
    kind = check_arguments(batch, cfg, predicted, idx, rpc, live)  # RA-T-2
    import addon_batch  # noqa: E402  (it imports this module)
    if (addon_batch.uses_addon(kind, batch_kind(batch)[1], cfg) and n == a.nonce  # run D3 (T3): the Safe's next transaction
            and (len(batch["transactions"]) == 1  # (an admission's setPricePools needs its admitQuote: post-check)
                 or kind in ("addon-" + o for o in addon_batch.COMPOSITE_OPS))):  # round 8 (C3): each call alone succeeds
        addon_batch.simulate(rpc, cfg, batch)
        print("simulated from the Safe at latest: the batch does not revert (nothing sent)")
    if live:  # AF-16: the same live values the anchor sheet printed
        print("live values (AF-16; compare with the anchor sheet out of band): "
              + ", ".join(f"{k} {v}" for k, v in live.items()))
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
    if rows[0].get("configSha256") not in (None, cfg_sha):  # run A21 (T2); a sheet from before run A21 has none
        raise Refused(f"the anchor sheet's row was made from another config (sha256 {rows[0]['configSha256']}, --config's "
                      f"{cfg_sha}) (run A21, T2)")
    if "canaryManifestSha256" in rows[0] and rows[0]["canaryManifestSha256"] != manifest_sha256():  # round 8 (T11)
        raise Refused(f"the anchor sheet's row was made with another canary manifest (sha256 "
                      f"{rows[0]['canaryManifestSha256']}, in use now {manifest_sha256()}) (round 8, T11)")
    print(f"anchor sheet: matches ({h}); --config sha256 {cfg_sha} (run A21, T2: its quotes the committed config's)")
    print(f"chain: owners and threshold ({threshold} of {len(owners)}) are the config's; nonce() {n} <= {a.nonce}; "
          "every target known and with code, every value 0, the MultiSend canonical (R2-T-7); every argument of the "
          f"{kind} bundle re-derived or inside its allowed set (RA-T-2)")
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
        p.add_argument("--canary-manifest", help="run A12: the canary manifest (default: the one beside --config, "
                                                 "portal9-canary-manifest<variant>.json, when it exists)")
        p.add_argument("--multisend", default=None, help=argparse.SUPPRESS)
        p.add_argument("--rpc-url", type=rpc_mod.rpc_arg,  # AF-13: `arc`, never a URL
                       help="verify: required (R2-T-7); anchors: needed for a basket or escrow target")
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
        use_manifest(a.canary_manifest or manifest_for(a.config))  # run A12
        if _MANIFEST["path"]:
            print(f"canary manifest: {os.path.basename(_MANIFEST['path'])} (skipped {sorted(_MANIFEST['skipped'])}, "
                  f"dropped {sorted(_MANIFEST['dropped'])})")
        return a.f(a)
    except (Refused, RpcError, OSError, ValueError, KeyError, TypeError) as e:
        print(f"Portal9 verify-batch REFUSED: {e}")
        return 1


if __name__ == "__main__":
    sys.exit(main())
