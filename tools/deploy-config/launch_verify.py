"""Per-launch verification inputs (DEPLOY_RUNBOOK.md §5 item 4, spec v2.12 DEC-6 / §8.4c; runbook open question 2).

A Portal 9 launch deploys four contracts through the line's factories, every one CREATE2 with fixed init code
(src/factories/*.sol, R-FAC-2):

  Token   TokenFactory._initCode   = ArgusV6Token.creationCode   ++ abi.encode(name, symbol)
  Hook    HookFactory._initCode    = ArgusV6TaxHook.creationCode ++ abi.encode(TaxHookConfig)
  Escrow  PartsFactory._escrowInitCode = ArgusV6Escrow.creationCode ++ abi.encode(portal, poolManager)
  Locker  PartsFactory._lockerInitCode = ArgusV6Locker.creationCode ++ abi.encode(portal, positionManager, laneExecutor)

`collect` reads one launch (READ-ONLY, every call at one pinned block): its `Launched` event and the Portal's record
(`launches(token)`), the Portal's immutables, and each part's own getters. It rebuilds each part's constructor
arguments and refuses (`Refused`, every failure listed) unless the event, the record and the parts agree.

`check_part` then holds two independent proofs per part:
  1. initCode: keccak256(creation bytecode ++ the encoded args) == the factory's own on-chain `*InitCodeHash` view,
     so the args are exactly the ones the factory deployed with (the CREATE2 init code, not a guess);
  2. runtime: the creation build's runtime == eth_getCode at the part, with only the compiler's immutable slots
     (`immutableReferences`) masked, which is what an explorer compares.
`tools/portal9-deploy etherscan-launch --verify` runs both against solc's recompilation of the emitted standard-JSON
input, so the file that is uploaded is the file that was proven.

Python 3 standard library only. No keys, no transaction: the Rpc class refuses every non-read method.
"""
from rpc import keccak256, selector, topic

PARTS = [  # published name -> (source path, contract name, factory in the predicted file's `line`)
    ("Token", "src/ArgusV6Token.sol", "ArgusV6Token", "TokenFactory"),
    ("Hook", "src/ArgusV6TaxHook.sol", "ArgusV6TaxHook", "HookFactory"),
    ("Escrow", "src/ArgusV6Escrow.sol", "ArgusV6Escrow", "PartsFactory"),
    ("Locker", "src/ArgusV6Locker.sol", "ArgusV6Locker", "PartsFactory"),
]
# alloc[4]: lane removal, 2026-10-10; `address launcher` appended: AF-121 (v2.32), 2026-10-19, topic0 0x9ad211c1...
LAUNCHED_SIG = ("Launched(address,address,address,bytes32,address,address,address,uint256,uint8,bytes32,bytes32,uint16,"
                "uint16,uint16[4],uint16,int24,int24,uint256,uint256,address)")
LAUNCHED = topic(LAUNCHED_SIG)
HOOK_CONFIG_FIELDS = ["poolManager", "portal", "escrow", "locker", "positionManager", "router", "laneExecutor",
                      "quoteRegistry", "quote", "buyTaxBps", "sellTaxBps"]  # TaxHookConfig, in declaration order
HOOK_CONFIG_TUPLE = "(address,address,address,address,address,address,address,address,address,uint16,uint16)"
LOG_WINDOW = 1_000  # blocks per eth_getLogs: the free Arc endpoints' cap (rpc.py; R18: > 1,000 failed upstream)


class Refused(Exception):
    """The launch's inputs are not admitted; `failures` lists every point that failed."""

    def __init__(self, failures):
        self.failures = list(failures)
        super().__init__("; ".join(self.failures))


