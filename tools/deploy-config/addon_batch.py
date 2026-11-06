#!/usr/bin/env python3
"""Run D3 (T3): the Safe batches of the v4 quote add-on (ADDON_CONTRACTS.md §5), built OFFLINE from a config and verified
before signing by verify_batch.py (kinds `addon-<op>`), with the rigor of every other batch. Stdlib only.

ONE Safe transaction, ONE call, each re-derived from the config the batch names (meta.portal9ConfigSha256, A21 T2):

  op               subject           call                                                          config (cfg["addon"])
  set-reader       a kind            QuoteRegistry.setPriceReader(kind, the kind's add-on reader)  (the predicted file)
  keeper           an address        recorder.setKeeper(keeper, on)                                keepers[address] = on
  named-hook       an address        recorder.setNamedHook(hook, on)                               namedHooks[address] = on
  add-feed         an asset's name   recorder.addFeed(key, asset, minSpacing, maxAge, minSamples,  assets[name].feed
                                     minLiquidity)
  set-band         an asset's name   recorder.setBand(asset, lo, hi)                               assets[name].band
  set-feed-params  an asset's name   recorder.setFeedParams(asset, ...)                            assets[name].feed
  remove-feed      an asset's name   recorder.removeFeed(asset)                                    assets[name].removeFeed
  set-price        an asset's name   feed.setPrice(asset, price, expiry, override)                 assets[name].price
  clear-price      an asset's name   feed.clearPrice(asset)                                        assets[name].clearPrice

Round 8 (C3, runbook 6.8 H): two ops of TWO calls, one Safe transaction each (MultiSendCallOnly), for a wrong Safe price.
After clearPrice the registry's stored bond price still serves the bonded latch for 119 blocks and the bond level for
1,199, and the Safe cannot purge it; these two leave no window:
  correct-price    an asset's name   feed.setPrice(asset, price, expiry, override), then           assets[name].price
                                     QuoteRegistry.refreshBondPrice(asset)                         (as set-price)
  stop-price       an asset's name   QuoteRegistry.setPricePools(asset, its live spec unchanged),  assets[name].clearPrice
                                     then feed.clearPrice(asset); the spec read on chain must be   and the route in the
                                     the config's (setPricePools clears the shared bond price)     config
The feed's 50% limit compares with `baselineOf` (round 8 C2), which `clearPrice` keeps: a correct-price after a stop-price
is limited against the stopped price. Without the flag the feed takes one change of an asset's price per block, so a batch
holds at most one unflagged setPrice per asset, and a baseline set in the head block is refused until the next.

The venues themselves are venues.py's (setPriceVenue, kind `venue-approve` / `venue-withdraw`) and a route is
price_pools.py's. The temp config is the deploy config plus the `addon` block; its `quotes` stay the committed ones (A21 T2),
so a new asset is named here and not there. ONLY AFTER 12.11b: verify_batch.py refuses an add-on batch at a nonce before the
canary manifest's priceVenue.nonceAfter, and, reading the chain, while the Safe's nonce() is below it or launches are
paused: the add-on can never shift a nonce of the manifest's plan, or run on deploy day (design §7 item 6).

Every limit the contracts enforce is refused here first, and a batch is simulated from the Safe at `verify` when it is the
Safe's next transaction. NO transaction is sent by this tool or any other: enabling is M's decision and the Safe's
transaction; the signers verify (runbook §3.1).

    python3 tools/deploy-config/addon_batch.py check  --op add-feed --subject WETH --config TEMP.json [--rpc-url arc]
    python3 tools/deploy-config/addon_batch.py bundle --op add-feed --subject WETH --config TEMP.json --out B.json
                                               [--predicted P] [--rpc-url arc]
Needs both forge builds for the ABIs (contracts-portal9, contracts-portal9-addon).
"""
import argparse
import glob
import hashlib
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import arc_constants as ac  # noqa: E402
import verify_batch as vb  # noqa: E402
from rpc import RpcError, selector  # noqa: E402

# ---------------------------------------------------------------- what the contracts enforce (ArgusV6V4PriceRecorder)
MAX_MIN_SPACING_S = 3_600  # MAX_MIN_SPACING
MAX_AGE_SPACINGS = 10  # MAX_AGE_SPACINGS: maxAge <= 10 x minSpacing
MAX_MIN_SAMPLES = 255  # CARDINALITY - 1
MIN_WINDOW_S = 600  # the recorded reader's MIN_WINDOW
# ADDON_CONTRACTS.md §3's proposed defaults: a config may choose others inside the bounds above.
# Round 8 (C1): minSamples 15, raised from 10 (the contract's gap rule bounds an outage; this bounds a thin window).
DEFAULT_MIN_SPACING_S, DEFAULT_MAX_AGE_S, DEFAULT_MIN_SAMPLES, DEFAULT_WINDOW_S = 30, 150, 15, 600
MAX_CHANGE_BPS = 5_000  # ArgusV6SafePriceFeed.MAX_CHANGE_BPS

# ---------------------------------------------------------------- the band ceiling (M's decision: tooling, no contract change)
# The largest hi / lo verify_batch.py accepts in a setBand. M DECIDED THESE, 2026-11-02 (DR-C-115): 4 on a hookless key, 2 on a
# hooked one. The measured 7-day ranges are in ADDON_CONTRACTS.md §9.2 (600-s means, full-week USDC pools, head 29,147,998):
# hookless at most 1.77, so 4 leaves 2.26x. 19 pools of the launch hooks' kind (no Portal 9 pool exists yet) have a median of
# 1.74, so 2 leaves a median week 1.15x and 13 of the 19 weeks fit: run D3 proposed 3 for uptime, and M chose the bound (a price
# reads at most 1.41x high or 0.71x low around the band's centre), so a hooked quote pauses more often and the Safe resets its
# band. A wider band is a recorded price without a bound worth the name (model M2, which M ruled out), so raising one is an
# edit here, seen in a diff, and a new audit binding; no config can.
BAND_CEILING_HOOKLESS = 4
BAND_CEILING_HOOKED = 2

