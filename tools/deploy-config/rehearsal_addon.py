#!/usr/bin/env python3
"""Run D3 (T7), LOCAL ANVIL ONLY: the v4 quote add-on's Safe steps on a rehearsal fork, each through the real tools: built
(venues.py, addon_batch.py, price_pools.py), anchored and verified (verify_batch.py), then executed with the rehearsal Safe's
impersonated owners (rehearsal_safe.py), and read back. No key; it refuses a non-loopback node. Round 8 (T9): first the 12.13
sign-off record (acceptance.py record, beside the manifest), which every add-on gate now requires.

    rehearsal_addon.py --rpc URL --state SAFE_STATE --out DIR [--manifest M] m1 --asset NAME --address 0x.. --price P
    rehearsal_addon.py --rpc URL --state SAFE_STATE --out DIR [--manifest M] m3 --asset WETH --address 0x.. --fee F --spacing S
Each step is one row of DIR/steps.json and a line on stdout.
"""
import argparse
import json
import os
import re
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)
DEPLOY = os.path.join(REPO, "docs", "portal9", "deploy")
CONFIG = os.path.join(DEPLOY, "portal9-deploy-config.anvil.json")
PREDICTED = os.path.join(DEPLOY, "portal9-predicted-addresses.anvil.json")
MANIFEST = os.path.join(DEPLOY, "portal9-canary-manifest.anvil.json")
KIND_R, KIND_S = "V4_RECORDED_TWAP", "SAFE_SET_PRICE"
MULTISEND = "0x9641d764fc13c8B624c04430C7356C1C7C8102e2"
ZERO = "0x" + "00" * 20
ZERO_KEY = {"currency0": ZERO, "currency1": ZERO, "fee": 0, "tickSpacing": 0, "hooks": ZERO}
OWNERS = ["0x00000000000000000000000000000000000a11ce", "0x00000000000000000000000000000000000b0b01"]
USDC = "0x3600000000000000000000000000000000000000"
PM = "0x8366a39CC670B4001A1121B8F6A443A643e40951"


def sh(*cmd, check=True, env=None):
    p = subprocess.run(cmd, cwd=REPO, capture_output=True, text=True, env=env)
    if check and p.returncode != 0:
        sys.exit(f"FAILED: {' '.join(cmd)}\n{p.stdout[-3000:]}\n{p.stderr[-3000:]}")
    return p


