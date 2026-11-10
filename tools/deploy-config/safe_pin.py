#!/usr/bin/env python3
"""Round 10 (owner ruling 2026-11-09): the config's `safePin`, Portal 9's owner Safe used AS IT IS. READ-ONLY; Python 3
standard library only.

The deploy tools were written for a FRESH v1.4.1 Safe: nonce() 0 before bundle 1 (gate check 14: nothing executed since
the verified creation), no module, and no operational key (buybackWallet, the ARGUS dev wallet, included) as an owner
(runbook §5.1, IA-R3c, PH-6). The owner ruled on 2026-11-09 that the owner Safe is the existing 2-of-3 ops Safe
arc_constants.PINNED_OPS_SAFE, as it is: it has executed transactions, may have modules, and buybackWallet is one of its
owners. `safePin` (top level of the deploy config, outside AUDITED_PATHS) records exactly what was reviewed, and the
tools honour it only while every pinned fact matches the chain:

  safe                  the Safe: a pin applies only when this is addresses.safe, and then it must be
                        arc_constants.PINNED_OPS_SAFE (compiled in, also generated into Portal9ArcConstants.sol): no
                        other Safe can be pinned. A pin naming another Safe than addresses.safe is INERT: the config's
                        Safe gets every fresh-Safe check, so nothing below reaches another Safe
  singleton, version    slot 0 and VERSION(): a canonical v1.4.1 singleton (measure.py SAFE_SINGLETONS)
  owners, threshold     getOwners() as a set (same count) and getThreshold(), exactly; and equal to addresses.safeOwners
                        / addresses.safeThreshold
  fallbackHandler       FallbackManager's slot, exactly (zero or the canonical v1.4.1 CompatibilityFallbackHandler)
  modules,              getModulesPaginated(SENTINEL, n + 1) answers exactly these, in list order, then the sentinel,
  moduleCodeHashes      and each one's EXTCODEHASH is its pinned hash. EMPTY is valid: then the no-module check runs as
                        for a fresh Safe
  moduleKeyGetters,     OPTIONAL, the three together, one entry per module: a key that must be off. A module's getter
  moduleDeniedKeys,     (a no-argument view answering an address, e.g. "signer()") must not answer its denied key (a
  moduleOffGetters      leaked key), unless its off getter (a no-argument bool view, e.g. "paused()"; "" for none)
                        answers true. A code hash pins the code, not the key in its storage. An entry with getter ""
                        (denied key zero, off getter "") checks nothing for that module, as do the three keys absent:
                        a kept module whose key the owner accepts (owner ruling 2026-11-10 for 0xf5A0)
  expectedLiveNonce     the Safe's nonce() when the history was reviewed: transactions 0 .. expectedLiveNonce - 1 were
                        reviewed, and the next one, Safe tx nonce expectedLiveNonce, is bundle 1. It is the deploy's
                        nonce BASE: the deploy's Safe transaction k (k = 0..14: bundle 1, bundle 2, setSignerSet, the
                        seven canaries, the fund, the claims, the unpause, 12.11a, 12.11b) signs at Safe tx nonce
                        base + k, and before bundle 1 the live nonce() must EQUAL the base (above it: a transaction
                        nobody reviewed)
  reviewedThroughBlock  module executions do not move nonce(): before bundle 1, the Safe's only logs after this block
                        may be SafeReceived (value sent to it) and a PINNED module's executions: in one transaction,
                        SafeModuleTransaction and ExecutionFromModuleSuccess / Failure naming a pinned module, and
                        SignMsg only beside such an execution (the attest module's SignMessageLib delegatecall), and
                        only while the Safe's signedMessages(hash) reads 0 at the head (no standing signed message;
                        a revert or a malformed answer refuses).
                        Anything else (an owner transaction, an approveHash, an unpinned module, an owner, threshold,
                        module, guard, handler or singleton change, a SignMsg without a pinned module's execution, any
                        other log delegatecalled code wrote) is refused. The scan reads bounded ranges and fails closed
                        on any error or malformed answer. After bundle 1 the deploy's own transactions emit logs, so
                        from there the exact nonce and the module set carry it (the scan does not run)

Unchanged for the pinned Safe: the guard and the module guard empty, the proxy's own code, the singleton's and the
handler's code hashes, v1.4.1 only, the creation transaction (safe_creation.py), and every other operational key
(deployer, pauser, keeper, canary trader, hotKeys, the cold signer, the identity signers) never an owner. The ONE role
exemption: buybackWallet may be an owner, and only when it is one of the pin's owners. With no `safePin` every tool
decides exactly as before (nonce base 0, no module, no buybackWallet owner).
"""
import re
import sys
import os

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from rpc import RpcError, keccak256, selector, topic  # noqa: E402
import arc_constants  # noqa: E402
import measure  # noqa: E402

