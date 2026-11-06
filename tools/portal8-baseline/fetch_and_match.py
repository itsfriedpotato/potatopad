#!/usr/bin/env python3
"""Portal 8 baseline: fetch verified std-JSON from Sourcify, rebuild with the exact
compiler and settings, and byte-match the runtime bytecode against eth_getCode.

PRD v2.8 "Code baseline" + §0 item 4. Read-only: Sourcify GETs and eth_getCode only.

Usage:  python3 tools/portal8-baseline/fetch_and_match.py [--rpc URL] [--refetch]
Writes: portal8-baseline/<ContractName>/{<ContractName>.std.json, meta.json, match.json}
        portal8-baseline/MATCH_REPORT.md

Comparison rule (stated so the result can be re-derived):
  1. Strip the CBOR metadata tail from both sides (length = last 2 bytes + 2).
  2. Mask every immutable range from the recompiled output's immutableReferences
     (and, for a library, the 20-byte address pushed at offset 1).
  3. MATCH iff the masked bodies are byte-identical and equal length.
  The CBOR tail is then compared separately and reported (exact vs metadata-only diff).
"""
import argparse, json, os, subprocess, sys, time, urllib.request, hashlib, datetime

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
OUT = os.path.join(ROOT, "portal8-baseline")
SOLC_DIR = os.path.expanduser("~/Library/Application Support/svm")
SOURCIFY = "https://sourcify.dev/server/v2/contract/5042/{addr}?fields=all"

AUDIT = "outputs/ARGUS_PORTAL8_AUDIT_2026-09-27_extract.txt §'What was audited'"
LIVE = "live getter on ArgusV5Portal 0xeed7…5D93"
LAUNCH = ("first Portal 8 launch (token 0xEDf569700fE57704f3A6d4AD3210366CFB33081A, block 22,257,558), "
          "outputs/argus-portal8-2026-09-23/data/launched.json; confirmed live via Portal.launches(token)")

# (directory name, address, where the address came from)
CONTRACTS = [
    ("ArgusV5Portal", "0xeed7559B8A6ABf64427dc41Cb5cc6400109C5D93", AUDIT + "; creatorRegistry.portal() live"),
    ("ArgusQuoteRouteRegistry", "0x58398c03c7a6240d8aa1ced42592933ad857843a", AUDIT + "; " + LIVE + " registry()"),
    ("ArgusV5CreatorRegistry", "0x986B478bE2F05b44b47c61E26a0BbcBcC07610eD", AUDIT + "; " + LIVE + " creatorRegistry()"),
    ("ArgusV5IdentityEscrow", "0x10634798c7f5C37009026BAb3f81773389F4e97d", AUDIT + "; CreatorRegistry.identityEscrow() live"),
    ("ArgusV5BurnExecutor", "0x917E6E0deC873b8Ee8A8F183a43c397ee3fe527d", AUDIT + "; " + LIVE + " burnExecutor()"),
    ("ArgusV5LiquidityExecutor", "0xDeBebDed037435ae0BfcB010840558a410c4AD0D", AUDIT + "; " + LIVE + " liquidityExecutor()"),
    ("ArgusV5LockExecutor", "0x52bf02bd941d246356bfa9ec9dc7afa7d42f5088", AUDIT + "; " + LIVE + " lockExecutor()"),
    ("ArgusV5LockVault", "0xf61641b4aa3c7ace1084b8d4380920eccbfd7af2", AUDIT + "; " + LIVE + " lockVault()"),
    ("ArgusV5Converter", "0x90fed5c170f43b299c3f70befc9bd3b2305d9f07", AUDIT + "; " + LIVE + " converter()"),
    ("ArgusV5PartsFactory", "0xD969062076F75fbC4fd0195561501dC13eF87C72", AUDIT + "; " + LIVE + " partsFactory()"),
    ("ArgusV5HookFactory", "0xA7a0F2D2DaE22851d77946A42d4010c5ba5aaD97", AUDIT + "; " + LIVE + " hookFactory()"),
    ("ArgusKeeperForwarder", "0x26f46ca87e97c50461eef64a0af2421df4697be1", AUDIT + " (no Portal getter)"),
    ("ArgusV4Curve", "0x307a733ad8816827aBD271ca5aa67C71E64d5C18", AUDIT + " (linked library); Portal std-JSON settings.libraries"),
    ("ArgusIdentityAttestModule", "0xb4f1f596EBa7014634dE2CD2581175D46f28204b", AUDIT + " (admin-Safe module, in audit scope); PRD §0 item 17"),
    ("ArgusV5RewardedToken", "0xEDf569700fE57704f3A6d4AD3210366CFB33081A", "sample per-launch token: " + LAUNCH),
    ("ArgusV5TaxHook", "0xa41f7DCB21f5Fb956bEE95b8efc633b307aC60Cc", "sample per-launch hook: " + LAUNCH),
    ("ArgusV5PayoutEscrow", "0x6eb8c79948a1AFd7954cdfB54FcC92e8DE5f1B4d", "sample per-launch escrow: " + LAUNCH),
    ("ArgusV5Locker", "0x3De1aab82543F75A858ed834263D21A607f6C0BA", "sample per-launch locker: " + LAUNCH),
]


