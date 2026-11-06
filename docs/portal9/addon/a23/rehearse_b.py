#!/usr/bin/env python3
"""Run A23's rehearsal (B), LOCAL ANVIL ONLY: on a fork after 27,050,844, with the line and the add-on deployed, two assets fed by
the keeper's real duty: the real hookless WETH/USDC v4 pool and a Portal 9 launch's own hooked pool at the 2x band. Every Safe step
goes through the real tools (addon_batch.py, venues.py, price_pools.py; anchored and verified by verify_batch.py), by
rehearsal_addon.py's Run. Not an audited path. Refuses a non-loopback node. Each stage is run once, in order, and keeps its state
in OUT; see `STAGES`.

    rehearse_b.py --root R --rpc URL --state SAFE_STATE --out OUT --keeper K STAGE
"""
import argparse
import json
import os
import re
import subprocess
import sys
import time

CAN = "CAN"
WETH_ADDR = "0x128cC466B61f542da60c70e3aA11c10e19B84EDB"
USDC = "0x3600000000000000000000000000000000000000"
PM = "0x8366a39CC670B4001A1121B8F6A443A643e40951"
UR = "0x4fcA4a51Ab4F23A7447b3284fBd7D73289A89Fb1"
PERMIT2 = "0x000000000022D473030F116dDEE9F6B43aC78BA3"
TRADER = "0x00000000000000000000000000000000000BEEF1"
CREATOR = "0x00000000000000000000000000000000000C0FEE"
WETH_KEY = {"currency0": WETH_ADDR.lower(), "currency1": USDC, "fee": 2500, "tickSpacing": 25, "hooks": "0x" + "00" * 20}
ZERO = "0x" + "00" * 20
ZERO_KEY = {"currency0": ZERO, "currency1": ZERO, "fee": 0, "tickSpacing": 0, "hooks": ZERO}
UINT_MAX = str((1 << 256) - 1)
U48 = (1 << 48) - 1
U160 = (1 << 160) - 1
SIM_SAMPLES = 340  # a little over 7 days at 1,800 s, as run D3


