#!/usr/bin/env python3
"""Round 8 (T9): "never on deploy day" for the v4 quote add-on, enforced. Stdlib only. READ-ONLY on chain.

The rule (runbook §6.8): nothing of the add-on starts before 12.11b has executed and 12.13 (the post-deploy live
acceptance, §6.2) has passed. Before round 8 the gate read only `nonce() >= priceVenue.nonceAfter` and the unpause, so a
Safe Reject at nonce 14 in place of 12.11b let all seven add-on steps through. Now every add-on gate (verify_batch.py for
every add-on batch, `tools/portal9-broadcast addon-deploy`) also requires:

  1. on chain: `QuoteRegistry.priceVenues(<the generated post-deploy venue>)` is (true, the manifest's venue kind). The
     factory is arc_constants.post_deploy_venues()'s one row (0x7F83235643181E440433400a027618Cd50879751), never the
     manifest's; the kind must also be that row's. So 12.11b itself executed, not a rejection at its nonce.
  2. a recorded 12.13 sign-off: `portal9-acceptance-12.13<variant>.json` beside the canary manifest
     (`portal9-canary-manifest<variant>.json`), written by `record` below after §6.2 passed, bound to the manifest:

       {"step": "12.13", "passed": true, "chainId": 5042, "safe": "0x...", "canaryManifestSha256": "<hex>",
        "safeNonce": 15, "block": N, "priceVenue": {"factory": "0x7F83...", "venueKind": "AERO_LITE_TWAP"},
        "signedOffBy": "<who ran §6.2>", "date": "YYYY-MM-DD", "evidence": "<the session log entry, the trade panel tx>"}

     `record` reads the chain first (the rule 1 above, `nonce()`, the unpause) and refuses to write unless they hold; its
     `safeNonce` and `block` are the live values. The gate checks the record's chain, Safe and manifest sha256 against the
     manifest in use, `safeNonce >= priceVenue.nonceAfter`, `passed` true, and a named sign-off with a date. Commit the
     record with the session log entry of the acceptance.

    python3 tools/deploy-config/acceptance.py record --by NAME --evidence TEXT --rpc-url arc [--config C] [--canary-manifest M]
    python3 tools/deploy-config/acceptance.py check [--rpc-url arc] [--config C] [--canary-manifest M]

The record is not a signature: it is the operator's written statement, bound to this deploy, that §6.2 passed. What it
cannot be is copied from another deploy, written before 12.11b, or skipped.
"""
import argparse
import datetime
import hashlib
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import arc_constants  # noqa: E402
from rpc import selector  # noqa: E402

STEP = "12.13"
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def record_path(manifest_path):
    """The 12.13 record beside a canary manifest: portal9-canary-manifest<v>.json -> portal9-acceptance-12.13<v>.json."""
    if not manifest_path:
        return None
    d, base = os.path.split(os.path.abspath(manifest_path))
    m = re.fullmatch(r"portal9-canary-manifest(\.[a-z0-9]+)?\.json", base)
    return os.path.join(d, f"portal9-acceptance-12.13{m.group(1) or ''}.json") if m else \
        os.path.join(d, base[:-5] + ".acceptance-12.13.json" if base.endswith(".json") else base + ".acceptance-12.13.json")


def file_sha256(path):
    with open(path, "rb") as f:
        return hashlib.sha256(f.read()).hexdigest()


def pinned_venue():
    """The one generated post-deploy venue (12.11a / 12.11b), from arc_constants, never from a manifest."""
    v = arc_constants.post_deploy_venues()
    if len(v) != 1:
        raise ValueError(f"arc_constants has {len(v)} post-deploy venues, not 1")
    return v[0]


def manifest_venue_problems(man):
    """The manifest's 12.11b entry is the pinned venue (factory and kind)."""
    v, pv = pinned_venue(), (man or {}).get("priceVenue") or {}
    bad = []
    if str(pv.get("factory", "")).lower() != v["factory"].lower():
        bad.append(f"the manifest's priceVenue.factory {pv.get('factory')} is not the post-deploy venue {v['factory']}")
    if pv.get("venueKind") != v["kind"]:
        bad.append(f"the manifest's priceVenue.venueKind {pv.get('venueKind')!r} is not {v['kind']}")
    return bad