# ---------------------------------------------------------------- the recorder's hook rule (design §6.1, M 2026-11-01)
HOOK_FLAGS_MASK = (1 << 14) - 1
RETURN_DELTA_FLAGS = (1 << 3) | (1 << 2)  # BEFORE_SWAP_RETURNS_DELTA, AFTER_SWAP_RETURNS_DELTA
SWAP_FLAGS = (1 << 7) | (1 << 6)  # BEFORE_SWAP, AFTER_SWAP: a hook that runs on a swap can refuse one (round 8 C4)
DYNAMIC_FEE_FLAG = 0x800000  # v4's LPFeeLibrary.DYNAMIC_FEE_FLAG
TAX_HOOK_BITS = 0x28EC  # a Portal 9 TaxHook (HookSaltMiner.sol): its return-delta flags are the audited tax legs
M1_ONLY_FAMILIES = {0x2044: "Portal 7", 0x20CC: "Portal 8"}

ADDON_SIGS = {
    "set-reader": "setPriceReader(bytes32,address)", "keeper": "setKeeper(address,bool)",
    "named-hook": "setNamedHook(address,bool)",
    "add-feed": "addFeed((address,address,uint24,int24,address),address,uint32,uint32,uint32,uint128)",
    "set-band": "setBand(address,uint128,uint128)", "set-feed-params": "setFeedParams(address,uint32,uint32,uint32,uint128)",
    "remove-feed": "removeFeed(address)", "set-price": "setPrice(address,uint256,uint64,bool)",
    "clear-price": "clearPrice(address)",
}
# Round 8 (C3): the two-call ops (runbook 6.8 H); each is re-derived in full like the others (expected_calls)
COMPOSITE_OPS = ("correct-price", "stop-price")
OPS = tuple(ADDON_SIGS) + COMPOSITE_OPS
REFRESH_SIG = "refreshBondPrice(address)"
ADDON_ARTIFACTS = ac.ADDON_CONTRACT_NAMES


def Refused(msg):
    return vb.Refused(msg)


def batch_name(op, subject):
    return f"Portal 9 addon {op} {subject} (ADDON_CONTRACTS 5)"


_INDEX = {}


def abi_index():
    """The Portal 9 build's ABI index, plus the add-on's four contracts: only for an add-on batch, so no deploy batch can
    ever decode an add-on call. Once per process (the artifacts do not change under a run)."""
    if _INDEX:
        return _INDEX
    idx = dict(vb.abi_index())
    arts = [p for n in ADDON_ARTIFACTS for p in glob.glob(os.path.join(ac.ADDON_OUT, f"{n}.sol", f"{n}.json"))]
    if len(arts) != len(ADDON_ARTIFACTS):
        raise Refused("no build of the add-on (cd contracts-portal9-addon && forge build)")
    for p in sorted(arts):
        with open(p) as f:
            for fn in json.load(f).get("abi", []):
                if fn.get("type") == "function":
                    sig = f"{fn['name']}({','.join(vb.canon(i) for i in fn['inputs'])})"
                    e = idx.setdefault(selector(sig), {"signature": sig, "inputs": fn["inputs"], "contracts": []})
                    e["contracts"].append(os.path.splitext(os.path.basename(p))[0])
    _INDEX.update(idx)
    return _INDEX


# ---------------------------------------------------------------- reading the config
def venue(cfg, key):
    """The KNOWN_VENUES row of this kind of config, or Refused (the predicted file names it)."""
    try:
        return ac.known_venue_by_key(key, cfg)
    except KeyError:
        raise Refused(f"no add-on {key} for this config: {os.path.basename(ac.addon_predicted_path(cfg))} does not exist "
                      "(tools/portal9-addon-deploy predict)") from None


def addon_block(cfg):
    a = cfg.get("addon")
    if not isinstance(a, dict):
        raise Refused("the config has no `addon` block")
    return a


def asset_of(cfg, name):
    """(the asset's block in addon.assets, its address). A committed quote keeps its committed address; any other asset
    is named here, is not USDC or zero, and is no committed quote under another name."""
    blk = (addon_block(cfg).get("assets") or {}).get(name)
    if not isinstance(blk, dict):
        raise Refused(f"addon.assets has no {name!r}")
    quotes = cfg.get("quotes") or {}
    addr = (quotes.get(name) or {}).get("address") or blk.get("address")
    if not re.fullmatch(r"0x[0-9a-fA-F]{40}", addr or ""):
        raise Refused(f"addon.assets.{name}.address {addr!r} is not an address")
    a = vb.lo(addr)
    if a in (vb.lo(ac.USDC), vb.ZERO):
        raise Refused(f"addon.assets.{name} is {addr}: USDC and native are no asset (BadAsset)")
    if name in quotes and blk.get("address") and vb.lo(blk["address"]) != a:
        raise Refused(f"addon.assets.{name}.address {blk['address']} is not the committed quote's {addr}")
    for other, q in quotes.items():
        if other != name and vb.lo(q.get("address")) == a:
            raise Refused(f"addon.assets.{name} is the committed quote {other}: name it {other}")
    return blk, a


def uint(v, bits, what):
    """An unsigned integer of `bits` from the config (a JSON int or a decimal string; never a bool)."""
    if isinstance(v, str) and re.fullmatch(r"[0-9]+", v):
        v = int(v)
    if type(v) is not int or v < 0 or v >= 1 << bits:
        raise Refused(f"{what} {v!r} is not a uint{bits}")
    return v


# ---------------------------------------------------------------- the rules, before the contract refuses
def feed_param_problems(p, window=DEFAULT_WINDOW_S):
    """The recorder's `_checkParams`, and `consult`'s WindowTooThin for `window`. `p`: minSpacing, maxAge, minSamples,
    minLiquidity."""
    bad = []
    try:
        spacing, age, samples = (uint(p.get(k), 32, f"feed.{k}") for k in ("minSpacing", "maxAge", "minSamples"))
        floor = uint(p.get("minLiquidity"), 128, "feed.minLiquidity")
    except vb.Refused as e:
        return [str(e)]
    if not 1 <= spacing <= MAX_MIN_SPACING_S:
        bad.append(f"minSpacing {spacing} is not in [1, {MAX_MIN_SPACING_S}] s (BadFeedParams)")
    if age < spacing or age > spacing * MAX_AGE_SPACINGS:
        bad.append(f"maxAge {age} is not in [minSpacing {spacing}, {MAX_AGE_SPACINGS} x minSpacing] (BadFeedParams; design "
                   "§6.5)")
    if not 1 <= samples <= MAX_MIN_SAMPLES:
        bad.append(f"minSamples {samples} is not in [1, {MAX_MIN_SAMPLES}] (BadFeedParams)")
    if floor == 0:
        bad.append("minLiquidity is 0 (BadFeedParams)")
    if window < MIN_WINDOW_S:
        bad.append(f"the window {window} s is under {MIN_WINDOW_S} s (the reader's MIN_WINDOW)")
    if samples * 2 * spacing < window:
        bad.append(f"minSamples {samples} x 2 x minSpacing {spacing} is under the window {window} s (WindowTooThin; design "
                   f"§6.5: at least {-(-window // (2 * max(spacing, 1)))} samples)")
    return bad


