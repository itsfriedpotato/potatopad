#!/usr/bin/env python3
"""Portal 9 R10 (E1h): Portal 8's crank history replayed under the PRD crank rules (R-EX-2, DEC-1 option C).

R10b (v2.14, P4b F-1): the default rules are v2.14, ONE BUCKET LEVEL PER GROUP. cap_g = CAP x share_g (a group under
the $1 floor counts 0, so the other gets all of CAP); each level refills at cap_g / window per block, never above cap_g
(a level above a new, smaller cap_g is cut to it, never raised); a group's allowance is its own level and its charge
comes off it; fairQ is the quote for cap_g. As in the executor, both levels are stored (with the shared refill stamp)
only when a group executes. --rules v2.13 (one shared level, allowance = level x share) and --rules v2 are kept for
comparison. The per-crank replay takes the shares from the launch's allocation (constant), so there the levels never
move against each other; the keeper simulation takes them from the simulated budgets at each call's start.

Offline, Python 3 standard library only. Reads a Portal 8 log directory in the compact format of Andrew's
crank_replay package ({"a","t","d","b","x","i"} per log): launched.json, bundles.json, state.json (or config.json),
logs_burnx.json, logs_liqx.json, logs_lockx.json, logs_hook.json, logs_locker.json.

Two measurements:

1. PER-CRANK REPLAY. Every historical Portal 8 crank (burn / lock -> group BUY, liquidity -> group LIQUIDITY) is evaluated
   at its block, on the price path rebuilt from logs, under the rules, in R-EX-2's order DUST -> RATE -> ROOM -> BUCKET.
   An executed crank writes the anchor, the group's rate stamp and the bucket (charged for the size the rules allow).
   --rules v2 reproduces the 10-02 audit's v2 rules (floor on the computed size, BUCKET against `full`, the swap share
   at spot, allowance from the level now) so the model can be checked against its 21.9% before v2.13 is read.
2. KEEPER SIMULATION (bucket waits). Each launch's taxed volume (the hook's fee events) becomes Portal 9 lane income
   (gross x max(tax, 1%) per leg, minus the treasury, split by the launch's allocation). A keeper calls crank(token)
   every K blocks while a group budget is >= the $1 floor. ROOM is not modelled here (the price path is Portal 8's), so
   this isolates what the BUCKET costs: a group is "bucket-bound" when its budget is >= the floor and the bucket
   skipped it or cut its size below what its budget and the move-fit allow. A wait is a run of consecutive bucket-bound
   keeper calls; it ends when the group is no longer bucket-bound.

Price path (as Andrew's crank_replay.py): constant own-position L between the locker's PrincipalAdded events; taxed
swaps from QuoteFeeTaken (gross = fee / (tax + 1% Portal 8 base)); cranks from the executor events; the opening buy
from bundles; every burn / lock event's recorded tickBefore / tickAfter re-anchors the path.

Limits: a replay of what Portal 8 did, not a simulation of Portal 9 (a skipped crank would have changed the later path
and the keeper would have retried); group shares for the allowance come from the launch's ALLOCATION, not the live
budgets; Portal 8's taxes are clamped to Portal 9's 1-10% per leg; non-USDC quotes need a price (see --price).

Usage: replay_v213.py DATADIR [--rules v2.14|v2.13|v2] [--step 10] [--move 100] [--minfill 5000] [--window 1200]
                      [--sim] [--pin BLOCK] [--price QUOTE=USD]
DATADIR holds state.json (Andrew's eth_call snapshot) or config.json (the R10 chain rebuild; quote decimals read from
chain). Quotes other than USDC are skipped unless --price gives them a USD price.
"""
import argparse
import json
import math
import os
import sys
from collections import Counter, defaultdict

T_BURNED = "0xad94da08392f3fbbc687c319d3f5d6ffb4fa6bf86b12df0f0ff0b197aecec1b7"
T_LIQADD = "0xe8c3082f5cfb98cf33196f73ca07b31d35adbb564cacdcc18f39cd55e086285d"
T_LOCKED = "0xe26be51ce9eacc186fa8697e955120c5027b428f4c568bd31176327cee1ca087"
T_FEE = "0x3c0e4e50fe4f6df27e2e086b4c492f4ae3b80628ceb13ebb8cb556112be930ea"
USDC = "0x3600000000000000000000000000000000000000"
LN = math.log(1.0001)
BLOCK_S = 0.508
REASONS = ("DUST", "RATE", "ROOM", "BUCKET")


