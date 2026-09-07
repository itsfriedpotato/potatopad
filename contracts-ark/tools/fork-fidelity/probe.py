#!/usr/bin/env python3
"""Compare Arc's USDC ERC-20 view (0x3600...0000) between a live RPC and a fork.

Every number printed here is read in this run. Both sides of every comparison
are printed; no conclusion is computed for you.
"""
import json, sys, time, urllib.request

USDC = "0x3600000000000000000000000000000000000000"
SEL_BALANCE_OF = "0x70a08231"
SEL_DECIMALS = "0x313ce567"
SEL_TOTAL_SUPPLY = "0x18160ddd"

_id = [0]

def rpc(url, method, params, timeout=60):
    _id[0] += 1
    body = json.dumps({"jsonrpc": "2.0", "id": _id[0], "method": method, "params": params}).encode()
    hdrs = {"content-type": "application/json", "user-agent": "argus-fork-fidelity/1.0", "accept": "application/json"}
    req = urllib.request.Request(url, data=body, headers=hdrs)
    # Arc's edge rate-limits; back off rather than reporting a 429 as a value.
    for attempt in range(8):
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                out = json.loads(r.read())
            break
        except urllib.error.HTTPError as e:
            if e.code in (429, 502, 503, 504) and attempt < 7:
                time.sleep(2 * (attempt + 1)); continue
            return ("HTTP", f"{e.code} {e.reason}")
        except Exception as e:
            if attempt < 7:
                time.sleep(2 * (attempt + 1)); continue
            return ("NET", str(e)[:60])
    else:
        return ("NET", "exhausted")
    if "error" in out:
        return ("ERR", out["error"].get("message", str(out["error"])))
    return ("OK", out["result"])

def call(url, to, data, block):
    return rpc(url, "eth_call", [{"to": to, "data": data}, block])

def balance_of(url, addr, block):
    st, v = call(url, USDC, SEL_BALANCE_OF + "0" * 24 + addr[2:].lower(), block)
    if st == "ERR":
        return ("ERR", v)
    if v == "0x" or v is None:
        return ("EMPTY", v)
    return ("OK", int(v, 16))

def native(url, addr, block):
    st, v = rpc(url, "eth_getBalance", [addr, block])
    return (st, int(v, 16) if st == "OK" else v)

def fmt(x):
    return f"{x:,}" if isinstance(x, int) else str(x)