class B:
    def __init__(self, a):
        if not re.fullmatch(r"http://127\.0\.0\.1:\d+/?", a.rpc):
            sys.exit("rehearse_b: a loopback node only")
        self.a = a
        self.rpc = a.rpc
        tools = os.path.join(a.root, "tools", "deploy-config")
        sys.path.insert(0, tools)
        import rehearsal_addon as ra
        import addon_batch as ab
        import measure
        import arc_constants as ac
        self.ra, self.ab, self.measure, self.ac = ra, ab, measure, ac
        manifest = os.path.join(a.out, "manifest-no-canaries.json")
        self.manifest = manifest
        self.r = ra.Run(argparse.Namespace(rpc=a.rpc, state=a.state, out=a.out, manifest=manifest))
        if os.path.exists(self.r.cfg_path):
            with open(self.r.cfg_path) as f:
                self.r.cfg = json.load(f)
        else:
            self.r.load_cfg()
        steps = os.path.join(a.out, "steps.json")
        if os.path.exists(steps):
            with open(steps) as f:
                self.r.rows = json.load(f)
        self.state_path = os.path.join(a.out, "b-state.json")
        self.s = json.load(open(self.state_path)) if os.path.exists(self.state_path) else {}
        self.gas_log = os.path.join(a.out, "b-gas.tsv")
        with open(os.path.join(a.root, "docs/portal9/addon/addon-predicted-addresses.anvil.json")) as f:
            self.add = json.load(f)
        self.recorder = self.add["contracts"]["ArgusV6V4PriceRecorder"]["address"]
        self.feed = self.add["contracts"]["ArgusV6SafePriceFeed"]["address"]
        self.recorded_reader = self.add["contracts"]["ArgusV6V4RecordedTwapReader"]["address"]
        self.line = os.path.join(a.root, "docs/portal9/deploy/portal9-predicted-addresses.anvil.json")
        self.addon_pred = os.path.join(a.root, "docs/portal9/addon/addon-predicted-addresses.anvil.json")
        self.portal, self.qr = self.r.pred["portal"]["address"], self.r.pred["line"]["QuoteRegistry"]

    # ------------------------------------------------------------------ chain helpers
    def save(self):
        with open(self.state_path, "w") as f:
            json.dump(self.s, f, indent=1)
        self.r.write_cfg()

    def cast(self, *args):
        extra = ["--timeout", "1800"] if args[0] == "send" else []  # cold reads through the paced fork take minutes
        p = subprocess.run(["cast", *args, *extra, "--rpc-url", self.rpc], capture_output=True, text=True)
        if p.returncode:
            raise RuntimeError(f"cast {' '.join(args)[:200]}: {p.stderr[-800:]}")
        return p.stdout.strip()

    def send(self, frm, to, sig, *args, label=None):
        r = json.loads(self.cast("send", to, sig, *args, "--from", frm, "--unlocked", "--json"))
        gas = int(r["gasUsed"], 16)
        if label:
            with open(self.gas_log, "a") as f:
                f.write(f"{label}\t{r['transactionHash']}\t{gas}\t{r['status']}\n")
        if r["status"] != "0x1":
            raise RuntimeError(f"{label or sig}: reverted {r['transactionHash']}")
        return r

    def advance(self, seconds):
        self.cast("rpc", "evm_increaseTime", hex(seconds))
        self.cast("rpc", "evm_mine")

    def now(self):
        return int(json.loads(self.cast("block", "latest", "--json"))["timestamp"], 16)

    def num(self, s):
        return int(s.split()[0])

    def pool_id(self, key):
        enc = subprocess.run(["cast", "abi-encode", "f(address,address,uint24,int24,address)", key["currency0"], key["currency1"], str(key["fee"]), str(key["tickSpacing"]), key["hooks"]], capture_output=True, text=True, check=True).stdout.strip()
        return subprocess.run(["cast", "keccak", enc], capture_output=True, text=True, check=True).stdout.strip()

    def slot0(self, key):
        pid = self.pool_id(key)
        enc = subprocess.run(["cast", "abi-encode", "f(bytes32,uint256)", pid, "6"], capture_output=True, text=True, check=True).stdout.strip()
        slot = int(subprocess.run(["cast", "keccak", enc], capture_output=True, text=True, check=True).stdout.strip(), 16)
        word = int(self.cast("storage", PM, hex(slot)), 16)
        tick = (word >> 160) & ((1 << 24) - 1)
        tick = tick - (1 << 24) if tick >= 1 << 23 else tick
        liq = int(self.cast("storage", PM, hex(slot + 3)), 16) & ((1 << 128) - 1)
        return word & ((1 << 160) - 1), tick, liq

    def poke(self, asset, key, label=None):
        _, tick, _ = self.slot0(key)
        return self.send(self.r.cfg["addresses"]["keeper"], self.recorder, "pokeChecked(address,int24,uint24)", asset, str(tick), "200", label=label)

    def poke_all(self, label=None):
        for asset, key in self.feeds():
            self.poke(asset, key, label)

    def feeds(self):
        return [(WETH_ADDR, WETH_KEY), (self.s["can"], self.s["canKey"])]

    def consult(self, asset, window=600):
        return self.cast("call", self.recorder, "consult(address,uint32)(int24,uint128,uint128,uint128,uint128,bool)", asset, str(window)).splitlines()

    def price_usd(self, asset):
        return self.cast("call", self.qr, "priceUsd(address)(uint256,uint256,bool)", asset).splitlines()

    def nonce(self):
        return self.r.nonce()

    # ------------------------------------------------------------------ swaps through the Universal Router, as a trader does
    def fund(self, token, who, amount):
        self.cast("rpc", "anvil_setBalance", who, hex(10 ** 23))
        if token.lower() != USDC:
            self.cast("rpc", "anvil_dealERC20", who, token, hex(amount))

    def approve(self, token, who):
        self.send(who, token, "approve(address,uint256)", PERMIT2, UINT_MAX)
        self.send(who, PERMIT2, "approve(address,address,uint160,uint48)", token, UR, str(U160), str(U48))

    def swap(self, key, token_in, amount, who=TRADER, label=None, gas=None):
        """Exact in, no price limit, a minimum of 0 on a local fork: SWAP_EXACT_IN_SINGLE, SETTLE_ALL, TAKE_ALL."""
        pb = self.pb()
        S, D, _enc, _dyn, _dyn_array = pb.S, pb.D, pb._enc, pb._dyn, pb._dyn_array
        zf1 = key["currency0"].lower() == token_in.lower()
        out = key["currency1"] if zf1 else key["currency0"]
        sw = _enc(D(_enc(S(key["currency0"]), S(key["currency1"]), S(key["fee"]), S(key["tickSpacing"]), S(key["hooks"]), S(zf1), S(amount), S(0), S(0), D(_dyn(b"")))))
        params = [sw, _enc(S(token_in), S(amount)), _enc(S(out), S(0))]
        inner = _enc(D(_dyn(pb.V4_ACTIONS)), D(_dyn_array(params)))
        data = pb.calldata("execute(bytes,bytes[],uint256)", D(_dyn(pb.V4_SWAP)), D(_dyn_array([inner])), S(self.now() + 3600))
        return self.send(who, UR, "0x" + data.hex(), *(["--gas-limit", str(gas)] if gas else []), label=label)

    def pb(self):
        if not hasattr(self, "_pb"):
            from importlib.machinery import SourceFileLoader
            from importlib.util import module_from_spec, spec_from_loader
            os.environ.setdefault("PORTAL9_CONFIG", os.path.join(self.a.root, "docs/portal9/deploy/portal9-deploy-config.anvil.json"))
            ld = SourceFileLoader("portal9_broadcast", os.path.join(self.a.root, "tools", "portal9-broadcast"))
            self._pb = module_from_spec(spec_from_loader("portal9_broadcast", ld))
            ld.exec_module(self._pb)
        return self._pb

    # ------------------------------------------------------------------ the keeper's own code
    def monitor(self, label):
        env = dict(os.environ, KEEPER_ROOT=self.a.keeper)
        cmd = ["node", os.path.join(os.path.dirname(os.path.abspath(__file__)), "monitor_pass.ts"), self.rpc, self.line, self.addon_pred,
               os.path.join(self.a.out, "keeper-monitor.sqlite"), str(self.s["deployBlock"]), ",".join(a for a, _ in self.feeds()), label]
        p = subprocess.run(cmd, capture_output=True, text=True, env=env)
        if p.returncode:
            raise RuntimeError(f"monitor {label}: {p.stderr[-2000:]}")
        row = json.loads(p.stdout.strip().splitlines()[-1])
        print(f"monitor {label}: block {row['block']}: " + "; ".join(f"{x['key']} {x['severity']}" for x in row["firing"]) + (f" ERRORS {row['errors']}" if row["errors"] else ""), flush=True)
        with open(os.path.join(self.a.out, "monitor.jsonl"), "a") as f:
            f.write(json.dumps(row) + "\n")
        return row

    def expect(self, row, key, severity=None, active=True):
        hit = [x for x in row["firing"] if x["key"] == key]
        ok = bool(hit) == active and (severity is None or not hit or hit[0]["severity"] == severity)
        print(f"    {'ok' if ok else 'FAILED'}: {key} {'firing ' + str(severity) if active else 'not firing'}", flush=True)
        if not ok:
            raise RuntimeError(f"{row['label']}: expected {key} {severity} active={active}: {row['firing']}")

    def check_and_scan(self, label):
        out = os.path.join(self.a.out, "portal9-deploy-config.addon.temp.json")
        env = dict(os.environ, REHEARSAL_ADDON_OUT=self.a.out, REHEARSAL_ADDON_MANIFEST=os.path.join(self.a.root, "docs/portal9/deploy/portal9-canary-manifest.anvil.json"))  # the same bytes as self.manifest: forge reads only inside the tree
        p = subprocess.run([os.path.join(self.a.root, "tools/portal9-rehearsal"), "addoncheck"], cwd=self.a.root, env=env, capture_output=True, text=True)
        tail = [ln for ln in p.stdout.splitlines() if re.search(r"checks:|eventscan|^\s+\[addon\]\s+(logs|EXTRA|MISSING|CHANGED|UNKNOWN)", ln)]
        print(f"check+scan {label} (nonce {self.nonce()}, cfg {os.path.basename(out)}): exit {p.returncode}: " + " | ".join(x.strip()[:90] for x in tail), flush=True)
        if p.returncode:
            raise RuntimeError(f"check+scan {label}: {p.stdout[-1500:]} {p.stderr[-800:]}")

    def record_price(self, label, asset):
        got = self.price_usd(asset)
        print(f"priceUsd {label}: {got}", flush=True)
        return got