PIN_KEY = "safePin"
PINNED_OPS_SAFE = arc_constants.PINNED_OPS_SAFE
PIN_VERSION = "1.4.1"  # safe_creation.DEPLOY_SAFE_VERSION (round 8 T2; test_safe_pin holds the two equal)
REQUIRED = ("safe", "singleton", "version", "owners", "threshold", "fallbackHandler", "modules", "moduleCodeHashes",
            "expectedLiveNonce", "reviewedThroughBlock")
KEY_CHECKS = ("moduleKeyGetters", "moduleDeniedKeys", "moduleOffGetters")  # optional, the three together
TEXT = ("_comment", "ruling")
ZERO = "0x" + "00" * 20
SENTINEL = "0x" + "00" * 19 + "01"
EMPTY_CODE_HASH = "0x" + keccak256(b"").hex()
GETTER = re.compile(r"[A-Za-z_][A-Za-z0-9_]*\(\)")
# The slots the forge gate reads (Portal9DeployBase.sol SAFE_GUARD_SLOT / SAFE_MODULE_GUARD_SLOT /
# SAFE_FALLBACK_HANDLER_SLOT; safe-smart-account GuardManager, ModuleManager v1.5.0, FallbackManager).
GUARD_SLOT = "0x4a204f620c8c5ccdca3fd54d003badd85ba500436a431f0cbda4f558c93c34c8"
MODULE_GUARD_SLOT = "0xb104e0b93118902c651344349b610029d694cfdec91c589c91ebafbcd0289947"
HANDLER_SLOT = "0x6c9a6c4a39284e37ed1cf53d337577d14212a4870fb976a4366c693b939918d5"
# reviewedThroughBlock: what the Safe may emit after it, before bundle 1 (safe-smart-account v1.4.1 Safe / SafeL2 /
# ModuleManager; SignMessageLib v1.4.1). SafeReceived always; the rest only as a pinned module's execution (`log_problem`).
T_SAFE_RECEIVED = topic("SafeReceived(address,uint256)")
T_MODULE_OK = topic("ExecutionFromModuleSuccess(address)")  # topics[1] = the module
T_MODULE_FAIL = topic("ExecutionFromModuleFailure(address)")  # topics[1] = the module
T_MODULE_TX = topic("SafeModuleTransaction(address,address,uint256,bytes,uint8)")  # SafeL2; data word 0 = the module
T_SIGN_MSG = topic("SignMsg(bytes32)")  # SignMessageLib.signMessage, delegatecalled into the Safe
ALLOWED_LOGS = {T_SAFE_RECEIVED: "SafeReceived"}
KNOWN_LOGS = {
    topic("ExecutionSuccess(bytes32,uint256)"): "ExecutionSuccess (an owner transaction)",
    topic("ExecutionFailure(bytes32,uint256)"): "ExecutionFailure (an owner transaction)",
    topic("SafeMultiSigTransaction(address,uint256,bytes,uint8,uint256,uint256,uint256,address,address,bytes,bytes)"):
        "SafeMultiSigTransaction (an owner transaction)",
    topic("ApproveHash(bytes32,address)"): "ApproveHash",
    topic("ExecutionFromModuleSuccess(address)"): "ExecutionFromModuleSuccess (a module executed)",
    topic("ExecutionFromModuleFailure(address)"): "ExecutionFromModuleFailure (a module executed)",
    topic("SafeModuleTransaction(address,address,uint256,bytes,uint8)"): "SafeModuleTransaction (a module executed)",
    topic("AddedOwner(address)"): "AddedOwner",
    topic("RemovedOwner(address)"): "RemovedOwner",
    topic("ChangedThreshold(uint256)"): "ChangedThreshold",
    topic("EnabledModule(address)"): "EnabledModule",
    topic("DisabledModule(address)"): "DisabledModule",
    topic("ChangedGuard(address)"): "ChangedGuard",
    topic("ChangedModuleGuard(address)"): "ChangedModuleGuard",
    topic("ChangedFallbackHandler(address)"): "ChangedFallbackHandler",
    topic("ChangedMasterCopy(address)"): "ChangedMasterCopy",
    topic("SignMsg(bytes32)"): "SignMsg",
}
LOG_CHUNK = 2_000  # blocks per eth_getLogs request (rpc.py DEFAULT_LOG_RANGE, the official host's cap)