# ---------------------------------------------------------------- ABI (only the shapes these constructors take)
def word(x):
    """One 32-byte ABI head word: an address (hex string) or a non-negative integer."""
    if isinstance(x, str):
        b = bytes.fromhex(x[2:] if x.startswith("0x") else x)
        if len(b) != 20:
            raise ValueError(f"not an address: {x}")
        return b.rjust(32, b"\x00")
    if not isinstance(x, int) or x < 0 or x >= 1 << 256:
        raise ValueError(f"not a uint256: {x!r}")
    return x.to_bytes(32, "big")


def encode_static(*values):
    """abi.encode of static values (addresses, uints, and a struct of only those: inline, one word each)."""
    return b"".join(word(v) for v in values)


def encode_strings(*strings):
    """abi.encode(string, string, ...): the head offsets, then each length-prefixed, zero-padded UTF-8 body."""
    heads, tails = [], b""
    for s in strings:
        b = s.encode("utf-8")
        heads.append(word(32 * len(strings) + len(tails)))
        tails += word(len(b)) + b + b"\x00" * (-len(b) % 32)
    return b"".join(heads) + tails


def encode_hook_config(c):
    """abi.encode(TaxHookConfig): every field is static, so the tuple is 11 inline words."""
    for f in ("buyTaxBps", "sellTaxBps"):
        if not 0 <= c[f] < 1 << 16:
            raise ValueError(f"{f} is not a uint16: {c[f]}")
    return encode_static(*(c[f] for f in HOOK_CONFIG_FIELDS))


def words(data):
    b = bytes.fromhex(data[2:] if data.startswith("0x") else data)
    if len(b) % 32:
        raise ValueError(f"return data is {len(b)} bytes, not whole words")
    return [b[i:i + 32] for i in range(0, len(b), 32)]


def as_addr(w):
    if w[:12] != b"\x00" * 12:
        raise ValueError(f"not an address word: 0x{w.hex()}")
    return "0x" + w[12:].hex()


def as_uint(w):
    return int.from_bytes(w, "big")


def as_int(w):
    v = int.from_bytes(w, "big")
    return v - (1 << 256) if v >> 255 else v


def decode_string(data):
    """A single `string` return value."""
    b = bytes.fromhex(data[2:])
    off = int.from_bytes(b[:32], "big")
    n = int.from_bytes(b[off:off + 32], "big")
    if off + 32 + n > len(b):
        raise ValueError("string return data is truncated")
    return b[off + 32:off + 32 + n].decode("utf-8")


def calldata(sig, args=b""):
    return selector(sig) + args.hex()


def call_strings(sig, *strings):
    return calldata(sig, encode_strings(*strings))


# ---------------------------------------------------------------- the launch's own records
def decode_launched(log):
    """The `Launched` event (IArgusV6Portal): 3 indexed topics, 20 data words (uint16[4] is inline; lane removal). The
    last word is `launcher` (AF-121): who launched, the parts' address key; `creator` is the creator of record."""
    if not log["topics"] or log["topics"][0].lower() != LAUNCHED:
        raise ValueError("not a Launched log")
    w = words(log["data"])
    if len(w) != 20:
        raise ValueError(f"Launched data has {len(w)} words, not 20")
    t = [bytes.fromhex(x[2:]) for x in log["topics"][1:]]
    return {
        "token": as_addr(t[0]), "creator": as_addr(t[1]), "quote": as_addr(t[2]),
        "poolId": "0x" + w[0].hex(), "hook": as_addr(w[1]), "escrow": as_addr(w[2]), "locker": as_addr(w[3]),
        "positionId": as_uint(w[4]), "payoutMode": as_uint(w[5]), "payoutHash": "0x" + w[6].hex(),
        "identityKey": "0x" + w[7].hex(), "buyTaxBps": as_uint(w[8]), "sellTaxBps": as_uint(w[9]),
        "alloc": [as_uint(x) for x in w[10:14]], "treasuryBps": as_uint(w[14]), "tickStart": as_int(w[15]),
        "tickBond": as_int(w[16]), "quotePriceUsd": as_uint(w[17]), "launchFee": as_uint(w[18]),
        "launcher": as_addr(w[19]),
        "blockNumber": int(log["blockNumber"], 16), "transactionHash": log["transactionHash"],
        "address": log["address"].lower(),
    }