# ---------------------------------------------------------------------- stages
def stage_deployblock(b):
    with open(os.path.join(b.a.root, "contracts-portal9/broadcast/DeployPortal9Portal.s.sol/5042/run-latest.json")) as f:
        b.s["deployBlock"] = min(int(r["blockNumber"], 16) for r in json.load(f)["receipts"])
    with open(os.path.join(b.a.root, "contracts-portal9-addon/broadcast/DeployAddon.s.sol/5042/run-latest.json")) as f:
        b.s["recorderBlock"] = min(int(r["blockNumber"], 16) for r in json.load(f)["receipts"])
    b.save()


def stage_launchcan(b):
    from_hook = b.s.get("canKey") or launch_token(b)
    b.s["canKey"] = from_hook
    b.save()  # a stop after the launch does not launch again
    print("the canary token's key", from_hook, flush=True)
    # A little real trade so the pool is not at its launch tick: after the hook's 3-second surcharge window.
    b.advance(10)
    b.fund(USDC, TRADER, 0)
    b.approve(USDC, TRADER)
    b.approve(b.s["can"], TRADER)
    b.swap(from_hook, USDC, 20_000_000, label="trade: buy $20 of the canary token")
    b.cast("rpc", "evm_mine")
    bal = b.num(b.cast("call", b.s["can"], "balanceOf(address)(uint256)", TRADER))
    print("trader holds", bal, "slot0", b.slot0(from_hook), flush=True)
    b.save()


def launch_token(b):
    drv = os.path.join(os.path.dirname(os.path.abspath(__file__)), "rehearse_a23.py")
    p = subprocess.run([sys.executable, drv, "launch", "--root", b.a.root, "--rpc", b.rpc, "--quote", USDC, "--name", "A23 Canary", "--symbol", "A23C", "--creator", CREATOR], capture_output=True, text=True)
    if p.returncode:
        raise RuntimeError(p.stdout[-800:] + p.stderr[-1500:])
    row = json.loads(p.stdout.strip().splitlines()[-1])
    b.s.update(can=row["token"], canLaunch=row)
    print("launched", row, flush=True)
    hook = launch_hook(b, row["token"])
    c0, c1 = sorted([row["token"].lower(), USDC], key=lambda x: int(x, 16))
    return {"currency0": c0, "currency1": c1, "fee": 0x800000, "tickSpacing": 200, "hooks": hook}


def launch_hook(b, token):
    """`Portal.launches(token).hook`: the Launched log's hook, the second data word, read from the launch's own receipt."""
    logs = json.loads(b.cast("receipt", b.s["canLaunch"]["tx"] if token.lower() == b.s.get("can", "").lower() else b.s["lLaunch"]["tx"], "--json"))["logs"]
    for lg in logs:
        if lg["address"].lower() == b.portal.lower() and len(lg["topics"]) == 4 and "0x" + lg["topics"][1][-40:] == token.lower():
            return "0x" + lg["data"][2 + 64 + 24:2 + 128]
    raise RuntimeError("no Launched log")


def stage_enable(b):
    """§6.8 B: the five enabling steps, then a batch inside the deploy's plan refused."""
    r = b.r
    t = os.path.join(b.a.out, "early.json")
    r.tool(os.path.join(b.ra.HERE, "addon_batch.py"), "bundle", "--op", "set-reader", "--subject", b.ra.KIND_S, "--config", r.cfg_path, "--predicted", b.ra.PREDICTED, "--out", t)
    b.ra.refusals(r, "a batch inside the deploy's plan", (os.path.join(b.ra.HERE, "verify_batch.py"), "anchors", "--bundle", t, "--nonce", str(r.man["priceVenue"]["nonceAfter"] - 1), "--config", r.cfg_path,
                                                         "--predicted", b.ra.PREDICTED, "--canary-manifest", r.manifest, "--out", t + ".sheet"))
    r.enable_common()
    b.check_and_scan("after the enabling steps")