def words(d):
    d = d[2:]
    return [int(d[i:i + 64], 16) for i in range(0, len(d), 64)]


def sgn(x):
    return x - (1 << 256) if x >> 255 else x


def ad(t):
    return "0x" + t[-40:]


def sqrt_at(tick):
    return 1.0001 ** (tick / 2.0)


def tick_of(sqrtp):
    return math.floor(2.0 * math.log(sqrtp) / LN + 1e-9)


def theta(b_bps, s_bps):
    tb = min(max(b_bps, 100), 1000) / 1e4
    ts = min(max(s_bps, 100), 1000) / 1e4
    # rounded down, as the executor's _theta
    return math.floor(math.log(1.0 / ((1 - tb) * (1 - ts))) / LN + 1e-12)


class Rules:
    def __init__(self, a):
        self.v2 = a.rules == "v2"
        self.split = a.rules == "v2.14"  # one bucket level per group (v2.14, P4b F-1)
        self.step = a.step
        self.move = a.move
        self.k = a.move // a.step
        self.minfill = a.minfill / 1e4
        self.window = a.window
        self.mf = 1.0001 ** (a.move / 2.0)  # moveFactor: sqrt-price ratio of MAX_MOVE ticks


def group_caps(cap, b_buy, b_liq, floor):
    """v2.14: cap_g = CAP x share_g, a group under the floor counting 0 (budgets or allocation weights)."""
    b_buy = 0.0 if b_buy < floor else b_buy
    b_liq = 0.0 if b_liq < floor else b_liq
    t = b_buy + b_liq
    return (0.0, 0.0) if t <= 0 else (cap * b_buy / t, cap * b_liq / t)


def levels_now(stored, caps, lvl_block, b, window):
    """v2.14: each level refilled at cap_g / window per block and cut to cap_g; full at cap_g when never written."""
    if lvl_block is None:
        return dict(caps)
    return {g: min(caps[g], stored[g] + caps[g] * (b - lvl_block) / window) for g in ("BUY", "LIQ")}


def bucket_quote(y, ticks):
    return y * (1.0001 ** (ticks / 2.0) - 1.0) if ticks > 0 else 0.0


def charge_of(y, q):
    return 2.0 * math.log(1.0 + q / y) / LN if q > 0 else 0.0


def swap_share(budget, u, lo):
    # R-EX-0 / R-EX-4: 1 - the position's quote share at u, by value; hi is effectively infinite for a launch range
    if u <= lo:
        return budget
    vq, vt = u - lo, u
    return budget * vt / (vq + vt)


def planned_up(lq, u0, lo, budget, cap_up):
    # v2.13 Q-4: the u where L*(u - u0) == swap_share(budget, u), at most cap_up
    if cap_up <= u0:
        return u0
    if lq * (cap_up - u0) <= swap_share(budget, cap_up, lo):
        return cap_up
    a, b = u0, cap_up
    for _ in range(60):
        m = (a + b) / 2
        if lq * (m - u0) < swap_share(budget, m, lo):
            a = m
        else:
            b = m
    return b