def http_json(url, data=None, timeout=60):
    req = urllib.request.Request(url, data=data, headers={"User-Agent": "argus-portal9-p0", "content-type": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read())


def rpc(url, method, params):
    body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode()
    res = http_json(url, body)
    if "error" in res:
        raise RuntimeError(res["error"])
    return res["result"]


def strip_cbor(b: bytes):
    if len(b) < 2:
        return b, b""
    n = int.from_bytes(b[-2:], "big") + 2
    if n > len(b):
        return b, b""
    return b[:-n], b[-n:]


def solc_path(version_full):
    v = version_full.split("+")[0]
    p = os.path.join(SOLC_DIR, v, f"solc-{v}")
    if not os.path.exists(p):
        sys.exit(f"solc {v} not installed at {p} (svm install {v})")
    return p


def compile_target(std, fqn, solc):
    path, name = fqn.rsplit(":", 1)
    std = json.loads(json.dumps(std))
    std["settings"]["outputSelection"] = {path: {name: ["evm.deployedBytecode.object",
                                                        "evm.deployedBytecode.immutableReferences",
                                                        "evm.deployedBytecode.linkReferences"]}}
    p = subprocess.run([solc, "--standard-json"], input=json.dumps(std).encode(), capture_output=True)
    out = json.loads(p.stdout)
    errs = [e for e in out.get("errors", []) if e.get("severity") == "error"]
    if errs:
        raise RuntimeError("; ".join(e["formattedMessage"] for e in errs)[:2000])
    db = out["contracts"][path][name]["evm"]["deployedBytecode"]
    obj = db["object"]
    linked = []
    # Sourcify's std-JSON keys settings.libraries by the CONSUMING file (e.g. src/ArgusV5Portal.sol), but solc
    # links by the file that DEFINES the library, so the placeholders survive compilation. Link them here from
    # the same settings.libraries addresses. The saved std.json is left exactly as fetched.
    libaddrs = {lib: a for m in std["settings"].get("libraries", {}).values() for lib, a in m.items()}
    for lfile, libs in (db.get("linkReferences") or {}).items():
        for lib, refs in libs.items():
            if lib not in libaddrs:
                raise RuntimeError(f"no address for library {lfile}:{lib}")
            a = libaddrs[lib].lower().removeprefix("0x")
            for r in refs:
                obj = obj[:r["start"] * 2] + a + obj[(r["start"] + r["length"]) * 2:]
            linked.append(f"{lib}@0x{a} x{len(refs)}")
    return bytes.fromhex(obj), db.get("immutableReferences", {}), linked


def etherscan_fallback(addr, name, cache):
    """Sourcify does not hold it: rebuild the std-JSON from the arc.etherscan.io page's embedded verifier input."""
    out = os.path.join(cache, f"{name}.etherscan.std.json")
    p = subprocess.run([sys.executable, os.path.join(os.path.dirname(__file__), "etherscan_page_to_stdjson.py"),
                        addr, name, out], capture_output=True, text=True)
    if p.returncode != 0:
        return None
    info = json.loads(p.stdout)
    std = json.load(open(out))
    return {"compilation": {"name": name, "fullyQualifiedName": info["fullyQualifiedName"],
                            "compilerVersion": info["compiler"], "language": "Solidity",
                            "compilerSettings": info["settings"]},
            "stdJsonInput": std, "match": "etherscan: " + info["etherscanMatch"],
            "_url": f"https://arc.etherscan.io/address/{addr}#code (embedded verifier input)"}


def match(name, addr, provenance, rpc_url, refetch):
    d = os.path.join(OUT, name)
    os.makedirs(d, exist_ok=True)
    # The raw Sourcify response (~1.5 MB each, with stdJsonOutput) is cached outside the repo.
    cache = os.environ.get("P8_BASELINE_CACHE") or os.path.join(ROOT, ".cache", "portal8-baseline")
    os.makedirs(cache, exist_ok=True)
    raw_path = os.path.join(cache, f"{name}.sourcify.json")
    url = SOURCIFY.format(addr=addr)
    if refetch or not os.path.exists(raw_path):
        try:
            resp = http_json(url)
        except urllib.error.HTTPError as e:
            if e.code != 404:
                raise
            resp = etherscan_fallback(addr, name, cache)
            if resp is None:
                return {"name": name, "address": addr, "provenance": provenance, "result": "UNVERIFIED",
                        "detail": "Sourcify 404; no verified source on arc.etherscan.io either"}
            url = resp.pop("_url")
        fetched = datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds")
        resp["_fetchedAt"] = fetched
        resp["_url"] = url
        json.dump(resp, open(raw_path, "w"))
    resp = json.load(open(raw_path))
    url = resp.get("_url", url)
    comp = resp["compilation"]
    std = resp["stdJsonInput"]
    std_path = os.path.join(d, f"{name}.std.json")
    json.dump(std, open(std_path, "w"), indent=1, sort_keys=True)
    meta = {
        "contract": comp["name"],
        "fullyQualifiedName": comp["fullyQualifiedName"],
        "address": addr,
        "chainId": 5042,
        "addressProvenance": provenance,
        "sourceUrl": url,
        "explorerUrls": [f"https://arc.etherscan.io/address/{addr}#code", f"https://explorer.arc.io/address/{addr}"],
        "sourcify": {"match": resp.get("match"), "runtimeMatch": resp.get("runtimeMatch"),
                     "creationMatch": resp.get("creationMatch"), "verifiedAt": resp.get("verifiedAt"),
                     "matchId": resp.get("matchId")},
        "compiler": comp["compilerVersion"],
        "language": comp["language"],
        "settings": comp["compilerSettings"],
        "stdJsonSha256": hashlib.sha256(open(std_path, "rb").read()).hexdigest(),
        "fetchedAt": resp.get("_fetchedAt"),
    }
    json.dump(meta, open(os.path.join(d, "meta.json"), "w"), indent=1)

    solc = solc_path(comp["compilerVersion"])
    rebuilt, imms, linked = compile_target(std, comp["fullyQualifiedName"], solc)
    chain = bytes.fromhex(rpc(rpc_url, "eth_getCode", [addr, "latest"])[2:])
    if not chain:
        return {"name": name, "address": addr, "provenance": provenance, "result": "MISMATCH", "detail": "no code at address"}

    rb, rb_tail = strip_cbor(rebuilt)
    cb, cb_tail = strip_cbor(chain)
    masked = 0
    rbm, cbm = bytearray(rb), bytearray(cb)
    ranges = [(r["start"], r["length"]) for refs in imms.values() for r in refs]
    is_library = chain[:1] == b"\x73" and rebuilt[:21] == b"\x73" + b"\x00" * 20
    if is_library:
        ranges.append((1, 20))
    for s, ln in ranges:
        for buf in (rbm, cbm):
            if s + ln <= len(buf):
                buf[s:s + ln] = b"\x00" * ln
        masked += ln
    body_equal = len(rbm) == len(cbm) and rbm == cbm
    first_diff = None
    if not body_equal:
        first_diff = next((i for i in range(min(len(rbm), len(cbm))) if rbm[i] != cbm[i]), min(len(rbm), len(cbm)))
    res = {
        "name": name, "address": addr, "provenance": provenance,
        "result": "MATCH" if body_equal else "MISMATCH",
        "compiler": comp["compilerVersion"],
        "runtimeBytes_chain": len(chain), "runtimeBytes_rebuilt": len(rebuilt),
        "immutableRanges": len(ranges), "immutableBytesMasked": masked, "library": is_library,
        "cborTailIdentical": rb_tail == cb_tail,
        "sourcifyMatch": resp.get("match"),
        "librariesLinkedByTool": linked,
        "firstDiffOffset": first_diff,
        "chainCodeKeccakNote": "eth_getCode at 'latest' via " + rpc_url,
    }
    json.dump(res, open(os.path.join(d, "match.json"), "w"), indent=1)
    return res


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--rpc", default=os.environ.get("ARC_RPC_URL") or "https://rpc.mainnet.arc.io")  # Tooling D1 I9a
    ap.add_argument("--refetch", action="store_true")
    a = ap.parse_args()
    if int(rpc(a.rpc, "eth_chainId", []), 16) != 5042:
        sys.exit("RPC is not Arc mainnet (5042)")
    block = int(rpc(a.rpc, "eth_blockNumber", []), 16)
    rows = []
    for name, addr, prov in CONTRACTS:
        try:
            r = match(name, addr, prov, a.rpc, a.refetch)
        except Exception as e:  # report, never hide
            r = {"name": name, "address": addr, "provenance": prov, "result": "ERROR", "detail": str(e)[:500]}
        rows.append(r)
        print(f"{r['result']:10} {name:28} {addr} {r.get('detail','')}", flush=True)
        time.sleep(0.5)
    when = datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds")
    with open(os.path.join(OUT, "MATCH_REPORT.md"), "w") as f:
        f.write(f"# Portal 8 baseline byte-match\n\nGenerated by `tools/portal8-baseline/fetch_and_match.py` at {when}, "
                f"Arc mainnet block {block:,}, RPC `{a.rpc}`. Sources: Sourcify v2 (`fields=all`); where Sourcify has none, the verifier input embedded in the arc.etherscan.io verified page (`etherscan_page_to_stdjson.py`).\n\n"
                "Rule: CBOR metadata tail stripped from both sides; immutable ranges (and a library's self-address) "
                "masked; MATCH = remaining bytes identical. `CBOR tail` says whether the metadata hash also matches "
                "(exact) or only the code (metadata differs).\n\n"
                "| Contract | Address | Result | Compiler | Runtime bytes | Masked bytes | CBOR tail | Sourcify | Address provenance |\n"
                "|---|---|---|---|---|---|---|---|---|\n")
        for r in rows:
            f.write(f"| {r['name']} | `{r['address']}` | **{r['result']}** {r.get('detail','')} | {r.get('compiler','')} | "
                    f"{r.get('runtimeBytes_chain','')} | {r.get('immutableBytesMasked','')} | "
                    f"{'identical' if r.get('cborTailIdentical') else ('differs' if 'cborTailIdentical' in r else '')} | "
                    f"{r.get('sourcifyMatch','')} | {r['provenance']} |\n")
    json.dump({"block": block, "rpc": a.rpc, "generatedAt": when, "rows": rows},
              open(os.path.join(OUT, "match_summary.json"), "w"), indent=1)


if __name__ == "__main__":
    main()