def key_of(feed):
    k = feed.get("key")
    if not isinstance(k, dict):
        raise Refused("feed.key is missing")
    out = {"currency0": vb.lo(k.get("currency0")), "currency1": vb.lo(k.get("currency1")),
           "fee": uint(k.get("fee"), 24, "key.fee"), "hooks": vb.lo(k.get("hooks") or vb.ZERO)}
    ts = k.get("tickSpacing")
    if type(ts) is not int or not 1 <= ts <= 32_767:
        raise Refused(f"key.tickSpacing {ts!r} is not in [1, 32767]")
    out["tickSpacing"] = ts
    for c in ("currency0", "currency1", "hooks"):
        if not re.fullmatch(r"0x[0-9a-f]{40}", out[c]):
            raise Refused(f"key.{c} is not an address")
    return out


def key_problems(key, asset):
    """The recorder's `_checkCounter`, and v4's currency order: the asset is one side, the other is USDC or native."""
    c0, c1 = key["currency0"], key["currency1"]
    if int(c0, 16) >= int(c1, 16):
        return ["key.currency0 is not below key.currency1 (v4 refuses it)"]
    if asset not in (c0, c1):
        return [f"the asset {asset} is not a currency of the key (AssetNotInKey)"]
    counter = c1 if asset == c0 else c0
    if counter not in (vb.lo(ac.USDC), vb.ZERO):
        return [f"the counter {counter} is neither USDC nor native (BadCounter)"]
    return []


def hook_family_problem(hook):
    """Offline, from the address's permission bits: a hook no feed may carry. Portal 7/8 tokens are M1 only (M's decision,
    2026-11-01); any other hook with a swap return-delta flag can run its own curve, so slot0 need not be the price."""
    bits = int(hook, 16) & HOOK_FLAGS_MASK
    if bits in M1_ONLY_FAMILIES:
        return (f"the hook {hook} has {M1_ONLY_FAMILIES[bits]}'s bits 0x{bits:04x}: {M1_ONLY_FAMILIES[bits]} tokens are M1 "
                "only (SAFE_SET_PRICE; M's decision, ADDON_CONTRACTS.md §1)")
    if bits & RETURN_DELTA_FLAGS and bits != TAX_HOOK_BITS:
        return f"the hook {hook} carries a swap return-delta flag (bits 0x{bits:04x}), and it is no Portal 9 TaxHook"
    if bits & SWAP_FLAGS and bits != TAX_HOOK_BITS:
        return (f"the hook {hook} carries a swap callback (bits 0x{bits:04x}: BEFORE_SWAP or AFTER_SWAP), and it is no "
                "Portal 9 TaxHook: a hook that runs on a swap can refuse one (HookGatesSwaps, round 8 C4)")
    return None


def hook_chain_problem(rpc, cfg, predicted, key, asset):
    """On chain: the recorder's allowlist. A TaxHook must be the asset's own launch's hook, read from the Portal (a hook
    with those bits and no launch is refused); any other hook must be one the Safe named on the recorder."""
    hook = key["hooks"]
    if int(hook, 16) & HOOK_FLAGS_MASK == TAX_HOOK_BITS:
        rec = vb.eth_call(rpc, predicted["portal"]["address"], selector("launches(address)") + vb.word(asset).hex())
        got = "0x" + rec[12:32].hex() if len(rec) >= 32 else None
        return None if got == hook else (f"the hook {hook} is not the launch's own (Portal.launches({asset}).hook is {got}): "
                                         "a Portal 9 TaxHook passes only as the asset's own launch's hook")
    r = vb.eth_call(rpc, venue(cfg, "RECORDER")["factory"], selector("isNamedHook(address)") + vb.word(hook).hex())
    if len(r) == 32 and int.from_bytes(r, "big") == 1:
        return None
    return f"the hook {hook} is not named on the recorder (isNamedHook; batch `named-hook` first)"


def addon_keeper_problem(cfg, a, subject):
    """Who setKeeper may switch on (M, 2026-11-02, DR-C-115; keeper run B18's follow-up): the dedicated key the config names as
    `addon.keeper`, role `addon` in the keeper's operations.json. Never an actor of the line. In production never the crank
    wallet `addresses.keeper` either: a rehearsal config's keeper is its one stand-in, so only there may the two be the same."""
    addresses = cfg.get("addresses") or {}
    named = addon_block(cfg).get("keeper")
    if not named or a != vb.lo(named):
        return f"setKeeper({subject}, true): the add-on's keeper is addon.keeper ({named}); only a revocation names another address"
    for role in ("safe", "deployer", "canaryTrader"):
        if addresses.get(role) and a == vb.lo(addresses[role]):
            return f"setKeeper({subject}, true): addon.keeper is addresses.{role}"
    if "_standIns" not in cfg and addresses.get("keeper") and a == vb.lo(addresses["keeper"]):
        return (f"setKeeper({subject}, true): addon.keeper is the crank wallet addresses.keeper; production feeds from a dedicated "
                "key (DR-C-115)")
    return None


def band_ceiling(key):
    return BAND_CEILING_HOOKED if int(key["hooks"], 16) else BAND_CEILING_HOOKLESS


def band_problems(lo, hi, key):
    """`setBand`'s 0 < lo < hi, and M's ceiling on hi / lo, by the feed's key."""
    if lo == 0 or hi <= lo:
        return [f"the band ({lo}, {hi}) is not 0 < lo < hi (BadBand)"]
    ceiling = band_ceiling(key)
    if hi > lo * ceiling:
        kind = "hooked" if int(key["hooks"], 16) else "hookless"
        return [f"the band's hi / lo is {hi / lo:.4f}, above the {kind} ceiling {ceiling} (addon_batch.py "
                "BAND_CEILING_*; M's decision, ADDON_CONTRACTS.md §1 and §9)"]
    return []