def b32(s):
    return s.encode().ljust(32, b"\0")


def chain_problems(call, man, predicted, safe):
    """Rule 1 and the plan on chain. `call(to, data_hex) -> bytes`. Returns (problems, the Safe's nonce())."""
    bad = manifest_venue_problems(man)
    after = ((man or {}).get("priceVenue") or {}).get("nonceAfter")
    line = (predicted or {}).get("line") or {}
    r = call(safe, selector("nonce()"))
    nonce = int.from_bytes(r[:32], "big") if len(r) >= 32 else None
    if type(after) is not int:
        bad.append("the canary manifest has no priceVenue.nonceAfter")
    elif nonce is None or nonce < after:
        bad.append(f"the Safe's nonce() is {nonce}: 12.11b has not executed (the add-on follows nonce {after})")
    r = call(line.get("LineControl"), selector("launchesPaused()"))
    if len(r) != 32 or int.from_bytes(r, "big") != 0:
        bad.append("launches are still paused: 12.11 has not executed")
    v = pinned_venue()
    r = call(line.get("QuoteRegistry"), selector("priceVenues(address)") + "00" * 12 + v["factory"][2:].lower())
    ok = len(r) >= 64 and int.from_bytes(r[:32], "big") == 1 and r[32:64] == b32(v["kind"])
    if not ok:
        bad.append(f"QuoteRegistry.priceVenues({v['factory']}) is not (true, {v['kind']}) on chain: 12.11b has not "
                   "executed (a rejection at its nonce moves nonce() but approves nothing)")
    return bad, nonce


def record_problems(rec, man, man_path):
    """Rule 2: the 12.13 record, bound to this manifest. `rec` None: no record."""
    if rec is None:
        return [f"no 12.13 sign-off: {os.path.basename(record_path(man_path) or '?')} does not exist (runbook §6.2, then "
                "`acceptance.py record`): the add-on never runs before 12.13 has passed"]
    bad = []
    if rec.get("step") != STEP or rec.get("passed") is not True:
        bad.append("the 12.13 record does not say step 12.13 passed")
    if rec.get("chainId") != (man or {}).get("chainId"):
        bad.append(f"the 12.13 record is for chain {rec.get('chainId')}, the manifest's is {(man or {}).get('chainId')}")
    if str(rec.get("safe", "")).lower() != str((man or {}).get("safe", "")).lower() or not rec.get("safe"):
        bad.append(f"the 12.13 record is for Safe {rec.get('safe')}, the manifest's is {(man or {}).get('safe')}")
    if man_path and os.path.exists(man_path) and rec.get("canaryManifestSha256") != file_sha256(man_path):
        bad.append("the 12.13 record was made against another canary manifest (canaryManifestSha256)")
    after = ((man or {}).get("priceVenue") or {}).get("nonceAfter")
    if type(rec.get("safeNonce")) is not int or type(after) is not int or rec["safeNonce"] < after:
        bad.append(f"the 12.13 record's safeNonce {rec.get('safeNonce')!r} is below 12.11b's nonceAfter {after!r}")
    v = pinned_venue()
    pv = rec.get("priceVenue") or {}
    if str(pv.get("factory", "")).lower() != v["factory"].lower() or pv.get("venueKind") != v["kind"]:
        bad.append("the 12.13 record's priceVenue is not the post-deploy venue")
    if not (isinstance(rec.get("signedOffBy"), str) and rec["signedOffBy"].strip()):
        bad.append("the 12.13 record names no one (signedOffBy)")
    if not (isinstance(rec.get("date"), str) and DATE_RE.match(rec["date"])):
        bad.append(f"the 12.13 record's date {rec.get('date')!r} is not YYYY-MM-DD")
    return bad


