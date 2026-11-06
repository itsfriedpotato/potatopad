#!/usr/bin/env python3
"""R16b differential fixtures from Arc mainnet, read-only (spec v2.20 §9.2; §0.11 Q9c: refetch through the cache, commit
only a trimmed derived fixture <= 5 MB).

Inputs: the P4b Portal 8 log cache in $TMPDIR/r10/p8logs (launched.json, logs_hook.json, config.json; built by
tools/p4b-crank-replay/fetch on portal9/p4c-bucket-split, blocks 22,250,000 -> 23,926,200). New reads go through rpc.py
(cache $TMPDIR/r16b/cache). Every read is at or before the fork pin 23,926,200.

Outputs (contracts-portal9/test/p8diff/fixtures/):
  p8_surcharge_swaps.json  D-SUR-3: every Portal 8 swap that paid a surcharge (QuoteFeeTaken.surcharge > 0), with its
                           hook's buy tax, launchedAt and the swap block's timestamp.
  p8_ledger_tapes.json     D-DIV-3: per selected token, its ledger tape (Excluded, Transfer, QuoteAccrued,
                           ClaimConsumed in (block, logIndex) order) and every touched address's live state at the pin
                           (pendingOf, balanceOf, isExcluded via Multicall3), plus rawLiability and carryScaled.

  python3 tools/p8diff/fetch_fixtures.py surcharge
  python3 tools/p8diff/fetch_fixtures.py tapes [--max-bytes 4000000]
"""
import argparse
import collections
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import rpc  # noqa: E402

PIN = 23_926_200
P4B = os.path.join(os.environ["TMPDIR"], "r10", "p8logs")
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.normpath(os.path.join(HERE, "..", "..", "contracts-portal9", "test", "p8diff", "fixtures"))
MULTICALL3 = "0xca11bde05977b3631167028862be2a173976ca11"
SAMPLE_TOKEN = "0xedf569700fe57704f3a6d4ad3210366cfb33081a"

T_FEE = "0x3c0e4e50fe4f6df27e2e086b4c492f4ae3b80628ceb13ebb8cb556112be930ea"  # QuoteFeeTaken(uint256,uint256,bool,bool)
T_TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"
T_ACCRUED = "0x555ca7f95c7446af416a152258241f2a7346bcd42abf0a25c79e9471d395720b"  # QuoteAccrued(uint256,uint256)
T_CONSUMED = "0x339e9fd560a49c580c103dc53c9712d08cdca8c769f3a4eb2c4b201cdea7784d"  # ClaimConsumed(address,uint256)
T_EXCLUDED = "0x687393afd4a22af144243b91668410864a0f0098b8d0ce0d912df1388ed92a3e"  # Excluded(address)
SEL = {"buyTaxBps": "0xc473413a", "launchedAt": "0xbf56b371", "pendingOf": "0xf44136a1", "balanceOf": "0x70a08231",
       "isExcluded": "0xcba0e996", "aggregate3": "0x82ad56cb", "rawLiability": "0x73046c2e", "carryScaled": "0xc2e17163",
       "dividendShareBps": "0x69a33fd8"}
# Tape record kinds (one byte; decoded by test/p8diff/fork/P8DiffLedgerFork.t.sol).
K_EXCLUDE, K_TRANSFER, K_ACCRUE, K_CONSUME = 1, 2, 3, 4


def load(name):
    return json.load(open(os.path.join(P4B, name)))


def eth_call(to, data, block=PIN):
    return rpc.call("eth_call", [{"to": to, "data": data}, hex(block)])


def word(h, i):
    h = h[2:] if h.startswith("0x") else h
    return int(h[64 * i:64 * (i + 1)], 16)


def block_ts(b):
    return int(rpc.call("eth_getBlockByNumber", [hex(b), False])["timestamp"], 16)


