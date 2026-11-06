#!/usr/bin/env python3
"""Evidence for the v4 submodule pins (P0 Step 5). Read-only.

For Arc's PoolManager and PositionManager:
  1. rebuild the std-JSON embedded in the arc.etherscan.io verified page (etherscan_page_to_stdjson.py);
  2. replace every v4-core / v4-periphery / permit2 source with the bytes from OUR pinned submodule checkout
     (fails if any file is missing or differs, which is the pin check itself);
  3. compile with the deployed compiler + settings and byte-compare to eth_getCode (CBOR tail stripped,
     immutables masked), using the same rule as tools/portal8-baseline/fetch_and_match.py.
Usage: python3 tools/v4-pin/check_v4_pin.py [--rpc URL]
"""
import argparse, json, os, subprocess, sys, tempfile
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
sys.path.insert(0, os.path.join(ROOT, "tools", "portal8-baseline"))
from fetch_and_match import compile_target, strip_cbor, rpc, solc_path  # noqa: E402

LIB = os.path.join(ROOT, "contracts-portal9", "lib")
TARGETS = [
    ("PoolManager", "0x8366a39cc670b4001a1121b8f6a443a643e40951"),
    ("PositionManager", "0x6049c9a0e26405c0985f9e3685c87d0ae917f82b"),
]
# verified-path prefix -> our submodule (periphery's nested v4-core maps onto our top-level v4-core pin)
PREFIXES = [
    ("src/pkgs/v4-periphery/lib/v4-core/lib/", None),  # v4-core's own deps (OZ IERC20, solmate) - reported, not pinned
    ("src/pkgs/v4-core/lib/", None),
    ("src/pkgs/v4-periphery/lib/v4-core/", "v4-core"),
    ("src/pkgs/v4-core/", "v4-core"),
    ("src/pkgs/v4-periphery/", "v4-periphery"),
    ("src/pkgs/permit2/", "permit2"),
]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--rpc", default=os.environ.get("ARC_RPC_URL") or "https://rpc.mainnet.arc.io")  # Tooling D1 I9a
    a = ap.parse_args()
    out = []
    for name, addr in TARGETS:
        with tempfile.TemporaryDirectory() as t:
            sj = os.path.join(t, "in.std.json")
            info = json.loads(subprocess.run([sys.executable, os.path.join(ROOT, "tools/portal8-baseline/etherscan_page_to_stdjson.py"),
                                              addr, name, sj], check=True, capture_output=True, text=True).stdout)
            std = json.load(open(sj))
        same, diff, unpinned = 0, [], []
        for p in list(std["sources"]):
            sub = next(((pre, s) for pre, s in PREFIXES if p.startswith(pre)), None)
            if sub is None or sub[1] is None:
                unpinned.append(p)
                continue
            local = os.path.join(LIB, sub[1], p[len(sub[0]):])
            if not os.path.exists(local) or open(local, "rb").read() != std["sources"][p]["content"].encode():
                diff.append(p)
            else:
                std["sources"][p]["content"] = open(local, encoding="utf-8").read()
                same += 1
        solc = solc_path(info["compiler"])
        rebuilt, imms, _ = compile_target(std, info["fullyQualifiedName"], solc)
        chain = bytes.fromhex(rpc(a.rpc, "eth_getCode", [addr, "latest"])[2:])
        rb, rt = strip_cbor(rebuilt)
        cb, ct = strip_cbor(chain)
        rbm, cbm = bytearray(rb), bytearray(cb)
        masked = 0
        for refs in imms.values():
            for r in refs:
                for buf in (rbm, cbm):
                    buf[r["start"]:r["start"] + r["length"]] = b"\0" * r["length"]
                masked += r["length"]
        row = {"contract": name, "address": addr, "compiler": info["compiler"], "etherscan": info["etherscanMatch"],
               "settings": {k: info["settings"][k] for k in ("optimizer", "viaIR", "evmVersion", "metadata") if k in info["settings"]},
               "files_from_our_pins_identical": same, "files_differing_from_pins": diff, "files_not_under_a_pin": unpinned,
               "runtime_bytes": len(chain), "immutable_bytes_masked": masked,
               "result": "MATCH" if (rbm == cbm and not diff) else "MISMATCH", "cbor_tail_identical": rt == ct}
        out.append(row)
        print(json.dumps(row, indent=1), flush=True)
    json.dump(out, open(os.path.join(HERE, "v4_pin_evidence.json"), "w"), indent=1)


if __name__ == "__main__":
    main()
