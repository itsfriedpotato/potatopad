#!/usr/bin/env python3
"""Run A18 (M's run-A18 brief, 2026-10-27): the Safe batch that approves a KNOWN POST-DEPLOY price venue after the
deploy, or withdraws a known venue (runbook 6.7), built OFFLINE from the known-venue list; verified before signing by
verify_batch.py (kind "price venue"). Python 3 standard library only.

ONE Safe transaction, ONE call, to the predicted QuoteRegistry (`.line.QuoteRegistry`):
  approve   QuoteRegistry.setPriceVenue(<factory>, <kind>, true), for a factory in arc_constants.py KNOWN_VENUES with
            stage POST_DEPLOY only (Aero's full-launch CL factory 0x7F83, kind AERO_LITE_TWAP); a DEPLOY venue is
            bundle 1's, and an unknown factory is never approved by this tool;
  withdraw  QuoteRegistry.setPriceVenue(<factory>, <kind>, false), for any known venue, refused while a live route
            uses it: every quote of the config that the registry admits has its `pricePools` read on chain first (a TWAP
            pool's venue is its `factory()`, a current-price-only pool's is the PoolManager it names). The registry keeps
            pricing a pool on a withdrawn venue (R-QR-3, v2.10: a withdrawal stops NEW registrations only), so a
            withdrawal under a live route would leave a route that can never be re-registered: re-point the route
            first (runbook 6.5).
The kind is the known venue's (bytes32 of its name, as bundle 1 sends setPriceVenue). Nothing is sent by this tool or
any other: approving a venue is M's decision and the Safe's transaction; the signers verify (runbook §3.1).

Why its own tool and not a price_pools.py subcommand: a venue is registry-wide (one factory for every quote), not a
quote's route; its batch is one call with its own refusals (the post-deploy list, and for a withdrawal the live routes
read on chain), and verify_batch.py binds it as its own kind, so neither procedure's rules can leak into the other's.

    python3 tools/deploy-config/venues.py check      --factory 0x7F83… [--withdraw --rpc-url arc] [--config C]
    python3 tools/deploy-config/venues.py bundle     --factory 0x7F83… [--withdraw --rpc-url arc] --out B.json
                                                     [--config C] [--predicted P]
    python3 tools/deploy-config/venues.py evidence   --factory 0x7F83… --rpc-url arc         # runbook 6.7 step 1
    python3 tools/deploy-config/venues.py post-check --factory 0x7F83… --rpc-url arc --quote EURC --pool 0x6f57…
                                                     --twap-window 960 --min-liquidity 1     # runbook 6.7 step 4
The batch's meta.name is `Portal 9 price venue approve <KEY> (runbook 6.7)` (or `withdraw`); `bundle` needs the forge
build for the ABIs (cd contracts-portal9 && forge build), like price_pools.py.
"""
import argparse
import hashlib
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import arc_constants as ac  # noqa: E402
import rpc as rpc_mod  # noqa: E402
import verify_batch as vb  # noqa: E402
from rpc import keccak256, selector  # noqa: E402

APPROVE, WITHDRAW = "approve", "withdraw"
SPV_SIG = "setPriceVenue(address,bytes32,bool)"
PP_SIG = "pricePools(address)"
# ArgusV6Types PricePool: reader, currentPriceOnly, kind, pool, poolId, quoteIsToken0, usdDecimals, twapWindow, minLiquidity
POOL_TYPE = ("tuple", [("reader", ("elem", "address")), ("currentPriceOnly", ("elem", "bool")),
                       ("kind", ("elem", "bytes32")), ("pool", ("elem", "address")), ("poolId", ("elem", "bytes32")),
                       ("quoteIsToken0", ("elem", "bool")), ("usdDecimals", ("elem", "uint8")),
                       ("twapWindow", ("elem", "uint32")), ("minLiquidity", ("elem", "uint128"))])
EIP1167 = "0x363d3d373d3d3d363d73{}5af43d82803e903d91602b57fd5bf3"


def venue_for(factory, action):
    """The known venue a batch may name for `action`, or Refused: approve a POST-DEPLOY one only; withdraw any known
    one (its live routes are checked on chain, `live_routes_on`)."""
    v = ac.known_venue(factory)
    if v is None:
        raise vb.Refused(f"{factory!r} is not a known price venue (arc_constants KNOWN_VENUES: "
                         + ", ".join(f"{x['key']} {x['factory']} ({x['stage']})" for x in ac.KNOWN_VENUES) + ")")
    if action == APPROVE and v["stage"] != ac.POST_DEPLOY:
        raise vb.Refused(f"{v['key']} {v['factory']} is a DEPLOY venue (bundle 1 approves it); this batch approves a "
                         "known POST-DEPLOY venue only (runbook 6.7)")
    if action not in (APPROVE, WITHDRAW):
        raise vb.Refused(f"unknown action {action!r}")
    return v