def is_address(v):
    return isinstance(v, str) and re.fullmatch(r"0x[0-9a-fA-F]{40}", v) is not None


def _is_hash(v):
    return isinstance(v, str) and re.fullmatch(r"0x[0-9a-fA-F]{64}", v) is not None


def _uint(v):
    return type(v) is int and v >= 0


def present(cfg):
    """True when the config carries a `safePin` key at all (valid or not)."""
    return isinstance(cfg, dict) and PIN_KEY in cfg


def applies(cfg):
    """A pin applies to the Safe it names only: `safePin.safe` is `addresses.safe`. A pin of any other Safe is INERT
    (the config's Safe gets every fresh-Safe check, as the forge gate's `_pinApplies` does), so a stale pin can only
    refuse more, never exempt anything."""
    if not present(cfg) or not isinstance(cfg[PIN_KEY], dict):
        return False
    s, a = cfg[PIN_KEY].get("safe"), (cfg.get("addresses") or {}).get("safe")
    return is_address(s) and is_address(a) and s.lower() == a.lower()


def problems(cfg):
    """Offline: every reason the config's `safePin` cannot be honoured; [] when there is no pin (a fresh Safe) and when
    the pin is inert (it names another Safe than addresses.safe: `applies`)."""
    if not present(cfg):
        return []
    pin = cfg[PIN_KEY]
    if not isinstance(pin, dict):
        return [f"{PIN_KEY} is not an object (round 10, the owner ruling's pinned Safe; safe_pin.py)"]
    if not is_address(pin.get("safe")):
        return [f"{PIN_KEY}.safe {pin.get('safe')!r} is not a 20-byte hex address"]
    if not applies(cfg):
        return []
    p = []
    add = p.append
    extra = sorted(set(pin) - set(REQUIRED) - set(KEY_CHECKS) - set(TEXT))
    missing = [k for k in REQUIRED if k not in pin]
    if extra:
        add(f"{PIN_KEY} has unknown keys {extra} (round 10: only {list(REQUIRED)} and {list(TEXT)})")
    if missing:
        add(f"{PIN_KEY} lacks {missing} (round 10: every pinned fact is stated)")
    a = cfg.get("addresses") if isinstance(cfg.get("addresses"), dict) else {}
    safe = pin["safe"]
    if safe.lower() != PINNED_OPS_SAFE.lower():
        add(f"{PIN_KEY}.safe {safe} (addresses.safe) is not the owner-ruled Safe {PINNED_OPS_SAFE} "
            "(arc_constants.PINNED_OPS_SAFE, compiled in): no other Safe can be pinned (round 10)")
    if pin.get("version") != PIN_VERSION:
        add(f"{PIN_KEY}.version is {pin.get('version')!r}, not {PIN_VERSION} (round 8 T2: the deploy takes v1.4.1 only)")
    canon = {addr.lower(): ver for _, addr, ver, _ in measure.SAFE_SINGLETONS}
    sing = pin.get("singleton")
    if not is_address(sing) or canon.get(sing.lower()) != PIN_VERSION:
        add(f"{PIN_KEY}.singleton {sing!r} is not a canonical v{PIN_VERSION} singleton (measure.py SAFE_SINGLETONS)")
    owners, t = pin.get("owners"), pin.get("threshold")
    if not (isinstance(owners, list) and owners and all(is_address(o) for o in owners)
            and len({o.lower() for o in owners}) == len(owners)):
        add(f"{PIN_KEY}.owners {owners!r} is not a non-empty list of distinct addresses")
    elif not (type(t) is int and 2 <= t <= len(owners)):
        add(f"{PIN_KEY}.threshold {t!r} is not an integer in [2, {len(owners)}]")
    else:
        want, wt = a.get("safeOwners"), a.get("safeThreshold")
        if not (isinstance(want, list) and all(is_address(o) for o in want)
                and sorted(o.lower() for o in want) == sorted(o.lower() for o in owners) and wt == t):
            add(f"{PIN_KEY}.owners / threshold ({owners}, {t}) are not addresses.safeOwners / safeThreshold "
                f"({want!r}, {wt!r}) (round 10: the pin and the Safe the config names agree)")
    fh = pin.get("fallbackHandler")
    handlers = {addr.lower() for _, addr, ver, _ in measure.SAFE_FALLBACK_HANDLERS if ver == PIN_VERSION}
    if not is_address(fh) or (fh.lower() != ZERO and fh.lower() not in handlers):
        add(f"{PIN_KEY}.fallbackHandler {fh!r} is neither zero nor the canonical v{PIN_VERSION} "
            "CompatibilityFallbackHandler (measure.py SAFE_FALLBACK_HANDLERS)")
    mods, hashes = pin.get("modules"), pin.get("moduleCodeHashes")
    if not (isinstance(mods, list) and all(is_address(m) for m in mods)
            and len({m.lower() for m in mods}) == len(mods)
            and not any(m.lower() in (ZERO, SENTINEL) for m in mods)):
        add(f"{PIN_KEY}.modules {mods!r} is not a list of distinct addresses (none zero or the sentinel 0x1; [] is valid)")
    else:
        if not (isinstance(hashes, list) and len(hashes) == len(mods) and all(_is_hash(h) for h in hashes)
                and not any(h.lower() in ("0x" + "00" * 32, EMPTY_CODE_HASH) for h in hashes)):
            add(f"{PIN_KEY}.moduleCodeHashes {hashes!r} is not one 32-byte runtime code hash per module (none zero, "
                "none the empty code's)")
        present_keys = [k for k in KEY_CHECKS if k in pin]
        if present_keys and len(present_keys) != len(KEY_CHECKS):
            add(f"{PIN_KEY} has {present_keys} but not all of {list(KEY_CHECKS)} (the key checks go together, or none)")
        elif present_keys:
            kg, dk, og = (pin[k] for k in KEY_CHECKS)
            if not all(isinstance(x, list) and len(x) == len(mods) for x in (kg, dk, og)):
                add(f"{PIN_KEY}.{' / '.join(KEY_CHECKS)} are not one entry each per module")
            else:
                for i, (g, d, o) in enumerate(zip(kg, dk, og)):
                    if g == "":  # no key check for this module: denied key zero, off getter ""
                        if not (is_address(d) and d.lower() == ZERO and o == ""):
                            add(f"{PIN_KEY} module {i}: no key getter, so its denied key must be zero and its off "
                                f"getter \"\" ({d!r}, {o!r})")
                    elif not (isinstance(g, str) and GETTER.fullmatch(g) and is_address(d) and d.lower() != ZERO
                              and isinstance(o, str) and (o == "" or GETTER.fullmatch(o))):
                        add(f"{PIN_KEY} module {i}: key getter {g!r}, denied key {d!r}, off getter {o!r} are not a "
                            "no-argument getter, a non-zero address and a no-argument getter or \"\"")
    for k in ("expectedLiveNonce", "reviewedThroughBlock"):
        if k in pin and not _uint(pin[k]):
            add(f"{PIN_KEY}.{k} {pin[k]!r} is not a whole number")
    return p