# ---------------------------------------------------------------------------------------------------- D-SUR-3
def surcharge():
    hooks = load("logs_hook.json")
    rows = []
    for l in hooks:
        if l["t"][0] != T_FEE or l["b"] > PIN:
            continue
        fee, sur, exact_in, is_buy = (word(l["d"], i) for i in range(4))
        if sur:
            rows.append((l["a"], l["b"], l["i"], fee, sur, exact_in, is_buy, l["x"]))
    print("surcharged swaps:", len(rows), "hooks:", len({r[0] for r in rows}), flush=True)
    per_hook = {}
    for h in sorted({r[0] for r in rows}):
        tax = word(eth_call(h, SEL["buyTaxBps"]), 0)
        at = word(eth_call(h, SEL["launchedAt"]), 0)
        per_hook[h] = (tax, at)
    ts = {b: block_ts(b) for b in sorted({r[1] for r in rows})}
    out = []
    for h, b, i, fee, sur, exact_in, is_buy, x in rows:
        tax, at = per_hook[h]
        out.append({"hook": h, "block": b, "logIndex": i, "tx": x, "bucketFee": fee, "surcharge": sur,
                    "exactInput": bool(exact_in), "isBuy": bool(is_buy), "buyTaxBps": tax, "launchedAt": at,
                    "timestamp": ts[b], "elapsed": ts[b] - at})
    doc = {"source": "Arc mainnet (5042) Portal 8 QuoteFeeTaken with surcharge > 0, blocks <= %d; hook buyTaxBps and "
                     "launchedAt by eth_call at %d; timestamps by eth_getBlockByNumber. Built by "
                     "tools/p8diff/fetch_fixtures.py surcharge." % (PIN, PIN),
           "pin": PIN, "count": len(out), "swaps": out}
    os.makedirs(OUT, exist_ok=True)
    p = os.path.join(OUT, "p8_surcharge_swaps.json")
    json.dump(doc, open(p, "w"), separators=(",", ":"))
    print("wrote", p, os.path.getsize(p), "bytes; rpc", rpc.STATS, flush=True)


# ---------------------------------------------------------------------------------------------------- D-DIV-3
def candidates():
    launched = load("launched.json")
    cfg = load("config.json")["tokens"]
    fee_count = collections.Counter(l["a"] for l in load("logs_hook.json") if l["t"][0] == T_FEE)
    c = []
    for tok, v in cfg.items():
        e = v.get("atAndrewPin") or v.get("atForkPin") or {}
        if e.get("e.dividendBps", 0) > 0 and tok in launched:
            c.append(tok)
    if SAMPLE_TOKEN not in c:
        c.append(SAMPLE_TOKEN)
    return sorted(c, key=lambda t: launched[t]["block"]), launched, fee_count