def price_change_problem(old, new):
    """`setPrice`'s limit: a change above MAX_CHANGE_BPS of the baseline, the last price set (round 8 C2: `baselineOf`,
    which `clearPrice` does not delete, so after a stop the next price is compared with the stopped one). None for an
    asset's very first price."""
    if not old:
        return None
    if abs(new - old) * 10_000 > old * MAX_CHANGE_BPS:
        return (f"the price {new} changes the last price set {old} by {abs(new - old) * 100 / old:.2f}%, above the feed's "
                f"{MAX_CHANGE_BPS / 100:g}% (ChangeTooLarge)")
    return None


def one_change_per_block_problem(base_price, base_block, head_block, new):
    """Round 8 C2: without the flag the feed refuses a second, different price in the block its baseline was set in
    (OneChangePerBlock). A batch runs after the head, so this refuses only a baseline set in the head block itself (a
    simulation there refuses; wait one block and rebuild). The same rule inside one batch is `batch_price_problem`."""
    if base_price and new != base_price and base_block >= head_block:
        return (f"the feed's baseline was set in block {base_block}, the chain's head (OneChangePerBlock): without "
                "overrideMaxChange a second, different price needs a later block; wait one block and rebuild")
    return None


def batch_price_problem(calls, sigs):
    """Round 8 C2: the feed takes one unflagged change of an asset's price per block, and one Safe transaction runs in one
    block, so a batch may hold at most one unflagged `setPrice` per asset (a `clearPrice` is not a change: it leaves the
    baseline)."""
    seen = {}
    sel = selector(ADDON_SIGS["set-price"])
    for to, data in calls:
        if not data.startswith(sel):
            continue
        raw = bytes.fromhex(data[10:])
        asset, flag = "0x" + raw[12:32].hex(), int.from_bytes(raw[96:128], "big") != 0
        if flag:
            continue
        key = (vb.lo(to), asset)
        seen[key] = seen.get(key, 0) + 1
        if seen[key] > 1:
            return (f"the batch sets {asset}'s price twice without overrideMaxChange: the feed takes one unflagged change "
                    "per block, and one Safe transaction is one block (OneChangePerBlock)")
    return None


# ---------------------------------------------------------------- reading the chain
def chain_now(rpc):
    return int(rpc.call("eth_getBlockByNumber", ["latest", False], cache=False)["timestamp"], 16)


def chain_head_block(rpc):
    """The head's number (a node that omits it reads as 0: then OneChangePerBlock is left to the simulation)."""
    b = rpc.call("eth_getBlockByNumber", ["latest", False], cache=False)
    return int(b.get("number") or "0x0", 16)


def feed_baseline(rpc, feed_addr, asset):
    """ArgusV6SafePriceFeed.baselineOf(asset): (price, blockNumber), round 8 C2. A feed that does not answer it is not
    this build's: refused, never read as "no baseline"."""
    r = vb.eth_call(rpc, feed_addr, selector("baselineOf(address)") + vb.word(asset).hex())
    if len(r) != 64:
        raise Refused(f"the feed {feed_addr} did not answer baselineOf({asset}): not the round 8 feed (C2)")
    return int.from_bytes(r[:32], "big"), int.from_bytes(r[32:], "big")


def feed_read(rpc, feed_addr, asset):
    """ArgusV6SafePriceFeed.priceOf(asset): (price, expiry)."""
    r = vb.eth_call(rpc, feed_addr, selector("priceOf(address)") + vb.word(asset).hex())
    if len(r) != 64:
        raise Refused(f"the feed {feed_addr} did not answer priceOf({asset})")
    return int.from_bytes(r[:32], "big"), int.from_bytes(r[32:], "big")


def max_expiry_span(rpc, feed_addr):
    r = vb.eth_call(rpc, feed_addr, selector("maxExpirySpan()"))
    if len(r) != 32:
        raise Refused(f"the feed {feed_addr} did not answer maxExpirySpan()")
    return int.from_bytes(r, "big")


FEED_FIELDS = ("poolId", "minSpacing", "maxAge", "minSamples", "index", "card", "lastTick", "nativeCounter", "minLiquidity",
               "bandLo", "bandHi")


def recorder_feed(rpc, recorder, asset):
    """ArgusV6V4PriceRecorder.feed(asset) as a dict (poolId int 0 = no feed)."""
    r = vb.eth_call(rpc, recorder, selector("feed(address)") + vb.word(asset).hex())
    if len(r) != 32 * len(FEED_FIELDS):
        raise Refused(f"the recorder {recorder} did not answer feed({asset})")
    return {k: int.from_bytes(r[i * 32:(i + 1) * 32], "big") for i, k in enumerate(FEED_FIELDS)}


def recorder_key(rpc, recorder, asset):
    """ArgusV6V4PriceRecorder.keyOf(asset) in key_of's form, or None when the asset has no feed yet."""
    r = vb.eth_call(rpc, recorder, selector("keyOf(address)") + vb.word(asset).hex())
    if len(r) != 160:
        raise Refused(f"the recorder {recorder} did not answer keyOf({asset})")
    w = [int.from_bytes(r[i:i + 32], "big") for i in range(0, 160, 32)]
    if not w[3]:  # a real key's tick spacing is never 0
        return None
    return {"currency0": "0x" + r[12:32].hex(), "currency1": "0x" + r[44:64].hex(), "fee": w[2], "tickSpacing": w[3],
            "hooks": "0x" + r[140:160].hex()}