def load(datadir, pin=None):
    def ld(n):
        d = json.load(open(os.path.join(datadir, n)))
        if pin is not None and isinstance(d, list):
            d = [x for x in d if x["b"] <= pin]
        return d

    launched = ld("launched.json")
    if pin is not None:
        launched = {k: v for k, v in launched.items() if v["block"] <= pin}
    if os.path.exists(os.path.join(datadir, "state.json")):
        st = ld("state.json")
        state = st["state"] if "state" in st else st
    else:
        # config.json from the chain rebuild: the fields at Andrew's pin (or the fork pin for later launches)
        state = {}
        for tok, c in ld("config.json")["tokens"].items():
            f = dict(c.get("atAndrewPin") or {})
            f.update({k: v for k, v in (c.get("atForkPin") or {}).items() if k != "p.liq" or not f})
            f["t.totalSupply"] = 10 ** 27
            if "quoteDecimals" in f:
                f["q.decimals"] = f["quoteDecimals"]
            state[tok] = f
    bundles = ld("bundles.json")
    ev = defaultdict(list)
    for l in ld("logs_burnx.json"):
        if l["t"][0] == T_BURNED:
            w = words(l["d"])
            ev[ad(l["t"][1])].append((l["b"], l["i"], "burn", dict(q=w[0], tok=w[1], tb=sgn(w[2]), ta=sgn(w[3]))))
    for l in ld("logs_liqx.json"):
        if l["t"][0] == T_LIQADD:
            w = words(l["d"])
            ev[ad(l["t"][1])].append((l["b"], l["i"], "liq", dict(q=w[0], tok=w[1], dl=w[2], tb=None, ta=None)))
    tokens = sorted(ev.keys())
    for l in ld("logs_lockx.json"):
        if l["t"][0] == T_LOCKED and ad(l["t"][1]) in ev:
            w = words(l["d"])
            ev[ad(l["t"][1])].append((l["b"], l["i"], "lock", dict(q=w[0], tok=w[1], tb=sgn(w[3]), ta=sgn(w[4]))))
    hook_of = {launched[t]["hook"]: t for t in tokens}
    locker_of = {launched[t]["locker"]: t for t in tokens}
    fees = defaultdict(list)  # every launch with fee events (for the keeper simulation, all launches)
    hook_all = {v["hook"]: k for k, v in launched.items()}
    for l in ld("logs_hook.json"):
        if l["t"][0] == T_FEE and l["a"] in hook_all:
            w = words(l["d"])
            e = (l["b"], l["i"], "fee", dict(fee=w[0], sur=w[1], isBuy=bool(w[3])))
            fees[hook_all[l["a"]]].append(e)
            if l["a"] in hook_of:
                ev[hook_of[l["a"]]].append(e)
    padd = defaultdict(list)
    locker_all = {v["locker"]: k for k, v in launched.items()}
    for l in ld("logs_locker.json"):
        if l["a"] in locker_all:
            w = words(l["d"])
            e = (l["b"], l["i"], "padd", dict(lb=w[0], la=w[1]))
            padd[locker_all[l["a"]]].append(e)
            if l["a"] in locker_of:
                ev[locker_of[l["a"]]].append(e)
    return launched, state, bundles, ev, tokens, fees, padd


def quote_meta(st, prices):
    qa = st.get("e.quoteAsset", USDC).lower()
    dec = int(st.get("q.decimals", 6))
    price = prices.get(qa, 1.0 if qa == USDC else None)
    return qa, dec, price


class Path:
    """Andrew's constant-L path, in pool orientation; `u()` is the buy-direction sqrt price, `y()` the own depth."""

    def __init__(self, info, st, bundle):
        self.q0 = bool(int(st["h.quoteIsToken0"]))
        self.rb = (int(st["h.buyTaxBps"]) + 100) / 1e4
        self.rs = (int(st["h.sellTaxBps"]) + 100) / 1e4
        ts = info["tickStart"]
        seed = float(int(st["t.totalSupply"]))
        if self.q0:
            self.L = seed / (sqrt_at(ts) - sqrt_at(-887200))
        else:
            self.L = seed / (1.0 / sqrt_at(ts) - 1.0 / sqrt_at(887200))
        self.sp = sqrt_at(ts)
        self.lo = (1.0 / sqrt_at(ts)) if self.q0 else sqrt_at(ts)
        if bundle and int(bundle.get("tokensOut", 0)):
            self.token_out(float(int(bundle["tokensOut"])))

    def token_out(self, amt):
        self.sp = self.sp - amt / self.L if self.q0 else 1.0 / (1.0 / self.sp - amt / self.L)

    def quote_in(self, amt):
        self.sp = 1.0 / (1.0 / self.sp + amt / self.L) if self.q0 else self.sp + amt / self.L

    def quote_out(self, amt):
        self.sp = 1.0 / (1.0 / self.sp - amt / self.L) if self.q0 else self.sp - amt / self.L

    def up_tick(self, t):
        return -t if self.q0 else t

    def u(self):
        return 1.0 / self.sp if self.q0 else self.sp

    def y(self):
        return self.L * self.u()