def batch_name(v, action):
    return f"Portal 9 price venue {action} {v['key']} (runbook 6.7)"


def expected_call(predicted, sigs, v, action):
    """(QuoteRegistry, setPriceVenue(factory, bytes32(kind), approve)): the one call, from the known list."""
    qr = (predicted.get("line") or {}).get("QuoteRegistry")
    if not qr:
        raise vb.Refused("the predicted file has no line.QuoteRegistry")
    return qr, vb.calldata(sigs, SPV_SIG, [vb.lo(v["factory"]), vb.b32(v["kind"]), action == APPROVE])


def _call(rpc, to, data):
    r = rpc.call("eth_call", [{"to": to, "data": data}, "latest"], cache=False) or "0x"
    return bytes.fromhex(r[2:])


def live_routes_on(rpc, cfg, predicted, factory):
    """Every (quote, pool) of a live route on `factory`: for each quote of the config the registry admits, its
    pricePools read on chain; a current-price-only (v4) pool's venue is the PoolManager it names, a TWAP pool's its
    factory(). The config's quotes are every quote the tooling can admit (price_pools.py builds admissions from them);
    a basket has no pools of its own."""
    qr = (predicted.get("line") or {}).get("QuoteRegistry")
    if not qr:
        raise vb.Refused("the predicted file has no line.QuoteRegistry: the live routes cannot be read")
    out = []
    for name, q in (cfg.get("quotes") or {}).items():
        a = vb.lo(q.get("address"))
        if q.get("isUsd"):
            continue
        adm = _call(rpc, qr, selector("admitted(address)") + vb.word(a).hex())
        if len(adm) != 32:
            raise vb.Refused(f"QuoteRegistry.admitted({name}) did not answer")
        if not int.from_bytes(adm, "big"):
            continue
        raw = _call(rpc, qr, selector(PP_SIG) + vb.word(a).hex())
        try:
            pools, _band = vb.abicodec.decode([("array", POOL_TYPE, None), ("elem", "uint16")], raw)
        except (ValueError, IndexError) as e:
            raise vb.Refused(f"QuoteRegistry.pricePools({name}) did not decode ({e})")
        for p in pools:
            pool = vb.lo(p["pool"] if isinstance(p["pool"], str) else "0x" + bytes(p["pool"]).hex())
            if p["currentPriceOnly"]:
                venue = pool  # a v4 entry's `pool` is the PoolManager
            else:
                f = _call(rpc, pool, selector("factory()"))
                if len(f) != 32:
                    raise vb.Refused(f"{name}'s route pool {pool} answers no factory(): cannot tell its venue")
                venue = "0x" + f[12:].hex()
            if venue == vb.lo(factory):
                out.append((name, pool))
    return out


def check(cfg, predicted, factory, action, rpc=None):
    """Every rule; returns the venue row. A withdrawal needs `rpc` (the live routes are read on chain)."""
    v = venue_for(factory, action)
    if action == WITHDRAW:
        if rpc is None:
            raise vb.Refused("a withdrawal reads every admitted quote's live pricePools on chain first: pass --rpc-url arc")
        live = live_routes_on(rpc, cfg, predicted, v["factory"])
        if live:
            raise vb.Refused(f"{v['key']} {v['factory']} is used by a live route: "
                             + ", ".join(f"{q} pool {p}" for q, p in live)
                             + " (re-point each route first, runbook 6.5; a withdrawal never strands a route)")
    return v