# ---------------------------------------------------------------- one call per op, from the config
def expected_call(cfg, predicted, sigs, op, subject, rpc=None, out=None):
    """(to, calldata) of this batch, after every rule of its op. `out` receives the warnings (default stdout)."""
    out = out or sys.stdout
    if op not in OPS:
        raise Refused(f"unknown add-on op {op!r} ({', '.join(OPS)})")
    sig = ADDON_SIGS[op]
    rec, feed = venue(cfg, "RECORDER"), venue(cfg, "SAFE_FEED")
    if op == "set-reader":
        if subject not in ac.ADDON_KINDS:
            raise Refused(f"setPriceReader {subject!r}: this batch sets the add-on's two kinds only {ac.ADDON_KINDS}; a line "
                          "kind's reader is bundle 1's")
        v = feed if subject == feed["kind"] else rec
        qr = (predicted.get("line") or {}).get("QuoteRegistry")
        if not qr:
            raise Refused("the predicted file has no line.QuoteRegistry")
        return qr, vb.calldata(sigs, sig, [vb.b32(subject), vb.lo(v["readerAddress"])])
    if op == "keeper":
        keepers = {vb.lo(k): x for k, x in (addon_block(cfg).get("keepers") or {}).items()}
        a = vb.lo(subject)
        if a not in keepers or type(keepers[a]) is not bool:
            raise Refused(f"addon.keepers has no true / false for {subject}")
        if keepers[a]:
            problem = addon_keeper_problem(cfg, a, subject)
            if problem:
                raise Refused(problem)
        return rec["factory"], vb.calldata(sigs, sig, [a, keepers[a]])
    if op == "named-hook":
        hooks = {vb.lo(k): x for k, x in (addon_block(cfg).get("namedHooks") or {}).items()}
        a = vb.lo(subject)
        if a not in hooks or type(hooks[a]) is not bool:
            raise Refused(f"addon.namedHooks has no true / false for {subject}")
        if hooks[a]:
            why = hook_family_problem(a)
            if why or int(a, 16) & HOOK_FLAGS_MASK == TAX_HOOK_BITS:
                raise Refused(why or f"setNamedHook({subject}, true): a Portal 9 TaxHook is never named, it passes as its "
                              "launch's own; and it carries a return-delta flag (HookHasReturnDelta)")
            if rpc is None:
                raise Refused(f"setNamedHook({subject}, true): the hook's code is read on chain (naming pins its code "
                              "hash): pass --rpc-url")
            if len(rpc.call("eth_getCode", [a, "latest"], cache=False) or "0x") <= 2:
                raise Refused(f"setNamedHook({subject}, true): the address has no code (HookHasNoCode, round 8 C4): code "
                              "deployed later would be trusted unseen")
            print(f"NOTE: setNamedHook({subject}, true) pins the hook's code hash, not a proxy's logic: signers, read its "
                  "runtime code first (ADDON_CONTRACTS.md §5, round 8 C4).", file=out)
        return rec["factory"], vb.calldata(sigs, sig, [a, hooks[a]])

    blk, asset = asset_of(cfg, subject)
    if op in ("add-feed", "set-feed-params"):
        f = blk.get("feed")
        if not isinstance(f, dict):
            raise Refused(f"addon.assets.{subject}.feed is missing")
        bad = feed_param_problems(f)
        if bad:
            raise Refused(f"{op} {subject}: " + "; ".join(bad))
        params = [int(f["minSpacing"]), int(f["maxAge"]), int(f["minSamples"]), int(f["minLiquidity"])]
        if op == "set-feed-params":
            return rec["factory"], vb.calldata(sigs, sig, [asset] + params)
        key = key_of(f)
        bad = key_problems(key, asset)
        if bad:
            raise Refused(f"add-feed {subject}: " + "; ".join(bad))
        if int(key["hooks"], 16):
            why = hook_family_problem(key["hooks"])
            if why:
                raise Refused(f"add-feed {subject}: {why}")
            named = int(key["hooks"], 16) & HOOK_FLAGS_MASK != TAX_HOOK_BITS  # a TaxHook passes only as the launch's own
            if named and key["fee"] == DYNAMIC_FEE_FLAG:
                raise Refused(f"add-feed {subject}: a named hook on a dynamic-fee key: its owner would set the fee "
                              "(NamedHookDynamicFee, round 8 C4)")
            if rpc is None:
                raise Refused(f"add-feed {subject}: a hooked key's allowlist is read on chain: pass --rpc-url")
            why = hook_chain_problem(rpc, cfg, predicted, key, asset)
            if why:
                raise Refused(f"add-feed {subject}: {why}")
        return rec["factory"], vb.calldata(sigs, sig, [key, asset] + params)
    if op == "set-band":
        band, f = blk.get("band"), blk.get("feed")
        if not isinstance(band, dict) or not isinstance(f, dict):
            raise Refused(f"addon.assets.{subject}.band and .feed (its key) are needed")
        lo, hi = uint(band.get("lo"), 128, "band.lo"), uint(band.get("hi"), 128, "band.hi")
        key = key_of(f)
        if rpc is not None:  # the ceiling goes by the feed's real key, once it has one
            live = recorder_key(rpc, rec["factory"], asset)
            if live is not None and live != key:
                raise Refused(f"set-band {subject}: the recorder's key for it is {live}, not the config's {key}")
        bad = band_problems(lo, hi, key)
        if bad:
            raise Refused(f"set-band {subject}: " + "; ".join(bad))
        return rec["factory"], vb.calldata(sigs, sig, [asset, lo, hi])
    if op == "remove-feed":
        if blk.get("removeFeed") is not True:
            raise Refused(f"addon.assets.{subject}.removeFeed is not true: a removal is named in the config")
        return rec["factory"], vb.calldata(sigs, sig, [asset])
    if op == "clear-price":
        if blk.get("clearPrice") is not True:
            raise Refused(f"addon.assets.{subject}.clearPrice is not true: a clearing is named in the config")
        return feed["factory"], vb.calldata(sigs, sig, [asset])
    # set-price
    p = blk.get("price")
    if not isinstance(p, dict):
        raise Refused(f"addon.assets.{subject}.price is missing")
    price = uint(p.get("priceUsd1e18"), 192, "price.priceUsd1e18")
    expiry = uint(p.get("expiry"), 64, "price.expiry")
    flag = p.get("overrideMaxChange", False)
    if type(flag) is not bool:
        raise Refused(f"price.overrideMaxChange {flag!r} is not true / false")
    if price == 0:
        raise Refused(f"set-price {subject}: the price is 0 (BadPrice)")
    if rpc is None:
        raise Refused(f"set-price {subject}: the expiry's limit and the last price set are read on chain: pass --rpc-url")
    now, span = chain_now(rpc), max_expiry_span(rpc, feed["factory"])
    if expiry <= now or expiry > now + span:
        raise Refused(f"set-price {subject}: the expiry {expiry} is not in (now {now}, now + the feed's maximum {span} s] "
                      "(BadExpiry)")
    base_price, base_block = feed_baseline(rpc, feed["factory"], asset)
    why = price_change_problem(base_price, price)
    if why and not flag:
        raise Refused(f"set-price {subject}: {why}; a batch that means it sets price.overrideMaxChange true")
    if not flag:
        late = one_change_per_block_problem(base_price, base_block, chain_head_block(rpc), price)
        if late:
            raise Refused(f"set-price {subject}: {late}")
    if flag:
        print(f"WARNING: set-price {subject} carries overrideMaxChange: " + (why or "(the change is within the limit)")
              + ". Signers: read the old and the new price before signing; the event marks it.", file=out)
    return feed["factory"], vb.calldata(sigs, sig, [asset, price, expiry, flag])