def replay(a, launched, state, bundles, ev, tokens, prices):
    R = Rules(a)
    out = dict(n=0, skip=Counter(), by_group=Counter(), exec_group=Counter(), skip_group=Counter(), launches=0,
               unpriced=0, bucket_skips_by_tax=Counter(), rows=[])
    for tok in tokens:
        info, st = launched[tok], state[tok]
        qa, dec, price = quote_meta(st, prices)
        if price is None:
            out["unpriced"] += len([e for e in ev[tok] if e[2] in ("burn", "liq", "lock")])
            continue
        out["launches"] += 1
        floor = 10 ** dec / price  # $1 in raw quote units
        P = Path(info, st, bundles.get(tok))
        cap = theta(int(st["h.buyTaxBps"]), int(st["h.sellTaxBps"])) / 2.0
        sb = int(st["e.burnBps"]) + int(st["e.lockBps"])
        sl = int(st["e.liquidityBps"])
        ref = float(info["tickStart"])
        refb = info["block"]
        open_block = info["block"]
        level, lvl_block, never = cap, None, True
        # v2.14: shares from the allocation (as v2.13's allowance), so cap_g is constant per launch here
        caps = dict(zip(("BUY", "LIQ"), group_caps(cap, sb, sl, 1))) if sb + sl > 0 else {"BUY": cap, "LIQ": cap}
        stored = dict(caps)
        last = {"BUY": -10 ** 9, "LIQ": -10 ** 9}
        anchor_u, anchor_b = None, None
        for (b, i, kind, p) in sorted(ev[tok], key=lambda e: (e[0], e[1])):
            if kind == "padd":
                P.L = float(p["la"])
                continue
            tick_before = tick_of(P.sp)
            if kind in ("burn", "lock") and p["tb"] is not None:
                P.sp = sqrt_at(p["tb"] + 0.5)
                tick_before = p["tb"]
            if b != open_block:  # R-HOOK-8: first swap of the block, before the pool moves
                w = R.step * (b - refb)
                ref = min(max(tick_before, ref - w), ref + w)
                refb = b
                open_block = b
            if kind == "fee":
                if p["isBuy"]:
                    gross = p["fee"] / P.rb
                    P.quote_in(max(0.0, gross - p["fee"] - p["sur"]))
                else:
                    P.quote_out(p["fee"] / P.rs)
                continue
            # ---- a historical crank: evaluate it under the rules
            g = "LIQ" if kind == "liq" else "BUY"
            out["n"] += 1
            out["by_group"][g] += 1
            budget = float(p["q"])
            u = P.u()
            y = P.y()
            why = None
            # bucket refill (lazy, like the executor)
            if not never:
                level = min(cap, level + cap * (b - lvl_block) / R.window)
            lv = levels_now(stored, caps, None if never else lvl_block, b, R.window)
            if budget < floor:
                why = "DUST"
            elif b - last[g] < R.k:
                why = "RATE"
            else:
                eff_up = P.up_tick(ref)
                u_eff = sqrt_at(eff_up)
                anc = anchor_u if anchor_b == b else min(u, u_eff)
                base = min(anc, u)
                bound = base * R.mf
                own, oth = (sb, sl) if g == "BUY" else (sl, sb)
                share = own / (own + oth) if own + oth > 0 else 1.0
                allowance = lv[g] if R.split else level * share
                cap_g = caps[g] if R.split else cap * share
                yref = P.L * base
                bq = bucket_quote(yref, allowance)
                if g == "BUY":
                    swap = budget
                elif R.v2:
                    swap = swap_share(budget, u, P.lo)
                else:
                    cap_up = min(bound, u + bq / P.L)
                    swap = swap_share(budget, planned_up(P.L, u, P.lo, budget, cap_up), P.lo)
                full = min(swap, y * (R.mf - 1.0))
                est = P.L * (bound - u) if bound > u else 0.0
                if bound <= u or full <= 0 or min(full, est) < R.minfill * full:
                    why = "ROOM"
                else:
                    if R.v2:
                        thr = R.minfill * full
                    else:
                        fair = bucket_quote(yref, cap_g)
                        thr = R.minfill * min(full, fair)
                    if bq < thr:
                        why = "BUCKET"
                    else:
                        size = min(full, est, bq)
                        if R.v2 and size < floor:
                            why = "DUST"  # v2: the floor applied to the computed size
                        else:
                            ch = charge_of(yref, size)
                            level = max(0.0, level - ch)
                            lv[g] = max(0.0, lv[g] - ch)
                            stored = lv
                            lvl_block, never = b, False
                            last[g] = b
                            if anchor_b != b:
                                anchor_u, anchor_b = anc, b
            if why:
                out["skip"][why] += 1
                out["skip_group"][(g, why)] += 1
                if why == "BUCKET":
                    out["bucket_skips_by_tax"][(int(st["h.buyTaxBps"]), int(st["h.sellTaxBps"]))] += 1
            else:
                out["exec_group"][g] += 1
            out["rows"].append((tok, b, g, why or "EXEC", budget / floor))
            # the historical crank moves the path (as Portal 8 executed it), then re-anchors on its recorded tick
            if kind == "liq":
                P.token_out(float(p["tok"]))
            else:
                P.quote_in(float(p["q"]))
            if p.get("ta") is not None:
                P.sp = sqrt_at(p["ta"] + 0.5)
    return out


