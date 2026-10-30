#!/usr/bin/env python3
"""Run A12 (M, 2026-10-25): a Safe batch that admits a quote later or changes a quote's price pools, built OFFLINE from a
config and checked against the registry's rules; verified before signing by verify_batch.py (kind "price pools").

Two procedures use it (runbook 6.4 and 6.5):
  - 6.4, the WETH admission: when a read-only re-measure shows WETH's pool passes R-QR-4 with at least 1.5x headroom,
    `bundle --quote WETH --admit`: admitQuote(WETH, TOKEN, isUsd false, minCrankRaw, flags) then setPricePools(WETH,
    pools, band), the arguments from the re-measured temp config (`--config`), as bundle 1 would have sent them.
  - 6.5, adding or replacing a price pool of an admitted quote: `bundle --quote <Q>`: setPricePools(Q, pools, band)
    from the temp config measure.py wrote with the proposed ROUTES.

NO transaction is sent by this tool or any other: adding a pool stays a Safe decision (M rules; the signers verify).
The batch is the Safe Transaction Builder's schema (as tools/portal9-deploy writes it: to / value / data, meta.name
`Portal 9 price pools <Q> (runbook 6.4|6.5)`, meta.checksum the Builder's, meta.portal9PredictedSha256 the predicted
file's, AF-93). Every rule verify_batch.py checks is checked here first (`check`): 1 to 3 pools, the primary a TWAP, at
most one v4 pool, never a v4 pool next to two TWAPs, every TWAP window >= 600 s, band 0 for one pool and in (0, 10,000]
for more, minLiquidity > 0, no duplicate; for --admit the quote has admitAtDeploy false (bundle 1 did not admit it).

    python3 tools/deploy-config/price_pools.py check  --config TEMP.json --quote WETH [--admit]
    python3 tools/deploy-config/price_pools.py bundle --config TEMP.json --quote WETH [--admit] --out B.json
                                               [--predicted docs/portal9/deploy/portal9-predicted-addresses.json]
Needs the forge build for the ABIs (cd contracts-portal9 && forge build), like verify_batch.py. Stdlib only.
"""
import argparse
import hashlib
import importlib.machinery
import importlib.util
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)
import verify_batch as vb  # noqa: E402

TOOL = os.path.join(REPO, "tools", "portal9-deploy")


def deploy_tool():
    """tools/portal9-deploy as a module (its Transaction Builder checksum, one definition)."""
    ld = importlib.machinery.SourceFileLoader("p9d", TOOL)
    m = importlib.util.module_from_spec(importlib.util.spec_from_loader("p9d", ld))
    ld.exec_module(m)
    return m


def check(cfg, quote, admit):
    """Every offline rule; returns the quote's config block. Raises verify_batch.Refused with the first list of problems.
    Run A21 (T2): the config's quotes are the committed deploy config's (each address and decimals)."""
    import arc_constants  # noqa: E402
    bad = arc_constants.quote_identity_problems(cfg)
    if bad:
        raise vb.Refused("the config's quotes are not the committed deploy config's (run A21, T2): " + "; ".join(bad))
    q = (cfg.get("quotes") or {}).get(quote)
    if not isinstance(q, dict):
        raise vb.Refused(f"the config has no quote {quote!r} (quotes: {sorted(cfg.get('quotes') or {})})")
    if q.get("isUsd"):
        raise vb.Refused(f"{quote} is the USD quote: it has no price pools (UsdQuoteHasNoPools)")
    if admit and q.get("admitAtDeploy"):
        raise vb.Refused(f"{quote} has admitAtDeploy true: bundle 1 admitted it; --admit is for a quote admitted later "
                         "(admitAtDeploy false, notAdmittedReason)")
    if not admit and not q.get("admitAtDeploy"):
        raise vb.Refused(f"{quote} has admitAtDeploy false: setPricePools reverts NotAdmitted; pass --admit (runbook 6.4)")
    bad = vb.pool_rule_problems(q.get("pricePools") or [], q.get("maxDeviationBps"))
    if bad:
        raise vb.Refused(f"{quote}'s pools break the registry's rules: " + "; ".join(bad))
    bad = vb.pool_venue_problems(q.get("pricePools") or [])  # run A18: known venues only (a post-deploy one allowed)
    if bad:
        raise vb.Refused(f"{quote}'s pools are not on known price venues of their kinds: " + "; ".join(bad))
    for k in ("address", "minCrankRaw", "flags", "decimals"):
        if k not in q:
            raise vb.Refused(f"quotes.{quote}.{k} is missing")
    return q