def expected_calls(cfg, predicted, sigs, op, subject, rpc=None, out=None):
    """[(to, calldata)] of this batch: one call, or round 8's two (C3, runbook 6.8 H)."""
    calls = _expected_calls(cfg, predicted, sigs, op, subject, rpc, out)
    why = batch_price_problem(calls, sigs)
    if why:
        raise Refused(f"{op} {subject}: {why}")
    return calls


def _expected_calls(cfg, predicted, sigs, op, subject, rpc=None, out=None):
    if op not in COMPOSITE_OPS:
        return [expected_call(cfg, predicted, sigs, op, subject, rpc, out)]
    qr = (predicted.get("line") or {}).get("QuoteRegistry")
    if not qr:
        raise Refused("the predicted file has no line.QuoteRegistry")
    blk, asset = asset_of(cfg, subject)
    q = vb.quote_block(cfg, subject) or blk
    if not any(p.get("venue") == "SAFE_SET_PRICE" for p in q.get("pricePools") or []):
        raise Refused(f"{op} {subject}: the config's route for {subject} is not on the Safe feed (SAFE_SET_PRICE): {op} is "
                      "for a quote priced by the Safe (runbook 6.8 H)")
    if rpc is None:
        raise Refused(f"{op} {subject}: the route and the price are read on chain: pass --rpc-url")
    if op == "correct-price":
        if blk.get("clearPrice") is True:
            raise Refused(f"correct-price {subject}: addon.assets.{subject}.clearPrice is true; a correction sets a price")
        first = expected_call(cfg, predicted, sigs, "set-price", subject, rpc, out)
        return [first, (qr, vb.calldata(sigs, REFRESH_SIG, [asset]))]
    if blk.get("clearPrice") is not True:
        raise Refused(f"stop-price {subject}: addon.assets.{subject}.clearPrice is not true: a stop is named in the config")
    bad = live_route_problems(rpc, cfg, predicted, subject)
    if bad:
        raise Refused(f"stop-price {subject}: setPricePools must re-set the live route unchanged, and the config's is not "
                      "the chain's: " + "; ".join(bad))
    spp = vb.expected_pricepools(cfg, predicted, sigs, subject, False, rpc)
    return spp + [expected_call(cfg, predicted, sigs, "clear-price", subject, rpc, out)]


def targets(cfg):
    """The two contracts an add-on batch may call, beside the line (empty until the predicted file exists)."""
    return {vb.lo(v["factory"]) for v in ac.addon_venues(cfg)}


def check_batch(batch, cfg, predicted, sigs, op, subject, rpc=None):
    vb.same_calls(batch, expected_calls(cfg, predicted, sigs, op, subject, rpc), f"addon {op} {subject}")


def uses_addon(kind, name, cfg):
    """True when a batch of this kind reaches the add-on: its own ops, a venue batch for its venues, a route onto them."""
    if kind.startswith("addon-"):
        return True
    if kind in ("venue-approve", "venue-withdraw"):
        return name in ac.ADDON_VENUE_CONTRACTS
    if kind in ("pricepools", "pricepools-admit"):
        return any(p.get("venue") in ac.ADDON_KINDS for p in (vb.quote_block(cfg, name) or {}).get("pricePools") or [])
    return False


def after_12_11b_problem(manifest, nonce, rpc=None, predicted=None, safe=None, manifest_path=None):
    """Design §7 item 6: the add-on is enabled after 12.11b, never on deploy day. Refuses without a manifest (nothing shows
    where 12.11b is), a nonce inside the manifest's plan, and on chain a Safe whose nonce() has not reached it or launches
    still paused. Round 8 (T9): and unless 12.13 is signed off (acceptance.py's record beside `manifest_path`, bound to
    that manifest) and, on chain, QuoteRegistry.priceVenues(the generated post-deploy venue) is (true, its kind): a Safe
    rejection at 12.11b's nonce moves nonce() past it and approves nothing."""
    pv = (manifest or {}).get("priceVenue") or {}
    after = pv.get("nonceAfter")
    if type(after) is not int:
        return ("the canary manifest has no priceVenue.nonceAfter: an add-on batch needs the plan it must follow (design §7 "
                "item 6)")
    if nonce < after:
        return (f"nonce {nonce} is inside the deploy's plan: the add-on's first nonce is {after}, after 12.11b (design §7 "
                "item 6)")
    if rpc is not None:
        got = int.from_bytes(vb.eth_call(rpc, safe, selector("nonce()"))[:32], "big")
        if got < after:
            return f"the Safe's nonce() is {got}: 12.11b has not executed (the add-on follows nonce {after}; design §7 item 6)"
        lc = (predicted.get("line") or {}).get("LineControl")
        r = vb.eth_call(rpc, lc, selector("launchesPaused()"))
        if len(r) != 32 or int.from_bytes(r, "big") != 0:
            return "launches are still paused: the add-on is enabled after the final unpause (design §7 item 6)"
    import acceptance  # noqa: E402  (round 8, T9)
    call = (lambda to, data: vb.eth_call(rpc, to, data)) if rpc is not None else None
    bad = acceptance.addon_gate_problems(manifest, manifest_path, call, predicted, safe)
    if bad:
        return "; ".join(bad) + " (round 8, T9: never on deploy day)"
    return None


def addon_predicted_binding_problem(batch, cfg):
    """AF-93's rule for the add-on's own file: an add-on batch names the sha256 of the predicted file it was built from."""
    want = (batch.get("meta") or {}).get("portal9AddonPredictedSha256")
    path = ac.addon_predicted_path(cfg)
    if want is None:
        return "the batch names no add-on predicted file (meta.portal9AddonPredictedSha256): rebuild it"
    if not os.path.exists(path):
        return f"{os.path.basename(path)} does not exist"
    got = vb.file_sha256(path)
    if str(want).lower() != got:
        return f"the batch was built from another add-on predicted file (its sha256 {want}, this one's {got})"
    return None