def keeper_sim(a, launched, state, bundles, fees_by_tok, padd_by_tok, prices):
    """Bucket waits: lane income from the launch's taxed volume, a keeper crank(token) every K blocks."""
    R = Rules(a)
    res = dict(launches=0, slowed=0, waits=[], execs=Counter(), bucket_bound_calls=Counter(), longest=None,
               starved=Counter())
    for tok, fl in fees_by_tok.items():
        st = state.get(tok)
        if st is None:
            continue
        qa, dec, price = quote_meta(st, prices)
        if price is None:
            continue
        tr = int(st["e.treasuryBps"]) / 1e4
        ab = (int(st["e.burnBps"]) + int(st["e.lockBps"])) / 1e4
        al = int(st["e.liquidityBps"]) / 1e4
        if ab + al == 0:
            continue
        res["launches"] += 1
        floor = 10 ** dec / price
        tb9 = min(max(int(st["h.buyTaxBps"]), 100), 1000) / 1e4
        ts9 = min(max(int(st["h.sellTaxBps"]), 100), 1000) / 1e4
        cap = theta(int(st["h.buyTaxBps"]), int(st["h.sellTaxBps"])) / 2.0
        info = launched[tok]
        P = Path(info, st, bundles.get(tok))
        evs = sorted(fl + padd_by_tok.get(tok, []), key=lambda e: (e[0], e[1]))
        budget = {"BUY": 0.0, "LIQ": 0.0}
        level, lvl_block = cap, None
        stored = {"BUY": 0.0, "LIQ": 0.0}  # v2.14: both levels, written only by an executed group
        split_block = None
        nxt = None  # next keeper block
        wait_start = {"BUY": None, "LIQ": None}
        slowed = False
        execs = Counter()

        def keeper_call(b):
            nonlocal level, lvl_block, slowed, stored, split_block
            if lvl_block is not None:
                level = min(cap, level + cap * (b - lvl_block) / R.window)
            lvl_block = b
            u, y = P.u(), P.y()
            start_level = level
            sb, sl = budget["BUY"], budget["LIQ"]
            cb, cl = group_caps(cap, sb, sl, floor)  # v2.14: start-of-call shares (Q-B1)
            caps = {"BUY": cb, "LIQ": cl}
            for g in ("BUY", "LIQ"):
                bud = budget[g]
                own, oth = (sb, sl) if g == "BUY" else (sl, sb)
                if oth < floor:
                    oth = 0.0
                bound_bound = False
                if bud >= floor:
                    share = own / (own + oth)
                    lv = levels_now(stored, caps, split_block, b, R.window)
                    allowance = lv[g] if R.split else start_level * share
                    cap_g = caps[g] if R.split else cap * share
                    bq = bucket_quote(y, allowance)
                    if g == "BUY":
                        swap = bud
                    else:
                        cap_up = min(u * R.mf, u + bq / P.L)
                        swap = swap_share(bud, planned_up(P.L, u, P.lo, bud, cap_up), P.lo)
                    full = min(swap, y * (R.mf - 1.0))
                    fair = bucket_quote(y, cap_g)
                    if bq <= 0 or bq < R.minfill * min(full, fair):
                        bound_bound = True
                    else:
                        size = min(full, bq)
                        if size < full:
                            bound_bound = True
                        level = max(0.0, level - charge_of(y, size))
                        lv[g] = max(0.0, lv[g] - charge_of(y, size))
                        stored, split_block = lv, b
                        drawn = size if g == "BUY" else size * bud / swap if swap > 0 else 0.0
                        budget[g] = max(0.0, bud - drawn)
                        execs[g] += 1
                        u2 = u + size / P.L  # the crank lifts the path
                        P.sp = (1.0 / u2) if P.q0 else u2
                        u, y = P.u(), P.y()
                if bound_bound:
                    res["bucket_bound_calls"][g] += 1
                    if wait_start[g] is None:
                        wait_start[g] = b
                    slowed = True
                elif wait_start[g] is not None:
                    res["waits"].append((b - wait_start[g], tok, g))
                    wait_start[g] = None

        for (b, i, kind, p) in evs:
            # keeper calls up to this event, while something is crankable
            while nxt is not None and nxt <= b:
                keeper_call(nxt)
                if budget["BUY"] >= floor or budget["LIQ"] >= floor or any(wait_start.values()):
                    nxt += R.k
                else:
                    nxt = None
            if kind == "padd":
                P.L = float(p["la"])
                continue
            # a taxed swap: Portal 9 income, then the path moves
            rate = P.rb if p["isBuy"] else P.rs
            gross = p["fee"] / rate
            fee9 = gross * (tb9 if p["isBuy"] else ts9)
            inc = fee9 * (1 - tr)
            budget["BUY"] += inc * ab
            budget["LIQ"] += inc * al
            if p["isBuy"]:
                P.quote_in(max(0.0, gross - p["fee"] - p["sur"]))
            else:
                P.quote_out(gross)
            if nxt is None and (budget["BUY"] >= floor or budget["LIQ"] >= floor):
                nxt = b + 1
        # drain after the last event (bounded)
        guard = 0
        while nxt is not None and guard < 100000:
            keeper_call(nxt)
            guard += 1
            if budget["BUY"] >= floor or budget["LIQ"] >= floor:
                nxt += R.k
            else:
                for g in ("BUY", "LIQ"):
                    if wait_start[g] is not None:
                        res["waits"].append((nxt - wait_start[g], tok, g))
                        wait_start[g] = None
                nxt = None
        if slowed:
            res["slowed"] += 1
        for g in ("BUY", "LIQ"):
            res["execs"][g] += execs[g]
            if budget[g] >= floor and execs[g] == 0:
                res["starved"][g] += 1
    if res["waits"]:
        res["longest"] = max(res["waits"])
    return res