def stage_enablecheck(b):
    """The check after the enabling steps alone, when those steps have already run."""
    b.check_and_scan("after the enabling steps")


def stage_m1(b):
    """An Argus token uses M1 at launch (DR-C-115): the canary token's route is a Safe price first."""
    r = b.r
    _, tick, liq = b.slot0(b.s["canKey"])
    token0 = b.s["canKey"]["currency0"].lower() == b.s["can"].lower()
    price = b.measure.usd_per_whole_token(b.measure.sqrt_ratio_at_tick(tick), token0, 18, 6)
    b.s["canSpot"] = str(price)
    expiry = b.now() + 3600
    r.cfg["addon"]["assets"][CAN] = {
        "address": b.s["can"], "decimals": 18, "symbol": "A23C", "minCrankRaw": str(10 ** 36 // price), "flags": 0, "maxDeviationBps": 0,
        "price": {"priceUsd1e18": str(price), "expiry": expiry},
        "pricePools": [{"venue": b.ra.KIND_S, "factory": b.feed, "pool": b.s["can"], "v4Key": ZERO_KEY, "twapWindow": 0, "minLiquidity": "1"}]}
    b.save()
    r.addon("set-price", CAN)
    r.route(CAN)
    got = b.record_price("the canary token on M1", b.s["can"])
    if got[-1].strip() != "true" or b.num(got[0]) != price:
        raise RuntimeError(f"M1 did not price: {got}")
    b.check_and_scan("after the M1 route")


def stage_m1alerts(b):
    """`p9:addon-m1-expiring` on the real M1 route: warn within 24 h, critical past its expiry, resolved by a new price."""
    can = b.s["can"].lower()
    key = f"p9:addon-m1-expiring:{can}"
    b.expect(b.monitor("M1 route, 1 h left"), key, "warn")
    b.advance(3601)
    row = b.monitor("M1 route, expired")
    b.expect(row, key, "critical")
    got = b.record_price("the canary token, M1 expired", b.s["can"])
    if got[-1].strip() != "false":
        raise RuntimeError(f"an expired M1 price still prices: {got}")
    r = b.r
    r.cfg["addon"]["assets"][CAN]["price"]["expiry"] = b.now() + 6 * 86400
    b.save()
    r.addon("set-price", CAN)
    b.expect(b.monitor("M1 route, a new price"), key, active=False)


def stage_feeds(b):
    """§6.8 C then D2: `addFeed` for both, at 1,800 s while a week is simulated (a week at 30 s is not simulated: each fork block costs host reads)."""
    r = b.r
    _, _, weth_l = b.slot0(WETH_KEY)
    _, _, can_l = b.slot0(b.s["canKey"])
    b.s["floors"] = {"WETH": str(weth_l // 4), CAN: str(can_l // 4)}
    print("liquidity", weth_l, can_l, "floors (25%)", b.s["floors"], flush=True)
    r.cfg["addon"]["assets"]["WETH"] = {"feed": {"key": WETH_KEY, "minSpacing": 1800, "maxAge": 18000, "minSamples": 10, "minLiquidity": b.s["floors"]["WETH"]}}
    r.cfg["addon"]["assets"][CAN]["feed"] = {"key": b.s["canKey"], "minSpacing": 1800, "maxAge": 18000, "minSamples": 10, "minLiquidity": b.s["floors"][CAN]}
    b.save()
    r.addon("add-feed", "WETH")
    r.addon("add-feed", CAN)
    b.check_and_scan("after addFeed")


def stage_week(b):
    """340 samples of each, one simulated half hour apart, the trader trading the canary pool every so often."""
    done = b.s.get("weekDone", 0)
    for i in range(done, SIM_SAMPLES):
        b.cast("rpc", "evm_increaseTime", hex(1800))
        b.poke_all()
        if i % 40 == 7:
            b.swap(b.s["canKey"], USDC, 2_000_000)
        if i % 40 == 27:
            b.swap(b.s["canKey"], b.s["can"], b.num(b.cast("call", b.s["can"], "balanceOf(address)(uint256)", TRADER)) // 50)
        b.s["weekDone"] = i + 1
        if i % 20 == 0:
            b.save()
            print(f"week: {i + 1} / {SIM_SAMPLES}", flush=True)
    b.save()
    print(f"{SIM_SAMPLES} half-hourly samples simulated on each feed", flush=True)


def stage_params(b):
    """The proposed defaults: 30 s, 150 s, 10, for both, then the real duty over at least one full 600-s window, with live swaps."""
    r, ab = b.r, b.ab
    for name in ("WETH", CAN):
        r.cfg["addon"]["assets"][name]["feed"].update(minSpacing=ab.DEFAULT_MIN_SPACING_S, maxAge=ab.DEFAULT_MAX_AGE_S, minSamples=ab.DEFAULT_MIN_SAMPLES)
    b.save()
    r.addon("set-feed-params", "WETH")
    r.addon("set-feed-params", CAN)
    b.check_and_scan("after set-feed-params")


def calibrate(b, key, token_in, start, limit=10):
    """The largest of start, start / 2, ... whose buy moves the pool by at most `limit` ticks: inside maxDevTicks 20 even if a
    swap lands between the duty's read and its inclusion, since rehearse-p9 --addon stops on a refused poke."""
    amount = start
    while True:
        before = b.slot0(key)[1]
        b.swap(key, token_in, amount)
        moved = abs(b.slot0(key)[1] - before)
        if moved <= limit or amount < 1000:
            print(f"live swap size {amount} of {token_in}: {moved} ticks", flush=True)
            return amount
        amount //= 2


def swapper_small(b, n, sizes):
    """One round of live swaps, each way."""
    for name, key, asset in (("WETH", WETH_KEY, WETH_ADDR), ("canary", b.s["canKey"], b.s["can"])):
        have = b.num(b.cast("call", asset, "balanceOf(address)(uint256)", TRADER))
        if n % 2 == 0:
            b.swap(key, USDC, sizes[name], label=f"live swap: buy {name} with {sizes[name]} USDC raw")
        else:
            b.swap(key, asset, have // 40, label=f"live swap: sell 1/40 of the trader's {name}")


def stage_duty(b):
    """keeper ca2af9d2's `rehearse-p9 --addon`, unedited: its duty, lane, journal and verifier feed both assets while this loop swaps.
    No route uses WETH or a recorded route on the canary token yet, so its past-maxAge assertion is the warning B18 never re-ran."""
    b.fund(USDC, TRADER, 0)
    b.approve(WETH_ADDR, TRADER)
    out = os.path.join(b.a.out, "keeper-duty.json")
    db = os.path.join(b.a.out, "keeper-duty.sqlite")
    feeds = f"{WETH_ADDR},{b.s['can']}"
    cmd = ["node", os.path.join(b.a.keeper, "scripts/rehearse-p9.ts"), "--addon", b.rpc, b.addon_pred, feeds, db, out, str(b.a.pokes), b.line]
    sizes = {"WETH": calibrate(b, WETH_KEY, USDC, 500_000_000), "canary": calibrate(b, b.s["canKey"], USDC, 2_000_000)}
    b.s["liveSwapSizes"] = sizes
    swaps_before = [b.slot0(k)[1] for _, k in b.feeds()]
    log = open(os.path.join(b.a.out, "keeper-duty.log"), "w")
    p = subprocess.Popen(cmd, stdout=log, stderr=subprocess.STDOUT, cwd=b.a.keeper)
    n = 0
    while p.poll() is None:
        try:
            swapper_small(b, n, sizes)
            n += 1
            if n % 5 == 0:
                print(f"live swap rounds {n}; ticks {[b.slot0(k)[1] for _, k in b.feeds()]}", flush=True)
        except RuntimeError as e:
            print("a live swap failed:", str(e)[:300], flush=True)
        time.sleep(b.a.swap_every)
    log.close()
    print(f"the duty exited {p.returncode}; {n} live swap rounds; ticks {swaps_before} -> {[b.slot0(k)[1] for _, k in b.feeds()]}", flush=True)
    if p.returncode:
        raise RuntimeError(open(os.path.join(b.a.out, "keeper-duty.log")).read()[-1500:])
    rep = json.load(open(out))
    print(json.dumps({k: rep.get(k) for k in ("samples", "earlyTicksThatSentNothing", "gas", "staleTickRefused", "consult600", "consultStale", "alertsStale", "recovery", "journal", "completed")}, indent=0)[:2500], flush=True)
    b.s["liveSwapRounds"] = n
    b.save()
    # rehearse-p9 ends past maxAge with a single recovery tick: one poke a tick on one lane (WETH's), so the other feed may be Stale here, as it should be.
    for asset, _ in b.feeds():
        try:
            print("consult", asset, b.consult(asset), flush=True)
        except RuntimeError as e:
            print("consult", asset, "refused:", str(e)[-200:], flush=True)
    b.save()


def mean_price(b, asset, key):
    tick = int(b.consult(asset)[0].split()[0])
    token0 = key["currency0"].lower() == asset.lower()
    return b.measure.usd_per_whole_token(b.measure.sqrt_ratio_at_tick(tick), token0, 18, 6)


def stage_bands(b):
    """§6.8 D4: WETH hi / lo 3.0 under the hookless 4; the canary token at the hooked ceiling of exactly 2; one over each refused."""
    r, ab, ra = b.r, b.ab, b.ra
    for _ in range(12):  # an idle fork's clock jumps by the wall clock: at least minSamples inside the window
        b.advance(30)
        b.poke_all()
    pw, pc = mean_price(b, WETH_ADDR, WETH_KEY), mean_price(b, b.s["can"], b.s["canKey"])
    lw, hw = pw * 2 // 3, pw * 2
    lc, hc = pc * 7 // 10, pc * 7 // 10 * 2
    print(f"the 600-s means: WETH {pw}, canary {pc}; WETH band ({lw}, {hw}) {hw / lw:.3f}; canary band ({lc}, {hc}) {hc / lc:.3f}", flush=True)
    wide = json.loads(json.dumps(r.cfg))
    wide["addon"]["assets"]["WETH"]["band"] = {"lo": str(lw), "hi": str(lw * ab.BAND_CEILING_HOOKLESS + 1)}
    wide["addon"]["assets"][CAN]["band"] = {"lo": str(lc), "hi": str(lc * ab.BAND_CEILING_HOOKED + 1)}
    wp = os.path.join(b.a.out, "wide.json")
    with open(wp, "w") as f:
        json.dump(wide, f)
    cmd = lambda s: (os.path.join(ra.HERE, "addon_batch.py"), "check", "--op", "set-band", "--subject", s, "--config", wp, "--predicted", ra.PREDICTED, "--rpc-url", b.rpc)  # noqa: E731
    ra.refusals(r, "a band over the ceiling", cmd("WETH"), cmd(CAN))
    # And what the chain says, whatever a config calls the key: a canary band at run D3's 3x.
    wide["addon"]["assets"][CAN]["band"] = {"lo": str(lc), "hi": str(lc * 3)}
    with open(wp, "w") as f:
        json.dump(wide, f)
    ra.refusals(r, "run D3's 3x on a hooked key", cmd(CAN))
    r.cfg["addon"]["assets"]["WETH"]["band"] = {"lo": str(lw), "hi": str(hw)}
    r.cfg["addon"]["assets"][CAN]["band"] = {"lo": str(lc), "hi": str(hc)}
    b.s["bands"] = {"WETH": [str(lw), str(hw)], CAN: [str(lc), str(hc)]}
    b.save()
    r.addon("set-band", "WETH")
    r.addon("set-band", CAN)
    b.check_and_scan("after setBand")


def stage_measure(b):
    """DR-C-110 as amended, measure.py --recorded-route, read-only."""
    for name, asset in (("WETH", WETH_ADDR), (CAN, b.s["can"])):
        out = subprocess.run([sys.executable, os.path.join(b.ra.HERE, "measure.py"), "--recorded-route", asset, "--recorder", b.recorder, "--portal", b.portal, "--rpc-url", b.rpc, "--rehearsal"], capture_output=True, text=True)
        print(f"--- measure {name} (exit {out.returncode})\n{out.stdout[-2500:]}{out.stderr[-500:]}", flush=True)
        with open(os.path.join(b.a.out, f"measure-{name}.txt"), "w") as f:
            f.write(out.stdout + out.stderr)
        if out.returncode:
            raise RuntimeError(f"measure {name} failed")


def stage_route(b):
    """§6.8 D5 for WETH, F for the canary token (M1 -> M3)."""
    r, ra = b.r, b.ra
    b.poke_all()
    for name, asset, floor in (("WETH", WETH_ADDR, b.s["floors"]["WETH"]), (CAN, b.s["can"], b.s["floors"][CAN])):
        pc = r.tool(os.path.join(ra.HERE, "venues.py"), "post-check", "--factory", b.recorder, "--config", r.cfg_path, "--predicted", ra.PREDICTED, "--rpc-url", b.rpc, "--quote", name,
                    "--pool", asset, "--twap-window", "600", "--min-liquidity", floor)
        print(pc.stdout.strip().splitlines()[-1][:300], flush=True)
    spec = lambda asset, floor: [{"venue": ra.KIND_R, "factory": b.recorder, "pool": asset, "v4Key": ZERO_KEY, "twapWindow": 600, "minLiquidity": floor}]  # noqa: E731
    r.cfg["quotes"]["WETH"].update(pricePools=spec(WETH_ADDR, b.s["floors"]["WETH"]), maxDeviationBps=0)
    b.save()
    before = b.record_price("WETH before its route", WETH_ADDR)
    r.route("WETH")
    w = b.record_price("WETH on M3", WETH_ADDR)
    if w[-1].strip() != "true":
        raise RuntimeError(f"WETH does not price: {w} (before {before})")
    m1 = b.record_price("the canary token on M1, before the switch", b.s["can"])
    r.cfg["addon"]["assets"][CAN]["pricePools"] = spec(b.s["can"], b.s["floors"][CAN])
    b.save()
    r.route(CAN, admit=False)
    m3 = b.record_price("the canary token on M3, after the switch", b.s["can"])
    if m3[-1].strip() != "true":
        raise RuntimeError(f"the canary token does not price on M3: {m3}")
    if m1[0] == m3[0]:
        raise RuntimeError("the M1 and M3 prices are the same word: did the route move?")
    b.expect(b.monitor("both on M3"), f"p9:addon-m1-expiring:{b.s['can'].lower()}", active=False)
    b.check_and_scan("after both routes")


def feed_window(b, n=12):
    """Keep the recorded route readable: `n` samples at the 30-s spacing, at least minSamples inside the 600-s window."""
    for _ in range(n):
        b.advance(30)
        b.poke_all()


def stage_switch(b):
    """§6.8 F both ways on the canary token from a LIVE price: stage route's M1 price had expired during the simulated week.
    M3 -> M1 (a new Safe price, then setPricePools) and M1 -> M3, priceUsd read on each side."""
    r, ra = b.r, b.ra
    feed_window(b)
    can = r.cfg["addon"]["assets"][CAN]
    m3_spec = can["pricePools"]
    m3 = b.record_price("the canary token on M3, before the switch back", b.s["can"])
    price = b.num(m3[0]) * 11 // 10  # a price visibly not the recorded one, so the move shows in the answer
    can["price"] = {"priceUsd1e18": str(price), "expiry": b.now() + 86400}
    can["pricePools"] = [{"venue": ra.KIND_S, "factory": b.feed, "pool": b.s["can"], "v4Key": ZERO_KEY, "twapWindow": 0, "minLiquidity": "1"}]
    b.save()
    r.addon("set-price", CAN)
    r.route(CAN, admit=False)
    m1 = b.record_price("the canary token on a live M1", b.s["can"])
    if m1[-1].strip() != "true" or b.num(m1[0]) != price:
        raise RuntimeError(f"not on M1: {m1}")
    b.expect(b.monitor("the canary token back on M1, 24 h left"), f"p9:addon-m1-expiring:{b.s['can'].lower()}", "warn")
    b.check_and_scan("on the live M1 route")
    feed_window(b)
    can["pricePools"] = m3_spec
    b.save()
    r.route(CAN, admit=False)
    back = b.record_price("the canary token, M1 -> M3 from a live price", b.s["can"])
    if back[-1].strip() != "true" or b.num(back[0]) == price:
        raise RuntimeError(f"not on M3: {back}")
    b.expect(b.monitor("the canary token on M3 again"), f"p9:addon-m1-expiring:{b.s['can'].lower()}", active=False)
    b.check_and_scan("after M1 -> M3 from a live price")
    print("nonce() after the switch", b.nonce(), flush=True)


def stage_launchl(b):
    """A launch on the recorded quote WETH, buys past the level with the feed left thin (the failed read latches nothing and reverts nothing),
    then the feed fed as the keeper feeds it, the shared price refreshed, and the latching swap."""
    drv = os.path.join(os.path.dirname(os.path.abspath(__file__)), "rehearse_a23.py")
    if "lKey" not in b.s:
        feed_window(b)
        p = subprocess.run([sys.executable, drv, "launch", "--root", b.a.root, "--rpc", b.rpc, "--quote", WETH_ADDR, "--name", "A23 on M3", "--symbol", "A23L", "--creator", "0x00000000000000000000000000000000000C0FE2"], capture_output=True, text=True)
        if p.returncode:
            raise RuntimeError(p.stdout[-800:] + p.stderr[-1500:])
        row = json.loads(p.stdout.strip().splitlines()[-1])
        b.s.update(l=row["token"], lLaunch=row)
        print("launched on the recorded quote", row, flush=True)
        hook = launch_hook(b, row["token"])
        c0, c1 = sorted([row["token"].lower(), WETH_ADDR.lower()], key=lambda x: int(x, 16))
        b.s["lKey"] = {"currency0": c0, "currency1": c1, "fee": 0x800000, "tickSpacing": 200, "hooks": hook}
        b.save()
    key, token = b.s["lKey"], b.s["l"]
    hook = key["hooks"]
    level, at = b.cast("call", hook, "bondTickLive()(int24,uint256)").splitlines()
    lvl = b.num(level)
    if key["currency0"] != token.lower():
        raise RuntimeError("this driver expects the launch's token as currency0 (tick up is price up)")
    b.fund(WETH_ADDR, TRADER, 200 * 10 ** 18)
    b.approve(WETH_ADDR, TRADER)
    b.approve(token, TRADER)
    # Thin feed: one buy past the level, the read refused, nothing latched, nothing reverted.
    amount = 10 ** 16
    for i in range(40):
        tick = b.slot0(key)[1]
        if tick >= lvl:
            break
        b.swap(key, WETH_ADDR, amount, gas=3_000_000, label=f"buy {amount / 1e18} WETH of the launch on M3")
        b.cast("rpc", "evm_mine")
        amount = min(amount * 2, 8 * 10 ** 18)
    tick = b.slot0(key)[1]
    if tick < lvl:
        raise RuntimeError(f"tick {tick} never reached the level {lvl}")
    if b.cast("call", hook, "bonded()(bool)") == "true" and "latchTx" in b.s:
        print("already latched by", b.s["latchTx"], flush=True)
        b.s["bondedAt"] = b.s.get("bondedAt") or b.cast("block-number")
        b.save()
        b.check_and_scan("after the launch and the latch")
        return
    bonded = b.cast("call", hook, "bonded()(bool)")
    print(f"tick {tick} at or past the level {lvl}; bonded {bonded}; the feed thin, so the confirming read has no price", flush=True)
    if bonded != "false":
        raise RuntimeError("latched with no price")
    b.swap(key, WETH_ADDR, 10 ** 14, gas=3_000_000, label="a swap past the level with a thin feed: no latch, no revert")
    b.cast("rpc", "evm_mine")
    if b.cast("call", hook, "bonded()(bool)") != "false":
        raise RuntimeError("latched with no price")
    print("a swap past the level with a thin feed: not latched, not reverted", flush=True)
    # The feed as the keeper feeds it.
    feed_window(b)
    got = b.record_price("WETH, fed, before the latch", WETH_ADDR)
    if got[-1].strip() != "true":
        raise RuntimeError(f"WETH does not price after 12 samples: {got}")
    r = b.send(b.r.cfg["addresses"]["keeper"], b.qr, "refreshBondPrice(address)", WETH_ADDR, "--gas-limit", "1000000", label="refreshBondPrice(WETH) through the recorded reader")
    wrote = [lg for lg in r["logs"] if lg["address"].lower() == b.qr.lower()]
    print("refreshBondPrice gas", int(r["gasUsed"], 16), "logs", len(wrote), flush=True)
    if not wrote:
        raise RuntimeError("the keeper's refresh wrote no bond price")
    r = b.swap(key, WETH_ADDR, 10 ** 14, gas=3_000_000, label="the latching swap")
    print("latching swap", r["transactionHash"], "gas", int(r["gasUsed"], 16), flush=True)
    b.cast("rpc", "evm_mine")
    bonded = b.cast("call", hook, "bonded()(bool)")
    print("bonded:", bonded, flush=True)
    if bonded != "true":
        raise RuntimeError("the launch on the recorded quote never latched")
    b.s["bondedAt"] = b.cast("block-number")
    b.s["latchTx"] = r["transactionHash"]
    b.save()
    b.check_and_scan("after the launch and the latch")


def stage_alerts(b):
    """The route alerts on the real recorded routes. Each band change is the Safe's, through the tools, inside the ceiling."""
    r = b.r
    weth = WETH_ADDR.lower()
    for _ in range(12):
        b.advance(30)
        b.poke_all()
    orig = dict(r.cfg["addon"]["assets"]["WETH"]["band"])
    p = mean_price(b, WETH_ADDR, WETH_KEY)
    b.expect(b.monitor("WETH mid-band"), f"p9:addon-band-edge:{weth}", active=False)
    # band edge: the price inside, within 20% of the width of hi
    r.cfg["addon"]["assets"]["WETH"]["band"] = {"lo": str(p // 2), "hi": str(p * 105 // 100)}
    b.save()
    r.addon("set-band", "WETH")
    b.poke_all()
    row = b.monitor("WETH near its band's edge")
    b.expect(row, f"p9:addon-band-edge:{weth}", "warn")
    b.expect(row, f"p9:addon-unreadable:{weth}:OutsideBand", active=False)
    # out of band: the price below lo
    r.cfg["addon"]["assets"]["WETH"]["band"] = {"lo": str(p * 110 // 100), "hi": str(p * 2)}
    b.save()
    r.addon("set-band", "WETH")
    b.poke_all()
    row = b.monitor("WETH out of its band")
    b.expect(row, f"p9:addon-unreadable:{weth}:OutsideBand", "critical")
    b.expect(row, f"p9:addon-band-edge:{weth}", "warn")
    got = b.record_price("WETH out of band", WETH_ADDR)
    if got[-1].strip() != "false":
        raise RuntimeError(f"out of band still prices: {got}")
    # an existing launch keeps trading, and a new one refuses
    k = b.s["lKey"]
    b.swap(k, WETH_ADDR, 10 ** 15, label="a trade on the existing launch while its quote is out of band")
    drv = os.path.join(os.path.dirname(os.path.abspath(__file__)), "rehearse_a23.py")
    q = subprocess.run([sys.executable, drv, "launch", "--root", b.a.root, "--rpc", b.rpc, "--quote", WETH_ADDR, "--name", "A23 refused", "--symbol", "A23X", "--creator", "0x00000000000000000000000000000000000C0FE3"], capture_output=True, text=True)
    print("a new launch while out of band:", "REFUSED" if q.returncode else "NOT REFUSED", (q.stdout + q.stderr).strip()[-220:], flush=True)
    if q.returncode == 0:
        raise RuntimeError("a new launch was accepted on a quote that does not price")
    # the band back
    r.cfg["addon"]["assets"]["WETH"]["band"] = orig
    b.save()
    r.addon("set-band", "WETH")
    b.poke_all()
    row = b.monitor("WETH back in its band")
    b.expect(row, f"p9:addon-unreadable:{weth}:OutsideBand", active=False)
    # stale with a route: critical, on both
    b.advance(155)
    row = b.monitor("no poke past maxAge, routes in place")
    for asset in (weth, b.s["can"].lower()):
        b.expect(row, f"p9:addon-feed-stale:{asset}", "critical")
        b.expect(row, f"p9:addon-unreadable:{asset}:Stale", "critical")
    got = b.record_price("WETH stale", WETH_ADDR)
    if got[-1].strip() != "false":
        raise RuntimeError(f"a stale feed still prices: {got}")
    # recovery by the keeper's samples
    for i in range(12):
        b.advance(30)
        b.poke_all()
    row = b.monitor("after 12 new samples")
    for asset in (weth, b.s["can"].lower()):
        b.expect(row, f"p9:addon-feed-stale:{asset}", active=False)
        b.expect(row, f"p9:addon-unreadable:{asset}:Stale", active=False)
    print("firing at the end:", [x["key"] for x in row["firing"]], flush=True)
    b.record_price("WETH at the end", WETH_ADDR)
    b.record_price("the canary token at the end", b.s["can"])
    b.check_and_scan("at the end")
    print("nonce() at the end", b.nonce(), flush=True)


STAGES = {"deployblock": stage_deployblock, "launchcan": stage_launchcan, "enable": stage_enable, "enablecheck": stage_enablecheck, "m1": stage_m1, "m1alerts": stage_m1alerts, "feeds": stage_feeds, "week": stage_week,
          "params": stage_params, "duty": stage_duty, "bands": stage_bands, "measure": stage_measure, "route": stage_route, "switch": stage_switch, "launchl": stage_launchl, "alerts": stage_alerts}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--root", required=True)
    ap.add_argument("--rpc", required=True)
    ap.add_argument("--state", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--keeper", required=True)
    ap.add_argument("--pokes", type=int, default=60)
    ap.add_argument("--swap-every", type=float, default=8.0)
    ap.add_argument("stage", choices=list(STAGES))
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    b = B(a)
    start = time.time()
    n = b.nonce()
    print(f"== {a.stage}: nonce() {n}, block {b.cast('block-number')}", flush=True)
    STAGES[a.stage](b)
    print(f"== {a.stage} done in {time.time() - start:.0f} s: nonce() {b.nonce()}", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