def scan(tokens, start):
    """eth_getLogs over [start, PIN], address = tokens, topic0 in the four ledger events, 1,000-block steps."""
    logs, b, step = [], start, 1000
    topics = [[T_EXCLUDED, T_TRANSFER, T_ACCRUED, T_CONSUMED]]
    while b <= PIN:
        e = min(b + step - 1, PIN)
        try:
            got = rpc.call("eth_getLogs", [{"address": tokens, "topics": topics, "fromBlock": hex(b), "toBlock": hex(e)}],
                           range_err_ok=True)
        except rpc.RangeError:
            step = max(step // 4, 25)
            continue
        logs += got
        if (b - start) // step % 100 == 0:
            print("  scan", b, len(logs), rpc.STATS, flush=True)
        b = e + 1
        step = 1000
    return logs


def a3(token, sel, holders):
    calls = [(token, sel + h[2:].rjust(64, "0")) for h in holders]
    # aggregate3((address,bool,bytes)[]) encoded by hand: static head + dynamic tuples.
    n = len(calls)
    head = "0" * 62 + "20" + hex(n)[2:].rjust(64, "0")
    offs, body = [], ""
    for to, data in calls:
        offs.append(32 * n + len(body) // 2)
        d = data[2:]
        pad = d + "0" * ((64 - len(d) % 64) % 64)
        body += to[2:].rjust(64, "0") + "0" * 63 + "1" + hex(0x60)[2:].rjust(64, "0") + hex(len(d) // 2)[2:].rjust(64, "0") + pad
    enc = SEL["aggregate3"] + head + "".join(hex(o)[2:].rjust(64, "0") for o in offs) + body
    r = eth_call(MULTICALL3, enc)[2:]
    out = []
    base = 64  # skip the array offset word
    m = int(r[base:base + 64], 16)
    for i in range(m):
        o = int(r[base + 64 + 64 * i: base + 128 + 64 * i], 16) * 2 + base + 64
        ok = int(r[o:o + 64], 16)
        lo = int(r[o + 64:o + 128], 16) * 2 + o
        ln = int(r[lo:lo + 64], 16)
        assert ok == 1 and ln == 32, (token, sel, i)
        out.append(int(r[lo + 64:lo + 128], 16))
    return out


def tapes(max_bytes):
    toks, launched, fee_count = candidates()
    print("candidate tokens (dividendBps > 0 in the P4b config, + sample):", len(toks), flush=True)
    logs = scan(toks, min(launched[t]["block"] for t in toks))
    by = collections.defaultdict(list)
    for l in logs:
        by[l["address"].lower()].append(l)
    rows = []
    for t in toks:
        ev = sorted(by.get(t, []), key=lambda l: (int(l["blockNumber"], 16), int(l["logIndex"], 16)))
        rec, seen = [], set()
        for l in ev:
            t0 = l["topics"][0].lower()
            if t0 == T_EXCLUDED:
                a = "0x" + l["topics"][1][-40:]
                rec.append("%02x%s%s%064x%064x" % (K_EXCLUDE, a[2:], "0" * 40, 0, 0))
            elif t0 == T_TRANSFER:
                f, to = "0x" + l["topics"][1][-40:], "0x" + l["topics"][2][-40:]
                rec.append("%02x%s%s%064x%064x" % (K_TRANSFER, f[2:], to[2:], int(l["data"], 16), 0))
                seen |= {f, to}
            elif t0 == T_ACCRUED:
                rec.append("%02x%s%s%064x%064x" % (K_ACCRUE, "0" * 40, "0" * 40, word(l["data"], 0), word(l["data"], 1)))
            elif t0 == T_CONSUMED:
                a = "0x" + l["topics"][1][-40:]
                rec.append("%02x%s%s%064x%064x" % (K_CONSUME, a[2:], "0" * 40, word(l["data"], 0), 0))
                seen.add(a)
        seen.discard("0x" + "0" * 40)
        holders = sorted(seen)
        pend, bal, exc = [], [], []
        for i in range(0, len(holders), 150):
            ch = holders[i:i + 150]
            pend += a3(t, SEL["pendingOf"], ch)
            bal += a3(t, SEL["balanceOf"], ch)
            exc += a3(t, SEL["isExcluded"], ch)
        liab = word(eth_call(t, SEL["rawLiability"]), 0)
        cs = eth_call(t, SEL["carryScaled"])
        accrued = sum(1 for r in rec if r[:2] == "03")
        assert all(len(r) == 210 for r in rec)
        rows.append({"token": t, "hook": launched[t]["hook"], "launchBlock": launched[t]["block"],
                     "feeEvents": fee_count.get(launched[t]["hook"], 0), "accruals": accrued, "events": len(rec),
                     "tape": "0x" + "".join(rec), "holders": holders, "pendingOf": [str(x) for x in pend],
                     "balanceOf": [str(x) for x in bal], "isExcluded": exc, "rawLiability": str(liab),
                     "activeCarryScaled": str(word(cs, 0)), "retiredCarryScaled": str(word(cs, 1))})
        print(" ", t, "events", len(rec), "accruals", accrued, "holders", len(holders), flush=True)
    # Trim to the byte budget: the sample token first, then smallest tapes first among tokens with accruals.
    rows.sort(key=lambda r: (r["token"] != SAMPLE_TOKEN, r["accruals"] == 0, len(r["tape"])))
    kept, size = [], 0
    for r in rows:
        s = len(json.dumps(r, separators=(",", ":")))
        if size + s > max_bytes:
            continue
        kept.append(r)
        size += s
    summary = [{"token": r["token"], "events": r["events"], "accruals": r["accruals"], "holders": len(r["holders"]),
                "kept": r in kept} for r in rows]
    doc = {"source": "Arc mainnet (5042) Portal 8 token ledger events (Excluded, Transfer, QuoteAccrued, ClaimConsumed), "
                     "blocks <= %d, (block, logIndex) order; holder state by Multicall3 eth_call at %d. Candidates: the "
                     "P4b config's launches with dividendBps > 0, plus the sample launch. Built by "
                     "tools/p8diff/fetch_fixtures.py tapes." % (PIN, PIN),
           "pin": PIN, "recordLayout": "kind uint8 | a address | b address | amount uint256 | extra uint256 (105 bytes; extra = the live "
                            "QuoteAccrued.reclassifiedRaw for an accrual, else 0)",
           "kinds": {"exclude": K_EXCLUDE, "transfer": K_TRANSFER, "accrue": K_ACCRUE, "consume": K_CONSUME},
           "candidates": summary, "tokens": kept}
    os.makedirs(OUT, exist_ok=True)
    p = os.path.join(OUT, "p8_ledger_tapes.json")
    json.dump(doc, open(p, "w"), separators=(",", ":"))
    print("wrote", p, os.path.getsize(p), "bytes; kept", len(kept), "of", len(rows), "; rpc", rpc.STATS, flush=True)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("what", choices=["surcharge", "tapes"])
    ap.add_argument("--max-bytes", type=int, default=4_000_000)
    a = ap.parse_args()
    rpc.chain_check()
    surcharge() if a.what == "surcharge" else tapes(a.max_bytes)