def build(cfg, predicted, factory, action, predicted_path, rpc=None):
    v = check(cfg, predicted, factory, action, rpc)
    sigs = vb.sig_index(vb.abi_index())
    qr, data = expected_call(predicted, sigs, v, action)
    desc = (f"Portal 9 price venue {action} (run A18, runbook 6.7): QuoteRegistry.setPriceVenue({v['factory']}, "
            f"bytes32(\"{v['kind']}\"), {str(action == APPROVE).lower()}): {v['key']}, a known "
            f"{v['stage'].replace('_', '-')} venue of the {v['kind']} kind (reader {v['reader']}; arc_constants KNOWN_VENUES"
            f", pinned at block {ac.PIN_VENUES_BLOCK:,}: factory code {v['factoryCodeHash'][:18]}…"
            + (f", pool implementation {v['poolImplementation']}, pool code {v['poolCodeHash'][:18]}…"
               if v['poolImplementation'] else "")
            + "). Execute only after M decided and the evidence of runbook 6.7 step 1 is recorded; verify with "
            "verify_batch.py before signing.")
    batch = {
        "version": "1.0", "chainId": str(cfg["chainId"]), "createdAt": 0,
        "meta": {"name": batch_name(v, action), "description": desc, "txBuilderVersion": "1.16.5",
                 "createdFromSafeAddress": cfg["addresses"]["safe"], "createdFromOwnerAddress": ""},
        "transactions": [{"to": qr, "value": "0", "data": data}],
    }
    with open(predicted_path, "rb") as f:
        batch["meta"]["portal9PredictedSha256"] = hashlib.sha256(f.read()).hexdigest()  # AF-93
    import price_pools  # noqa: E402  (the Transaction Builder checksum, one definition)
    batch["meta"]["checksum"] = price_pools.deploy_tool().tx_builder_checksum(batch)
    return batch, [f"QuoteRegistry.setPriceVenue({v['key']} {v['factory']}, {v['kind']}, "
                   f"{str(action == APPROVE).lower()}) (R-QR-3; runbook 6.7)"]


def evidence(rpc, v):
    """Runbook 6.7 step 1: the venue's pins read live, each against arc_constants KNOWN_VENUES (read-only). Returns
    (lines, problems)."""
    lines, bad = [], []

    def code_hash(a):
        c = rpc.call("eth_getCode", [a, "latest"], cache=False) or "0x"
        return "0x" + keccak256(bytes.fromhex(c[2:])).hex(), len(c) // 2 - 1

    def same(what, got, want):
        ok = str(got).lower() == str(want).lower()
        lines.append(f"  {what}: {got} {'= the pin' if ok else '!= the pin ' + str(want)}")
        if not ok:
            bad.append(f"{what} is {got}, not the pinned {want}")
    h, n = code_hash(v["factory"])
    same(f"factory {v['factory']} runtime code hash ({n} bytes)", h, v["factoryCodeHash"])
    if v["poolImplementation"]:
        r = _call(rpc, v["factory"], selector("poolImplementation()"))
        same("poolImplementation()", "0x" + r[12:].hex() if len(r) == 32 else "(no answer)", v["poolImplementation"])
        h, n = code_hash(v["poolImplementation"])
        same(f"pool implementation runtime code hash ({n} bytes)", h, v["poolImplementationCodeHash"])
        clone = EIP1167.format(v["poolImplementation"][2:].lower())
        same("the EIP-1167 clone of that implementation (every pool's code)",
             "0x" + keccak256(bytes.fromhex(clone[2:])).hex(), v["poolCodeHash"])
        r = _call(rpc, v["factory"], selector("tickSpacings()"))
        try:
            got = [int(x) for x in vb.abicodec.decode([("array", ("elem", "int24"), None)], r)[0]]
        except (ValueError, IndexError):
            got = "(no answer)"
        same("tickSpacings()", got, v["tiers"])
    return lines, bad