def main(argv=None):
    """Exit status (10-08 implementation review, item 6): 1 when the --sim skip ceiling FAILs, else 0. Without --sim
    there is no ceiling to judge, so 0."""
    ap = argparse.ArgumentParser()
    ap.add_argument("datadir")
    ap.add_argument("--rules", default="v2.14", choices=["v2.14", "v2.13", "v2"])
    ap.add_argument("--step", type=int, default=10)
    ap.add_argument("--move", type=int, default=100)
    ap.add_argument("--minfill", type=int, default=5000)
    ap.add_argument("--window", type=int, default=1200)
    ap.add_argument("--price", action="append", default=[], help="QUOTE=USD price for a non-USDC quote")
    ap.add_argument("--sim", action="store_true", help="also run the keeper simulation (bucket waits)")
    ap.add_argument("--pin", type=int, default=None, help="only logs and launches at or before this block")
    a = ap.parse_args(argv)
    prices = {}
    for x in a.price:
        k, v = x.split("=")
        prices[k.lower()] = float(v)
    launched, state, bundles, ev, tokens, fees, padd = load(a.datadir, a.pin)
    r = replay(a, launched, state, bundles, ev, tokens, prices)
    n = r["n"]
    tag = ("pin %s, " % a.pin if a.pin else "") + "rules %s, MAX_STEP %d, MAX_MOVE %d, K %d, MIN_FILL %d, window %d" % (
        a.rules, a.step, a.move, a.move // a.step, a.minfill, a.window)
    print("REPLAY|%s" % tag)
    print("  launches %d, cranks %d (BUY %d, LIQUIDITY %d), unpriced cranks skipped from the count: %d" % (
        r["launches"], n, r["by_group"]["BUY"], r["by_group"]["LIQ"], r["unpriced"]))
    tot = sum(r["skip"].values())
    print("  skipped %d of %d = %.1f%%:  " % (tot, n, 100.0 * tot / n) + ", ".join(
        "%s %d (%.1f%%)" % (k, r["skip"][k], 100.0 * r["skip"][k] / n) for k in REASONS))
    for g in ("BUY", "LIQ"):
        print("  %s: executed %d of %d; skips %s" % (g, r["exec_group"][g], r["by_group"][g], ", ".join(
            "%s %d" % (k, r["skip_group"][(g, k)]) for k in REASONS)))
    if r["bucket_skips_by_tax"]:
        print("  BUCKET skips by launch tax (buy/sell bps): %s" % dict(r["bucket_skips_by_tax"]))
    nonroom = r["skip"]["DUST"] + r["skip"]["RATE"] + r["skip"]["BUCKET"]
    if a.sim:
        s = keeper_sim(a, launched, state, bundles, fees, padd, prices)
        print("SIM|%s" % tag)
        lw = s["longest"]
        print("  launches with lane income %d; slowed by the bucket %d; keeper executions BUY %d, LIQUIDITY %d" % (
            s["launches"], s["slowed"], s["execs"]["BUY"], s["execs"]["LIQ"]))
        print("  bucket-bound keeper calls: BUY %d, LIQUIDITY %d; groups never executed while funded: BUY %d, LIQ %d" % (
            s["bucket_bound_calls"]["BUY"], s["bucket_bound_calls"]["LIQ"], s["starved"]["BUY"], s["starved"]["LIQ"]))
        if lw:
            print("  longest bucket wait: %d blocks = %.1f min (launch %s, group %s)" % (
                lw[0], lw[0] * BLOCK_S / 60, lw[1], lw[2]))
            per_launch = {}
            for (d, t, g) in s["waits"]:
                per_launch[t] = max(per_launch.get(t, 0), d)
            top = sorted(per_launch.items(), key=lambda kv: -kv[1])[:5]
            print("  longest wait per launch (top 5, min): " + "; ".join(
                "%s %.1f" % (t[:10], d * BLOCK_S / 60) for t, d in top))
            over = [d for (d, t, g) in s["waits"] if d * BLOCK_S / 60 > 10]
            print("  waits longer than 10 min: %d (on %d launches)" % (
                len(over), len({t for (d, t, g) in s["waits"] if d * BLOCK_S / 60 > 10})))
        # v2.14 (P4b Q-B3) skip ceiling: all skips <= 12%; DUST + RATE + BUCKET <= 1%; and, v2.15 (P4c Q-C3),
        # launches with a bucket wait longer than 10 min <= 5% of launches with lane income. Every slowed launch is
        # still reported (the SIM line above and `slowed any` below).
        c1, c2 = 100.0 * tot / n, 100.0 * nonroom / n
        slow10 = len({t for (d, t, g) in s["waits"] if d * BLOCK_S / 60 > 10})
        c3 = 100.0 * slow10 / s["launches"] if s["launches"] else 0.0
        ok = c1 <= 12.0 and c2 <= 1.0 and c3 <= 5.0
        print("CEILING|all skips %.1f%% (<= 12) | DUST+RATE+BUCKET %.1f%% (<= 1) | launches with a wait > 10 min "
              "%d of %d = %.1f%% (<= 5) | slowed any %d | %s" % (
                  c1, c2, slow10, s["launches"], c3, s["slowed"], "PASS" if ok else "FAIL"))
        return 0 if ok else 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