def decode_record(data):
    """`Portal.launches(token)` -> LaunchRecord (9 static words)."""
    w = words(data)
    if len(w) != 9:
        raise ValueError(f"LaunchRecord has {len(w)} words, not 9")
    return {"hook": as_addr(w[0]), "escrow": as_addr(w[1]), "locker": as_addr(w[2]), "quote": as_addr(w[3]),
            "poolId": "0x" + w[4].hex(), "positionId": as_uint(w[5]), "tickStart": as_int(w[6]),
            "tickBond": as_int(w[7]), "tokenIsToken0": bool(as_uint(w[8]))}


def find_launched(rpc, portal, token, frm, to):
    """Every `Launched` log for `token` from `portal` in [frm, to], in windows of LOG_WINDOW blocks."""
    out, t1 = [], "0x" + word(token).hex()
    for a in range(frm, to + 1, LOG_WINDOW):
        out += rpc.logs(portal, [LAUNCHED, t1], a, min(a + LOG_WINDOW - 1, to))
    return out


def _eq(a, b):
    return (a.lower() == b.lower()) if isinstance(a, str) and isinstance(b, str) else a == b


def collect(rpc, portal, line, token, frm, block):
    """Read one launch at `block` and rebuild its four parts' constructor arguments. Refuses unless exactly one
    `Launched` names the token, the Portal's record and every part's getters agree with it, and each factory is
    this Portal's. Returns {"launch", "record", "parts": {name: {"address", "args", "argsDecoded", "factory",
    "factoryInitCodeHash", "deployedCode"}}}."""
    fails = []
    portal = portal.lower()
    token = token.lower()

    def ec(to, data):
        return rpc.eth_call(to, data, block)

    def addr(to, sig):
        return as_addr(words(ec(to, calldata(sig)))[0])

    def uint(to, sig):
        return as_uint(words(ec(to, calldata(sig)))[0])

    logs = find_launched(rpc, portal, token, frm, block)
    if len(logs) != 1:
        raise Refused([f"{len(logs)} Launched logs name token {token} from the Portal {portal} in blocks "
                       f"{frm:,}-{block:,} (want exactly 1; is --from-block at or before the launch?)"])
    ev = decode_launched(logs[0])
    rec = decode_record(ec(portal, calldata("launches(address)", word(token))))
    for k in ("hook", "escrow", "locker", "quote", "poolId", "positionId", "tickStart", "tickBond"):
        if not _eq(ev[k], rec[k]):
            fails.append(f"Launched.{k} {ev[k]} != Portal.launches(token).{k} {rec[k]}")
    for k in ("hook", "escrow", "locker"):
        if as_uint(words(ec(portal, calldata("isLaunchPart(address)", word(ev[k]))))[0]) != 1:
            fails.append(f"Portal.isLaunchPart({k} {ev[k]}) is false")

    pm = addr(portal, "poolManager()")
    posm = addr(portal, "positionManager()")
    router = addr(portal, "feeRouter()")
    qr = addr(portal, "quoteRegistry()")
    lane = line["LaneExecutor"].lower()
    for f in ("TokenFactory", "HookFactory", "PartsFactory"):
        got = addr(line[f], "portal()")
        if got != portal:
            fails.append(f"{f} {line[f]}.portal() = {got}, not the Portal {portal}")
    got = addr(line["PartsFactory"], "laneExecutor()")
    if got != lane:
        fails.append(f"PartsFactory.laneExecutor() = {got}, not the predicted file's LaneExecutor {lane}")

    name = decode_string(ec(token, calldata("name()")))
    symbol = decode_string(ec(token, calldata("symbol()")))
    if addr(token, "portal()") != portal:
        fails.append(f"token.portal() is not the Portal {portal}")
    hook_cfg = {"poolManager": pm, "portal": portal, "escrow": ev["escrow"], "locker": ev["locker"],
                "positionManager": posm, "router": router, "laneExecutor": lane, "quoteRegistry": qr,
                "quote": ev["quote"], "buyTaxBps": ev["buyTaxBps"], "sellTaxBps": ev["sellTaxBps"]}
    for f in HOOK_CONFIG_FIELDS:  # the hook's own immutables: one public getter per TaxHookConfig field
        got = uint(ev["hook"], f + "()") if f.endswith("Bps") else addr(ev["hook"], f + "()")
        if not _eq(got, hook_cfg[f]):
            fails.append(f"hook.{f}() = {got}, rebuilt {hook_cfg[f]}")
    for part, getters in (("escrow", {"portal()": portal, "poolManager()": pm}),
                          ("locker", {"portal()": portal, "positionManager()": posm, "laneExecutor()": lane})):
        for sig, want in getters.items():
            got = addr(ev[part], sig)
            if got != want:
                fails.append(f"{part}.{sig} = {got}, rebuilt {want}")

    args = {
        "Token": (encode_strings(name, symbol), {"name": name, "symbol": symbol}),
        "Hook": (encode_hook_config(hook_cfg), {"c": hook_cfg}),
        "Escrow": (encode_static(portal, pm), {"portal": portal, "poolManager": pm}),
        "Locker": (encode_static(portal, posm, lane), {"portal": portal, "positionManager": posm,
                                                       "laneExecutor": lane}),
    }
    hashes = {
        "Token": ec(line["TokenFactory"], call_strings("tokenInitCodeHash(string,string)", name, symbol)),
        "Hook": ec(line["HookFactory"], calldata(f"hookInitCodeHash({HOOK_CONFIG_TUPLE})", args["Hook"][0])),
        "Escrow": ec(line["PartsFactory"], calldata("escrowInitCodeHash()")),
        "Locker": ec(line["PartsFactory"], calldata("lockerInitCodeHash()")),
    }
    at = {"Token": token, "Hook": ev["hook"], "Escrow": ev["escrow"], "Locker": ev["locker"]}
    parts = {}
    for n, sol, cname, fac in PARTS:
        code = rpc.code(at[n], block)
        if code in ("0x", "", None):
            fails.append(f"{n} {at[n]} has no code at block {block:,}")
        parts[n] = {"address": at[n], "contract": f"{sol}:{cname}", "args": "0x" + args[n][0].hex(),
                    "argsDecoded": args[n][1], "factory": line[fac].lower(), "factoryInitCodeHash": hashes[n],
                    "deployedCode": code}
    if fails:
        raise Refused(fails)
    return {"launch": ev, "record": rec, "block": block, "parts": parts}


# ---------------------------------------------------------------- the two proofs
def mask_immutables(runtime, refs):
    """Zero the compiler's immutable slots (`immutableReferences`: {id: [{start, length}]}) in a runtime."""
    b = bytearray(runtime)
    for slots in refs.values():
        for s in slots:
            if s["start"] + s["length"] > len(b):
                raise ValueError("an immutable reference lies outside the runtime")
            b[s["start"]:s["start"] + s["length"]] = b"\x00" * s["length"]
    return bytes(b)


def runtime_matches(compiled, deployed, refs):
    """True iff the deployed runtime is the compiled one with only the immutable slots filled in."""
    return len(compiled) == len(deployed) and mask_immutables(compiled, refs) == mask_immutables(deployed, refs)


def check_part(part, creation, runtime, refs):
    """Both proofs for one part (bytes in; see the module docstring). Returns {"initCodeHashEqual",
    "runtimeEqual"}."""
    args = bytes.fromhex(part["args"][2:])
    deployed = bytes.fromhex(part["deployedCode"][2:])
    return {"initCodeHashEqual": "0x" + keccak256(creation + args).hex() == part["factoryInitCodeHash"].lower(),
            "runtimeEqual": runtime_matches(runtime, deployed, refs)}