def post_check(rpc, cfg, predicted, v, quote, pool, window, min_liquidity, sigs):
    """Runbook 6.7 step 4, read-only: priceVenues(factory) is (true, kind), and setPricePools(quote, [the pool on the
    venue], 0) passes in an eth_call from the Safe (the registry's _validatePool and the reader's confirm against the
    factory), sending nothing."""
    qr = predicted["line"]["QuoteRegistry"]
    r = _call(rpc, qr, selector("priceVenues(address)") + vb.word(v["factory"]).hex())
    approved, kind = (int.from_bytes(r[:32], "big") == 1, "0x" + r[32:64].hex()) if len(r) == 64 else (False, None)
    if not approved or kind != vb.b32(v["kind"]):
        raise vb.Refused(f"priceVenues({v['factory']}) is ({approved}, {kind}), not (true, bytes32(\"{v['kind']}\")): the "
                         "approval is not executed, or another kind was set")
    q = (cfg.get("quotes") or {}).get(quote)
    if not isinstance(q, dict):
        raise vb.Refused(f"the config has no quote {quote!r}")
    spec = {"factory": vb.lo(v["factory"]), "pool": vb.lo(pool),
            "v4Key": {"currency0": vb.ZERO, "currency1": vb.ZERO, "fee": 0, "tickSpacing": 0, "hooks": vb.ZERO},
            "twapWindow": int(window), "minLiquidity": int(min_liquidity)}
    data = vb.calldata(sigs, vb.PPS_SIG, [vb.lo(q["address"]), [spec], 0])
    try:
        rpc.call("eth_call", [{"from": cfg["addresses"]["safe"], "to": qr, "data": data}, "latest"], cache=False)
    except rpc_mod.RpcError as e:
        raise vb.Refused(f"setPricePools({quote}, [{pool} on {v['key']}], 0) does not pass in an eth_call from the Safe: "
                         f"{e}")
    return approved, kind


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    for name in ("check", "bundle", "evidence", "post-check"):
        p = sub.add_parser(name)
        p.add_argument("--factory", required=True, help="a known venue's factory (arc_constants KNOWN_VENUES)")
        p.add_argument("--config", default=vb.CONFIG)
        p.add_argument("--predicted", default=vb.PREDICTED)
        p.add_argument("--rpc-url", type=rpc_mod.rpc_arg, help="`arc` (ARC_RPC_URL; AF-13): a withdrawal, evidence, "
                                                              "post-check")
        if name in ("check", "bundle"):
            p.add_argument("--withdraw", action="store_true", help="setPriceVenue(factory, kind, false)")
        if name == "bundle":
            p.add_argument("--out", required=True)
        if name == "post-check":
            p.add_argument("--quote", required=True)
            p.add_argument("--pool", required=True)
            p.add_argument("--twap-window", type=int, required=True)
            p.add_argument("--min-liquidity", type=int, required=True)
    a = ap.parse_args(argv)
    try:
        cfg = vb.load(a.config)
        rehearsal = vb.is_rehearsal(cfg)
        rpc = vb.make_rpc(a.rpc_url, rehearsal) if a.rpc_url else None
        action = WITHDRAW if getattr(a, "withdraw", False) else APPROVE
        if a.cmd == "evidence":
            v = ac.known_venue(a.factory)
            if v is None:
                raise vb.Refused(f"{a.factory!r} is not a known price venue")
            if rpc is None:
                raise vb.Refused("evidence reads the chain: pass --rpc-url arc")
            lines, bad = evidence(rpc, v)
            print(f"price venue {v['key']} {v['factory']} ({v['stage']}, {v['kind']}): its pins read live")
            print("\n".join(lines))
            print("evidence: " + ("MATCHES every pin" if not bad else "REFUSED: " + "; ".join(bad)))
            return 1 if bad else 0
        # the predicted file names the QuoteRegistry: a withdrawal's live reads, the bundle and the post-check need it
        predicted = vb.load(a.predicted) if os.path.exists(a.predicted) or a.cmd != "check" else {}
        if a.cmd == "check":
            v = check(cfg, predicted, a.factory, action, rpc)
            print(f"price venue {action} {v['key']} {v['factory']} ({v['kind']}): every rule holds"
                  + (" (no live route uses it)" if action == WITHDRAW else " (a known post-deploy venue)"))
            return 0
        if a.cmd == "post-check":
            v = ac.known_venue(a.factory)
            if v is None:
                raise vb.Refused(f"{a.factory!r} is not a known price venue")
            if rpc is None:
                raise vb.Refused("post-check reads the chain: pass --rpc-url arc")
            post_check(rpc, cfg, predicted, v, a.quote, a.pool, a.twap_window, a.min_liquidity,
                       vb.sig_index(vb.abi_index()))
            print(f"post-check: priceVenues({v['factory']}) = (true, {v['kind']}); setPricePools({a.quote}, [{a.pool}], 0) "
                  "passes in an eth_call from the Safe (nothing sent)")
            return 0
        if not cfg.get("addresses", {}).get("safe"):
            raise vb.Refused("addresses.safe is null")
        batch, notes = build(cfg, predicted, a.factory, action, a.predicted, rpc)
        with open(a.out, "w") as f:
            json.dump(batch, f, indent=2)
            f.write("\n")
        md = a.out[:-5] + ".md" if a.out.endswith(".json") else a.out + ".md"
        with open(md, "w") as f:
            f.write(f"# {batch['meta']['name']}: per-transaction notes\n\n{batch['meta']['description']}\n\n"
                    "| # | To | Selector | What |\n|---|---|---|---|\n")
            for i, (t, n) in enumerate(zip(batch["transactions"], notes)):
                f.write(f"| {i + 1} | `{t['to']}` | `{t['data'][:10]}` | {n} |\n")
        print(f"wrote {a.out} (1 call, checksum {batch['meta']['checksum']}) and {md}; next: verify_batch.py anchors / "
              "verify (runbook 3.1), then the Safe (M's decision; nothing is sent here)")
        return 0
    except (vb.Refused, rpc_mod.RpcError, OSError, ValueError, KeyError) as e:
        print(f"price-venue REFUSED: {e}")
        return 1


if __name__ == "__main__":
    sys.exit(main())