def honoured(cfg):
    """True only for a pin that applies (`applies`) with no offline problem: the tools' pinned paths need this (and the
    live facts)."""
    return applies(cfg) and not problems(cfg)


def nonce_base(cfg):
    """The deploy's Safe nonce base: the pin's expectedLiveNonce when it is honoured, else 0 (a fresh Safe; also a pin
    with a problem, so the nonce checks keep expecting 0 and refuse a used Safe). Bundle 1 signs at this nonce."""
    return cfg[PIN_KEY]["expectedLiveNonce"] if honoured(cfg) else 0


def buyback_owner_exempt(cfg):
    """The one role exemption (offline half): buybackWallet may own the Safe only when the pin is honoured and lists it
    among its owners. The live half also needs `live_problems` empty."""
    if not honoured(cfg):
        return False
    bb = (cfg.get("addresses") or {}).get("buybackWallet")
    return is_address(bb) and bb.lower() in {o.lower() for o in cfg[PIN_KEY]["owners"]}


def _word_addr(raw, i):
    return "0x" + raw[32 * i + 12:32 * (i + 1)].hex()


def decode_modules(ret):
    """getModulesPaginated's (address[] array, address next), strictly (the canonical ABI encoding only)."""
    import safe_creation  # noqa: E402  (its strict decoder)
    raw = bytes.fromhex((ret or "0x")[2:])
    try:
        (mods, nxt) = safe_creation.decode(["address[]", "address"], raw)
    except ValueError as e:
        raise ValueError(f"getModulesPaginated answered a malformed result ({e})") from None
    return [m.lower() for m in mods], nxt.lower()