class Run:
    def __init__(self, a):
        if not re.fullmatch(r"http://127\.0\.0\.1:\d+/?", a.rpc):
            sys.exit("rehearsal_addon: a loopback node only")
        self.a, self.rpc, self.state, self.out = a, a.rpc, a.state, a.out
        os.makedirs(self.out, exist_ok=True)
        self.cfg_path = os.path.join(self.out, "portal9-deploy-config.addon.temp.json")
        self.manifest = a.manifest or MANIFEST
        with open(self.manifest) as f:
            self.man = json.load(f)
        self.rows = []
        with open(PREDICTED) as f:
            self.pred = json.load(f)
        self.qr = self.pred["line"]["QuoteRegistry"]

    def cast(self, *args):
        return sh("cast", *args, "--rpc-url", self.rpc).stdout.strip()

    def nonce(self):
        return int(self.cast("call", self.cfg["addresses"]["safe"], "nonce()(uint256)").split()[0])

    def sign_off_12_13(self):
        """Round 8 (T9): every add-on gate needs the 12.13 record. The rehearsal writes it through the real tool (which
        reads 12.11b on the fork first), unless one is already beside the manifest, then checks it."""
        import acceptance  # noqa: E402
        tool = os.path.join(HERE, "acceptance.py")
        common = ["--config", CONFIG, "--predicted", PREDICTED, "--canary-manifest", self.manifest, "--rpc-url", self.rpc]
        if not os.path.exists(acceptance.record_path(self.manifest)):
            self.tool(tool, "record", *common, "--by", "rehearsal_addon.py", "--evidence", "a local anvil rehearsal")
        self.tool(tool, "check", *common)
        self.rows.append({"step": "12.13 sign-off", "record": os.path.basename(acceptance.record_path(self.manifest))})

    def write_cfg(self):
        with open(self.cfg_path, "w") as f:
            json.dump(self.cfg, f, indent=2)

    def load_cfg(self):
        with open(CONFIG) as f:
            self.cfg = json.load(f)
        self.cfg["addresses"]["safeOwners"] = OWNERS
        self.cfg["addresses"]["safeThreshold"] = 2
        self.cfg["addon"] = {"keeper": self.cfg["addresses"]["keeper"], "keepers": {self.cfg["addresses"]["keeper"]: True}, "namedHooks": {}, "assets": {}}
        self.write_cfg()

    def tool(self, *cmd):
        return sh(sys.executable, *cmd)

    def verify(self, path, n):
        sheet = path[:-5] + ".anchors.json"
        common = ["--bundle", path, "--nonce", str(n), "--config", self.cfg_path, "--predicted", PREDICTED, "--canary-manifest",
                  self.manifest, "--rpc-url", self.rpc]
        vb = os.path.join(HERE, "verify_batch.py")
        self.tool(vb, "anchors", *common, "--out", sheet)
        p = self.tool(vb, "verify", *common, "--anchors", sheet)
        h = re.search(r"SafeTx hash (0x[0-9a-f]{64})", p.stdout).group(1)
        with open(sheet) as f:
            if json.load(f)["anchors"][0]["safeTxHash"] != h:
                sys.exit(f"{path}: verify's SafeTx hash {h} is not the sheet's")
        return h, "simulated" if "simulated from the Safe" in p.stdout else "not simulated"

    def execute(self, path):
        with open(path) as f:
            txs = json.load(f)["transactions"]
        if len(txs) == 1:
            to, data, op = txs[0]["to"], txs[0]["data"], "0"
        else:
            packed = "0x" + "".join("00" + t["to"][2:].lower() + "0" * 64 + format(len(t["data"]) // 2 - 1, "064x") + t["data"][2:]
                                    for t in txs)
            to, data, op = MULTISEND, sh("cast", "calldata", "multiSend(bytes)", packed).stdout.strip(), "1"
        p = sh(sys.executable, os.path.join(HERE, "rehearsal_safe.py"), "--rpc", self.rpc, "--state", self.state, "exec",
               self.cfg["addresses"]["safe"], to, "0", data, op)
        return p.stdout.strip().splitlines()[-1]

    def step(self, label, build, note=""):
        n = self.nonce()
        path = os.path.join(self.out, f"{n:03d}-{re.sub(r'[^A-Za-z0-9-]', '-', label)}.json")
        build(path)
        h, sim = self.verify(path, n)
        res = self.execute(path)
        after = self.nonce()
        if after != n + 1:
            sys.exit(f"{label}: the Safe's nonce is {after}, not {n + 1}: {res}")
        row = {"step": label, "nonce": n, "safeTxHash": h, "simulated": sim, "result": res, "note": note}
        self.rows.append(row)
        print(f"{label}\tnonce {n}\t{h}\t{sim}\t{res}", flush=True)
        self.save()

    def save(self):
        with open(os.path.join(self.out, "steps.json"), "w") as f:
            json.dump(self.rows, f, indent=1)

    def addon(self, op, subject):
        def build(path):
            self.tool(os.path.join(HERE, "addon_batch.py"), "bundle", "--op", op, "--subject", subject, "--config", self.cfg_path,
                      "--predicted", PREDICTED, "--rpc-url", self.rpc, "--out", path)
        self.step(f"{op} {subject}", build)

    def venue(self, key):
        import arc_constants as ac
        v = ac.known_venue_by_key(key, self.cfg)

        def build(path):
            self.tool(os.path.join(HERE, "venues.py"), "bundle", "--factory", v["factory"], "--config", self.cfg_path, "--predicted",
                      PREDICTED, "--out", path)
        self.step(f"venue approve {key}", build)
        p = self.tool(os.path.join(HERE, "venues.py"), "evidence", "--factory", v["factory"], "--config", self.cfg_path,
                      "--predicted", PREDICTED, "--rpc-url", self.rpc)
        self.rows[-1]["evidence"] = p.stdout.strip().splitlines()[-1]
        print(f"    {p.stdout.strip().splitlines()[-1]}", flush=True)
        self.save()

    def route(self, name, admit=True):
        def build(path):
            self.tool(os.path.join(HERE, "price_pools.py"), "bundle", "--config", self.cfg_path, "--quote", name,
                      *(["--admit"] if admit else []), "--predicted", PREDICTED, "--rpc-url", self.rpc, "--out", path)
        self.step(f"price pools {name}", build)

    def enable_common(self):
        self.addon("set-reader", KIND_R)
        self.venue("RECORDER")
        self.addon("set-reader", KIND_S)
        self.venue("SAFE_FEED")
        self.addon("keeper", self.cfg["addresses"]["keeper"])

    def price_usd(self, addr):
        out = self.cast("call", self.qr, "priceUsd(address)(uint256,uint256,bool)", addr).splitlines()
        return out

    def now(self):
        return int(json.loads(self.cast("block", "latest", "--json"))["timestamp"], 16)


def refusals(r, label, *cmds):
    """Each command must be refused."""
    for cmd in cmds:
        p = sh(sys.executable, *cmd, check=False)
        if p.returncode == 0:
            sys.exit(f"{label}: NOT refused: {' '.join(cmd)}")
        msg = (p.stdout + p.stderr).strip().splitlines()[-1]
        print(f"    refused as it should be: {msg[:200]}", flush=True)
        r.rows.append({"step": label, "refused": msg[:400]})
    r.save()


def m1(r):
    import arc_constants as ac
    a = r.a
    r.load_cfg()
    now = r.now()
    expiry = now + 86_400
    feed, reader = ac.known_venue_by_key("SAFE_FEED", r.cfg)["factory"], ac.known_venue_by_key("SAFE_FEED", r.cfg)["readerAddress"]
    dec = int(r.cast("call", a.address, "decimals()(uint8)").split()[0])
    r.cfg["addon"]["assets"][a.asset] = {
        "address": a.address, "decimals": dec, "symbol": a.symbol or a.asset, "minCrankRaw": str(10 ** 18 * 10 ** dec // int(a.price)),
        "flags": 0, "maxDeviationBps": 0, "price": {"priceUsd1e18": str(a.price), "expiry": expiry},
        "pricePools": [{"venue": KIND_S, "factory": feed, "pool": a.address, "v4Key": ZERO_KEY, "twapWindow": 0, "minLiquidity": "1"}]}
    r.write_cfg()
    # before the enabling: the deploy's plan refuses it
    early = r.man["priceVenue"]["nonceAfter"] - 1
    t = os.path.join(r.out, "early.json")
    r.tool(os.path.join(HERE, "addon_batch.py"), "bundle", "--op", "set-reader", "--subject", KIND_S, "--config", r.cfg_path, "--predicted",
           PREDICTED, "--out", t)
    refusals(r, "a batch inside the deploy's plan", (os.path.join(HERE, "verify_batch.py"), "anchors", "--bundle", t, "--nonce", str(early),
                                                      "--config", r.cfg_path, "--predicted", PREDICTED, "--canary-manifest", r.manifest,
                                                      "--out", t + ".sheet"))
    r.enable_common()
    print("before set-price: priceUsd", r.price_usd(a.address), flush=True)
    r.addon("set-price", a.asset)
    r.route(a.asset)
    got = r.price_usd(a.address)
    print("priceUsd", got, flush=True)
    if got[-1].strip() != "true" or int(got[0].split()[0]) != int(a.price):
        sys.exit(f"the M1 quote does not price: {got}")
    adm = r.cast("call", r.qr, "admitted(address)(bool)", a.address)
    res = {"asset": a.asset, "address": a.address, "admitted": adm, "priceUsd": got, "feed": feed, "reader": reader, "expiry": expiry}
    pc = r.tool(os.path.join(HERE, "venues.py"), "post-check", "--factory", feed, "--config", r.cfg_path, "--predicted", PREDICTED,
                "--rpc-url", r.rpc, "--quote", a.asset, "--pool", a.address, "--twap-window", "0", "--min-liquidity", "1")
    res["postCheck"] = pc.stdout.strip().splitlines()[-1]
    print(res["postCheck"], flush=True)
    r.rows.append({"step": "result", **res})
    r.save()


def poke(r, recorder, asset, n, warp):
    """`n` samples `warp` seconds apart, from the unlocked keeper, reading the tick as the keeper does."""
    keeper = r.cfg["addresses"]["keeper"]
    key = r.key
    pid = sh("cast", "keccak", sh("cast", "abi-encode", "f(address,address,uint24,int24,address)", key["currency0"], key["currency1"],
                                  str(key["fee"]), str(key["tickSpacing"]), key["hooks"]).stdout.strip()).stdout.strip()
    slot = int(sh("cast", "keccak", sh("cast", "abi-encode", "f(bytes32,uint256)", pid, "6").stdout.strip()).stdout.strip(), 16)
    for i in range(n):
        sh("cast", "rpc", "evm_increaseTime", hex(warp), "--rpc-url", r.rpc)
        word = int(r.cast("storage", PM, hex(slot)), 16)
        tick = (word >> 160) & ((1 << 24) - 1)
        tick = tick - (1 << 24) if tick >= 1 << 23 else tick
        sh("cast", "send", recorder, "pokeChecked(address,int24,uint24)", asset, f"{tick}", "200", "--from", keeper, "--unlocked",
           "--rpc-url", r.rpc)


def m3(r):
    """M3 on a real v4 pool with simulated samples: one every half hour for a week (each a block, since a fork reads the
    host for each new block), then set-feed-params to the proposed defaults and enough 30-s samples for a 600-s window."""
    import arc_constants as ac
    import addon_batch as ab
    a = r.a
    r.load_cfg()
    rec = ac.known_venue_by_key("RECORDER", r.cfg)["factory"]
    q = r.cfg["quotes"][a.asset]
    r.key = {"currency0": a.address.lower(), "currency1": USDC, "fee": a.fee, "tickSpacing": a.spacing, "hooks": ZERO}
    pid = sh("cast", "keccak", sh("cast", "abi-encode", "f(address,address,uint24,int24,address)", a.address, USDC, str(a.fee),
                                  str(a.spacing), ZERO).stdout.strip()).stdout.strip()
    slot = int(sh("cast", "keccak", sh("cast", "abi-encode", "f(bytes32,uint256)", pid, "6").stdout.strip()).stdout.strip(), 16)
    liq = int(r.cast("storage", PM, hex(slot + 3)), 16) & ((1 << 128) - 1)
    floor = liq // 4
    print(f"the real pool {pid}: liquidity {liq}; floor {floor} (25%)", flush=True)
    feed = {"key": r.key, "minSpacing": 1800, "maxAge": 18000, "minSamples": 10, "minLiquidity": str(floor)}
    r.cfg["addon"]["assets"][a.asset] = {"feed": feed}
    r.write_cfg()
    r.enable_common()
    r.addon("add-feed", a.asset)
    poke(r, rec, a.address, a.samples, 1800)
    print(f"{a.samples} half-hourly samples simulated", flush=True)
    feed.update(minSpacing=ab.DEFAULT_MIN_SPACING_S, maxAge=ab.DEFAULT_MAX_AGE_S, minSamples=ab.DEFAULT_MIN_SAMPLES)
    r.write_cfg()
    r.addon("set-feed-params", a.asset)
    poke(r, rec, a.address, 25, 30)
    out = r.cast("call", rec, "consult(address,uint32)(int24,uint128,uint128,uint128,uint128,bool)", a.address, "600").splitlines()
    tick = int(out[0].split()[0])
    print(f"consult: {out}", flush=True)
    import measure
    price = measure.usd_per_whole_token(measure.sqrt_ratio_at_tick(tick), True, int(q["decimals"]), 6)
    lo, hi = price * 2 // 3, price * 2
    r.cfg["addon"]["assets"][a.asset]["band"] = {"lo": str(lo), "hi": str(hi)}
    r.write_cfg()
    print(f"the 600-s mean price {price}: band ({lo}, {hi}), hi / lo {hi / lo:.3f}", flush=True)
    # the ceiling: one wider, refused
    wide = json.loads(json.dumps(r.cfg))
    wide["addon"]["assets"][a.asset]["band"] = {"lo": str(lo), "hi": str(lo * ab.BAND_CEILING_HOOKLESS + 1)}
    wp = os.path.join(r.out, "wide.json")
    with open(wp, "w") as f:
        json.dump(wide, f)
    refusals(r, "a band over the ceiling", (os.path.join(HERE, "addon_batch.py"), "check", "--op", "set-band", "--subject", a.asset, "--config",
                                            wp, "--predicted", PREDICTED))
    r.addon("set-band", a.asset)
    q.update(pricePools=[{"venue": KIND_R, "factory": rec, "pool": a.address, "v4Key": ZERO_KEY, "twapWindow": 600,
                          "minLiquidity": str(floor)}], maxDeviationBps=0)
    r.write_cfg()
    pc = r.tool(os.path.join(HERE, "venues.py"), "post-check", "--factory", rec, "--config", r.cfg_path, "--predicted", PREDICTED, "--rpc-url",
                r.rpc, "--quote", a.asset, "--pool", a.address, "--twap-window", "600", "--min-liquidity", str(floor))
    print(pc.stdout.strip().splitlines()[-1], flush=True)
    r.route(a.asset)
    got = r.price_usd(a.address)
    print("priceUsd", got, flush=True)
    if got[-1].strip() != "true" or not lo <= int(got[0].split()[0]) <= hi:
        sys.exit(f"the M3 quote does not price inside its band: {got}")
    r.rows.append({"step": "result", "asset": a.asset, "liquidity": str(liq), "floor": str(floor), "consult": out, "band": [str(lo), str(hi)],
                   "postCheck": pc.stdout.strip().splitlines()[-1], "priceUsd": got})
    r.save()


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--rpc", required=True)
    ap.add_argument("--state", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--manifest")
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("m1")
    p.add_argument("--asset", required=True)
    p.add_argument("--symbol")
    p.add_argument("--address", required=True)
    p.add_argument("--price", required=True, type=int)
    p = sub.add_parser("m3")
    p.add_argument("--asset", required=True)
    p.add_argument("--address", required=True)
    p.add_argument("--fee", type=int, required=True)
    p.add_argument("--spacing", type=int, required=True)
    p.add_argument("--samples", type=int, default=340)  # a little over 7 days at 1,800 s
    a = ap.parse_args()
    r = Run(a)
    r.sign_off_12_13()
    (m1 if a.cmd == "m1" else m3)(r)


if __name__ == "__main__":
    main()