def build(cfg, predicted, quote, admit, predicted_path, config_path):
    q = check(cfg, quote, admit)
    cfg_sha = vb.file_sha256(config_path)  # run A21 (T2): the batch names the config it was built from
    sigs = vb.sig_index(vb.abi_index())
    calls = vb.expected_pricepools(cfg, predicted, sigs, quote, admit)
    qr = predicted["line"]["QuoteRegistry"]
    pools = q["pricePools"]
    desc = (f"Portal 9 price pools for {quote} (run A12, runbook {'6.4' if admit else '6.5'}): "
            + (f"QuoteRegistry.admitQuote({quote}, TOKEN, isUsd=false, minCrankRaw={q['minCrankRaw']}, "
               f"flags={q['flags']}), then " if admit else "")
            + f"QuoteRegistry.setPricePools({quote}, {len(pools)} pool(s), band {q['maxDeviationBps']} bps): "
            + "; ".join(f"[{p['venue']} {p['pool'] if int(p['pool'], 16) else 'v4 ' + p.get('poolId', '')} window "
                        f"{p['twapWindow']} s minLiquidity {p['minLiquidity']}]" for p in pools)
            + f". Built from the re-measured config measured at block {cfg.get('measuredAtBlock')} "
            f"(file sha256 {cfg_sha}). Execute only after M "
            "ruled on the admission table (runbook 6.5 step 3); verify with verify_batch.py before signing.")
    batch = {
        "version": "1.0", "chainId": str(cfg["chainId"]), "createdAt": 0,
        "meta": {"name": f"Portal 9 price pools {quote} (runbook {'6.4' if admit else '6.5'})", "description": desc,
                 "txBuilderVersion": "1.16.5", "createdFromSafeAddress": cfg["addresses"]["safe"],
                 "createdFromOwnerAddress": ""},
        "transactions": [{"to": qr, "value": "0", "data": d} for _, d in calls],
    }
    with open(predicted_path, "rb") as f:
        batch["meta"]["portal9PredictedSha256"] = hashlib.sha256(f.read()).hexdigest()  # AF-93
    batch["meta"]["portal9ConfigSha256"] = cfg_sha  # run A21 (T2): verify_batch requires --config to be this file
    batch["meta"]["checksum"] = deploy_tool().tx_builder_checksum(batch)
    notes = ([f"{quote}: QuoteRegistry.admitQuote (R-QR-1; minCrankRaw {q['minCrankRaw']}, flags {q['flags']})"] if admit
             else []) + [f"{quote}: QuoteRegistry.setPricePools ({len(pools)} pool(s), band {q['maxDeviationBps']} bps; "
                         "R-QR-3 / R-QR-4)"]
    return batch, notes


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    for name in ("check", "bundle"):
        p = sub.add_parser(name)
        p.add_argument("--config", required=True, help="the re-measured (temp) config with the proposed pools")
        p.add_argument("--quote", required=True)
        p.add_argument("--admit", action="store_true", help="runbook 6.4: admitQuote first (a quote admitted later)")
        if name == "bundle":
            p.add_argument("--predicted", default=vb.PREDICTED)
            p.add_argument("--out", required=True)
    a = ap.parse_args(argv)
    try:
        cfg = vb.load(a.config)
        if "_standIns" in cfg and a.cmd == "bundle":
            print("note: a rehearsal config (_standIns)")
        if a.cmd == "check":
            q = check(cfg, a.quote, a.admit)
            print(f"price pools {a.quote}: {len(q['pricePools'])} pool(s), band {q['maxDeviationBps']} bps, "
                  f"{'admitQuote + ' if a.admit else ''}setPricePools: every registry rule holds (offline)")
            return 0
        predicted = vb.load(a.predicted)
        if not cfg.get("addresses", {}).get("safe"):
            raise vb.Refused("addresses.safe is null")
        batch, notes = build(cfg, predicted, a.quote, a.admit, a.predicted, a.config)
        with open(a.out, "w") as f:
            json.dump(batch, f, indent=2)
            f.write("\n")
        md = a.out[:-5] + ".md" if a.out.endswith(".json") else a.out + ".md"
        with open(md, "w") as f:
            f.write(f"# {batch['meta']['name']}: per-transaction notes\n\n{batch['meta']['description']}\n\n"
                    "| # | To | Selector | What |\n|---|---|---|---|\n")
            for i, (t, n) in enumerate(zip(batch["transactions"], notes)):
                f.write(f"| {i + 1} | `{t['to']}` | `{t['data'][:10]}` | {n} |\n")
        print(f"wrote {a.out} ({len(batch['transactions'])} call(s), checksum {batch['meta']['checksum']}) and {md}; "
              "next: verify_batch.py anchors / verify (runbook 3.1), then the Safe (M's decision; nothing is sent here)")
        return 0
    except (vb.Refused, OSError, ValueError, KeyError) as e:
        print(f"price-pools REFUSED: {e}")
        return 1


if __name__ == "__main__":
    sys.exit(main())