def route_chain_problems(rpc, cfg, name):
    """Run D3 (T4), `verify` of a price-pools batch, for a route onto the add-on: a new asset has code and the config's
    decimals; a recorded pool's feed exists, its band is set and within its ceiling, its window is not too thin for the
    feed; a Safe price is set and unexpired. Each is what `setPricePools` or the reader would refuse, named first."""
    q = vb.quote_block(cfg, name)
    bad = []
    pools = [p for p in (q.get("pricePools") or []) if p.get("venue") in ac.ADDON_KINDS]
    if not pools:
        return bad
    asset = vb.lo(q["address"])
    if name not in (cfg.get("quotes") or {}):
        if len(rpc.call("eth_getCode", [asset, "latest"], cache=False) or "0x") <= 2:
            bad.append(f"the asset {asset} has no code")
        r = vb.eth_call(rpc, asset, selector("decimals()"))
        if len(r) != 32 or int.from_bytes(r, "big") != q.get("decimals"):
            bad.append(f"the asset's decimals() on chain is not the config's {q.get('decimals')!r}")
    for p in pools:
        if p["venue"] == vb.RECORDED_KIND:
            rec = venue(cfg, "RECORDER")["factory"]
            f = recorder_feed(rpc, rec, asset)
            if not f["poolId"]:
                bad.append(f"the recorder has no feed for {name} (batch `add-feed` first)")
                continue
            if not f["bandHi"]:
                bad.append(f"the feed of {name} has no band (batch `set-band` first: the reader refuses BandNotSet)")
            else:
                live = recorder_key(rpc, rec, asset)
                bad += band_problems(f["bandLo"], f["bandHi"], live)
            params = {k: f[k] for k in ("minSpacing", "maxAge", "minSamples", "minLiquidity")}
            bad += feed_param_problems(params, int(p["twapWindow"]))
        else:
            price, expiry = feed_read(rpc, venue(cfg, "SAFE_FEED")["factory"], asset)
            if not price:
                bad.append(f"the feed has no price for {name} (batch `set-price` first)")
            elif expiry < chain_now(rpc):
                bad.append(f"the feed's price for {name} expired at {expiry}")
    return bad


# ArgusV6Types PricePool, as QuoteRegistry.pricePools(address) returns it (venues.POOL_TYPE; repeated to keep the imports one way)
_POOL_TYPE = ("tuple", [("reader", ("elem", "address")), ("currentPriceOnly", ("elem", "bool")),
                        ("kind", ("elem", "bytes32")), ("pool", ("elem", "address")), ("poolId", ("elem", "bytes32")),
                        ("quoteIsToken0", ("elem", "bool")), ("usdDecimals", ("elem", "uint8")),
                        ("twapWindow", ("elem", "uint32")), ("minLiquidity", ("elem", "uint128"))])


def chain_routes_problems(rpc, cfg, predicted):
    """Round 8 (T12; Andrew: "`check --after addon` does not check routes"): every quote or asset whose route in the config
    (the temp config `C` of runbook 6.8) is on an add-on venue is admitted, and its QuoteRegistry.pricePools on chain are
    exactly the config's (count, kind, pool: the recorder or the feed for an add-on entry, window, floor, the kind's add-on
    reader, the band), and `route_chain_problems` holds (a recorded route's feed and band, a Safe price set and unexpired).
    Returns (problems, the names checked)."""
    names = list(cfg.get("quotes") or {}) + [n for n in (addon_block(cfg).get("assets") or {}) if n not in (cfg.get("quotes") or {})]
    bad, checked = [], []
    for name in names:
        q = vb.quote_block(cfg, name) or {}
        if q.get("isUsd") or not any(p.get("venue") in ac.ADDON_KINDS for p in q.get("pricePools") or []):
            continue
        checked.append(name)
        live = live_route_problems(rpc, cfg, predicted, name)
        bad += [f"{name}: {x}" for x in live]
        if not any("admitted" in x for x in live):
            bad += [f"{name}: {x}" for x in route_chain_problems(rpc, cfg, name)]
    return bad, checked


def live_route_problems(rpc, cfg, predicted, name):
    """`name`'s route on chain against the config's: admitted, QuoteRegistry.pricePools (count, kind, pool: the recorder
    or the feed for an add-on entry, the kind's add-on reader, window, floor) and the band. Empty when they agree."""
    qr = (predicted.get("line") or {}).get("QuoteRegistry")
    if not qr:
        raise Refused("the predicted file has no line.QuoteRegistry: the routes cannot be read")
    venues_by_kind = {v["kind"]: v for v in ac.addon_venues(cfg)}
    q = vb.quote_block(cfg, name) or {}
    pools = q.get("pricePools") or []
    asset = vb.lo(q["address"]) if q.get("address") else asset_of(cfg, name)[1]
    if not vb.chain_admitted(rpc, predicted, asset):
        return [f"QuoteRegistry.admitted({asset}) is false"]
    raw = vb.eth_call(rpc, qr, selector("pricePools(address)") + vb.word(asset).hex())
    try:
        live, band = vb.abicodec.decode([("array", _POOL_TYPE, None), ("elem", "uint16")], raw)
    except (ValueError, IndexError) as e:
        return [f"QuoteRegistry.pricePools did not decode ({e})"]
    bad = []
    if int(band) != int(q.get("maxDeviationBps") or 0):
        bad.append(f"the band on chain is {band} bps, the config's {q.get('maxDeviationBps')}")
    if len(live) != len(pools):
        return bad + [f"{len(live)} price pool(s) on chain, {len(pools)} in the config"]
    for i, (got, want) in enumerate(zip(live, pools)):
        kind = vb.jsonable(got["kind"])
        pool = vb.lo(got["pool"] if isinstance(got["pool"], str) else "0x" + bytes(got["pool"]).hex())
        reader = vb.lo(got["reader"] if isinstance(got["reader"], str) else "0x" + bytes(got["reader"]).hex())
        if kind != vb.b32(str(want.get("venue"))):
            bad.append(f"pricePools[{i}] is of kind {kind} on chain, the config's {want.get('venue')}")
            continue
        v = venues_by_kind.get(want["venue"])
        if v is not None:
            if pool != vb.lo(v["factory"]):
                bad.append(f"pricePools[{i}] reads {pool}, not the add-on's {v['key']} {v['factory']}")
            if reader != vb.lo(v["readerAddress"]):
                bad.append(f"pricePools[{i}]'s reader {reader} is not the add-on's {v['readerAddress']}")
        elif want.get("pool") and int(want["pool"], 16) and pool != vb.lo(want["pool"]):
            bad.append(f"pricePools[{i}] is the pool {pool}, the config's {want['pool']}")
        for k in ("twapWindow", "minLiquidity"):
            if int(got[k]) != int(want.get(k) or 0):
                bad.append(f"pricePools[{i}].{k} is {got[k]} on chain, the config's {want.get(k)}")
    return bad