def _word(ret):
    """One ABI word as an int, or None when the answer is not exactly 32 bytes."""
    raw = bytes.fromhex((ret or "0x")[2:]) if isinstance(ret, str) and ret.startswith("0x") else b""
    return int.from_bytes(raw, "big") if len(raw) == 32 else None


def key_problem(module, getter, denied, off_getter, call_at):
    """A kept module's key: `getter` must answer an address other than `denied`, unless `off_getter` ("" for none)
    answers true. `call_at(to, data)` returns the eth_call's hex answer (or raises RpcError: a problem, fail closed).
    None when the key is off."""
    def read(sig):
        try:
            return _word(call_at(module, selector(sig)))
        except RpcError:
            return None
    w = read(getter)
    if w is not None and w >> 160 == 0 and w != int(denied, 16):
        return None
    if off_getter and read(off_getter) == 1:
        return None
    key = "no answer" if w is None else ("0x%040x" % w if w >> 160 == 0 else "not an address")
    off = f"; {off_getter} is not true" if off_getter else "; it has no off switch pinned"
    return (f"module {module}'s {getter} is {key}, the denied key {denied} or unreadable{off}: a kept module's leaked "
            "key must be off (round 10)")


def scan_logs(rpc, safe, frm, to, chunk=LOG_CHUNK):
    """Every log of `safe` in [frm, to], read in bounded ranges of `chunk` blocks. Raises ValueError on an answer that
    is not a list (a null included): the caller refuses, never skips."""
    out = []
    b = frm
    while b <= to:
        e = min(b + chunk - 1, to)
        got = rpc.call("eth_getLogs", [{"address": safe, "fromBlock": hex(b), "toBlock": hex(e)}], cache=False)
        if not isinstance(got, list):
            raise ValueError(f"eth_getLogs [{b:,}, {e:,}] answered {type(got).__name__}, not a list")
        out.extend(got)
        b = e + 1
    return out


def _topic_addr(t):
    return "0x" + t[2:].rjust(64, "0")[-40:].lower() if isinstance(t, str) and t.startswith("0x") else None


