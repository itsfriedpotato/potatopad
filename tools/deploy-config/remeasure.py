#!/usr/bin/env python3
"""Portal 9 deploy config: the freshness extension (AF-11) and the bounds on re-measured values (AF-91).

P9 audit final changes (`R2 J4`, ruled "fix all"; AF-91 CONFIRMED by M, 2026-10-16). Python 3 standard library only.

AF-11. Beyond `MAX_MEASURE_AGE_BLOCKS` (170,000 blocks, ~24 h) after `measuredAtBlock`, the preflight, the forge gate
(`_requireFresh`: stages A and B, the pre-wire check, the checker, every canary script) refuse, and re-measuring changes
the config, so its approved sha256 (DEPLOY-15) no longer matches. The extension procedure (runbook §3.2) is:
re-measure at the head, show M the diff, M approves the new config (its sha256 and its values), re-run the preflight.

AF-91. "Pin bounds, not values": every measured value the deploy pins (each admitted quote's price-pool windows and
liquidity floors and its `minCrankRaw`, each basket's unit amounts, the price-read gas cap) must stay within a stated
band of its last approved value, or the approval refuses until M accepts that change explicitly (`--accept PATH`); the
preflight refuses an approval that breaks the rule. The bands catch a gross error (a decimal slip moves a value 10x or
more) and let ordinary market movement through. The approval file keeps the previous approval, so the check can be
repeated by anyone.

    python3 tools/deploy-config/remeasure.py freshness --rpc-url arc    # read-only: the measurement's age at the head
    python3 tools/deploy-config/remeasure.py diff --against OLD.json    # what the re-measure changed, with the bands
    python3 tools/deploy-config/remeasure.py approve --by M [--accept PATH ...] [--baseline OLD.json]
    python3 tools/deploy-config/remeasure.py check                       # the approval against the config (offline)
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
import rpc as rpc_mod  # noqa: E402

REPO = os.path.dirname(os.path.dirname(HERE))
DEPLOY = os.path.join(REPO, "docs", "portal9", "deploy")
CONFIG = os.path.join(DEPLOY, "portal9-deploy-config.json")
APPROVAL = os.path.join(DEPLOY, "portal9-deploy-config.approval.json")
MAX_MEASURE_AGE_BLOCKS = arc_constants.MAX_MEASURE_AGE_BLOCKS
MAX_AGE_KEY = "measuredAtBlockMaxAge"
BLOCK_S = 0.508  # DR-D-06

# AF-91: each pinned value's band, as a factor of its last approved value (new within [old / f, old * f]); 1 = exact.
# Windows step by 60 s from 600 s; floors follow 7-day liquidity, which moves a lot; minCrankRaw and the basket units
# are $1 and $0.50 at the live price. A decimal slip is 10x: every band refuses it.
BANDS = {"twapWindow": 2, "minLiquidity": 4, "minCrankRaw": 2, "unitAmounts": 2, "priceReadGasCap": 1}


class Refused(Exception):
    pass


def file_sha256(path):
    with open(path, "rb") as f:
        return hashlib.sha256(f.read()).hexdigest()


# AF-86 item 1: the approval's sha256 is written "0x" + 64 hex digits. Forge's `_requireApprovedConfig` reads it with
# `_hash(json, ".sha256")`, and vm.parseJson decodes only a 0x-prefixed hex string as 32 bytes: without the prefix
# every broadcasting entry point (stages A and B, canary-trade, canary-claim) refuses.
SHA_RE = re.compile(r"^0x[0-9a-f]{64}$")


def approval_sha256(path):
    """The form forge reads: "0x" + the file's sha256."""
    return "0x" + file_sha256(path)


def approval_for(cfg_path):
    """The approval file that goes with a config: `<dir>/<name>.approval.json` beside `<dir>/<name>.json` (the
    committed config's is APPROVAL). AF-86 item 10: the preflight read APPROVAL whatever --config named."""
    base, ext = os.path.splitext(os.path.abspath(cfg_path))
    return (base if ext == ".json" else base + ext) + ".approval.json"


def load(path):
    with open(path) as f:
        return json.load(f)


# ------------------------------------------------------------------------------------------------ AF-91: the values
def pinned_values(cfg):
    """path -> int: every measured value the deploy pins (see BANDS)."""
    v = {"priceReadGasCap": int(cfg["priceReadGasCap"])}
    for name, q in cfg["quotes"].items():
        if not q.get("admitAtDeploy"):
            continue
        v[f"quotes.{name}.minCrankRaw"] = int(q["minCrankRaw"])
        for i, pp in enumerate(q.get("pricePools") or []):
            v[f"quotes.{name}.pricePools[{i}].twapWindow"] = int(pp["twapWindow"])
            v[f"quotes.{name}.pricePools[{i}].minLiquidity"] = int(pp["minLiquidity"])
    for b in cfg.get("baskets") or []:
        for j, u in enumerate(b["unitAmounts"]):
            v[f"baskets.{b['symbol']}.unitAmounts[{j}]"] = int(u)
    return v