def simulate(rpc, cfg, batch):
    """The batch's calls in an eth_call from the Safe, when it is the Safe's next transaction: the contract's own rules at
    today's state. A revert is a refusal, nothing is sent."""
    safe = cfg["addresses"]["safe"]
    for i, t in enumerate(batch["transactions"]):
        try:
            rpc.call("eth_call", [{"from": safe, "to": t["to"], "data": t["data"]}, "latest"], cache=False)
        except RpcError as e:
            raise Refused(f"transactions[{i}] reverts in an eth_call from the Safe: {e}") from None


def description(op, subject, cfg_sha, predicted_sha):
    calls = "two calls (round 8, C3: runbook 6.8 H)" if op in COMPOSITE_OPS else "one call"
    return (f"Portal 9 v4 quote add-on (run D3, ADDON_CONTRACTS.md §5): {op} {subject}, {calls}, re-derived from the config "
            f"with file sha256 {cfg_sha}, against the add-on's predicted file with sha256 {predicted_sha}. After 12.11b only "
            "(design §7 item 6). Execute only after M decided; verify with verify_batch.py before signing.")


def stamp(batch, cfg, config_path):
    """The two sha256s every add-on batch names."""
    batch["meta"]["portal9ConfigSha256"] = vb.file_sha256(config_path)
    batch["meta"]["portal9AddonPredictedSha256"] = vb.file_sha256(ac.addon_predicted_path(cfg))


def build(cfg, predicted, op, subject, predicted_path, config_path, rpc=None):
    bad = ac.addon_predicted_problems(cfg)
    if bad:
        raise Refused("the add-on's predicted file is not this build's: " + "; ".join(bad))
    sigs = vb.sig_index(abi_index())
    calls = expected_calls(cfg, predicted, sigs, op, subject, rpc)
    sha = vb.file_sha256(config_path)
    batch = {
        "version": "1.0", "chainId": str(cfg["chainId"]), "createdAt": 0,
        "meta": {"name": batch_name(op, subject),
                 "description": description(op, subject, sha, vb.file_sha256(ac.addon_predicted_path(cfg))),
                 "txBuilderVersion": "1.16.5", "createdFromSafeAddress": cfg["addresses"]["safe"],
                 "createdFromOwnerAddress": ""},
        "transactions": [{"to": to, "value": "0", "data": data} for to, data in calls],
    }
    with open(predicted_path, "rb") as f:
        batch["meta"]["portal9PredictedSha256"] = hashlib.sha256(f.read()).hexdigest()  # AF-93
    stamp(batch, cfg, config_path)
    import price_pools  # noqa: E402  (the Transaction Builder checksum, one definition)
    batch["meta"]["checksum"] = price_pools.deploy_tool().tx_builder_checksum(batch)
    return batch


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    for name in ("check", "bundle"):
        p = sub.add_parser(name)
        p.add_argument("--op", required=True, choices=OPS)
        p.add_argument("--subject", required=True, help="a kind, an address or an asset's name (see the table above)")
        p.add_argument("--config", required=True, help="the deploy config plus the `addon` block (a temp file)")
        p.add_argument("--predicted", default=vb.PREDICTED)
        p.add_argument("--rpc-url", type=vb.rpc_mod.rpc_arg, help="`arc`: a hooked feed's allowlist, a price's limits")
        if name == "bundle":
            p.add_argument("--out", required=True)
    a = ap.parse_args(argv)
    try:
        cfg = vb.load(a.config)
        bad = ac.quote_identity_problems(cfg)
        if bad:
            raise Refused("the config's quotes are not the committed deploy config's (run A21, T2): " + "; ".join(bad))
        bad = ac.economic_pin_problems(cfg, out=sys.stdout)  # round 8 (T10)
        if bad:
            raise Refused("the config's values are not within their bands of the committed deploy config's (round 8, "
                          "T10): " + "; ".join(bad))
        if not (cfg.get("addresses") or {}).get("safe"):
            raise Refused("addresses.safe is null")
        rpc = vb.make_rpc(a.rpc_url, vb.is_rehearsal(cfg)) if a.rpc_url else None
        predicted = vb.load(a.predicted)
        if a.cmd == "check":
            expected_calls(cfg, predicted, vb.sig_index(abi_index()), a.op, a.subject, rpc)
            print(f"addon {a.op} {a.subject}: every rule holds")
            return 0
        batch = build(cfg, predicted, a.op, a.subject, a.predicted, a.config, rpc)
        with open(a.out, "w") as f:
            json.dump(batch, f, indent=2)
            f.write("\n")
        md = a.out[:-5] + ".md" if a.out.endswith(".json") else a.out + ".md"
        with open(md, "w") as f:
            f.write(f"# {batch['meta']['name']}: per-transaction notes\n\n{batch['meta']['description']}\n\n"
                    "| # | To | Selector | What |\n|---|---|---|---|\n")
            for i, t in enumerate(batch["transactions"]):
                f.write(f"| {i + 1} | `{t['to']}` | `{t['data'][:10]}` | {a.op} {a.subject} |\n")
        n = len(batch["transactions"])
        print(f"wrote {a.out} ({n} call{'s' if n > 1 else ''}, checksum {batch['meta']['checksum']}) and {md}; next: "
              "verify_batch.py anchors / verify (runbook 3.1), then the Safe (M's decision; nothing is sent here)")
        return 0
    except (vb.Refused, RpcError, OSError, ValueError, KeyError) as e:
        print(f"addon-batch REFUSED: {e}")
        return 1


if __name__ == "__main__":
    sys.exit(main())