def log_problems(logs, modules, signed=None):
    """Before bundle 1, the Safe's logs after reviewedThroughBlock: one problem per log that is not SafeReceived or a
    PINNED module's execution. Grouped by transaction: SafeModuleTransaction (data word 0) and ExecutionFromModuleSuccess
    / Failure (topics[1]) must name a module in `modules` (lower case), and SignMsg is admitted only in a transaction
    that also holds such an ExecutionFromModule log (the attest module's SignMessageLib delegatecall). A malformed log
    is a problem, never skipped. `signed(hash)` (the live preflight's: the Safe's signedMessages(hash) at the head, None
    when it cannot be read) is asked for every admitted SignMsg: the attest module clears its message in the same
    transaction, so anything but 0 is a standing signed message the Safe would honour (EIP-1271), and refused."""
    pinned = {m.lower() for m in modules}
    by_tx = {}
    for lg in logs:
        by_tx.setdefault((lg.get("transactionHash") or "").lower(), []).append(lg)
    out = []
    for tx, group in by_tx.items():
        def module_of(lg):
            t = lg.get("topics") or []
            t0 = t[0].lower() if t and isinstance(t[0], str) else None
            if t0 in (T_MODULE_OK, T_MODULE_FAIL) and len(t) == 2:
                return _topic_addr(t[1])
            if t0 == T_MODULE_TX and len(t) == 1:
                d = lg.get("data") or ""
                return _topic_addr(d[:66]) if isinstance(d, str) and len(d) >= 66 else None
            return None
        executed = any(((lg.get("topics") or [None])[0] or "").lower() in (T_MODULE_OK, T_MODULE_FAIL)
                       and module_of(lg) in pinned for lg in group)
        for lg in group:
            t = lg.get("topics") or []
            t0 = t[0].lower() if t and isinstance(t[0], str) else None
            if t0 == T_SAFE_RECEIVED:
                continue
            if t0 in (T_MODULE_OK, T_MODULE_FAIL, T_MODULE_TX) and module_of(lg) in pinned:
                continue
            if t0 == T_SIGN_MSG and len(t) == 2 and executed:
                v = signed(t[1].lower()) if signed is not None else 0
                if v == 0:
                    continue
                out.append(f"the Safe's signedMessages({t[1].lower()}) is "
                           f"{'unreadable' if v is None else v}, not 0: the SignMsg of tx {tx or '?'} left a standing "
                           "signed message (the module's in-transaction clear did not hold)")
                continue
            what = KNOWN_LOGS.get(t0, f"an unknown log (topic0 {t0})")
            if t0 in (T_MODULE_OK, T_MODULE_FAIL, T_MODULE_TX):
                what += f" by {module_of(lg)}, not a pinned module"
            elif t0 == T_SIGN_MSG:
                what += " without a pinned module's execution in its transaction"
            try:
                blk = f"{int(lg['blockNumber'], 16):,}"
            except (KeyError, TypeError, ValueError):
                blk = "?"
            out.append(f"the Safe emitted {what} at block {blk} (tx {tx or '?'})")
    return out