def band_of(path):
    return BANDS[re.sub(r"\[\d+\]$", "", path.rsplit(".", 1)[-1])]


def in_band(old, new, f):
    if f == 1:
        return old == new
    return old > 0 and new > 0 and new <= old * f and old <= new * f


def band_problems(prev, cur, accepted=()):
    """Every pinned value of `cur` that is not within its band of `prev` (or is new, or gone), unless `accepted`."""
    out = []
    for k in sorted(set(prev) | set(cur)):
        if k in accepted:
            continue
        if k not in prev:
            out.append((k, f"{k}: new value {cur[k]} with no approved value to bound it"))
        elif k not in cur:
            out.append((k, f"{k}: the approved value {prev[k]} is gone"))
        elif not in_band(prev[k], cur[k], band_of(k)):
            f = band_of(k)
            band = "exactly the approved value" if f == 1 else f"within {f}x of {prev[k]}"
            out.append((k, f"{k}: {prev[k]} -> {cur[k]}, not {band}"))
    return out


def approval_problems(cfg, approval):
    """The preflight's AF-91 check (offline): an approval records the values of the config it approved, and those are
    within their bands of the previous approval's values, or M accepted the change (`outOfBand`)."""
    if not approval.get("sha256"):
        return []  # nothing approved yet: DEPLOY-15 refuses every broadcast
    p = []
    if not isinstance(approval["sha256"], str) or not SHA_RE.match(approval["sha256"]):
        p.append(f"the approval's sha256 {approval['sha256']!r} is not \"0x\" + 64 lowercase hex digits: forge's "
                 "_requireApprovedConfig cannot read it (AF-86 item 1)")
    vals = approval.get("values")
    if not isinstance(vals, dict):
        return p + ["the approval records no values (AF-91): record it with tools/deploy-config/remeasure.py approve"]
    cur = pinned_values(cfg)
    if vals != {k: v for k, v in cur.items()}:
        changed = sorted(k for k in set(vals) | set(cur) if vals.get(k) != cur.get(k))
        p.append(f"the approval's values are not this config's ({', '.join(changed[:5])}"
                 f"{' ...' if len(changed) > 5 else ''}): re-measured since the approval? (AF-91)")
    base = (approval.get("previous") or {}).get("values")
    if isinstance(base, dict):
        accepted = set((approval.get("outOfBand") or {}).keys())
        p += [f"{msg} (AF-91: the approval accepted it without --accept)" for _, msg in band_problems(base, vals, accepted)]
    return p


def approve(cfg_path, approval_path, by, accept=(), baseline_path=None, now=None):
    """Record M's approval of the config at `cfg_path`: its sha256 and pinned values, the previous approval kept. Every
    value outside its band of the previous approved value must be named in `accept` (M's explicit approval)."""
    if not by:
        raise Refused("--by NAME: who approves (M)")
    cfg = load(cfg_path)
    if "_standIns" in cfg:
        raise Refused("a rehearsal config (_standIns) is never approved (DEPLOY-15)")
    old = load(approval_path) if os.path.exists(approval_path) else {}
    vals = pinned_values(cfg)
    if old.get("sha256") and isinstance(old.get("values"), dict):
        prev = {k: old.get(k) for k in ("sha256", "approvedBy", "approvedAt", "values")}
    elif baseline_path:
        prev = {"sha256": approval_sha256(baseline_path), "approvedBy": None, "approvedAt": None,
                "values": pinned_values(load(baseline_path)), "note": "the config before the re-measure (--baseline)"}
    else:
        raise Refused("no previous approval with values: pass --baseline <the config before the re-measure> (the "
                      "committed one: git show HEAD:docs/portal9/deploy/portal9-deploy-config.json) (AF-91)")
    out = band_problems(prev["values"], vals)
    missing = [msg for k, msg in out if k not in accept]
    if missing:
        raise Refused("outside its band; M approves each explicitly with --accept PATH (AF-91):\n  - "
                      + "\n  - ".join(missing))
    stamp = now or datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    rec = {
        "_comment": old.get("_comment") or "Tooling D1 DEPLOY-15 / AF-91: the approved config's sha256 and values.",
        "sha256": approval_sha256(cfg_path),
        "approvedBy": by,
        "approvedAt": stamp,
        "values": vals,
        "outOfBand": {k: {"from": prev["values"].get(k), "to": vals.get(k)} for k, _ in out if k in accept},
        "previous": prev,
    }
    with open(approval_path, "w") as f:
        json.dump(rec, f, indent=2)
        f.write("\n")
    return rec