def load_record(man_path):
    p = record_path(man_path)
    if not p or not os.path.exists(p):
        return None
    with open(p) as f:
        return json.load(f)


def addon_gate_problems(man, man_path, call=None, predicted=None, safe=None):
    """Both rules, for every add-on gate. Without `call` (offline: verify_batch anchors with no RPC) the record only."""
    bad = record_problems(load_record(man_path), man, man_path) + manifest_venue_problems(man)
    if call is not None:
        bad += chain_problems(call, man, predicted, safe)[0]
    return list(dict.fromkeys(bad))


def make_record(man, man_path, nonce, block, by, evidence, today=None):
    v = pinned_venue()
    return {"_comment": "Round 8 (T9): the 12.13 sign-off (runbook §6.2). Written by tools/deploy-config/acceptance.py "
                        "record after the live acceptance passed; every add-on gate requires it. Commit it.",
            "step": STEP, "passed": True, "chainId": man.get("chainId"), "safe": man.get("safe"),
            "canaryManifestSha256": file_sha256(man_path), "safeNonce": nonce, "block": block,
            "priceVenue": {"factory": v["factory"], "venueKind": v["kind"]}, "signedOffBy": by,
            "date": today or datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d"), "evidence": evidence}


def main(argv=None):
    import verify_batch as vb  # noqa: E402
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    for name in ("record", "check"):
        p = sub.add_parser(name)
        p.add_argument("--config", default=vb.CONFIG)
        p.add_argument("--predicted", default=vb.PREDICTED)
        p.add_argument("--canary-manifest", help="default: the one beside --config")
        p.add_argument("--rpc-url", type=vb.rpc_mod.rpc_arg, required=(name == "record"), help="`arc`")
        if name == "record":
            p.add_argument("--by", required=True, help="who ran §6.2 and signs it off")
            p.add_argument("--evidence", required=True, help="where it is recorded (the session log entry, the tx)")
    a = ap.parse_args(argv)
    try:
        cfg = vb.load(a.config)
        man_path = a.canary_manifest or vb.manifest_for(a.config)
        if not man_path or not os.path.exists(man_path):
            raise vb.Refused("no canary manifest (pass --canary-manifest)")
        man = vb.load(man_path)
        if man.get("chainId") != cfg.get("chainId") or str(man.get("safe", "")).lower() != \
                str((cfg.get("addresses") or {}).get("safe") or "").lower():
            raise vb.Refused("the canary manifest is for another chain or Safe than the config's")
        predicted = vb.load(a.predicted)
        safe = cfg["addresses"]["safe"]
        rpc = vb.make_rpc(a.rpc_url, vb.is_rehearsal(cfg)) if a.rpc_url else None
        call = (lambda to, data: vb.eth_call(rpc, to, data)) if rpc else None
        if a.cmd == "record":
            bad, nonce = chain_problems(call, man, predicted, safe)
            if bad:
                raise vb.Refused("; ".join(bad))
            if not a.by.strip() or not a.evidence.strip():
                raise vb.Refused("--by and --evidence are needed")
            out = record_path(man_path)
            rec = make_record(man, man_path, nonce, int(rpc.call("eth_blockNumber", [], cache=False), 16), a.by.strip(),
                              a.evidence.strip())
            with open(out, "w") as f:
                json.dump(rec, f, indent=2)
                f.write("\n")
            print(f"wrote {out}: 12.13 signed off by {rec['signedOffBy']} at nonce() {nonce}, block {rec['block']:,}; "
                  "commit it with the session log entry")
            return 0
        bad = addon_gate_problems(man, man_path, call, predicted, safe)
        if bad:
            raise vb.Refused("; ".join(bad))
        print("12.13 sign-off: holds" + (" (record and chain)" if call else " (record only: pass --rpc-url arc)"))
        return 0
    except (vb.Refused, vb.RpcError, OSError, ValueError, KeyError) as e:
        print(f"acceptance REFUSED: {e}")
        return 1


if __name__ == "__main__":
    sys.exit(main())