def live_problems(cfg, rpc, block="latest", head=None, before_bundle1=True):
    """Every pinned fact against the chain ([] with no pin). `rpc` is rpc.Rpc (read-only); `head` the block number the
    log scan ends at (default: eth_blockNumber). `before_bundle1` (the preflight's expected nonce() is the base) runs
    the reviewedThroughBlock scan; after bundle 1 the deploy's own transactions emit logs, so it does not run. A pin
    with an offline problem is one problem here: nothing is read. An inert pin (another Safe's) reads nothing: the
    fresh-Safe checks apply."""
    if not present(cfg) or (isinstance(cfg[PIN_KEY], dict) and is_address(cfg[PIN_KEY].get("safe")) and not applies(cfg)):
        return []
    if problems(cfg):
        return [f"{PIN_KEY} is not honoured (its offline problems are listed): the pinned Safe's live checks did not run, "
                "and the tools treat the Safe as a fresh one (nonce base 0, no module, no buybackWallet owner)"]
    pin = cfg[PIN_KEY]
    safe = pin["safe"]
    p = []
    add = p.append

    def call_at(to, data):
        return rpc.call("eth_call", [{"to": to, "data": data}, block], cache=False)

    def call(sig, args=""):
        return call_at(safe, selector(sig) + args)

    def slot(s):
        return rpc.call("eth_getStorageAt", [safe, s, block], cache=False)

    def code_hash(addr):
        c = rpc.call("eth_getCode", [addr, block], cache=False) or "0x"
        return "0x" + keccak256(bytes.fromhex(c[2:])).hex()

    try:
        singleton = "0x" + (slot("0x0") or "0x0")[2:].rjust(64, "0")[-40:]
        if singleton.lower() != pin["singleton"].lower():
            add(f"the Safe's singleton (slot 0) is {singleton}, not the pinned {pin['singleton']}")
        raw = bytes.fromhex(call("getOwners()")[2:])
        n = int.from_bytes(raw[32:64], "big")
        owners = [_word_addr(raw[64:], i) for i in range(n)]
        if len(owners) != len(pin["owners"]) or set(owners) != {o.lower() for o in pin["owners"]}:
            add(f"the Safe's owners on chain {owners} are not exactly the pinned {pin['owners']}")
        t = int(call("getThreshold()"), 16)
        if t != pin["threshold"]:
            add(f"the Safe's threshold on chain is {t}, not the pinned {pin['threshold']}")
        for name, s in (("guard", GUARD_SLOT), ("module guard", MODULE_GUARD_SLOT)):
            v = int(slot(s) or "0x0", 16)
            if v != 0:
                add(f"the Safe has a {name} set ({hex(v)}): the pin admits none (round 10; IA3-005, IA-R3c)")
        fh = "0x" + (slot(HANDLER_SLOT) or "0x0")[2:].rjust(64, "0")[-40:]
        if fh.lower() != pin["fallbackHandler"].lower():
            add(f"the Safe's fallback handler is {fh}, not the pinned {pin['fallbackHandler']}")
        want = [m.lower() for m in pin["modules"]]
        page = (len(want) + 1).to_bytes(32, "big").hex()
        mods, nxt = decode_modules(call("getModulesPaginated(address,uint256)", "00" * 31 + "01" + page))
        if mods != want or nxt != SENTINEL:
            add(f"the Safe's modules on chain {mods} (next {nxt}) are not exactly the pinned {want}, in that order, then "
                "the sentinel 0x1")
        else:
            for i, (m, h) in enumerate(zip(want, pin["moduleCodeHashes"])):
                got = code_hash(m)
                if got != h.lower():
                    add(f"module {m}'s runtime code hash is {got}, not the pinned {h}")
                if "moduleKeyGetters" in pin and pin["moduleKeyGetters"][i]:  # the module's key check, when pinned
                    why = key_problem(m, pin["moduleKeyGetters"][i], pin["moduleDeniedKeys"][i],
                                      pin["moduleOffGetters"][i], call_at)
                    if why:
                        add(why)
        if before_bundle1:
            rtb = pin["reviewedThroughBlock"]
            end = head if head is not None else int(rpc.call("eth_blockNumber", [], cache=False), 16)
            if rtb > end:
                add(f"{PIN_KEY}.reviewedThroughBlock {rtb:,} is above the head {end:,}")
            elif rtb < end:
                def signed(h):  # signedMessages(h) at the scan's end; None on a revert or a malformed answer
                    try:
                        return _word(rpc.call("eth_call", [{"to": safe, "data": selector("signedMessages(bytes32)")
                                                            + h[2:].rjust(64, "0")}, hex(end)], cache=False))
                    except RpcError:
                        return None
                for why in log_problems(scan_logs(rpc, safe, rtb + 1, end), want, signed):
                    add(f"{why}, after the reviewed block {rtb:,}: review it and move {PIN_KEY}.reviewedThroughBlock "
                        "(round 10)")
    except (RpcError, ValueError, TypeError, KeyError, IndexError, AttributeError) as e:
        add(f"the pinned Safe's live checks could not read the chain: {type(e).__name__}: {e}")
    return p