# ------------------------------------------------------------------------------------------------ AF-11: freshness
def max_measure_age(cfg):
    m = cfg.get(MAX_AGE_KEY)
    return m if type(m) is int and 0 < m <= MAX_MEASURE_AGE_BLOCKS else MAX_MEASURE_AGE_BLOCKS


def freshness(cfg, head):
    """(age, limit, blocks left): `blocks left` < 0 means every gate refuses until the extension procedure ran."""
    mab = cfg["measuredAtBlock"]
    limit = max_measure_age(cfg)
    return head - mab, limit, limit - (head - mab)


def flat(o, path=""):
    if isinstance(o, dict):
        for k, v in o.items():
            yield from flat(v, f"{path}.{k}" if path else k)
    elif isinstance(o, list):
        for i, v in enumerate(o):
            yield from flat(v, f"{path}[{i}]")
    else:
        yield path, o


def diff(old, new):
    """Every changed leaf (path, old, new), and the pinned values' band verdicts."""
    a, b = dict(flat(old)), dict(flat(new))
    changed = [(k, a.get(k), b.get(k)) for k in sorted(set(a) | set(b)) if a.get(k) != b.get(k)]
    return changed, band_problems(pinned_values(old), pinned_values(new))


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    f = sub.add_parser("freshness")
    f.add_argument("--rpc-url", required=True, type=rpc_mod.rpc_arg, help="`arc` (ARC_RPC_URL; AF-13)")
    f.add_argument("--config", default=CONFIG)
    d = sub.add_parser("diff")
    d.add_argument("--against", required=True, help="the config before the re-measure")
    d.add_argument("--config", default=CONFIG)
    a = sub.add_parser("approve")
    a.add_argument("--by", required=True)
    a.add_argument("--accept", action="append", default=[], help="a pinned value M approves outside its band")
    a.add_argument("--baseline", help="the config before the re-measure (needed when no approval has values yet)")
    a.add_argument("--config", default=CONFIG)
    a.add_argument("--approval", help="default: the one beside --config (approval_for)")
    c = sub.add_parser("check")
    c.add_argument("--config", default=CONFIG)
    c.add_argument("--approval", help="default: the one beside --config (approval_for)")
    args = ap.parse_args(argv)
    if getattr(args, "approval", "") is None:  # AF-86 item 10: the approval that goes with --config
        args.approval = approval_for(args.config)
    try:
        if args.cmd == "freshness":
            cfg = load(args.config)
            r = rpc_mod.Rpc(endpoints=[rpc_mod.require_allowed(args.rpc_url, "--rpc-url", "_standIns" in cfg)],
                            rehearsal="_standIns" in cfg)
            age, limit, left = freshness(cfg, r.head())
            print(f"measuredAtBlock {cfg['measuredAtBlock']:,}: {age:,} blocks old, limit {limit:,}; "
                  f"{left:,} blocks left (~{left * BLOCK_S / 3600:.1f} h at {BLOCK_S} s)")
            if left < 0:
                print("STALE: every gate refuses; run the freshness extension (runbook §3.2, AF-11)")
                return 1
            return 0
        if args.cmd == "diff":
            changed, bands = diff(load(args.against), load(args.config))
            print(f"{len(changed)} changed value(s) ({os.path.basename(args.against)} -> "
                  f"{os.path.basename(args.config)}):")
            for k, o, n in changed:
                print(f"  {k}: {o!r} -> {n!r}")
            print(f"pinned values outside their band (AF-91): {len(bands)}")
            for _, msg in bands:
                print(f"  OUT OF BAND: {msg}")
            return 0
        if args.cmd == "approve":
            rec = approve(args.config, args.approval, args.by, args.accept, args.baseline)
            print(f"approved {os.path.basename(args.config)} sha256 {rec['sha256']} by {rec['approvedBy']} at "
                  f"{rec['approvedAt']}; {len(rec['values'])} pinned values; out of band, accepted: "
                  f"{sorted(rec['outOfBand']) or 'none'}")
            return 0
        p = approval_problems(load(args.config), load(args.approval))
        for x in p:
            print(f"  REFUSED: {x}")
        print("remeasure check: " + ("REFUSED" if p else "PASSED"))
        return 1 if p else 0
    except (Refused, rpc_mod.RpcError) as e:
        print(f"remeasure: REFUSED: {rpc_mod_scrub(e)}", file=sys.stderr)
        return 1


def rpc_mod_scrub(e):
    """Messages show hosts only (rpc.py's errors already do); never a full URL."""
    return re.sub(r"https?://[^\s/]+[^\s]*", lambda m: "https://" + rpc_mod.host_of(m.group(0)) + "/…", str(e))


if __name__ == "__main__":
    sys.exit(main())
